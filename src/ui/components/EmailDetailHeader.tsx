import { useEffect, useRef, useState } from "react";
import { CircleStop, Loader, RotateCcw } from "lucide-react";
import { uiT, type EmailTranslationDisplayMode, type LocaleCode, type StoredEmail } from "../../index";
import { engine, forceReprocessEmail, stopActiveJob, useJobState } from "../services/runtime";
import { formatMessageDate } from "./emailDetailHelpers";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";

export type DetailTab = "cleaned" | "raw";

export interface DetailTranslationControls {
  mode: EmailTranslationDisplayMode;
  onModeChange: (mode: EmailTranslationDisplayMode) => void;
  targetLanguage: string;
  onTargetLanguageChange: (lang: string) => void;
  status: "idle" | "loading" | "error";
  cached: boolean;
  hasTranslation: boolean;
  errorMessage: string | null;
  onRetranslate: () => void;
  onCancel: () => void;
}

export interface EmailDetailHeaderProps {
  email: StoredEmail;
  locale: LocaleCode;
  tab: DetailTab;
  onTabChange: (tab: DetailTab) => void;
  onOpenClient: (email: StoredEmail) => void;
  onCreateChain?: (email: StoredEmail) => void;
  onClose?: () => void;
  translationControls?: DetailTranslationControls;
}

const SEG_BASE = "ci-seg-btn";
const BUTTON_CLASS = "ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50";
const ACTIVE_CLASS = "ci-seg-btn ci-seg-btn-active";
const STOP_CLASS = "ci-btn ci-btn-danger ci-btn-xs";
const BANNER_CLASS =
  "mt-1 flex items-start justify-between gap-2 border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] px-1.5 py-1 text-[11px] text-[var(--ci-danger-text)]   ";

const TRANSLATE_LANGUAGES: ReadonlyArray<{ value: string; label: string }> = [
  { value: "zh-CN", label: "\u4e2d\u6587" },
  { value: "en-US", label: "English" },
  { value: "ja-JP", label: "\u65e5\u672c\u8a9e" },
  { value: "de-DE", label: "Deutsch" },
];

