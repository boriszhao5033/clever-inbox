import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { ChevronDown, ChevronRight, CircleStop, Maximize2, RefreshCw } from "lucide-react";
import { uiT, type EventChainRecord, type ExtractedItem, type LocaleCode, type ReportTimeScope, type StoredReport, type UiKey } from "../../index";
import { getSavedReportCheckpointTs } from "../services/runtimeSupport";
import { queries, runReportJob, stopActiveJob, store, useJobState } from "../services/runtime";
import { buildIgnoreContext } from "../services/aiPipelineBridge";
import { filterBriefingCandidates } from "../services/ignoreGate";
import { useTokenTelemetry } from "../state/tokenStore";
import { resolveIsDarkTheme, uiActions, useUiState } from "../state/uiStore";
import { useProjectState } from "../state/projectStore";
import { useWorkspaceLiveData } from "../state/workspaceLiveStore";
import { SafeMarkdown } from "./SafeMarkdown";
import { createBriefingTagResolver } from "./briefingTagColorResolver";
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

const COLLAPSED_KEY = "ci.briefing.collapsed";
const FIT_CONTENT_KEY = "ci.briefing.fitContent";
const HEIGHT_KEY = "ci.briefing.height";
const DEFAULT_HEIGHT = 220;
const MIN_HEIGHT = 110;
const MAX_HEIGHT = 720;
const EMPTY_ITEMS: readonly ExtractedItem[] = [];
const EMPTY_CHAINS: readonly EventChainRecord[] = [];

const SCOPE_MODES: readonly { id: BriefingScopeMode; key: UiKey }[] = [
  { id: "since", key: "briefing.scope.since" },
  { id: "today", key: "briefing.scope.today" },
  { id: "7d", key: "briefing.scope.7d" },
  { id: "range", key: "briefing.scope.range" },
  { id: "all", key: "briefing.scope.all" },
];

function clampHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HEIGHT;
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, value));
}

function readCollapsed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function readFitContent(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(FIT_CONTENT_KEY) === "1";
  } catch {
    return false;
  }
}

function readHeight(): number {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_HEIGHT;
    const raw = localStorage.getItem(HEIGHT_KEY);
    if (raw === null) return DEFAULT_HEIGHT;
    return clampHeight(Number(raw));
  } catch {
    return DEFAULT_HEIGHT;
  }
}

