import { useEffect, useRef, useState } from "react";
import { ChevronDown, ChevronRight, CircleStop, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode, type StoredReport } from "../../index";
import { runReportJob, stopActiveJob, useJobState } from "../services/runtime";
import { useTokenTelemetry } from "../state/tokenStore";
import { SafeMarkdown } from "./SafeMarkdown";

export interface TodayBriefingPanelProps {
  reports: readonly StoredReport[];
  hasEmails: boolean;
  locale: LocaleCode;
  autoReportOnStartup: boolean;
}

let startupReportTriggered = false;

const BUTTON_CLASS =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const STOP_CLASS =
  "flex items-center gap-1 rounded-sm border border-red-500/70 px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";

function isSameLocalDay(timestamp: number, now: Date): boolean {
  const date = new Date(timestamp);
  return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
}

function formatDate(timestamp: number, locale: LocaleCode): string {
  return new Date(timestamp).toLocaleDateString(locale);
}

export function TodayBriefingPanel({ reports, hasEmails, locale, autoReportOnStartup }: TodayBriefingPanelProps) {
  const jobState = useJobState();
  const telemetry = useTokenTelemetry();
  const [collapsed, setCollapsed] = useState(false);
  const stoppedRef = useRef(false);
  const latest = reports[0];
  const hasTodayReport = latest !== undefined && isSameLocalDay(latest.createdAt, new Date());

  async function refresh(): Promise<void> {
    stoppedRef.current = false;
    const primary = await runReportJob({ timeScope: { mode: "since_last_report" } });
    if (primary !== null && primary.markdown.trim().length > 0) return;
    if (stoppedRef.current) return;
    await runReportJob({ timeScope: { mode: "date_range", fromTs: 0, toTs: Date.now() } });
  }

  function stop(): void {
    stoppedRef.current = true;
    stopActiveJob();
  }

  useEffect(() => {
    if (!autoReportOnStartup || !hasEmails || hasTodayReport || telemetry.isSoftCapReached) return;
    if (startupReportTriggered) return;
    startupReportTriggered = true;
    void refresh();
  }, [autoReportOnStartup, hasEmails, hasTodayReport, telemetry.isSoftCapReached]);

  const refreshButton = (
    <button type="button" disabled={jobState.running} onClick={() => void refresh()} className={BUTTON_CLASS}>
      <RefreshCw size={11} />
      {uiT(locale, "briefing.refresh")}
    </button>
  );
  const generateButton = (
    <button type="button" disabled={jobState.running || !hasEmails} onClick={() => void refresh()} className={BUTTON_CLASS}>
      <RefreshCw size={11} />
      {uiT(locale, "briefing.generateFirst")}
    </button>
  );
  const stopButton = (
    <button type="button" onClick={stop} className={STOP_CLASS}>
      <CircleStop size={11} />
      {uiT(locale, "top.stop")}
    </button>
  );

  return (
    <section className="border border-neutral-200 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-2 py-1 dark:border-neutral-800">
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300">
          {uiT(locale, "briefing.title")}
          {jobState.running ? <span className="font-normal normal-case text-neutral-500 dark:text-neutral-400">{uiT(locale, "briefing.generating")}</span> : null}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {jobState.running ? stopButton : latest !== undefined ? refreshButton : null}
          <button
            type="button"
            onClick={() => setCollapsed((value) => !value)}
            className="flex items-center gap-0.5 rounded-sm border border-neutral-200 px-1.5 py-0.5 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900"
          >
            {collapsed ? <ChevronRight size={11} /> : <ChevronDown size={11} />}
            {uiT(locale, collapsed ? "briefing.expand" : "briefing.collapse")}
          </button>
        </div>
      </div>
      {collapsed ? null : (
        <div className="px-2 py-1.5">
          {latest === undefined ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">{uiT(locale, "briefing.emptyTitle")}</p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "briefing.emptyBody")}</p>
              <div className="flex items-center gap-1">
                {generateButton}
                {jobState.running ? stopButton : null}
              </div>
            </div>
          ) : (
            <div className="space-y-1.5">
              {hasTodayReport ? null : (
                <p className="border border-neutral-200 px-2 py-1 text-[11px] text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
                  {uiT(locale, "briefing.previousBanner", { date: formatDate(latest.createdAt, locale) })}
                </p>
              )}
              {hasTodayReport ? null : <div className="flex items-center gap-1">{refreshButton}</div>}
              <SafeMarkdown content={latest.markdown} />
            </div>
          )}
        </div>
      )}
    </section>
  );
}
