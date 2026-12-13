import { useEffect, useRef, useState, type ChangeEvent } from "react";
import {
  PROMPT_STAGE_IDS,
  uiT,
  type GlobalCheckpointRecord,
  type LocaleCode,
  type PromptStageId,
  type UiKey,
} from "../../index";
import {
  CheckpointImportError,
  createGlobalCheckpoint,
  deleteGlobalCheckpoint,
  exportCheckpointToJson,
  exportCurrentConfigToJson,
  importCheckpointFromJson,
  listGlobalCheckpoints,
  previewCheckpointDiff,
  restoreGlobalCheckpoint,
  setGlobalCheckpointPinned,
  type CheckpointDiffPreview,
  type CheckpointImportErrorCode,
} from "../services/checkpointService";
import { downloadTextFile } from "../services/workspaceBackup";
import { forceRefreshWorkspace, useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface ConfigCheckpointsSectionProps {
  locale: LocaleCode;
}

const STAGE_NAME_KEYS: Record<PromptStageId, UiKey> = {
  stage1_screening: "checkpoint.stage1Name",
  stage2_extraction: "checkpoint.stage2Name",
  stage3_briefing: "checkpoint.stage3Name",
};

const IMPORT_ERROR_KEYS: Record<CheckpointImportErrorCode, UiKey> = {
  EMPTY_FILE: "checkpoint.importErrorEmpty",
  FILE_TOO_LARGE: "checkpoint.importErrorTooLarge",
  INVALID_FORMAT: "checkpoint.importErrorFormat",
  UNSUPPORTED_VERSION: "checkpoint.importErrorVersion",
  INVALID_PROMPTS: "checkpoint.importErrorPrompts",
  INVALID_RULES_CONFIG: "checkpoint.importErrorRules",
  CONTAINS_FORBIDDEN_FIELDS: "checkpoint.importErrorFormat",
};

function formatTime(timestamp: number, locale: LocaleCode): string {
  return new Date(timestamp).toLocaleString(locale);
}

export function ConfigCheckpointsSection({ locale }: ConfigCheckpointsSectionProps) {
  const [checkpoints, setCheckpoints] = useState<GlobalCheckpointRecord[] | null>(null);
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<CheckpointDiffPreview | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  async function reload(): Promise<void> {
    try {
      setCheckpoints(await listGlobalCheckpoints());
    } catch {
      setCheckpoints([]);
    }
  }

  useEffect(() => {
    void reload();
  }, [refreshEpoch]);

  async function handleCreate(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await createGlobalCheckpoint(note);
      setNote("");
      await reload();
      await forceRefreshWorkspace();
      setNotice(uiT(locale, "checkpoint.created"));
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    } finally {
      setBusy(false);
    }
  }

  async function handlePreview(id: string): Promise<void> {
    setError(null);
    try {
      const data = await previewCheckpointDiff(id);
      setPreview((current) => current !== null && current.checkpointId === id ? null : data);
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    }
  }

  async function handleRestore(id: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await restoreGlobalCheckpoint(id);
      setConfirmId(null);
      setPreview(null);
      window.dispatchEvent(new Event("ci:prompt-policy-updated"));
      await reload();
      await forceRefreshWorkspace();
      setNotice(uiT(locale, "checkpoint.restored"));
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete(id: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await deleteGlobalCheckpoint(id);
      if (preview !== null && preview.checkpointId === id) setPreview(null);
      if (confirmId === id) setConfirmId(null);
      if (deleteConfirmId === id) setDeleteConfirmId(null);
      await reload();
      await forceRefreshWorkspace();
      setNotice(uiT(locale, "checkpoint.deleted"));
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleTogglePin(id: string, pinned: boolean): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      await setGlobalCheckpointPinned(id, pinned);
      await reload();
      await forceRefreshWorkspace();
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    } finally {
      setBusy(false);
    }
  }

  function handleDeleteClick(checkpoint: GlobalCheckpointRecord): void {
    if (checkpoint.pinned === true) setDeleteConfirmId((current) => current === checkpoint.id ? null : checkpoint.id);
    else void handleDelete(checkpoint.id);
  }

  async function handleExportCurrent(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const result = await exportCurrentConfigToJson(note);
      downloadTextFile(result.filename, result.json, "application/json;charset=utf-8");
      setNotice(uiT(locale, "checkpoint.exportedNotice"));
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleExportCheckpoint(id: string): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const result = await exportCheckpointToJson(id);
      downloadTextFile(result.filename, result.json, "application/json;charset=utf-8");
      setNotice(uiT(locale, "checkpoint.exportedNotice"));
    } catch {
      setError(uiT(locale, "checkpoint.actionError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleImportFile(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (file === undefined) return;
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const text = await file.text();
      const record = await importCheckpointFromJson(text, undefined, {
        notePrefix: uiT(locale, "checkpoint.importedPrefix"),
      });
      await reload();
      await forceRefreshWorkspace();
      setNotice(uiT(locale, "checkpoint.importedNotice", { note: record.note }));
    } catch (err) {
      if (err instanceof CheckpointImportError) {
        setError(uiT(locale, IMPORT_ERROR_KEYS[err.code]));
      } else {
        setError(uiT(locale, "checkpoint.actionError"));
      }
    } finally {
      setBusy(false);
    }
  }

  function renderDiff(data: CheckpointDiffPreview): JSX.Element {
    if (!data.hasAnyChange) {
      return <p className="mt-2 text-[11px] ci-text-secondary">{uiT(locale, "checkpoint.identical")}</p>;
    }
    const changedStages = PROMPT_STAGE_IDS.filter((stage) => data.prompts[stage].changed);
    return (
      <div data-testid="checkpoint-diff-lines" className="mt-2 space-y-1 rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] p-2 text-[11px] leading-5">
        <p className="font-semibold">{uiT(locale, "checkpoint.diffTitle")}</p>
        {changedStages.map((stage) => {
          const summary = data.prompts[stage];
          return (
            <div key={stage}>
              <p className="ci-text-secondary">
                {uiT(locale, "checkpoint.promptChanged", {
                  name: uiT(locale, STAGE_NAME_KEYS[stage]),
                  added: summary.addedLines,
                  removed: summary.removedLines,
                })}
              </p>
              <div className="max-h-32 overflow-y-auto ci-scroll font-mono text-[10px] leading-4">
                {summary.diffLines.map((line, index) => (
                  <div
                    key={`${stage}_${index}`}
                    className={line.type === "add" ? "text-[var(--ci-success-text)]" : line.type === "remove" ? "text-[var(--ci-danger-text)]" : "ci-text-muted"}
                  >
                    {line.type === "add" ? "+" : line.type === "remove" ? "-" : " "} {line.text}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
        {data.bootstrapPromptChanged ? <p className="ci-text-secondary">{uiT(locale, "checkpoint.bootstrapChanged")}</p> : null}
        {data.rulesAdded.length > 0 ? <p className="ci-text-secondary">{uiT(locale, "checkpoint.rulesAdded", { count: data.rulesAdded.length })} · {data.rulesAdded.join(", ")}</p> : null}
        {data.rulesRemoved.length > 0 ? <p className="ci-text-secondary">{uiT(locale, "checkpoint.rulesRemoved", { count: data.rulesRemoved.length })} · {data.rulesRemoved.join(", ")}</p> : null}
        {data.rulesModified.length > 0 ? <p className="ci-text-secondary">{uiT(locale, "checkpoint.rulesModified", { count: data.rulesModified.length })} · {data.rulesModified.join(", ")}</p> : null}
        {data.globalPrefsChangedKeys.length > 0 ? (
          <p className="ci-text-secondary">
            {uiT(locale, "checkpoint.prefsChanged", { count: data.globalPrefsChangedKeys.length })} · {data.globalPrefsChangedKeys.join(", ")}
          </p>
        ) : null}
        <p className="ci-text-secondary">{uiT(locale, "checkpoint.memoryChanged", { before: data.memoriesCountBefore, target: data.memoriesCountTarget })}</p>
        <p className="ci-text-secondary">{uiT(locale, "checkpoint.projectsChanged", { before: data.projectsCountBefore, target: data.projectsCountTarget })}</p>
        {data.manualOverridesChanged ? <p className="ci-text-secondary">{uiT(locale, "checkpoint.overridesChanged", { before: data.manualOverridesCountBefore, target: data.manualOverridesCountTarget })}</p> : null}
        {data.accountDatesChanged ? <p className="ci-text-secondary">{uiT(locale, "checkpoint.datesChanged")}</p> : null}
      </div>
    );
  }

  return (
    <section className="ci-card p-3">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold">{uiT(locale, "checkpoint.title")}</h2>
        <div className="flex flex-wrap items-center gap-1">
          <button
            type="button"
            data-testid="export-current-config-btn"
            disabled={busy}
            onClick={() => { void handleExportCurrent(); }}
            className="ci-btn ci-btn-sm"
          >
            {uiT(locale, "checkpoint.exportCurrent")}
          </button>
          <button
            type="button"
            data-testid="import-checkpoint-file-btn"
            disabled={busy}
            onClick={() => fileInputRef.current?.click()}
            className="ci-btn ci-btn-sm"
          >
            {uiT(locale, "checkpoint.importFile")}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            data-testid="import-checkpoint-file-input"
            className="hidden"
            onChange={(event) => { void handleImportFile(event); }}
          />
        </div>
        <p className="w-full text-[11px] leading-5 ci-text-muted">{uiT(locale, "checkpoint.subtitle")}</p>
      </header>

      <div className="mt-2 flex flex-wrap items-center gap-2">
        <input
          data-testid="checkpoint-note-input"
          value={note}
          onChange={(event) => setNote(event.target.value)}
          placeholder={uiT(locale, "checkpoint.notePlaceholder")}
          className="ci-input min-w-0 flex-1 text-xs"
        />
        <button type="button" data-testid="checkpoint-create-btn" disabled={busy} onClick={() => { void handleCreate(); }} className="ci-btn ci-btn-primary ci-btn-sm">
          {uiT(locale, "checkpoint.create")}
        </button>
      </div>

      {notice === null ? null : <p data-testid="checkpoint-notice-msg" className="mt-2 text-[11px] text-[var(--ci-success-text)]">{notice}</p>}
      {error === null ? null : <p data-testid="checkpoint-error-msg" className="mt-2 text-[11px] text-[var(--ci-danger-text)]">{error}</p>}

      {checkpoints !== null && checkpoints.length === 0 ? (
        <p className="mt-3 rounded border border-[var(--ci-border-default)] px-3 py-2 text-[11px] ci-text-muted">{uiT(locale, "checkpoint.empty")}</p>
      ) : null}

      <ul className="mt-2 space-y-2">
        {(checkpoints ?? []).map((checkpoint) => (
          <li key={checkpoint.id} className="rounded border border-[var(--ci-border-default)] p-2">
            <div className="flex flex-wrap items-baseline justify-between gap-1">
              <span className="flex flex-wrap items-center gap-1">
                <span className="text-xs font-semibold">{checkpoint.note}</span>
                {checkpoint.pinned === true ? (
                  <span className="ci-badge-warn px-1.5 py-0.5 text-[10px]">{uiT(locale, "checkpoint.pinnedBadge")}</span>
                ) : null}
              </span>
              <span className="text-[10px] ci-text-muted">{formatTime(checkpoint.createdAt, locale)}</span>
            </div>
            <div className="mt-1 flex flex-wrap gap-1">
              <button
                type="button"
                data-testid="checkpoint-pin-btn"
                aria-pressed={checkpoint.pinned === true}
                title={uiT(locale, checkpoint.pinned === true ? "checkpoint.unpin" : "checkpoint.pin")}
                aria-label={uiT(locale, checkpoint.pinned === true ? "checkpoint.unpin" : "checkpoint.pin")}
                disabled={busy}
                onClick={() => { void handleTogglePin(checkpoint.id, checkpoint.pinned !== true); }}
                className={`ci-btn ci-btn-xs ${checkpoint.pinned === true ? "text-[var(--ci-warn-text)]" : ""}`}
              >
                {checkpoint.pinned === true ? "★" : "☆"}
              </button>
              <button type="button" data-testid="checkpoint-diff-btn" onClick={() => { void handlePreview(checkpoint.id); }} className="ci-btn ci-btn-sm">{uiT(locale, "checkpoint.previewDiff")}</button>
              <button type="button" data-testid="checkpoint-restore-btn" disabled={busy} onClick={() => setConfirmId((current) => current === checkpoint.id ? null : checkpoint.id)} className="ci-btn ci-btn-sm">{uiT(locale, "checkpoint.restore")}</button>
              <button type="button" data-testid="checkpoint-delete-btn" disabled={busy} onClick={() => handleDeleteClick(checkpoint)} className="ci-btn ci-btn-danger ci-btn-sm">{uiT(locale, "checkpoint.delete")}</button>
              <button type="button" data-testid="export-checkpoint-file-btn" disabled={busy} onClick={() => { void handleExportCheckpoint(checkpoint.id); }} className="ci-btn ci-btn-sm">{uiT(locale, "checkpoint.exportFile")}</button>
            </div>
            {deleteConfirmId === checkpoint.id ? (
              <div data-testid="checkpoint-delete-confirm-panel" className="mt-2 rounded border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] px-2 py-1.5">
                <p className="text-[11px] leading-5 ci-text-secondary">{uiT(locale, "checkpoint.confirmDeletePinnedHint")}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <button type="button" data-testid="checkpoint-delete-confirm-btn" disabled={busy} onClick={() => { void handleDelete(checkpoint.id); }} className="ci-btn ci-btn-danger ci-btn-sm">{uiT(locale, "checkpoint.confirmDeletePinned")}</button>
                  <button type="button" onClick={() => setDeleteConfirmId(null)} className="ci-btn ci-btn-sm">{uiT(locale, "checkpoint.cancel")}</button>
                </div>
              </div>
            ) : null}
            {confirmId === checkpoint.id ? (
              <div className="mt-2 rounded border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1.5">
                <p className="text-[11px] leading-5 ci-text-secondary">{uiT(locale, "checkpoint.confirmRestoreHint")}</p>
                <div className="mt-1 flex flex-wrap gap-1">
                  <button type="button" data-testid="checkpoint-restore-confirm-btn" disabled={busy} onClick={() => { void handleRestore(checkpoint.id); }} className="ci-btn ci-btn-danger ci-btn-sm">{uiT(locale, "checkpoint.confirmRestore")}</button>
                  <button type="button" onClick={() => setConfirmId(null)} className="ci-btn ci-btn-sm">{uiT(locale, "checkpoint.cancel")}</button>
                </div>
              </div>
            ) : null}
            {preview !== null && preview.checkpointId === checkpoint.id ? renderDiff(preview) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}