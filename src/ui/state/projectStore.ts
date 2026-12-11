import { useSyncExternalStore } from "react";
import { CANONICAL_EVENT_STAGES, type CanonicalEventStage, type ExtractedItem, type StoredEmail } from "../../index";
export interface ProjectColumn { key: string; label: string; hidden?: boolean; }
export interface ProjectTableRow {
  id: string;
  emailId?: string;
  cells: Record<string, string>;
  highlight?: "emerald" | "amber" | "none";
  manuallyEditedCells?: string[];
}
export interface TrackedProject {
  id: string;
  name: string;
  description: string;
  setName?: string;
  isIgnored?: boolean;
  linkedRuleIds: string[];
  keywordFilters: string[];
  includedEmailIds: string[];
  excludedEmailIds: string[];
  columns: ProjectColumn[];
  rows: ProjectTableRow[];
  sortBy: { columnKey: string; direction: "asc" | "desc" } | null;
  manualRank?: number;
  manualStage?: CanonicalEventStage | null;
  manualStatusLabel?: string;
  color?: string;
  updatedAt: number;
}
export interface NewProjectInput {
  name: string;
  description?: string;
  setName?: string;
  isIgnored?: boolean;
  linkedRuleIds?: string[];
  keywordFilters?: string[];
  columns?: ProjectColumn[];
  rows?: ProjectTableRow[];
  manualRank?: number;
  manualStage?: CanonicalEventStage | null;
  manualStatusLabel?: string;
  color?: string;
}
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null; }
function asString(value: unknown): string { return typeof value === "string" ? value : ""; }
function stringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}
function cellRecord(value: unknown): Record<string, string> {
  const cells: Record<string, string> = {};
  if (!isRecord(value)) return cells;
  for (const [key, entry] of Object.entries(value)) if (typeof entry === "string") cells[key] = entry;
  return cells;
}
function normalizeColumn(value: unknown): ProjectColumn | null {
  if (!isRecord(value)) return null;
  const key = asString(value["key"]);
  if (key.length === 0) return null;
  return { key, label: asString(value["label"]) || key, hidden: value["hidden"] === true };
}
function normalizeRow(value: unknown): ProjectTableRow | null {
  if (!isRecord(value)) return null;
  const id = asString(value["id"]);
  if (id.length === 0) return null;
  const highlight = value["highlight"];
  const emailId = asString(value["emailId"]);
  return {
    id,
    ...(emailId.length > 0 ? { emailId } : {}),
    cells: cellRecord(value["cells"]),
    ...(highlight === "emerald" || highlight === "amber" ? { highlight } : {}),
    manuallyEditedCells: stringArray(value["manuallyEditedCells"]),
  };
}
function normalizeHexColor(value: unknown): string | undefined {
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  return /^#[0-9a-fA-F]{6}$/.test(trimmed) ? trimmed.toUpperCase() : undefined;
}
function normalizeManualStage(value: unknown): CanonicalEventStage | null | undefined {
  if (value === null) return null;
  if (typeof value === "string" && (CANONICAL_EVENT_STAGES as readonly string[]).includes(value)) return value as CanonicalEventStage;
  return undefined;
}
function normalizeSort(value: unknown): TrackedProject["sortBy"] {
  if (!isRecord(value)) return null;
  const columnKey = asString(value["columnKey"]);
  const direction = value["direction"];
  if (columnKey.length === 0 || (direction !== "asc" && direction !== "desc")) return null;
  return { columnKey, direction };
}
function normalizeProject(value: unknown): TrackedProject | null {
  if (!isRecord(value)) return null;
  const id = asString(value["id"]);
  const name = asString(value["name"]);
  if (id.length === 0 || name.length === 0) return null;
  const columns = Array.isArray(value["columns"])
    ? value["columns"].map(normalizeColumn).filter((entry): entry is ProjectColumn => entry !== null) : [];
  const rows = Array.isArray(value["rows"])
    ? value["rows"].map(normalizeRow).filter((entry): entry is ProjectTableRow => entry !== null) : [];
  return {
    id, name, description: asString(value["description"]),
    setName: asString(value["setName"]), isIgnored: value["isIgnored"] === true,
    linkedRuleIds: stringArray(value["linkedRuleIds"]), keywordFilters: stringArray(value["keywordFilters"]),
    includedEmailIds: stringArray(value["includedEmailIds"]), excludedEmailIds: stringArray(value["excludedEmailIds"]),
    columns, rows, sortBy: normalizeSort(value["sortBy"]),
    ...(typeof value["manualRank"] === "number" && Number.isFinite(value["manualRank"]) ? { manualRank: value["manualRank"] } : {}),
    ...(normalizeManualStage(value["manualStage"]) !== undefined ? { manualStage: normalizeManualStage(value["manualStage"]) } : {}),
    ...(asString(value["manualStatusLabel"]).trim().length > 0 ? { manualStatusLabel: asString(value["manualStatusLabel"]).trim() } : {}),
    ...(normalizeHexColor(value["color"]) !== undefined ? { color: normalizeHexColor(value["color"]) } : {}),
    updatedAt: typeof value["updatedAt"] === "number" ? value["updatedAt"] : Date.now(),
  };
}
export function readProjects(key: string): TrackedProject[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(key);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: TrackedProject[] = [];
    for (const entry of parsed) { const project = normalizeProject(entry); if (project !== null) result.push(project); }
    return result;
  } catch { return []; }
}
export function makeColumnKey(label: string, columns: readonly ProjectColumn[]): string {
  const base = label.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "col";
  let key = base;
  let index = 2;
  while (columns.some((column) => column.key === key)) { key = `${base}_${index}`; index += 1; }
  return key;
}
export function resolveProjectEmails(
  project: TrackedProject,
  emails: readonly StoredEmail[],
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>,
): StoredEmail[] {
  const excluded = new Set(project.excludedEmailIds);
  const included = new Set(project.includedEmailIds);
  const ruleIds = new Set(project.linkedRuleIds);
  const keywords = project.keywordFilters.map((keyword) => keyword.trim().toLowerCase()).filter((keyword) => keyword.length > 0);
  return emails.filter((email) => {
    if (excluded.has(email.id)) return false;
    if (included.has(email.id)) return true;
    const items = itemsByEmail.get(email.id) ?? [];
    if (items.some((item) => item.ruleId !== null && ruleIds.has(item.ruleId))) return true;
    if (keywords.length === 0) return false;
    const haystack = [email.subject, email.sender, email.cleanMarkdown,
      ...items.flatMap((item) => [item.title, item.summary])].join(" ").toLowerCase();
    return keywords.some((keyword) => haystack.includes(keyword));
  }).sort((left, right) => right.receivedAt - left.receivedAt);
}
type Listener = () => void;
const STORAGE_KEY = "ci.projects";
const IMPORT_EVENT = "ci:workspace-imported";
const LISTENERS = new Set<Listener>();
let counter = 0;
let projects: TrackedProject[] = readProjects(STORAGE_KEY);
function persist(): void {
  try { if (typeof localStorage === "undefined") return; localStorage.setItem(STORAGE_KEY, JSON.stringify(projects)); } catch { return; }
}
function emit(): void { for (const listener of LISTENERS) listener(); }
function subscribe(listener: Listener): () => void { LISTENERS.add(listener); return () => { LISTENERS.delete(listener); }; }
function commit(next: TrackedProject[]): void { projects = next; persist(); emit(); }
function nextId(prefix: string): string { counter += 1; return `${prefix}_${Date.now()}_${counter}`; }
function mutateProject(projectId: string, mutator: (project: TrackedProject) => TrackedProject): TrackedProject | null {
  const current = projects.find((project) => project.id === projectId);
  if (current === undefined) return null;
  const updated = { ...mutator(current), id: current.id, updatedAt: Date.now() };
  commit(projects.map((project) => (project.id === projectId ? updated : project)));
  return updated;
}
function createProject(input: NewProjectInput | string): TrackedProject {
  const source: NewProjectInput = typeof input === "string" ? { name: input } : input;
  const project: TrackedProject = {
    id: nextId("project"),
    name: source.name.trim() || source.name,
    description: source.description ?? "",
    setName: (source.setName ?? "").trim(),
    isIgnored: source.isIgnored === true,
    linkedRuleIds: [...(source.linkedRuleIds ?? [])],
    keywordFilters: [...(source.keywordFilters ?? [])],
    includedEmailIds: [],
    excludedEmailIds: [],
    columns: [...(source.columns ?? [])],
    rows: [...(source.rows ?? [])],
    sortBy: null,
    manualRank: source.manualRank ?? 0,
    manualStage: source.manualStage ?? null,
    manualStatusLabel: source.manualStatusLabel ?? "",
    ...(normalizeHexColor(source.color) !== undefined ? { color: normalizeHexColor(source.color) } : {}),
    updatedAt: Date.now(),
  };
  commit([...projects, project]);
  return project;
}
function updateProject(projectId: string, changes: Partial<Omit<TrackedProject, "id">>): TrackedProject | null {
  return mutateProject(projectId, (project) => ({ ...project, ...changes }));
}
function setProjectSet(projectId: string, setName: string): TrackedProject | null {
  return updateProject(projectId, { setName: setName.trim() });
}
function setProjectIgnored(projectId: string, ignored: boolean): TrackedProject | null {
  return updateProject(projectId, { isIgnored: ignored });
}
function deleteProject(projectId: string): void {
  commit(projects.filter((project) => project.id !== projectId));
}
function replaceAllProjects(nextProjects: readonly unknown[]): void {
  const normalized: TrackedProject[] = [];
  for (const entry of nextProjects) {
    const project = normalizeProject(entry);
    if (project !== null) normalized.push(project);
  }
  commit(normalized);
}
function restoreProjectSnapshot(snapshot: TrackedProject | null): void {
  if (snapshot === null) return;
  const exists = projects.some((project) => project.id === snapshot.id);
  commit(exists ? projects.map((project) => (project.id === snapshot.id ? snapshot : project)) : [...projects, snapshot]);
}
function includeEmail(projectId: string, emailId: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    includedEmailIds: [...new Set([...project.includedEmailIds, emailId])],
    excludedEmailIds: project.excludedEmailIds.filter((id) => id !== emailId),
  }));
}
function excludeEmail(projectId: string, emailId: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    excludedEmailIds: [...new Set([...project.excludedEmailIds, emailId])],
    includedEmailIds: project.includedEmailIds.filter((id) => id !== emailId),
  }));
}
function removeIncludedEmail(projectId: string, emailId: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    includedEmailIds: project.includedEmailIds.filter((id) => id !== emailId),
  }));
}
function removeExcludedEmail(projectId: string, emailId: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    excludedEmailIds: project.excludedEmailIds.filter((id) => id !== emailId),
  }));
}
function updateCell(projectId: string, rowId: string, colKey: string, value: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    rows: project.rows.map((row) => row.id !== rowId ? row : {
      ...row,
      cells: { ...row.cells, [colKey]: value },
      manuallyEditedCells: [...new Set([...(row.manuallyEditedCells ?? []), colKey])],
    }),
  }));
}
export interface ProjectCellLockTarget {
  rowId: string;
  colKey: string;
  value?: string;
}

