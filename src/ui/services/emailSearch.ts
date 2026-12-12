import type { ExtractedItem, LocaleCode, Rule, RulePriority, StoredEmail } from "../../index";
import { neutralizeFenceMarkers, uiT, wrapUntrustedEmail } from "../../index";
import { fieldValueText, getExtraTags } from "../components/emailDetailHelpers";
import { queries } from "./runtime";

export interface InboxFilterState {
  ruleIds: string[]; priorities: RulePriority[]; senderQuery: string;
  dateFrom: string; dateTo: string; hasAttachments: boolean; onlyLocked: boolean;
}
export const EMPTY_INBOX_FILTERS: InboxFilterState = {
  ruleIds: [], priorities: [], senderQuery: "", dateFrom: "", dateTo: "", hasAttachments: false, onlyLocked: false,
};
const UNMATCHED = "__unmatched__";
const TOKEN_RE = /[a-z0-9\u4e00-\u9fff]+/gi;
const CJK_RE = /[\u4e00-\u9fff]/;

function tokenize(text: string): string[] { return text.toLowerCase().match(TOKEN_RE) ?? []; }
function isSubsequence(needle: string, haystack: string): boolean {
  if (needle.length === 0) return true;
  let index = 0;
  for (const char of haystack) { if (char === needle[index]) index += 1; if (index >= needle.length) return true; }
  return false;
}
function scoreField(field: string, token: string): number {
  if (field.length === 0) return 0;
  const lower = field.toLowerCase();
  if (lower.includes(token)) return token.length >= 3 ? 3 : 2;
  if (CJK_RE.test(token) || token.length < 3) return 0;
  return isSubsequence(token, lower) ? 1 : 0;
}

interface WeightedField { text: string; weight: number; }
const SEARCH_PREVIEW_MAX_CHARS = 200;
function baseFields(email: StoredEmail): WeightedField[] {
  return [
    { text: email.subject, weight: 4 }, { text: email.sender, weight: 4 },
    { text: email.accountName, weight: 2 }, { text: email.folderName, weight: 2 },
    { text: email.cleanMarkdown.slice(0, SEARCH_PREVIEW_MAX_CHARS), weight: 1 },
    { text: email.rawPlainText.slice(0, SEARCH_PREVIEW_MAX_CHARS), weight: 1 },
    ...email.attachments.map((attachment) => ({ text: attachment.name, weight: 2 })),
  ];
}
function itemFields(items: readonly ExtractedItem[], rules: readonly Rule[]): WeightedField[] {
  const fields: WeightedField[] = [];
  for (const item of items) {
    fields.push({ text: item.title, weight: 3 }, { text: item.summary, weight: 2 }, { text: item.reason, weight: 2 });
    for (const value of Object.values(item.fields)) fields.push({ text: fieldValueText(value), weight: 1 });
    for (const tag of getExtraTags(item)) fields.push({ text: tag, weight: 2 });
    const rule = item.ruleId === null ? undefined : rules.find((entry) => entry.id === item.ruleId);
    if (rule !== undefined) fields.push({ text: rule.name, weight: 3 });
  }
  return fields;
}

export function fuzzyMatchEmail(email: StoredEmail, items: readonly ExtractedItem[], rules: readonly Rule[], query: string): number {
  const tokens = tokenize(query);
  if (tokens.length === 0) return 1;
  const fields = [...baseFields(email), ...itemFields(items, rules)];
  let total = 0;
  for (const token of tokens) {
    let best = 0;
    for (const field of fields) { const score = scoreField(field.text, token) * field.weight; if (score > best) best = score; }
    if (best === 0) return 0;
    total += best;
  }
  return total;
}

function itemPriority(item: ExtractedItem, rules: readonly Rule[]): RulePriority {
  const rule = item.ruleId === null ? undefined : rules.find((entry) => entry.id === item.ruleId);
  if (rule !== undefined) return rule.priority;
  return item.importanceScore >= 8 ? "high" : item.importanceScore >= 5 ? "medium" : "low";
}
function matchesRuleFilter(items: readonly ExtractedItem[], ruleIds: readonly string[]): boolean {
  if (ruleIds.length === 0) return true;
  const wanted = new Set(ruleIds);
  if (items.length === 0) return wanted.has(UNMATCHED);
  return items.some((item) => wanted.has(item.ruleId === null ? UNMATCHED : item.ruleId));
}
function matchesFilters(email: StoredEmail, items: readonly ExtractedItem[], rules: readonly Rule[], filters: InboxFilterState): boolean {
  if (!matchesRuleFilter(items, filters.ruleIds)) return false;
  if (filters.priorities.length > 0 && !items.some((item) => filters.priorities.includes(itemPriority(item, rules)))) return false;
  const senderQuery = filters.senderQuery.trim().toLowerCase();
  if (senderQuery.length > 0 && !email.sender.toLowerCase().includes(senderQuery)) return false;
  const from = filters.dateFrom.length > 0 ? new Date(filters.dateFrom + "T00:00:00").getTime() : null;
  const to = filters.dateTo.length > 0 ? new Date(filters.dateTo + "T23:59:59.999").getTime() : null;
  if (from !== null && Number.isFinite(from) && email.receivedAt < from) return false;
  if (to !== null && Number.isFinite(to) && email.receivedAt > to) return false;
  if (filters.hasAttachments && email.attachments.length === 0) return false;
  if (filters.onlyLocked && !items.some((item) => item.ext["user_locked"] === true)) return false;
  return true;
}

