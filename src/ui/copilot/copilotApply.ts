import { MAX_EVENT_CHAIN_NODES, PROMPT_STAGE_IDS, computeScopedEventChainInverseDelta, inspectAndCleanStoreTags, isCanonicalEventStage, isEventChainNodeLimitError, normalizeTopicKey, sanitizeEditableDirective, sanitizeEmailTags, uiT } from "../../index";
import type { CanonicalEventStage, CleanupTombstoneRecord, EventChainRecord, EventChainSuppressionRecord, EventNodeRecord, ExtractedItem, GenerateReportParams, LocaleCode, PromptPolicyRecord, PromptStageId, ReportFilters, RulePriority, RulesConfig, ScopedEventChainInverseDelta, SlotName } from "../../index";
import type { DeletedEventChainsSnapshot } from "../services/eventChainService";
import { clearSavedReportCheckpointTs, engine, getSavedReportCheckpointTs, readLastReportTs, runReportJob, runRerunJob, saveReportCheckpointTs, stopAndDrainActiveJob, store, writeLastReportTs } from "../services/runtime";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "../services/runtimeSupport";
import { markBootstrapGuidanceCustomized } from "../services/promptPolicyStore";
import type { CleanupMode, CleanupStage, LocalCleanupFilter } from "../services/localCleanupEngine";
import { chatActions, findSession, type CopilotTurnError, type ToolProposal } from "../state/chatStore";
import { classifyCopilotError, COPILOT_ACTION_WATCHDOG_MS, CopilotWatchdogTimeoutError } from "../services/copilotRuntime";
import { applyEmailLockedModification, getEmailOverride, getOverridesSnapshot, pruneOrphanOverrides, releaseEmailLockedModification, type EmailLockedModificationChanges } from "../state/manualOverrideStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { setRadarAcknowledgedInPlace } from "../state/radarStore";
import { memoryActions, type MemoryNote } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions, toProjectRow, type ProjectTablePatchInput, type TrackedProject } from "../state/projectStore";
import type { RulePatchRerunSelection } from "./RulePatchScopeSection";
import { revertChatDeltaById, undoLastUiDataRepair, type RecordChatTurnDeltaInput } from "../services/chatDeltaService";
import type { ReprocessResult } from "../services/reprocessService";
import { deleteProposalSnapshot, getProposalSnapshot, sanitizeMemoryScope, sanitizeOrganizeProjectTableArgs, sanitizeProposeLockedEditsArgs, VALID_EVENT_CHAIN_ACTIONS } from "./copilotToolRunner";

const inFlightProposalIds = new Set<string>();

export const LARGE_BATCH_WARNING_THRESHOLD = 50;
export const BATCH_APPLY_CHUNK_SIZE = 80;
export const DELETE_CHAINS_CHUNK_SIZE = 80;

export function runWithHeartbeatWatchdog<T>(
  work: (heartbeat: () => void) => Promise<T>,
  timeoutMs: number = COPILOT_ACTION_WATCHDOG_MS,
): Promise<T> {
  const effectiveTimeout = Number.isFinite(timeoutMs) && timeoutMs > 0 ? Math.floor(timeoutMs) : COPILOT_ACTION_WATCHDOG_MS;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let settled = false;
  let rejectTimeout: ((reason: unknown) => void) | null = null;
  const arm = (): void => {
    if (settled) return;
    if (timer !== null) clearTimeout(timer);
    timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      rejectTimeout?.(new CopilotWatchdogTimeoutError(effectiveTimeout));
    }, effectiveTimeout);
  };
  const timeoutPromise = new Promise<T>((_resolve, reject) => {
    rejectTimeout = reject;
  });
  arm();
  return Promise.race([work(arm), timeoutPromise]).finally(() => {
    settled = true;
    if (timer !== null) clearTimeout(timer);
  });
}

function mergeDeletedSnapshots(
  previous: DeletedEventChainsSnapshot | null,
  next: DeletedEventChainsSnapshot,
): DeletedEventChainsSnapshot {
  if (previous === null) return next;
  return {
    deletedChains: [...previous.deletedChains, ...next.deletedChains],
    deletedNodes: [...previous.deletedNodes, ...next.deletedNodes],
    previousSuppressions: [...previous.previousSuppressions, ...next.previousSuppressions],
    addedSuppressionIds: [...new Set([...previous.addedSuppressionIds, ...next.addedSuppressionIds])],
    affectedItemFlags: [...previous.affectedItemFlags, ...next.affectedItemFlags],
  };
}