function setCellsLocked(projectId: string, targets: readonly ProjectCellLockTarget[], locked: boolean): void {
  if (targets.length === 0) return;
  mutateProject(projectId, (project) => {
    const byRow = new Map<string, ProjectCellLockTarget[]>();
    for (const target of targets) {
      if (target.rowId.trim().length === 0 || target.colKey.trim().length === 0) continue;
      const bucket = byRow.get(target.rowId);
      if (bucket === undefined) byRow.set(target.rowId, [target]);
      else bucket.push(target);
    }
    if (byRow.size === 0) return project;
    return {
      ...project,
      rows: project.rows.map((row) => {
        const changes = byRow.get(row.id);
        if (changes === undefined) return row;
        const cells = { ...row.cells };
        const lockedKeys = new Set(row.manuallyEditedCells ?? []);
        for (const change of changes) {
          if (locked) {
            lockedKeys.add(change.colKey);
            if (change.value !== undefined) cells[change.colKey] = change.value;
          } else {
            lockedKeys.delete(change.colKey);
          }
        }
        return { ...row, cells, manuallyEditedCells: [...lockedKeys] };
      }),
    };
  });
}

function lockCell(projectId: string, rowId: string, colKey: string, value?: string): void {
  setCellsLocked(projectId, [{ rowId, colKey, ...(value !== undefined ? { value } : {}) }], true);
}

