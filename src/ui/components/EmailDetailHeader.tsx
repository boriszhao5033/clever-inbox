import { useEffect, useRef, useState } from "react";
import { CircleStop, Loader, RotateCcw } from "lucide-react";
import { uiT, type LocaleCode, type StoredEmail } from "../../index";
import { engine, forceReprocessEmail, stopActiveJob, useJobState } from "../services/runtime";
import { formatMessageDate } from "./emailDetailHelpers";

export type DetailTab = "cleaned" | "raw";

export interface EmailDetailHeaderProps {
  email: StoredEmail;
  locale: LocaleCode;
  tab: DetailTab;
  onTabChange: (tab: DetailTab) => void;
  onOpenClient: (email: StoredEmail) => void;
}

const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const ACTIVE_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const STOP_CLASS =
  "flex items-center gap-1 rounded-sm border border-red-500/70 px-1.5 py-0.5 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";
const BANNER_CLASS =
  "mt-1 flex items-start justify-between gap-2 border border-red-500 bg-red-50 px-1.5 py-1 text-[11px] text-red-700 dark:border-red-500 dark:bg-red-950 dark:text-red-200";

export function EmailDetailHeader({ email, locale, tab, onTabChange, onOpenClient }: EmailDetailHeaderProps) {
  const jobState = useJobState();
  const [reprocessing, setReprocessing] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const activeIdRef = useRef(email.id);

  useEffect(() => {
    activeIdRef.current = email.id;
    setErrorMessage(null);
    setReprocessing(false);
  }, [email.id]);

  async function toggleIgnore(): Promise<void> {
    try {
      await engine.setIgnored({ emailIds: [email.id] }, !email.isIgnored);
    } catch {
      return;
    }
  }

  async function handleReprocess(): Promise<void> {
    if (reprocessing) return;
    setReprocessing(true);
    setErrorMessage(null);
    try {
      const result = await forceReprocessEmail(email.id, locale);
      if (activeIdRef.current !== email.id) return;
      if (!result.ok) {
        setErrorMessage(result.errorMessage ?? uiT(locale, "detail.reprocessFailed", { reason: uiT(locale, "status.reasonIncomplete") }));
      }
    } catch (error) {
      if (activeIdRef.current !== email.id) return;
      const reason = error instanceof Error && error.message.trim().length > 0 ? error.message : uiT(locale, "status.error");
      setErrorMessage(uiT(locale, "detail.reprocessFailed", { reason }));
    } finally {
      if (activeIdRef.current === email.id) setReprocessing(false);
    }
  }

  return (
    <div className="shrink-0 border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
      <h2 className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">{email.subject}</h2>
      <p className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">{email.sender}</p>
      <p className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
        {email.accountName} · {email.folderName} · {formatMessageDate(email.receivedAt, locale)}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <button type="button" onClick={() => onTabChange("cleaned")} className={tab === "cleaned" ? ACTIVE_CLASS : BUTTON_CLASS}>
          {uiT(locale, "detail.cleanedTab")}
        </button>
        <button type="button" onClick={() => onTabChange("raw")} className={tab === "raw" ? ACTIVE_CLASS : BUTTON_CLASS}>
          {uiT(locale, "detail.rawTab")}
        </button>
        <button type="button" onClick={() => onOpenClient(email)} className={BUTTON_CLASS}>
          {uiT(locale, "inbox.openInClient")}
        </button>
        <button
          type="button"
          disabled={reprocessing || jobState.running}
          onClick={() => void handleReprocess()}
          className={`flex items-center gap-1 ${BUTTON_CLASS}`}
        >
          {reprocessing ? <Loader size={11} className="animate-spin" /> : <RotateCcw size={11} />}
          {uiT(locale, reprocessing ? "detail.reprocessing" : "detail.reprocess")}
        </button>
        <button type="button" onClick={() => void toggleIgnore()} className={BUTTON_CLASS}>
          {uiT(locale, email.isIgnored ? "detail.unignoreMail" : "detail.ignoreMail")}
        </button>
        {jobState.running ? (
          <button type="button" onClick={stopActiveJob} className={STOP_CLASS}>
            <CircleStop size={11} />
            {uiT(locale, "top.stop")}
          </button>
        ) : null}
      </div>
      {errorMessage !== null ? (
        <div className={BANNER_CLASS} role="alert">
          <span className="min-w-0 break-words">{errorMessage}</span>
          <button
            type="button"
            onClick={() => setErrorMessage(null)}
            aria-label={uiT(locale, "common.close")}
            title={uiT(locale, "common.close")}
            className="shrink-0 px-1 text-sm leading-none"
          >
            ×
          </button>
        </div>
      ) : null}
      {email.visionTranscription ? (
        <div className="mt-1 border-t border-neutral-200 pt-1 dark:border-neutral-800">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">{uiT(locale, "detail.visionNote")}</p>
          <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-neutral-700 dark:text-neutral-300">{email.visionTranscription}</p>
        </div>
      ) : null}
    </div>
  );
}