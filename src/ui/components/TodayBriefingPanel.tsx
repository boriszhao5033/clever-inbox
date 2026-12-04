import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, CircleStop, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode, type ReportTimeScope, type StoredReport, type UiKey } from "../../index";
import { getSavedReportCheckpointTs } from "../services/briefingCheckpoint";
import { queries, runReportJob, stopActiveJob, store, useJobState } from "../services/runtime";
import { buildIgnoreContext } from "../services/aiPipelineBridge";
import { filterBriefingCandidates } from "../services/ignoreGate";
import { useTokenTelemetry } from "../state/tokenStore";
import { uiActions } from "../state/uiStore";
import { SafeMarkdown } from "./SafeMarkdown";
import {
  buildBriefingScopeWindow,
  computeBriefingStats,
  defaultBriefingScopeValue,
  formatScopeSpan,
  needsScaleConfirm,
  type BriefingScopeMode,
  type BriefingScopeStats,
  type BriefingScopeValue,
  type BriefingScopeWindow,
} from "./briefingScopeHelpers";

export interface TodayBriefingPanelProps {
  reports: readonly StoredReport[];
  hasEmails: boolean;
  locale: LocaleCode;
  autoReportOnStartup: boolean;
}

interface PendingConfirmation {
  stats: BriefingScopeStats;
  window: BriefingScopeWindow;
}

let startupReportTriggered = false;

const BUTTON_CLASS =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const STOP_CLASS =
  "flex items-center gap-1 rounded-sm border border-red-500/70 px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";
const CHIP_BASE = "rounded-sm border px-1.5 py-0.5 text-[11px]";
const CHIP_ACTIVE = "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const CHIP_IDLE = "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
const INPUT_CLASS = "rounded-sm border border-neutral-200 bg-white px-1 py-0.5 text-[11px] text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100";

