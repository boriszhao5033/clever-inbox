import { MAX_EVENT_CHAIN_NODES, PROMPT_STAGE_IDS, inspectAndCleanStoreTags, isCanonicalEventStage, isEventChainNodeLimitError, normalizeTopicKey, sanitizeEditableDirective, sanitizeEmailTags, uiT } from "../../index";
import type { CanonicalEventStage, EventChainRecord, EventChainSuppressionRecord, EventNodeRecord, ExtractedItem, GenerateReportParams, LocaleCode, PromptPolicyRecord, PromptStageId, ReportFilters, RulePriority, RulesConfig } from "../../index";
import { clearSavedReportCheckpointTs, engine, getSavedReportCheckpointTs, readLastReportTs, runReportJob, runRerunJob, saveReportCheckpointTs, stopAndDrainActiveJob, store, writeLastReportTs } from "../services/runtime";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "../services/runtimeSupport";
import { markBootstrapGuidanceCustomized } from "../services/promptPolicyStore";
import type { CleanupMode, CleanupStage, LocalCleanupFilter } from "../services/localCleanupEngine";
import { chatActions, findSession, type ToolProposal } from "../state/chatStore";
import { applyEmailLockedModification, getEmailOverride, getOverridesSnapshot, pruneOrphanOverrides, releaseEmailLockedModification, type EmailLockedModificationChanges } from "../state/manualOverrideStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import { acknowledgeRadarEntries, restoreRadarEntries } from "../state/radarStore";
import { memoryActions, type MemoryNote } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions, type TrackedProject } from "../state/projectStore";
import type { RulePatchRerunSelection } from "./RulePatchScopeSection";
import { revertChatDeltaById, undoLastUiDataRepair, type RecordChatTurnDeltaInput } from "../services/chatDeltaService";
import type { ReprocessResult } from "../services/reprocessService";
import { deleteProposalSnapshot, getProposalSnapshot, sanitizeMemoryScope, sanitizeOrganizeProjectTableArgs, sanitizeProposeLockedEditsArgs, VALID_EVENT_CHAIN_ACTIONS } from "./copilotToolRunner";

const inFlightProposalIds = new Set<string>();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function numberArray(value: unknown): number[] {
  return Array.isArray(value) ? value.filter((entry): entry is number => typeof entry === "number") : [];
}
function stringRecord(value: unknown): Record<string, string> {
  const output: Record<string, string> = {};
  if (!isRecord(value)) return output;
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === "string") output[key] = entry;
  }
  return output;
}
function findProposal(sessionId: string, turnId: string, proposalId: string): ToolProposal | null {
  const session = findSession(sessionId);
  const turn = session?.turns.find((entry) => entry.id === turnId);
  return turn?.proposals?.find((entry) => entry.id === proposalId) ?? null;
}
function patchProposal(sessionId: string, turnId: string, proposalId: string, patch: Partial<ToolProposal>): void {
  chatActions.updateProposal(sessionId, turnId, proposalId, patch);
}
function isCleanupStage(value: unknown): value is CleanupStage {
  return value === "unprocessed" || value === "tier1_only" || value === "failed" || value === "tier2_done";
}
function isPriority(value: unknown): value is RulePriority {
  return value === "high" || value === "medium" || value === "low";
}
function asCleanupFilter(value: unknown): LocalCleanupFilter {
  if (!isRecord(value)) return {};
  const filter: LocalCleanupFilter = {};
  if (Array.isArray(value["stages"])) {
    const stages = value["stages"].filter(isCleanupStage);
    if (stages.length > 0) filter.stages = stages;
  }
  if (Array.isArray(value["tags"])) {
    const tags = value["tags"].filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    if (tags.length > 0) filter.tags = tags;
  }
  if (Array.isArray(value["priorities"])) {
    const priorities = value["priorities"].filter(isPriority);
    if (priorities.length > 0) filter.priorities = priorities;
  }
  if (typeof value["accountId"] === "string" && value["accountId"].trim().length > 0) filter.accountId = value["accountId"].trim();
  if (typeof value["fromTs"] === "number" && Number.isFinite(value["fromTs"])) filter.fromTs = value["fromTs"];
  if (typeof value["beforeTs"] === "number" && Number.isFinite(value["beforeTs"])) filter.beforeTs = value["beforeTs"];
  if (value["onlyIgnored"] === true) filter.onlyIgnored = true;
  if (typeof value["keyword"] === "string" && value["keyword"].trim().length > 0) filter.keyword = value["keyword"].trim();
  if (Array.isArray(value["emailIds"])) {
    const ids = value["emailIds"].filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    if (ids.length > 0) filter.emailIds = ids;
  }
  return filter;
}
function cleanupSnapshot(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
}
interface RulePatchApplyResult {
  proposalPatch: Partial<ToolProposal>;
  rerunIds: readonly string[];
  appliedCount: number;
}
function unlockedIds(emailIds: readonly string[]): string[] {
  const overrides = getOverridesSnapshot();
  return [...new Set(emailIds)].filter((emailId) => overrides[emailId] === undefined);
}
async function applyRulePatch(
  proposal: ToolProposal,
  selected: readonly number[],
  rerun?: RulePatchRerunSelection,
): Promise<RulePatchApplyResult> {
  const selectedIndices = selected.length > 0 ? selected : numberArray(proposal.payload["selectedOpIndices"]);
  const result = await engine.applyPatch(proposal.payload["patch"], [...selectedIndices]);
  return {
    proposalPatch: {
      status: "applied",
      undoData: { snapshotId: result.snapshotId },
      resultNote: `${result.appliedCount}`,
    },
    rerunIds: rerun === undefined ? [] : unlockedIds(rerun.emailIds),
    appliedCount: result.appliedCount,
  };
}
async function applyReport(proposal: ToolProposal): Promise<Partial<ToolProposal>> {
  const params: GenerateReportParams = {
    timeScope: proposal.payload["timeScope"] as GenerateReportParams["timeScope"],
    customInstruction: asString(proposal.payload["customInstruction"]),
  };
  if (isRecord(proposal.payload["filters"])) params.filters = proposal.payload["filters"] as ReportFilters;
  const previousCheckpoint = getSavedReportCheckpointTs();
  const previousLastReportTs = readLastReportTs();
  const advanceDailyCheckpoint = proposal.payload["advanceDailyCheckpoint"] === true;
  const report = await runReportJob(params);
  if (report !== null) {
    if (advanceDailyCheckpoint) {
      await store.reports.put({ ...report, checkpointEligible: true });
      writeLastReportTs(report.coveredToTs > 0 ? report.coveredToTs : Date.now());
    } else if (report.checkpointEligible !== false) {
      await store.reports.put({ ...report, checkpointEligible: false });
      clearSavedReportCheckpointTs();
      if (previousCheckpoint > 0) saveReportCheckpointTs(previousCheckpoint);
    }
  }
  return {
    status: "applied",
    undoData: { reportId: report?.id ?? null, ...(advanceDailyCheckpoint ? { previousLastReportTs } : {}) },
    resultNote: report?.id ?? "",
  };
}
function applyProjectTable(proposal: ToolProposal): Partial<ToolProposal> {
  const table = sanitizeOrganizeProjectTableArgs(proposal.payload);
  if (table.columns.length === 0) {
    return { resultNote: "Project table rejected: columns must contain at least one valid { key, label } column." };
  }
  const projectId = table.projectId ?? "";
  const projectName = table.projectName;
  const setName = table.setName;
  const columns = table.columns;
  const rows = table.rows;
  const exists = projectId.length > 0 && getProjectsSnapshot().some((project) => project.id === projectId);
  if (exists) {
    const previous = projectActions.applyAiTable(projectId, { columns, rows });
    if (setName.length > 0) projectActions.setProjectSet(projectId, setName);
    return { status: "applied", undoData: { existed: true, previousProject: previous } };
  }
  const created = projectActions.createProject({
    name: projectName,
    ...(setName.length > 0 ? { setName } : {}),
    columns,
    rows,
  });
  return { status: "applied", undoData: { existed: false, createdProjectId: created.id } };
}
function applyMemory(proposal: ToolProposal): Partial<ToolProposal> {
  const noteId = asString(proposal.payload["id"]);
  const result = memoryActions.upsertNote({
    id: noteId.length > 0 ? noteId : undefined,
    title: asString(proposal.payload["title"], "Assistant note"),
    content: asString(proposal.payload["content"]),
    scope: sanitizeMemoryScope(proposal.payload["scope"]),
    pinned: proposal.payload["pinned"] === true,
  }, { fromAi: true });
  return {
    status: "applied",
    undoData: { noteId: result.note.id, previousNote: result.previous },
    resultNote: result.note.title,
  };
}
async function applyCleanup(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  let filter = asCleanupFilter(proposal.payload["filter"]);
  const mode: CleanupMode = proposal.payload["mode"] === "tombstone_clear" ? "tombstone_clear" : "hard_clear";
  const memorySnapshot = getProposalSnapshot(proposal.id);
  let explicitEmailIds: string[] | undefined;
  if (memorySnapshot !== undefined) {
    explicitEmailIds = [...memorySnapshot];
  } else if (proposal.payload["snapshotComplete"] !== false) {
    explicitEmailIds = cleanupSnapshot(proposal.payload["snapshotEmailIds"]);
  } else {
    const snapshotMaxReceivedAt = asNumber(proposal.payload["snapshotMaxReceivedAt"]);
    if (snapshotMaxReceivedAt !== null) {
      filter = {
        ...filter,
        beforeTs: filter.beforeTs === undefined ? snapshotMaxReceivedAt : Math.min(filter.beforeTs, snapshotMaxReceivedAt),
      };
    }
  }
  const { planLocalCleanup, executeLocalCleanup } = await import("../services/localCleanupEngine");
  const [allEmails, allItems, config] = await Promise.all([store.emails.toArray(), store.items.toArray(), store.getConfig()]);
  const plan = planLocalCleanup({ emails: allEmails, items: allItems, config, overrides: getOverridesSnapshot(), filter });
  const explicitSet = explicitEmailIds === undefined ? null : new Set(explicitEmailIds);
  const targetEmails = explicitSet === null ? plan.matchedEmails : plan.matchedEmails.filter((email) => explicitSet.has(email.id));
  const targetIds = targetEmails.map((email) => email.id);
  if (targetIds.length > 2000) {
    deleteProposalSnapshot(proposal.id);
    return { resultNote: uiT(locale, "tool.cleanupTooLarge") };
  }
  if (targetIds.length === 0) {
    deleteProposalSnapshot(proposal.id);
    return { status: "applied", undoData: { deletedEmails: 0, deletedItems: 0, tombstonesWritten: 0 }, resultNote: uiT(locale, "tool.cleanupAppliedZero") };
  }
  const { captureCleanupRecycleSnapshot } = await import("../services/cleanupRecycleService");
  const recycle = await captureCleanupRecycleSnapshot({
    store,
    proposalId: proposal.id,
    deltaId: "",
    emailIds: targetIds,
    mode,
    tombstoneEmailIds: mode === "tombstone_clear" ? targetIds : [],
  });
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Clear local cache",
      captureRulesConfig: true,
      affectedEmailIds: targetIds,
      cleanupRecycleSnapshotId: recycle.id,
    });
  }
  if (deltaId !== null) await store.putCleanupRecycleSnapshot({ ...recycle, deltaId });
  const result = await executeLocalCleanup({ filter, explicitEmailIds, mode, source: "ai" });
  deleteProposalSnapshot(proposal.id);
  const resultNote = result.deletedEmails === 0
    ? uiT(locale, "tool.cleanupAppliedZero")
    : mode === "tombstone_clear" && result.tombstonesWritten > 0
      ? uiT(locale, "tool.cleanupAppliedBlock", { emails: result.deletedEmails, items: result.deletedItems })
      : uiT(locale, "tool.cleanupApplied", { emails: result.deletedEmails, items: result.deletedItems });
  return {
    status: "applied",
    undoData: {
      deletedEmails: result.deletedEmails,
      deletedItems: result.deletedItems,
      tombstonesWritten: result.tombstonesWritten,
      recycleSnapshotId: recycle.id,
      ...(deltaId !== null ? { deltaId } : {}),
    },
    resultNote,
  };
}
export interface ApplyProposalOptions {
  sessionId?: string;
  turnId?: string;
  selectedOpIndices?: readonly number[];
  rerun?: RulePatchRerunSelection;
  recordDelta?: boolean;
}

