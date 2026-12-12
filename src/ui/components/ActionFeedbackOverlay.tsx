import { useEffect, useRef, useState } from "react";
import { uiT } from "../../index";
import type { LocaleCode } from "../../index";
import { LARGE_BATCH_WARNING_THRESHOLD } from "../copilot/copilotApply";

export interface BatchProgress {
  done: number;
  total: number;
}

export interface ConfirmDeleteModalProps {
  locale: LocaleCode;
  title: string;
  countLabel: string;
  items: readonly string[];
  safetyNote: string;
  warning?: string;
  confirmLabel: string;
  cancelLabel: string;
  busy?: boolean;
  progress?: BatchProgress | null;
  testId?: string;
  confirmBtnTestId?: string;
  cancelBtnTestId?: string;
  onConfirm: () => void;
  onCancel: () => void;
}

export function ConfirmDeleteModal({
  locale,
  title,
  countLabel,
  items,
  safetyNote,
  warning,
  confirmLabel,
  cancelLabel,
  busy = false,
  progress = null,
  testId,
  confirmBtnTestId,
  cancelBtnTestId,
  onConfirm,
  onCancel,
}: ConfirmDeleteModalProps) {
  const cancelRef = useRef(onCancel);
  cancelRef.current = onCancel;
  useEffect(() => {
    function handleKey(event: KeyboardEvent): void {
      if (event.key === "Escape") cancelRef.current();
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, []);
  const large = items.length > LARGE_BATCH_WARNING_THRESHOLD;
  const batchLabel = progress !== null && progress.total > 0
    ? uiT(locale, "tool.batchExecuting", { done: progress.done, total: progress.total })
    : null;
  return (
    <div data-testid={testId ?? "ci-confirm-delete-modal"} className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" role="dialog" aria-modal="true">
      <div className="flex max-h-[85vh] w-full max-w-md flex-col border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] text-[var(--ci-text-primary)] shadow-md">
        <div className="border-b border-[var(--ci-border-default)] px-3 py-2 text-xs font-semibold">{title}</div>
        <div className="flex min-h-0 flex-col gap-2 px-3 py-2 text-[11px] leading-4">
          <span className="font-medium">{countLabel}</span>
          {large ? (
            <div data-testid="confirm-delete-large-batch-note" className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[var(--ci-warn-text)]">
              {uiT(locale, "tool.largeBatchModalNote", { count: items.length })}
            </div>
          ) : null}
          {warning !== undefined && warning.length > 0 ? (
            <div className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[var(--ci-warn-text)]">{warning}</div>
          ) : null}
          {items.length > 0 ? (
            <ul className="max-h-48 overflow-y-auto ci-scroll border border-[var(--ci-border-subtle)] p-1.5">
              {items.map((item, index) => (
                <li key={`confirm_item_${index}`} className="truncate">{item}</li>
              ))}
            </ul>
          ) : null}
          <span className="text-[var(--ci-text-secondary)]">{safetyNote}</span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-1 border-t border-[var(--ci-border-default)] px-3 py-2">
          {busy ? <span className="mr-auto animate-spin text-[13px] leading-none text-[var(--ci-text-secondary)]">◌</span> : null}
          {batchLabel !== null ? <span className="mr-auto text-[11px] tabular-nums text-[var(--ci-text-secondary)]">{batchLabel}</span> : null}
          <button type="button" data-testid={cancelBtnTestId ?? "ci-confirm-delete-cancel"} className="ci-btn ci-btn-xs" disabled={busy} onClick={onCancel}>{cancelLabel}</button>
          <button type="button" data-testid={confirmBtnTestId ?? "ci-confirm-delete-confirm"} className="ci-btn ci-btn-danger ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50" disabled={busy} onClick={onConfirm}>{confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

export interface ActionUndoToastProps {
  locale: LocaleCode;
  message: string;
  undoLabel?: string;
  onUndo?: () => void;
  onDismiss: () => void;
  undoBtnTestId?: string;
  dismissBtnTestId?: string;
  testId?: string;
  durationMs?: number;
}

const DEFAULT_TOAST_MS = 8000;

export function ActionUndoToast({
  locale,
  message,
  undoLabel,
  onUndo,
  onDismiss,
  undoBtnTestId,
  dismissBtnTestId,
  testId,
  durationMs = DEFAULT_TOAST_MS,
}: ActionUndoToastProps) {
  const [paused, setPaused] = useState(false);
  const remainingRef = useRef(durationMs);
  const dismissRef = useRef(onDismiss);
  dismissRef.current = onDismiss;
  useEffect(() => {
    if (paused) return undefined;
    const startedAt = Date.now();
    const handle = setTimeout(() => { dismissRef.current(); }, remainingRef.current);
    return () => {
      clearTimeout(handle);
      remainingRef.current = Math.max(0, remainingRef.current - (Date.now() - startedAt));
    };
  }, [paused]);
  return (
    <div
      data-testid={testId ?? "ci-action-undo-toast"}
      role="status"
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
      onFocus={() => setPaused(true)}
      onBlur={() => setPaused(false)}
      className="fixed bottom-10 right-4 z-50 flex max-w-md items-center gap-2 border border-[var(--ci-border-strong)] bg-[var(--ci-bg-canvas)] px-3 py-2 text-xs text-[var(--ci-text-primary)] shadow-md"
    >
      <span className="min-w-0 flex-1 truncate">{message}</span>
      {onUndo !== undefined ? (
        <button type="button" data-testid={undoBtnTestId} className="ci-btn ci-btn-xs shrink-0" onClick={onUndo}>
          {undoLabel ?? uiT(locale, "common.undo")}
        </button>
      ) : null}
      <button
        type="button"
        data-testid={dismissBtnTestId}
        aria-label={uiT(locale, "common.dismissToast")}
        title={uiT(locale, "common.dismissToast")}
        className="shrink-0 px-1 text-[13px] leading-none text-[var(--ci-text-muted)] hover:text-[var(--ci-text-primary)]"
        onClick={onDismiss}
      >
        ×
      </button>
    </div>
  );
}