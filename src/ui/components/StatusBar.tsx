import { useMemo, useState } from "react";
import { CircleStop, Loader, RotateCcw, TriangleExclamationPoint, X } from "lucide-react";
import { uiT, type LocaleCode, type StoredEmail } from "../../index";
import {
  forceReprocessEmail, forceReprocessEmails, isMailClientEnv, stopActiveJob, useJobState,
} from "../services/runtime";
import { useTokenTelemetry } from "../state/tokenStore";
import { useRateGovernorState } from "../services/llmRateGovernor";
import { useDataRepairState } from "../services/dataRepairEngine";
import { uiActions, useUiState } from "../state/uiStore";
import { useWorkspaceLiveData } from "../state/workspaceLiveStore";
import { finalizingStageKey } from "./finalizingStageLabel";

export interface StatusBarProps {
  locale: LocaleCode;
}

function errorReason(locale: LocaleCode, email: StoredEmail): string {
  switch (email.errorCode) {
    case "LLMTimeoutError":
      return uiT(locale, "status.reasonTimeout");
    case "LLMHttpError":
      return uiT(locale, "status.reasonConnection");
    case "StructuredParseError":
      return uiT(locale, "status.reasonResponse");
    case "SenderBlockedError":
      return uiT(locale, "detail.reprocessBlocked");
    case "LLMNotInvokedError":
      return uiT(locale, "detail.reprocessNoModel");
    case "CoreEngineError":
      return email.errorMsg?.toLowerCase().includes("key") === true
        ? uiT(locale, "status.reasonMissingKey")
        : uiT(locale, "status.reasonIncomplete");
    default:
      return uiT(locale, email.errorCode === undefined ? "status.reasonIncomplete" : "status.error");
  }
}

const stopClass = "ci-btn ci-btn-danger ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50";
const retryClass = "ci-btn ci-btn-xs shrink-0 disabled:cursor-not-allowed disabled:opacity-50";
const iconClass = "ci-btn ci-btn-icon-xs";
const EMPTY_EMAILS: readonly StoredEmail[] = [];