async function recordProposalDelta(input: RecordChatTurnDeltaInput): Promise<string | null> {
  try {
    const { recordChatTurnDelta } = await import("../services/chatDeltaService");
    const record = await recordChatTurnDelta(input);
    return record?.id ?? null;
  } catch {
    return null;
  }
}

async function applyPromptUpdate(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const updates = proposal.updates ?? [];
  const bootstrapUpdate = proposal.bootstrapUpdate;
  if (updates.length === 0 && bootstrapUpdate === undefined) {
    return { resultNote: uiT(locale, "tool.promptRerunFailed") };
  }
  const { listPromptPolicies, savePromptPolicy, resetPromptPolicy } = await import("../services/promptPolicyStore");
  const policies = await listPromptPolicies();
  const previousPolicies: Partial<Record<PromptStageId, PromptPolicyRecord>> = {};
  for (const update of updates) previousPolicies[update.stage] = policies[update.stage];
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply pipeline prompt update",
      ...(updates.length > 0 ? { capturePrompts: updates.map((update) => update.stage) } : {}),
      ...(bootstrapUpdate !== undefined ? { captureBootstrap: true } : {}),
    });
  }
  for (const update of updates) {
    if (update.mode === "reset_default") await resetPromptPolicy(update.stage, "copilot");
    else await savePromptPolicy(update.stage, update.afterDirective, "copilot");
  }
  const undoData: Record<string, unknown> = { previousPolicies };
  if (bootstrapUpdate !== undefined) {
    const afterText = sanitizeEditableDirective(bootstrapUpdate.afterText);
    uiActions.setBootstrapPrompt(afterText);
    markBootstrapGuidanceCustomized(afterText);
    undoData["previousBootstrapPrompt"] = bootstrapUpdate.beforeText;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ci:prompt-policy-updated"));
  return {
    status: "applied",
    undoData,
    resultNote: uiT(locale, "tool.promptUpdateApplied", { count: updates.length > 0 ? updates.length : 1 }),
  };
}

function parseEventChainOperations(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter((entry): entry is Record<string, unknown> => isRecord(entry))
    .map((entry) => ({ ...entry }))
    .filter((entry) => {
      const action = entry["action"];
      return typeof action === "string" && VALID_EVENT_CHAIN_ACTIONS.has(action.trim());
    });
}

function stringList(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).map((entry) => entry.trim());
}

function optionalProjectId(operation: Record<string, unknown>, key: string): string | null | undefined {
  const value = operation[key];
  if (value === null) return null;
  if (typeof value === "string" && value.trim().length > 0) return value.trim();
  return undefined;
}

async function resolveChainId(operation: Record<string, unknown>): Promise<string | null> {
  const rawChainId = asString(operation["chainId"]).trim();
  if (rawChainId.length > 0 && await store.event_chains.get(rawChainId) !== undefined) return rawChainId;
  const rawTopic = asString(operation["topicKey"]).trim();
  if (rawTopic.length === 0) return null;
  const normalized = normalizeTopicKey(rawTopic);
  const projectFilter = optionalProjectId(operation, "projectId");
  const chains = await store.listEventChains({ includeArchived: true });
  const match = chains.find((chain) => chain.topicKey === normalized && (projectFilter === undefined || chain.projectId === projectFilter));
  return match?.id ?? null;
}

