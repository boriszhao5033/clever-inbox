import type { ExtractedItem, LocaleCode, Rule, StoredEmail, VerifyStatus } from "../../index";

const SPLIT_KEY = "ci.pane.detailSplit";
const MIN_SPLIT = 28;
const MAX_SPLIT = 72;
const DEFAULT_SPLIT = 50;

export function clampSplit(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_SPLIT;
  return Math.max(MIN_SPLIT, Math.min(MAX_SPLIT, value));
}

export function readSplitPercent(): number {
  try {
    if (typeof localStorage === "undefined") return DEFAULT_SPLIT;
    const raw = localStorage.getItem(SPLIT_KEY);
    if (raw === null) return DEFAULT_SPLIT;
    return clampSplit(Number(raw));
  } catch {
    return DEFAULT_SPLIT;
  }
}

export function saveSplitPercent(value: number): void {
  try {
    localStorage.setItem(SPLIT_KEY, String(clampSplit(value)));
  } catch {
    return;
  }
}

export function getExtraTags(item: ExtractedItem): string[] {
  const value = item.ext["extra_tags"];
  const list: readonly unknown[] = Array.isArray(value) ? value : [];
  return list.filter((tag): tag is string => typeof tag === "string" && tag.trim().length > 0);
}

export function fieldValueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

export function normalizeAddress(sender: string): string {
  const bracketed = sender.match(/<([^>]+)>/);
  const raw = (bracketed?.[1] ?? sender).trim().toLowerCase();
  return raw.includes("@") ? raw : sender.trim().toLowerCase();
}

export function relatedByContact(current: StoredEmail, allEmails: readonly StoredEmail[]): StoredEmail[] {
  const target = normalizeAddress(current.sender);
  if (target.length === 0) return [];
  return allEmails.filter((email) => email.id !== current.id && normalizeAddress(email.sender) === target);
}

export function relatedByRule(
  current: StoredEmail,
  allEmails: readonly StoredEmail[],
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>,
): StoredEmail[] {
  const ruleIds = new Set<string>();
  for (const item of itemsByEmail.get(current.id) ?? []) {
    if (item.ruleId !== null) ruleIds.add(item.ruleId);
  }
  if (ruleIds.size === 0) return [];
  return allEmails.filter((email) => {
    if (email.id === current.id) return false;
    return (itemsByEmail.get(email.id) ?? []).some((item) => item.ruleId !== null && ruleIds.has(item.ruleId));
  });
}

export interface ResolvedField {
  key: string;
  label: string;
  value: unknown;
  status: VerifyStatus | undefined;
}

export function resolveFields(item: ExtractedItem, rules: readonly Rule[]): ResolvedField[] {
  const rule = item.ruleId === null ? undefined : rules.find((entry) => entry.id === item.ruleId);
  return Object.entries(item.fields).map(([key, value]) => {
    const custom = rule?.custom_fields.find((field) => field.key === key);
    return { key, label: custom?.label ?? key, value, status: item.verifyMap[key] };
  });
}

export function formatMessageDate(timestamp: number, locale: LocaleCode): string {
  return new Date(timestamp).toLocaleString(locale, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatShortDate(timestamp: number, locale: LocaleCode): string {
  return new Date(timestamp).toLocaleDateString(locale, { month: "short", day: "numeric" });
}
