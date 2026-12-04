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
    <div role="status" className="fixed bottom-10 right-2 z-50 flex max-w-sm items-center gap-2 border border-neutral-300 bg-white px-2 py-1.5 text-[11px] text-neutral-800 shadow-sm dark:border-neutral-700 dark:bg-[var(--ci-bg-canvas)] dark:text-neutral-200">
      <span className="min-w-0 flex-1 truncate">{uiT(locale, "memory.toastSaved", { title: toast.title })}</span>
      <button type="button" onClick={memoryActions.undoToast} className="shrink-0 rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] hover:bg-[var(--ci-bg-hover)] dark:border-neutral-700 dark:hover:bg-neutral-900">
        {uiT(locale, "memory.toastUndo")}
      </button>
      <button type="button" onClick={memoryActions.dismissToast} aria-label={uiT(locale, "common.close")} title={uiT(locale, "common.close")} className="shrink-0 rounded-sm px-1 text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100">
        ×
      </button>
    </div>
  );
}
