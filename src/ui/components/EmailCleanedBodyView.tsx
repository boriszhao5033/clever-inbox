import { restoreLinksInText, uiT } from "../../index";
import type { LocaleCode, StoredEmail } from "../../index";
import type { StoredEmailBodyExt } from "../services/emailBodyStore";
import { SafeMarkdown } from "./SafeMarkdown";

export interface EmailCleanedBodyViewProps {
  email: StoredEmail;
  ext: StoredEmailBodyExt | undefined;
  locale: LocaleCode;
}

const LABEL_CLASS = "text-[11px] font-semibold uppercase tracking-wide text-[var(--ci-text-secondary)]";

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

function eventTimeRange(start: string, end: string): string {
  const from = start.trim();
  const to = end.trim();
  if (from.length === 0) return "";
  return to.length > 0 && to !== from ? `${from} - ${to}` : from;
}

export function EmailCleanedBodyView({ email, ext, locale }: EmailCleanedBodyViewProps) {
  const telemetry = ext?.telemetry;
  const event = ext?.calendarEvent ?? null;
  const extAttachments = ext?.attachmentsMeta;
  const attachments = extAttachments !== undefined && extAttachments.length > 0 ? extAttachments : email.attachments;
  const markdown = restoreLinksInText(ext?.cleanViewMarkdown || email.cleanMarkdown, email.linkMap);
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
      ? ` · ${uiT(locale, "detail.cleanCollapsedQuotes", { chars: telemetry.collapsedQuoteChars })}`
      : "");
  const timeRange = event === null ? "" : eventTimeRange(event.dtStart, event.dtEnd);

  return (
    <div className="space-y-2">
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
      <SafeMarkdown content={markdown} />
      {attachments.length > 0 ? (
        <div className="border-t border-[var(--ci-border-default)] pt-1 dark:border-[var(--ci-border-default)]">
          <p className={LABEL_CLASS}>{uiT(locale, "detail.attachments", { count: attachments.length })}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            {attachments.map((attachment, index) => (
              <span key={`${attachment.name}-${index}`} className="flex max-w-full items-center gap-1 rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">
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