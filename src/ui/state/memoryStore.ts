import { useSyncExternalStore } from "react";
export type MemoryScope = "global" | "chat_only" | `project:${string}` | `rule:${string}`;
export interface MemoryNote { id: string; title: string; content: string; scope: MemoryScope; pinned: boolean; updatedAt: number; }
export interface MemoryWriteToastState { id: string; noteId: string; title: string; previousNote: MemoryNote | null; }
interface MemoryCatalogEntry { id: string; title: string; scope: MemoryScope; pinned: boolean; }
interface PinnedMemoryEntry { id: string; title: string; scope: MemoryScope; content: string; }
interface MemoryCatalog { index: MemoryCatalogEntry[]; pinnedNotes: PinnedMemoryEntry[]; }
type Listener = () => void;
const STORAGE_KEY = "ci.memories";
const IMPORT_EVENT = "ci:workspace-imported";
const COST_POLICY_ID = "mem_default_cost_policy";
const LISTENERS = new Set<Listener>();
let counter = 0;
let notes: MemoryNote[] = loadInitialNotes();
let activeToast: MemoryWriteToastState | null = null;
function isRecord(value: unknown): value is Record<string, unknown> { return typeof value === "object" && value !== null; }
function isScope(value: unknown): value is MemoryScope {
  return value === "global" || value === "chat_only" ||
    (typeof value === "string" && (value.startsWith("project:") || value.startsWith("rule:")));
}
function normalizeNote(value: unknown): MemoryNote | null {
  if (!isRecord(value)) return null;
  const id = typeof value["id"] === "string" ? value["id"] : "";
  if (id.length === 0) return null;
  const legacy = typeof value["text"] === "string" ? value["text"] : "";
  return {
    id,
    title: typeof value["title"] === "string" ? value["title"] : legacy,
    content: typeof value["content"] === "string" ? value["content"] : legacy,
    scope: isScope(value["scope"]) ? value["scope"] : "global",
    pinned: value["pinned"] === true,
    updatedAt: typeof value["updatedAt"] === "number" ? value["updatedAt"] : Date.now(),
  };
}
function readNotes(): MemoryNote[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const result: MemoryNote[] = [];
    for (const entry of parsed) { const note = normalizeNote(entry); if (note !== null) result.push(note); }
    return result;
  } catch { return []; }
}
function defaultCostPolicyNote(): MemoryNote {
  return {
    id: COST_POLICY_ID,
    title: "成本与最低开销策略 / Cost & Minimal-Token Policy",
    content: "优先采用零成本本地修改（改名、改颜色等纯展示调整），避免无谓重跑。需要重跑时，先估算影响范围，并尽量缩小到已命中规则或近 7 天的邮件。\nPrefer zero-cost local edits (names, colors). Before each rerun, estimate the impact and keep the scope to already-matched or last-7-day mail.",
    scope: "global",
    pinned: true,
    updatedAt: Date.now(),
  };
}
function loadInitialNotes(): MemoryNote[] {
  if (typeof localStorage === "undefined") return [];
  try {
    if (localStorage.getItem(STORAGE_KEY) !== null) return readNotes();
    const seeded = [defaultCostPolicyNote()];
    localStorage.setItem(STORAGE_KEY, JSON.stringify(seeded));
    return seeded;
  } catch {
    return readNotes();
  }
}
function persist(): void {
  try { if (typeof localStorage === "undefined") return; localStorage.setItem(STORAGE_KEY, JSON.stringify(notes)); } catch { return; }
}
function emit(): void { for (const listener of LISTENERS) listener(); }
function subscribe(listener: Listener): () => void { LISTENERS.add(listener); return () => { LISTENERS.delete(listener); }; }
function nextId(prefix: string): string { counter += 1; return `${prefix}_${Date.now()}_${counter}`; }
function commit(next: MemoryNote[], toast?: MemoryWriteToastState): void {
  notes = next;
  if (toast !== undefined) activeToast = toast;
  persist();
  emit();
}
function upsertNote(
  input: { id?: string; title: string; content: string; scope: MemoryScope; pinned?: boolean },
  opts?: { fromAi?: boolean },
): { note: MemoryNote; previous: MemoryNote | null } {
  const index = input.id === undefined ? -1 : notes.findIndex((note) => note.id === input.id);
  const previous = index >= 0 ? notes[index] ?? null : null;
  const note: MemoryNote = {
    id: previous?.id ?? input.id ?? nextId("mem"),
    title: input.title,
    content: input.content,
    scope: input.scope,
    pinned: input.pinned ?? previous?.pinned ?? false,
    updatedAt: Date.now(),
  };
  const next = index >= 0
    ? notes.map((entry, current) => (current === index ? note : entry))
    : [...notes, note];
  const toast = opts?.fromAi === true
    ? { id: nextId("toast"), noteId: note.id, title: note.title, previousNote: previous }
    : undefined;
  commit(next, toast);
  return { note, previous };
}
function deleteNote(id: string): MemoryNote | null {
  const target = notes.find((note) => note.id === id) ?? null;
  if (target === null) return null;
  commit(notes.filter((note) => note.id !== id));
  if (activeToast?.noteId === id) { activeToast = null; emit(); }
  return target;
}
function togglePin(id: string): void {
  if (!notes.some((note) => note.id === id)) return;
  commit(notes.map((note) => (note.id === id ? { ...note, pinned: !note.pinned, updatedAt: Date.now() } : note)));
}
function restoreNoteSnapshot(noteId: string, previous: MemoryNote | null): void {
  if (previous === null) { commit(notes.filter((note) => note.id !== noteId)); return; }
  const exists = notes.some((note) => note.id === noteId);
  commit(exists ? notes.map((note) => (note.id === noteId ? previous : note)) : [...notes, previous]);
}
export function normalizeMemoryNotes(values: readonly unknown[]): MemoryNote[] {
  const normalized: MemoryNote[] = [];
  for (const entry of values) {
    const note = normalizeNote(entry);
    if (note !== null) normalized.push(note);
  }
  return normalized;
}
function replaceAllNotes(nextNotes: readonly unknown[]): void {
  activeToast = null;
  commit(normalizeMemoryNotes(nextNotes));
}
function replaceAll(nextNotes: readonly unknown[]): void {
  replaceAllNotes(nextNotes);
}
function restoreScopedMemories(params: { upsertedBefore: readonly MemoryNote[]; createdIds: readonly string[] }): void {
  const createdSet = new Set(params.createdIds);
  const byId = new Map<string, MemoryNote>();
  for (const note of notes) {
    if (createdSet.has(note.id)) continue;
    byId.set(note.id, note);
  }
  for (const before of params.upsertedBefore) byId.set(before.id, before);
  activeToast = null;
  commit([...byId.values()]);
}
function dismissToast(): void { if (activeToast === null) return; activeToast = null; emit(); }
function undoToast(): void {
  const toast = activeToast;
  if (toast === null) return;
  restoreNoteSnapshot(toast.noteId, toast.previousNote);
  activeToast = null;
  emit();
}
export function buildChatMemoryCatalog(source: readonly MemoryNote[]): MemoryCatalog {
  return {
    index: source.map((note) => ({ id: note.id, title: note.title, scope: note.scope, pinned: note.pinned })),
    pinnedNotes: source.filter((note) => note.pinned)
      .map((note) => ({ id: note.id, title: note.title, scope: note.scope, content: note.content })),
  };
}
export function readMemoryByIdOrQuery(idOrQuery: string): MemoryNote | null {
  const query = idOrQuery.trim();
  if (query.length === 0) return null;
  const exact = notes.find((note) => note.id === query);
  if (exact !== undefined) return exact;
  const lower = query.toLowerCase();
  return notes.find((note) => note.title.toLowerCase().includes(lower) || note.scope.toLowerCase().includes(lower)) ?? null;
}
function collectGlobal(): string {
  let text = "";
  for (const note of notes) {
    if (note.scope !== "global") continue;
    const content = note.content.trim();
    if (content.length === 0) continue;
    const separator = text.length > 0 ? "\n" : "";
    const remaining = 299 - text.length - separator.length;
    if (remaining <= 0) break;
    text += separator + (content.length <= remaining ? content : content.slice(0, remaining));
  }
  return text;
}
function scopeContents(scope: MemoryScope): string[] {
  return notes.filter((note) => note.scope === scope).map((note) => note.content.trim()).filter((content) => content.length > 0);
}
export function buildScopedBackgroundMemory(opts?: { ruleId?: string; projectId?: string }): string {
  const parts: string[] = [];
  const global = collectGlobal();
  if (global.length > 0) parts.push(global);
  if (opts?.ruleId !== undefined) parts.push(...scopeContents(`rule:${opts.ruleId}`));
  if (opts?.projectId !== undefined) parts.push(...scopeContents(`project:${opts.projectId}`));
  return parts.join("\n");
}
export function reloadMemoriesFromStorage(): void {
  notes = readNotes();
  emit();
}
export function getMemorySnapshot(): readonly MemoryNote[] { return notes; }
export function getMemoryToastSnapshot(): MemoryWriteToastState | null { return activeToast; }
export const memoryActions = Object.freeze({ upsertNote, deleteNote, togglePin, restoreNoteSnapshot, replaceAllNotes, replaceAll, restoreScopedMemories, dismissToast, undoToast });
export function useMemoryState(): readonly MemoryNote[] { return useSyncExternalStore(subscribe, getMemorySnapshot, getMemorySnapshot); }
export function useMemoryToast(): MemoryWriteToastState | null {
  return useSyncExternalStore(subscribe, getMemoryToastSnapshot, getMemoryToastSnapshot);
}
if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener(IMPORT_EVENT, () => { activeToast = null; emit(); });
}