async function applyEventChainUpdate(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const operations = parseEventChainOperations(proposal.payload["operations"]);
  const previousChains: EventChainRecord[] = await store.event_chains.toArray();
  const previousNodes: EventNodeRecord[] = await store.event_nodes.toArray();
  const previousSuppressions = await store.listEventChainSuppressions();
  const previousSuppressedItemSnapshots = (await store.items.toArray())
    .filter((item) => item.ext["chain_suppressed"] === true)
    .map((item) => ({ itemId: item.id, prevChainSuppressed: true }));
  const previousProjects = getProjectsSnapshot();
  const previousConfig = await store.getConfig();
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply event chain update",
      captureConfig: true,
      captureProjects: true,
      captureEventChains: true,
    });
  }
  const service = await import("../services/eventChainService");
  const config: RulesConfig = { ...previousConfig, global: { ...previousConfig.global } };
  const language = config.global.output_language;
  let applied = 0;
  let atomicError: unknown = null;
  try {
    await store.transaction(
      "rw",
      [store.config, store.emails, store.items, store.event_chains, store.event_nodes, store.event_chain_suppressions],
      async () => {
  for (const operation of operations) {
    const action = asString(operation["action"]);
    {
    if (action === "set_chain_mode") {
      const rawMode = asString(operation["mode"]).trim();
      if (rawMode !== "auto" && rawMode !== "update_only") continue;
      config.global.event_chain_mode = rawMode;
      await store.config.put({ key: "active", config, updatedAt: Date.now() });
      applied += 1;
      continue;
    }
    if (action === "add_standalone_event") {
      const title = asString(operation["title"]).trim() || asString(operation["text"]).trim() || asString(operation["content"]).trim() || asString(operation["summary"]).trim() || asString(operation["description"]).trim();
      if (title.length === 0) continue;
      const noteText = asString(operation["note"]).trim() || asString(operation["content"]).trim() || asString(operation["text"]).trim() || asString(operation["description"]).trim();
      const chainId = await resolveChainId(operation);
      const rawNodeStage = operation["canonicalStage"] ?? operation["stage"];
      const stage = service.isEventChainStage(rawNodeStage) ? rawNodeStage as CanonicalEventStage : undefined;
      const occurredAtRaw = operation["occurredAt"];
      const occurredAt = typeof occurredAtRaw === "number" || typeof occurredAtRaw === "string" ? occurredAtRaw : undefined;
      const projectId = optionalProjectId(operation, "projectId");
      await service.addStandaloneEventNode(store, {
        ...(chainId !== null ? { chainId } : {}),
        ...(asString(operation["topicKey"]).trim().length > 0 ? { topicKey: asString(operation["topicKey"]).trim() } : {}),
        ...(asString(operation["chainTitle"]).trim().length > 0 ? { chainTitle: asString(operation["chainTitle"]).trim() } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        title,
        ...(noteText.length > 0 && noteText !== title ? { note: noteText } : {}),
        ...(occurredAt !== undefined ? { occurredAt } : {}),
        source: "copilot",
        ...(stage !== undefined ? { stageAfter: stage } : {}),
        ...(asString(operation["statusLabel"]).trim().length > 0 ? { statusLabelAfter: asString(operation["statusLabel"]).trim() } : {}),
        ...(asString(operation["residualNote"]).trim().length > 0 ? { residualNoteAfter: asString(operation["residualNote"]).trim() } : {}),
        outputLanguage: language,
      });
      applied += 1;
      continue;
    }
    if (action === "update_chain_status") {
      const chainId = await resolveChainId(operation);
      if (chainId === null) continue;
      const rawStatusStage = operation["canonicalStage"] ?? operation["stage"];
      if (!service.isEventChainStage(rawStatusStage)) continue;
      await service.updateChainStatus(store, chainId, {
        stage: rawStatusStage as CanonicalEventStage,
        ...(asString(operation["statusLabel"]).trim().length > 0 ? { statusLabel: asString(operation["statusLabel"]).trim() } : {}),
        ...(typeof operation["residualNote"] === "string" ? { residualNote: operation["residualNote"] } : {}),
        outputLanguage: language,
      });
      if (typeof operation["color"] === "string") {
        await service.updateEventChainMeta(store, chainId, { color: operation["color"], outputLanguage: language });
      }
      applied += 1;
      continue;
    }
    if (action === "update_project_status") {
      const projectId = asString(operation["projectId"]).trim();
      if (projectId.length === 0) continue;
      const rawStage = operation["canonicalStage"];
      const stage: CanonicalEventStage | "auto" | null = rawStage === "auto" ? "auto" : (service.isEventChainStage(rawStage) ? rawStage : null);
      if (stage === null) continue;
      const rawColor = operation["color"];
      const color = typeof rawColor === "string" ? rawColor : undefined;
      await service.updateProjectStatus(projectId, stage, asString(operation["statusLabel"]).trim() || undefined, color);
      applied += 1;
      continue;
    }
    if (action === "create_chain") {
      const rawNodeStage = operation["canonicalStage"] ?? operation["stage"];
      const stage = service.isEventChainStage(rawNodeStage) ? rawNodeStage as CanonicalEventStage : undefined;
      const projectId = optionalProjectId(operation, "projectId");
      const color = asString(operation["color"]).trim();
      const seedEmailId = asString(operation["seedEmailId"]).trim();
      const emailIds = stringList(operation["emailIds"]);
      const autoBackfill = operation["autoBackfillRelated"] === true;
      const title = asString(operation["title"]).trim();
      if (seedEmailId.length > 0) {
        let related = emailIds;
        if (autoBackfill) {
          const found = await service.findRelatedEmailsForChainSeed(store, seedEmailId);
          related = [...new Set([...related, ...found.map((email) => email.id)])];
        }
        await service.createChainFromEmail(store, {
          seedEmailId,
          relatedEmailIds: related,
          title: title || seedEmailId,
          ...(projectId !== undefined ? { projectId } : {}),
          ...(stage !== undefined ? { canonicalStage: stage } : {}),
          ...(asString(operation["statusLabel"]).trim().length > 0 ? { statusLabel: asString(operation["statusLabel"]).trim() } : {}),
          ...(color.length > 0 ? { color } : {}),
          outputLanguage: language,
        });
        applied += 1;
        continue;
      }
      if (title.length === 0) continue;
      const created = await service.createEventChain(store, {
        title,
        ...(asString(operation["topicKey"]).trim().length > 0 ? { topicKey: asString(operation["topicKey"]).trim() } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        ...(stage !== undefined ? { canonicalStage: stage } : {}),
        ...(asString(operation["statusLabel"]).trim().length > 0 ? { statusLabel: asString(operation["statusLabel"]).trim() } : {}),
        ...(asString(operation["residualNote"]).trim().length > 0 ? { residualNote: asString(operation["residualNote"]).trim() } : {}),
        ...(asString(operation["initialNote"]).trim().length > 0 ? { initialNote: asString(operation["initialNote"]).trim() } : {}),
        ...(color.length > 0 ? { color } : {}),
        outputLanguage: language,
        source: "copilot",
      });
      if (emailIds.length > 0) await service.bindEmailsToChain(store, created.chain.id, emailIds);
      applied += 1;
      continue;
    }
    if (action === "rename_chain") {
      const chainId = await resolveChainId(operation);
      const title = asString(operation["title"]).trim();
      if (chainId === null) continue;
      if (title.length > 0) await service.renameEventChain(store, chainId, title);
      if (typeof operation["color"] === "string") {
        await service.updateEventChainMeta(store, chainId, { color: operation["color"], outputLanguage: language });
      }
      if (title.length === 0 && typeof operation["color"] !== "string") continue;
      applied += 1;
      continue;
    }
    if (action === "archive_chain") {
      const chainId = await resolveChainId(operation);
      if (chainId === null) continue;
      await service.archiveEventChain(store, chainId, operation["archived"] !== false);
      applied += 1;
      continue;
    }
    if (action === "merge_chains") {
      const sourceId = asString(operation["sourceChainId"]).trim();
      const sourceIds = stringList(operation["sourceChainIds"]);
      const targetId = asString(operation["targetChainId"]).trim() || asString(operation["chainId"]).trim();
      const mergedTitle = asString(operation["mergedTitle"]).trim() || undefined;
      const aliasSources = [...stringList(operation["chainIds"]), ...stringList(operation["sourceIds"]), ...stringList(operation["mergeChainIds"])];
      for (const alias of aliasSources) {
        if (alias !== targetId && !sourceIds.includes(alias)) sourceIds.push(alias);
      }
      if (targetId.length === 0) continue;
      if (sourceIds.length > 0) {
        await service.mergeMultipleEventChains(store, sourceIds, targetId, mergedTitle);
        applied += 1;
        continue;
      }
      if (sourceId.length === 0) continue;
      await service.mergeEventChains(store, sourceId, targetId, mergedTitle);
      applied += 1;
      continue;
    }
    if (action === "bind_emails") {
      const chainId = await resolveChainId(operation);
      const emailIds = stringList(operation["emailIds"]);
      if (chainId === null || emailIds.length === 0) continue;
      await service.bindEmailsToChain(store, chainId, emailIds);
      applied += 1;
      continue;
    }
    if (action === "unbind_emails") {
      const chainId = await resolveChainId(operation);
      const emailIds = stringList(operation["emailIds"]);
      if (chainId === null || emailIds.length === 0) continue;
      await service.unbindEmailFromChain(store, chainId, emailIds);
      applied += 1;
      continue;
    }
    if (action === "move_and_reorder") {
      const chainId = await resolveChainId(operation);
      if (chainId === null) continue;
      const directProjectId = optionalProjectId(operation, "projectId");
      const projectId = directProjectId !== undefined ? directProjectId : optionalProjectId(operation, "targetProjectId");
      if (projectId !== undefined) await service.moveChainToProject(store, chainId, projectId);
      const manualRank = asNumber(operation["manualRank"]);
      if (manualRank !== null) await service.setChainManualRank(store, chainId, manualRank);
      applied += 1;
      continue;
    }
    if (action === "update_event_node") {
      const nodeId = asString(operation["nodeId"]).trim();
      if (nodeId.length === 0) continue;
      const rawStage = operation["canonicalStage"];
      const stageAfter = rawStage === null ? null : (service.isEventChainStage(rawStage) ? rawStage as CanonicalEventStage : undefined);
      const occurredAtRaw = operation["occurredAt"];
      const occurredAt = typeof occurredAtRaw === "number" || typeof occurredAtRaw === "string" ? occurredAtRaw : undefined;
      await service.updateEventNode(store, nodeId, {
        ...(asString(operation["title"]).trim().length > 0 ? { title: asString(operation["title"]).trim() } : {}),
        ...(typeof operation["note"] === "string" ? { note: operation["note"] } : {}),
        ...(occurredAt !== undefined ? { occurredAt } : {}),
        ...(stageAfter !== undefined ? { stageAfter } : {}),
        ...(asString(operation["statusLabel"]).trim().length > 0 ? { statusLabelAfter: asString(operation["statusLabel"]).trim() } : {}),
        ...(typeof operation["residualNote"] === "string" ? { residualNoteAfter: operation["residualNote"] } : {}),
        outputLanguage: language,
      });
      applied += 1;
      continue;
    }
    if (action === "delete_event_node") {
      const nodeId = asString(operation["nodeId"]).trim();
      if (nodeId.length === 0) continue;
      await service.removeNodeFromChain(store, nodeId);
      applied += 1;
      continue;
    }
    if (action === "delete_chains") {
      const chainIds = stringList(operation["resolvedChainIds"]);
      if (chainIds.length === 0) continue;
      await service.deleteEventChains(store, chainIds);
      applied += chainIds.length;
      continue;
    }
    if (action === "batch_remove_nodes") {
      const targetChainId = asString(operation["chainId"]).trim();
      const nodeIds = stringList(operation["nodeIds"]);
      if (nodeIds.length === 0) continue;
      const chain = targetChainId.length > 0 ? await store.event_chains.get(targetChainId) : undefined;
      if (chain !== undefined) {
        const chainNodeIds = new Set((await store.listEventNodes(targetChainId)).map((node) => node.id));
        if (nodeIds.every((nodeId) => chainNodeIds.has(nodeId))) {
          await service.batchRemoveNodesFromChain(store, targetChainId, nodeIds);
          applied += 1;
          continue;
        }
      }
      for (const nodeId of nodeIds) await service.removeNodeFromChain(store, nodeId);
      applied += 1;
      continue;
    }
    if (action === "split_chain") {
      const sourceChainId = asString(operation["sourceChainId"]).trim() || asString(operation["chainId"]).trim();
      if (sourceChainId.length === 0) continue;
      let nodeIds = stringList(operation["nodeIds"]);
      const emailIds = stringList(operation["emailIds"]);
      if (nodeIds.length === 0 && emailIds.length > 0) {
        const emailIdSet = new Set(emailIds);
        const chainNodes = await store.listEventNodes(sourceChainId);
        nodeIds = chainNodes.filter((node) => node.emailId !== null && emailIdSet.has(node.emailId)).map((node) => node.id);
      }
      if (nodeIds.length === 0) continue;
      const rawStage = operation["canonicalStage"];
      const stage = service.isEventChainStage(rawStage) ? rawStage as CanonicalEventStage : undefined;
      const projectId = optionalProjectId(operation, "projectId");
      await service.splitEventChain(store, {
        sourceChainId,
        nodeIds,
        newTitle: asString(operation["newTitle"]).trim() || asString(operation["title"]).trim(),
        ...(asString(operation["newTopicKey"]).trim().length > 0 ? { newTopicKey: asString(operation["newTopicKey"]).trim() } : {}),
        ...(stage !== undefined ? { canonicalStage: stage } : {}),
        ...(asString(operation["statusLabel"]).trim().length > 0 ? { statusLabel: asString(operation["statusLabel"]).trim() } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        ...(asString(operation["color"]).trim().length > 0 ? { color: asString(operation["color"]).trim() } : {}),
        outputLanguage: language,
      });
      applied += 1;
      continue;
    }
    if (action === "clean_junk_chains") {
      const chainIds = stringList(operation["chainIds"]);
      await service.cleanJunkEventChains(store, chainIds.length > 0 ? chainIds : undefined);
      applied += 1;
    }
    }
  }
      },
    );
  } catch (error) {
    atomicError = error;
  }
  if (atomicError === null) {
    await service.reconcileEventChains(store, { projects: getProjectsSnapshot(), outputLanguage: language });
  }
  if (atomicError !== null) {
    projectActions.replaceAllProjects(previousProjects);
    const resultNote = isEventChainNodeLimitError(atomicError)
      ? uiT(locale, "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES })
      : uiT(locale, "tool.eventChainRolledBack");
    return { resultNote };
  }
  return {
    status: "applied",
    undoData: {
      previousEventChainsJson: JSON.stringify(previousChains),
      previousEventNodesJson: JSON.stringify(previousNodes),
      previousEventChainSuppressionsJson: JSON.stringify(previousSuppressions),
      previousSuppressedItemSnapshots,
      previousProjects,
      previousRulesConfig: previousConfig,
    },
    resultNote: uiT(locale, "tool.eventChainOps", { count: applied }),
  };
}

interface GovernanceApplyOperation {
  action: "set_ignored" | "acknowledge_radar";
  emailIds: string[];
  itemIds: string[];
  ignored: boolean;
  acknowledged: boolean;
}

function asGovernanceOperations(value: unknown): GovernanceApplyOperation[] {
  if (!Array.isArray(value)) return [];
  const output: GovernanceApplyOperation[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) continue;
    const action = asString(entry["action"]);
    if (action !== "set_ignored" && action !== "acknowledge_radar") continue;
    output.push({
      action,
      emailIds: stringList(entry["emailIds"]),
      itemIds: stringList(entry["itemIds"]),
      ignored: entry["ignored"] !== false,
      acknowledged: entry["acknowledged"] !== false,
    });
  }
  return output;
}

async function applyEmailGovernance(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const operations = asGovernanceOperations(proposal.payload["operations"]);
  if (operations.length === 0) return { resultNote: uiT(locale, "tool.emailGovernanceEmpty") };
  const affectedEmailIds = new Set<string>();
  let radarTouched = false;
  for (const operation of operations) {
    if (operation.action === "set_ignored") for (const emailId of operation.emailIds) affectedEmailIds.add(emailId);
    if (operation.action === "acknowledge_radar") radarTouched = true;
  }
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply mail governance",
      ...(affectedEmailIds.size > 0 ? { affectedEmailIds: [...affectedEmailIds] } : {}),
      ...(radarTouched ? { captureRadarDismissed: true } : {}),
    });
  }
  let applied = 0;
  for (const operation of operations) {
    if (operation.action === "set_ignored") {
      if (operation.emailIds.length > 0) {
        await engine.setIgnored({ emailIds: [...operation.emailIds] }, operation.ignored);
        applied += operation.emailIds.length;
      }
      continue;
    }
    const ids = [...new Set([...operation.emailIds, ...operation.itemIds])];
    if (ids.length === 0) continue;
    if (operation.acknowledged) acknowledgeRadarEntries(ids);
    else restoreRadarEntries(ids);
  }
  return {
    status: "applied",
    undoData: { ...(deltaId !== null ? { deltaId } : {}), applied },
    resultNote: uiT(locale, "tool.emailGovernanceApplied", { emails: applied }),
  };
}

