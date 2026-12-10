import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import {
  restoreLinksInText,
  t,
  uiT,
  type EmailTranslationDisplayMode,
  type EmailTranslationRecord,
  type EmailTranslationViewMode,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type LocaleCode,
  type Rule,
  type StoredEmail,
} from "../../index";
import { backfillSingleEmailBody, store } from "../services/runtime";
import { getCachedEmailTranslation, translateEmailContent } from "../services/emailTranslationService";
import { getEmailBodyExt, needsLegacyBodyBackfill } from "../services/emailBodyStore";
import { buildDeterministicMicroSummary } from "../services/microSummaryService";
import { EmailCleanedBodyView } from "./EmailCleanedBodyView";
import { EmailOriginalIframe, type OriginalLayoutMode } from "./EmailOriginalIframe";
import { ManualOverrideDrawer } from "./ManualOverrideDrawer";
import { TagBadgeGroup } from "./TagBadgeGroup";
import { VerifiedFieldPill } from "./VerifiedFieldPill";
import { EmailDetailHeader, type DetailTab } from "./EmailDetailHeader";
import { CreateChainFromEmailModal } from "./CreateChainFromEmailModal";
import { useProjectState } from "../state/projectStore";
import { useWorkspaceConfig } from "../state/workspaceLiveStore";
import {
  clampSplit,
  formatShortDate,
  getExtraTags,
  readSplitPercent,
  relatedByContact,
  relatedByRule,
  resolveFields,
  saveSplitPercent,
} from "./emailDetailHelpers";

export interface EmailDetailSplitPaneProps {
  email: StoredEmail | undefined;
  allEmails: readonly StoredEmail[];
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>;
  rules: readonly Rule[];
  locale: LocaleCode;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
  onCloseEmail?: () => void;
  eventChains?: readonly EventChainRecord[];
  eventNodes?: readonly EventNodeRecord[];
}

type RelatedMode = "contact" | "rule" | "chain";
type TranslationStatus = "idle" | "loading" | "error";

interface TranslationState {
  key: string;
  record: EmailTranslationRecord | null;
  cached: boolean;
  status: TranslationStatus;
  error: string | null;
}

const RIGHT_RATIO_KEY = "ci.pane.detailRightSummaryRatio";
const RELATED_COLLAPSED_KEY = "ci.pane.detailRelatedCollapsed";
const RIGHT_PANE_COLLAPSED_KEY = "ci.pane.detailRightCollapsed";
const DEFAULT_RATIO = 0.58;
const MIN_RATIO = 0.3;
const MAX_RATIO = 0.82;
const FALLBACK_HEIGHT = 480;

const EMPTY_TRANSLATION: TranslationState = { key: "", record: null, cached: false, status: "idle", error: null };

const attemptedBackfillIds = new Set<string>();

const EXT_LOADING = "loading" as const;

const SEG_BASE = "ci-seg-btn";
const SEG_ACTIVE = "ci-seg-btn ci-seg-btn-active";
const LABEL_CLASS = "text-[11px] font-semibold uppercase tracking-wide ci-text-secondary";

function clampRatio(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RATIO;
  return Math.max(MIN_RATIO, Math.min(MAX_RATIO, value));
}

function readRightRatio(): number {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_RATIO;
    const raw = localStorage.getItem(RIGHT_RATIO_KEY);
    if (raw === null) return DEFAULT_RATIO;
    return clampRatio(Number(raw));
  } catch {
    return DEFAULT_RATIO;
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

function readRelatedCollapsed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(RELATED_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function readRightPaneCollapsed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    return localStorage.getItem(RIGHT_PANE_COLLAPSED_KEY) === "1";
  } catch {
    return false;
  }
}

