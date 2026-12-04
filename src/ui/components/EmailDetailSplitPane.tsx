import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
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
}

type RelatedMode = "contact" | "rule";

const attemptedBackfillIds = new Set<string>();

const EXT_LOADING = "loading" as const;

const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const ACTIVE_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const LABEL_CLASS = "text-[11px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300";

export function EmailDetailSplitPane(props: EmailDetailSplitPaneProps) {
  const { email, allEmails, itemsByEmail, rules, locale, onSelectEmail, onOpenClient } = props;
  const [split, setSplit] = useState(readSplitPercent);
  const [tab, setTab] = useState<DetailTab>("cleaned");
  const [relatedMode, setRelatedMode] = useState<RelatedMode>("contact");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);
  const extQuery = useLiveQuery(() => (email ? getEmailBodyExt(email.id).then((row) => row ?? null) : Promise.resolve(null)), [email?.id], EXT_LOADING);
  const ext = extQuery === EXT_LOADING ? undefined : (extQuery ?? undefined);

  useEffect(() => {
    saveSplitPercent(split);
  }, [split]);

  useEffect(() => {
    if (email === undefined || extQuery === EXT_LOADING) return;
    if (attemptedBackfillIds.has(email.id)) return;
    if (!needsLegacyBodyBackfill(email, ext)) return;
    attemptedBackfillIds.add(email.id);
    void backfillSingleEmailBody(email.id);
  }, [email, ext, extQuery]);

  useEffect(() => {
    function handleMove(event: MouseEvent): void {
      if (!draggingRef.current) return;
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect === undefined || rect.width <= 0) return;
      setSplit(clampSplit(((event.clientX - rect.left) / rect.width) * 100));
    }
    function handleUp(): void {
      if (!draggingRef.current) return;
      draggingRef.current = false;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, []);

  if (email === undefined) {
    return (
      <div className="flex h-full min-h-0 flex-1 items-center justify-center text-xs text-neutral-500 dark:text-neutral-400">
        {uiT(locale, "detail.emptySelect")}
      </div>
    );
  }

  const primaryItem: ExtractedItem | undefined = (itemsByEmail.get(email.id) ?? [])[0];
  const fallbackMicro = !email.isIgnored ? buildDeterministicMicroSummary(email, ext, locale, rules) : undefined;
  const summaryText = primaryItem?.summary?.trim() ? primaryItem.summary : (!email.isIgnored ? fallbackMicro?.summary ?? "" : "");
  const rawCategory = primaryItem?.ext["categoryLabel"];
  const itemCategory = typeof rawCategory === "string" ? rawCategory : (!email.isIgnored ? fallbackMicro?.categoryLabel ?? "" : "");
  const categoryLabel = primaryItem?.reason?.trim() || itemCategory;
  const related = relatedMode === "contact" ? relatedByContact(email, allEmails) : relatedByRule(email, allEmails, itemsByEmail);
  const fields = primaryItem === undefined ? [] : resolveFields(primaryItem, rules);

  function startDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    draggingRef.current = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1">
      <section style={{ width: `${split}%` }} className="flex min-h-0 shrink-0 flex-col">
        <EmailDetailHeader email={email} locale={locale} tab={tab} onTabChange={setTab} onOpenClient={onOpenClient} />
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
          {tab === "cleaned" ? (
            <EmailCleanedBodyView email={email} ext={ext} locale={locale} />
          ) : (
            <EmailOriginalIframe emailId={email.id} bodyHtml={ext?.bodyHtml ?? ""} bodyPlain={ext?.bodyPlain || email.rawPlainText} cidMap={ext?.cidMap} locale={locale} />
          )}
        </div>
      </section>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={uiT(locale, "pane.dragHint")}
        onMouseDown={startDrag}
        className="w-px shrink-0 cursor-col-resize bg-neutral-200 hover:bg-neutral-400 dark:bg-neutral-800 dark:hover:bg-neutral-600"
      />
      <section className="flex min-h-0 min-w-0 flex-1 flex-col overflow-y-auto">
        <div className="shrink-0 space-y-1 border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
          {primaryItem !== undefined ? (
            <TagBadgeGroup rules={rules} ruleIds={[primaryItem.ruleId]} extraTags={getExtraTags(primaryItem)} maxVisible={3} locale={locale} />
          ) : null}
          {primaryItem?.noticeKey !== undefined ? (
            <p className="border border-neutral-200 px-1.5 py-0.5 text-[11px] text-neutral-600 dark:border-neutral-800 dark:text-neutral-300">{t(locale, primaryItem.noticeKey)}</p>
          ) : null}
          <p className={LABEL_CLASS}>{uiT(locale, "detail.summaryTitle")}</p>
          <p className="text-xs leading-5 text-neutral-800 dark:text-neutral-200">{summaryText}</p>
          {categoryLabel.trim().length > 0 ? (
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{categoryLabel}</p>
          ) : null}
          <p className={LABEL_CLASS}>{uiT(locale, "detail.fieldsTitle")}</p>
          {fields.length === 0 ? (
            <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "detail.noFields")}</p>
          ) : (
            <div className="flex flex-wrap gap-1">
              {fields.map((field) => (
                <VerifiedFieldPill key={field.key} fieldKey={field.key} label={field.label} value={field.value} status={field.status} locale={locale} />
              ))}
            </div>
          )}
          <ManualOverrideDrawer key={email.id} email={email} item={primaryItem} rules={rules} locale={locale} />
        </div>
        <div className="min-h-0 flex-1 px-2 py-1.5">
          <div className="flex flex-wrap items-center justify-between gap-1">
            <p className={LABEL_CLASS}>{uiT(locale, "detail.relatedTitle")}</p>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setRelatedMode("contact")} className={relatedMode === "contact" ? ACTIVE_CLASS : BUTTON_CLASS}>
                {uiT(locale, "detail.relatedByContact")}
              </button>
              <button type="button" onClick={() => setRelatedMode("rule")} className={relatedMode === "rule" ? ACTIVE_CLASS : BUTTON_CLASS}>
                {uiT(locale, "detail.relatedByRule")}
              </button>
            </div>
          </div>
          {related.length === 0 ? (
            <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "detail.relatedEmpty")}</p>
          ) : (
            <ul className="mt-1 divide-y divide-neutral-200 border-t border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
              {related.map((entry) => (
                <li key={entry.id}>
                  <button type="button" onClick={() => onSelectEmail(entry.id)} className="flex w-full flex-col items-start px-1 py-1 text-left hover:bg-neutral-50 dark:hover:bg-neutral-900">
                    <span className="w-full truncate text-[11px] font-medium text-neutral-900 dark:text-neutral-100">{entry.subject}</span>
                    <span className="w-full truncate text-[10px] text-neutral-500 dark:text-neutral-400">{entry.sender}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}