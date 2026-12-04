import { useEffect, useState } from "react";
import { uiT, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";
import {
  EMPTY_INBOX_FILTERS, countActiveInboxFilters, filterAndRankEmails, type InboxFilterState,
} from "../services/emailSearch";
import { uiActions, useUiState } from "../state/uiStore";
import { InboxEmailRow, type ViewMode } from "./InboxEmailRow";
import { InboxFilterDrawer } from "./InboxFilterDrawer";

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

const BUTTON_CLASS =
  "rounded-sm border border-neutral-200 px-1.5 py-0.5 text-[11px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
const ACTIVE_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-1.5 py-0.5 text-[11px] text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";

function viewportFilters(filters: InboxFilterState): Record<string, string | boolean | null> {
  return {
    ruleIds: filters.ruleIds.length > 0 ? filters.ruleIds.join(",") : null,
    priorities: filters.priorities.length > 0 ? filters.priorities.join(",") : null,
    sender: filters.senderQuery.trim().length > 0 ? filters.senderQuery.trim() : null,
    dateFrom: filters.dateFrom.length > 0 ? filters.dateFrom : null,
    dateTo: filters.dateTo.length > 0 ? filters.dateTo : null,
    hasAttachments: filters.hasAttachments ? true : null,
    onlyLocked: filters.onlyLocked ? true : null,
  };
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
  const [filterOpen, setFilterOpen] = useState(false);
  const [filters, setFilters] = useState<InboxFilterState>(EMPTY_INBOX_FILTERS);
  const activeCount = countActiveInboxFilters(filters);

  useEffect(() => {
    uiActions.setViewportContext({ active_filters: viewportFilters(filters) });
  }, [filters]);

  const accounts: { id: string; label: string }[] = [];
  const seen = new Set<string>();
  for (const email of emails) {
    if (seen.has(email.accountId)) continue;
    seen.add(email.accountId);
    accounts.push({ id: email.accountId, label: email.accountName || email.accountId });
  }
  const filtered = filterAndRankEmails(emails, itemsByEmail, rules, { activeAccount, searchQuery: search, filters });
  const normal = filtered.filter((email) => !email.isIgnored);
  const ignored = filtered.filter((email) => email.isIgnored);
  const showIgnored = uiState.ignoredDisplayMode === "collapsed" && ignored.length > 0;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1 border-b border-neutral-200 p-1.5 dark:border-neutral-800">
        <div className="flex items-center gap-1">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={uiT(locale, "inbox.searchPlaceholder")}
            className="min-w-0 flex-1 rounded-sm border border-neutral-200 bg-white px-1.5 py-1 text-xs text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100"
          />
          <button
            type="button"
            onClick={() => setFilterOpen((value) => !value)}
            aria-expanded={filterOpen}
            className={activeCount > 0 || filterOpen ? ACTIVE_CLASS : BUTTON_CLASS}
          >
            {activeCount > 0 ? uiT(locale, "inbox.filtersActive", { count: activeCount }) : uiT(locale, "inbox.filters")}
          </button>
          {activeCount > 0 ? (
            <button type="button" onClick={() => setFilters({ ...EMPTY_INBOX_FILTERS })} className={BUTTON_CLASS}>
              {uiT(locale, "inbox.clearFilters")}
            </button>
          ) : null}
        </div>
        {filterOpen ? <InboxFilterDrawer rules={rules} filters={filters} onChange={setFilters} locale={locale} /> : null}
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
          <InboxEmailRow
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
                  <InboxEmailRow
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