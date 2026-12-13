import type { ExtractedItem, Rule, StoredEmail } from "../../index";
import { EMPTY_MAIL_FILTERS, matchesMailFilters, type MailFilterState } from "../components/ruleFormHelpers";
import { getUiSnapshot } from "../state/uiStore";
import { EMPTY_INBOX_FILTERS, filterAndRankEmails, type InboxFilterState } from "./emailSearch";

export interface ResolveCurrentFilterOptions {
  emails?: readonly StoredEmail[];
  items?: readonly ExtractedItem[];
  rules?: readonly Rule[];
  includeIgnoredOverride?: boolean;
}

export interface CurrentFilterSummary {
  currentPage: string;
  matchedCount: number;
  totalCount: number;
  searchQuery: string | null;
  selectedTag: string | null;
  hasActiveFilter: boolean;
  labels: string[];
}

export interface CurrentFilterResult {
  matchedEmails: StoredEmail[];
  hasActiveFilter: boolean;
  summary: CurrentFilterSummary;
}

const NON_NARROWING_TOKENS: ReadonlySet<string> = new Set<string>([
  "", "all", "*", "a" + "ny", "none", "null", "default",
  "全部", "全部账户", "全部邮件", "全部分类", "全部重要度",
  "all accounts", "all mail", "all emails", "all rules", "all categories", "all priorities",
].map((token) => token.toLowerCase()));

const NARROWING_STRING_KEYS: ReadonlySet<string> = new Set<string>([
  "searchQuery", "keyword", "selectedTag", "sender", "dateFrom", "dateTo", "category", "priority", "account",
]);
const NARROWING_LIST_KEYS: ReadonlySet<string> = new Set<string>(["ruleIds", "priorities"]);
const NARROWING_BOOLEAN_KEYS: ReadonlySet<string> = new Set<string>([
  "hasAttachments", "onlyLocked", "onlyIgnored", "includeIgnored",
]);

function isNonNarrowingToken(token: string): boolean {
  return NON_NARROWING_TOKENS.has(token.trim().toLowerCase());
}

export function hasNarrowingUiFilter(
  activeFilters: Record<string, string | boolean | null | undefined> | null | undefined,
): boolean {
  if (activeFilters === null || activeFilters === undefined) return false;
  const entries = Object.entries(activeFilters);
  if (entries.length === 0) return false;
  for (const [key, value] of entries) {
    if (typeof value === "string") {
      if (NARROWING_STRING_KEYS.has(key)) {
        const trimmed = value.trim();
        if (trimmed.length > 0 && !isNonNarrowingToken(trimmed)) return true;
      } else if (NARROWING_LIST_KEYS.has(key)) {
        const tokens = value.split(",").map((part) => part.trim()).filter((part) => part.length > 0 && !isNonNarrowingToken(part));
        if (tokens.length >= 1) return true;
      }
    } else if (value === true && NARROWING_BOOLEAN_KEYS.has(key)) {
      return true;
    }
  }
  return false;
}

function textOf(value: string | boolean | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

function splitList(value: string | boolean | null | undefined): string[] {
  const raw = textOf(value);
  if (raw.length === 0) return [];
  return raw.split(",").map((part) => part.trim()).filter((part) => part.length > 0);
}

function groupItems(items: readonly ExtractedItem[]): Map<string, ExtractedItem[]> {
  const map = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = map.get(item.emailId);
    if (bucket === undefined) map.set(item.emailId, [item]);
    else bucket.push(item);
  }
  return map;
}

function collectEmailTags(items: readonly ExtractedItem[], rules: readonly Rule[]): string[] {
  const tags = new Set<string>();
  for (const item of items) {
    const raw = item.ext["extra_tags"];
    if (Array.isArray(raw)) {
      for (const entry of raw) if (typeof entry === "string" && entry.trim().length > 0) tags.add(entry.trim());
    }
    if (typeof item.ruleId === "string") {
      const rule = rules.find((candidate) => candidate.id === item.ruleId);
      if (rule !== undefined && rule.name.trim().length > 0) tags.add(rule.name.trim());
    }
  }
  return [...tags];
}

function emailHasTag(tags: readonly string[], selectedTag: string): boolean {
  if (selectedTag.length === 0) return true;
  const wanted = selectedTag.toLowerCase();
  return tags.some((tag) => tag.toLowerCase() === wanted);
}

