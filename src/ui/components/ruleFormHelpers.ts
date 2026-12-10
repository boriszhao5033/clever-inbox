import {
  uiT,
  type CustomField,
  type DisplayMode,
  type ExtractedItem,
  type LocaleCode,
  type Rule,
  type RulePriority,
  type StoredEmail,
} from "../../index";

export const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

export const SWATCHES = [
  "#2563EB",
  "#059669",
  "#D97706",
  "#DC2626",
  "#7C3AED",
  "#0891B2",
  "#525252",
  "#171717",
] as const;

export interface MailFilterState {
  keyword: string;
  sender: string;
  account: string;
  category: string;
  priority: string;
  includeIgnored: boolean;
}

export interface MergedMailRow {
  email: StoredEmail;
  items: ExtractedItem[];
  title: string;
}

export const EMPTY_MAIL_FILTERS: MailFilterState = {
  keyword: "",
  sender: "",
  account: "",
  category: "",
  priority: "",
  includeIgnored: false,
};

export function safeColor(value: string | undefined): string {
  const color = value?.trim() ?? "";
  return HEX_COLOR.test(color) ? color : "#737373";
}

export function slugifyKey(label: string): string {
  const normalized = label
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
  return normalized.length > 0 ? normalized : "field";
}

export function priorityLabel(locale: LocaleCode, priority: RulePriority): string {
  if (priority === "high") return uiT(locale, "override.priorityHigh");
  if (priority === "medium") return uiT(locale, "override.priorityMedium");
  return uiT(locale, "override.priorityLow");
}

export function displayModeLabel(locale: LocaleCode, mode: DisplayMode): string {
  if (mode === "alert_card") return uiT(locale, "rules.modeAlert");
  if (mode === "compact_list") return uiT(locale, "rules.modeCompact");
  return uiT(locale, "rules.modeTable");
}

export function formatDateTime(timestamp: number, locale: LocaleCode): string {
  const date = new Date(timestamp);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleString(locale);
}

function fieldText(fields: Record<string, unknown>): string {
  return Object.values(fields)
    .map((value) => (typeof value === "string" ? value : String(value)))
    .join(" ");
}

function itemText(item: ExtractedItem): string {
  return `${item.title} ${item.summary} ${fieldText(item.fields)}`;
}

function categoryMatches(items: readonly ExtractedItem[], category: string): boolean {
  if (category === "__unmatched__") return items.some((item) => item.ruleId === null);
  return items.some((item) => item.ruleId === category);
}

function priorityMatches(
  items: readonly ExtractedItem[],
  rules: readonly Rule[],
  priority: string,
  overridePriority: RulePriority | undefined,
): boolean {
  return items.some((item) => {
    const rule = rules.find((candidate) => candidate.id === item.ruleId);
    return (overridePriority ?? rule?.priority) === priority;
  });
}

export function matchesMailFilters(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  filters: MailFilterState,
  rules: readonly Rule[],
  overridePriority: RulePriority | undefined,
): boolean {
  if (!filters.includeIgnored && email.isIgnored) return false;
  if (filters.sender.length > 0 && !email.sender.toLowerCase().includes(filters.sender.toLowerCase())) return false;
  if (filters.account.length > 0 && email.accountId !== filters.account) return false;
  if (filters.keyword.length > 0) {
    const haystack = [email.subject, email.rawPlainText, ...items.map(itemText)].join(" ").toLowerCase();
    if (!haystack.includes(filters.keyword.toLowerCase())) return false;
  }
  if (filters.category.length > 0 && !categoryMatches(items, filters.category)) return false;
  if (filters.priority.length > 0 && !priorityMatches(items, rules, filters.priority, overridePriority)) return false;
  return true;
}

export function cloneFields(fields: readonly CustomField[]): CustomField[] {
  return fields.map((field) => ({ ...field }));
}

export function matchesTagQuery(tag: string, query: string): boolean {
  const trimmed = query.trim().toLowerCase();
  return trimmed.length === 0 || tag.toLowerCase().includes(trimmed);
}

export function emailMatchesTag(
  emailId: string,
  selectedTag: string,
  emailIdsByTag: ReadonlyMap<string, ReadonlySet<string>>,
): boolean {
  if (selectedTag.length === 0) return true;
  return emailIdsByTag.get(selectedTag)?.has(emailId) === true;
}