async function applyProjectManage(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const rawOperations = proposal.payload["operations"];
  const operations = Array.isArray(rawOperations) ? rawOperations.filter((entry): entry is Record<string, unknown> => isRecord(entry)) : [];
  if (operations.length === 0) return { resultNote: uiT(locale, "tool.projectManageEmpty") };
  const previousProjects = getProjectsSnapshot();
  const previousEventChains = await store.event_chains.toArray();
  const hasDelete = operations.some((operation) => asString(operation["action"]) === "delete_project");
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply project management",
      captureProjects: true,
      ...(hasDelete ? { captureEventChains: true } : {}),
    });
  }
  let applied = 0;
  for (const operation of operations) {
    const action = asString(operation["action"]);
    if (action === "create_project") {
      const manualStageRaw = operation["manualStage"];
      const manualStage = manualStageRaw === undefined ? undefined : (isCanonicalEventStage(manualStageRaw) ? manualStageRaw : null);
      const color = asString(operation["color"]).trim();
      projectActions.createProject({
        name: asString(operation["name"], "Project"),
        description: asString(operation["description"]),
        setName: asString(operation["setName"]),
        linkedRuleIds: stringList(operation["linkedRuleIds"]),
        keywordFilters: stringList(operation["keywordFilters"]),
        ...(color.length > 0 ? { color } : {}),
        ...(manualStage !== undefined ? { manualStage } : {}),
        ...(asString(operation["manualStatusLabel"]).trim().length > 0 ? { manualStatusLabel: asString(operation["manualStatusLabel"]) } : {}),
      });
      applied += 1;
      continue;
    }
    const projectId = asString(operation["projectId"]).trim();
    if (projectId.length === 0) continue;
    if (action === "update_project") {
      const changes: Partial<Omit<TrackedProject, "id">> = {};
      const name = asString(operation["name"]).trim();
      if (name.length > 0) changes.name = name;
      if (operation["setName"] !== undefined) changes.setName = asString(operation["setName"]);
      if (operation["description"] !== undefined) changes.description = asString(operation["description"]);
      if (operation["keywordFilters"] !== undefined) changes.keywordFilters = stringList(operation["keywordFilters"]);
      if (operation["linkedRuleIds"] !== undefined) changes.linkedRuleIds = stringList(operation["linkedRuleIds"]);
      if (operation["color"] !== undefined) {
        const color = asString(operation["color"]).trim();
        changes.color = color.length > 0 ? color : undefined;
      }
      if (operation["manualStage"] !== undefined) {
        const stage = operation["manualStage"];
        changes.manualStage = isCanonicalEventStage(stage) ? stage : null;
      }
      if (operation["manualStatusLabel"] !== undefined) changes.manualStatusLabel = asString(operation["manualStatusLabel"]);
      projectActions.updateProject(projectId, changes);
      applied += 1;
      continue;
    }
    if (action === "set_project_ignored") {
      projectActions.setProjectIgnored(projectId, operation["ignored"] !== false);
      applied += 1;
      continue;
    }
    if (action === "delete_project") {
      const chains = await store.event_chains.toArray();
      const detached = chains
        .filter((chain) => chain.projectId === projectId)
        .map((chain) => ({ ...chain, projectId: null, updatedAt: Date.now() }));
      if (detached.length > 0) await store.event_chains.bulkPut(detached);
      projectActions.deleteProject(projectId);
      applied += 1;
      continue;
    }
    if (action === "bind_or_exclude_emails") {
      for (const emailId of stringList(operation["includeEmailIds"])) projectActions.includeEmail(projectId, emailId);
      for (const emailId of stringList(operation["removeIncludedEmailIds"])) projectActions.removeIncludedEmail(projectId, emailId);
      for (const emailId of stringList(operation["excludeEmailIds"])) projectActions.excludeEmail(projectId, emailId);
      for (const emailId of stringList(operation["removeExcludedEmailIds"])) projectActions.removeExcludedEmail(projectId, emailId);
      applied += 1;
    }
  }
  return {
    status: "applied",
    undoData: {
      ...(deltaId !== null ? { deltaId } : {}),
      previousProjects,
      previousEventChainsJson: JSON.stringify(previousEventChains),
      applied,
    },
    resultNote: uiT(locale, "tool.projectManageApplied", { count: applied }),
  };
}