async function reportChunkedProgress(options: BatchApplyOptions, total: number): Promise<void> {
  if (total <= DELETE_CHAINS_CHUNK_SIZE) return;
  for (let done = DELETE_CHAINS_CHUNK_SIZE; done < total; done += DELETE_CHAINS_CHUNK_SIZE) {
    options.onProgress?.(Math.min(done, total), total);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
}

function proposalChainOperationCount(proposal: ToolProposal): number {
  const operations = proposal.payload["operations"];
  if (!Array.isArray(operations)) return 0;
  let total = 0;
  for (const operation of operations) {
    if (!isRecord(operation) || asString(operation["action"]) !== "delete_chains") continue;
    total += Math.max(stringList(operation["resolvedChainIds"]).length, stringList(operation["chainIds"]).length);
  }
  return total;
}

function proposalSlotName(proposal: ToolProposal): SlotName | undefined {
  if (proposal.tool === "generate_custom_report") return "tier3";
  if (proposal.tool === "propose_data_repair") return "data_repair";
  if (proposal.tool === "organize_project_table") return "table_organize";
  if (proposal.tool === "propose_rule_patch") return "rule_plan";
  if (proposal.tool === "propose_prompt_update") return "config_optimize";
  return undefined;
}

function diagnosticOf(error: unknown, locale: LocaleCode, proposal: ToolProposal): CopilotTurnError {
  const slotName = proposalSlotName(proposal);
  const classified = classifyCopilotError(error, locale, slotName === undefined ? undefined : { slotName });
  return {
    code: classified.code,
    title: classified.title,
    summary: classified.summary,
    suggestion: classified.suggestion,
    retryPrompt: proposal.summary,
    ...(classified.canOpenSettings === undefined ? {} : { canOpenSettings: classified.canOpenSettings }),
    ...(classified.retryable === undefined ? {} : { retryable: classified.retryable }),
    ...(classified.slotName === undefined ? {} : { slotName: classified.slotName }),
    ...(classified.slotLabel === undefined ? {} : { slotLabel: classified.slotLabel }),
    ...(classified.modelName === undefined ? {} : { modelName: classified.modelName }),
    ...(classified.status === undefined ? {} : { status: classified.status }),
  };
}

function projectComparable(project: TrackedProject): string {
  return JSON.stringify({
    name: project.name,
    setName: project.setName ?? null,
    description: project.description ?? null,
    keywordFilters: project.keywordFilters,
    linkedRuleIds: project.linkedRuleIds,
    color: project.color ?? null,
    manualStage: project.manualStage ?? null,
    manualStatusLabel: project.manualStatusLabel ?? null,
  });
}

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
function toProjectTablePatch(payload: Record<string, unknown>): ProjectTablePatchInput {
  const patch: ProjectTablePatchInput = {};
  if (Array.isArray(payload["upsertColumns"])) {
    const columns = payload["upsertColumns"].filter(isRecord).map((entry) => ({
      key: asString(entry["key"]),
      label: asString(entry["label"]),
      ...(entry["hidden"] === true ? { hidden: true } : {}),
    })).filter((column) => column.key.length > 0);
    if (columns.length > 0) patch.upsertColumns = columns;
  }
  if (Array.isArray(payload["deleteColumnKeys"])) {
    const keys = payload["deleteColumnKeys"].filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    if (keys.length > 0) patch.deleteColumnKeys = keys;
  }
  if (Array.isArray(payload["upsertRows"])) {
    const rows = payload["upsertRows"].filter(isRecord).map((entry) => {
      const source = isRecord(entry["cells"]) ? entry["cells"] : {};
      const cells: Record<string, string> = {};
      for (const [key, value] of Object.entries(source)) if (typeof value === "string") cells[key] = value;
      return {
        ...(typeof entry["id"] === "string" ? { id: entry["id"] } : {}),
        ...(typeof entry["emailId"] === "string" ? { emailId: entry["emailId"] } : {}),
        cells,
      };
    });
    if (rows.length > 0) patch.upsertRows = rows;
  }
  if (Array.isArray(payload["updateCells"])) {
    const cells = payload["updateCells"].filter(isRecord).map((entry) => ({
      rowId: asString(entry["rowId"]),
      colKey: asString(entry["colKey"]),
      value: asString(entry["value"]),
    })).filter((entry) => entry.rowId.length > 0 && entry.colKey.length > 0);
    if (cells.length > 0) patch.updateCells = cells;
  }
  if (Array.isArray(payload["deleteRowIds"])) {
    const ids = payload["deleteRowIds"].filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    if (ids.length > 0) patch.deleteRowIds = ids;
  }
  return patch;
}

function applyProjectTable(proposal: ToolProposal, locale: LocaleCode): Partial<ToolProposal> {
  if (asString(proposal.payload["mode"]) === "patch_table") {
    const projectId = asString(proposal.payload["projectId"]);
    if (projectId.length === 0) {
      return { resultNote: uiT(locale, "tool.projectManageEmpty") };
    }
    const patch = toProjectTablePatch(proposal.payload);
    const setName = asString(proposal.payload["setName"]);
    try {
      const result = projectActions.patchAiTable(projectId, patch);
      if (setName.length > 0) projectActions.setProjectSet(projectId, setName);
      if (result.changedCount === 0 && setName.length === 0) {
        return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
      }
      return {
        status: "applied",
        undoData: {
          existed: true,
          previousProject: result.previous,
          updatedProject: result.updated,
          skippedLockedCells: result.skippedLockedCells,
        },
        resultNote: uiT(locale, "tool.projectTableApplied", { count: result.changedCount }),
      };
    } catch (error) {
      return { resultNote: error instanceof Error ? error.message : uiT(locale, "tool.projectTableRejected") };
    }
  }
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
    const after = getProjectsSnapshot().find((project) => project.id === projectId);
    const beforeShape = previous === null ? "" : JSON.stringify({ columns: previous.columns, rows: previous.rows, setName: previous.setName });
    const afterShape = after === undefined ? "" : JSON.stringify({ columns: after.columns, rows: after.rows, setName: after.setName });
    if (previous !== null && beforeShape === afterShape) {
      return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
    }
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
    undoData: {
      noteId: result.note.id,
      previousNote: result.previous,
      scopedMemoriesBefore: result.previous === null ? [] : [result.previous],
      scopedCreatedMemoryIds: result.previous === null ? [result.note.id] : [],
    },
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
    return { status: "dismissed", noOpWarning: true, undoData: { deletedEmails: 0, deletedItems: 0, tombstonesWritten: 0 }, resultNote: uiT(locale, "tool.cleanupAppliedZero") };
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
  const total = targetIds.length;
  options.onProgress?.(0, total);
  const aggregate = { deletedEmails: 0, deletedItems: 0, tombstonesWritten: 0 };
  if (targetIds.length > 200) {
    for (let index = 0; index < targetIds.length; index += 200) {
      const chunk = targetIds.slice(index, index + 200);
      const partial = await executeLocalCleanup({ filter, explicitEmailIds: chunk, mode, source: "ai", stopRunningJobs: index === 0 });
      aggregate.deletedEmails += partial.deletedEmails;
      aggregate.deletedItems += partial.deletedItems;
      aggregate.tombstonesWritten += partial.tombstonesWritten;
      options.onProgress?.(Math.min(index + chunk.length, total), total);
      if (index + chunk.length < targetIds.length) await new Promise((resolve) => setTimeout(resolve, 0));
    }
  } else {
    const partial = await executeLocalCleanup({ filter, explicitEmailIds, mode, source: "ai" });
    aggregate.deletedEmails = partial.deletedEmails;
    aggregate.deletedItems = partial.deletedItems;
    aggregate.tombstonesWritten = partial.tombstonesWritten;
    options.onProgress?.(total, total);
  }
  const result = aggregate;
  deleteProposalSnapshot(proposal.id);
  const resultNote = result.deletedEmails === 0
    ? uiT(locale, "tool.cleanupAppliedZero")
    : mode === "tombstone_clear" && result.tombstonesWritten > 0
      ? uiT(locale, "tool.cleanupAppliedBlock", { emails: result.deletedEmails, items: result.deletedItems })
      : uiT(locale, "tool.cleanupApplied", { emails: result.deletedEmails, items: result.deletedItems });
  const cleanupEffective = result.deletedEmails > 0 || result.deletedItems > 0;
  return {
    status: cleanupEffective ? "applied" : "dismissed",
    ...(cleanupEffective ? {} : { noOpWarning: true }),
    undoData: {
      deletedEmails: result.deletedEmails,
      deletedItems: result.deletedItems,
      tombstonesWritten: result.tombstonesWritten,
      recycleSnapshotId: recycle.id,
      ...(deltaId !== null ? { deltaId } : {}),
    },
    resultNote: cleanupEffective ? resultNote : uiT(locale, "tool.noEffectiveChangeWarning"),
  };
}
export interface ApplyProposalOptions {
  sessionId?: string;
  turnId?: string;
  selectedOpIndices?: readonly number[];
  rerun?: RulePatchRerunSelection;
  recordDelta?: boolean;
  onProgress?: (done: number, total: number) => void;
  watchdogMs?: number;
}

export interface BatchApplyOptions {
  onProgress?: (done: number, total: number) => void;
  watchdogMs?: number;
  locale?: LocaleCode;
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

export function estimateProposalAffectedCount(proposal: ToolProposal): number {
  const payload = proposal.payload;
  if (proposal.tool === "propose_event_chain_update" && Array.isArray(payload["operations"])) {
    let total = 0;
    for (const operation of payload["operations"]) {
      if (!isRecord(operation)) continue;
      const action = asString(operation["action"]);
      if (action === "delete_chains") total += Math.max(stringList(operation["resolvedChainIds"]).length, stringList(operation["chainIds"]).length, 1);
      else if (action === "batch_remove_nodes") total += Math.max(stringList(operation["nodeIds"]).length, 1);
      else if (action === "bind_emails" || action === "unbind_emails") total += Math.max(stringList(operation["emailIds"]).length, 1);
      else if (action === "clean_junk_chains") total += Math.max(asNumber(operation["junkCount"]) ?? 0, 1);
      else if (action === "merge_chains") total += Math.max(stringList(operation["sourceChainIds"]).length + 1, 1);
      else total += 1;
    }
    return Math.max(1, total);
  }
  if (proposal.tool === "propose_email_governance" && Array.isArray(payload["operations"])) {
    let total = 0;
    for (const operation of payload["operations"]) {
      if (!isRecord(operation)) continue;
      total += Math.max(stringList(operation["emailIds"]).length, stringList(operation["itemIds"]).length, 1);
    }
    return Math.max(1, total);
  }
  if (proposal.tool === "propose_locked_edits" && Array.isArray(payload["operations"])) return Math.max(1, payload["operations"].length);
  if (proposal.tool === "propose_local_cleanup") return Math.max(1, asNumber(payload["emailCount"]) ?? 0);
  if (proposal.tool === "propose_project_manage") {
    const operationCount = Array.isArray(payload["operations"]) ? payload["operations"].length : 0;
    return Math.max(1, operationCount, asNumber(payload["affectedEmailCount"]) ?? 0, operationCount + (asNumber(payload["detachedChainCount"]) ?? 0));
  }
  if (proposal.tool === "propose_data_repair") {
    const mode = proposal.mode;
    if (mode === "config_checkpoint_only") {
      return Math.max(1, Array.isArray(payload["accountDateChanges"]) ? payload["accountDateChanges"].length : 0);
    }
    if (mode === "clean_tags_only") {
      const removableTags = asNumber(payload["removableTagCount"]) ?? asNumber(payload["removedTags"]) ?? 0;
      const orphanOverrides = asNumber(payload["orphanOverrideCount"]) ?? asNumber(payload["orphanOverrides"]) ?? 0;
      return Math.max(1, removableTags + orphanOverrides);
    }
    return Math.max(1, asNumber(payload["candidateCount"]) ?? proposal.candidateCount ?? 0);
  }
  if (proposal.tool === "propose_workspace_maintenance") {
    const action = asString(payload["action"]);
    if (action === "remove_blocked_reimport" || action === "clear_all_blocked_reimport") return Math.max(1, asNumber(payload["tombstoneCount"]) ?? 0);
    if (action === "delete_briefings") return Math.max(1, asNumber(payload["reportCount"]) ?? 0);
    return 1;
  }
  if (proposal.tool === "propose_rule_patch") {
    const selected = numberArray(payload["selectedOpIndices"]).length;
    const diffs = Array.isArray(payload["diffs"]) ? payload["diffs"].length : 0;
    return Math.max(1, selected || diffs || 1);
  }
  if (proposal.tool === "organize_project_table") {
    const sum = stringList(payload["deleteRowIds"]).length + stringList(payload["deleteColumnKeys"]).length;
    const cells = Array.isArray(payload["updateCells"]) ? payload["updateCells"].length : 0;
    const rows = Array.isArray(payload["upsertRows"]) ? payload["upsertRows"].length : 0;
    return Math.max(1, sum + cells + rows);
  }
  return 1;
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
  const previousItems = await store.items.toArray();
  const previousSuppressedItemSnapshots = previousItems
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
    });
  }
  const service = await import("../services/eventChainService");
  const config: RulesConfig = { ...previousConfig, global: { ...previousConfig.global } };
  const language = config.global.output_language;
  const progressTotal = Math.max(1, estimateProposalAffectedCount(proposal));
  let progressDone = 0;
  let deletedSnapshot: DeletedEventChainsSnapshot | null = null;
  const reportProgress = (delta: number): void => {
    progressDone += delta;
    options.onProgress?.(Math.min(progressDone, progressTotal), progressTotal);
  };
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
      if (config.global.event_chain_mode === rawMode) continue;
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
      const currentChain = await store.event_chains.get(chainId);
      const titleChanged = title.length > 0 && currentChain?.title !== title;
      const colorChanged = typeof operation["color"] === "string" && currentChain?.color !== operation["color"];
      if (!titleChanged && !colorChanged) continue;
      if (titleChanged) await service.renameEventChain(store, chainId, title);
      if (colorChanged && typeof operation["color"] === "string") {
        await service.updateEventChainMeta(store, chainId, { color: operation["color"], outputLanguage: language });
      }
      applied += 1;
      reportProgress(1);
      continue;
    }
    if (action === "archive_chain") {
      const chainId = await resolveChainId(operation);
      if (chainId === null) continue;
      const archiveTarget = operation["archived"] !== false;
      const currentChain = await store.event_chains.get(chainId);
      if (currentChain !== undefined && (currentChain.isArchived === true) === archiveTarget) continue;
      await service.archiveEventChain(store, chainId, archiveTarget);
      applied += 1;
      reportProgress(1);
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
      for (let index = 0; index < chainIds.length; index += DELETE_CHAINS_CHUNK_SIZE) {
        const chunk = chainIds.slice(index, index + DELETE_CHAINS_CHUNK_SIZE);
        const snapshot = await service.deleteEventChains(store, chunk);
        deletedSnapshot = mergeDeletedSnapshots(deletedSnapshot, snapshot);
        applied += snapshot.deletedChains.length;
        reportProgress(chunk.length);
      }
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
          const result = await service.batchRemoveNodesFromChain(store, targetChainId, nodeIds);
          if (result.deletedSnapshot !== undefined) deletedSnapshot = mergeDeletedSnapshots(deletedSnapshot, result.deletedSnapshot);
          applied += result.removedNodeCount;
          reportProgress(result.removedNodeCount);
          continue;
        }
      }
      let removedCount = 0;
      for (const nodeId of nodeIds) {
        await service.removeNodeFromChain(store, nodeId);
        removedCount += 1;
      }
      applied += removedCount;
      reportProgress(removedCount);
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
      const result = await service.cleanJunkEventChains(store, chainIds.length > 0 ? chainIds : undefined);
      applied += result.removedChainCount;
      reportProgress(result.removedChainCount);
    }
    }
  }
      options.onProgress?.(progressTotal, progressTotal);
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
  const scopedEventChainDelta = computeScopedEventChainInverseDelta(
    { chains: previousChains, nodes: previousNodes, suppressions: previousSuppressions, items: previousItems },
    {
      chains: await store.event_chains.toArray(),
      nodes: await store.event_nodes.toArray(),
      suppressions: await store.listEventChainSuppressions(),
      items: await store.items.toArray(),
    },
  );
  const deltaChanged = scopedEventChainDelta.createdChainIds.length > 0
    || scopedEventChainDelta.upsertedChainsBefore.length > 0
    || scopedEventChainDelta.createdNodeIds.length > 0
    || scopedEventChainDelta.upsertedNodesBefore.length > 0
    || scopedEventChainDelta.createdSuppressionIds.length > 0
    || scopedEventChainDelta.upsertedSuppressionsBefore.length > 0
    || scopedEventChainDelta.affectedItemFlags.length > 0;
  const nextConfig = await store.getConfig();
  const configChanged = JSON.stringify(previousConfig) !== JSON.stringify(nextConfig);
  const projectsChanged = JSON.stringify(previousProjects) !== JSON.stringify(getProjectsSnapshot());
  if (!deltaChanged && !configChanged && !projectsChanged) {
    return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
  }
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply event chain update",
      scopedEventChainDelta,
    });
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
      ...(deletedSnapshot !== null ? { deletedEventChainsSnapshot: deletedSnapshot } : {}),
      scopedEventChainDelta,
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

