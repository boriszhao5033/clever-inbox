import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Check, Copy } from "lucide-react";
import { uiT, type EventChainRecord, type EventNodeRecord, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import { acknowledgeRadarEntries, useDismissedRadarIds } from "../state/radarStore";
import { HOME_RADAR_DISPLAY_LIMIT, selectActiveRadarCards, type RadarResolvedEntry } from "../services/radarSelector";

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
const MAX_HEIGHT = 460;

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
    <li className="ci-card flex flex-col gap-1 px-2 py-1.5">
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
  const dismissed = useDismissedRadarIds();
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ startY: number; startHeight: number } | null>(null);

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
      setHeight(next);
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

  function resetHeight(): void {
    setHeight(DEFAULT_HEIGHT);
    writeStorage(HEIGHT_KEY, String(DEFAULT_HEIGHT));
  }

  function dismiss(entry: RadarResolvedEntry): void {
    acknowledgeRadarEntries([entry.emailId, entry.itemId]);
  }

  const effectiveNow = nowMs ?? clock;
  const visible = useMemo(() => selectActiveRadarCards({
    emails,
    effectiveItems,
    rules,
    dismissedIds: dismissed,
    eventChains,
    eventNodes,
    nowMs: effectiveNow,
    limit: HOME_RADAR_DISPLAY_LIMIT,
  }), [emails, effectiveItems, rules, effectiveNow, dismissed, eventChains, eventNodes]);
  const compactEmpty = visible.length === 0;
  const isCollapsed = compactEmpty || collapsed;
  const collapseLabel = uiT(locale, collapsed ? "briefing.expand" : "briefing.collapse");

  return (
    <section className="ci-card overflow-hidden" data-testid="radar-section" data-collapsed={isCollapsed ? "true" : "false"}>
      <div className={"flex items-center justify-between gap-2 bg-[var(--ci-bg-header)] px-2 py-1 " + (compactEmpty ? "" : "border-b border-[var(--ci-border-default)]")}>
        <span className="flex min-w-0 items-center gap-1 text-[11px] font-semibold uppercase tracking-wide ci-text-secondary">
          {uiT(locale, "radar.title")}
          {visible.length > 0 ? (
            <span className="ci-badge-neutral px-1 py-0.5 text-[10px] tracking-normal">{uiT(locale, "radar.count", { count: visible.length })}</span>
          ) : (
            <span className="truncate font-normal normal-case ci-text-muted">{uiT(locale, "radar.empty")}</span>
          )}
        </span>
        {visible.length > 0 ? (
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
      {isCollapsed ? null : (
        <>
          <div style={{ height: height + "px", overflowY: "auto" }} className="ci-scroll">
            <ul className="grid grid-cols-1 gap-1 p-1 sm:grid-cols-2 xl:grid-cols-3">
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
    </section>
  );
}