function unlockCell(projectId: string, rowId: string, colKey: string): void {
  setCellsLocked(projectId, [{ rowId, colKey }], false);
}

function lockCells(projectId: string, targets: readonly ProjectCellLockTarget[]): void {
  setCellsLocked(projectId, targets, true);
}

function unlockCells(projectId: string, targets: readonly ProjectCellLockTarget[]): void {
  setCellsLocked(projectId, targets, false);
}

function addColumn(projectId: string, label: string): void {
  mutateProject(projectId, (project) => {
    const resolved = label.trim() || `Column ${project.columns.length + 1}`;
    return { ...project, columns: [...project.columns, { key: makeColumnKey(resolved, project.columns), label: resolved }] };
  });
}
function toggleColumnHidden(projectId: string, colKey: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    columns: project.columns.map((column) => column.key === colKey ? { ...column, hidden: column.hidden !== true } : column),
  }));
}
function moveColumn(projectId: string, colKey: string, dir: -1 | 1): void {
  mutateProject(projectId, (project) => {
    const index = project.columns.findIndex((column) => column.key === colKey);
    const target = index + dir;
    if (index < 0 || target < 0 || target >= project.columns.length) return project;
    const columns = [...project.columns];
    const moved = columns[index];
    if (moved === undefined) return project;
    columns.splice(index, 1);
    columns.splice(target, 0, moved);
    return { ...project, columns };
  });
}
function addRow(projectId: string): void {
  mutateProject(projectId, (project) => {
    const cells: Record<string, string> = {};
    for (const column of project.columns) cells[column.key] = "";
    return { ...project, rows: [...project.rows, { id: nextId("row"), cells }] };
  });
}
function setProjectStatus(projectId: string, stage: CanonicalEventStage | null, label = ""): TrackedProject | null {
  return updateProject(projectId, { manualStage: stage, manualStatusLabel: stage === null ? "" : label.trim() });
}
function setProjectManualRank(projectId: string, manualRank: number): TrackedProject | null {
  return updateProject(projectId, { manualRank });
}
function setSort(projectId: string, sortBy: TrackedProject["sortBy"]): void {
  mutateProject(projectId, (project) => ({ ...project, sortBy }));
}
function applyAiTable(projectId: string, payload: { columns: ProjectColumn[]; rows: ProjectTableRow[] }): TrackedProject | null {
  const current = projects.find((project) => project.id === projectId);
  if (current === undefined) return null;
  const existingRows = new Map<string, ProjectTableRow>();
  for (const row of current.rows) {
    existingRows.set(row.id, row);
    if (row.emailId !== undefined) existingRows.set(row.emailId, row);
  }
  const rows = payload.rows.map((row) => {
    const existing = (row.emailId === undefined ? undefined : existingRows.get(row.emailId)) ?? existingRows.get(row.id);
    if (existing === undefined) {
      return { ...row, cells: { ...row.cells }, manuallyEditedCells: [] };
    }
    const manual = existing.manuallyEditedCells ?? [];
    const cells = { ...row.cells };
    for (const key of manual) { const kept = existing.cells[key]; if (kept !== undefined) cells[key] = kept; }
    return { ...row, cells, manuallyEditedCells: manual };
  });
  commit(projects.map((project) => project.id === projectId
    ? { ...project, columns: payload.columns, rows, updatedAt: Date.now() } : project));
  return current;
}
export function getProjectsSnapshot(): readonly TrackedProject[] { return projects; }
export const projectActions = Object.freeze({
  createProject, updateProject, deleteProject, restoreProjectSnapshot, replaceAllProjects,
  includeEmail, excludeEmail, removeIncludedEmail, removeExcludedEmail, updateCell, lockCell, unlockCell, lockCells, unlockCells, addColumn, toggleColumnHidden,
  moveColumn, addRow, setSort, applyAiTable, setProjectSet, setProjectIgnored, setProjectStatus, setProjectManualRank,
});
export function useProjectState(): readonly TrackedProject[] {
  return useSyncExternalStore(subscribe, getProjectsSnapshot, getProjectsSnapshot);
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(IMPORT_EVENT, () => { projects = readProjects(STORAGE_KEY); emit(); });
}
export function reloadProjectsFromStorage(): void {
  projects = readProjects(STORAGE_KEY);
  emit();
}