function buildRadarAckDelta(
  acknowledgedItemIds: readonly string[],
  acknowledgedEmailIds: readonly string[],
  restoredItemIds: readonly string[],
  restoredEmailIds: readonly string[],
): { acknowledgedItemIds: string[]; acknowledgedEmailIds: string[]; restoredItemIds: string[]; restoredEmailIds: string[] } | undefined {
  const unique = (values: readonly string[]): string[] => [...new Set(values)];
  const ackItems = unique(acknowledgedItemIds);
  const ackEmails = unique(acknowledgedEmailIds);
  const restItems = unique(restoredItemIds);
  const restEmails = unique(restoredEmailIds);
  if (ackItems.length === 0 && ackEmails.length === 0 && restItems.length === 0 && restEmails.length === 0) return undefined;
  return {
    acknowledgedItemIds: ackItems,
    acknowledgedEmailIds: ackEmails,
    restoredItemIds: restItems,
    restoredEmailIds: restEmails,
  };
}

async function applyEmailGovernance(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const operations = asGovernanceOperations(proposal.payload["operations"]);
  if (operations.length === 0) return { resultNote: uiT(locale, "tool.emailGovernanceEmpty") };
  const affectedEmailIds = new Set<string>();
  for (const operation of operations) {
    if (operation.action === "set_ignored") for (const emailId of operation.emailIds) affectedEmailIds.add(emailId);
  }
  const beforeEmailRows = affectedEmailIds.size > 0 ? await store.emails.bulkGet([...affectedEmailIds]) : [];
  const beforeIgnored = new Map<string, boolean>();
  for (const email of beforeEmailRows) if (email !== undefined) beforeIgnored.set(email.id, email.isIgnored);
  const total = estimateProposalAffectedCount(proposal);
  let done = 0;
  const deadline = options.watchdogMs !== undefined && options.watchdogMs > 0 ? Date.now() + options.watchdogMs : null;

  const acknowledgedItemIds: string[] = [];
  const acknowledgedEmailIds: string[] = [];
  const restoredItemIds: string[] = [];
  const restoredEmailIds: string[] = [];

  for (const operation of operations) {
    if (operation.action !== "acknowledge_radar") continue;
    const emailIds = [...new Set(operation.emailIds)];
    const itemIds = [...new Set(operation.itemIds)];
    const steps = Math.max(
      Math.ceil(emailIds.length / BATCH_APPLY_CHUNK_SIZE),
      Math.ceil(itemIds.length / BATCH_APPLY_CHUNK_SIZE),
      1,
    );
    for (let step = 0; step < steps; step += 1) {
      if (deadline !== null && Date.now() > deadline) throw new Error("Batch apply watchdog timeout");
      const chunkEmails = emailIds.slice(step * BATCH_APPLY_CHUNK_SIZE, (step + 1) * BATCH_APPLY_CHUNK_SIZE);
      const chunkItems = itemIds.slice(step * BATCH_APPLY_CHUNK_SIZE, (step + 1) * BATCH_APPLY_CHUNK_SIZE);
      if (chunkEmails.length === 0 && chunkItems.length === 0) continue;
      const changed = await setRadarAcknowledgedInPlace({
        itemIds: chunkItems,
        emailIds: chunkEmails,
        acknowledged: operation.acknowledged,
      });
      if (operation.acknowledged) {
        acknowledgedItemIds.push(...changed.changedItemIds);
        acknowledgedEmailIds.push(...changed.changedEmailIds);
      } else {
        restoredItemIds.push(...changed.changedItemIds);
        restoredEmailIds.push(...changed.changedEmailIds);
      }
      done += chunkEmails.length + chunkItems.length;
      options.onProgress?.(Math.min(done, total), total);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const radarAckDelta = buildRadarAckDelta(acknowledgedItemIds, acknowledgedEmailIds, restoredItemIds, restoredEmailIds);
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply mail governance",
      ...(affectedEmailIds.size > 0 ? { affectedEmailIds: [...affectedEmailIds] } : {}),
      ...(radarAckDelta !== undefined ? { radarAckDelta } : {}),
    });
  }

  let applied = 0;
  for (const operation of operations) {
    if (operation.action !== "set_ignored") continue;
    for (let index = 0; index < operation.emailIds.length; index += BATCH_APPLY_CHUNK_SIZE) {
      if (deadline !== null && Date.now() > deadline) throw new Error("Batch apply watchdog timeout");
      const chunk = operation.emailIds.slice(index, index + BATCH_APPLY_CHUNK_SIZE);
      await engine.setIgnored({ emailIds: chunk }, operation.ignored);
      applied += chunk.length;
      done += chunk.length;
      options.onProgress?.(Math.min(done, total), total);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
  }

  const afterEmailRows = affectedEmailIds.size > 0 ? await store.emails.bulkGet([...affectedEmailIds]) : [];
  let ignoredChanged = 0;
  for (const email of afterEmailRows) {
    if (email === undefined) continue;
    if (beforeIgnored.get(email.id) !== email.isIgnored) ignoredChanged += 1;
  }
  const effective = ignoredChanged + (radarAckDelta !== undefined ? 1 : 0);
  if (effective === 0) {
    if (deltaId !== null) await store.deleteChatDeltas([deltaId]);
    return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
  }
  return {
    status: "applied",
    undoData: {
      ...(deltaId !== null ? { deltaId } : {}),
      ...(radarAckDelta !== undefined ? { radarAckDelta } : {}),
      applied: effective,
    },
    resultNote: uiT(locale, "tool.emailGovernanceApplied", { emails: effective }),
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
  const previousProjectIds = new Set(previousProjects.map((project) => project.id));
  const previousEventChains = await store.event_chains.toArray();
  const previousNodes = await store.event_nodes.toArray();
  const previousSuppressions = await store.listEventChainSuppressions();
  const progressTotal = Math.max(1, estimateProposalAffectedCount(proposal));
  let progressDone = 0;
  const reportProgress = (delta: number): void => {
    progressDone += delta;
    options.onProgress?.(Math.min(progressDone, progressTotal), progressTotal);
  };
  let applied = 0;
  for (const operation of operations) {
    const action = asString(operation["action"]);
    if (action === "create_project") {
      const manualStageRaw = operation["manualStage"];
      const manualStage = manualStageRaw === undefined ? undefined : (isCanonicalEventStage(manualStageRaw) ? manualStageRaw : null);
      const color = asString(operation["color"]).trim();
      const created = projectActions.createProject({
        name: asString(operation["name"], "Project"),
        description: asString(operation["description"]),
        setName: asString(operation["setName"]),
        linkedRuleIds: stringList(operation["linkedRuleIds"]),
        keywordFilters: stringList(operation["keywordFilters"]),
        ...(color.length > 0 ? { color } : {}),
        ...(manualStage !== undefined ? { manualStage } : {}),
        ...(asString(operation["manualStatusLabel"]).trim().length > 0 ? { manualStatusLabel: asString(operation["manualStatusLabel"]) } : {}),
      });
      const createdProject = getProjectsSnapshot().find((project) => project.id === created.id);
      if (createdProject !== undefined && createdProject.name.trim().length > 0) applied += 1;
      reportProgress(1);
      continue;
    }
    const projectId = asString(operation["projectId"]).trim();
    if (projectId.length === 0) {
      reportProgress(1);
      continue;
    }
    if (action === "update_project") {
      const beforeProject = getProjectsSnapshot().find((project) => project.id === projectId);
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
      const afterProject = getProjectsSnapshot().find((project) => project.id === projectId);
      if (beforeProject !== undefined && afterProject !== undefined && projectComparable(beforeProject) !== projectComparable(afterProject)) applied += 1;
      reportProgress(1);
      continue;
    }
    if (action === "set_project_ignored") {
      const beforeProject = getProjectsSnapshot().find((project) => project.id === projectId);
      const targetIgnored = operation["ignored"] !== false;
      projectActions.setProjectIgnored(projectId, targetIgnored);
      if (beforeProject !== undefined && beforeProject.isIgnored !== targetIgnored) applied += 1;
      reportProgress(1);
      continue;
    }
    if (action === "delete_project") {
      const beforeProject = getProjectsSnapshot().find((project) => project.id === projectId);
      if (beforeProject === undefined) {
        reportProgress(1);
        continue;
      }
      const chains = await store.event_chains.toArray();
      const detached = chains
        .filter((chain) => chain.projectId === projectId)
        .map((chain) => ({ ...chain, projectId: null, updatedAt: Date.now() }));
      if (detached.length > 0) await store.event_chains.bulkPut(detached);
      projectActions.deleteProject(projectId);
      applied += 1;
      reportProgress(1);
      continue;
    }
    if (action === "bind_or_exclude_emails") {
      const beforeProject = getProjectsSnapshot().find((project) => project.id === projectId);
      const beforeIncluded = new Set(beforeProject?.includedEmailIds ?? []);
      const beforeExcluded = new Set(beforeProject?.excludedEmailIds ?? []);
      for (const emailId of stringList(operation["includeEmailIds"])) projectActions.includeEmail(projectId, emailId);
      for (const emailId of stringList(operation["removeIncludedEmailIds"])) projectActions.removeIncludedEmail(projectId, emailId);
      for (const emailId of stringList(operation["excludeEmailIds"])) projectActions.excludeEmail(projectId, emailId);
      for (const emailId of stringList(operation["removeExcludedEmailIds"])) projectActions.removeExcludedEmail(projectId, emailId);
      const afterProject = getProjectsSnapshot().find((project) => project.id === projectId);
      const afterIncluded = new Set(afterProject?.includedEmailIds ?? []);
      const afterExcluded = new Set(afterProject?.excludedEmailIds ?? []);
      const symmetricDifference = (left: Set<string>, right: Set<string>): number => {
        let count = 0;
        for (const id of left) if (!right.has(id)) count += 1;
        for (const id of right) if (!left.has(id)) count += 1;
        return count;
      };
      const changedCount = symmetricDifference(beforeIncluded, afterIncluded) + symmetricDifference(beforeExcluded, afterExcluded);
      if (changedCount > 0) applied += 1;
      reportProgress(1);
    }
  }
  if (progressDone < progressTotal) options.onProgress?.(progressTotal, progressTotal);
  const afterProjects = getProjectsSnapshot();
  const createdProjectIds = afterProjects.filter((project) => !previousProjectIds.has(project.id)).map((project) => project.id);
  const involvedProjectIds = new Set<string>(createdProjectIds);
  for (const operation of operations) {
    const projectId = asString(operation["projectId"]).trim();
    if (projectId.length > 0) involvedProjectIds.add(projectId);
  }
  const previousById = new Map(previousProjects.map((project) => [project.id, project] as const));
  const scopedProjectsBefore = [...involvedProjectIds]
    .map((projectId) => previousById.get(projectId))
    .filter((project): project is TrackedProject => project !== undefined);
  const afterById = new Map(afterProjects.map((project) => [project.id, project] as const));
  let projectsChanged = afterProjects.length !== previousProjects.length;
  if (!projectsChanged) {
    for (const project of previousProjects) {
      const after = afterById.get(project.id);
      if (after === undefined || JSON.stringify(project) !== JSON.stringify(after)) { projectsChanged = true; break; }
    }
  }
  const scopedEventChainDelta = computeScopedEventChainInverseDelta(
    { chains: previousEventChains, nodes: previousNodes, suppressions: previousSuppressions },
    {
      chains: await store.event_chains.toArray(),
      nodes: await store.event_nodes.toArray(),
      suppressions: await store.listEventChainSuppressions(),
    },
  );
  const deltaChanged = scopedEventChainDelta.createdChainIds.length > 0
    || scopedEventChainDelta.upsertedChainsBefore.length > 0
    || scopedEventChainDelta.createdNodeIds.length > 0
    || scopedEventChainDelta.upsertedNodesBefore.length > 0
    || scopedEventChainDelta.createdSuppressionIds.length > 0
    || scopedEventChainDelta.upsertedSuppressionsBefore.length > 0
    || scopedEventChainDelta.affectedItemFlags.length > 0;
  if (!projectsChanged && !deltaChanged) {
    return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
  }
  let deltaId: string | null = null;
  if (options.recordDelta !== false && options.sessionId !== undefined && options.turnId !== undefined) {
    deltaId = await recordProposalDelta({
      sessionId: options.sessionId,
      turnId: options.turnId,
      label: "Apply project management",
      scopedProjectsBefore: scopedProjectsBefore.map(toProjectRow),
      scopedCreatedProjectIds: createdProjectIds,
      ...(deltaChanged ? { scopedEventChainDelta } : {}),
    });
  }
  return {
    status: "applied",
    undoData: {
      ...(deltaId !== null ? { deltaId } : {}),
      previousProjects,
      previousEventChainsJson: JSON.stringify(previousEventChains),
      scopedProjectsBefore,
      scopedCreatedProjectIds: createdProjectIds,
      scopedEventChainDelta,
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
  if (applied === 0) {
    return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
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
    const allTombstones = await store.listTombstones();
    const wanted = new Set(emailIds);
    const matchedTombstones = allTombstones.filter((record) => wanted.has(record.emailId));
    let removed = 0;
    const total = matchedTombstones.length;
    for (let index = 0; index < matchedTombstones.length; index += BATCH_APPLY_CHUNK_SIZE) {
      const chunk = matchedTombstones.slice(index, index + BATCH_APPLY_CHUNK_SIZE);
      removed += await store.deleteTombstones(chunk.map((record) => record.emailId));
      options.onProgress?.(Math.min(index + chunk.length, total), total);
      if (index + chunk.length < matchedTombstones.length) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (removed === 0) return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
    return {
      status: "applied",
      undoData: { ...(deltaId !== null ? { deltaId } : {}), removed, removedTombstones: matchedTombstones },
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
    const tombstones = await store.listTombstones();
    const before = tombstones.length;
    let removed = 0;
    for (let index = 0; index < tombstones.length; index += BATCH_APPLY_CHUNK_SIZE) {
      const chunk = tombstones.slice(index, index + BATCH_APPLY_CHUNK_SIZE);
      removed += await store.deleteTombstones(chunk.map((record) => record.emailId));
      options.onProgress?.(Math.min(index + chunk.length, before), before);
      if (index + chunk.length < tombstones.length) await new Promise((resolve) => setTimeout(resolve, 0));
    }
    if (removed === 0) return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
    return {
      status: "applied",
      undoData: { ...(deltaId !== null ? { deltaId } : {}), removed, removedTombstones: tombstones },
      resultNote: uiT(locale, "tool.maintenanceCleared", { count: removed }),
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
    if (previousPinned === pinned) return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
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
    const total = estimateProposalAffectedCount(proposal);
    let done = 0;
    const deadline = options.watchdogMs !== undefined && options.watchdogMs > 0 ? Date.now() + options.watchdogMs : null;
    for (let index = 0; index < deletedReports.length; index += BATCH_APPLY_CHUNK_SIZE) {
      if (deadline !== null && Date.now() > deadline) throw new Error("Batch apply watchdog timeout");
      const chunk = deletedReports.slice(index, index + BATCH_APPLY_CHUNK_SIZE);
      await store.reports.bulkDelete(chunk.map((report) => report.id));
      done += chunk.length;
      options.onProgress?.(Math.min(done, total), total);
      await new Promise((resolve) => setTimeout(resolve, 0));
    }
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
  const total = estimateProposalAffectedCount(proposal);
  const deadline = options.watchdogMs !== undefined && options.watchdogMs > 0 ? Date.now() + options.watchdogMs : null;
  let applied = 0;
  let done = 0;
  for (let chunkStart = 0; chunkStart < sanitized.items.length; chunkStart += BATCH_APPLY_CHUNK_SIZE) {
    if (deadline !== null && Date.now() > deadline) throw new Error("Batch apply watchdog timeout");
    const chunk = sanitized.items.slice(chunkStart, chunkStart + BATCH_APPLY_CHUNK_SIZE);
    for (const item of chunk) {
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
      const targetProject = getProjectsSnapshot().find((project) => project.id === item.projectId);
      const targetRow = targetProject?.rows.find((row) => row.id === item.rowId);
      const beforeValue = targetRow?.cells[item.colKey] ?? "";
      const wasLocked = (targetRow?.manuallyEditedCells ?? []).includes(item.colKey);
      if (item.mode === "unlock") {
        if (!wasLocked) continue;
        projectActions.unlockCell(item.projectId, item.rowId, item.colKey);
        applied += 1;
        continue;
      }
      const afterValue = item.value ?? beforeValue;
      if (wasLocked && afterValue === beforeValue) continue;
      projectActions.lockCell(item.projectId, item.rowId, item.colKey, item.value);
      applied += 1;
    }
    done += chunk.length;
    options.onProgress?.(Math.min(done, total), total);
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
  if (applied === 0) {
    return { status: "dismissed", noOpWarning: true, resultNote: uiT(locale, "tool.noEffectiveChangeWarning") };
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
  const originalOnProgress = options.onProgress;
  try {
    await runWithHeartbeatWatchdog(async (heartbeat) => {
      options.onProgress = (done, total) => {
        heartbeat();
        originalOnProgress?.(done, total);
      };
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
      const tableResult = applyProjectTable(proposal, locale);
      patch(tableResult);
      if (canRecord) {
        const previous = tableResult.undoData?.["previousProject"];
        const createdId = asString(tableResult.undoData?.["createdProjectId"]);
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Update project table",
          scopedProjectsBefore: isRecord(previous) ? [toProjectRow(previous as unknown as TrackedProject)] : [],
          scopedCreatedProjectIds: createdId.length > 0 ? [createdId] : [],
        });
      }
    } else if (proposal.tool === "write_memory") {
      const memoryResult = applyMemory(proposal);
      patch(memoryResult);
      if (canRecord) {
        const previous = memoryResult.undoData?.["previousNote"];
        const noteId = asString(memoryResult.undoData?.["noteId"]);
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Save memory note",
          scopedMemoriesBefore: isRecord(previous) ? [previous] : [],
          scopedCreatedMemoryIds: isRecord(previous) ? [] : (noteId.length > 0 ? [noteId] : []),
        });
      }
    } else if (proposal.tool === "propose_local_cleanup") {
      patch(await applyCleanup(proposal, locale, options));
    }
    }, options.watchdogMs !== undefined && options.watchdogMs > 0 ? options.watchdogMs : COPILOT_ACTION_WATCHDOG_MS);
  } catch (error) {
    if (sessionId !== undefined && turnId !== undefined) {
      chatActions.setProposalError(sessionId, turnId, proposal.id, "apply", diagnosticOf(error, locale, proposal));
    } else {
      const { formatCoreError } = await import("../services/runtime");
      patch({ resultNote: formatCoreError(error, locale) });
    }
  } finally {
    options.onProgress = originalOnProgress;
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
  opts?: BatchApplyOptions,
): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null) return;
  await applyProposal(proposal, locale, {
    sessionId,
    turnId,
    selectedOpIndices,
    ...(rerun !== undefined ? { rerun } : {}),
    ...(opts?.onProgress !== undefined ? { onProgress: opts.onProgress } : {}),
    ...(opts?.watchdogMs !== undefined ? { watchdogMs: opts.watchdogMs } : {}),
  });
  await forceRefreshWorkspace();
}

export async function undoToolProposal(sessionId: string, turnId: string, proposalId: string, opts?: BatchApplyOptions): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "applied") return;
  const locale: LocaleCode = opts?.locale ?? "en-US";
  const progressOptions: BatchApplyOptions = opts === undefined ? {} : opts;
  const originalOnProgress = progressOptions.onProgress;
  try {
    await runWithHeartbeatWatchdog(async (heartbeat) => {
    progressOptions.onProgress = (done, total) => {
      heartbeat();
      originalOnProgress?.(done, total);
    };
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
      await reportChunkedProgress(progressOptions, proposalChainOperationCount(proposal));
      const chainsJson = asString(proposal.undoData?.["previousEventChainsJson"]);
      const nodesJson = asString(proposal.undoData?.["previousEventNodesJson"]);
      const suppressionsJson = asString(proposal.undoData?.["previousEventChainSuppressionsJson"]);
      const scopedRaw = proposal.undoData?.["scopedEventChainDelta"];
      if (isRecord(scopedRaw)) {
        await store.applyScopedEventChainDelta(scopedRaw as unknown as ScopedEventChainInverseDelta);
      } else if (chainsJson.length > 0 && nodesJson.length > 0) {
        const targetChains = JSON.parse(chainsJson) as EventChainRecord[];
        const targetNodes = JSON.parse(nodesJson) as EventNodeRecord[];
        const targetSuppressions = suppressionsJson.length > 0 ? JSON.parse(suppressionsJson) as EventChainSuppressionRecord[] : [];
        const currentChains = await store.event_chains.toArray();
        const currentNodes = await store.event_nodes.toArray();
        const currentSuppressions = await store.listEventChainSuppressions();
        const fallbackDelta = computeScopedEventChainInverseDelta(
          { chains: targetChains, nodes: targetNodes, suppressions: targetSuppressions },
          { chains: currentChains, nodes: currentNodes, suppressions: currentSuppressions },
        );
        await store.applyScopedEventChainDelta(fallbackDelta);
        const snapshotsRaw = proposal.undoData?.["previousSuppressedItemSnapshots"];
        const capturedTrue = new Set<string>();
        if (Array.isArray(snapshotsRaw)) {
          for (const entry of snapshotsRaw) {
            if (isRecord(entry) && entry["prevChainSuppressed"] === true && typeof entry["itemId"] === "string") capturedTrue.add(entry["itemId"]);
          }
        }
        const restoredEmailIds = new Set<string>();
        for (const chain of targetChains) for (const emailId of chain.boundEmailIds) restoredEmailIds.add(emailId);
        for (const node of targetNodes) if (node.emailId !== null) restoredEmailIds.add(node.emailId);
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
      if (deltaId.length > 0) {
        await revertChatDeltaById(deltaId);
      } else {
        const radarAckDelta = proposal.undoData?.["radarAckDelta"];
        if (isRecord(radarAckDelta)) {
          await setRadarAcknowledgedInPlace({
            itemIds: stringList(radarAckDelta["acknowledgedItemIds"]),
            emailIds: stringList(radarAckDelta["acknowledgedEmailIds"]),
            acknowledged: false,
          });
          await setRadarAcknowledgedInPlace({
            itemIds: stringList(radarAckDelta["restoredItemIds"]),
            emailIds: stringList(radarAckDelta["restoredEmailIds"]),
            acknowledged: true,
          });
        }
      }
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
        const removedTombstones = proposal.undoData?.["removedTombstones"];
        if (Array.isArray(removedTombstones)) await store.putTombstones(removedTombstones as CleanupTombstoneRecord[]);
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
    const total = estimateProposalAffectedCount(proposal);
    progressOptions.onProgress?.(total, total);
    }, progressOptions.watchdogMs !== undefined && progressOptions.watchdogMs > 0 ? progressOptions.watchdogMs : COPILOT_ACTION_WATCHDOG_MS);
    await forceRefreshWorkspace();
  } catch (error) {
    chatActions.setProposalError(sessionId, turnId, proposalId, "undo", diagnosticOf(error, locale, proposal));
  }
}
export function dismissToolProposal(sessionId: string, turnId: string, proposalId: string): void {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "pending") return;
  deleteProposalSnapshot(proposalId);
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