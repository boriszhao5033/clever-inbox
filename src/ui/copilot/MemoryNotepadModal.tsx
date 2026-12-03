import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type Rule } from "../../index";
import { memoryActions, useMemoryState, type MemoryNote, type MemoryScope } from "../state/memoryStore";
import { useProjectState, type TrackedProject } from "../state/projectStore";
import { queries } from "../services/runtime";

type ScopeFilter = "all" | "global" | "chat_only" | "project" | "rule";
interface Draft { title: string; content: string; scope: MemoryScope; pinned: boolean; }
interface ScopeOption { value: MemoryScope; label: string; }
const EMPTY_DRAFT: Draft = { title: "", content: "", scope: "global", pinned: false };
const BUTTON = "rounded-sm border border-neutral-300 px-2 py-1 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-xs text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const FIELD = "w-full border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:border-neutral-100";

function categoryOf(scope: MemoryScope): ScopeFilter {
  if (scope === "global" || scope === "chat_only") return scope;
  return scope.startsWith("project:") ? "project" : "rule";
}

function buildScopeOptions(locale: LocaleCode, rules: readonly Rule[], projects: readonly TrackedProject[]): ScopeOption[] {
  const options: ScopeOption[] = [
    { value: "global", label: uiT(locale, "memory.scopeGlobal") },
    { value: "chat_only", label: uiT(locale, "memory.scopeChatOnly") },
  ];
  for (const project of projects) options.push({ value: `project:${project.id}`, label: uiT(locale, "memory.scopeProject", { name: project.name }) });
  for (const rule of rules) options.push({ value: `rule:${rule.id}`, label: uiT(locale, "memory.scopeRule", { name: rule.name }) });
  return options;
}

function scopeText(scope: MemoryScope, options: readonly ScopeOption[]): string {
  return options.find((option) => option.value === scope)?.label ?? scope;
}

function filterLabel(locale: LocaleCode, filter: ScopeFilter): string {
  if (filter === "all") return uiT(locale, "memory.filterAll");
  if (filter === "global") return uiT(locale, "memory.filterGlobal");
  if (filter === "chat_only") return uiT(locale, "memory.filterChatOnly");
  return filter === "project" ? uiT(locale, "memory.filterProject") : uiT(locale, "memory.filterRule");
}

export interface MemoryNotepadModalProps {
  open: boolean;
  locale: LocaleCode;
  onClose: () => void;
}

export function MemoryNotepadModal({ open, locale, onClose }: MemoryNotepadModalProps) {
  const notes = useMemoryState();
  const projects = useProjectState();
  const config = useLiveQuery(() => queries.getConfig(), []);
  const options = buildScopeOptions(locale, config?.rules ?? [], projects);
  const [filter, setFilter] = useState<ScopeFilter>("all");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<Draft>({ ...EMPTY_DRAFT });
  if (!open) return null;

  const visible = notes.filter((note) => filter === "all" || categoryOf(note.scope) === filter);
  const filters: ScopeFilter[] = ["all", "global", "chat_only", "project", "rule"];

  function startNew(): void {
    setEditingId(null);
    setDraft({ ...EMPTY_DRAFT });
  }

  function selectNote(note: MemoryNote): void {
    setEditingId(note.id);
    setDraft({ title: note.title, content: note.content, scope: note.scope, pinned: note.pinned });
  }

  function save(): void {
    if (draft.title.trim().length === 0 && draft.content.trim().length === 0) return;
    const result = memoryActions.upsertNote({
      id: editingId ?? undefined,
      title: draft.title,
      content: draft.content,
      scope: draft.scope,
      pinned: draft.pinned,
    });
    setEditingId(result.note.id);
    setDraft({ title: result.note.title, content: result.note.content, scope: result.note.scope, pinned: result.note.pinned });
  }

  function remove(): void {
    if (editingId === null) return;
    memoryActions.deleteNote(editingId);
    startNew();
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-neutral-950/40 p-4">
      <div role="dialog" aria-modal="true" aria-label={uiT(locale, "memory.modalTitle")}
        className="flex h-[80vh] w-full max-w-4xl flex-col border border-neutral-300 bg-white text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <div>
            <h2 className="text-sm font-semibold">{uiT(locale, "memory.modalTitle")}</h2>
            <p className="mt-1 max-w-2xl text-[11px] leading-4 text-neutral-500 dark:text-neutral-400">{uiT(locale, "memory.modalSubtitle")}</p>
          </div>
          <button type="button" onClick={onClose} className={BUTTON}>{uiT(locale, "common.close")}</button>
        </header>
        <div className="flex shrink-0 flex-wrap gap-1 border-b border-neutral-200 px-3 py-1.5 dark:border-neutral-800">
          {filters.map((entry) => (
            <button key={entry} type="button" onClick={() => setFilter(entry)} aria-pressed={filter === entry}
              className={`${BUTTON} ${filter === entry ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900" : ""}`}>
              {filterLabel(locale, entry)}
            </button>
          ))}
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-60 shrink-0 flex-col border-r border-neutral-200 dark:border-neutral-800">
            <div className="shrink-0 p-2">
              <button type="button" onClick={startNew} className={`${PRIMARY} w-full`}>{uiT(locale, "memory.newNote")}</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {visible.length === 0 ? (
                <p className="px-1 py-3 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "memory.empty")}</p>
              ) : visible.map((note) => (
                <button key={note.id} type="button" onClick={() => selectNote(note)} aria-pressed={editingId === note.id}
                  className={`mb-1 flex w-full flex-col gap-0.5 border px-2 py-1 text-left text-xs ${editingId === note.id ? "border-neutral-900 bg-neutral-50 dark:border-neutral-100 dark:bg-neutral-900" : "border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{note.title || uiT(locale, "memory.titlePlaceholder")}</span>
                    {note.pinned ? <span className="shrink-0 border border-neutral-300 px-1 text-[10px] dark:border-neutral-700">{uiT(locale, "memory.unpin")}</span> : null}
                  </span>
                  <span className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">{scopeText(note.scope, options)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1 overflow-y-auto p-3">
            <div className="flex flex-col gap-2">
              <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder={uiT(locale, "memory.titlePlaceholder")} className={FIELD} />
              <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
                <span className="shrink-0">{uiT(locale, "memory.scopeLabel")}</span>
                <select value={draft.scope} onChange={(event) => setDraft({ ...draft, scope: event.target.value as MemoryScope })} className={FIELD}>
                  {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
                <input type="checkbox" checked={draft.pinned} onChange={(event) => setDraft({ ...draft, pinned: event.target.checked })} />
                {draft.pinned ? uiT(locale, "memory.unpin") : uiT(locale, "memory.pin")}
              </label>
              <textarea value={draft.content} onChange={(event) => setDraft({ ...draft, content: event.target.value })}
                placeholder={uiT(locale, "memory.contentPlaceholder")} rows={10} className={`${FIELD} resize-none`} />
              <div className="flex items-center gap-2">
                <button type="button" onClick={save} className={PRIMARY}>{uiT(locale, "memory.save")}</button>
                <button type="button" onClick={remove} disabled={editingId === null} className={BUTTON}>{uiT(locale, "memory.delete")}</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}