function hasRuleModeKeys(filters: Record<string, string | boolean | null>): boolean {
  return textOf(filters["keyword"]).length > 0
    || textOf(filters["category"]).length > 0
    || textOf(filters["selectedTag"]).length > 0
    || filters["includeIgnored"] === true;
}

export function resolveCurrentFilteredEmails(opts?: ResolveCurrentFilterOptions): CurrentFilterResult {
  const emails = opts?.emails ?? [];
  const items = opts?.items ?? [];
  const rules = opts?.rules ?? [];
  const viewport = getUiSnapshot().viewportContext;
  const filters = viewport.active_filters;
  const itemsByEmail = groupItems(items);
  const ruleMode = viewport.current_page === "rules" || hasRuleModeKeys(filters);
  const hasActiveFilter = hasNarrowingUiFilter(filters);

  if (ruleMode) {
    const mailFilters: MailFilterState = {
      ...EMPTY_MAIL_FILTERS,
      keyword: textOf(filters["keyword"]),
      sender: textOf(filters["sender"]),
      account: textOf(filters["account"]),
      category: textOf(filters["category"]),
      priority: textOf(filters["priority"]),
      includeIgnored: filters["includeIgnored"] === true,
    };
    const selectedTag = textOf(filters["selectedTag"]);
    const matchedEmails = emails.filter((email) => {
      const own = itemsByEmail.get(email.id) ?? [];
      if (!matchesMailFilters(email, own, mailFilters, rules, undefined)) return false;
      return emailHasTag(collectEmailTags(own, rules), selectedTag);
    });
    const labels = [
      mailFilters.keyword.length > 0 ? `keyword:${mailFilters.keyword}` : "",
      mailFilters.category.length > 0 ? `category:${mailFilters.category}` : "",
      mailFilters.priority.length > 0 ? `priority:${mailFilters.priority}` : "",
      selectedTag.length > 0 ? `tag:${selectedTag}` : "",
    ].filter((label) => label.length > 0);
    return {
      matchedEmails,
      hasActiveFilter,
      summary: {
        currentPage: viewport.current_page,
        matchedCount: matchedEmails.length,
        totalCount: emails.length,
        searchQuery: mailFilters.keyword.length > 0 ? mailFilters.keyword : null,
        selectedTag: selectedTag.length > 0 ? selectedTag : null,
        hasActiveFilter,
        labels,
      },
    };
  }

  const searchQuery = textOf(filters["searchQuery"]);
  const inboxFilters: InboxFilterState = {
    ...EMPTY_INBOX_FILTERS,
    ruleIds: splitList(filters["ruleIds"]),
    priorities: splitList(filters["priorities"]) as InboxFilterState["priorities"],
    senderQuery: textOf(filters["sender"]),
    dateFrom: textOf(filters["dateFrom"]),
    dateTo: textOf(filters["dateTo"]),
    hasAttachments: filters["hasAttachments"] === true,
    onlyLocked: filters["onlyLocked"] === true,
  };
  const includeIgnored = opts?.includeIgnoredOverride === true;
  const ranked = filterAndRankEmails(emails, itemsByEmail, rules, {
    activeAccount: viewport.active_account,
    searchQuery,
    filters: inboxFilters,
  });
  const matchedEmails = includeIgnored ? ranked : ranked.filter((email) => !email.isIgnored);
  const labels = [
    searchQuery.length > 0 ? `search:${searchQuery}` : "",
    inboxFilters.ruleIds.length > 0 ? `ruleIds:${inboxFilters.ruleIds.join(",")}` : "",
    inboxFilters.priorities.length > 0 ? `priorities:${inboxFilters.priorities.join(",")}` : "",
    inboxFilters.senderQuery.length > 0 ? `sender:${inboxFilters.senderQuery}` : "",
  ].filter((label) => label.length > 0);
  return {
    matchedEmails,
    hasActiveFilter,
    summary: {
      currentPage: viewport.current_page,
      matchedCount: matchedEmails.length,
      totalCount: emails.length,
      searchQuery: searchQuery.length > 0 ? searchQuery : null,
      selectedTag: null,
      hasActiveFilter,
      labels,
    },
  };
}