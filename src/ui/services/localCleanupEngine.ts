import { computeEmailId, inspectAndCleanStoreTags } from "../../index";
import type {
  CleanupTombstoneRecord, CleanupTombstoneSource, CleverInboxStore, ExtractedItem,
  Rule, RulePriority, StoredEmail, StoredReport,
} from "../../index";
import { bodyStore, bulkDeleteEmailBodyExts, type CleverInboxBodyDB } from "./emailBodyStore";
import {
  getOverridesSnapshot, mergeEmailItemsWithOverride, removeEmailOverrides,
  type ManualOverrideMap,
} from "../state/manualOverrideStore";
import { evictStructuredCache } from "./bodyBackfillService";
import { evictPipelineBridgeCache } from "./aiPipelineBridge";
import { invalidateEmailIndex } from "./emailLookupIndex";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import { setCleanupRunning, stopActiveJob, store as runtimeStore } from "./runtime";
import { bumpCleanupEpoch } from "./runtimeSupport";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
export { bumpCleanupEpoch, getCleanupEpoch } from "./runtimeSupport";

export type CleanupStage = "unprocessed" | "tier1_only" | "failed" | "tier2_done";
export type CleanupMode = "hard_clear" | "tombstone_clear";

export const ALL_CLEANUP_STAGES: readonly CleanupStage[] = [
  "unprocessed",
  "tier1_only",
  "failed",
  "tier2_done",
];

export type CleanupStageCounts = Record<CleanupStage, number>;
export type CleanupStageCountsWithTotal = CleanupStageCounts & { total: number };

function emptyStageCounts(): CleanupStageCounts {
  return { unprocessed: 0, tier1_only: 0, failed: 0, tier2_done: 0 };
}

export function classifyEmailCleanupStage(email: StoredEmail): CleanupStage {
  if (email.status === "failed" || (typeof email.errorCode === "string" && email.errorCode.trim().length > 0)) {
    return "failed";
  }
  if (email.status === "tier2_done") return "tier2_done";
  if (email.status === "tier1_done") return "tier1_only";
  return "unprocessed";
}

export function countEmailsByStage(emails: readonly StoredEmail[]): CleanupStageCountsWithTotal {
  const counts: CleanupStageCounts = emptyStageCounts();
  for (const email of emails) counts[classifyEmailCleanupStage(email)] += 1;
  return { ...counts, total: emails.length };
}

export interface LocalCleanupFilter {
  stages?: readonly CleanupStage[];
  tags?: readonly string[];
  priorities?: readonly RulePriority[];
  accountId?: string;
  fromTs?: number;
  beforeTs?: number;
  onlyIgnored?: boolean;
  keyword?: string;
  emailIds?: readonly string[];
}

export interface LocalCleanupRulesConfig {
  readonly rules?: readonly Rule[];
}
export interface LocalCleanupPlanInput {
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  config?: LocalCleanupRulesConfig;
  overrides?: ManualOverrideMap;
  filter?: LocalCleanupFilter;
}

export interface LocalCleanupSampleSubject {
  id: string;
  subject: string;
  sender: string;
  receivedAt: number;
  stage: CleanupStage;
}

export interface LocalCleanupPlan {
  matchedEmails: StoredEmail[];
  matchedEmailIds: string[];
  matchedItemCount: number;
  stageCounts: CleanupStageCounts;
  totalLibraryStageCounts: CleanupStageCountsWithTotal;
  sampleSubjects: LocalCleanupSampleSubject[];
}

const PRIORITY_RANK: Record<RulePriority, number> = { high: 3, medium: 2, low: 1 };

function normalizePriority(value: string): RulePriority | undefined {
  const lower = value.trim().toLowerCase();
  if (lower === "high" || lower === "medium" || lower === "low") return lower;
  return undefined;
}

function normalizeTagList(tags: readonly string[] | undefined): Set<string> | null {
  if (tags === undefined) return null;
  const result = new Set<string>();
  for (const tag of tags) {
    if (typeof tag !== "string") continue;
    const normalized = tag.trim().toLowerCase();
    if (normalized.length > 0) result.add(normalized);
  }
  return result.size === 0 ? null : result;
}

