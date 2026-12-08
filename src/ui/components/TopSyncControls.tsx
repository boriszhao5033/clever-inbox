import { CircleStop, Loader, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";

export interface TopSyncControlsProps {
  locale: LocaleCode;
  onOpenScope: () => void;
}

const toolButtonClass = "ci-btn ci-btn-primary ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";
const stopButtonClass = "ci-btn ci-btn-danger ci-btn-sm";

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