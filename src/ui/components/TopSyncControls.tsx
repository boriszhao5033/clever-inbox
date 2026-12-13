import { useEffect, useRef, useState } from "react";
import { CircleStop, Loader, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";
import { useDataRepairState } from "../services/dataRepairEngine";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { finalizingStageKey } from "./finalizingStageLabel";

export interface TopSyncControlsProps {
  locale: LocaleCode;
  onOpenScope: () => void;
}

const toolButtonClass = "ci-btn ci-btn-primary ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";
const stopButtonClass = "ci-btn ci-btn-danger ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";
const refreshButtonClass = "ci-btn ci-btn-secondary ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";

function GlobalRefreshButton({ locale }: { locale: LocaleCode }) {
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedDone, setRefreshedDone] = useState(false);
  const resetTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (resetTimer.current !== null) {
      clearTimeout(resetTimer.current);
      resetTimer.current = null;
    }
  }, []);

  function handleClick(): void {
    if (refreshing) return;
    setRefreshedDone(false);
    setRefreshing(true);
    void forceRefreshWorkspace({ broadcast: false, source: "manual" }).finally(() => {
      setRefreshing(false);
      setRefreshedDone(true);
      if (resetTimer.current !== null) clearTimeout(resetTimer.current);
      resetTimer.current = setTimeout(() => {
        resetTimer.current = null;
        setRefreshedDone(false);
      }, 1200);
    });
  }

  const hint = uiT(locale, "top.refreshViewHint");
  const label = refreshedDone ? uiT(locale, "top.refreshViewDone") : uiT(locale, "top.refreshView");

  return (
    <button
      type="button"
      data-testid="global-refresh-view-btn"
      title={hint}
      aria-label={hint}
      onClick={handleClick}
      className={refreshButtonClass}
    >
      <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />
      <span>{label}</span>
    </button>
  );
}

export function TopSyncControls({ locale, onOpenScope }: TopSyncControlsProps) {
  const jobState = useJobState();
  const repair = useDataRepairState();
  const activeFinalizingStage = jobState.running ? (repair.finalizingStage ?? jobState.finalizingStage ?? null) : null;
  const isFinalizing = activeFinalizingStage !== null;
  const finalizingLabelKey = finalizingStageKey(activeFinalizingStage);

  if (jobState.running && jobState.jobKind === "sync") {
    return (
      <>
        <GlobalRefreshButton locale={locale} />
        <span className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
          <Loader size={12} className="animate-spin" />
          <span className="hidden sm:inline">{isFinalizing && finalizingLabelKey !== null ? uiT(locale, finalizingLabelKey) : uiT(locale, jobState.phaseKey)}</span>
          <span className="tabular-nums text-[var(--ci-text-muted)]">{uiT(locale, "status.progress", { completed: jobState.completed, total: jobState.total })}</span>
        </span>
        <button type="button" disabled={isFinalizing} onClick={() => stopActiveJob()} className={stopButtonClass}>
          <CircleStop size={12} />
          {uiT(locale, isFinalizing ? "status.finalizingButton" : "sync.stop")}
        </button>
      </>
    );
  }

  if (jobState.running) {
    return (
      <>
        <GlobalRefreshButton locale={locale} />
        <button type="button" disabled className={toolButtonClass}>
          <RefreshCw size={12} />
          {uiT(locale, "top.syncNow")}
        </button>
        <button type="button" disabled={isFinalizing} onClick={() => stopActiveJob()} className={stopButtonClass}>
          <CircleStop size={12} />
          {uiT(locale, isFinalizing ? "status.finalizingButton" : "top.stop")}
        </button>
      </>
    );
  }

  return (
    <>
      <GlobalRefreshButton locale={locale} />
      <button type="button" onClick={onOpenScope} className={toolButtonClass}>
        <RefreshCw size={12} />
        {uiT(locale, "top.syncNow")}
      </button>
    </>
  );
}