async function applyWorkspacePreferences(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const payload = proposal.payload;
  const rawChanges = payload["changes"];
  const changes = Array.isArray(rawChanges) ? rawChanges.filter((entry): entry is Record<string, unknown> => isRecord(entry)) : [];
  const uiChanges = isRecord(payload["uiChanges"]) ? payload["uiChanges"] : {};
  const configChanges = isRecord(payload["configChanges"]) ? payload["configChanges"] : {};
  if (changes.length === 0 && Object.keys(uiChanges).length === 0 && Object.keys(configChanges).length === 0) {
    return { resultNote: uiT(locale, "tool.preferenceNoChange") };
  }
  const ui = getUiSnapshot();
  const previousUiPrefs = {
    theme: ui.theme,
    accentColor: ui.accentColor,
    autoReportOnStartup: ui.autoReportOnStartup,
    ignoredDisplayMode: ui.ignoredDisplayMode,
  };
  const previousGlobalConfig = await store.getConfig();
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply workspace preferences",
      captureUiPrefs: true,
      captureConfig: true,
    });
  }
  let applied = 0;
  const theme = asString(uiChanges["theme"]);
  if (theme === "light" || theme === "dark" || theme === "system") {
    uiActions.setTheme(theme);
    applied += 1;
  }
  const accent = asString(uiChanges["accentColor"]);
  if (accent.length > 0) {
    uiActions.setAccentColor(accent);
    applied += 1;
  }
  const autoStartup = uiChanges["autoReportOnStartup"];
  if (typeof autoStartup === "boolean") {
    uiActions.setAutoReportOnStartup(autoStartup);
    applied += 1;
  }
  const ignoredMode = asString(uiChanges["ignoredDisplayMode"]);
  if (ignoredMode === "collapsed" || ignoredMode === "hidden") {
    uiActions.setIgnoredDisplayMode(ignoredMode);
    applied += 1;
  }
  if (Object.keys(configChanges).length > 0) {
    const nextConfig = { ...previousGlobalConfig, global: { ...previousGlobalConfig.global, ...configChanges } } as RulesConfig;
    await store.config.put({ key: "active", config: nextConfig, updatedAt: Date.now() });
    applied += 1;
  }
  return {
    status: "applied",
    undoData: {
      ...(deltaId !== null ? { deltaId } : {}),
      previousUiPrefs,
      previousGlobalConfig,
      changes: changes.map((change) => ({ key: asString(change["key"]), before: asString(change["before"]), after: asString(change["after"]) })),
      applied,
    },
    resultNote: uiT(locale, "tool.preferenceApplied", { count: applied }),
  };
}

async function applyWorkspaceMaintenance(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const action = asString(proposal.payload["action"]);
  const canRecord = options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined;
  if (action === "remove_blocked_reimport") {
    const emailIds = stringList(proposal.payload["emailIds"]);
    if (emailIds.length === 0) return { resultNote: uiT(locale, "tool.maintenanceEmpty") };
    let deltaId: string | null = null;
    if (canRecord) {
      deltaId = await recordProposalDelta({
        sessionId: options.sessionId as string,
        turnId: options.turnId as string,
        label: "Remove blocked re-import records",
        captureTombstones: true,
        captureSyncRewinds: true,
      });
    }
    const removed = await store.deleteTombstones(emailIds);
    return {
      status: "applied",
      undoData: { ...(deltaId !== null ? { deltaId } : {}), removed },
      resultNote: uiT(locale, "tool.maintenanceRemoved", { count: removed }),
    };
  }
  if (action === "clear_all_blocked_reimport") {
    let deltaId: string | null = null;
    if (canRecord) {
      deltaId = await recordProposalDelta({
        sessionId: options.sessionId as string,
        turnId: options.turnId as string,
        label: "Clear all blocked re-import records",
        captureTombstones: true,
        captureSyncRewinds: true,
      });
    }
    const before = await store.tombstones.count();
    await store.clearAllTombstones();
    return {
      status: "applied",
      undoData: { ...(deltaId !== null ? { deltaId } : {}), removed: before },
      resultNote: uiT(locale, "tool.maintenanceCleared", { count: before }),
    };
  }
  if (action === "set_checkpoint_pinned") {
    const checkpointId = asString(proposal.payload["checkpointId"]).trim();
    if (checkpointId.length === 0) return { resultNote: uiT(locale, "tool.maintenanceCheckpointMissing") };
    const checkpoint = await store.getCheckpoint(checkpointId);
    if (checkpoint === undefined) return { resultNote: uiT(locale, "tool.maintenanceCheckpointMissing") };
    const previousPinned = checkpoint.pinned === true;
    const pinned = proposal.payload["pinned"] === true;
    let deltaId: string | null = null;
    if (canRecord) {
      deltaId = await recordProposalDelta({
        sessionId: options.sessionId as string,
        turnId: options.turnId as string,
        label: "Change checkpoint lock",
        checkpointPin: { id: checkpointId, pinned: previousPinned },
      });
    }
    await store.setCheckpointPinned(checkpointId, pinned);
    return {
      status: "applied",
      undoData: { ...(deltaId !== null ? { deltaId } : {}), checkpointId, previousPinned, pinned },
      resultNote: uiT(locale, pinned ? "tool.maintenancePinned" : "tool.maintenanceUnpinned"),
    };
  }
  if (action === "restore_checkpoint") {
    const checkpointId = asString(proposal.payload["checkpointId"]).trim();
    if (checkpointId.length === 0) return { resultNote: uiT(locale, "tool.maintenanceCheckpointMissing") };
    let deltaId: string | null = null;
    if (canRecord) {
      deltaId = await recordProposalDelta({
        sessionId: options.sessionId as string,
        turnId: options.turnId as string,
        label: "Restore workspace checkpoint",
        capturePrompts: PROMPT_STAGE_IDS,
        captureBootstrap: true,
        captureConfig: true,
        captureMemories: true,
        captureProjects: true,
        captureEventChains: true,
        captureAccountDates: true,
        captureUiPrefs: true,
      });
    }
    const { restoreGlobalCheckpoint } = await import("../services/checkpointService");
    await restoreGlobalCheckpoint(checkpointId);
    if (typeof window !== "undefined") window.dispatchEvent(new Event("ci:prompt-policy-updated"));
    return {
      status: "applied",
      undoData: { ...(deltaId !== null ? { deltaId } : {}), checkpointId },
      resultNote: uiT(locale, "tool.maintenanceRestored"),
    };
  }
  if (action === "delete_briefings") {
    const reportIds = stringList(proposal.payload["reportIds"]);
    if (reportIds.length === 0) return { resultNote: uiT(locale, "tool.maintenanceEmpty") };
    const allReports = await store.reports.toArray();
    const targetSet = new Set(reportIds);
    const deletedReports = allReports.filter((report) => targetSet.has(report.id));
    if (deletedReports.length === 0) return { resultNote: uiT(locale, "tool.maintenanceEmpty") };
    const clearLastReportCheckpoint = proposal.payload["clearLastReportCheckpoint"] === true;
    const previousLastReportTs = readLastReportTs();
    let deltaId: string | null = null;
    if (canRecord) {
      deltaId = await recordProposalDelta({
        sessionId: options.sessionId as string,
        turnId: options.turnId as string,
        label: "Delete historical briefings",
        captureReports: true,
      });
    }
    await store.reports.bulkDelete(deletedReports.map((report) => report.id));
    if (clearLastReportCheckpoint) writeLastReportTs(0);
    return {
      status: "applied",
      undoData: {
        ...(deltaId !== null ? { deltaId } : {}),
        deletedReports,
        deletedCount: deletedReports.length,
        ...(clearLastReportCheckpoint ? { clearedLastReportCheckpoint: true, previousLastReportTs } : {}),
      },
      resultNote: uiT(locale, "tool.maintenanceBriefingsDeleted", { count: deletedReports.length }),
    };
  }
  return { resultNote: uiT(locale, "tool.maintenanceUnsupported") };
}

