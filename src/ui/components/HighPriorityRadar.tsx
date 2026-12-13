import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Check, Copy } from "lucide-react";
import { uiT, type EventChainRecord, type EventNodeRecord, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import {
  acknowledgeRadarEntries,
  clearCurrentlyDisplayedRadarIds,
  flushRadarPersistence,
  HOME_RADAR_DEFAULT_CAPACITY,
  setCurrentlyDisplayedRadarIds,
  setRadarAcknowledgedInPlace,
  useDismissedRadarIds,
} from "../state/radarStore";
import { isStale6mRadarEntry, selectActiveRadarCards, type RadarResolvedEntry } from "../services/radarSelector";
import { ActionUndoToast } from "./ActionFeedbackOverlay";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";

export { clearDismissedRadarItems } from "../state/radarStore";
export { isExpiredOtpRadarItem, isResolvedByEventChain } from "../services/radarSelector";

export interface HighPriorityRadarProps {
  emails: readonly StoredEmail[];
  effectiveItems: readonly ExtractedItem[];
  rules: readonly Rule[];
  locale: LocaleCode;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
  nowMs?: number;
  eventChains?: readonly EventChainRecord[];
  eventNodes?: readonly EventNodeRecord[];
}

const BUTTON_CLASS = "ci-btn ci-btn-xs";
const COLLAPSED_KEY = "ci.radar.collapsed";
const HEIGHT_KEY = "ci.radar.height";
const DEFAULT_HEIGHT = 148;
const MIN_HEIGHT = 76;
const MAX_HEIGHT = 760;

export const CARD_ROW_HEIGHT = 96;
export const ROW_GAP = 8;
export const PANEL_VERTICAL_PADDING = 12;

export function resolveRadarColumns(width: number): number {
  if (!Number.isFinite(width) || width < 600) return 1;
  if (width < 960) return 2;
  if (width < 1400) return 3;
  return 4;
}

export function computeRadarVisibleRows(panelInnerHeight: number): number {
  const safe = Number.isFinite(panelInnerHeight) ? panelInnerHeight : 0;
  return Math.max(2, Math.floor((safe + ROW_GAP) / (CARD_ROW_HEIGHT + ROW_GAP)));
}

function fallbackContainerWidth(): number {
  if (typeof window !== "undefined" && window.innerWidth > 0) return window.innerWidth;
  return 1024;
}

function readCollapsed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(COLLAPSED_KEY) === "1";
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

function clampHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HEIGHT;
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, value));
}

interface RadarCardProps extends RadarResolvedEntry {
  locale: LocaleCode;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
  onDismiss: (entry: RadarResolvedEntry) => void;
}

function RadarCard({ item, email, otp, code, due, locale, onSelectEmail, onOpenClient, onDismiss }: RadarCardProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  async function copy(): Promise<void> {
    const payload = code.length > 0 ? code : (item.title + "\n" + item.summary).trim();
    try {
      if (typeof navigator === "undefined" || navigator.clipboard === undefined) return;
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1200);
    } catch {
      return;
    }
  }
  const badge = otp ? uiT(locale, "radar.otpBadge") : uiT(locale, "radar.urgentBadge");
  return (
    <li data-testid={"radar-card-" + item.id} className="ci-card flex flex-col gap-1 px-2 py-1.5">
      <div className="flex items-center justify-between gap-1">
        <span className="ci-badge-neutral px-1 py-0.5 text-[10px] uppercase tracking-wide">{badge}</span>
        <div className="flex items-center gap-1">
          {due.length > 0 ? (
            <span className="border border-[var(--ci-warn-border)] px-1 py-0.5 text-[10px] text-[var(--ci-warn-text)] ">{uiT(locale, "radar.due", { date: due })}</span>
          ) : null}
          <button
            type="button"
            data-testid={"radar-dismiss-btn-" + item.id}
            onClick={() => onDismiss({ itemId: item.id, emailId: email.id, item, email, title: item.title || email.subject, sender: email.sender, deadline: due, priority: item.importanceScore, otp, code, due, dismissed: false })}
            className={BUTTON_CLASS}
          >
            {uiT(locale, "radar.acknowledge")}
          </button>
        </div>
      </div>
      <button type="button" onClick={() => onSelectEmail(email.id)} className="truncate text-left text-xs font-medium text-[var(--ci-text-primary)] hover:underline dark:text-[var(--ci-text-primary)]">
        {item.title || email.subject}
      </button>
      <div className="flex flex-wrap items-center gap-1">
        {code.length > 0 ? (
          <button type="button" onClick={() => void copy()} className={BUTTON_CLASS + " font-mono"}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {code}
          </button>
        ) : (
          <button type="button" onClick={() => void copy()} className={BUTTON_CLASS}>
            {copied ? <Check size={12} /> : <Copy size={12} />}
            {copied ? uiT(locale, "radar.copied") : uiT(locale, "radar.copy")}
          </button>
        )}
        <button type="button" onClick={() => onOpenClient(email)} className={BUTTON_CLASS}>
          {uiT(locale, "inbox.openInClient")}
        </button>
        {code.length > 0 && copied ? <span className="text-[10px] text-[var(--ci-text-muted)]">{uiT(locale, "radar.copied")}</span> : null}
      </div>
    </li>
  );
}

