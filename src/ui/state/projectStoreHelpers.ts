import type { ExtractedItem, StoredEmail } from "../../index";
import type { ProjectColumn, ProjectTableRow, TrackedProject } from "./projectStore";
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