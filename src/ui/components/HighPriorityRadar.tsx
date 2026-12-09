import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { Check, Copy } from "lucide-react";
import { normalizeTopicKey, uiT, type EventChainRecord, type EventNodeRecord, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";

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

const CODE_KEYS = ["otp_or_ref", "assignment_code", "reference", "query_code"] as const;
const DUE_KEYS = ["due_date", "deadline"] as const;
const BUTTON_CLASS = "ci-btn ci-btn-xs";
const COLLAPSED_KEY = "ci.radar.collapsed";
const HEIGHT_KEY = "ci.radar.height";
const DISMISSED_KEY = "ci.radar.dismissed";
const DEFAULT_HEIGHT = 148;
const MIN_HEIGHT = 76;
const MAX_HEIGHT = 460;
const OTP_TTL_MS = 15 * 60_000;
const SECURITY_KEYWORDS = [
  "security", "breach", "abnormal login", "suspicious login", "password reset",
  "安全", "异常登录", "盗号", "风险", "身份验证失败", "账号异常",
];

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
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

function readDismissed(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(DISMISSED_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry): entry is string => typeof entry === "string");
  } catch {
    return [];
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

function writeDismissed(keys: readonly string[]): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(DISMISSED_KEY, JSON.stringify(keys));
  } catch {
    return;
  }
}

export function clearDismissedRadarItems(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(DISMISSED_KEY);
  } catch {
    return;
  }
}

function clampHeight(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_HEIGHT;
  return Math.max(MIN_HEIGHT, Math.min(MAX_HEIGHT, value));
}

function isOtpRadarItem(email: StoredEmail, item: ExtractedItem): boolean {
  if (email.specialType === "otp_fasttrack") return true;
  if (textOf(email.otpCode).length > 0) return true;
  if (typeof item.fields["otp_or_ref"] === "string" && item.fields["otp_or_ref"].trim().length > 0) return true;
  const haystack = (item.title + " " + item.summary).toLowerCase();
  const looksLikeOtp = /验证码|verification code|one-time code|one time code|\botp\b/.test(haystack);
  if (!looksLikeOtp) return false;
  return !SECURITY_KEYWORDS.some((keyword) => haystack.includes(keyword.toLowerCase()));
}

export function isExpiredOtpRadarItem(email: StoredEmail, item: ExtractedItem, nowMs: number): boolean {
  if (!isOtpRadarItem(email, item)) return false;
  return nowMs - email.receivedAt > OTP_TTL_MS;
}

function stageOfItem(item: ExtractedItem): string | null {
  const stage = item.ext["canonical_stage"];
  return typeof stage === "string" ? stage : null;
}

function isSettledStage(stage: string | null): boolean {
  return stage === "mostly_done" || stage === "completed";
}

function topicOf(item: ExtractedItem): string {
  const raw = item.ext["topic_key"];
  return typeof raw === "string" ? normalizeTopicKey(raw) : "";
}

export function isResolvedByEventChain(
  email: StoredEmail,
  item: ExtractedItem,
  allItems: readonly ExtractedItem[],
  chains: readonly EventChainRecord[],
  nodes?: readonly EventNodeRecord[],
): boolean {
  const topicKey = topicOf(item);
  for (const chain of chains) {
    if (chain.isArchived === true) continue;
    const linkedByEmail = chain.boundEmailIds.includes(email.id)
      || (nodes !== undefined && nodes.some((node) => node.chainId === chain.id && node.emailId === email.id));
    const linkedByTopic = topicKey.length > 0 && normalizeTopicKey(chain.topicKey) === topicKey;
    if ((linkedByEmail || linkedByTopic) && isSettledStage(chain.canonicalStage)) return true;
  }
  if (isSettledStage(stageOfItem(item))) return true;
  if (topicKey.length > 0) {
    const sameTopic = allItems.filter((entry) => topicOf(entry) === topicKey);
    if (sameTopic.length > 0) {
      const latest = [...sameTopic].sort((left, right) => right.receivedAt - left.receivedAt)[0];
      if (latest !== undefined && isSettledStage(stageOfItem(latest))) return true;
    }
  }
  return false;
}

function codeFor(email: StoredEmail, item: ExtractedItem): string {
  const otp = textOf(email.otpCode);
  if (otp.length > 0) return otp;
  for (const key of CODE_KEYS) {
    const value = textOf(item.fields[key]);
    if (value.length > 0 && item.verifyMap[key] === "verified") return value;
  }
  return "";
}

