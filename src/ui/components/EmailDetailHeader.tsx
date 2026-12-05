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
  "rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const ACTIVE_CLASS =
  "rounded-sm border border-[var(--ci-border-focus)] bg-[var(--ci-cta-bg)] px-1.5 py-0.5 text-[11px] text-[var(--ci-cta-text)] ci-active";
const STOP_CLASS =
  "flex items-center gap-1 rounded-sm border border-[var(--ci-danger-border)]/70 px-1.5 py-0.5 text-[11px] text-[var(--ci-danger-text)] hover:bg-[var(--ci-danger-bg)] text-[var(--ci-danger-text)] ";
const BANNER_CLASS =
  "mt-1 flex items-start justify-between gap-2 border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] px-1.5 py-1 text-[11px] text-[var(--ci-danger-text)]   ";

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
    <div className="shrink-0 border-b border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
      <h2 className="truncate text-sm font-semibold text-[var(--ci-text-primary)]">{email.subject}</h2>
      <p className="mt-0.5 truncate text-[11px] text-[var(--ci-text-muted)]">{email.sender}</p>
      <p className="truncate text-[10px] text-[var(--ci-text-muted)]">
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
        <div className="mt-1 border-t border-[var(--ci-border-default)] pt-1 dark:border-[var(--ci-border-default)]">
          <p className="text-[10px] font-semibold uppercase tracking-wide text-[var(--ci-text-muted)]">{uiT(locale, "detail.visionNote")}</p>
          <p className="mt-0.5 whitespace-pre-wrap text-[11px] text-[var(--ci-text-secondary)]">{email.visionTranscription}</p>
        </div>
      ) : null}
    </div>
  );
}