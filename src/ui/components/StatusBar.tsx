import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CircleStop, Loader, RotateCcw, TriangleExclamationPoint, X } from "lucide-react";
import { uiT, type LocaleCode, type StoredEmail } from "../../index";
import {
  forceReprocessEmail, forceReprocessEmails, isMailClientEnv, queries, stopActiveJob, useJobState,
} from "../services/runtime";
import { useTokenTelemetry } from "../state/tokenStore";
import { uiActions, useUiState } from "../state/uiStore";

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

const stopClass = "flex shrink-0 items-center gap-1 rounded-sm border border-red-500/70 px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50 text-[var(--ci-danger-text)] dark:hover:bg-red-950";
const retryClass = "flex shrink-0 items-center gap-1 rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const iconClass = "rounded-sm border border-neutral-200 p-1 text-neutral-600 hover:bg-[var(--ci-bg-hover)] dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";

export function StatusBar({ locale }: StatusBarProps) {
  const jobState = useJobState();
  const telemetry = useTokenTelemetry();
  const uiState = useUiState();
  const [retryingId, setRetryingId] = useState<string | null>(null);
  const [retryingAll, setRetryingAll] = useState(false);
  const drawerOpen = uiState.failedDrawerOpen;
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const running = jobState.running;
  const failed = (emails ?? []).filter((email) =>
    email.errorCode !== undefined ||
    email.status === "failed" ||
    (!running && !email.isIgnored && (email.status === "fetched" || email.status === "tier1_done")),
  );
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
    <footer className="relative flex h-8 shrink-0 items-center justify-between gap-3 border-t border-neutral-200 bg-white px-2 text-[11px] text-neutral-700 dark:border-neutral-800 dark:bg-[var(--ci-bg-canvas)] dark:text-neutral-300">
      {drawerOpen ? (
        <div className="absolute bottom-full left-0 right-0 border border-b-0 border-neutral-200 bg-white dark:border-neutral-800 dark:bg-[var(--ci-bg-canvas)]">
          <div className="flex items-center justify-between border-b border-neutral-200 px-3 py-1.5 dark:border-neutral-800">
            <span className="text-xs font-semibold text-[var(--ci-text-primary)]">{uiT(locale, "status.failedTitle")}</span>
            <div className="flex items-center gap-1">
              {running ? (
                <button type="button" onClick={stopActiveJob} className={stopClass}>
                  <CircleStop size={12} />
                  {uiT(locale, jobState.jobKind === "sync" ? "sync.stop" : "top.stop")}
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
            <ul className="max-h-64 divide-y divide-neutral-200 overflow-y-auto dark:divide-neutral-800">
              {failed.map((email) => (
                <li key={email.id} className="flex items-start justify-between gap-3 px-3 py-2">
                  <div className="min-w-0">
                    <button type="button" onClick={() => selectFailed(email)} className="block w-full truncate text-left text-xs font-medium text-neutral-900 hover:underline dark:text-neutral-100">
                      {email.subject}
                    </button>
                    <p className="truncate text-[11px] text-[var(--ci-text-muted)]">{email.sender}</p>
                    <p className="mt-0.5 text-[11px] text-red-600 text-[var(--ci-danger-text)]">{errorReason(locale, email)}</p>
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
            <span className="flex min-w-0 items-center gap-1 truncate">
              <Loader size={12} className="shrink-0 animate-spin" />
              {uiT(locale, jobState.phaseKey)}
            </span>
            <span className="shrink-0 tabular-nums text-[var(--ci-text-muted)]">
              {uiT(locale, "status.progress", { completed: jobState.completed, total: jobState.total })}
            </span>
            <button type="button" onClick={stopActiveJob} className={stopClass}>
              <CircleStop size={12} />
              {uiT(locale, jobState.jobKind === "sync" ? "sync.stop" : "top.stop")}
            </button>
          </>
        ) : (
          <span className="truncate">{idleText}</span>
        )}
        <span className="shrink-0 border border-neutral-200 px-1.5 py-0.5 text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
          {environment}
        </span>
      </div>
      <div className="flex shrink-0 items-center gap-2">
        {failed.length > 0 ? (
          <button
            type="button"
            onClick={() => uiActions.setFailedDrawerOpen(!drawerOpen)}
            className="flex items-center gap-1 rounded-sm border border-amber-500 px-1.5 py-0.5 text-amber-700 hover:bg-amber-50 dark:text-amber-400 dark:hover:bg-amber-950"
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