async function applyDataRepair(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const mode = proposal.mode ?? "smart_layered_audit";
  const range = proposal.range ?? "30d";
  const { planDataRepairCandidates, resumeDataRepairJob, runDataRepairJob } = await import("../services/dataRepairEngine");
  const scopeRange = range === "selected" || range === "filtered" ? "all" : range;
  const overwriteManualLocks = proposal.overwriteManualLocks === true;
  const deltaInputBase = options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined
    ? { sessionId: options.sessionId, turnId: options.turnId }
    : null;

  if (mode === "clean_tags_only") {
    const config = await store.getConfig();
    const activeRuleNames = config.rules.filter((rule) => rule.enabled).map((rule) => rule.name);
    const audit = await inspectAndCleanStoreTags(store, {
      dryRun: true,
      overridesMap: getOverridesSnapshot(),
      activeRuleNames,
    });
    const taggedEmailIds = new Set<string>();
    for (const item of await store.items.toArray()) {
      const raw = item.ext["extra_tags"];
      if (Array.isArray(raw) && raw.length > 0) taggedEmailIds.add(item.emailId);
    }
    for (const emailId of Object.keys(getOverridesSnapshot())) taggedEmailIds.add(emailId);
    for (const emailId of audit.orphanOverrideEmailIds) taggedEmailIds.add(emailId);
    const affectedEmailIds = [...taggedEmailIds];
    const deltaId = deltaInputBase === null
      ? null
      : await recordProposalDelta({
        ...deltaInputBase,
        label: "Clean tags only",
        ...(affectedEmailIds.length > 0 ? { affectedEmailIds } : {}),
      });
    let usedUiRepairSnapshot = false;
    if (deltaId === null && affectedEmailIds.length > 0) {
      const { captureUiDataRepairSnapshot } = await import("../services/chatDeltaService");
      await captureUiDataRepairSnapshot(affectedEmailIds);
      usedUiRepairSnapshot = true;
    }
    const applied = await inspectAndCleanStoreTags(store, {
      dryRun: false,
      overridesMap: getOverridesSnapshot(),
      activeRuleNames,
    });
    const validIds = new Set((await store.emails.toCollection().primaryKeys()).map(String));
    const pruned = pruneOrphanOverrides(validIds);
    return {
      status: "applied",
      undoData: {
        removedTags: applied.removedTagCount,
        ...(deltaId !== null ? { deltaId } : {}),
        ...(usedUiRepairSnapshot ? { usedUiRepairSnapshot: true } : {}),
      },
      resultNote: uiT(locale, "tool.dataRepairTagsApplied", {
        tags: applied.removedTagCount,
        orphans: applied.orphanOverrideEmailIds.length + pruned.length,
      }),
    };
  }

  if (mode === "config_checkpoint_only") {
    const previousAccountDates = getAccountAiMinDates();
    let createdCheckpointId: string | undefined;
    if (proposal.createCheckpointNote !== undefined && proposal.createCheckpointNote.trim().length > 0) {
      const { createGlobalCheckpoint } = await import("../services/checkpointService");
      const created = await createGlobalCheckpoint(proposal.createCheckpointNote);
      createdCheckpointId = created.id;
    }
    const deltaId = deltaInputBase === null
      ? null
      : await recordProposalDelta({
        ...deltaInputBase,
        label: "Save checkpoint or account date",
        captureAccountDates: true,
        ...(createdCheckpointId !== undefined ? { createdCheckpointId } : {}),
      });
    if (proposal.accountMinDates !== undefined) {
      const { setAccountAiMinDate } = await import("../services/runtimeSupport");
      for (const [accountId, isoDate] of Object.entries(proposal.accountMinDates)) {
        setAccountAiMinDate(accountId, isoDate);
      }
    }
    return {
      status: "applied",
      undoData: {
        ...(deltaId !== null ? { deltaId } : {}),
        ...(createdCheckpointId !== undefined ? { createdCheckpointId } : {}),
        previousAccountDates,
      },
      resultNote: uiT(locale, "tool.dataRepairCheckpointApplied"),
    };
  }

  if (mode === "resume_paused") {
    const checkpoint = await store.getRepairCheckpoint();
    if (checkpoint === undefined || checkpoint.pendingEmailIds.length === 0) {
      return { resultNote: uiT(locale, "tool.dataRepairResumeMissing") };
    }
    const deltaId = deltaInputBase === null
      ? null
      : await recordProposalDelta({
        ...deltaInputBase,
        label: "Resume paused data repair",
        captureEventChains: true,
        affectedEmailIds: checkpoint.pendingEmailIds,
      });
    const progress = await resumeDataRepairJob({ locale });
    return {
      status: "applied",
      undoData: {
        ...(deltaId !== null ? { deltaId } : {}),
        ...(deltaId === null ? { usedUiRepairSnapshot: true } : {}),
      },
      resultNote: progress.running
        ? uiT(locale, "tool.dataRepairStarted")
        : uiT(locale, "tool.dataRepairApplied", {
          repaired: progress.repairedCount,
          skipped: progress.skippedCount,
          failed: progress.failedCount,
        }),
    };
  }

  const plan = await planDataRepairCandidates({
    range: scopeRange,
    ...(proposal.accountId !== undefined && proposal.accountId !== null ? { accountId: proposal.accountId } : {}),
    ...(proposal.explicitEmailIds !== undefined ? { explicitEmailIds: proposal.explicitEmailIds } : {}),
    ...(overwriteManualLocks ? { overwriteManualLocks: true } : {}),
  });
  const previousAccountDates = proposal.accountMinDates !== undefined ? getAccountAiMinDates() : undefined;
  let createdCheckpointId: string | undefined;
  if (proposal.createCheckpointNote !== undefined && proposal.createCheckpointNote.trim().length > 0) {
    const { createGlobalCheckpoint } = await import("../services/checkpointService");
    const created = await createGlobalCheckpoint(proposal.createCheckpointNote);
    createdCheckpointId = created.id;
  }
  const deltaId = deltaInputBase === null
    ? null
    : await recordProposalDelta({
      ...deltaInputBase,
      label: "Apply data repair",
      captureEventChains: true,
      ...(proposal.accountMinDates !== undefined ? { captureAccountDates: true } : {}),
      ...(plan.candidates.length > 0 ? { affectedEmailIds: plan.candidates.map((email) => email.id) } : {}),
      ...(createdCheckpointId !== undefined ? { createdCheckpointId } : {}),
    });
  if (proposal.accountMinDates !== undefined) {
    const { setAccountAiMinDate } = await import("../services/runtimeSupport");
    for (const [accountId, isoDate] of Object.entries(proposal.accountMinDates)) {
      setAccountAiMinDate(accountId, isoDate);
    }
  }
  const progress = await runDataRepairJob({
    mode,
    scope: {
      range: scopeRange,
      accountId: proposal.accountId ?? null,
      ...(proposal.explicitEmailIds !== undefined ? { explicitEmailIds: proposal.explicitEmailIds } : {}),
      ...(overwriteManualLocks ? { overwriteManualLocks: true } : {}),
    },
    ...(overwriteManualLocks ? { overwriteManualLocks: true } : {}),
    locale,
  });
  const resultNote = progress.running
    ? uiT(locale, "tool.dataRepairStarted")
    : uiT(locale, "tool.dataRepairApplied", {
      repaired: progress.repairedCount,
      skipped: progress.skippedCount,
      failed: progress.failedCount,
    });
  return {
    status: "applied",
    undoData: {
      ...(deltaId !== null ? { deltaId } : {}),
      ...(createdCheckpointId !== undefined ? { createdCheckpointId } : {}),
      ...(previousAccountDates !== undefined ? { previousAccountDates } : {}),
    },
    resultNote,
  };
}

export async function rerunSelectedEmailAfterPromptUpdate(params: {
  emailId: string;
  locale: LocaleCode;
  sessionId?: string;
  turnId?: string;
}): Promise<ReprocessResult> {
  if (params.sessionId !== undefined && params.turnId !== undefined) {
    await recordProposalDelta({
      sessionId: params.sessionId,
      turnId: params.turnId,
      label: "Rerun selected email with updated prompt",
      captureEventChains: true,
      affectedEmailIds: [params.emailId],
    });
  }
  const { forceReprocessEmail } = await import("../services/runtime");
  return forceReprocessEmail(params.emailId, params.locale);
}

function enforceWriteLimits(proposal: ToolProposal, locale: LocaleCode): string | null {
  const payload = proposal.payload;
  if (proposal.tool === "propose_rule_patch") {
    const patch = payload["patch"];
    const operations = isRecord(patch) && Array.isArray(patch["operations"]) ? patch["operations"] : [];
    if (operations.length > 50) return uiT(locale, "tool.writeLimitExceeded");
  } else if (proposal.tool === "generate_custom_report") {
    if (asString(payload["customInstruction"]).length > 4000) return uiT(locale, "tool.writeLimitExceeded");
  } else if (proposal.tool === "organize_project_table") {
    const columns = Array.isArray(payload["columns"]) ? payload["columns"] : [];
    const rows = Array.isArray(payload["rows"]) ? payload["rows"] : [];
    if (columns.length > 30 || rows.length > 300) return uiT(locale, "tool.writeLimitExceeded");
  } else if (proposal.tool === "propose_prompt_update") {
    if ((proposal.updates?.length ?? 0) > 10) return uiT(locale, "tool.writeLimitExceeded");
  } else if (proposal.tool === "propose_locked_edits") {
    const operations = Array.isArray(payload["operations"]) ? payload["operations"] : [];
    if (operations.length > 200) return uiT(locale, "tool.writeLimitExceeded");
  } else if (proposal.tool === "propose_project_manage") {
    const operations = Array.isArray(payload["operations"]) ? payload["operations"] : [];
    if (operations.length > 20) return uiT(locale, "tool.writeLimitExceeded");
  } else if (proposal.tool === "propose_workspace_maintenance") {
    const action = asString(payload["action"]);
    const emailIds = Array.isArray(payload["emailIds"]) ? payload["emailIds"] : [];
    const tombstoneCount = typeof payload["tombstoneCount"] === "number" ? payload["tombstoneCount"] : 0;
    if (action === "remove_blocked_reimport" && emailIds.length > 500) return uiT(locale, "tool.writeLimitExceeded");
    if (action === "clear_all_blocked_reimport" && tombstoneCount > 2000) return uiT(locale, "tool.writeLimitExceeded");
  }
  return null;
}

