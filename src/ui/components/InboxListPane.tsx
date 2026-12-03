import { useState } from "react";
import { uiT, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import { uiActions, useUiState } from "../state/uiStore";
import { TagBadgeGroup } from "./TagBadgeGroup";
import { formatShortDate, getExtraTags } from "./emailDetailHelpers";

export interface InboxListPaneProps {
  emails: readonly StoredEmail[];
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>;
  rules: readonly Rule[];
  selectedEmailId: string | null;
  activeAccount: string | null;
  onSelectAccount: (accountId: string | null) => void;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
  locale: LocaleCode;
}

type ViewMode = "cleaned" | "original";

const BUTTON_CLASS =
  "rounded-sm border border-neutral-200 px-1.5 py-0.5 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
const ACTIVE_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const OPEN_CLASS =
  "shrink-0 rounded-sm border border-neutral-200 px-1 py-0.5 text-[10px] text-neutral-500 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900";

interface EmailRowProps {
  email: StoredEmail;
  item: ExtractedItem | undefined;
  rules: readonly Rule[];
  locale: LocaleCode;
  view: ViewMode;
  selected: boolean;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
}

function EmailRow({ email, item, rules, locale, view, selected, onSelectEmail, onOpenClient }: EmailRowProps) {
  const selectedClass = selected
    ? "border-l-2 border-l-neutral-900 bg-neutral-50 dark:border-l-neutral-100 dark:bg-neutral-900"
    : "border-l-2 border-l-transparent";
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
  const locked = item !== undefined && item.ext["user_locked"] === true;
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

export function InboxListPane({
  emails,
  itemsByEmail,
  rules,
  selectedEmailId,
  activeAccount,
  onSelectAccount,
  onSelectEmail,
  onOpenClient,
  locale,
}: InboxListPaneProps) {
  const uiState = useUiState();
  const [search, setSearch] = useState("");
  const [view, setView] = useState<ViewMode>("cleaned");
  const [ignoredExpanded, setIgnoredExpanded] = useState(false);
  const accounts: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const email of emails) {
    if (seen.has(email.accountId)) continue;
    seen.add(email.accountId);
    accounts.push({ id: email.accountId, label: email.accountName || email.accountId });
  }
  const query = search.trim().toLowerCase();
  const filtered = emails.filter((email) => {
    if (activeAccount !== null && email.accountId !== activeAccount) return false;
    if (query.length === 0) return true;
    if (email.subject.toLowerCase().includes(query) || email.sender.toLowerCase().includes(query)) return true;
    return (itemsByEmail.get(email.id) ?? []).some(
      (item) => item.title.toLowerCase().includes(query) || item.summary.toLowerCase().includes(query),
    );
  });
  const normal = filtered.filter((email) => !email.isIgnored);
  const ignored = filtered.filter((email) => email.isIgnored);
  const showIgnored = uiState.ignoredDisplayMode === "collapsed" && ignored.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1 border-b border-neutral-200 p-1.5 dark:border-neutral-800">
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder={uiT(locale, "inbox.searchPlaceholder")}
          className="w-full rounded-sm border border-neutral-200 bg-white px-1.5 py-1 text-xs text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
        />
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => setView("cleaned")} className={view === "cleaned" ? ACTIVE_CLASS : BUTTON_CLASS}>
            {uiT(locale, "inbox.viewCleaned")}
          </button>
          <button type="button" onClick={() => setView("original")} className={view === "original" ? ACTIVE_CLASS : BUTTON_CLASS}>
            {uiT(locale, "inbox.viewOriginal")}
          </button>
          <span className="mx-1 h-3 w-px bg-neutral-200 dark:bg-neutral-800" />
          <button type="button" onClick={() => uiActions.setIgnoredDisplayMode("collapsed")} className={uiState.ignoredDisplayMode === "collapsed" ? ACTIVE_CLASS : BUTTON_CLASS}>
            {uiT(locale, "pref.ignoredCollapse")}
          </button>
          <button type="button" onClick={() => uiActions.setIgnoredDisplayMode("hidden")} className={uiState.ignoredDisplayMode === "hidden" ? ACTIVE_CLASS : BUTTON_CLASS}>
            {uiT(locale, "pref.ignoredHide")}
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => onSelectAccount(null)} className={activeAccount === null ? ACTIVE_CLASS : BUTTON_CLASS}>
            {uiT(locale, "inbox.allAccounts")}
          </button>
          {accounts.map((account) => (
            <button key={account.id} type="button" onClick={() => onSelectAccount(account.id)} className={activeAccount === account.id ? ACTIVE_CLASS : BUTTON_CLASS}>
              {account.label}
            </button>
          ))}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        {normal.map((email) => (
          <EmailRow
            key={email.id}
            email={email}
            item={(itemsByEmail.get(email.id) ?? [])[0]}
            rules={rules}
            locale={locale}
            view={view}
            selected={selectedEmailId === email.id}
            onSelectEmail={onSelectEmail}
            onOpenClient={onOpenClient}
          />
        ))}
        {normal.length === 0 && ignored.length === 0 ? (
          <p className="px-2 py-3 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "inbox.emptyFiltered")}</p>
        ) : null}
        {showIgnored ? (
          <div className="border-t border-neutral-200 dark:border-neutral-800">
            <button type="button" onClick={() => setIgnoredExpanded((value) => !value)} className="flex w-full items-center gap-1 px-2 py-1 text-left text-[11px] text-neutral-500 hover:bg-neutral-50 dark:text-neutral-400 dark:hover:bg-neutral-900">
              <span className="w-2 shrink-0">{ignoredExpanded ? "−" : "+"}</span>
              {uiT(locale, "inbox.ignoredGroup", { count: ignored.length })}
            </button>
            {ignoredExpanded
              ? ignored.map((email) => (
                  <EmailRow
                    key={email.id}
                    email={email}
                    item={(itemsByEmail.get(email.id) ?? [])[0]}
                    rules={rules}
                    locale={locale}
                    view={view}
                    selected={selectedEmailId === email.id}
                    onSelectEmail={onSelectEmail}
                    onOpenClient={onOpenClient}
                  />
                ))
              : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