export function HighPriorityRadar({
  emails,
  effectiveItems,
  rules,
  locale,
  onSelectEmail,
  onOpenClient,
  nowMs,
  eventChains = [],
  eventNodes = [],
}: HighPriorityRadarProps) {
  const [clock, setClock] = useState<number>(() => nowMs ?? Date.now());
  const [collapsed, setCollapsed] = useState<boolean>(readCollapsed);
  const [height, setHeight] = useState<number>(readHeight);
  const [containerWidth, setContainerWidth] = useState<number>(() => fallbackContainerWidth());
  const [measuredBodyInnerHeight, setMeasuredBodyInnerHeight] = useState<number>(0);
  const sectionRef = useRef<HTMLElement | null>(null);
  const bodyRef = useRef<HTMLDivElement | null>(null);
  const dismissed = useDismissedRadarIds();
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);
  const [staleUndoSnapshot, setStaleUndoSnapshot] = useState<{ count: number; itemIds: string[]; emailIds: string[] } | null>(null);

  function commitHeight(next: number): void {
    setMeasuredBodyInnerHeight(0);
    setHeight(next);
  }

  function resetHeight(): void {
    commitHeight(DEFAULT_HEIGHT);
    writeStorage(HEIGHT_KEY, String(DEFAULT_HEIGHT));
  }

  useEffect(() => {
    if (nowMs !== undefined) {
      setClock(nowMs);
      return;
    }
    const timer = setInterval(() => setClock(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [nowMs]);

  useEffect(() => {
    writeStorage(COLLAPSED_KEY, collapsed ? "1" : "0");
  }, [collapsed]);

  useEffect(() => {
    writeStorage(HEIGHT_KEY, String(clampHeight(height)));
  }, [height]);

  useEffect(() => {
    function handleMove(event: MouseEvent): void {
      const drag = dragRef.current;
      if (drag === null) return;
      const next = clampHeight(drag.startHeight + (event.clientY - drag.startY));
      commitHeight(next);
      writeStorage(HEIGHT_KEY, String(next));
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

  function startDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    dragRef.current = { startY: event.clientY, startHeight: height };
    setDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";
  }

  const effectiveNow = nowMs ?? clock;
  const allActive = useMemo(() => selectActiveRadarCards({
    emails,
    effectiveItems,
    rules,
    dismissedIds: dismissed,
    eventChains,
    eventNodes,
    nowMs: effectiveNow,
  }), [emails, effectiveItems, rules, effectiveNow, dismissed, eventChains, eventNodes]);
  const evalNow = nowMs ?? Date.now();
  const stale6mEntries = useMemo(() => allActive.filter((entry) => isStale6mRadarEntry(entry, evalNow)), [allActive, evalNow]);
  const stale6mCount = stale6mEntries.length;

  function collectStaleEmailIds(): string[] {
    const staleItemIds = new Set(stale6mEntries.map((entry) => entry.itemId));
    const byEmail = new Map<string, { total: number; stale: number }>();
    for (const entry of allActive) {
      const bucket = byEmail.get(entry.emailId) ?? { total: 0, stale: 0 };
      bucket.total += 1;
      if (staleItemIds.has(entry.itemId)) bucket.stale += 1;
      byEmail.set(entry.emailId, bucket);
    }
    const output: string[] = [];
    for (const [emailId, bucket] of byEmail) {
      if (bucket.total > 0 && bucket.stale === bucket.total) output.push(emailId);
    }
    return output;
  }

  function acknowledgeStale6m(): void {
    if (stale6mCount === 0) return;
    const itemIds = stale6mEntries.map((entry) => entry.itemId);
    const emailIds = collectStaleEmailIds();
    void (async () => {
      const changed = await setRadarAcknowledgedInPlace({ itemIds, emailIds, acknowledged: true });
      setStaleUndoSnapshot({
        count: stale6mEntries.length,
        itemIds: changed.changedItemIds.length > 0 ? changed.changedItemIds : itemIds,
        emailIds: changed.changedEmailIds,
      });
      await forceRefreshWorkspace();
    })();
  }

  function undoStaleAck(): void {
    const snapshot = staleUndoSnapshot;
    if (snapshot === null) return;
    void (async () => {
      await setRadarAcknowledgedInPlace({ itemIds: snapshot.itemIds, emailIds: snapshot.emailIds, acknowledged: false });
      await forceRefreshWorkspace();
      setStaleUndoSnapshot(null);
    })();
  }

  const cols = resolveRadarColumns(containerWidth);
  const panelInnerHeight = measuredBodyInnerHeight > 0
    ? measuredBodyInnerHeight
    : Math.max(0, height - PANEL_VERTICAL_PADDING);
  const visibleRows = computeRadarVisibleRows(panelInnerHeight);
  const displayCapacity = visibleRows * cols;
  const visible = useMemo(() => allActive.slice(0, displayCapacity), [allActive, displayCapacity]);
  const compactEmpty = allActive.length === 0;
  const isCollapsed = compactEmpty || collapsed;
  const collapseLabel = uiT(locale, collapsed ? "briefing.expand" : "briefing.collapse");

  useLayoutEffect(() => {
    const section = sectionRef.current;

    function applyWidthFallback(): void {
      const rect = sectionRef.current?.getBoundingClientRect();
      if (rect !== undefined && rect.width > 0) {
        setContainerWidth(rect.width);
        return;
      }
      setContainerWidth(fallbackContainerWidth());
    }

    function applyBodyHeight(): void {
      const rect = bodyRef.current?.getBoundingClientRect();
      if (rect !== undefined && rect.height > 0) setMeasuredBodyInnerHeight(rect.height);
    }

    applyWidthFallback();
    applyBodyHeight();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        for (const entry of entries) {
          if (entry.target === sectionRef.current) {
            const width = entry.contentRect.width;
            if (width > 0) setContainerWidth(width);
            else applyWidthFallback();
          } else if (entry.target === bodyRef.current) {
            const bodyHeight = entry.contentRect.height;
            if (bodyHeight > 0) setMeasuredBodyInnerHeight(bodyHeight);
          }
        }
      });
      if (section !== null) observer.observe(section);
      if (bodyRef.current !== null) observer.observe(bodyRef.current);
    }

    function handleWindowResize(): void {
      applyWidthFallback();
      applyBodyHeight();
    }
    window.addEventListener("resize", handleWindowResize);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", handleWindowResize);
    };
  }, [isCollapsed]);

  useLayoutEffect(() => {
    if (isCollapsed) {
      setCurrentlyDisplayedRadarIds(allActive.slice(0, displayCapacity).map((entry) => entry.itemId), displayCapacity);
      return;
    }
    setCurrentlyDisplayedRadarIds(visible.map((entry) => entry.itemId), displayCapacity);
  }, [visible, allActive, displayCapacity, isCollapsed]);

  useEffect(() => {
    return () => {
      clearCurrentlyDisplayedRadarIds();
      let empty = false;
      try {
        empty = typeof localStorage === "undefined" || localStorage.getItem(HEIGHT_KEY) === null;
      } catch {
        empty = true;
      }
      if (empty) setCurrentlyDisplayedRadarIds([], HOME_RADAR_DEFAULT_CAPACITY);
    };
  }, []);

  function dismiss(entry: RadarResolvedEntry): void {
    const hasSibling = allActive.some(
      (other) => other.emailId === entry.emailId && other.itemId !== entry.itemId,
    );
    const ids = hasSibling ? [entry.itemId] : [entry.emailId, entry.itemId];
    acknowledgeRadarEntries(ids);
    void flushRadarPersistence();
  }

  return (
    <section ref={sectionRef} className="ci-card overflow-hidden" data-testid="radar-section" data-collapsed={isCollapsed ? "true" : "false"}>
      <div className={"flex items-center justify-between gap-2 bg-[var(--ci-bg-header)] px-2 py-1 " + (compactEmpty ? "" : "border-b border-[var(--ci-border-default)]")}>
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ci-text-secondary">
          {uiT(locale, "radar.title")}
          <span aria-hidden="true" className="font-normal ci-text-muted">·</span>
          {allActive.length > 0 ? (
            <span data-testid="radar-total-count" className="ci-badge-neutral px-1 py-0.5 text-[10px] tracking-normal">{uiT(locale, "radar.count", { count: allActive.length })}</span>
          ) : (
            <span className="truncate font-normal normal-case ci-text-muted">{uiT(locale, "radar.empty")}</span>
          )}
          {!isCollapsed && allActive.length > visible.length ? (
            <span data-testid="radar-showing-hint" className="truncate text-[10px] font-normal normal-case ci-text-muted">{uiT(locale, "radar.showingHint", { shown: visible.length })}</span>
          ) : null}
        </span>
        <div className="flex shrink-0 items-center gap-1">
          {stale6mCount > 0 ? (
            <button
              type="button"
              data-testid="radar-ack-older-6m-btn"
              title={uiT(locale, "radar.ackOlder6mHint")}
              onClick={acknowledgeStale6m}
              className={BUTTON_CLASS}
            >
              {uiT(locale, "radar.ackOlder6m", { count: stale6mCount })}
            </button>
          ) : null}
          {!isCollapsed && height > DEFAULT_HEIGHT ? (
            <button
              type="button"
              data-testid="radar-reset-height-btn"
              onClick={resetHeight}
              title={uiT(locale, "radar.resetHeight")}
              className={BUTTON_CLASS}
            >
              {uiT(locale, "radar.resetHeight")}
            </button>
          ) : null}
          {allActive.length > 0 ? (
            <button
              type="button"
              data-testid="radar-collapse-toggle"
              aria-expanded={!collapsed}
              aria-label={collapseLabel}
              title={collapseLabel}
              onClick={() => setCollapsed((value) => !value)}
              className={BUTTON_CLASS}
            >
              {collapseLabel}
            </button>
          ) : null}
        </div>
      </div>
      {isCollapsed ? null : (
        <>
          <div ref={bodyRef} style={{ height: height + "px", overflowY: "auto" }} className="ci-scroll">
            <ul
              data-testid="radar-card-grid"
              data-cols={String(cols)}
              data-visible-rows={String(visibleRows)}
              className="grid gap-2 p-1.5"
              style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}
            >
              {visible.map((entry) => (
                <RadarCard
                  key={entry.emailId + "::" + entry.itemId}
                  {...entry}
                  locale={locale}
                  onSelectEmail={onSelectEmail}
                  onOpenClient={onOpenClient}
                  onDismiss={dismiss}
                />
              ))}
            </ul>
          </div>
          <div
            data-testid="radar-resize-handle"
            role="separator"
            aria-orientation="horizontal"
            aria-label={uiT(locale, "radar.resizeHint")}
            title={uiT(locale, "radar.resizeHint")}
            onMouseDown={startDrag}
            onDoubleClick={resetHeight}
            className={"group relative flex h-2 w-full cursor-ns-resize items-center justify-center ci-divider-h " + (dragging ? "ci-dragging" : "")}
          >
            <span className={"h-0.5 w-10 transition-colors group-hover:bg-[var(--accent-primary)] " + (dragging ? "bg-[var(--accent-primary)]" : "bg-[var(--ci-border-default)]")} />
          </div>
        </>
      )}
      {staleUndoSnapshot !== null ? (
        <ActionUndoToast
          locale={locale}
          testId="radar-ack-older-6m-undo-toast"
          undoBtnTestId="radar-ack-older-6m-undo-btn"
          dismissBtnTestId="radar-ack-older-6m-dismiss-btn"
          durationMs={8000}
          message={uiT(locale, "radar.ackOlder6mToast", { count: staleUndoSnapshot.count })}
          onUndo={undoStaleAck}
          onDismiss={() => setStaleUndoSnapshot(null)}
        />
      ) : null}
    </section>
  );
}