import { uiT } from "../../index";
import type { GenerateReportParams, LocaleCode, ReportFilters, RulePriority } from "../../index";
import { clearSavedReportCheckpointTs, engine, getSavedReportCheckpointTs, runReportJob, runRerunJob, saveReportCheckpointTs, store } from "../services/runtime";
import type { CleanupMode, CleanupStage, LocalCleanupFilter } from "../services/localCleanupEngine";
import { chatActions, findSession, type ToolProposal } from "../state/chatStore";
import { getOverridesSnapshot } from "../state/manualOverrideStore";
import { memoryActions, type MemoryNote, type MemoryScope } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions, type ProjectColumn, type ProjectTableRow, type TrackedProject } from "../state/projectStore";
import type { RulePatchRerunSelection } from "./RulePatchScopeSection";
import { deleteProposalSnapshot, getProposalSnapshot } from "./copilotToolRunner";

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
  const projectId = asString(proposal.payload["projectId"]);
  const projectName = asString(proposal.payload["projectName"], "Assistant Comparison");
  const setName = asString(proposal.payload["setName"]).trim();
  const columns = Array.isArray(proposal.payload["columns"]) ? proposal.payload["columns"] as ProjectColumn[] : [];
  const rows = Array.isArray(proposal.payload["rows"]) ? proposal.payload["rows"] as ProjectTableRow[] : [];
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
    scope: asString(proposal.payload["scope"], "global") as MemoryScope,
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
export async function applyToolProposal(
  sessionId: string,
  turnId: string,
  proposalId: string,
  selectedOpIndices: readonly number[] = [],
  rerun?: RulePatchRerunSelection,
  locale: LocaleCode = "en-US",
): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "pending") return;
  if (inFlightProposalIds.has(proposalId)) return;
  inFlightProposalIds.add(proposalId);
  try {
    if (proposal.tool === "propose_rule_patch") {
      const applied = await applyRulePatch(proposal, selectedOpIndices, rerun);
      patchProposal(sessionId, turnId, proposalId, applied.proposalPatch);
      if (applied.rerunIds.length > 0) {
        const started = await runRerunJob([...applied.rerunIds]);
        const suffix = started
          ? uiT(locale, "tool.rulePatchRerunResult", { count: applied.rerunIds.length })
          : uiT(locale, "tool.rulePatchRerunSkipped");
        patchProposal(sessionId, turnId, proposalId, { resultNote: `${applied.appliedCount} 路 ${suffix}` });
      }
    } else if (proposal.tool === "generate_custom_report") patchProposal(sessionId, turnId, proposalId, await applyReport(proposal));
    else if (proposal.tool === "organize_project_table") patchProposal(sessionId, turnId, proposalId, applyProjectTable(proposal));
    else if (proposal.tool === "write_memory") patchProposal(sessionId, turnId, proposalId, applyMemory(proposal));
    else if (proposal.tool === "propose_local_cleanup" || proposal.tool === "propose_purge") patchProposal(sessionId, turnId, proposalId, await applyCleanup(proposal, locale));
  } catch (error) {
    const { formatCoreError } = await import("../services/runtime");
    patchProposal(sessionId, turnId, proposalId, { resultNote: formatCoreError(error, locale) });
  } finally {
    inFlightProposalIds.delete(proposalId);
  }
}
export async function undoToolProposal(sessionId: string, turnId: string, proposalId: string): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "applied") return;
  try {
    if (proposal.tool === "propose_rule_patch") {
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
