import type { GenerateReportParams, PurgeFilter, ReportFilters } from "../../index";
import { engine, runReportJob, store } from "../services/runtime";
import { chatActions, findSession, type ToolProposal } from "../state/chatStore";
import { memoryActions, type MemoryNote, type MemoryScope } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions, type ProjectColumn, type ProjectTableRow, type TrackedProject } from "../state/projectStore";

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
async function applyRulePatch(proposal: ToolProposal, selected: readonly number[]): Promise<Partial<ToolProposal>> {
  const selectedIndices = selected.length > 0 ? selected : numberArray(proposal.payload["selectedOpIndices"]);
  const result = await engine.applyPatch(proposal.payload["patch"], [...selectedIndices]);
  return {
    status: "applied",
    undoData: { snapshotId: result.snapshotId },
    resultNote: `${result.appliedCount}`,
  };
}
async function applyReport(proposal: ToolProposal): Promise<Partial<ToolProposal>> {
  const params: GenerateReportParams = {
    timeScope: proposal.payload["timeScope"] as GenerateReportParams["timeScope"],
    customInstruction: asString(proposal.payload["customInstruction"]),
  };
  if (isRecord(proposal.payload["filters"])) params.filters = proposal.payload["filters"] as ReportFilters;
  const report = await runReportJob(params);
  return { status: "applied", undoData: { reportId: report?.id ?? null }, resultNote: report?.id ?? "" };
}
function applyProjectTable(proposal: ToolProposal): Partial<ToolProposal> {
  const projectId = asString(proposal.payload["projectId"]);
  const projectName = asString(proposal.payload["projectName"], "Assistant Comparison");
  const columns = Array.isArray(proposal.payload["columns"]) ? proposal.payload["columns"] as ProjectColumn[] : [];
  const rows = Array.isArray(proposal.payload["rows"]) ? proposal.payload["rows"] as ProjectTableRow[] : [];
  const exists = projectId.length > 0 && getProjectsSnapshot().some((project) => project.id === projectId);
  if (exists) {
    const previous = projectActions.applyAiTable(projectId, { columns, rows });
    return { status: "applied", undoData: { existed: true, previousProject: previous } };
  }
  const created = projectActions.createProject({ name: projectName, columns, rows });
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
async function applyPurge(proposal: ToolProposal): Promise<Partial<ToolProposal>> {
  const filter = isRecord(proposal.payload["filter"]) ? proposal.payload["filter"] as PurgeFilter : {};
  const result = await store.purgeByFilter(filter);
  return {
    status: "applied",
    undoData: { deletedEmails: result.deletedEmails, deletedItems: result.deletedItems },
    resultNote: `${result.deletedEmails}/${result.deletedItems}`,
  };
}
export async function applyToolProposal(
  sessionId: string,
  turnId: string,
  proposalId: string,
  selectedOpIndices: readonly number[] = [],
): Promise<void> {
  const proposal = findProposal(sessionId, turnId, proposalId);
  if (proposal === null || proposal.status !== "pending") return;
  try {
    if (proposal.tool === "propose_rule_patch") patchProposal(sessionId, turnId, proposalId, await applyRulePatch(proposal, selectedOpIndices));
    else if (proposal.tool === "generate_custom_report") patchProposal(sessionId, turnId, proposalId, await applyReport(proposal));
    else if (proposal.tool === "organize_project_table") patchProposal(sessionId, turnId, proposalId, applyProjectTable(proposal));
    else if (proposal.tool === "write_memory") patchProposal(sessionId, turnId, proposalId, applyMemory(proposal));
    else patchProposal(sessionId, turnId, proposalId, await applyPurge(proposal));
  } catch (error) {
    const message = error instanceof Error ? error.message : "The action could not be applied.";
    patchProposal(sessionId, turnId, proposalId, { resultNote: message });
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