export function EmailDetailHeader({ email, locale, tab, onTabChange, onOpenClient, onCreateChain, onClose, translationControls }: EmailDetailHeaderProps) {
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
      await forceRefreshWorkspace();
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

  const showRetranslate = translationControls !== undefined
    && translationControls.status !== "loading"
    && (translationControls.hasTranslation || translationControls.status === "error" || translationControls.mode !== "original");

  return (
    <div className="shrink-0 border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-2 py-1.5">
      <div className="flex items-center gap-2">
        <h2 className="min-w-0 flex-1 truncate text-sm font-semibold text-[var(--ci-text-primary)]">{email.subject}</h2>
        {onClose !== undefined ? (
          <button
            type="button"
            data-testid="detail-close-btn"
            aria-label={uiT(locale, "detail.closeMail")}
            title={uiT(locale, "detail.closeMail")}
            onClick={onClose}
            className="ci-btn ci-btn-icon shrink-0 text-sm leading-none"
          >
            ×
          </button>
        ) : null}
      </div>
      <p className="mt-0.5 truncate text-[11px] text-[var(--ci-text-muted)]">{email.sender}</p>
      <p className="truncate text-[10px] text-[var(--ci-text-muted)]">
        {email.accountName} · {email.folderName} · {formatMessageDate(email.receivedAt, locale)}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-1">
        <div className="ci-seg-group" role="group">
          <button type="button" onClick={() => onTabChange("cleaned")} className={tab === "cleaned" ? ACTIVE_CLASS : SEG_BASE}>
            {uiT(locale, "detail.cleanedTab")}
          </button>
          <button type="button" onClick={() => onTabChange("raw")} className={tab === "raw" ? ACTIVE_CLASS : SEG_BASE}>
            {uiT(locale, "detail.rawTab")}
          </button>
        </div>
        {translationControls !== undefined ? (
          <div className="flex flex-wrap items-center gap-1">
            <div className="ci-seg-group" role="group" data-testid="email-translate-mode-group" aria-label={uiT(locale, "detail.translate")}>
              <button type="button" data-testid="translate-mode-original" onClick={() => translationControls.onModeChange("original")} className={translationControls.mode === "original" ? ACTIVE_CLASS : SEG_BASE}>
                {uiT(locale, "detail.translateModeOriginal")}
              </button>
              <button type="button" data-testid="translate-mode-translated" onClick={() => translationControls.onModeChange("translated")} className={translationControls.mode === "translated" ? ACTIVE_CLASS : SEG_BASE}>
                {uiT(locale, "detail.translateModeTranslated")}
              </button>
              <button type="button" data-testid="translate-mode-bilingual" onClick={() => translationControls.onModeChange("bilingual")} className={translationControls.mode === "bilingual" ? ACTIVE_CLASS : SEG_BASE}>
                {uiT(locale, "detail.translateModeBilingual")}
              </button>
            </div>
            <select
              data-testid="email-translate-target-select"
              value={translationControls.targetLanguage}
              onChange={(changeEvent) => translationControls.onTargetLanguageChange(changeEvent.target.value)}
              disabled={translationControls.status === "loading"}
              className="ci-input w-auto px-1 py-0.5 text-[11px]"
            >
              {TRANSLATE_LANGUAGES.map((language) => (
                <option key={language.value} value={language.value}>{language.label}</option>
              ))}
            </select>
            {translationControls.status === "loading" ? (
              <>
                <span className="text-[11px] ci-text-muted">{uiT(locale, "detail.translating")}</span>
                <button type="button" data-testid="email-translate-cancel-btn" onClick={translationControls.onCancel} className="ci-btn ci-btn-danger ci-btn-xs">
                  {uiT(locale, "detail.translateCancel")}
                </button>
              </>
            ) : null}
            {translationControls.status !== "loading" && translationControls.cached && translationControls.hasTranslation ? (
              <span data-testid="email-translate-cached-badge" className="ci-badge-neutral px-1.5 py-0.5 text-[10px]">{uiT(locale, "detail.translateCached")}</span>
            ) : null}
            {showRetranslate ? (
              <button type="button" data-testid="email-retranslate-btn" onClick={translationControls.onRetranslate} className="ci-btn ci-btn-xs">
                {uiT(locale, "detail.retranslate")}
              </button>
            ) : null}
            {translationControls.errorMessage !== null ? (
              <span className="text-[11px] text-[var(--ci-danger-text)]">{translationControls.errorMessage}</span>
            ) : null}
          </div>
        ) : null}
        <button type="button" onClick={() => onOpenClient(email)} className={BUTTON_CLASS}>
          {uiT(locale, "inbox.openInClient")}
        </button>
        <button
          type="button"
          disabled={reprocessing || jobState.running}
          onClick={() => void handleReprocess()}
          className={BUTTON_CLASS}
        >
          {reprocessing ? <Loader size={11} className="animate-spin" /> : <RotateCcw size={11} />}
          {uiT(locale, reprocessing ? "detail.reprocessing" : "detail.reprocess")}
        </button>
        <button
          type="button"
          data-testid="detail-create-chain-btn"
          className={BUTTON_CLASS}
          onClick={() => {
            if (onCreateChain !== undefined) { onCreateChain(email); return; }
            if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("ci:create-chain-from-email", { detail: { emailId: email.id } }));
          }}
        >
          {uiT(locale, "chains.createFromEmail")}
        </button>
        <button type="button" onClick={() => void toggleIgnore()} className={BUTTON_CLASS}>
          {uiT(locale, email.isIgnored ? "detail.unignoreMail" : "detail.ignoreMail")}
        </button>
        {jobState.running ? (
          <button type="button" onClick={() => stopActiveJob()} className={STOP_CLASS}>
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