const SCOPE_MODES: readonly { id: BriefingScopeMode; key: UiKey }[] = [
  { id: "since", key: "briefing.scope.since" },
  { id: "today", key: "briefing.scope.today" },
  { id: "7d", key: "briefing.scope.7d" },
  { id: "range", key: "briefing.scope.range" },
  { id: "all", key: "briefing.scope.all" },
];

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
  const [scope, setScope] = useState<BriefingScopeValue>(defaultBriefingScopeValue);
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const [sinceHint, setSinceHint] = useState(false);
  const latest = reports[0];
  const hasTodayReport = latest !== undefined && isSameLocalDay(latest.createdAt, new Date());
  const reportRunning = jobState.running && jobState.jobKind === "report";

  async function loadStats(value: BriefingScopeValue): Promise<PendingConfirmation> {
    const [items, emails] = await Promise.all([
      queries.listItems({ filters: { excludeIgnored: false } }),
      queries.listEmails({ filters: { excludeIgnored: false } }),
    ]);
    const ignoreCtx = await buildIgnoreContext(store);
    const filtered = filterBriefingCandidates(emails, items, ignoreCtx);
    const window = buildBriefingScopeWindow(value, reports, getSavedReportCheckpointTs());
    return { stats: computeBriefingStats(filtered.allowedItems, filtered.allowedEmails, window), window };
  }

  async function execute(timeScope: ReportTimeScope): Promise<void> {
    setPending(null);
    setSinceHint(false);
    await runReportJob({ timeScope });
  }

  async function requestGenerate(value: BriefingScopeValue): Promise<void> {
    const { stats, window } = await loadStats(value);
    if (value.mode === "since" && stats.matchedCount === 0) {
      setPending(null);
      setSinceHint(true);
      return;
    }
    setSinceHint(false);
    if (needsScaleConfirm(stats)) {
      setPending({ stats, window });
      return;
    }
    await execute(window.timeScope);
  }

  useEffect(() => {
    if (!autoReportOnStartup || !hasEmails || hasTodayReport || telemetry.isSoftCapReached) return;
    if (startupReportTriggered) return;
    startupReportTriggered = true;
    void (async () => {
      const { stats } = await loadStats(defaultBriefingScopeValue());
      if (stats.matchedCount === 0) return;
      await execute({ mode: "since_last_report" });
    })();
  }, [autoReportOnStartup, hasEmails, hasTodayReport, telemetry.isSoftCapReached, reports]);

  function chooseScope(mode: BriefingScopeMode): void {
    setScope((previous) => ({ ...previous, mode }));
    setSinceHint(false);
    setPending(null);
  }

  const disabled = jobState.running || !hasEmails;
  const refreshButton = (
    <button type="button" disabled={disabled} onClick={() => void requestGenerate(scope)} className={BUTTON_CLASS}>
      <RefreshCw size={11} />
      {uiT(locale, "briefing.refresh")}
    </button>
  );
  const generateButton = (
    <button type="button" disabled={disabled} onClick={() => void requestGenerate(scope)} className={BUTTON_CLASS}>
      <RefreshCw size={11} />
      {uiT(locale, "briefing.generateFirst")}
    </button>
  );
  const stopButton = (
    <button type="button" onClick={stopActiveJob} className={STOP_CLASS}>
      <CircleStop size={11} />
      {uiT(locale, "top.stop")}
    </button>
  );

  return (
    <section className="border border-neutral-200 dark:border-neutral-800">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-2 py-1 dark:border-neutral-800">
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300">
          {uiT(locale, "briefing.title")}
          {reportRunning ? <span className="font-normal normal-case text-neutral-500 dark:text-neutral-400">{uiT(locale, "briefing.generating")}</span> : null}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {reportRunning ? stopButton : latest !== undefined ? refreshButton : null}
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
        <div className="space-y-2 px-2 py-1.5">
          <div className="flex flex-wrap items-center gap-1">
            <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "briefing.scope.label")}</span>
            {SCOPE_MODES.map((entry) => (
              <button key={entry.id} type="button" onClick={() => chooseScope(entry.id)} className={`${CHIP_BASE} ${scope.mode === entry.id ? CHIP_ACTIVE : CHIP_IDLE}`}>
                {uiT(locale, entry.key)}
              </button>
            ))}
            <button type="button" onClick={() => uiActions.setActivePage("data")} className={CHIP_BASE + " " + CHIP_IDLE}>
              {uiT(locale, "briefing.historyLink")}
            </button>
          </div>
          {scope.mode === "range" ? (
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-neutral-600 dark:text-neutral-300">
              <label className="flex items-center gap-1">{uiT(locale, "briefing.scope.from")}<input type="date" value={scope.fromDate} onChange={(event) => setScope((previous) => ({ ...previous, fromDate: event.target.value }))} className={INPUT_CLASS} /></label>
              <label className="flex items-center gap-1">{uiT(locale, "briefing.scope.to")}<input type="date" value={scope.toDate} onChange={(event) => setScope((previous) => ({ ...previous, toDate: event.target.value }))} className={INPUT_CLASS} /></label>
            </div>
          ) : null}
          {sinceHint ? (
            <p className="border border-neutral-200 px-2 py-1 text-[11px] text-neutral-600 dark:border-neutral-800 dark:text-neutral-300">{uiT(locale, "briefing.noNewItems")}</p>
          ) : null}
          {pending ? (
            <div className="border border-amber-500 bg-amber-50 px-2 py-1 text-[11px] text-amber-800 dark:bg-amber-950 dark:text-amber-200">
              <p className="font-semibold">{uiT(locale, "briefing.scaleWarningTitle")}</p>
              <p>{uiT(locale, "briefing.scaleWarningBody", { count: pending.stats.matchedCount, span: formatScopeSpan(pending.stats.spanMs, locale) })}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => void execute(pending.window.timeScope)} className={BUTTON_CLASS}>{uiT(locale, "briefing.scaleConfirm")}</button>
                <button type="button" onClick={() => setPending(null)} className={BUTTON_CLASS}>{uiT(locale, "briefing.scaleCancel")}</button>
              </div>
            </div>
          ) : null}
          {latest === undefined ? (
            <div className="space-y-1">
              <p className="text-xs font-medium text-neutral-900 dark:text-neutral-100">{uiT(locale, "briefing.emptyTitle")}</p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "briefing.emptyBody")}</p>
              <div className="flex items-center gap-1">{generateButton}</div>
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