function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}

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
  const workspace = useWorkspaceLiveData();
  const liveItems = workspace?.items ?? EMPTY_ITEMS;
  const liveConfig = workspace?.config;
  const liveChains = workspace?.eventChains ?? EMPTY_CHAINS;
  const projects = useProjectState();
  const uiState = useUiState();
  const briefingTagResolver = useMemo(
    () => createBriefingTagResolver({
      rules: liveConfig?.rules ?? [],
      projects,
      items: liveItems ?? [],
      reportItemIds: reports[0]?.itemIds ?? [],
      eventChains: liveChains ?? [],
    }),
    [liveConfig, projects, liveItems, reports, liveChains],
  );
  const isDark = resolveIsDarkTheme(uiState.theme);
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const [fitContent, setFitContent] = useState<boolean>(readFitContent);
  const [height, setHeight] = useState<number>(readHeight);
  const [dragging, setDragging] = useState(false);
  const [scope, setScope] = useState<BriefingScopeValue>(defaultBriefingScopeValue);
  const [pending, setPending] = useState<PendingConfirmation | null>(null);
  const [sinceHint, setSinceHint] = useState(false);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const latest = reports[0];
  const hasTodayReport = latest !== undefined && isSameLocalDay(latest.createdAt, new Date());
  const reportRunning = jobState.running && jobState.jobKind === "report";
  const streamingMarkdown = reportRunning ? (jobState.streamingBriefingMarkdown ?? null) : null;
  const showStreaming = streamingMarkdown !== null && streamingMarkdown.trim().length > 0;

  useEffect(() => {
    writeStorage(COLLAPSED_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    writeStorage(FIT_CONTENT_KEY, fitContent ? "1" : "0");
  }, [fitContent]);

  useEffect(() => {
    writeStorage(HEIGHT_KEY, String(clampHeight(height)));
  }, [height]);

  useEffect(() => {
    function handleMove(event: MouseEvent): void {
      const drag = dragRef.current;
      if (drag === null) return;
      const next = clampHeight(drag.startHeight + (event.clientY - drag.startY));
      setHeight(next);
      setFitContent(false);
      writeStorage(HEIGHT_KEY, String(next));
      writeStorage(FIT_CONTENT_KEY, "0");
    }
    function handleUp(): void {
      if (dragRef.current === null) return;
      dragRef.current = null;
      setDragging(false);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    }
    function handleBlur(): void {
      handleUp();
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    window.addEventListener("blur", handleBlur);
    window.addEventListener("resize", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      window.removeEventListener("blur", handleBlur);
      window.removeEventListener("resize", handleUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, []);

  async function loadStats(value: BriefingScopeValue): Promise<PendingConfirmation> {
    const window = buildBriefingScopeWindow(value, reports, getSavedReportCheckpointTs());
    const [items, emails] = await Promise.all([
      queries.listItems({ timeScope: window.timeScope, filters: { excludeIgnored: false } }),
      queries.listEmails({ timeScope: window.timeScope, filters: { excludeIgnored: false } }),
    ]);
    const ignoreCtx = await buildIgnoreContext(store, { preloadedItems: items });
    const filtered = filterBriefingCandidates(emails, items, ignoreCtx);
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

  function startDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    dragRef.current = { startY: event.clientY, startHeight: height };
    setDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";
  }

  function resetHeight(): void {
    setHeight(DEFAULT_HEIGHT);
    setFitContent(false);
    writeStorage(HEIGHT_KEY, String(DEFAULT_HEIGHT));
    writeStorage(FIT_CONTENT_KEY, "0");
  }

  const disabled = jobState.running || !hasEmails;
  const refreshButton = (
    <button type="button" disabled={disabled} onClick={() => void requestGenerate(scope)} className="ci-btn ci-btn-sm">
      <RefreshCw size={12} />
      {uiT(locale, "briefing.refresh")}
    </button>
  );
  const generateButton = (
    <button type="button" disabled={disabled} onClick={() => void requestGenerate(scope)} className="ci-btn ci-btn-sm">
      <RefreshCw size={12} />
      {uiT(locale, "briefing.generateFirst")}
    </button>
  );
  const stopButton = (
    <button type="button" onClick={() => stopActiveJob()} className="ci-btn ci-btn-danger ci-btn-sm">
      <CircleStop size={12} />
      {uiT(locale, "top.stop")}
    </button>
  );
  const collapseLabel = uiT(locale, collapsed ? "briefing.expand" : "briefing.collapse");
  const collapseButton = (
    <button
      type="button"
      data-testid="briefing-collapse-toggle"
      aria-expanded={!collapsed}
      aria-label={collapseLabel}
      title={collapseLabel}
      onClick={() => setCollapsed((value) => !value)}
      className="ci-btn ci-btn-sm"
    >
      {collapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
      {collapseLabel}
    </button>
  );
  const compactSummary = latest === undefined
    ? uiT(locale, "briefing.collapsedEmpty")
    : uiT(locale, "briefing.collapsedSummary", { count: reports.length, date: formatDate(latest.createdAt, locale) });

  return (
    <section className="ci-card relative overflow-hidden" style={collapsed ? undefined : { borderTopWidth: 2, borderTopColor: "var(--accent-primary)" }} data-collapsed={collapsed ? "true" : "false"}>
      <div className={`flex items-center justify-between gap-2 bg-[var(--ci-bg-header,var(--ci-bg-elevated))] px-2 ${collapsed ? "py-1" : "border-b border-[var(--ci-border-default)] py-1"}`}>
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ci-text-secondary">
          {uiT(locale, "briefing.title")}
          {reportRunning ? (
            <span className="font-normal normal-case ci-text-muted">{uiT(locale, "briefing.generating")}</span>
          ) : (
            <span className="truncate font-normal normal-case ci-text-muted">{compactSummary}</span>
          )}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {reportRunning ? stopButton : latest !== undefined && !collapsed ? refreshButton : null}
          {!collapsed ? (
            <button
              type="button"
              data-testid="briefing-fit-toggle"
              onClick={() => setFitContent((value) => !value)}
              aria-pressed={fitContent}
              className={`ci-btn ci-btn-sm ${fitContent ? "ci-seg-btn-active" : ""}`}
            >
              <Maximize2 size={12} />
              {uiT(locale, "briefing.fitContent")}
            </button>
          ) : null}
          {collapseButton}
        </div>
      </div>
      {collapsed ? null : (
        <>
          <div
            data-testid="briefing-body"
            data-fit-content={fitContent ? "true" : "false"}
            className={`space-y-2 px-2 py-1.5 ${fitContent ? "max-h-none" : ""}`}
            style={fitContent ? { maxHeight: "none" } : { height: `${height}px`, overflowY: "auto" }}
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] ci-text-muted">{uiT(locale, "briefing.scope.label")}</span>
              <div className="ci-seg-group" role="group" aria-label={uiT(locale, "briefing.scope.label")}>
                {SCOPE_MODES.map((entry) => (
                  <button key={entry.id} type="button" onClick={() => chooseScope(entry.id)} className={`ci-seg-btn ${scope.mode === entry.id ? "ci-seg-btn-active" : ""}`}>
                    {uiT(locale, entry.key)}
                  </button>
                ))}
              </div>
              <button type="button" onClick={() => uiActions.setActivePage("data")} className="ci-seg-btn">
                {uiT(locale, "briefing.historyLink")}
              </button>
            </div>
            {scope.mode === "range" ? (
              <div className="flex flex-wrap items-center gap-2 text-[11px] ci-text-secondary">
                <label className="flex items-center gap-1">{uiT(locale, "briefing.scope.from")}<input type="date" value={scope.fromDate} onChange={(event) => setScope((previous) => ({ ...previous, fromDate: event.target.value }))} className="ci-input w-auto px-1 py-0.5 text-[11px]" /></label>
                <label className="flex items-center gap-1">{uiT(locale, "briefing.scope.to")}<input type="date" value={scope.toDate} onChange={(event) => setScope((previous) => ({ ...previous, toDate: event.target.value }))} className="ci-input w-auto px-1 py-0.5 text-[11px]" /></label>
              </div>
            ) : null}
            {sinceHint ? (
              <p className="ci-badge-neutral px-2 py-1 text-[11px]">{uiT(locale, "briefing.noNewItems")}</p>
            ) : null}
            {pending ? (
              <div className="ci-badge-warn px-2 py-1 text-[11px]">
                <p className="font-semibold">{uiT(locale, "briefing.scaleWarningTitle")}</p>
                <p>{uiT(locale, "briefing.scaleWarningBody", { count: pending.stats.matchedCount, span: formatScopeSpan(pending.stats.spanMs, locale) })}</p>
                <div className="mt-1 flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => void execute(pending.window.timeScope)} className="ci-btn ci-btn-sm">{uiT(locale, "briefing.scaleConfirm")}</button>
                  <button type="button" onClick={() => setPending(null)} className="ci-btn ci-btn-sm">{uiT(locale, "briefing.scaleCancel")}</button>
                </div>
              </div>
            ) : null}
            {showStreaming && streamingMarkdown !== null ? (
              <div className="space-y-1.5" data-testid="briefing-streaming-content">
                <SafeMarkdown content={streamingMarkdown} briefingTagResolver={briefingTagResolver} isDark={isDark} />
              </div>
            ) : latest === undefined ? (
              <div className="space-y-1">
                <p className="text-xs font-medium">{uiT(locale, "briefing.emptyTitle")}</p>
                <p className="text-[11px] ci-text-muted">{uiT(locale, "briefing.emptyBody")}</p>
                <div className="flex items-center gap-1">{generateButton}</div>
              </div>
            ) : (
              <div className="space-y-1.5">
                {hasTodayReport ? null : (
                  <p className="ci-badge-neutral px-2 py-1 text-[11px]">
                    {uiT(locale, "briefing.previousBanner", { date: formatDate(latest.createdAt, locale) })}
                  </p>
                )}
                {hasTodayReport ? null : <div className="flex items-center gap-1">{refreshButton}</div>}
                <SafeMarkdown content={latest.markdown} briefingTagResolver={briefingTagResolver} isDark={isDark} />
              </div>
            )}
          </div>
          <div
            data-testid="briefing-resize-handle"
            role="separator"
            aria-orientation="horizontal"
            aria-label={uiT(locale, "briefing.resizeHint")}
            title={uiT(locale, "briefing.resizeHint")}
            onMouseDown={startDrag}
            onDoubleClick={resetHeight}
            className={`group relative flex h-2 w-full cursor-ns-resize items-center justify-center ci-divider-h ${dragging ? "ci-dragging" : ""}`}
          >
            <span className={`h-0.5 w-10 transition-colors group-hover:bg-[var(--accent-primary)] ${dragging ? "bg-[var(--accent-primary)]" : "bg-[var(--ci-border-default)]"}`} />
          </div>
        </>
      )}
    </section>
  );
}