function resolvePriorityFilter(priorities: readonly RulePriority[] | undefined): Set<RulePriority> | null {
  if (priorities === undefined || priorities.length === 0) return null;
  const result = new Set<RulePriority>();
  for (const priority of priorities) {
    const normalized = normalizePriority(String(priority));
    if (normalized !== undefined) result.add(normalized);
  }
  if (result.size === 0) return null;
  if (result.has("high") && result.has("medium") && result.has("low")) return null;
  return result;
}

function normalizeAccountId(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed.length === 0) return undefined;
  const lower = trimmed.toLowerCase();
  if (lower === "all" || lower === "*" || lower === "全部" || lower === "全部账户" || lower === "all accounts") {
    return undefined;
  }
  return trimmed;
}

function isFinitePositive(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value > 0;
}

function isFiniteNonNegative(value: number | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0;
}

function normalizeKeyword(value: string | undefined): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim().toLowerCase();
  return trimmed.length === 0 ? undefined : trimmed;
}

function normalizeIdFilter(emailIds: readonly string[] | undefined): Set<string> | null {
  if (emailIds === undefined || emailIds.length === 0) return null;
  const result = new Set<string>();
  for (const id of emailIds) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (trimmed.length > 0) result.add(trimmed);
  }
  return result.size === 0 ? null : result;
}

function buildEmailTagSet(
  email: StoredEmail,
  emailItems: readonly ExtractedItem[],
  override: ManualOverrideMap[string] | undefined,
  rulesById: ReadonlyMap<string, Rule>,
): Set<string> {
  const merged = mergeEmailItemsWithOverride(email, emailItems, override);
  const tags = new Set<string>();
  let hasAny = false;
  for (const item of merged) {
    const ruleId = typeof item.ruleId === "string" ? item.ruleId.trim() : "";
    if (ruleId.length > 0) {
      hasAny = true;
      tags.add(ruleId.toLowerCase());
      const rule = rulesById.get(ruleId);
      if (rule !== undefined) {
        const name = rule.name.trim().toLowerCase();
        if (name.length > 0) tags.add(name);
      }
    }
    const rawExtra = item.ext["extra_tags"];
    if (Array.isArray(rawExtra)) {
      for (const entry of rawExtra) {
        if (typeof entry !== "string") continue;
        const normalized = entry.trim().toLowerCase();
        if (normalized.length === 0) continue;
        hasAny = true;
        tags.add(normalized);
      }
    }
  }
  if (!hasAny) tags.add("__untagged__");
  return tags;
}

function resolveEmailPriority(
  emailItems: readonly ExtractedItem[],
  override: ManualOverrideMap[string] | undefined,
  rulesById: ReadonlyMap<string, Rule>,
): RulePriority | undefined {
  if (override !== undefined && override.priority !== undefined) {
    return normalizePriority(String(override.priority));
  }
  let best: RulePriority | undefined;
  for (const item of emailItems) {
    const ruleId = item.ruleId;
    if (ruleId === null || ruleId === undefined) continue;
    const rule = rulesById.get(ruleId);
    if (rule === undefined) continue;
    const priority = normalizePriority(String(rule.priority));
    if (priority === undefined) continue;
    if (best === undefined || PRIORITY_RANK[priority] > PRIORITY_RANK[best]) best = priority;
  }
  return best;
}

function matchesTags(tags: ReadonlySet<string>, filterTags: ReadonlySet<string>): boolean {
  for (const tag of filterTags) {
    if (tags.has(tag)) return true;
  }
  return false;
}

