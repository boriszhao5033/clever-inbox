import { useEffect, useMemo, useRef, useState, type UIEvent } from "react";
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

export const INBOX_PAGE_CHUNK_SIZE = 50;

const BUTTON_CLASS = "ci-seg-btn";
const ACTIVE_CLASS = "ci-seg-btn ci-seg-btn-active";
const SENTINEL_CLASS = "flex items-center justify-center border-b border-[var(--ci-border-default)] px-2 py-1.5";

interface InboxPageState {
  key: string;
  normalVisible: number;
  ignoredVisible: number;
}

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
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const normalSentinelRef = useRef<HTMLDivElement | null>(null);
  const ignoredSentinelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    uiActions.setViewportContext({
      active_filters: {
        ...viewportFilters(filters),
        searchQuery: search.trim().length > 0 ? search.trim() : null,
        keyword: null,
        category: null,
        selectedTag: null,
        includeIgnored: null,
        account: null,
        priority: null,
      },
    });
  }, [filters, search]);

  const accounts = useMemo(() => {
    const result: { id: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const email of emails) {
      if (seen.has(email.accountId)) continue;
      seen.add(email.accountId);
      result.push({ id: email.accountId, label: email.accountName || email.accountId });
    }
    return result;
  }, [emails]);

  const filtered = useMemo(
    () => filterAndRankEmails(emails, itemsByEmail, rules, { activeAccount, searchQuery: search, filters }),
    [emails, itemsByEmail, rules, activeAccount, search, filters],
  );
  const normal = useMemo(() => filtered.filter((email) => !email.isIgnored), [filtered]);
  const ignored = useMemo(() => filtered.filter((email) => email.isIgnored), [filtered]);
  const showIgnored = uiState.ignoredDisplayMode === "collapsed" && ignored.length > 0;

  const paginationKey = useMemo(
    () => JSON.stringify({ activeAccount, search, view, filters }),
    [activeAccount, search, view, filters],
  );
  const [pageState, setPageState] = useState<InboxPageState>(() => ({
    key: paginationKey,
    normalVisible: INBOX_PAGE_CHUNK_SIZE,
    ignoredVisible: INBOX_PAGE_CHUNK_SIZE,
  }));
  const visibleCount = pageState.key === paginationKey ? pageState.normalVisible : INBOX_PAGE_CHUNK_SIZE;
  const ignoredVisibleCount = pageState.key === paginationKey ? pageState.ignoredVisible : INBOX_PAGE_CHUNK_SIZE;

  useEffect(() => {
    setPageState((previous) => previous.key === paginationKey
      ? previous
      : { key: paginationKey, normalVisible: INBOX_PAGE_CHUNK_SIZE, ignoredVisible: INBOX_PAGE_CHUNK_SIZE });
    const container = scrollContainerRef.current;
    if (container !== null) container.scrollTop = 0;
  }, [paginationKey]);

  function loadMoreNormal(): void {
    setPageState((previous) => {
      const base = previous.key === paginationKey ? previous.normalVisible : INBOX_PAGE_CHUNK_SIZE;
      return {
        key: paginationKey,
        normalVisible: Math.min(normal.length, base + INBOX_PAGE_CHUNK_SIZE),
        ignoredVisible: previous.key === paginationKey ? previous.ignoredVisible : INBOX_PAGE_CHUNK_SIZE,
      };
    });
  }

  function loadMoreIgnored(): void {
    setPageState((previous) => {
      const base = previous.key === paginationKey ? previous.ignoredVisible : INBOX_PAGE_CHUNK_SIZE;
      return {
        key: paginationKey,
        normalVisible: previous.key === paginationKey ? previous.normalVisible : INBOX_PAGE_CHUNK_SIZE,
        ignoredVisible: Math.min(ignored.length, base + INBOX_PAGE_CHUNK_SIZE),
      };
    });
  }

  function handleScroll(event: UIEvent<HTMLDivElement>): void {
    const container = event.currentTarget;
    if (container.scrollHeight - container.scrollTop - container.clientHeight > 200) return;
    if (visibleCount < normal.length) loadMoreNormal();
    if (showIgnored && ignoredExpanded && ignoredVisibleCount < ignored.length) loadMoreIgnored();
  }

  useEffect(() => {
    const sentinel = normalSentinelRef.current;
    const root = scrollContainerRef.current;
    if (sentinel === null || root === null || typeof IntersectionObserver === "undefined") return;
    if (visibleCount >= normal.length) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreNormal();
    }, { root, rootMargin: "0px 0px 200px 0px", threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [normal.length, visibleCount, paginationKey]);

  useEffect(() => {
    const sentinel = ignoredSentinelRef.current;
    const root = scrollContainerRef.current;
    if (sentinel === null || root === null || typeof IntersectionObserver === "undefined") return;
    if (ignoredVisibleCount >= ignored.length) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreIgnored();
    }, { root, rootMargin: "0px 0px 200px 0px", threshold: 0 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [ignored.length, ignoredVisibleCount, showIgnored, ignoredExpanded, paginationKey]);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-1 border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] p-1.5">
        <div className="flex items-center gap-1">
          <input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={uiT(locale, "inbox.searchPlaceholder")}
            className="min-w-0 flex-1 rounded-sm border border-[var(--ci-border-default)] ci-input px-1.5 py-1 text-xs"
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
          <span className="mx-1 h-3 w-px bg-[var(--ci-border-default)]" />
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
      <div
        ref={scrollContainerRef}
        data-testid="inbox-scroll-container"
        onScroll={handleScroll}
        className="min-h-0 flex-1 overflow-y-auto"
      >
        {normal.slice(0, visibleCount).map((email) => (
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
        {visibleCount < normal.length ? (
          <div ref={normalSentinelRef} data-testid="inbox-scroll-sentinel" className={SENTINEL_CLASS}>
            <button type="button" data-testid="inbox-load-more" onClick={loadMoreNormal} className={BUTTON_CLASS}>
              {uiT(locale, "inbox.showMore", { shown: visibleCount, total: normal.length })}
            </button>
          </div>
        ) : null}
        {normal.length === 0 && ignored.length === 0 ? (
          <p className="px-2 py-3 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "inbox.emptyFiltered")}</p>
        ) : null}
        {showIgnored ? (
          <div className="border-t border-[var(--ci-border-default)]">
            <button type="button" onClick={() => setIgnoredExpanded((value) => !value)} className="flex w-full items-center gap-1 px-2 py-1 text-left text-[11px] text-[var(--ci-text-muted)] hover:bg-[var(--ci-bg-hover)] dark:text-[var(--ci-text-muted)] ">
              <span className="w-2 shrink-0">{ignoredExpanded ? "−" : "+"}</span>
              {uiT(locale, "inbox.ignoredGroup", { count: ignored.length })}
            </button>
            {ignoredExpanded
              ? ignored.slice(0, ignoredVisibleCount).map((email) => (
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
            {ignoredExpanded && ignoredVisibleCount < ignored.length ? (
              <div ref={ignoredSentinelRef} data-testid="inbox-scroll-sentinel-ignored" className={SENTINEL_CLASS}>
                <button type="button" data-testid="inbox-load-more-ignored" onClick={loadMoreIgnored} className={BUTTON_CLASS}>
                  {uiT(locale, "inbox.showMore", { shown: ignoredVisibleCount, total: ignored.length })}
                </button>
              </div>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
