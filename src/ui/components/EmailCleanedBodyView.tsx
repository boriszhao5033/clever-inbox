import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { restoreLinksInText, uiT } from "../../index";
import type { EmailTranslationDisplayMode, EmailTranslationRecord, LocaleCode, StoredEmail } from "../../index";
import type { StoredEmailBodyExt } from "../services/emailBodyStore";
import { getCachedEmailTranslation, translateEmailContent } from "../services/emailTranslationService";
import { queries, store } from "../services/runtime";
import { SafeMarkdown } from "./SafeMarkdown";

export interface CleanedControlledTranslation {
  mode: EmailTranslationDisplayMode;
  record: EmailTranslationRecord | null;
}

export interface EmailCleanedBodyViewProps {
  email: StoredEmail;
  ext: StoredEmailBodyExt | undefined;
  locale: LocaleCode;
  controlledTranslation?: CleanedControlledTranslation;
}

type TranslationMode = EmailTranslationDisplayMode;
type TranslationStatus = "idle" | "loading" | "error";

const TARGET_LANGUAGES = ["zh-CN", "en-US", "ja-JP", "de-DE"] as const;
const LABEL_CLASS = "text-[11px] font-semibold uppercase tracking-wide text-[var(--ci-text-secondary)]";
const SEG_BASE = "ci-seg-btn";
const SEG_ACTIVE = "ci-seg-btn ci-seg-btn-active";

function formatSize(bytes: number): string {
  if (bytes < 1024) return bytes + " B";
  const kb = bytes / 1024;
  return kb < 1024 ? kb.toFixed(1) + " KB" : (kb / 1024).toFixed(1) + " MB";
}

function eventTimeRange(start: string, end: string): string {
  const from = start.trim();
  const to = end.trim();
  if (from.length === 0) return "";
  return to.length > 0 && to !== from ? from + " - " + to : from;
}

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

function resolveDefaultTarget(outputLanguage: string | undefined, text: string): string {
  const language = outputLanguage?.trim() || "en-US";
  const base = (language.split("-")[0] ?? "en").toLowerCase();
  if (base === "zh") return hasCjk(text) ? "en-US" : "zh-CN";
  if (base === "en") return hasCjk(text) ? "en-US" : "zh-CN";
  if (hasCjk(text) && base !== "ja") return "en-US";
  return language;
}