function buildLocalCleanupPlan(input: LocalCleanupPlanInput): LocalCleanupPlan {
  const { emails, items, config, overrides, filter } = input;
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = itemsByEmail.get(item.emailId);
    if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
    else bucket.push(item);
  }
  const rulesById = new Map<string, Rule>();
  for (const rule of config?.rules ?? []) rulesById.set(rule.id, rule);

  const stageFilter = filter?.stages === undefined ? null : new Set(filter.stages);
  const tagFilter = normalizeTagList(filter?.tags);
  const priorityFilter = resolvePriorityFilter(filter?.priorities);
  const accountFilter = normalizeAccountId(filter?.accountId);
  const fromTs = isFinitePositive(filter?.fromTs) ? filter.fromTs : undefined;
  const beforeTs = isFiniteNonNegative(filter?.beforeTs) ? filter.beforeTs : undefined;
  const invalidRange = fromTs !== undefined && beforeTs !== undefined && fromTs > beforeTs;
  const onlyIgnored = filter?.onlyIgnored === true;
  const keyword = normalizeKeyword(filter?.keyword);
  const idFilter = normalizeIdFilter(filter?.emailIds);

  let matchedItemCount = 0;
  const matchedEmails: StoredEmail[] = [];
  for (const email of emails) {
    if (invalidRange) break;
    const stage = classifyEmailCleanupStage(email);
    if (stageFilter !== null && !stageFilter.has(stage)) continue;
    if (fromTs !== undefined && email.receivedAt < fromTs) continue;
    if (beforeTs !== undefined && email.receivedAt > beforeTs) continue;
    if (onlyIgnored && email.isIgnored !== true) continue;
    if (accountFilter !== undefined && email.accountId.trim() !== accountFilter) continue;
    if (idFilter !== null && !idFilter.has(email.id)) continue;

    const emailItems = itemsByEmail.get(email.id) ?? [];
    const override = overrides?.[email.id];

    if (keyword !== undefined) {
      const haystack = [
        email.subject,
        email.sender,
        email.accountName ?? "",
        ...emailItems.map((item) => item.title),
      ];
      if (!haystack.some((value) => value.toLowerCase().includes(keyword))) continue;
    }
    if (tagFilter !== null) {
      const tags = buildEmailTagSet(email, emailItems, override, rulesById);
      if (!matchesTags(tags, tagFilter)) continue;
    }
    if (priorityFilter !== null) {
      const priority = resolveEmailPriority(emailItems, override, rulesById);
      if (priority === undefined || !priorityFilter.has(priority)) continue;
    }

    matchedEmails.push(email);
    matchedItemCount += emailItems.length;
  }

  matchedEmails.sort((left, right) => right.receivedAt - left.receivedAt);

  const stageCounts = emptyStageCounts();
  for (const email of matchedEmails) stageCounts[classifyEmailCleanupStage(email)] += 1;

  const sampleSubjects: LocalCleanupSampleSubject[] = matchedEmails.slice(0, 5).map((email) => ({
    id: email.id,
    subject: email.subject,
    sender: email.sender,
    receivedAt: email.receivedAt,
    stage: classifyEmailCleanupStage(email),
  }));

  return {
    matchedEmails,
    matchedEmailIds: matchedEmails.map((email) => email.id),
    matchedItemCount,
    stageCounts,
    totalLibraryStageCounts: countEmailsByStage(emails),
    sampleSubjects,
  };
}

function isPlanInput(value: LocalCleanupPlanInput | readonly StoredEmail[]): value is LocalCleanupPlanInput {
  return !Array.isArray(value);
}
export function planLocalCleanup(input: LocalCleanupPlanInput): LocalCleanupPlan;
export function planLocalCleanup(
  emails: readonly StoredEmail[],
  items: readonly ExtractedItem[],
  filter?: LocalCleanupFilter,
  config?: LocalCleanupRulesConfig,
  overrides?: ManualOverrideMap,
): LocalCleanupPlan;
export function planLocalCleanup(
  inputOrEmails: LocalCleanupPlanInput | readonly StoredEmail[],
  itemsArg: readonly ExtractedItem[] = [],
  filterArg?: LocalCleanupFilter,
  configArg?: LocalCleanupRulesConfig,
  overridesArg?: ManualOverrideMap,
): LocalCleanupPlan {
  if (isPlanInput(inputOrEmails)) return buildLocalCleanupPlan(inputOrEmails);
  return buildLocalCleanupPlan({
    emails: inputOrEmails,
    items: itemsArg,
    filter: filterArg,
    config: configArg,
    overrides: overridesArg,
  });
}
export interface ExecuteLocalCleanupParams {
  filter?: LocalCleanupFilter;
  explicitEmailIds?: readonly string[];
  mode: CleanupMode;
  source: CleanupTombstoneSource;
  store?: CleverInboxStore;
  bodyDb?: CleverInboxBodyDB;
  stopRunningJobs?: boolean;
}

export interface LocalCleanupExecutionResult {
  deletedEmails: number;
  deletedItems: number;
  tombstonesWritten: number;
  mode: CleanupMode;
  stageCounts: CleanupStageCounts;
}