function normalizeOutputLanguage(lang: string | undefined, fallback: LocaleCode): string {
  const base = (lang ?? "").trim().toLowerCase();
  if (base.startsWith("zh")) return "zh-CN";
  if (base.startsWith("en")) return "en-US";
  if (base.startsWith("ja")) return "ja-JP";
  if (base.startsWith("de")) return "de-DE";
  return fallback.trim().toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

function compareEventNodes(a: EventNodeRecord, b: EventNodeRecord): number {
  return a.occurredAt - b.occurredAt || a.createdAt - b.createdAt;
}

export function EmailDetailSplitPane(props: EmailDetailSplitPaneProps) {
  const { email, allEmails, itemsByEmail, rules, locale, onSelectEmail, onOpenClient, onCloseEmail, eventChains, eventNodes } = props;
  const [split, setSplit] = useState(readSplitPercent);
  const [rightRatio, setRightRatio] = useState(readRightRatio);
  const [relatedCollapsed, setRelatedCollapsed] = useState(readRelatedCollapsed);
  const [rightPaneCollapsed, setRightPaneCollapsed] = useState(readRightPaneCollapsed);
  const [tab, setTab] = useState<DetailTab>("cleaned");
  const [relatedMode, setRelatedMode] = useState<RelatedMode>("contact");
  const [showCreateChain, setShowCreateChain] = useState(false);
  const [rawLayoutMode, setRawLayoutMode] = useState<OriginalLayoutMode>("html");
  const outputLanguage = useWorkspaceConfig()?.global.output_language;
  const [targetLanguage, setTargetLanguage] = useState<string>(() => normalizeOutputLanguage(outputLanguage, locale));
  const [translationMode, setTranslationMode] = useState<EmailTranslationDisplayMode>("original");
  const [translationState, setTranslationState] = useState<TranslationState>(EMPTY_TRANSLATION);
  const projects = useProjectState();
  const [leftDragging, setLeftDragging] = useState(false);
  const [rightDragging, setRightDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rightPaneRef = useRef<HTMLElement | null>(null);
  const draggingRef = useRef(false);
  const rightDragRef = useRef<{ startY: number; startRatio: number } | null>(null);
  const translationControllerRef = useRef<AbortController | null>(null);
  const translationTokenRef = useRef(0);
  const translationModeRef = useRef<EmailTranslationDisplayMode>("original");
  const userChangedLanguageRef = useRef(false);
  const extQuery = useLiveQuery(() => (email ? getEmailBodyExt(email.id).then((row) => row ?? null) : Promise.resolve(null)), [email?.id], EXT_LOADING);
  const ext = extQuery === EXT_LOADING ? undefined : (extQuery ?? undefined);

  translationModeRef.current = translationMode;

  useEffect(() => {
    saveSplitPercent(split);
  }, [split]);

  useEffect(() => {
    writeStorage(RIGHT_RATIO_KEY, String(clampRatio(rightRatio)));
  }, [rightRatio]);

  useEffect(() => {
    writeStorage(RELATED_COLLAPSED_KEY, relatedCollapsed ? "1" : "0");
  }, [relatedCollapsed]);

  useEffect(() => {
    writeStorage(RIGHT_PANE_COLLAPSED_KEY, rightPaneCollapsed ? "1" : "0");
  }, [rightPaneCollapsed]);

  useEffect(() => {
    setRawLayoutMode((ext?.bodyHtml ?? "").trim().length > 0 ? "html" : "plain");
  }, [email?.id, ext?.bodyHtml]);

  useEffect(() => {
    userChangedLanguageRef.current = false;
    setTargetLanguage(normalizeOutputLanguage(outputLanguage, locale));
    setTranslationMode("original");
    translationControllerRef.current?.abort();
    translationControllerRef.current = null;
    translationTokenRef.current += 1;
    setTranslationState(EMPTY_TRANSLATION);
  }, [email?.id]);

  useEffect(() => {
    if (userChangedLanguageRef.current) return;
    setTargetLanguage(normalizeOutputLanguage(outputLanguage, locale));
  }, [outputLanguage, locale]);

  useEffect(() => {
    if (email === undefined || extQuery === EXT_LOADING) return;
    if (attemptedBackfillIds.has(email.id)) return;
    if (!needsLegacyBodyBackfill(email, ext)) return;
    attemptedBackfillIds.add(email.id);
    void backfillSingleEmailBody(email.id);
  }, [email, ext, extQuery]);

  useEffect(() => {
    function handleMove(event: MouseEvent): void {
      if (draggingRef.current) {
        const rect = containerRef.current?.getBoundingClientRect();
        const width = rect !== undefined && rect.width > 0 ? rect.width : 800;
        const left = rect !== undefined && rect.width > 0 ? rect.left : 0;
        setSplit(clampSplit(((event.clientX - left) / width) * 100));
        return;
      }
      const drag = rightDragRef.current;
      if (drag === null) return;
      const height = rightPaneRef.current?.getBoundingClientRect().height ?? 0;
      const base = height > 0 ? height : FALLBACK_HEIGHT;
      const next = clampRatio(drag.startRatio + (event.clientY - drag.startY) / base);
      setRightRatio(next);
      writeStorage(RIGHT_RATIO_KEY, String(next));
    }
    function handleUp(): void {
      const wasLeft = draggingRef.current;
      const wasRight = rightDragRef.current !== null;
      if (!wasLeft && !wasRight) return;
      draggingRef.current = false;
      rightDragRef.current = null;
      setLeftDragging(false);
      setRightDragging(false);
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

  useEffect(() => () => {
    translationControllerRef.current?.abort();
  }, []);

  const translationSource = useMemo<{ viewMode: EmailTranslationViewMode; content: string }>(() => {
    if (email === undefined) return { viewMode: "cleaned", content: "" };
    if (tab === "cleaned") {
      return { viewMode: "cleaned", content: restoreLinksInText(ext?.cleanViewMarkdown || email.cleanMarkdown, email.linkMap) };
    }
    if (rawLayoutMode === "html" && (ext?.bodyHtml ?? "").trim().length > 0) {
      return { viewMode: "raw_html", content: ext?.bodyHtml ?? "" };
    }
    return { viewMode: "raw_plain", content: ext?.bodyPlain || email.rawPlainText };
  }, [email, ext, tab, rawLayoutMode]);

  const translationRequestKey = useMemo(() => {
    if (email === undefined) return "";
    return [email.id, translationSource.viewMode, targetLanguage, translationSource.content].join("::");
  }, [email, translationSource, targetLanguage]);

  const chainData = useMemo<{ chains: EventChainRecord[]; nodes: EventNodeRecord[] }>(() => {
    if (email === undefined) return { chains: [], nodes: [] };
    const allNodes = eventNodes ?? [];
    const chains = (eventChains ?? []).filter((chain) => chain.isArchived !== true && (
      chain.boundEmailIds.includes(email.id)
      || allNodes.some((node) => node.chainId === chain.id && node.emailId === email.id)
    ));
    const chainIds = new Set(chains.map((chain) => chain.id));
    const nodes = allNodes.filter((node) => chainIds.has(node.chainId)).slice().sort(compareEventNodes);
    return { chains, nodes };
  }, [email, eventChains, eventNodes]);

  const effectiveRelatedMode: RelatedMode = relatedMode === "chain" && chainData.nodes.length === 0 ? "contact" : relatedMode;

  useEffect(() => {
    if (email === undefined || translationRequestKey === "") return;
    const key = translationRequestKey;
    translationControllerRef.current?.abort();
    translationControllerRef.current = null;
    const token = translationTokenRef.current + 1;
    translationTokenRef.current = token;
    let cancelled = false;
    setTranslationState((prev) => (prev.key === key && prev.record !== null
      ? prev
      : { key, record: null, cached: false, status: "idle", error: null }));
    void (async () => {
      const cachedRecord = await getCachedEmailTranslation({
        store,
        emailId: email.id,
        content: translationSource.content,
        targetLanguage,
        viewMode: translationSource.viewMode,
      });
      if (cancelled || token !== translationTokenRef.current) return;
      if (cachedRecord !== undefined) {
        setTranslationState({ key, record: cachedRecord, cached: true, status: "idle", error: null });
        return;
      }
      setTranslationState((prev) => (prev.key === key
        ? { ...prev, record: null, cached: false }
        : { key, record: null, cached: false, status: "idle", error: null }));
      if (translationModeRef.current !== "original") void runTranslation(key, false);
    })();
    return () => {
      cancelled = true;
    };
  }, [translationRequestKey]);

  const related = useMemo(() => {
    if (relatedCollapsed || email === undefined || effectiveRelatedMode === "chain") return [];
    return effectiveRelatedMode === "contact" ? relatedByContact(email, allEmails) : relatedByRule(email, allEmails, itemsByEmail);
  }, [relatedCollapsed, email, allEmails, itemsByEmail, effectiveRelatedMode]);

  if (email === undefined) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center text-xs ci-text-muted">
        {uiT(locale, "detail.emptySelect")}
      </div>
    );
  }

  const primaryItem: ExtractedItem | undefined = (itemsByEmail.get(email.id) ?? [])[0];
  const fallbackMicro = !email.isIgnored ? buildDeterministicMicroSummary(email, ext, locale, rules, outputLanguage) : undefined;
  const summaryText = primaryItem?.summary?.trim() ? primaryItem.summary : (!email.isIgnored ? fallbackMicro?.summary ?? "" : "");
  const rawCategory = primaryItem?.ext["categoryLabel"];
  const itemCategory = typeof rawCategory === "string" ? rawCategory : (!email.isIgnored ? fallbackMicro?.categoryLabel ?? "" : "");
  const categoryLabel = primaryItem?.reason?.trim() || itemCategory;

  const fields = primaryItem === undefined ? [] : resolveFields(primaryItem, rules);

  const currentRecord = translationState.key === translationRequestKey ? translationState.record : null;
  const activeChain = chainData.chains[0];

  function startDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    draggingRef.current = true;
    setLeftDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  function resetSplit(): void {
    setSplit(50);
    saveSplitPercent(50);
  }

  function startRightDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    rightDragRef.current = { startY: event.clientY, startRatio: rightRatio };
    setRightDragging(true);
    document.body.style.userSelect = "none";
    document.body.style.cursor = "row-resize";
  }

  function resetRightRatio(): void {
    setRightRatio(DEFAULT_RATIO);
    writeStorage(RIGHT_RATIO_KEY, String(DEFAULT_RATIO));
  }

  async function runTranslation(key: string, forceRefresh: boolean): Promise<void> {
    if (email === undefined) return;
    const controller = new AbortController();
    translationControllerRef.current?.abort();
    translationControllerRef.current = controller;
    const token = translationTokenRef.current + 1;
    translationTokenRef.current = token;
    setTranslationState((prev) => ({
      key,
      record: prev.key === key ? prev.record : null,
      cached: false,
      status: "loading",
      error: null,
    }));
    try {
      const result = await translateEmailContent({
        store,
        emailId: email.id,
        content: translationSource.content,
        targetLanguage,
        viewMode: translationSource.viewMode,
        signal: controller.signal,
        forceRefresh,
      });
      if (controller.signal.aborted || token !== translationTokenRef.current) return;
      setTranslationState({ key, record: result.record, cached: result.cached, status: "idle", error: null });
    } catch {
      if (controller.signal.aborted || token !== translationTokenRef.current) return;
      setTranslationState((prev) => ({ ...prev, status: "error", error: uiT(locale, "detail.translateError") }));
    } finally {
      if (translationControllerRef.current === controller) translationControllerRef.current = null;
    }
  }

  function changeTranslationMode(next: EmailTranslationDisplayMode): void {
    setTranslationMode(next);
    if (next === "original") return;
    const key = translationRequestKey;
    if (translationState.key === key && translationState.record !== null) return;
    if (translationState.key === key && translationState.status === "loading") return;
    void runTranslation(key, false);
  }

  function changeTargetLanguage(next: string): void {
    userChangedLanguageRef.current = true;
    setTargetLanguage(next);
  }

  function handleRetranslate(): void {
    if (translationMode === "original") setTranslationMode("translated");
    void runTranslation(translationRequestKey, true);
  }

  function cancelTranslation(): void {
    translationControllerRef.current?.abort();
    translationControllerRef.current = null;
    translationTokenRef.current += 1;
    setTranslationState((prev) => ({ ...prev, status: "idle" }));
  }

  const middleSectionClass = rightPaneCollapsed
    ? "flex min-h-0 min-w-0 flex-1 flex-col"
    : "flex min-h-0 shrink-0 flex-col";

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 ci-canvas">
      <section className={middleSectionClass} style={rightPaneCollapsed ? undefined : { width: `${split}%` }}>
        <EmailDetailHeader
          email={email}
          locale={locale}
          tab={tab}
          onTabChange={setTab}
          onOpenClient={onOpenClient}
          onCreateChain={() => setShowCreateChain(true)}
          onClose={onCloseEmail}
          translationControls={{
            mode: translationMode,
            onModeChange: changeTranslationMode,
            targetLanguage,
            onTargetLanguageChange: changeTargetLanguage,
            status: translationState.status,
            cached: translationState.cached,
            hasTranslation: currentRecord !== null,
            errorMessage: translationState.error,
            onRetranslate: handleRetranslate,
            onCancel: cancelTranslation,
          }}
        />
        <div className="min-h-0 flex-1 overflow-y-auto ci-scroll px-2 py-1.5">
          {tab === "cleaned" ? (
            <EmailCleanedBodyView email={email} ext={ext} locale={locale} controlledTranslation={{ mode: translationMode, record: currentRecord }} />
          ) : (
            <EmailOriginalIframe
              emailId={email.id}
              bodyHtml={ext?.bodyHtml ?? ""}
              bodyPlain={ext?.bodyPlain || email.rawPlainText}
              cidMap={ext?.cidMap}
              locale={locale}
              layoutMode={rawLayoutMode}
              onLayoutModeChange={setRawLayoutMode}
              translationMode={translationMode}
              translationRecord={currentRecord}
            />
          )}
        </div>
      </section>
      {rightPaneCollapsed ? null : (
        <div
          data-testid="detail-left-splitter"
          role="separator"
          aria-orientation="vertical"
          aria-label={uiT(locale, "pane.dragHint")}
          title={uiT(locale, "pane.dragHint")}
          onMouseDown={startDrag}
          onDoubleClick={resetSplit}
          className="group relative flex w-1.5 shrink-0 cursor-col-resize items-center justify-center"
        >
          <span className={`absolute inset-y-0 left-1/2 w-px -translate-x-1/2 transition-colors group-hover:bg-[var(--accent-primary)] ${leftDragging ? "bg-[var(--accent-primary)]" : "bg-[var(--ci-border-default)]"}`} />
          <span className={`relative h-8 w-0.5 transition-colors group-hover:bg-[var(--accent-primary)] ${leftDragging ? "bg-[var(--accent-primary)]" : "bg-[var(--ci-border-default)]"}`} />
        </div>
      )}
      {rightPaneCollapsed ? (
        <aside data-testid="detail-right-pane-rail" style={{ width: 40 }} className="flex shrink-0 flex-col items-center border-l border-[var(--ci-border-default)] py-1">
          <button
            type="button"
            data-testid="detail-right-pane-expand"
            onClick={() => setRightPaneCollapsed(false)}
            aria-label={uiT(locale, "pane.expand")}
            title={uiT(locale, "pane.expand")}
            className="ci-btn p-1"
          >
            <ChevronLeft size={14} />
          </button>
        </aside>
      ) : (
        <section ref={rightPaneRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
          <div className="flex h-8 shrink-0 items-center justify-between border-b border-[var(--ci-border-default)] px-2">
            <p className="min-w-0 truncate text-[11px] font-semibold ci-text-secondary">{uiT(locale, "detail.summaryAndRelatedTitle")}</p>
            <button
              type="button"
              data-testid="detail-right-pane-collapse"
              onClick={() => setRightPaneCollapsed(true)}
              aria-label={uiT(locale, "pane.collapse")}
              title={uiT(locale, "pane.collapse")}
              className="ci-btn p-1"
            >
              <ChevronRight size={14} />
            </button>
          </div>
          <div
            className="flex min-h-0 min-h-[150px] flex-col overflow-y-auto ci-scroll px-2 py-1.5"
            style={relatedCollapsed
              ? { flex: "1 1 auto", minHeight: 150 }
              : { flexBasis: `${Number((rightRatio * 100).toFixed(3))}%`, flexGrow: 0, flexShrink: 0, minHeight: 150 }}
          >
            {primaryItem !== undefined ? (
              <TagBadgeGroup rules={rules} ruleIds={[primaryItem.ruleId]} extraTags={getExtraTags(primaryItem)} maxVisible={3} locale={locale} />
            ) : null}
            {primaryItem?.noticeKey !== undefined ? (
              <p className="ci-badge-neutral mt-1 px-1.5 py-0.5 text-[11px]">{t(locale, primaryItem.noticeKey)}</p>
            ) : null}
            <p className={`mt-1 ${LABEL_CLASS}`}>{uiT(locale, "detail.summaryTitle")}</p>
            <p className="text-xs leading-5 text-[var(--ci-text-primary)]">{summaryText}</p>
            {categoryLabel.trim().length > 0 ? (
              <p className="text-[11px] ci-text-muted">{categoryLabel}</p>
            ) : null}
            <p className={`mt-1 ${LABEL_CLASS}`}>{uiT(locale, "detail.fieldsTitle")}</p>
            {fields.length === 0 ? (
              <p className="text-[11px] ci-text-muted">{uiT(locale, "detail.noFields")}</p>
            ) : (
              <div className="flex flex-wrap gap-1">
                {fields.map((field) => (
                  <VerifiedFieldPill key={field.key} fieldKey={field.key} label={field.label} value={field.value} status={field.status} locale={locale} />
                ))}
              </div>
            )}
            <ManualOverrideDrawer key={email.id} email={email} item={primaryItem} rules={rules} locale={locale} />
          </div>
          {relatedCollapsed ? null : (
            <div
              data-testid="detail-right-splitter"
              role="separator"
              aria-orientation="horizontal"
              aria-label={uiT(locale, "detail.rightResizeHint")}
              title={uiT(locale, "detail.rightResizeHint")}
              onMouseDown={startRightDrag}
              onDoubleClick={resetRightRatio}
              className={`group relative flex h-2 w-full shrink-0 cursor-row-resize items-center justify-center ci-divider-h ${rightDragging ? "ci-dragging" : ""}`}
            >
              <span className={`h-0.5 w-10 transition-colors group-hover:bg-[var(--accent-primary)] ${rightDragging ? "bg-[var(--accent-primary)]" : "bg-[var(--ci-border-default)]"}`} />
            </div>
          )}
          <div className={relatedCollapsed ? "shrink-0" : "flex min-h-0 flex-1 flex-col"}>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-1 px-2 py-1.5">
              <p className={LABEL_CLASS}>{uiT(locale, "detail.relatedTitle")}</p>
              <div className="flex items-center gap-1">
                <div className="ci-seg-group" role="group" aria-label={uiT(locale, "detail.relatedTitle")}>
                  <button type="button" onClick={() => setRelatedMode("contact")} className={effectiveRelatedMode === "contact" ? SEG_ACTIVE : SEG_BASE}>
                    {uiT(locale, "detail.relatedByContact")}
                  </button>
                  <button type="button" onClick={() => setRelatedMode("rule")} className={effectiveRelatedMode === "rule" ? SEG_ACTIVE : SEG_BASE}>
                    {uiT(locale, "detail.relatedByRule")}
                  </button>
                  {chainData.nodes.length > 0 ? (
                    <button type="button" data-testid="detail-related-tab-chain" onClick={() => setRelatedMode("chain")} className={effectiveRelatedMode === "chain" ? SEG_ACTIVE : SEG_BASE}>
                      {uiT(locale, "detail.relatedByChain", { count: chainData.nodes.length })}
                    </button>
                  ) : null}
                </div>
                <button
                  type="button"
                  data-testid="detail-related-toggle"
                  aria-expanded={!relatedCollapsed}
                  aria-label={uiT(locale, relatedCollapsed ? "detail.relatedExpand" : "detail.relatedCollapse")}
                  title={uiT(locale, relatedCollapsed ? "detail.relatedExpand" : "detail.relatedCollapse")}
                  onClick={() => setRelatedCollapsed((value) => !value)}
                  className="ci-seg-btn"
                >
                  {relatedCollapsed ? <ChevronRight size={12} /> : <ChevronDown size={12} />}
                  {uiT(locale, relatedCollapsed ? "briefing.expand" : "briefing.collapse")}
                </button>
              </div>
            </div>
            {relatedCollapsed ? null : effectiveRelatedMode === "chain" ? (
              <div data-testid="detail-related-chain-panel" className="min-h-0 min-h-[92px] flex-1 overflow-y-auto ci-scroll border-t border-[var(--ci-border-subtle)] px-2 py-1.5" style={{ minHeight: 92 }}>
                {activeChain !== undefined ? (
                  <div className="mb-1 flex items-center justify-between gap-1">
                    <span className="min-w-0 truncate text-[11px] font-medium text-[var(--ci-text-primary)]">{activeChain.title}</span>
                    {activeChain.statusLabel.trim().length > 0 ? (
                      <span className="ci-badge-neutral shrink-0 px-1 py-0.5 text-[10px]">{activeChain.statusLabel}</span>
                    ) : null}
                  </div>
                ) : null}
                <ul className="space-y-1">
                  {chainData.nodes.map((node) => {
                    const isCurrent = node.emailId === email.id;
                    const linkedId = node.emailId;
                    const linkedEmail = linkedId !== null ? allEmails.find((entry) => entry.id === linkedId) : undefined;
                    const time = formatShortDate(node.occurredAt, locale);
                    if (linkedId !== null && !isCurrent) {
                      return (
                        <li key={node.id}>
                          <button
                            type="button"
                            data-testid={`related-chain-mail-${linkedId}`}
                            onClick={() => onSelectEmail(linkedId)}
                            className="flex w-full flex-col items-start border-l-2 border-transparent px-1 py-1 text-left hover:bg-[var(--ci-bg-hover)]"
                          >
                            <span className="text-[10px] ci-text-muted">{time}</span>
                            <span className="w-full truncate text-[11px] font-medium text-[var(--ci-text-primary)]">{node.title}</span>
                            {linkedEmail !== undefined ? (
                              <span className="w-full truncate text-[10px] ci-text-muted">{linkedEmail.sender} · {linkedEmail.subject}</span>
                            ) : null}
                          </button>
                        </li>
                      );
                    }
                    return (
                      <li
                        key={node.id}
                        data-current-email={isCurrent ? "true" : undefined}
                        className={isCurrent ? "border-l-2 border-[var(--accent-primary)] bg-[var(--accent-subtle)] px-1 py-1" : "px-1 py-1"}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[10px] ci-text-muted">{time}</span>
                          {isCurrent ? (
                            <span className="ci-badge-neutral shrink-0 px-1 py-0.5 text-[10px]">{uiT(locale, "detail.chainCurrentMail")}</span>
                          ) : linkedId === null ? (
                            <span className="ci-badge-neutral shrink-0 px-1 py-0.5 text-[10px]">{uiT(locale, "chains.offlineBadge")}</span>
                          ) : null}
                        </div>
                        <p className="text-[11px] font-medium text-[var(--ci-text-primary)]">{node.title}</p>
                        {node.note !== undefined && node.note.trim().length > 0 ? (
                          <p className="whitespace-pre-wrap text-[10px] ci-text-muted">{node.note}</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </div>
            ) : (
              <div className="min-h-0 min-h-[92px] flex-1 overflow-y-auto ci-scroll border-t border-[var(--ci-border-subtle)] px-2 py-1.5" style={{ minHeight: 92 }}>
                {related.length === 0 ? (
                  <p className="text-[11px] ci-text-muted">{uiT(locale, "detail.relatedEmpty")}</p>
                ) : (
                  <ul className="divide-y divide-[var(--ci-border-subtle)]">
                    {related.map((entry) => (
                      <li key={entry.id}>
                        <button type="button" onClick={() => onSelectEmail(entry.id)} className="flex w-full flex-col items-start px-1 py-1 text-left hover:bg-[var(--ci-bg-hover)]">
                          <span className="w-full truncate text-[11px] font-medium text-[var(--ci-text-primary)]">{entry.subject}</span>
                          <span className="w-full truncate text-[10px] ci-text-muted">{entry.sender}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </section>
      )}
      <CreateChainFromEmailModal
        locale={locale}
        email={email}
        suggestedTitle={primaryItem?.title?.trim() || email.subject}
        projects={projects}
        outputLanguage={outputLanguage ?? "en-US"}
        open={showCreateChain}
        onClose={() => setShowCreateChain(false)}
        onCreated={() => undefined}
      />
    </div>
  );
}