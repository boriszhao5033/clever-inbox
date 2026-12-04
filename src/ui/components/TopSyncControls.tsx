import { CircleStop, Loader, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";

export interface TopSyncControlsProps {
  locale: LocaleCode;
  onOpenScope: () => void;
}

const toolButtonClass =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const stopButtonClass =
  "flex items-center gap-1 rounded-sm border border-red-500 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 text-[var(--ci-danger-text)] dark:hover:bg-red-950";

export function TopSyncControls({ locale, onOpenScope }: TopSyncControlsProps) {
  const jobState = useJobState();

  if (jobState.running && jobState.jobKind === "sync") {
    return (
      <>
        <span className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
          <Loader size={12} className="animate-spin" />
          <span className="hidden sm:inline">{uiT(locale, jobState.phaseKey)}</span>
          <span className="tabular-nums text-[var(--ci-text-muted)]">{uiT(locale, "status.progress", { completed: jobState.completed, total: jobState.total })}</span>
        </span>
        <button type="button" onClick={stopActiveJob} className={stopButtonClass}>
          <CircleStop size={12} />
          {uiT(locale, "sync.stop")}
        </button>
      </>
    );
  }

  if (jobState.running) {
    return (
      <>
        <button type="button" disabled className={toolButtonClass}>
          <RefreshCw size={12} />
          {uiT(locale, "top.syncNow")}
        </button>
        <button type="button" onClick={stopActiveJob} className={stopButtonClass}>
          <CircleStop size={12} />
          {uiT(locale, "top.stop")}
        </button>
      </>
    );
  }

  return (
    <button type="button" onClick={onOpenScope} className={toolButtonClass}>
      <RefreshCw size={12} />
      {uiT(locale, "top.syncNow")}
    </button>
  );
}