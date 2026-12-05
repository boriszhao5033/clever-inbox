import { uiT, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import { TagBadgeGroup } from "./TagBadgeGroup";
import { formatShortDate, getExtraTags } from "./emailDetailHelpers";

export type ViewMode = "cleaned" | "original";

export interface InboxEmailRowProps {
  email: StoredEmail;
  item: ExtractedItem | undefined;
  rules: readonly Rule[];
  locale: LocaleCode;
  view: ViewMode;
  selected: boolean;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
}

const OPEN_CLASS =
  "shrink-0 rounded-sm border border-[var(--ci-border-default)] px-1 py-0.5 text-[10px] text-[var(--ci-text-muted)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)] ";

export function InboxEmailRow({ email, item, rules, locale, view, selected, onSelectEmail, onOpenClient }: InboxEmailRowProps) {
  const selectedClass = selected
    ? "border-l-2 border-l-[var(--ci-accent-indicator)] bg-[var(--ci-bg-elevated)]  dark:bg-[var(--ci-bg-elevated)]"
    : "border-l-2 border-l-transparent";
  const locked = item !== undefined && item.ext["user_locked"] === true;
  const openButton = (
    <button
      type="button"
      onClick={(event) => {
        event.stopPropagation();
        onOpenClient(email);
      }}
      className={OPEN_CLASS}
    >
      {uiT(locale, "inbox.openInClient")}
    </button>
  );
  return (
    <div
      role="button"
      tabIndex={0}
      onClick={() => onSelectEmail(email.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelectEmail(email.id);
        }
      }}
      className={`cursor-pointer border-b border-[var(--ci-border-default)] px-2 py-1.5 hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)]  ${selectedClass}`}
    >
      {view === "cleaned" ? (
        <>
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-xs font-medium text-[var(--ci-text-primary)]">{item?.title || email.subject}</p>
            {openButton}
          </div>
          {item !== undefined ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              <TagBadgeGroup rules={rules} ruleIds={[item.ruleId]} extraTags={getExtraTags(item)} maxVisible={3} locale={locale} />
              {locked ? <span className="border border-[var(--ci-warn-border)] px-1 py-0.5 text-[10px] text-[var(--ci-warn-text)] ">{uiT(locale, "inbox.lockedBadge")}</span> : null}
            </div>
          ) : null}
          <p className="mt-0.5 line-clamp-1 text-[11px] text-[var(--ci-text-secondary)]">{item?.reason || item?.summary || ""}</p>
          <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-[var(--ci-text-muted)]">
            <span className="truncate">{email.sender}</span>
            <span className="shrink-0">{formatShortDate(email.receivedAt, locale)}</span>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-xs font-medium text-[var(--ci-text-primary)]">{email.subject}</p>
            {openButton}
          </div>
          <p className="truncate text-[11px] text-[var(--ci-text-secondary)]">{email.sender}</p>
          <p className="truncate text-[10px] text-[var(--ci-text-muted)]">
            {email.folderName} · {formatShortDate(email.receivedAt, locale)}
          </p>
          <p className="mt-0.5 line-clamp-2 text-[11px] text-[var(--ci-text-muted)]">
            {email.rawPlainText.replace(/\s+/g, " ").trim().slice(0, 160)}
          </p>
        </>
      )}
    </div>
  );
}