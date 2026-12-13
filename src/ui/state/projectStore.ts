import { useSyncExternalStore } from "react";
import { CANONICAL_EVENT_STAGES, type CanonicalEventStage, type CleverInboxStore, type ExtractedItem, type StoredEmail, type StoredTrackedProjectRow } from "../../index";
export type ProjectRowHighlight = "emerald" | "amber" | "none";
export interface ProjectColumn { key: string; label: string; hidden?: boolean; }
export interface ProjectTableRow {
  id: string;
  emailId?: string;
  cells: Record<string, string>;
  highlight?: ProjectRowHighlight;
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
  manualResidualNote?: string;
  color?: string;
  createdAt?: number;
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
export interface ProjectTablePatchInput {
  upsertColumns?: readonly { key: string; label: string; hidden?: boolean }[];
  deleteColumnKeys?: readonly string[];
  upsertRows?: readonly { id?: string; emailId?: string; highlight?: ProjectRowHighlight; cells: Readonly<Record<string, string>> }[];
  updateCells?: readonly { rowId: string; colKey: string; value: string }[];
  deleteRowIds?: readonly string[];
}
export interface ProjectTablePatchResult {
  previous: TrackedProject;
  updated: TrackedProject;
  changedCount: number;
  skippedLockedCells: number;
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
  const updatedAt = typeof value["updatedAt"] === "number" ? value["updatedAt"] : Date.now();
  return {
    id, name, description: asString(value["description"]),
    setName: asString(value["setName"]), isIgnored: value["isIgnored"] === true,
    linkedRuleIds: stringArray(value["linkedRuleIds"]), keywordFilters: stringArray(value["keywordFilters"]),
    includedEmailIds: stringArray(value["includedEmailIds"]), excludedEmailIds: stringArray(value["excludedEmailIds"]),
    columns, rows, sortBy: normalizeSort(value["sortBy"]),
    ...(typeof value["manualRank"] === "number" && Number.isFinite(value["manualRank"]) ? { manualRank: value["manualRank"] } : {}),
    ...(normalizeManualStage(value["manualStage"]) !== undefined ? { manualStage: normalizeManualStage(value["manualStage"]) } : {}),
    ...(asString(value["manualStatusLabel"]).trim().length > 0 ? { manualStatusLabel: asString(value["manualStatusLabel"]).trim() } : {}),
    ...(asString(value["manualResidualNote"]).trim().length > 0 ? { manualResidualNote: asString(value["manualResidualNote"]).trim() } : {}),
    ...(normalizeHexColor(value["color"]) !== undefined ? { color: normalizeHexColor(value["color"]) } : {}),
    createdAt: typeof value["createdAt"] === "number" ? value["createdAt"] : updatedAt,
    updatedAt,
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
type ProjectListener = () => void;
const STORAGE_KEY = "ci.projects";
const MAX_PROJECT_COLUMNS = 30;
const MAX_PROJECT_ROWS = 300;
const LISTENERS = new Set<ProjectListener>();
let counter = 0;
let projects: TrackedProject[] = readProjects(STORAGE_KEY);
let projectsHydrationState: "uninitialized" | "ok" | "failed" = "uninitialized";
let persistenceStore: CleverInboxStore | null = null;
let pendingTasks: Array<(store: CleverInboxStore) => Promise<void>> = [];
let drainPromise: Promise<void> = Promise.resolve();
let drainStarted = false;
let drainTimer: ReturnType<typeof setTimeout> | null = null;

function resolvePersistenceStore(): Promise<CleverInboxStore> {
  if (persistenceStore !== null) return Promise.resolve(persistenceStore);
  return import("../services/runtime").then((module) => {
    persistenceStore = module.store;
    return module.store;
  });
}
function scheduleDrain(): void {
  if (drainStarted || drainTimer !== null) return;
  drainTimer = setTimeout(() => {
    drainTimer = null;
    void startDrain();
  }, 0);
}
function startDrain(): Promise<void> {
  if (drainTimer !== null) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
  if (drainStarted) return drainPromise;
  drainStarted = true;
  drainPromise = (async () => {
    while (pendingTasks.length > 0) {
      const task = pendingTasks.shift();
      if (task === undefined) continue;
      try {
        const store = await resolvePersistenceStore();
        await task(store);
      } catch {
        /* persistence writes are best-effort */
      }
    }
    drainStarted = false;
    if (pendingTasks.length > 0) scheduleDrain();
  })();
  return drainPromise;
}
function enqueueWrite(task: (store: CleverInboxStore) => Promise<void>): void {
  pendingTasks.push(task);
  scheduleDrain();
}
export function flushProjectPersistence(): Promise<void> {
  if (pendingTasks.length === 0 && !drainStarted) return Promise.resolve();
  return startDrain();
}
function readRawStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function removeStorage(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    return;
  }
}
export function toProjectRow(project: TrackedProject): StoredTrackedProjectRow {
  const row: StoredTrackedProjectRow = {
    id: project.id,
    name: project.name,
    description: project.description,
    keywords: [...project.keywordFilters],
    linkedRuleIds: [...project.linkedRuleIds],
    includedEmailIds: [...project.includedEmailIds],
    excludedEmailIds: [...project.excludedEmailIds],
    columns: project.columns.map((column) => ({
      key: column.key,
      label: column.label,
      ...(column.hidden === true ? { hidden: true } : {}),
    })),
    rows: project.rows.map((entry) => ({
      id: entry.id,
      ...(entry.emailId !== undefined ? { emailId: entry.emailId } : {}),
      cells: { ...entry.cells },
      ...(entry.highlight !== undefined ? { highlight: entry.highlight } : {}),
      manuallyEditedCells: [...(entry.manuallyEditedCells ?? [])],
    })),
    createdAt: project.createdAt ?? project.updatedAt,
    updatedAt: project.updatedAt,
  };
  if (project.setName !== undefined) row.setName = project.setName;
  if (project.isIgnored !== undefined) row.isIgnored = project.isIgnored;
  if (project.color !== undefined) row.color = project.color;
  if (project.manualStage !== undefined) row.manualStage = project.manualStage;
  if (project.manualStatusLabel !== undefined) row.manualStatusLabel = project.manualStatusLabel;
  if (project.manualResidualNote !== undefined) row.manualResidualNote = project.manualResidualNote;
  if (project.manualRank !== undefined) row.manualRank = project.manualRank;
  row.sortBy = project.sortBy;
  return row;
}
export function trackedProjectFromRow(row: StoredTrackedProjectRow): TrackedProject {
  const normalized = normalizeProject({
    ...row,
    keywordFilters: row.keywordFilters ?? row.keywords,
    createdAt: row.createdAt,
  });
  if (normalized !== null) {
    normalized.createdAt = row.createdAt;
    return normalized;
  }
  return {
    id: row.id,
    name: row.name || row.id,
    description: row.description,
    keywordFilters: [...(row.keywords ?? [])],
    linkedRuleIds: [],
    includedEmailIds: [],
    excludedEmailIds: [],
    columns: [],
    rows: [],
    sortBy: null,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}
function emit(): void { for (const listener of LISTENERS) listener(); }
function subscribe(listener: ProjectListener): () => void { LISTENERS.add(listener); return () => { LISTENERS.delete(listener); }; }
function nextId(prefix: string): string { counter += 1; return `${prefix}_${Date.now()}_${counter}`; }
function commit(nextProjects: TrackedProject[]): void {
  const previous = projects;
  projects = nextProjects;
  emit();
  const beforeById = new Map(previous.map((project) => [project.id, project] as const));
  const nextIds = new Set<string>();
  for (const project of nextProjects) {
    nextIds.add(project.id);
    const before = beforeById.get(project.id);
    if (before === project) continue;
    const row = toProjectRow(project);
    enqueueWrite((store) => store.putTrackedProjectRow(row));
  }
  for (const project of previous) {
    if (nextIds.has(project.id)) continue;
    const projectId = project.id;
    enqueueWrite((store) => store.deleteTrackedProjectRow(projectId));
  }
}
function mutateProject(projectId: string, mutator: (project: TrackedProject) => TrackedProject): TrackedProject | null {
  const current = projects.find((project) => project.id === projectId);
  if (current === undefined) return null;
  const updated = { ...mutator(current), id: current.id, updatedAt: Date.now() };
  commit(projects.map((project) => (project.id === projectId ? updated : project)));
  return updated;
}
function createProject(input: NewProjectInput | string): TrackedProject {
  const source: NewProjectInput = typeof input === "string" ? { name: input } : input;
  const now = Date.now();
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
    createdAt: now,
    updatedAt: now,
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
function normalizeProjectList(nextProjects: readonly unknown[]): TrackedProject[] {
  const normalized: TrackedProject[] = [];
  for (const entry of nextProjects) {
    const project = normalizeProject(entry);
    if (project !== null) normalized.push(project);
  }
  return normalized;
}
function replaceAllProjects(nextProjects: readonly unknown[]): void {
  const normalized = normalizeProjectList(nextProjects);
  projectsHydrationState = "ok";
  projects = normalized;
  emit();
  const rows = normalized.map(toProjectRow);
  enqueueWrite((store) => store.replaceTrackedProjectRows(rows));
}
function restoreScopedProjects(params: { upsertedBefore: readonly TrackedProject[]; createdIds: readonly string[] }): void {
  const createdSet = new Set(params.createdIds);
  const remaining = projects.filter((project) => !createdSet.has(project.id));
  const byId = new Map(remaining.map((project) => [project.id, project] as const));
  for (const before of params.upsertedBefore) byId.set(before.id, before);
  projects = [...byId.values()];
  emit();
  const createdIds = [...createdSet];
  const rows = params.upsertedBefore.map(toProjectRow);
  enqueueWrite(async (store) => {
    if (createdIds.length > 0) await store.tracked_projects.bulkDelete(createdIds);
    if (rows.length > 0) await store.bulkPutTrackedProjectRows(rows);
  });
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
function bindOrExcludeEmails(
  projectId: string,
  changes: {
    includeEmailIds?: readonly string[];
    removeIncludedEmailIds?: readonly string[];
    excludeEmailIds?: readonly string[];
    removeExcludedEmailIds?: readonly string[];
  },
): { previous: TrackedProject | null; changedCount: number } {
  const current = projects.find((project) => project.id === projectId);
  if (current === undefined) return { previous: null, changedCount: 0 };
  const included = new Set(current.includedEmailIds);
  const excluded = new Set(current.excludedEmailIds);
  const includeAdd = new Set(changes.includeEmailIds ?? []);
  const includeRemove = new Set(changes.removeIncludedEmailIds ?? []);
  const excludeAdd = new Set(changes.excludeEmailIds ?? []);
  const excludeRemove = new Set(changes.removeExcludedEmailIds ?? []);
  const touched = new Set<string>([...includeAdd, ...includeRemove, ...excludeAdd, ...excludeRemove]);
  let changedCount = 0;
  for (const emailId of touched) {
    if (typeof emailId !== "string" || emailId.trim().length === 0) continue;
    const wasIncluded = included.has(emailId);
    const wasExcluded = excluded.has(emailId);
    let nextIncluded = wasIncluded;
    let nextExcluded = wasExcluded;
    if (includeAdd.has(emailId)) { nextIncluded = true; nextExcluded = false; }
    if (excludeAdd.has(emailId)) { nextExcluded = true; nextIncluded = false; }
    if (includeRemove.has(emailId)) nextIncluded = false;
    if (excludeRemove.has(emailId)) nextExcluded = false;
    if (nextIncluded !== wasIncluded || nextExcluded !== wasExcluded) changedCount += 1;
    if (nextIncluded) included.add(emailId); else included.delete(emailId);
    if (nextExcluded) excluded.add(emailId); else excluded.delete(emailId);
  }
  if (changedCount === 0) return { previous: current, changedCount: 0 };
  const updated: TrackedProject = {
    ...current,
    includedEmailIds: [...included],
    excludedEmailIds: [...excluded],
    updatedAt: Date.now(),
  };
  commit(projects.map((project) => (project.id === projectId ? updated : project)));
  return { previous: current, changedCount };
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
function renameColumn(projectId: string, colKey: string, label: string): void {
  mutateProject(projectId, (project) => {
    const resolved = label.trim();
    if (resolved.length === 0) return project;
    return { ...project, columns: project.columns.map((column) => column.key === colKey ? { ...column, label: resolved } : column) };
  });
}
function deleteColumn(projectId: string, colKey: string): void {
  mutateProject(projectId, (project) => ({
    ...project,
    columns: project.columns.filter((column) => column.key !== colKey),
    rows: project.rows.map((row) => {
      if (row.cells[colKey] === undefined) return row;
      const cells = { ...row.cells };
      delete cells[colKey];
      return { ...row, cells, manuallyEditedCells: (row.manuallyEditedCells ?? []).filter((key) => key !== colKey) };
    }),
  }));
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
function deleteRow(projectId: string, rowId: string): void {
  mutateProject(projectId, (project) => ({ ...project, rows: project.rows.filter((row) => row.id !== rowId) }));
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
function patchAiTable(projectId: string, patch: ProjectTablePatchInput): ProjectTablePatchResult {
  const current = projects.find((project) => project.id === projectId);
  if (current === undefined) throw new Error(`Project ${projectId} not found`);
  const previous = current;
  let columns: ProjectColumn[] = current.columns.map((column) => ({ ...column }));
  let rows: ProjectTableRow[] = current.rows.map((row) => ({
    ...row,
    cells: { ...row.cells },
    manuallyEditedCells: [...(row.manuallyEditedCells ?? [])],
  }));
  let changedCount = 0;
  let skippedLockedCells = 0;
  const findColumn = (keyOrLabel: string): ProjectColumn | undefined =>
    columns.find((column) => column.key === keyOrLabel || column.label === keyOrLabel);
  const isLocked = (row: ProjectTableRow, colKey: string): boolean => (row.manuallyEditedCells ?? []).includes(colKey);
  for (const spec of patch.upsertColumns ?? []) {
    const key = spec.key.trim();
    if (key.length === 0) continue;
    const label = spec.label.trim() || key;
    const existing = columns.find((column) => column.key === key);
    if (existing !== undefined) {
      let changed = false;
      if (existing.label !== label) { existing.label = label; changed = true; }
      if (spec.hidden !== undefined && (existing.hidden === true) !== spec.hidden) { existing.hidden = spec.hidden; changed = true; }
      if (changed) changedCount += 1;
      continue;
    }
    columns.push({ key, label, ...(spec.hidden === true ? { hidden: true } : {}) });
    changedCount += 1;
    for (const row of rows) {
      if (row.cells[key] === undefined) { row.cells[key] = ""; changedCount += 1; }
    }
  }
  for (const keyOrLabel of patch.deleteColumnKeys ?? []) {
    const column = findColumn(keyOrLabel);
    if (column === undefined) continue;
    if (rows.some((row) => isLocked(row, column.key))) { skippedLockedCells += 1; continue; }
    columns = columns.filter((entry) => entry.key !== column.key);
    for (const row of rows) {
      if (row.cells[column.key] !== undefined) { delete row.cells[column.key]; changedCount += 1; }
      row.manuallyEditedCells = (row.manuallyEditedCells ?? []).filter((entry) => entry !== column.key);
    }
    changedCount += 1;
  }
  const emailIndex = new Map<string, ProjectTableRow>();
  for (const row of rows) if (row.emailId !== undefined) emailIndex.set(row.emailId, row);
  for (const spec of patch.upsertRows ?? []) {
    const match = spec.id !== undefined
      ? rows.find((row) => row.id === spec.id)
      : (spec.emailId !== undefined && spec.emailId.trim().length > 0 ? emailIndex.get(spec.emailId) : undefined);
    if (match !== undefined) {
      for (const [rawKey, value] of Object.entries(spec.cells)) {
        const column = findColumn(rawKey);
        if (column === undefined) continue;
        const currentValue = match.cells[column.key] ?? "";
        if (currentValue === value) continue;
        if (isLocked(match, column.key)) { skippedLockedCells += 1; continue; }
        match.cells[column.key] = value;
        changedCount += 1;
      }
      if (spec.highlight !== undefined && match.highlight !== spec.highlight) {
        match.highlight = spec.highlight;
        changedCount += 1;
      }
      continue;
    }
    const newRow: ProjectTableRow = {
      id: spec.id !== undefined && spec.id.trim().length > 0 ? spec.id : nextId("row"),
      ...(spec.emailId !== undefined && spec.emailId.trim().length > 0 ? { emailId: spec.emailId } : {}),
      cells: {},
      manuallyEditedCells: [],
      ...(spec.highlight !== undefined ? { highlight: spec.highlight } : {}),
    };
    for (const [rawKey, value] of Object.entries(spec.cells)) {
      const column = findColumn(rawKey);
      newRow.cells[column === undefined ? rawKey : column.key] = value;
    }
    rows.push(newRow);
    if (newRow.emailId !== undefined) emailIndex.set(newRow.emailId, newRow);
    changedCount += 1;
  }
  for (const spec of patch.updateCells ?? []) {
    const row = rows.find((entry) => entry.id === spec.rowId) ?? rows.find((entry) => entry.emailId === spec.rowId);
    if (row === undefined) continue;
    const column = findColumn(spec.colKey);
    if (column === undefined) continue;
    const currentValue = row.cells[column.key] ?? "";
    if (currentValue === spec.value) continue;
    if (isLocked(row, column.key)) { skippedLockedCells += 1; continue; }
    row.cells[column.key] = spec.value;
    changedCount += 1;
  }
  if (patch.deleteRowIds !== undefined && patch.deleteRowIds.length > 0) {
    const deleteSet = new Set(patch.deleteRowIds);
    const beforeCount = rows.length;
    rows = rows.filter((row) => !deleteSet.has(row.id));
    changedCount += beforeCount - rows.length;
  }
  if (columns.length > MAX_PROJECT_COLUMNS) throw new Error("MAX_PROJECT_COLUMNS_EXCEEDED");
  if (rows.length > MAX_PROJECT_ROWS) throw new Error("MAX_PROJECT_ROWS_EXCEEDED");
  if (changedCount === 0) return { previous, updated: current, changedCount: 0, skippedLockedCells };
  const updated: TrackedProject = { ...current, columns, rows, updatedAt: Date.now() };
  commit(projects.map((project) => (project.id === projectId ? updated : project)));
  return { previous, updated, changedCount, skippedLockedCells };
}
export function getProjectsSnapshot(): readonly TrackedProject[] { return projects; }
export const projectActions = Object.freeze({
  createProject, updateProject, deleteProject, restoreProjectSnapshot, replaceAllProjects, restoreScopedProjects,
  bindOrExcludeEmails, includeEmail, excludeEmail, removeIncludedEmail, removeExcludedEmail, updateCell, editCell: updateCell,
  lockCell, unlockCell, lockCells, unlockCells, addColumn, renameColumn, deleteColumn, toggleColumnHidden,
  moveColumn, addRow, addEmptyRow: addRow, deleteRow, setSort, applyAiTable, patchAiTable, setProjectSet, setProjectIgnored,
  setProjectStatus, setProjectManualRank,
});
export function useProjectState(): readonly TrackedProject[] {
  return useSyncExternalStore(subscribe, getProjectsSnapshot, getProjectsSnapshot);
}
export async function hydrateProjectsFromDb(targetStore?: CleverInboxStore): Promise<{ ok: boolean }> {
  if (targetStore === undefined) {
    projectsHydrationState = "ok";
    return { ok: true };
  }
  const store = targetStore;
  if (readRawStorage(STORAGE_KEY) !== null) {
    const legacy = readProjects(STORAGE_KEY);
    if (legacy.length > 0) {
      try {
        await store.bulkPutTrackedProjectRows(legacy.map(toProjectRow));
      } catch {
        /* legacy project rows stay in local storage when the database write fails */
      }
    }
    removeStorage(STORAGE_KEY);
  }
  let rows: StoredTrackedProjectRow[];
  try {
    rows = await store.listTrackedProjectRows();
  } catch (error) {
    projectsHydrationState = "failed";
    console.warn("[CleverInbox] hydrateProjectsFromDb failed:", error);
    return { ok: false };
  }
  projectsHydrationState = "ok";
  if (rows.length === 0) return { ok: true };
  projects = rows.map(trackedProjectFromRow);
  emit();
  return { ok: true };
}

export async function syncProjectsFromDb(targetStore?: CleverInboxStore): Promise<{ ok: boolean }> {
  if (targetStore === undefined) return { ok: true };
  let rows: StoredTrackedProjectRow[];
  try {
    rows = await targetStore.listTrackedProjectRows();
  } catch (error) {
    console.warn("[CleverInbox] syncProjectsFromDb failed:", error);
    return { ok: false };
  }
  projectsHydrationState = "ok";
  projects = rows.map(trackedProjectFromRow);
  emit();
  return { ok: true };
}

export function areProjectsHydratedOk(): boolean {
  return projectsHydrationState === "ok";
}

export function didProjectsHydrationFail(): boolean {
  return projectsHydrationState === "failed";
}
export function reloadProjectsFromStorage(): void {
  projects = readProjects(STORAGE_KEY);
  emit();
  if (readRawStorage(STORAGE_KEY) === null) return;
  const rows = projects.map(toProjectRow);
  enqueueWrite(async (store) => {
    if (rows.length > 0) await store.bulkPutTrackedProjectRows(rows);
    removeStorage(STORAGE_KEY);
  });
}