export interface InboxFilterOptions { activeAccount: string | null; searchQuery: string; filters: InboxFilterState; }
export function filterAndRankEmails(emails: readonly StoredEmail[], itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>, rules: readonly Rule[], opts: InboxFilterOptions): StoredEmail[] {
  const query = opts.searchQuery.trim();
  if (query.length === 0 && countActiveInboxFilters(opts.filters) === 0) {
    const fast: StoredEmail[] = [];
    for (const email of emails) {
      if (opts.activeAccount !== null && email.accountId !== opts.activeAccount) continue;
      fast.push(email);
    }
    fast.sort((left, right) => right.receivedAt - left.receivedAt);
    return fast;
  }
  const scored: { email: StoredEmail; score: number }[] = [];
  for (const email of emails) {
    if (opts.activeAccount !== null && email.accountId !== opts.activeAccount) continue;
    const items = itemsByEmail.get(email.id) ?? [];
    if (!matchesFilters(email, items, rules, opts.filters)) continue;
    const score = query.length === 0 ? 1 : fuzzyMatchEmail(email, items, rules, query);
    if (score > 0) scored.push({ email, score });
  }
  scored.sort((left, right) => right.score - left.score || right.email.receivedAt - left.email.receivedAt);
  return scored.map((entry) => entry.email);
}
export function countActiveInboxFilters(filters: InboxFilterState): number {
  return [
    filters.ruleIds.length > 0, filters.priorities.length > 0, filters.senderQuery.trim().length > 0,
    filters.dateFrom.length > 0, filters.dateTo.length > 0, filters.hasAttachments, filters.onlyLocked,
  ].filter(Boolean).length;
}

function asString(value: unknown): string { return typeof value === "string" ? value : ""; }
function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0) : [];
}
function asPriorityArray(value: unknown): RulePriority[] {
  return asStringArray(value).filter((entry): entry is RulePriority => entry === "high" || entry === "medium" || entry === "low");
}
function asBoolean(value: unknown): boolean { return value === true; }
function clampLimit(value: unknown): number {
  const parsed = typeof value === "number" ? Math.floor(value) : 8;
  return Number.isFinite(parsed) ? Math.min(20, Math.max(1, parsed)) : 8;
}
function safeExcerpt(text: string): string {
  return text.replace(/UNTRUSTED_EMAIL_[0-9a-z]*/gi, " ").replace(/[\u0000-\u001f]/g, " ").replace(/\s+/g, " ").trim().slice(0, 220);
}

export async function runLocalEmailSearchTool(args: Record<string, unknown>, locale: LocaleCode): Promise<{ content: string; count: number }> {
  const [emails, items, config] = await Promise.all([
    queries.listEmails({ filters: { excludeIgnored: false } }),
    queries.listItems({ filters: { excludeIgnored: false } }),
    queries.getConfig(),
  ]);
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) { const list = itemsByEmail.get(item.emailId); if (list === undefined) itemsByEmail.set(item.emailId, [item]); else list.push(item); }
  const legacyRuleId = asString(args["ruleId"]);
  const ruleIds = [...new Set([...(legacyRuleId.length > 0 ? [legacyRuleId] : []), ...asStringArray(args["ruleIds"])])];
  const accountId = asString(args["accountId"]);
  const filters: InboxFilterState = {
    ...EMPTY_INBOX_FILTERS,
    ruleIds,
    priorities: asPriorityArray(args["priorities"]),
    senderQuery: asString(args["sender"]),
    dateFrom: asString(args["fromDate"] ?? args["dateFrom"]),
    dateTo: asString(args["toDate"] ?? args["dateTo"]),
    hasAttachments: asBoolean(args["hasAttachments"]),
    onlyLocked: asBoolean(args["onlyLocked"]),
  };
  const matched = filterAndRankEmails(emails, itemsByEmail, config.rules, {
    activeAccount: accountId.length > 0 ? accountId : null,
    searchQuery: asString(args["query"]),
    filters,
  });
  const limit = clampLimit(args["limit"]);
  const results = matched.slice(0, limit);
  const summary = {
    totalMatched: matched.length,
    previewCount: results.length,
    hasMore: matched.length > results.length,
    filterEcho: {
      query: asString(args["query"]) || null,
      ruleIds,
      priorities: filters.priorities,
      sender: filters.senderQuery || null,
      dateFrom: filters.dateFrom || null,
      dateTo: filters.dateTo || null,
      hasAttachments: filters.hasAttachments,
      onlyLocked: filters.onlyLocked,
      accountId: accountId.length > 0 ? accountId : null,
      limit,
    },
  };
  const summaryLine = "Summary: " + JSON.stringify(summary);
  const truncationWarning = summary.hasMore
    ? "\nWARNING: Preview truncated. For bulk cleanup/governance/repair, NEVER pass preview emailIds; pass filter parameters directly!"
    : "";
  if (results.length === 0) return { content: `${summaryLine}${truncationWarning}\n${uiT(locale, "tool.searchEmailsEmpty")}`, count: 0 };
  const lines = results.map((email, index) => {
    const primary = (itemsByEmail.get(email.id) ?? [])[0];
    const excerpt = safeExcerpt(primary?.summary || primary?.reason || email.cleanMarkdown || email.rawPlainText);
    return `${index + 1}. ${neutralizeFenceMarkers(email.subject)} — ${neutralizeFenceMarkers(email.sender)} (${new Date(email.receivedAt).toLocaleDateString(locale)})\n   ${neutralizeFenceMarkers(excerpt)}`;
  });
  return { content: `${summaryLine}${truncationWarning}\n${uiT(locale, "tool.searchEmailsHeader", { count: results.length })}\n${wrapUntrustedEmail(lines.join("\n"))}`, count: results.length };
}