async function applyLockedEdits(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const rawOperations = proposal.payload["operations"];
  const sanitized = sanitizeProposeLockedEditsArgs({ items: rawOperations });
  if (sanitized.error === "too_many") return { resultNote: uiT(locale, "tool.writeLimitExceeded") };
  if (sanitized.items.length === 0) return { resultNote: uiT(locale, "tool.lockedEditsEmpty") };
  const emailIds = sanitized.items.filter((item) => item.targetType === "email").map((item) => item.emailId);
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply locked modification",
      ...(emailIds.length > 0 ? { affectedEmailIds: emailIds } : {}),
      captureProjects: true,
    });
  }
  let applied = 0;
  for (const item of sanitized.items) {
    if (item.targetType === "email") {
      if (item.mode === "unlock") {
        await releaseEmailLockedModification(store, item.emailId);
        applied += 1;
        continue;
      }
      const existing = getEmailOverride(item.emailId);
      const changes: EmailLockedModificationChanges = {};
      if (item.ruleId !== undefined) changes.ruleId = item.ruleId;
      if (item.extraTags !== undefined) changes.extraTags = sanitizeEmailTags(item.extraTags, { reservedKeys: item.ruleId !== null && item.ruleId !== undefined ? [item.ruleId] : [] });
      if (item.priority !== undefined) changes.priority = item.priority;
      if (item.title !== undefined) changes.title = item.title;
      if (item.summary !== undefined) changes.summary = item.summary;
      if (item.fields !== undefined) changes.fields = { ...(existing?.fields ?? {}), ...item.fields };
      const result = await applyEmailLockedModification(store, item.emailId, changes);
      if (result !== null) applied += 1;
      continue;
    }
    if (item.mode === "unlock") {
      projectActions.unlockCell(item.projectId, item.rowId, item.colKey);
    } else {
      projectActions.lockCell(item.projectId, item.rowId, item.colKey, item.value);
    }
    applied += 1;
  }
  return {
    status: "applied",
    undoData: { ...(deltaId !== null ? { deltaId } : {}), applied },
    resultNote: uiT(locale, "tool.lockedEditsApplied", { count: applied }),
  };
}
export async function applyProposal(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions = {},
): Promise<void> {
  if (proposal.status !== "pending") return;
  if (inFlightProposalIds.has(proposal.id)) return;
  inFlightProposalIds.add(proposal.id);
  const { sessionId, turnId } = options;
  const patch = (next: Partial<ToolProposal>): void => {
    if (sessionId !== undefined && turnId !== undefined) chatActions.updateProposal(sessionId, turnId, proposal.id, next);
  };
  const canRecord = options.recordDelta !== false && sessionId !== undefined && turnId !== undefined;
  try {
    const limitNote = enforceWriteLimits(proposal, locale);
    if (limitNote !== null) {
      patch({ resultNote: limitNote });
      return;
    }
    if (proposal.kind === "prompt_update" || proposal.tool === "propose_prompt_update") {
      patch(await applyPromptUpdate(proposal, locale, options));
    } else if (proposal.kind === "event_chain_update" || proposal.tool === "propose_event_chain_update") {
      patch(await applyEventChainUpdate(proposal, locale, options));
    } else if (proposal.kind === "email_governance" || proposal.tool === "propose_email_governance") {
      patch(await applyEmailGovernance(proposal, locale, options));
    } else if (proposal.kind === "project_manage" || proposal.tool === "propose_project_manage") {
      patch(await applyProjectManage(proposal, locale, options));
    } else if (proposal.kind === "workspace_preferences" || proposal.tool === "propose_workspace_preferences") {
      patch(await applyWorkspacePreferences(proposal, locale, options));
    } else if (proposal.kind === "workspace_maintenance" || proposal.tool === "propose_workspace_maintenance") {
      patch(await applyWorkspaceMaintenance(proposal, locale, options));
    } else if (proposal.kind === "data_repair" || proposal.tool === "propose_data_repair") {
      patch(await applyDataRepair(proposal, locale, options));
    } else if (proposal.kind === "locked_edits" || proposal.tool === "propose_locked_edits") {
      patch(await applyLockedEdits(proposal, locale, options));
    } else if (proposal.tool === "propose_rule_patch") {
      const selectedIndices = options.selectedOpIndices !== undefined && options.selectedOpIndices.length > 0
        ? [...options.selectedOpIndices]
        : numberArray(proposal.payload["selectedOpIndices"]);
      const rerunIds = options.rerun === undefined ? [] : unlockedIds(options.rerun.emailIds);
      const rawUiChanges = proposal.payload["uiPrefChanges"];
      const uiPrefChanges = Array.isArray(rawUiChanges) ? rawUiChanges.filter((entry): entry is Record<string, unknown> => isRecord(entry)) : [];
      if (canRecord) {
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Apply rule patch",
          captureRulesConfig: true,
          ...(uiPrefChanges.length > 0 ? { captureUiPrefs: true } : {}),
          ...(rerunIds.length > 0 ? { affectedEmailIds: rerunIds, captureEventChains: true } : {}),
        });
      }
      const applied = await applyRulePatch(proposal, selectedIndices, options.rerun);
      let proposalPatch: Partial<ToolProposal> = applied.proposalPatch;
      if (uiPrefChanges.length > 0) {
        const ui = getUiSnapshot();
        const previousUiPrefs = {
          theme: ui.theme,
          accentColor: ui.accentColor,
          autoReportOnStartup: ui.autoReportOnStartup,
          ignoredDisplayMode: ui.ignoredDisplayMode,
        };
        for (const change of uiPrefChanges) {
          const key = asString(change["key"]);
          const after = asString(change["after"]);
          if (key === "theme" && (after === "light" || after === "dark" || after === "system")) uiActions.setTheme(after);
          else if (key === "accentColor" && after.length > 0) uiActions.setAccentColor(after);
          else if (key === "autoReportOnStartup") uiActions.setAutoReportOnStartup(after === "true");
          else if (key === "ignoredDisplayMode" && (after === "collapsed" || after === "hidden")) uiActions.setIgnoredDisplayMode(after);
        }
        proposalPatch = {
          ...proposalPatch,
          undoData: { ...(proposalPatch.undoData ?? {}), previousUiPrefs },
        };
      }
      patch(proposalPatch);
      if (applied.rerunIds.length > 0) {
        const started = await runRerunJob([...applied.rerunIds]);
        const suffix = started
          ? uiT(locale, "tool.rulePatchRerunResult", { count: applied.rerunIds.length })
          : uiT(locale, "tool.rulePatchRerunSkipped");
        patch({ resultNote: `${applied.appliedCount} / ${suffix}` });
      }
    } else if (proposal.tool === "generate_custom_report") {
      const result = await applyReport(proposal);
      if (canRecord) {
        const reportId = result.undoData?.["reportId"];
        if (typeof reportId === "string" && reportId.length > 0) {
          await recordProposalDelta({
            sessionId: sessionId as string,
            turnId: turnId as string,
            label: "Generate custom briefing",
            createdReportId: reportId,
          });
        }
      }
      patch(result);
    } else if (proposal.tool === "organize_project_table") {
      if (canRecord) {
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Update project table",
          captureProjects: true,
        });
      }
      patch(applyProjectTable(proposal));
    } else if (proposal.tool === "write_memory") {
      if (canRecord) {
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Save memory note",
          captureMemories: true,
        });
      }
      patch(applyMemory(proposal));
    } else if (proposal.tool === "propose_local_cleanup") {
      patch(await applyCleanup(proposal, locale, options));
    }
  } catch (error) {
    const { formatCoreError } = await import("../services/runtime");
    patch({ resultNote: formatCoreError(error, locale) });
  } finally {
    inFlightProposalIds.delete(proposal.id);
  }
}

export async function applyToolProposal(
  sessionId: string,
  turnId: string,
  proposalId: string,
  selectedOpIndices: readonly number[] = [],
  rerun?: RulePatchRerunSelection,
  locale: LocaleCode = "en-US",
): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null) return;
  await applyProposal(proposal, locale, {
    sessionId,
    turnId,
    selectedOpIndices,
    ...(rerun !== undefined ? { rerun } : {}),
  });
}

