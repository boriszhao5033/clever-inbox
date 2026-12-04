import { useSyncExternalStore } from "react";
import type { ExtractedItem, RulePriority, StoredEmail, VerifyStatus } from "../../index";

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
        result[emailId] = value as unknown as EmailManualOverride;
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
  commit({
    ...overrides,
    [override.emailId]: { ...override, updatedAt: override.updatedAt > 0 ? override.updatedAt : Date.now() },
  });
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
  commit({ ...map });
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
  if (override === undefined) return [...items];
  const extra = override.extraTags ?? [];
  const lockedExt = { user_locked: true, extra_tags: extra };
  const overrideFields = override.fields ?? {};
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
        ruleId: override.ruleId ?? null,
        syncBatchId: email.syncBatchId,
        receivedAt: email.receivedAt,
        title: override.title ?? email.subject,
        summary: override.summary ?? "",
        reason: "",
        importanceScore: override.importanceScore ?? 5,
        deadline: null,
        actionUrl: null,
        fields,
        verifyMap,
        isIgnored: email.isIgnored,
        ext: { ...lockedExt },
      },
    ];
  }
  return items.map((item, index) => {
    const ext = { ...item.ext, ...lockedExt };
    if (index !== 0) return { ...item, ext };
    const fields = { ...item.fields, ...overrideFields };
    const verifyMap = { ...item.verifyMap };
    for (const [key, value] of Object.entries(overrideFields)) {
      if (hasText(value)) verifyMap[key] = "verified";
    }
    return {
      ...item,
      ruleId: override.ruleId === undefined ? item.ruleId : override.ruleId,
      importanceScore: override.importanceScore ?? item.importanceScore,
      title: override.title ?? item.title,
      summary: override.summary ?? item.summary,
      fields,
      verifyMap,
      ext,
    };
  });
}