export function StatusBar({ locale }: StatusBarProps) {
  const jobState = useJobState();
  const telemetry = useTokenTelemetry();
  const governor = useRateGovernorState();
  const repair = useDataRepairState();
  const uiState = useUiState();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const drawerOpen = uiState.failedDrawerOpen;
  const data = useWorkspaceLiveData();
  const running = jobState.running;
  const activeFinalizingStage = running ? (repair.finalizingStage ?? jobState.finalizingStage ?? null) : null;
  const isFinalizing = activeFinalizingStage !== null;
  const finalizingLabelKey = finalizingStageKey(activeFinalizingStage);
  const emails = data?.emails ?? EMPTY_EMAILS;
  const failed = useMemo(() => emails.filter((email) =>
    email.errorCode !== undefined ||
    email.status === "failed" ||
    (!running && !email.isIgnored && (email.status === "fetched" || email.status === "tier1_done")),
  ), [emails, running]);
  const idleText = jobState.cancelled ? uiT(locale, "sync.stoppedKept") : jobState.errorMessage ?? uiT(locale, jobState.phaseKey);
  const environment = isMailClientEnv ? uiT(locale, "env.mailClient") : uiT(locale, "env.localDemo");
  const usage = uiT(locale, "status.usage", {
    used: telemetry.todayUsed.toLocaleString(),
    limit: telemetry.dailySoftCap.toLocaleString(),
  });

  function selectFailed(email: StoredEmail): void {
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: email.id });
    uiActions.setFailedDrawerOpen(false);
  }

  async function retryOne(email: StoredEmail): Promise<void> {
    if (retryingId !== null || retryingAll) return;
    setRetryingId(email.id);
    try {
      await forceReprocessEmail(email.id, locale);
    } finally {
      setRetryingId(null);
    }
  }

  async function retryAll(): Promise<void> {
    if (retryingAll || retryingId !== null) return;
    setRetryingAll(true);
    try {
      await forceReprocessEmails(failed.map((email) => email.id), locale);
    } finally {
      setRetryingAll(false);
    }
  }

  return (
    <footer className="relative flex h-8 shrink-0 items-center justify-between gap-3 border-t border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-2 text-[11px] text-[var(--ci-text-secondary)]">
      {drawerOpen ? (
        <div className="absolute bottom-full left-0 right-0 border border-b-0 border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)]">
          <div className="flex items-center justify-between border-b border-[var(--ci-border-default)] px-3 py-1.5 dark:border-[var(--ci-border-default)]">
            <span className="text-xs font-semibold text-[var(--ci-text-primary)]">{uiT(locale, "status.failedTitle")}</span>
            <div className="flex items-center gap-1">
              {running ? (
                <button type="button" disabled={isFinalizing} onClick={() => stopActiveJob()} className={stopClass}>
                  <CircleStop size={12} />
                  {uiT(locale, isFinalizing ? "status.finalizingButton" : jobState.jobKind === "sync" ? "sync.stop" : "top.stop")}
                </button>
              ) : (
                <button
                  type="button"
                  disabled={failed.length === 0 || retryingAll || retryingId !== null}
                  onClick={() => void retryAll()}
                  className={retryClass}
                >
                  {retryingAll ? <Loader size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                  {uiT(locale, "status.retryAll")}
                </button>
              )}
              <button type="button" onClick={() => uiActions.setFailedDrawerOpen(false)} aria-label={uiT(locale, "common.close")} title={uiT(locale, "common.close")} className={iconClass}>
                <X size={12} />
              </button>
            </div>
          </div>
          {failed.length === 0 ? (
            <p className="px-3 py-4 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "status.failedEmpty")}</p>
          ) : (
            <ul className="max-h-64 divide-y divide-[var(--ci-border-subtle)] overflow-y-auto ">
              {failed.map((email) => (
                <li key={email.id} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <button type="button" onClick={() => selectFailed(email)} className="block w-full truncate text-left text-xs font-medium text-[var(--ci-text-primary)] hover:underline dark:text-[var(--ci-text-primary)]">
                      {email.subject}
                    </button>
                    <p className="truncate text-[11px] text-[var(--ci-text-muted)]">{email.sender}</p>
                    <p className="mt-0.5 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{errorReason(locale, email)}</p>
                  </div>
                  <button
                    type="button"
                    disabled={running || retryingId !== null || retryingAll}
                    onClick={() => void retryOne(email)}
                    className={retryClass}
                  >
                    {retryingId === email.id ? <Loader size={12} className="animate-spin" /> : <RotateCcw size={12} />}
                    {uiT(locale, "status.retryOne")}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : null}
      <div className="flex min-w-0 items-center gap-2">
        {running ? (
          <>
            {isFinalizing && finalizingLabelKey !== null ? (
              <span className="flex min-w-0 items-center gap-1 truncate font-medium" data-testid="status-finalizing-stage">
                <Loader size={12} className="shrink-0 animate-spin" />
                {uiT(locale, finalizingLabelKey)}
              </span>
            ) : (
              <span className="flex min-w-0 items-center gap-1 truncate">
                <Loader size={12} className="shrink-0 animate-spin" />
                {uiT(locale, jobState.phaseKey)}
              </span>
            )}
            <span className="shrink-0 tabular-nums text-[var(--ci-text-muted)]">
              {uiT(locale, "status.progress", { completed: jobState.completed, total: jobState.total })}
            </span>
            {repair.running ? (
              <span className="shrink-0 truncate tabular-nums text-[var(--ci-text-muted)]" data-testid="status-data-repair-inflight-heartbeat">
                {uiT(locale, "data.repairInflightHeartbeat", {
                  processed: Math.min(repair.totalCandidates, repair.auditedCount + repair.failedCount),
                  total: repair.totalCandidates,
                  auditing: repair.inFlightAuditCount,
                  recleaning: repair.inFlightRecleanCount,
                })}
              </span>
            ) : null}
            {governor.coolingDown && governor.remainingSeconds > 0 ? (
              <span className="truncate text-[var(--ci-warn-text)]" data-testid="status-rate-cooldown">
                {uiT(locale, "status.rateLimitCooldown", { seconds: governor.remainingSeconds })}
              </span>
            ) : null}
            <button type="button" disabled={isFinalizing} onClick={() => stopActiveJob()} className={stopClass}>
              <CircleStop size={12} />
              {uiT(locale, isFinalizing ? "status.finalizingButton" : jobState.jobKind === "sync" ? "sync.stop" : "top.stop")}
            </button>
          </>
        ) : (
          <span className="truncate">{idleText}</span>
        )}
        {!running && (governor.circuitBroken || repair.pauseReason === "rate_limit_circuit") ? (
          <span className="truncate text-[var(--ci-warn-text)]" data-testid="status-rate-circuit-paused">
            {uiT(locale, "status.rateCircuitPaused")}
          </span>
        ) : null}
        <span className="shrink-0 border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">
          {environment}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {failed.length > 0 ? (
          <button
            type="button"
            onClick={() => uiActions.setFailedDrawerOpen(!drawerOpen)}
            className="ci-btn ci-btn-xs ci-badge-warn"
          >
            <TriangleExclamationPoint size={12} />
            {uiT(locale, "status.failed", { count: failed.length })}
          </button>
        ) : null}
        <span className="tabular-nums text-[var(--ci-text-muted)]">{usage}</span>
      </div>
    </footer>
  );
}