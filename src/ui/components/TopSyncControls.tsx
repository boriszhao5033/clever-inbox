import { CircleStop, Loader, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";

export interface TopSyncControlsProps {
  locale: LocaleCode;
  onOpenScope: () => void;
}

const toolButtonClass =
  "flex items-center gap-1 rounded-sm border border-[var(--ci-border-default)] px-2 py-1 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const stopButtonClass =
  "flex items-center gap-1 rounded-sm border border-[var(--ci-danger-border)] px-2 py-1 text-[11px] text-[var(--ci-danger-text)] hover:bg-[var(--ci-danger-bg)] text-[var(--ci-danger-text)] ";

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