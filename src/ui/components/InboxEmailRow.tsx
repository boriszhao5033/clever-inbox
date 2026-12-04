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
  "shrink-0 rounded-sm border border-neutral-200 px-1 py-0.5 text-[10px] text-neutral-500 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900";

export function InboxEmailRow({ email, item, rules, locale, view, selected, onSelectEmail, onOpenClient }: InboxEmailRowProps) {
  const selectedClass = selected
    ? "border-l-2 border-l-neutral-900 bg-neutral-50 dark:border-l-neutral-100 dark:bg-neutral-900"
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
      className={`cursor-pointer border-b border-neutral-200 px-2 py-1.5 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900 ${selectedClass}`}
    >
      {view === "cleaned" ? (
        <>
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">{item?.title || email.subject}</p>
            {openButton}
          </div>
          {item !== undefined ? (
            <div className="mt-0.5 flex flex-wrap items-center gap-1">
              <TagBadgeGroup rules={rules} ruleIds={[item.ruleId]} extraTags={getExtraTags(item)} maxVisible={3} locale={locale} />
              {locked ? <span className="border border-amber-500 px-1 py-0.5 text-[10px] text-amber-700 dark:text-amber-300">{uiT(locale, "inbox.lockedBadge")}</span> : null}
            </div>
          ) : null}
          <p className="mt-0.5 line-clamp-1 text-[11px] text-neutral-600 dark:text-neutral-400">{item?.reason || item?.summary || ""}</p>
          <div className="mt-0.5 flex items-center justify-between gap-1 text-[10px] text-neutral-500 dark:text-neutral-400">
            <span className="truncate">{email.sender}</span>
            <span className="shrink-0">{formatShortDate(email.receivedAt, locale)}</span>
          </div>
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-1">
            <p className="truncate text-xs font-medium text-neutral-900 dark:text-neutral-100">{email.subject}</p>
            {openButton}
          </div>
          <p className="truncate text-[11px] text-neutral-600 dark:text-neutral-300">{email.sender}</p>
          <p className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
            {email.folderName} · {formatShortDate(email.receivedAt, locale)}
          </p>
          <p className="mt-0.5 line-clamp-2 text-[11px] text-neutral-500 dark:text-neutral-400">
            {email.rawPlainText.replace(/\s+/g, " ").trim().slice(0, 160)}
          </p>
        </>
      )}
    </div>
  );
}