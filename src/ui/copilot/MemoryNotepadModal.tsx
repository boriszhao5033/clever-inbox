import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type Rule } from "../../index";
import { memoryActions, useMemoryState, type MemoryNote, type MemoryScope } from "../state/memoryStore";
import { useProjectState, type TrackedProject } from "../state/projectStore";
import { queries } from "../services/runtime";

type ScopeFilter = "all" | "global" | "chat_only" | "project" | "rule";
interface Draft { title: string; content: string; scope: MemoryScope; pinned: boolean; }
interface ScopeOption { value: MemoryScope; label: string; }
const EMPTY_DRAFT: Draft = { title: "", content: "", scope: "global", pinned: false };
const BUTTON = "ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50";
const PRIMARY = "ci-btn ci-btn-primary ci-btn-sm";
const FIELD = "ci-input px-2 py-1 text-xs";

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
  useEffect(() => {
    if (!open) return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopPropagation();
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [open, onClose]);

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-4">
      <div role="dialog" aria-modal="true" aria-label={uiT(locale, "memory.modalTitle")}
        className="ci-card flex h-[80vh] w-full max-w-4xl flex-col">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <div>
            <h2 className="text-sm font-semibold">{uiT(locale, "memory.modalTitle")}</h2>
            <p className="mt-1 max-w-2xl text-[11px] leading-4 text-[var(--ci-text-muted)]">{uiT(locale, "memory.modalSubtitle")}</p>
          </div>
          <button type="button" onClick={onClose} className={BUTTON}>{uiT(locale, "common.close")}</button>
        </header>
        <div className="flex shrink-0 flex-wrap items-center gap-1 border-b border-[var(--ci-border-default)] px-3 py-1.5">
          <div className="ci-seg-group" role="group">
            {filters.map((entry) => (
              <button key={entry} type="button" onClick={() => setFilter(entry)} aria-pressed={filter === entry}
                className={`ci-seg-btn ${filter === entry ? "ci-seg-btn-active" : ""}`}>
                {filterLabel(locale, entry)}
              </button>
            ))}
          </div>
        </div>
        <div className="flex min-h-0 flex-1">
          <div className="flex w-60 shrink-0 flex-col border-r border-[var(--ci-border-default)]">
            <div className="shrink-0 p-2">
              <button type="button" onClick={startNew} className={`${PRIMARY} w-full`}>{uiT(locale, "memory.newNote")}</button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-2">
              {visible.length === 0 ? (
                <p className="px-1 py-3 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "memory.empty")}</p>
              ) : visible.map((note) => (
                <button key={note.id} type="button" onClick={() => selectNote(note)} aria-pressed={editingId === note.id}
                  className={`mb-1 flex w-full flex-col gap-0.5 rounded border px-2 py-1 text-left text-xs ${editingId === note.id ? "ci-seg-btn-active" : "border-[var(--ci-border-default)] hover:bg-[var(--ci-bg-hover)]"}`}>
                  <span className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{note.title || uiT(locale, "memory.titlePlaceholder")}</span>
                    {note.pinned ? <span className="shrink-0 border border-[var(--ci-border-default)] px-1 text-[10px] dark:border-[var(--ci-border-default)]">{uiT(locale, "memory.unpin")}</span> : null}
                  </span>
                  <span className="truncate text-[10px] text-[var(--ci-text-muted)]">{scopeText(note.scope, options)}</span>
                </button>
              ))}
            </div>
          </div>
          <div className="min-w-0 flex-1 overflow-y-auto p-3">
            <div className="flex flex-col gap-2">
              <input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })}
                placeholder={uiT(locale, "memory.titlePlaceholder")} className={FIELD} />
              <label className="flex items-center gap-2 text-xs text-[var(--ci-text-secondary)]">
                <span className="shrink-0">{uiT(locale, "memory.scopeLabel")}</span>
                <select value={draft.scope} onChange={(event) => setDraft({ ...draft, scope: event.target.value as MemoryScope })} className={FIELD}>
                  {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </label>
              <label className="flex items-center gap-2 text-xs text-[var(--ci-text-secondary)]">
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