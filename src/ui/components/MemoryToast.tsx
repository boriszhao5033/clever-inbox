import { uiT } from "../../index";
import type { LocaleCode } from "../../index";
import { memoryActions, useMemoryToast } from "../state/memoryStore";

export interface MemoryToastProps {
  locale: LocaleCode;
}
export function MemoryToast({ locale }: MemoryToastProps) {
  const toast = useMemoryToast();
  if (toast === null) return null;
  return (
    <div role="status" className="fixed bottom-10 right-2 z-50 flex max-w-sm items-center gap-2 border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1.5 text-[11px] text-[var(--ci-text-primary)] shadow-sm dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
      <span className="min-w-0 flex-1 truncate">{uiT(locale, "memory.toastSaved", { title: toast.title })}</span>
      <button type="button" onClick={memoryActions.undoToast} className="shrink-0 rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] ">
        {uiT(locale, "memory.toastUndo")}
      </button>
      <button type="button" onClick={memoryActions.dismissToast} aria-label={uiT(locale, "common.close")} title={uiT(locale, "common.close")} className="shrink-0 rounded-sm px-1 text-[var(--ci-text-muted)] hover:text-[var(--ci-text-primary)] dark:text-[var(--ci-text-muted)] dark:hover:text-[var(--ci-text-primary)]">
        ×
      </button>
    </div>
  );
}
