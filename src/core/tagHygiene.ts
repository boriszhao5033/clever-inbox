import type { ExtractedItem } from "../types/email";
import type { CleverInboxStore } from "./store";

// 25-tag default ceiling (configurable 10..60); single-tag length capped at 64.
export const MAX_TAGS_PER_EMAIL = 25;
export const MAX_AI_TAGS_PER_RUN = 10;
export const MAX_TAG_LENGTH = 64;

const INVISIBLE = /[\u0000-\u001F\u007F\u200B-\u200D\uFEFF\uFFFD]/g;
const LEADING_JUNK = /^[\s"'`,]+/;
const TRAILING_JUNK = /[\s"'`,]+$/;
const STRUCTURAL = /[{}[\]<>]/;
const BASE64_DUMP = /^[A-Za-z0-9+/=_-]+$/;
const LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

const COURSE_CODE_TAG = /^[A-Za-z]{4}\d{4}$/;
const SHORT_NUMBERED_TAG = /^[A-Za-z]+[-_ ]\d{1,3}$/;
const DATE_TAG_PATTERNS: readonly RegExp[] = [
  /\b\d{4}[-/.]\d{1,2}(?:[-/.]\d{1,2})?\b/,
  /\b\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}\b/,
  /\d{1,2}\s*月\s*\d{1,2}\s*日/,
  /\d{4}\s*年(?:\s*\d{1,2}\s*月)?/,
  /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\.?\s+\d{1,4}\b/i,
];
const AMOUNT_TAG_PATTERNS: readonly RegExp[] = [
  /[¥€£$]\s?\d/,
  /\b(?:AUD|USD|CNY|EUR|GBP|HKD|CAD|JPY)\s?\d/i,
  /\d+(?:\.\d{1,2})?\s*(?:元|澳元|美元|欧元|英镑|dollars?|bucks?)/i,
];
const ORDER_OR_CODE_TAG = /^(?:#\d+|\d{4,})$|\b(?:INV|ORD|REF|ORDER|BILL|TXN)\b[-_ #:]*\d/i;
const SENTENCE_PUNCTUATION = /[。！？；，、：]/;

function containsDatePseudoTag(tag: string): boolean {
  return DATE_TAG_PATTERNS.some((pattern) => pattern.test(tag));
}

function containsAmountPseudoTag(tag: string): boolean {
  return AMOUNT_TAG_PATTERNS.some((pattern) => pattern.test(tag));
}

export function sanitizeSingleTag(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  let tag = raw.replace(INVISIBLE, " ");
  tag = tag.replace(/\s+/g, " ");
  tag = tag.trim();
  tag = tag.replace(LEADING_JUNK, "").replace(TRAILING_JUNK, "");
  tag = tag.trim();
  if (tag.length === 0 || tag.length > MAX_TAG_LENGTH) return null;
  if (STRUCTURAL.test(tag)) return null;
  if (!tag.includes(" ") && tag.length > 32 && BASE64_DUMP.test(tag)) return null;
  if (tag.length >= 5) {
    let alnum = 0;
    for (const char of tag) {
      if (LETTER_OR_DIGIT.test(char)) alnum += 1;
    }
    if ((tag.length - alnum) / tag.length > 0.6) return null;
  }
  if (SENTENCE_PUNCTUATION.test(tag)) return null;
  if (containsDatePseudoTag(tag) || containsAmountPseudoTag(tag) || ORDER_OR_CODE_TAG.test(tag)) return null;
  if (COURSE_CODE_TAG.test(tag) || SHORT_NUMBERED_TAG.test(tag)) return tag;
  const cjkCount = (tag.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (cjkCount > 12) return null;
  const tokens = tag.split(" ").filter((token) => token.length > 0);
  if (tokens.length > 5 && tag.length > 28) return null;
  return tag;
}
export function sanitizeEmailTags(
  rawTags: unknown,
  opts?: { reservedKeys?: Iterable<string>; maxTags?: number },
): string[] {
  const seen = new Set<string>();
  if (opts?.reservedKeys !== undefined) {
    for (const key of opts.reservedKeys) {
      if (typeof key !== "string") continue;
      const normalized = key.trim().toLowerCase();
      if (normalized.length > 0) seen.add(normalized);
    }
  }
  const budget = Math.max(0, (opts?.maxTags ?? MAX_TAGS_PER_EMAIL) - seen.size);
  if (budget === 0) return [];
  const candidates: unknown[] = [];
  if (Array.isArray(rawTags)) candidates.push(...rawTags);
  else if (typeof rawTags === "string") candidates.push(...rawTags.split(/[\n\r,]+/));
  else return [];
  const result: string[] = [];
  for (const candidate of candidates) {
    if (result.length >= budget) break;
    const cleaned = sanitizeSingleTag(candidate);
    if (cleaned === null) continue;
    const key = cleaned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(cleaned);
  }
  return result;
}

const AI_MAX_TAG_LENGTH = 24;
const AI_MAX_TAG_TOKENS = 4;

function tagCanonicalKey(tag: string): string {
  return tag.toLowerCase().replace(/[-_\s]+/g, "");
}

function tagTokenCount(tag: string): number {
  return tag.split(" ").filter((token) => token.length > 0).length;
}

function buildCanonicalTagIndex(tags?: Iterable<string>): Map<string, string> {
  const index = new Map<string, string>();
  if (tags === undefined) return index;
  for (const raw of tags) {
    if (typeof raw !== "string") continue;
    const cleaned = sanitizeSingleTag(raw);
    if (cleaned === null) continue;
    const key = tagCanonicalKey(cleaned);
    if (!index.has(key)) index.set(key, cleaned);
  }
  return index;
}

export function sanitizeAiGeneratedTags(
  rawTags: unknown,
  opts?: { reservedKeys?: Iterable<string>; maxAiTags?: number; maxTotalTags?: number; canonicalTags?: Iterable<string> },
): string[] {
  const seen = new Set<string>();
  if (opts?.reservedKeys !== undefined) {
    for (const key of opts.reservedKeys) {
      if (typeof key !== "string") continue;
      const normalized = key.trim().toLowerCase();
      if (normalized.length > 0) seen.add(normalized);
    }
  }
  const maxTotal = Math.max(0, opts?.maxTotalTags ?? MAX_TAGS_PER_EMAIL);
  const maxAi = Math.max(0, opts?.maxAiTags ?? MAX_AI_TAGS_PER_RUN);
  const budget = Math.min(maxAi, Math.max(0, maxTotal - seen.size));
  if (budget === 0) return [];
  const canonical = buildCanonicalTagIndex(opts?.canonicalTags);
  const candidates: unknown[] = [];
  if (Array.isArray(rawTags)) candidates.push(...rawTags);
  else if (typeof rawTags === "string") candidates.push(...rawTags.split(/[\n\r,]+/));
  else return [];
  const result: string[] = [];
  for (const candidate of candidates) {
    if (result.length >= budget) break;
    const cleaned = sanitizeSingleTag(candidate);
    if (cleaned === null) continue;
    if (cleaned.length > AI_MAX_TAG_LENGTH) continue;
    if (tagTokenCount(cleaned) > AI_MAX_TAG_TOKENS) continue;
    const aligned = canonical.get(tagCanonicalKey(cleaned)) ?? cleaned;
    const key = aligned.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(aligned);
  }
  return result;
}
export function sanitizeExtractedItemsForEmail(
  items: readonly ExtractedItem[],
  extraReservedRuleIds?: Iterable<string | null | undefined>,
  maxTagsPerEmail: number = MAX_TAGS_PER_EMAIL,
): ExtractedItem[] {
  const ruleTags = new Set<string>();
  for (const item of items) {
    if (typeof item.ruleId === "string" && item.ruleId.trim().length > 0) {
      ruleTags.add(item.ruleId.trim().toLowerCase());
    }
  }
  if (extraReservedRuleIds !== undefined) {
    for (const ruleId of extraReservedRuleIds) {
      if (typeof ruleId !== "string") continue;
      const normalized = ruleId.trim().toLowerCase();
      if (normalized.length > 0) ruleTags.add(normalized);
    }
  }
  const totalBudget = Math.max(0, Math.floor(maxTagsPerEmail));
  const remaining = Math.max(0, totalBudget - ruleTags.size);
  const seenExtraTags = new Set<string>();
  const result: ExtractedItem[] = [];
  for (const item of items) {
    const rawExtra = item.ext["extra_tags"];
    if (rawExtra === undefined) {
      result.push(item);
      continue;
    }
    const sanitized = sanitizeEmailTags(rawExtra, { reservedKeys: seenExtraTags, maxTags: remaining });
    for (const tag of sanitized) seenExtraTags.add(tag.toLowerCase());
    if (sanitized.length > 0) {
      result.push({ ...item, ext: { ...item.ext, extra_tags: sanitized } });
      continue;
    }
    if (item.ext["user_locked"] === true) {
      result.push({ ...item, ext: { ...item.ext, extra_tags: [] } });
      continue;
    }
    const ext = { ...item.ext };
    delete ext["extra_tags"];
    result.push({ ...item, ext });
  }
  return result;
}

export interface DirtyTagAuditReport {
  scannedItems: number;
  modifiedItems: number;
  removedTagCount: number;
  orphanOverrideEmailIds: string[];
  activeTags: string[];
}

function readTagArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

export async function inspectAndCleanStoreTags(
  store: CleverInboxStore,
  opts?: {
    dryRun?: boolean;
    overridesMap?: Record<string, { extraTags?: readonly string[] }>;
    activeRuleNames?: Iterable<string>;
    preloadedEmailIds?: ReadonlySet<string>;
    preloadedItems?: readonly ExtractedItem[];
    onHeartbeat?: () => void;
  },
): Promise<DirtyTagAuditReport> {
  const maxTagsPerEmail = (await store.config.get("active"))?.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL;
  const emailIds: ReadonlySet<string> = opts?.preloadedEmailIds
    ?? new Set<string>(await store.emails.toCollection().primaryKeys());
  const items = opts?.preloadedItems ?? await store.items.toArray();
  const groups = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = groups.get(item.emailId);
    if (bucket === undefined) groups.set(item.emailId, [item]);
    else bucket.push(item);
  }
  let modifiedItems = 0;
  let removedTagCount = 0;
  const orphanItemIds: string[] = [];
  const changedItems: ExtractedItem[] = [];
  const liveTags: string[] = [];
  for (const [emailId, group] of groups) {
    if (!emailIds.has(emailId)) {
      for (const item of group) orphanItemIds.push(item.id);
      continue;
    }
    const sanitizedGroup = sanitizeExtractedItemsForEmail(group, undefined, maxTagsPerEmail);
    for (let index = 0; index < group.length; index += 1) {
      const before = group[index];
      const after = sanitizedGroup[index];
      if (before === undefined || after === undefined) continue;
      const beforeTags = readTagArray(before.ext["extra_tags"]);
      const afterTags = readTagArray(after.ext["extra_tags"]);
      for (const tag of afterTags) {
        if (typeof tag === "string") liveTags.push(tag);
      }
      if (JSON.stringify(beforeTags) !== JSON.stringify(afterTags)) {
        modifiedItems += 1;
        removedTagCount += Math.max(0, beforeTags.length - afterTags.length);
        changedItems.push(after);
      }
    }
  }
  const orphanOverrideEmailIds: string[] = [];
  for (const [emailId, override] of Object.entries(opts?.overridesMap ?? {})) {
    if (!emailIds.has(emailId)) {
      orphanOverrideEmailIds.push(emailId);
      continue;
    }
    for (const tag of sanitizeEmailTags(override.extraTags ?? [], { maxTags: maxTagsPerEmail })) liveTags.push(tag);
  }
  if (opts?.activeRuleNames !== undefined) {
    for (const name of opts.activeRuleNames) {
      if (typeof name !== "string") continue;
      const trimmed = name.trim();
      if (trimmed.length > 0) liveTags.push(trimmed);
    }
  }
  if (opts?.dryRun !== true) {
    for (let offset = 0; offset < orphanItemIds.length; offset += 500) {
      const chunk = orphanItemIds.slice(offset, offset + 500);
      await store.transaction("rw", store.items, async () => {
        await store.items.bulkDelete(chunk);
      });
      opts?.onHeartbeat?.();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    for (let offset = 0; offset < changedItems.length; offset += 500) {
      const chunk = changedItems.slice(offset, offset + 500);
      await store.transaction("rw", store.items, async () => {
        await store.items.bulkPut(chunk);
      });
      opts?.onHeartbeat?.();
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }
  const seen = new Set<string>();
  const activeTags: string[] = [];
  for (const tag of liveTags) {
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    activeTags.push(tag);
  }
  activeTags.sort((left, right) => left.localeCompare(right));
  return { scannedItems: items.length, modifiedItems, removedTagCount, orphanOverrideEmailIds, activeTags };
}