let cleanupQueue: Promise<void> = Promise.resolve();

export function drainLocalCleanup(): Promise<void> {
  return cleanupQueue.catch(() => undefined);
}

async function withCleanupMutex<T>(operation: () => Promise<T>): Promise<T> {
  const previous = cleanupQueue;
  let release!: () => void;
  cleanupQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  await previous;
  try {
    return await operation();
  } finally {
    release();
  }
}

export async function executeLocalCleanup(params: ExecuteLocalCleanupParams): Promise<LocalCleanupExecutionResult> {
  if (params.store === undefined && params.stopRunningJobs !== false) {
    stopActiveJob();
  }
  return withCleanupMutex(async () => {
    const targetStore = params.store ?? runtimeStore;
    const targetBodyDb = params.bodyDb ?? bodyStore;
    const usingDefaultStore = params.store === undefined;

    try {
      if (usingDefaultStore) setCleanupRunning(true);
      bumpCleanupEpoch();

      const [emails, items, config] = await Promise.all([
      targetStore.emails.toArray(),
      targetStore.items.toArray(),
      targetStore.getConfig(),
    ]);
    const overrides = usingDefaultStore ? getOverridesSnapshot() : {};
    const plan = planLocalCleanup({ emails, items, config, overrides, filter: params.filter });

    const explicitIds = params.explicitEmailIds === undefined
      ? undefined
      : new Set(params.explicitEmailIds.filter((id) => typeof id === "string" && id.trim().length > 0));
    const targetEmails = explicitIds === undefined
      ? plan.matchedEmails
      : plan.matchedEmails.filter((email) => explicitIds.has(email.id));

    const stageCounts = emptyStageCounts();
    for (const email of targetEmails) stageCounts[classifyEmailCleanupStage(email)] += 1;

    if (targetEmails.length === 0) {
      return { deletedEmails: 0, deletedItems: 0, tombstonesWritten: 0, mode: params.mode, stageCounts };
    }

    const ids = targetEmails.map((email) => email.id);
    const idsSet = new Set(ids);
    const bodyIds = new Set(ids);
    for (const email of targetEmails) {
      const alias = await computeEmailId(email);
      if (alias !== email.id) bodyIds.add(alias);
    }
    const clearedAt = Date.now();
    const tombstones: CleanupTombstoneRecord[] = targetEmails.map((email) => ({
      emailId: email.id,
      accountId: email.accountId,
      accountName: email.accountName,
      subject: email.subject,
      sender: email.sender,
      receivedAt: email.receivedAt,
      clearedAt,
      source: params.source,
    }));

    let deletedEmails = 0;
    let deletedItems = 0;
    let tombstonesWritten = 0;

    await targetStore.transaction(
      "rw",
      [targetStore.emails, targetStore.items, targetStore.reports, targetStore.tombstones, targetStore.event_chains, targetStore.event_nodes],
      async () => {
        if (params.mode === "tombstone_clear" && tombstones.length > 0) {
          await targetStore.tombstones.bulkPut(tombstones);
          tombstonesWritten = tombstones.length;
        }
        const itemIds = await targetStore.items.where("emailId").anyOf(ids).primaryKeys();
        if (itemIds.length > 0) {
          await targetStore.items.bulkDelete(itemIds);
          deletedItems = itemIds.length;
          const deletedItemSet = new Set(itemIds);
          const reports = await targetStore.reports.toArray();
          const updatedReports: StoredReport[] = [];
          for (const report of reports) {
            if (!report.itemIds.some((itemId) => deletedItemSet.has(itemId))) continue;
            updatedReports.push({
              ...report,
              itemIds: report.itemIds.filter((itemId) => !deletedItemSet.has(itemId)),
            });
          }
          if (updatedReports.length > 0) await targetStore.reports.bulkPut(updatedReports);
        }
        const existingEmails = await targetStore.emails.bulkGet(ids);
        deletedEmails = existingEmails.filter((email) => email !== undefined).length;
        await targetStore.emails.bulkDelete(ids);

        const affectedChainIds = new Set<string>();
        for (const node of await targetStore.event_nodes.toArray()) {
          if (node.emailId !== null && idsSet.has(node.emailId)) {
            affectedChainIds.add(node.chainId);
            await targetStore.event_nodes.delete(node.id);
          }
        }
        for (const chain of await targetStore.event_chains.toArray()) {
          const touched = affectedChainIds.has(chain.id)
            || chain.boundEmailIds.some((id) => idsSet.has(id))
            || chain.unboundEmailIds.some((id) => idsSet.has(id));
          if (!touched) continue;
          const remaining = await targetStore.event_nodes.where("chainId").equals(chain.id).toArray();
          const boundEmailIds = chain.boundEmailIds.filter((id) => !idsSet.has(id));
          const unboundEmailIds = chain.unboundEmailIds.filter((id) => !idsSet.has(id));
          if (remaining.length === 0 && boundEmailIds.length === 0) {
            await targetStore.event_chains.delete(chain.id);
            continue;
          }
          const lastActivityAt = remaining.reduce((max, node) => Math.max(max, node.occurredAt), 0);
          await targetStore.event_chains.put({
            ...chain,
            boundEmailIds,
            unboundEmailIds,
            lastActivityAt: lastActivityAt > 0 ? lastActivityAt : chain.lastActivityAt,
            updatedAt: Date.now(),
          });
        }
      },
    );

    await bulkDeleteEmailBodyExts([...bodyIds], targetBodyDb);
    await targetStore.deleteEmailTranslationsForEmails(ids);

    if (params.mode === "hard_clear" && deletedEmails > 0) {
      const rangeByAccount = new Map<string, { min: number; max: number }>();
      for (const email of targetEmails) {
        const accountId = email.accountId;
        if (typeof accountId !== "string" || accountId.trim().length === 0) continue;
        const existing = rangeByAccount.get(accountId);
        if (existing === undefined) {
          rangeByAccount.set(accountId, { min: email.receivedAt, max: email.receivedAt });
        } else {
          if (email.receivedAt < existing.min) existing.min = email.receivedAt;
          if (email.receivedAt > existing.max) existing.max = email.receivedAt;
        }
      }
      for (const [accountId, range] of rangeByAccount) {
        const cutFrom = Math.max(0, range.min - 1);
        await targetStore.carveOutSyncCoverage(accountId, cutFrom, range.max + 1);
        await targetStore.recordSyncRewind(accountId, cutFrom, { preserveNewerCoverage: true });
      }
    }

    if (usingDefaultStore) {
      removeEmailOverrides(ids);
      const selectedEmailId = getUiSnapshot().viewportContext.selected_email_id;
      if (selectedEmailId !== null && idsSet.has(selectedEmailId)) {
        uiActions.setViewportContext({ selected_email_id: null });
      }
    }

    const audit = await inspectAndCleanStoreTags(targetStore, {
      overridesMap: usingDefaultStore ? getOverridesSnapshot() : undefined,
    });
    if (usingDefaultStore && audit.orphanOverrideEmailIds.length > 0) {
      removeEmailOverrides(audit.orphanOverrideEmailIds);
    }

    evictStructuredCache(ids);
    evictPipelineBridgeCache(ids);
    invalidateEmailIndex(targetStore);

    if (usingDefaultStore) await forceRefreshWorkspace();
    return { deletedEmails, deletedItems, tombstonesWritten, mode: params.mode, stageCounts };
    } finally {
      if (usingDefaultStore) setCleanupRunning(false);
    }
  });
}

export interface TombstoneFilter {
  accountId?: string;
  keyword?: string;
}

export function filterTombstoneRecords(
  records: readonly CleanupTombstoneRecord[],
  filter: TombstoneFilter = {},
): CleanupTombstoneRecord[] {
  const accountFilter = normalizeAccountId(filter.accountId);
  const keyword = normalizeKeyword(filter.keyword);
  return records.filter((record) => {
    if (accountFilter !== undefined && record.accountId.trim() !== accountFilter) return false;
    if (keyword !== undefined) {
      const haystack = [record.subject, record.sender, record.accountName ?? ""];
      if (!haystack.some((value) => value.toLowerCase().includes(keyword))) return false;
    }
    return true;
  });
}

export function removeTombstoneRecords(
  emailIds: readonly string[],
  store: CleverInboxStore = runtimeStore,
): Promise<number> {
  return store.deleteTombstones(emailIds);
}

export function clearAllTombstoneRecords(store: CleverInboxStore = runtimeStore): Promise<void> {
  return store.clearAllTombstones();
}