import { useSyncExternalStore } from "react";
import { sanitizeEmailTags, sanitizeExtractedItemsForEmail, type ExtractedItem, type RulePriority, type StoredEmail, type VerifyStatus } from "../../index";

export interface EmailManualOverride {
  emailId: string;
  user_locked: true;
  ruleId?: string | null;
  extraTags?: string[];
  priority?: RulePriority;
  importanceScore?: number;
  title?: string;
  summary?: string;
  fields?: Record<string, string>;
  updatedAt: number;
}

export type ManualOverrideMap = Record<string, EmailManualOverride>;

const STORAGE_KEY = "ci.manualOverrides";
const listeners = new Set<() => void>();
let overrides: ManualOverrideMap = readOverrides();

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function sanitizeOverride(record: EmailManualOverride): EmailManualOverride {
  if (record.extraTags === undefined) return record;
  const reserved = typeof record.ruleId === "string" && record.ruleId.trim().length > 0 ? [record.ruleId] : [];
  return { ...record, extraTags: sanitizeEmailTags(record.extraTags, { reservedKeys: reserved }) };
}

function readOverrides(): ManualOverrideMap {
  try {
    if (typeof localStorage === "undefined") return {};
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw === null) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return {};
    const result: ManualOverrideMap = {};
    for (const [emailId, value] of Object.entries(parsed)) {
      if (isRecord(value) && value["user_locked"] === true && typeof value["emailId"] === "string") {
        result[emailId] = sanitizeOverride(value as unknown as EmailManualOverride);
      }
    }
    return result;
  } catch {
    return {};
  }
}

function persist(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(STORAGE_KEY, JSON.stringify(overrides));
  } catch {
    return;
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function commit(next: ManualOverrideMap): void {
  overrides = next;
  persist();
  emit();
}

export function getOverridesSnapshot(): ManualOverrideMap {
  return overrides;
}

export function getEmailOverride(emailId: string): EmailManualOverride | undefined {
  return overrides[emailId];
}

export function saveEmailOverride(override: EmailManualOverride): void {
  const next = sanitizeOverride({
    ...override,
    updatedAt: override.updatedAt > 0 ? override.updatedAt : Date.now(),
  });
  commit({ ...overrides, [override.emailId]: next });
}

export function unlockEmailOverride(emailId: string): void {
  if (overrides[emailId] === undefined) return;
  const next: ManualOverrideMap = { ...overrides };
  delete next[emailId];
  commit(next);
}

export function removeEmailOverrides(emailIds: readonly string[]): void {
  if (emailIds.length === 0) return;
  let changed = false;
  const next: ManualOverrideMap = { ...overrides };
  for (const emailId of emailIds) {
    if (next[emailId] === undefined) continue;
    delete next[emailId];
    changed = true;
  }
  if (!changed) return;
  commit(next);
}
export function replaceAllOverrides(map: ManualOverrideMap): void {
  const next: ManualOverrideMap = {};
  for (const [key, value] of Object.entries(map)) {
    if (value === null || typeof value !== "object") continue;
    const record = value as unknown as Record<string, unknown>;
    if (typeof record["emailId"] !== "string") continue;
    const emailId = record["emailId"].trim();
    if (emailId.length === 0) continue;
    if (record["user_locked"] !== true) continue;
    next[emailId] = sanitizeOverride({ ...(record as unknown as EmailManualOverride), emailId });
  }
  commit(next);
}

export function pruneOrphanOverrides(validEmailIds: ReadonlySet<string>): string[] {
  const removed: string[] = [];
  const next: ManualOverrideMap = { ...overrides };
  for (const emailId of Object.keys(next)) {
    if (validEmailIds.has(emailId)) continue;
    delete next[emailId];
    removed.push(emailId);
  }
  if (removed.length > 0) commit(next);
  return removed;
}

export function useManualOverrides(): ManualOverrideMap {
  return useSyncExternalStore(subscribe, getOverridesSnapshot, getOverridesSnapshot);
}

function hasText(value: unknown): boolean {
  if (typeof value === "string") return value.trim().length > 0;
  return value !== null && value !== undefined;
}

export function mergeEmailItemsWithOverride(
  email: StoredEmail,
  items: readonly ExtractedItem[],
  override: EmailManualOverride | undefined,
): ExtractedItem[] {
  const candidate = override as unknown;
  if (candidate === null || typeof candidate !== "object") return sanitizeExtractedItemsForEmail(items);
  const safe = candidate as EmailManualOverride;
  const overrideFields = safe.fields ?? {};
  const merged = ((): ExtractedItem[] => {
    if (items.length === 0) {
      const fields = { ...overrideFields };
      const verifyMap: Record<string, VerifyStatus> = {};
      for (const [key, value] of Object.entries(fields)) {
        if (hasText(value)) verifyMap[key] = "verified";
      }
      return [
        {
          id: `${email.id}::manual`,
          emailId: email.id,
          ruleId: safe.ruleId ?? null,
          syncBatchId: email.syncBatchId,
          receivedAt: email.receivedAt,
          title: safe.title ?? email.subject,
          summary: safe.summary ?? "",
          reason: "",
          importanceScore: safe.importanceScore ?? 5,
          deadline: null,
          actionUrl: null,
          fields,
          verifyMap,
          isIgnored: email.isIgnored,
          ext: { user_locked: true },
        },
      ];
    }
    return items.map((item, index) => {
      const ext = { ...item.ext, user_locked: true };
      if (index !== 0) return { ...item, ext };
      const fields = { ...item.fields, ...overrideFields };
      const verifyMap = { ...item.verifyMap };
      for (const [key, value] of Object.entries(overrideFields)) {
        if (hasText(value)) verifyMap[key] = "verified";
      }
      return {
        ...item,
        ruleId: safe.ruleId === undefined ? item.ruleId : safe.ruleId,
        importanceScore: safe.importanceScore ?? item.importanceScore,
        title: safe.title ?? item.title,
        summary: safe.summary ?? item.summary,
        fields,
        verifyMap,
        ext,
      };
    });
  })();
  const effectiveRuleIds = new Set<string>();
  for (const item of merged) {
    if (typeof item.ruleId === "string" && item.ruleId.trim().length > 0) effectiveRuleIds.add(item.ruleId);
  }
  if (typeof safe.ruleId === "string" && safe.ruleId.trim().length > 0) effectiveRuleIds.add(safe.ruleId);
  const reserved = [...effectiveRuleIds];
  const extra = sanitizeEmailTags(safe.extraTags ?? [], { reservedKeys: reserved });
  const withTags = merged.map((item) => ({ ...item, ext: { ...item.ext, extra_tags: extra } }));
  return sanitizeExtractedItemsForEmail(withTags, reserved);
}