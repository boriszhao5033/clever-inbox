import { useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { CircleStop, RotateCcw } from "lucide-react";
import { restoreLinksInText, t, uiT, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import { engine, runRerunJob, stopActiveJob, useJobState } from "../services/runtime";
import { ManualOverrideDrawer } from "./ManualOverrideDrawer";
import { SafeMarkdown } from "./SafeMarkdown";
import { TagBadgeGroup } from "./TagBadgeGroup";
import { VerifiedFieldPill } from "./VerifiedFieldPill";
import {
  clampSplit,
  formatMessageDate,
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

type DetailTab = "cleaned" | "raw";
type RelatedMode = "contact" | "rule";

const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const ACTIVE_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const STOP_CLASS =
  "flex items-center gap-1 rounded-sm border border-red-500/70 px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";
const LABEL_CLASS = "text-[11px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300";

export function EmailDetailSplitPane(props: EmailDetailSplitPaneProps) {
  const { email, allEmails, itemsByEmail, rules, locale, onSelectEmail, onOpenClient } = props;
  const jobState = useJobState();
  const [split, setSplit] = useState(readSplitPercent);
  const [tab, setTab] = useState<DetailTab>("cleaned");
  const [relatedMode, setRelatedMode] = useState<RelatedMode>("contact");
  const containerRef = useRef<HTMLDivElement | null>(null);
  const draggingRef = useRef(false);

  useEffect(() => {
    saveSplitPercent(split);
  }, [split]);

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

  const emailId = email.id;
  const emailIsIgnored = email.isIgnored;
  const primaryItem: ExtractedItem | undefined = (itemsByEmail.get(email.id) ?? [])[0];
  const related = relatedMode === "contact" ? relatedByContact(email, allEmails) : relatedByRule(email, allEmails, itemsByEmail);
  const fields = primaryItem === undefined ? [] : resolveFields(primaryItem, rules);

  function startDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    draggingRef.current = true;
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  async function toggleIgnore(): Promise<void> {
    try {
      await engine.setIgnored({ emailIds: [emailId] }, !emailIsIgnored);
    } catch {
      return;
    }
  }

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1">
      <section style={{ width: `${split}%` }} className="flex min-h-0 shrink-0 flex-col">
        <div className="shrink-0 border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
          <h2 className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">{email.subject}</h2>
          <p className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">{email.sender}</p>
          <p className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
            {email.accountName} · {email.folderName} · {formatMessageDate(email.receivedAt, locale)}
          </p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => setTab("cleaned")} className={tab === "cleaned" ? ACTIVE_CLASS : BUTTON_CLASS}>
              {uiT(locale, "detail.cleanedTab")}
            </button>
            <button type="button" onClick={() => setTab("raw")} className={tab === "raw" ? ACTIVE_CLASS : BUTTON_CLASS}>
              {uiT(locale, "detail.rawTab")}
            </button>
            <button type="button" onClick={() => onOpenClient(email)} className={BUTTON_CLASS}>
              {uiT(locale, "inbox.openInClient")}
            </button>
            <button type="button" onClick={() => void toggleIgnore()} className={BUTTON_CLASS}>
              {uiT(locale, email.isIgnored ? "detail.unignoreMail" : "detail.ignoreMail")}
            </button>
            {jobState.running ? (
              <button type="button" onClick={stopActiveJob} className={STOP_CLASS}>
                <CircleStop size={11} />
                {uiT(locale, "top.stop")}
              </button>
            ) : (
              <button type="button" onClick={() => void runRerunJob([email.id])} className={`flex items-center gap-1 ${BUTTON_CLASS}`}>
                <RotateCcw size={11} />
                {uiT(locale, "detail.rerunOne")}
              </button>
            )}
          </div>
        </div>
        {email.visionTranscription ? (
          <div className="shrink-0 border-b border-neutral-200 px-2 py-1 dark:border-neutral-800">
            <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">{uiT(locale, "detail.visionNote")}</p>
            <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-neutral-700 dark:text-neutral-300">{email.visionTranscription}</p>
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
          {tab === "cleaned" ? (
            <SafeMarkdown content={restoreLinksInText(email.cleanMarkdown, email.linkMap)} />
          ) : (
            <pre className="whitespace-pre-wrap break-words text-xs leading-5 text-neutral-700 dark:text-neutral-300">{email.rawPlainText}</pre>
          )}
          {email.attachments.length > 0 ? (
            <div className="mt-2 border-t border-neutral-200 pt-1 dark:border-neutral-800">
              <p className={LABEL_CLASS}>{uiT(locale, "detail.attachments", { count: email.attachments.length })}</p>
              <ul className="mt-0.5 list-disc pl-4 text-[11px] text-neutral-600 dark:text-neutral-400">
                {email.attachments.map((attachment, index) => (
                  <li key={`${attachment.name}-${index}`} className="truncate">{attachment.name}</li>
                ))}
              </ul>
            </div>
          ) : null}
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
          <p className="text-xs leading-5 text-neutral-800 dark:text-neutral-200">{primaryItem?.summary || ""}</p>
          {primaryItem?.reason ? <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{primaryItem.reason}</p> : null}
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


