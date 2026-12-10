import { MAX_EVENT_CHAIN_NODES, inspectAndCleanStoreTags, isEventChainNodeLimitError, normalizeTopicKey, sanitizeEditableDirective, uiT } from "../../index";
import type { CanonicalEventStage, EventChainRecord, EventNodeRecord, GenerateReportParams, LocaleCode, PromptPolicyRecord, PromptStageId, ReportFilters, RulePriority, RulesConfig } from "../../index";
import { clearSavedReportCheckpointTs, engine, getSavedReportCheckpointTs, runReportJob, runRerunJob, saveReportCheckpointTs, stopAndDrainActiveJob, store } from "../services/runtime";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "../services/runtimeSupport";
import { markBootstrapGuidanceCustomized } from "../services/promptPolicyStore";
import type { CleanupMode, CleanupStage, LocalCleanupFilter } from "../services/localCleanupEngine";
import { chatActions, findSession, type ToolProposal } from "../state/chatStore";
import { getOverridesSnapshot, pruneOrphanOverrides } from "../state/manualOverrideStore";
import { uiActions } from "../state/uiStore";
import { memoryActions, type MemoryNote } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions, type TrackedProject } from "../state/projectStore";
import type { RulePatchRerunSelection } from "./RulePatchScopeSection";
import { revertChatDeltaById, undoLastUiDataRepair, type RecordChatTurnDeltaInput } from "../services/chatDeltaService";
import type { ReprocessResult } from "../services/reprocessService";
import { deleteProposalSnapshot, getProposalSnapshot, sanitizeMemoryScope, sanitizeOrganizeProjectTableArgs, VALID_EVENT_CHAIN_ACTIONS } from "./copilotToolRunner";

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
  const report = await runReportJob(params);
  if (report !== null && report.checkpointEligible !== false) {
    await store.reports.put({ ...report, checkpointEligible: false });
    clearSavedReportCheckpointTs();
    if (previousCheckpoint > 0) saveReportCheckpointTs(previousCheckpoint);
  }
  return { status: "applied", undoData: { reportId: report?.id ?? null }, resultNote: report?.id ?? "" };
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
async function applyCleanup(proposal: ToolProposal, locale: LocaleCode): Promise<Partial<ToolProposal>> {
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
  const { executeLocalCleanup } = await import("../services/localCleanupEngine");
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
  let limitHit = false;
  for (const operation of operations) {
    const action = asString(operation["action"]);
    try {
    if (action === "set_chain_mode") {
      const rawMode = asString(operation["mode"]).trim();
      if (rawMode !== "auto" && rawMode !== "update_only") continue;
      config.global.event_chain_mode = rawMode;
      await store.config.put({ key: "active", config, updatedAt: Date.now() });
      applied += 1;
      continue;
    }
    if (action === "add_standalone_event") {
      const title = asString(operation["title"]).trim();
      if (title.length === 0) continue;
      const chainId = await resolveChainId(operation);
      const stage = service.isEventChainStage(operation["canonicalStage"]) ? operation["canonicalStage"] as CanonicalEventStage : undefined;
      const occurredAtRaw = operation["occurredAt"];
      const occurredAt = typeof occurredAtRaw === "number" || typeof occurredAtRaw === "string" ? occurredAtRaw : undefined;
      const projectId = optionalProjectId(operation, "projectId");
      await service.addStandaloneEventNode(store, {
        ...(chainId !== null ? { chainId } : {}),
        ...(asString(operation["topicKey"]).trim().length > 0 ? { topicKey: asString(operation["topicKey"]).trim() } : {}),
        ...(asString(operation["chainTitle"]).trim().length > 0 ? { chainTitle: asString(operation["chainTitle"]).trim() } : {}),
        ...(projectId !== undefined ? { projectId } : {}),
        title,
        ...(asString(operation["note"]).trim().length > 0 ? { note: asString(operation["note"]).trim() } : {}),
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
      if (!service.isEventChainStage(operation["canonicalStage"])) continue;
      await service.updateChainStatus(store, chainId, {
        stage: operation["canonicalStage"] as CanonicalEventStage,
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
      const stage = service.isEventChainStage(operation["canonicalStage"]) ? operation["canonicalStage"] as CanonicalEventStage : undefined;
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
      const targetId = asString(operation["targetChainId"]).trim();
      const mergedTitle = asString(operation["mergedTitle"]).trim() || undefined;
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
    } catch (error) {
      if (isEventChainNodeLimitError(error)) {
        limitHit = true;
        break;
      }
      throw error;
    }
  }
  await service.reconcileEventChains(store, { projects: getProjectsSnapshot(), outputLanguage: language });
  return {
    status: "applied",
    undoData: {
      previousEventChainsJson: JSON.stringify(previousChains),
      previousEventNodesJson: JSON.stringify(previousNodes),
      previousProjects,
      previousRulesConfig: previousConfig,
    },
    resultNote: limitHit
      ? uiT(locale, "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES })
      : uiT(locale, "tool.eventChainOps", { count: applied }),
  };
}

async function applyDataRepair(
  proposal: ToolProposal,
  locale: LocaleCode,
  options: ApplyProposalOptions,
): Promise<Partial<ToolProposal>> {
  const mode = proposal.mode ?? "smart_layered_audit";
  const range = proposal.range ?? "30d";
  const { planDataRepairCandidates, resumeDataRepairJob, runDataRepairJob } = await import("../services/dataRepairEngine");
  const scopeRange = range === "selected" ? "all" : range;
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
    if (proposal.kind === "prompt_update" || proposal.tool === "propose_prompt_update") {
      patch(await applyPromptUpdate(proposal, locale, options));
    } else if (proposal.kind === "event_chain_update" || proposal.tool === "propose_event_chain_update") {
      patch(await applyEventChainUpdate(proposal, locale, options));
    } else if (proposal.kind === "data_repair" || proposal.tool === "propose_data_repair") {
      patch(await applyDataRepair(proposal, locale, options));
    } else if (proposal.tool === "propose_rule_patch") {
      const selectedIndices = options.selectedOpIndices !== undefined && options.selectedOpIndices.length > 0
        ? [...options.selectedOpIndices]
        : numberArray(proposal.payload["selectedOpIndices"]);
      const rerunIds = options.rerun === undefined ? [] : unlockedIds(options.rerun.emailIds);
      if (canRecord) {
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Apply rule patch",
          captureRulesConfig: true,
          ...(rerunIds.length > 0 ? { affectedEmailIds: rerunIds, captureEventChains: true } : {}),
        });
      }
      const applied = await applyRulePatch(proposal, selectedIndices, options.rerun);
      patch(applied.proposalPatch);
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
    } else if (proposal.tool === "propose_local_cleanup" || proposal.tool === "propose_purge") {
      if (canRecord) {
        await recordProposalDelta({
          sessionId: sessionId as string,
          turnId: turnId as string,
          label: "Clear local cache",
          captureRulesConfig: true,
        });
      }
      patch(await applyCleanup(proposal, locale));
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
      if (chainsJson.length > 0 && nodesJson.length > 0) {
        const chains = JSON.parse(chainsJson) as EventChainRecord[];
        const nodes = JSON.parse(nodesJson) as EventNodeRecord[];
        await store.replaceAllEventChainsAndNodes(chains, nodes);
      }
      const previousProjects = proposal.undoData?.["previousProjects"];
      if (Array.isArray(previousProjects)) projectActions.replaceAllProjects(previousProjects);
      const previousRulesConfig = proposal.undoData?.["previousRulesConfig"];
      if (isRecord(previousRulesConfig)) {
        await store.config.put({ key: "active", config: previousRulesConfig as unknown as RulesConfig, updatedAt: Date.now() });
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