export async function undoToolProposal(sessionId: string, turnId: string, proposalId: string): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "applied") return;
  try {
    await stopAndDrainActiveJob();
    if (proposal.kind === "prompt_update" || proposal.tool === "propose_prompt_update") {
      const previous = proposal.undoData?.["previousPolicies"];
      if (isRecord(previous)) {
        await store.restorePromptPoliciesSnapshot(previous as Partial<Record<PromptStageId, PromptPolicyRecord>>);
      }
      const previousBootstrap = proposal.undoData?.["previousBootstrapPrompt"];
      if (typeof previousBootstrap === "string") {
        uiActions.setBootstrapPrompt(previousBootstrap);
        markBootstrapGuidanceCustomized(previousBootstrap);
      }
      if (typeof window !== "undefined") window.dispatchEvent(new Event("ci:prompt-policy-updated"));
    } else if (proposal.kind === "event_chain_update" || proposal.tool === "propose_event_chain_update") {
      const chainsJson = asString(proposal.undoData?.["previousEventChainsJson"]);
      const nodesJson = asString(proposal.undoData?.["previousEventNodesJson"]);
      const suppressionsJson = asString(proposal.undoData?.["previousEventChainSuppressionsJson"]);
      if (chainsJson.length > 0 && nodesJson.length > 0) {
        const chains = JSON.parse(chainsJson) as EventChainRecord[];
        const nodes = JSON.parse(nodesJson) as EventNodeRecord[];
        const suppressions = suppressionsJson.length > 0 ? JSON.parse(suppressionsJson) as EventChainSuppressionRecord[] : undefined;
        await store.replaceAllEventChainsAndNodes(chains, nodes, suppressions);
        const snapshotsRaw = proposal.undoData?.["previousSuppressedItemSnapshots"];
        const capturedTrue = new Set<string>();
        if (Array.isArray(snapshotsRaw)) {
          for (const entry of snapshotsRaw) {
            if (isRecord(entry) && entry["prevChainSuppressed"] === true && typeof entry["itemId"] === "string") capturedTrue.add(entry["itemId"]);
          }
        }
        const restoredEmailIds = new Set<string>();
        for (const chain of chains) for (const emailId of chain.boundEmailIds) restoredEmailIds.add(emailId);
        for (const node of nodes) if (node.emailId !== null) restoredEmailIds.add(node.emailId);
        if (restoredEmailIds.size > 0) {
          const items = await store.items.where("emailId").anyOf([...restoredEmailIds]).toArray();
          const toPut: ExtractedItem[] = [];
          for (const item of items) {
            const shouldBeSuppressed = capturedTrue.has(item.id);
            const isSuppressed = item.ext["chain_suppressed"] === true;
            if (shouldBeSuppressed === isSuppressed) continue;
            const ext = { ...item.ext };
            if (shouldBeSuppressed) ext["chain_suppressed"] = true;
            else delete ext["chain_suppressed"];
            toPut.push({ ...item, ext });
          }
          if (toPut.length > 0) await store.items.bulkPut(toPut);
        }
      }
      const previousProjects = proposal.undoData?.["previousProjects"];
      if (Array.isArray(previousProjects)) projectActions.replaceAllProjects(previousProjects);
      const previousRulesConfig = proposal.undoData?.["previousRulesConfig"];
      if (isRecord(previousRulesConfig)) {
        await store.config.put({ key: "active", config: previousRulesConfig as unknown as RulesConfig, updatedAt: Date.now() });
      }
    } else if (proposal.kind === "email_governance" || proposal.tool === "propose_email_governance") {
      const deltaId = asString(proposal.undoData?.["deltaId"]);
      if (deltaId.length > 0) await revertChatDeltaById(deltaId);
    } else if (proposal.kind === "project_manage" || proposal.tool === "propose_project_manage") {
      const deltaId = asString(proposal.undoData?.["deltaId"]);
      if (deltaId.length > 0) {
        await revertChatDeltaById(deltaId);
      } else {
        const previousProjects = proposal.undoData?.["previousProjects"];
        if (Array.isArray(previousProjects)) projectActions.replaceAllProjects(previousProjects);
      }
    } else if (proposal.kind === "workspace_preferences" || proposal.tool === "propose_workspace_preferences") {
      const deltaId = asString(proposal.undoData?.["deltaId"]);
      if (deltaId.length > 0) {
        await revertChatDeltaById(deltaId);
      } else {
        const previousUiPrefs = proposal.undoData?.["previousUiPrefs"];
        if (isRecord(previousUiPrefs)) {
          const theme = asString(previousUiPrefs["theme"]);
          if (theme === "light" || theme === "dark" || theme === "system") uiActions.setTheme(theme);
          const accent = asString(previousUiPrefs["accentColor"]);
          if (accent.length > 0) uiActions.setAccentColor(accent);
          const auto = previousUiPrefs["autoReportOnStartup"];
          if (typeof auto === "boolean") uiActions.setAutoReportOnStartup(auto);
          const mode = asString(previousUiPrefs["ignoredDisplayMode"]);
          if (mode === "collapsed" || mode === "hidden") uiActions.setIgnoredDisplayMode(mode);
        }
        const previousGlobalConfig = proposal.undoData?.["previousGlobalConfig"];
        if (isRecord(previousGlobalConfig)) {
          await store.config.put({ key: "active", config: previousGlobalConfig as unknown as RulesConfig, updatedAt: Date.now() });
        }
      }
    } else if (proposal.kind === "workspace_maintenance" || proposal.tool === "propose_workspace_maintenance") {
      const deltaId = asString(proposal.undoData?.["deltaId"]);
      if (deltaId.length > 0) {
        await revertChatDeltaById(deltaId);
      } else {
        const deletedReports = proposal.undoData?.["deletedReports"];
        if (Array.isArray(deletedReports) && deletedReports.length > 0) {
          await store.reports.bulkPut([...deletedReports]);
        }
        const checkpointId = asString(proposal.undoData?.["checkpointId"]);
        const previousPinned = proposal.undoData?.["previousPinned"];
        if (checkpointId.length > 0 && typeof previousPinned === "boolean") {
          await store.setCheckpointPinned(checkpointId, previousPinned);
        }
      }
      if (proposal.undoData?.["clearedLastReportCheckpoint"] === true) {
        const previousLastReportTs = proposal.undoData?.["previousLastReportTs"];
        if (typeof previousLastReportTs === "number") writeLastReportTs(previousLastReportTs);
      }
    } else if (proposal.kind === "data_repair" || proposal.tool === "propose_data_repair") {
      const undoData = proposal.undoData ?? {};
      const deltaId = asString(undoData["deltaId"]);
      if (deltaId.length > 0) {
        await revertChatDeltaById(deltaId);
      } else if (undoData["usedUiRepairSnapshot"] === true) {
        await undoLastUiDataRepair();
      }
      const createdCheckpointId = asString(undoData["createdCheckpointId"]);
      if (createdCheckpointId.length > 0 && await store.getCheckpoint(createdCheckpointId) !== undefined) {
        await store.deleteCheckpoint(createdCheckpointId);
      }
      if (isRecord(undoData["previousAccountDates"])) {
        replaceAccountAiMinDates(stringRecord(undoData["previousAccountDates"]));
      }
    } else if (proposal.tool === "propose_rule_patch") {
      const snapshotId = asNumber(proposal.undoData?.["snapshotId"]);
      if (snapshotId !== null) await store.rollbackToSnapshot(snapshotId);
      const previousUiPrefs = proposal.undoData?.["previousUiPrefs"];
      if (isRecord(previousUiPrefs)) {
        const theme = asString(previousUiPrefs["theme"]);
        if (theme === "light" || theme === "dark" || theme === "system") uiActions.setTheme(theme);
        const accent = asString(previousUiPrefs["accentColor"]);
        if (accent.length > 0) uiActions.setAccentColor(accent);
        const auto = previousUiPrefs["autoReportOnStartup"];
        if (typeof auto === "boolean") uiActions.setAutoReportOnStartup(auto);
        const mode = asString(previousUiPrefs["ignoredDisplayMode"]);
        if (mode === "collapsed" || mode === "hidden") uiActions.setIgnoredDisplayMode(mode);
      }
    } else if (proposal.tool === "write_memory") {
      const noteId = asString(proposal.undoData?.["noteId"]);
      const previous = proposal.undoData?.["previousNote"];
      memoryActions.restoreNoteSnapshot(noteId, isRecord(previous) ? previous as unknown as MemoryNote : null);
      memoryActions.dismissToast();
    } else if (proposal.tool === "organize_project_table") {
      if (proposal.undoData?.["existed"] === true) {
        const previous = proposal.undoData["previousProject"];
        projectActions.restoreProjectSnapshot(isRecord(previous) ? previous as unknown as TrackedProject : null);
      } else {
        const createdId = asString(proposal.undoData?.["createdProjectId"]);
        if (createdId.length > 0) projectActions.deleteProject(createdId);
      }
    } else if (proposal.tool === "generate_custom_report") {
      const reportId = asString(proposal.undoData?.["reportId"]);
      if (reportId.length > 0) await store.reports.delete(reportId);
      const previousLastReportTs = proposal.undoData?.["previousLastReportTs"];
      if (typeof previousLastReportTs === "number") writeLastReportTs(previousLastReportTs);
    } else if (proposal.kind === "locked_edits" || proposal.tool === "propose_locked_edits") {
      const deltaId = asString(proposal.undoData?.["deltaId"]);
      if (deltaId.length > 0) await revertChatDeltaById(deltaId);
    } else if (proposal.tool === "propose_local_cleanup") {
      const recycleId = asString(proposal.undoData?.["recycleSnapshotId"]);
      const deltaId = asString(proposal.undoData?.["deltaId"]);
      if (recycleId.length > 0) {
        const { restoreCleanupRecycleSnapshot } = await import("../services/cleanupRecycleService");
        await restoreCleanupRecycleSnapshot(store, recycleId);
      }
      if (deltaId.length > 0) await store.deleteChatDeltas([deltaId]);
    }
    patchProposal(sessionId, turnId, proposalId, { status: "undone" });
  } catch {
    return;
  }
}
export function dismissToolProposal(sessionId: string, turnId: string, proposalId: string): void {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "pending") return;
  patchProposal(sessionId, turnId, proposalId, { status: "dismissed" });
}
export async function continueDependentProposals(
  sessionId: string,
  turnId: string,
  prerequisiteProposalId: string,
  locale: LocaleCode = "en-US",
): Promise<number> {
  const turn = findSession(sessionId)?.turns.find((entry) => entry.id === turnId);
  if (turn === undefined) return 0;
  const dependents = (turn.proposals ?? []).filter(
    (entry) => entry.dependsOnProposalId === prerequisiteProposalId && entry.status === "pending",
  );
  for (const dependent of dependents) {
    await applyProposal(dependent, locale, { sessionId, turnId });
  }
  return dependents.length;
}

export async function applyLockedEditsAndContinue(
  sessionId: string,
  turnId: string,
  proposalId: string,
  locale: LocaleCode = "en-US",
): Promise<void> {
  await applyToolProposal(sessionId, turnId, proposalId, [], undefined, locale);
  await continueDependentProposals(sessionId, turnId, proposalId, locale);
}