export function EmailCleanedBodyView({ email, ext, locale, controlledTranslation }: EmailCleanedBodyViewProps) {
  const controlled = controlledTranslation !== undefined;
  const telemetry = ext?.telemetry;
  const event = ext?.calendarEvent ?? null;
  const extAttachments = ext?.attachmentsMeta;
  const attachments = extAttachments !== undefined && extAttachments.length > 0 ? extAttachments : email.attachments;
  const markdown = restoreLinksInText(ext?.cleanViewMarkdown || email.cleanMarkdown, email.linkMap);
  const config = useLiveQuery(() => queries.getConfig(), []);
  const outputLanguage = config?.global.output_language;
  const [targetLanguage, setTargetLanguage] = useState<string>(() => resolveDefaultTarget(outputLanguage, markdown));
  const [mode, setMode] = useState<TranslationMode>("original");
  const [translation, setTranslation] = useState<EmailTranslationRecord | null>(null);
  const [status, setStatus] = useState<TranslationStatus>("idle");
  const [cached, setCached] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const controllerRef = useRef<AbortController | null>(null);
  const requestTokenRef = useRef(0);

  const contentKeyRef = useRef<string>(email.id + "::" + markdown);

  const effectiveMode: TranslationMode = controlled ? controlledTranslation.mode : mode;
  const effectiveTranslation: EmailTranslationRecord | null = controlled ? controlledTranslation.record : translation;

  useEffect(() => {
    const key = email.id + "::" + markdown;
    if (contentKeyRef.current === key) return;
    contentKeyRef.current = key;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setTargetLanguage(resolveDefaultTarget(outputLanguage, markdown));
    setError(null);
  }, [email.id, markdown, outputLanguage]);

  useEffect(() => {
    const next = resolveDefaultTarget(outputLanguage, markdown);
    setTargetLanguage((current) => (current === next ? current : next));
  }, [outputLanguage, markdown]);

  useEffect(() => {
    let cancelled = false;
    const token = requestTokenRef.current + 1;
    requestTokenRef.current = token;
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus("idle");
    setError(null);
    setTranslation(null);
    setCached(false);
    setMode("original");
    void (async () => {
      const cachedRecord = await getCachedEmailTranslation({ emailId: email.id, markdown, targetLanguage, store });
      if (cancelled || token !== requestTokenRef.current) return;
      if (cachedRecord !== undefined) {
        setTranslation(cachedRecord);
        setCached(true);
        setMode("translated");
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [email.id, markdown, targetLanguage]);

  useEffect(() => () => {
    controllerRef.current?.abort();
  }, []);

  async function runTranslation(): Promise<void> {
    if (translation !== null) {
      setMode(mode === "original" ? "translated" : mode);
      return;
    }
    const controller = new AbortController();
    controllerRef.current?.abort();
    controllerRef.current = controller;
    setStatus("loading");
    setError(null);
    try {
      const result = await translateEmailContent({
        store,
        emailId: email.id,
        markdown,
        targetLanguage,
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      setTranslation(result.record);
      setCached(result.cached);
      setMode("translated");
      setStatus("idle");
    } catch {
      if (controller.signal.aborted) return;
      setStatus("error");
      setError(uiT(locale, "detail.translateError"));
    } finally {
      if (controllerRef.current === controller) controllerRef.current = null;
    }
  }

  function cancelTranslation(): void {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setStatus("idle");
  }

  const showTelemetry = telemetry !== undefined
    && (telemetry.rawHtmlChars > 0 || telemetry.collapsedQuoteChars > 0 || telemetry.attachmentCount > 0);
  const statsText = telemetry === undefined
    ? ""
    : uiT(locale, "detail.cleanStats", {
      percent: Math.round(telemetry.strippedMarkupRatio * 100),
      tables: telemetry.tableCount,
      images: telemetry.imageCount,
      attachments: telemetry.attachmentCount,
    }) + (telemetry.collapsedQuoteChars > 0
      ? " · " + uiT(locale, "detail.cleanCollapsedQuotes", { chars: telemetry.collapsedQuoteChars })
      : "");
  const timeRange = event === null ? "" : eventTimeRange(event.dtStart, event.dtEnd);

  return (
    <div className="space-y-2">
      {controlled ? null : (
        <div className="flex flex-wrap items-center gap-1 border-b border-[var(--ci-border-subtle)] pb-1">
          <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
            {uiT(locale, "detail.translateTarget")}
            <select
              value={targetLanguage}
              onChange={(changeEvent) => setTargetLanguage(changeEvent.target.value)}
              disabled={status === "loading"}
              className="ci-input w-auto px-1 py-0.5 text-[11px]"
            >
              {TARGET_LANGUAGES.map((language) => <option key={language} value={language}>{language}</option>)}
            </select>
          </label>
          {status === "loading" ? (
            <>
              <span className="text-[11px] ci-text-muted">{uiT(locale, "detail.translating")}</span>
              <button type="button" data-testid="email-translate-cancel-btn" onClick={cancelTranslation} className="ci-btn ci-btn-danger ci-btn-xs">
                {uiT(locale, "detail.translateCancel")}
              </button>
            </>
          ) : translation === null ? (
            <button type="button" data-testid="email-translate-btn" onClick={() => void runTranslation()} className="ci-btn ci-btn-xs">
              {uiT(locale, "detail.translate")}
            </button>
          ) : (
            <>
              <div className="ci-seg-group" role="group" data-testid="email-translate-mode-group" aria-label={uiT(locale, "detail.translate")}>
                <button type="button" data-testid="translate-mode-original" onClick={() => setMode("original")} className={mode === "original" ? SEG_ACTIVE : SEG_BASE}>
                  {uiT(locale, "detail.translateModeOriginal")}
                </button>
                <button type="button" data-testid="translate-mode-translated" onClick={() => setMode("translated")} className={mode === "translated" ? SEG_ACTIVE : SEG_BASE}>
                  {uiT(locale, "detail.translateModeTranslated")}
                </button>
                <button type="button" data-testid="translate-mode-bilingual" onClick={() => setMode("bilingual")} className={mode === "bilingual" ? SEG_ACTIVE : SEG_BASE}>
                  {uiT(locale, "detail.translateModeBilingual")}
                </button>
              </div>
              {cached ? <span className="ci-badge-neutral px-1.5 py-0.5 text-[10px]">{uiT(locale, "detail.translateCached")}</span> : null}
            </>
          )}
          {error !== null ? <span className="text-[11px] text-[var(--ci-danger-text)]">{error}</span> : null}
        </div>
      )}
      {ext?.ingestionStatus === "encrypted" ? (
        <p role="status" className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]">
          {uiT(locale, "detail.encryptedNotice")}
        </p>
      ) : null}
      {ext?.ingestionStatus === "partial_error" ? (
        <p role="status" className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]">
          {uiT(locale, "detail.partialNotice")}
        </p>
      ) : null}
      {event !== null ? (
        <div className="border border-[var(--ci-border-default)] p-2 dark:border-[var(--ci-border-default)]">
          <p className={LABEL_CLASS}>{uiT(locale, "detail.calendarTitle")}</p>
          <p className="text-xs font-medium text-[var(--ci-text-primary)]">{event.summary}</p>
          <dl className="mt-1 space-y-0.5 text-[11px] text-[var(--ci-text-secondary)]">
            {timeRange.length > 0 ? (
              <div className="flex gap-1">
                <dt className="shrink-0 font-medium">{uiT(locale, "detail.calendarTime")}</dt>
                <dd className="min-w-0 break-words">{timeRange}</dd>
              </div>
            ) : null}
            {event.location.trim().length > 0 ? (
              <div className="flex gap-1">
                <dt className="shrink-0 font-medium">{uiT(locale, "detail.calendarLocation")}</dt>
                <dd className="min-w-0 break-words">{event.location}</dd>
              </div>
            ) : null}
            {event.organizer.trim().length > 0 ? (
              <div className="flex gap-1">
                <dt className="shrink-0 font-medium">{uiT(locale, "detail.calendarOrganizer")}</dt>
                <dd className="min-w-0 break-words">{event.organizer}</dd>
              </div>
            ) : null}
          </dl>
        </div>
      ) : null}
      {showTelemetry ? (
        <p className="border-t border-[var(--ci-border-default)] pt-1 text-[10px] text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">{statsText}</p>
      ) : null}
      {effectiveMode === "original" || effectiveTranslation === null ? (
        <SafeMarkdown content={markdown} />
      ) : effectiveMode === "translated" ? (
        <SafeMarkdown content={effectiveTranslation.translatedMarkdown} />
      ) : (
        <div data-testid="email-bilingual-view" className="space-y-2">
          {effectiveTranslation.segments.map((segment, index) => (
            <div key={index} className="space-y-1">
              <div className="border border-[var(--ci-border-subtle)] bg-[var(--ci-bg-elevated)] px-2 py-1">
                <SafeMarkdown content={segment.source} />
              </div>
              <div className="border-l-2 border-[var(--accent-border)] pl-2">
                <SafeMarkdown content={segment.translated} />
              </div>
            </div>
          ))}
        </div>
      )}
      {attachments.length > 0 ? (
        <div className="border-t border-[var(--ci-border-default)] pt-1 dark:border-[var(--ci-border-default)]">
          <p className={LABEL_CLASS}>{uiT(locale, "detail.attachments", { count: attachments.length })}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {attachments.map((attachment, index) => (
              <span key={attachment.name + "-" + index} className="flex max-w-full items-center gap-1 rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">
                <span className="min-w-0 truncate">{attachment.name}</span>
                <span className="shrink-0 text-[var(--ci-text-muted)] dark:text-[var(--ci-text-muted)]">{formatSize(attachment.size)}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}