import { useEffect, useMemo, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { ChevronDown, ChevronRight } from "lucide-react";
import { t, uiT, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import { backfillSingleEmailBody } from "../services/runtime";
import { getEmailBodyExt, needsLegacyBodyBackfill } from "../services/emailBodyStore";
import { buildDeterministicMicroSummary } from "../services/microSummaryService";
import { EmailCleanedBodyView } from "./EmailCleanedBodyView";
import { EmailOriginalIframe } from "./EmailOriginalIframe";
import { ManualOverrideDrawer } from "./ManualOverrideDrawer";
import { TagBadgeGroup } from "./TagBadgeGroup";
import { VerifiedFieldPill } from "./VerifiedFieldPill";
import { EmailDetailHeader, type DetailTab } from "./EmailDetailHeader";
import { CreateChainFromEmailModal } from "./CreateChainFromEmailModal";
import { useProjectState } from "../state/projectStore";
import { useWorkspaceConfig } from "../state/workspaceLiveStore";
import {
  clampSplit,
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
}

type RelatedMode = "contact" | "rule";

const RIGHT_RATIO_KEY = "ci.pane.detailRightSummaryRatio";
const RELATED_COLLAPSED_KEY = "ci.pane.detailRelatedCollapsed";
const DEFAULT_RATIO = 0.58;
const MIN_RATIO = 0.3;
const MAX_RATIO = 0.82;
const FALLBACK_HEIGHT = 480;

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

export function EmailDetailSplitPane(props: EmailDetailSplitPaneProps) {
  const { email, allEmails, itemsByEmail, rules, locale, onSelectEmail, onOpenClient, onCloseEmail } = props;
  const [split, setSplit] = useState(readSplitPercent);
  const [rightRatio, setRightRatio] = useState(readRightRatio);
  const [relatedCollapsed, setRelatedCollapsed] = useState(readRelatedCollapsed);
  const [tab, setTab] = useState<DetailTab>("cleaned");
  const [relatedMode, setRelatedMode] = useState<RelatedMode>("contact");
  const [showCreateChain, setShowCreateChain] = useState(false);
  const projects = useProjectState();
  const [leftDragging, setLeftDragging] = useState(false);
  const [rightDragging, setRightDragging] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const rightPaneRef = useRef<HTMLElement | null>(null);
  const draggingRef = useRef(false);
  const rightDragRef = useRef<{ startY: number; startRatio: number } | null>(null);
  const extQuery = useLiveQuery(() => (email ? getEmailBodyExt(email.id).then((row) => row ?? null) : Promise.resolve(null)), [email?.id], EXT_LOADING);
  const ext = extQuery === EXT_LOADING ? undefined : (extQuery ?? undefined);
  const outputLanguage = useWorkspaceConfig()?.global.output_language;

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

  const related = useMemo(() => {
    if (relatedCollapsed || email === undefined) return [];
    return relatedMode === "contact" ? relatedByContact(email, allEmails) : relatedByRule(email, allEmails, itemsByEmail);
  }, [relatedCollapsed, email, allEmails, itemsByEmail, relatedMode]);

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

  return (
    <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1 ci-canvas">
      <section style={{ width: `${split}%` }} className="flex min-h-0 shrink-0 flex-col">
        <EmailDetailHeader email={email} locale={locale} tab={tab} onTabChange={setTab} onOpenClient={onOpenClient} onCreateChain={() => setShowCreateChain(true)} onClose={onCloseEmail} />
        <div className="min-h-0 flex-1 overflow-y-auto ci-scroll px-2 py-1.5">
          {tab === "cleaned" ? (
            <EmailCleanedBodyView email={email} ext={ext} locale={locale} />
          ) : (
            <EmailOriginalIframe emailId={email.id} bodyHtml={ext?.bodyHtml ?? ""} bodyPlain={ext?.bodyPlain || email.rawPlainText} cidMap={ext?.cidMap} locale={locale} />
          )}
        </div>
      </section>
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
      <section ref={rightPaneRef} className="flex min-h-0 min-w-0 flex-1 flex-col">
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
                <button type="button" onClick={() => setRelatedMode("contact")} className={relatedMode === "contact" ? SEG_ACTIVE : SEG_BASE}>
                  {uiT(locale, "detail.relatedByContact")}
                </button>
                <button type="button" onClick={() => setRelatedMode("rule")} className={relatedMode === "rule" ? SEG_ACTIVE : SEG_BASE}>
                  {uiT(locale, "detail.relatedByRule")}
                </button>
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
          {relatedCollapsed ? null : (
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