function dueFor(item: ExtractedItem): string {
  const direct = textOf(item.deadline);
  if (direct.length > 0) return direct;
  for (const key of DUE_KEYS) {
    const value = textOf(item.fields[key]);
    if (value.length > 0) return value;
  }
  return "";
}

function rank(entry: RadarEntry): number {
  return (entry.otp ? 4 : 0) + (entry.code.length > 0 ? 2 : 0) + (entry.due.length > 0 ? 1 : 0);
}

interface RadarEntry {
  item: ExtractedItem;
  email: StoredEmail;
  otp: boolean;
  code: string;
  due: string;
}

interface RadarCardProps extends RadarEntry {
  locale: LocaleCode;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
  onDismiss: (entry: RadarEntry) => void;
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
            onClick={() => onDismiss({ item, email, otp, code, due })}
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
  const [dismissed, setDismissed] = useState<string[]>(readDismissed);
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

  function dismiss(entry: RadarEntry): void {
    setDismissed((current) => {
      const next = [...new Set([...current, entry.email.id, entry.item.id])];
      writeDismissed(next);
      return next;
    });
  }

  const effectiveNow = nowMs ?? clock;
  const radarModel = useMemo(() => {
    const emailById = new Map<string, StoredEmail>();
    for (const entry of emails) emailById.set(entry.id, entry);
    const highRuleIds = new Set<string>();
    for (const rule of rules) {
      if (rule.priority === "high") highRuleIds.add(rule.id);
    }
    const dismissedSet = new Set(dismissed);
    const settledChainIds = new Set<string>();
    const settledChainEmailIds = new Set<string>();
    const settledChainTopics = new Set<string>();
    for (const chain of eventChains) {
      if (chain.isArchived === true) continue;
      if (!isSettledStage(chain.canonicalStage)) continue;
      settledChainIds.add(chain.id);
      for (const emailId of chain.boundEmailIds) settledChainEmailIds.add(emailId);
      const topic = normalizeTopicKey(chain.topicKey);
      if (topic.length > 0) settledChainTopics.add(topic);
    }
    for (const node of eventNodes) {
      if (node.emailId === null) continue;
      if (!settledChainIds.has(node.chainId)) continue;
      settledChainEmailIds.add(node.emailId);
    }
    const latestItemByTopic = new Map<string, ExtractedItem>();
    for (const item of effectiveItems) {
      const topic = topicOf(item);
      if (topic.length === 0) continue;
      const existing = latestItemByTopic.get(topic);
      if (existing === undefined || item.receivedAt > existing.receivedAt) latestItemByTopic.set(topic, item);
    }
    const settledLatestTopics = new Set<string>();
    for (const [topic, item] of latestItemByTopic) {
      if (isSettledStage(stageOfItem(item))) settledLatestTopics.add(topic);
    }
    const entries: RadarEntry[] = [];
    for (const item of effectiveItems) {
      if (item.isIgnored) continue;
      const email = emailById.get(item.emailId);
      if (email === undefined || email.isIgnored) continue;
      if (dismissedSet.has(email.id) || dismissedSet.has(item.id)) continue;
      if (isExpiredOtpRadarItem(email, item, effectiveNow)) continue;
      const topic = topicOf(item);
      const resolved = settledChainEmailIds.has(email.id)
        || isSettledStage(stageOfItem(item))
        || (topic.length > 0 && (settledChainTopics.has(topic) || settledLatestTopics.has(topic)));
      if (resolved) continue;
      const otp = email.specialType === "otp_fasttrack" || textOf(email.otpCode).length > 0;
      const code = codeFor(email, item);
      const due = dueFor(item);
      const urgent = item.importanceScore >= 8 || (item.ruleId !== null && highRuleIds.has(item.ruleId));
      if (!otp && !urgent && code.length === 0 && due.length === 0) continue;
      entries.push({ item, email, otp, code, due });
    }
    entries.sort((left, right) => rank(right) - rank(left));
    return { total: entries.length, visible: entries.slice(0, 6) };
  }, [emails, effectiveItems, rules, effectiveNow, dismissed, eventChains, eventNodes]);
  const visible = radarModel.visible;
  const compactEmpty = radarModel.total === 0;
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
                  key={entry.email.id + "::" + entry.item.id}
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
