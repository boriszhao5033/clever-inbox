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

export function sanitizeAiGeneratedTags(
  rawTags: unknown,
  opts?: { reservedKeys?: Iterable<string>; maxAiTags?: number; maxTotalTags?: number },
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
  return sanitizeEmailTags(rawTags, { maxTags: budget + seen.size, reservedKeys: seen });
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
  },
): Promise<DirtyTagAuditReport> {
  const maxTagsPerEmail = (await store.config.get("active"))?.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL;
  const emailIds = new Set<string>(await store.emails.toCollection().primaryKeys());
  const items = await store.items.toArray();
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
    if (orphanItemIds.length > 0) await store.items.bulkDelete(orphanItemIds);
    if (changedItems.length > 0) await store.items.bulkPut(changedItems);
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