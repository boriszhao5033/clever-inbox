import { useSyncExternalStore } from "react";
import { sanitizeEmailTags, sanitizeExtractedItemsForEmail, type CleverInboxStore, type ExtractedItem, type RulePriority, type StoredEmail, type StoredManualOverrideRow, type VerifyStatus } from "../../index";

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

let persistenceStore: CleverInboxStore | null = null;
let pendingTasks: Array<(store: CleverInboxStore) => Promise<void>> = [];
let drainPromise: Promise<void> = Promise.resolve();
let drainStarted = false;
let drainTimer: ReturnType<typeof setTimeout> | null = null;

function resolvePersistenceStore(): Promise<CleverInboxStore> {
  if (persistenceStore !== null) return Promise.resolve(persistenceStore);
  return import("../services/runtime").then((module) => {
    persistenceStore = module.store;
    return module.store;
  });
}
function scheduleDrain(): void {
  if (drainStarted || drainTimer !== null) return;
  drainTimer = setTimeout(() => {
    drainTimer = null;
    void startDrain();
  }, 0);
}
function startDrain(): Promise<void> {
  if (drainTimer !== null) {
    clearTimeout(drainTimer);
    drainTimer = null;
  }
  if (drainStarted) return drainPromise;
  drainStarted = true;
  drainPromise = (async () => {
    while (pendingTasks.length > 0) {
      const task = pendingTasks.shift();
      if (task === undefined) continue;
      try {
        const store = await resolvePersistenceStore();
        await task(store);
      } catch {
        /* persistence writes are best-effort */
      }
    }
    drainStarted = false;
    if (pendingTasks.length > 0) scheduleDrain();
  })();
  return drainPromise;
}
function enqueueWrite(task: (store: CleverInboxStore) => Promise<void>): void {
  pendingTasks.push(task);
  scheduleDrain();
}
export function flushOverridePersistence(): Promise<void> {
  if (pendingTasks.length === 0 && !drainStarted) return Promise.resolve();
  return startDrain();
}
function readRawStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function removeStorage(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    return;
  }
}
function toOverrideRow(override: EmailManualOverride): StoredManualOverrideRow {
  const fields = override.fields ?? {};
  const row: StoredManualOverrideRow = {
    emailId: override.emailId,
    extraTags: [...(override.extraTags ?? [])],
    fields: { ...fields },
    lockedFields: Object.keys(fields),
    updatedAt: override.updatedAt,
    user_locked: true,
  };
  if (override.ruleId !== undefined) row.ruleId = override.ruleId;
  if (override.priority !== undefined) row.priority = override.priority;
  if (override.importanceScore !== undefined) row.importanceScore = override.importanceScore;
  if (override.title !== undefined) row.title = override.title;
  if (override.summary !== undefined) row.summary = override.summary;
  return row;
}
function fromOverrideRow(row: StoredManualOverrideRow): EmailManualOverride {
  const override: EmailManualOverride = {
    emailId: row.emailId,
    user_locked: true,
    extraTags: [...(row.extraTags ?? [])],
    fields: { ...(row.fields ?? {}) },
    updatedAt: row.updatedAt,
  };
  if (row.ruleId !== undefined) override.ruleId = row.ruleId;
  if (row.priority !== undefined) override.priority = row.priority;
  if (row.importanceScore !== undefined) override.importanceScore = row.importanceScore;
  if (row.title !== undefined) override.title = row.title;
  if (row.summary !== undefined) override.summary = row.summary;
  return override;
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
  const row = toOverrideRow(next);
  enqueueWrite((store) => store.putManualOverrideRow(row));
}

export function saveEmailOverridesBatch(list: readonly EmailManualOverride[]): void {
  if (list.length === 0) return;
  const next: ManualOverrideMap = { ...overrides };
  const rows: StoredManualOverrideRow[] = [];
  for (const entry of list) {
    const sanitized = sanitizeOverride({
      ...entry,
      updatedAt: entry.updatedAt > 0 ? entry.updatedAt : Date.now(),
    });
    next[sanitized.emailId] = sanitized;
    rows.push(toOverrideRow(sanitized));
  }
  commit(next);
  enqueueWrite((store) => store.bulkPutManualOverrideRows(rows));
}

export function restoreScopedEmailOverrides(params: {
  upsertedBefore: readonly EmailManualOverride[];
  createdIds: readonly string[];
}): void {
  const createdSet = new Set(params.createdIds);
  const next: ManualOverrideMap = {};
  for (const [emailId, entry] of Object.entries(overrides)) {
    if (createdSet.has(emailId)) continue;
    next[emailId] = entry;
  }
  for (const before of params.upsertedBefore) next[before.emailId] = before;
  commit(next);
  const createdIds = [...createdSet];
  const rows = params.upsertedBefore.map(toOverrideRow);
  enqueueWrite(async (store) => {
    if (createdIds.length > 0) await store.bulkDeleteManualOverrideRows(createdIds);
    if (rows.length > 0) await store.bulkPutManualOverrideRows(rows);
  });
}

export function unlockEmailOverride(emailId: string): void {
  if (overrides[emailId] === undefined) return;
  const next: ManualOverrideMap = { ...overrides };
  delete next[emailId];
  commit(next);
  enqueueWrite((store) => store.deleteManualOverrideRow(emailId));
}

export function removeEmailOverrides(emailIds: readonly string[]): void {
  if (emailIds.length === 0) return;
  const removed: string[] = [];
  const next: ManualOverrideMap = { ...overrides };
  for (const emailId of emailIds) {
    if (next[emailId] === undefined) continue;
    delete next[emailId];
    removed.push(emailId);
  }
  if (removed.length === 0) return;
  commit(next);
  enqueueWrite((store) => store.bulkDeleteManualOverrideRows(removed));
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
  const rows = Object.values(next).map(toOverrideRow);
  enqueueWrite((store) => store.replaceManualOverrideRows(rows));
}

export function pruneOrphanOverrides(validEmailIds: ReadonlySet<string>): string[] {
  const removed: string[] = [];
  const next: ManualOverrideMap = { ...overrides };
  for (const emailId of Object.keys(next)) {
    if (validEmailIds.has(emailId)) continue;
    delete next[emailId];
    removed.push(emailId);
  }
  if (removed.length === 0) return removed;
  commit(next);
  enqueueWrite((store) => store.bulkDeleteManualOverrideRows(removed));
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
          ...(email.radarAcknowledged === true ? { radarAcknowledged: true } : {}),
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
export type EmailLockedModificationChanges = Omit<EmailManualOverride, "emailId" | "user_locked" | "updatedAt"> & { updatedAt?: number };

/**
 * Persist a locked modification and immediately materialize the merged result
 * into the main item store so downstream readers see the locked values.
 */
export async function applyEmailLockedModification(
  store: CleverInboxStore,
  emailId: string,
  changes: EmailLockedModificationChanges,
): Promise<EmailManualOverride | null> {
  const email = await store.emails.get(emailId);
  if (email === undefined) return null;
  const existing = getEmailOverride(emailId);
  const override: EmailManualOverride = {
    ...(existing ?? {}),
    ...changes,
    emailId,
    user_locked: true,
    updatedAt: changes.updatedAt !== undefined && changes.updatedAt > 0 ? changes.updatedAt : Date.now(),
  };
  const currentItems = await store.items.where("emailId").equals(emailId).toArray();
  const merged = mergeEmailItemsWithOverride(email, currentItems, override);
  saveEmailOverride(override);
  await store.saveEmailItems(emailId, merged);
  return override;
}

/**
 * Release a locked modification while keeping the currently displayed values.
 * The merged effective items are written back minus only the `user_locked`
 * marker, then the override record is removed.
 */
export async function releaseEmailLockedModification(
  store: CleverInboxStore,
  emailId: string,
): Promise<void> {
  const existing = getEmailOverride(emailId);
  const email = await store.emails.get(emailId);
  if (email !== undefined) {
    const currentItems = await store.items.where("emailId").equals(emailId).toArray();
    const effective = mergeEmailItemsWithOverride(email, currentItems, existing);
    let changed = false;
    const released = effective.map((item) => {
      if (item.ext["user_locked"] !== true) return item;
      const ext = { ...item.ext };
      delete ext["user_locked"];
      changed = true;
      return { ...item, ext };
    });
    if (changed) await store.saveEmailItems(emailId, released);
  }
  unlockEmailOverride(emailId);
}
export async function hydrateManualOverridesFromDb(targetStore?: CleverInboxStore): Promise<{ ok: boolean }> {
  const store = targetStore ?? await resolvePersistenceStore();
  if (readRawStorage(STORAGE_KEY) !== null) {
    const legacy = readOverrides();
    const legacyRows = Object.values(legacy).map(toOverrideRow);
    if (legacyRows.length > 0) {
      try {
        await store.bulkPutManualOverrideRows(legacyRows);
      } catch {
        /* legacy override rows stay in local storage when the database write fails */
      }
    }
    removeStorage(STORAGE_KEY);
  }
  let rows: StoredManualOverrideRow[];
  try {
    rows = await store.listManualOverrideRows();
  } catch (error) {
    console.warn("[CleverInbox] hydrateManualOverridesFromDb failed:", error);
    return { ok: false };
  }
  if (rows.length === 0) return { ok: true };
  const next: ManualOverrideMap = {};
  for (const row of rows) {
    const override = fromOverrideRow(row);
    if (override.emailId.trim().length === 0) continue;
    next[override.emailId] = sanitizeOverride(override);
  }
  overrides = next;
  emit();
  return { ok: true };
}
export async function syncManualOverridesFromDb(targetStore?: CleverInboxStore): Promise<{ ok: boolean }> {
  if (targetStore === undefined) return { ok: true };
  let rows: StoredManualOverrideRow[];
  try {
    rows = await targetStore.listManualOverrideRows();
  } catch (error) {
    console.warn("[CleverInbox] syncManualOverridesFromDb failed:", error);
    return { ok: false };
  }
  const next: ManualOverrideMap = {};
  for (const row of rows) {
    const override = fromOverrideRow(row);
    if (override.emailId.trim().length === 0) continue;
    next[override.emailId] = sanitizeOverride(override);
  }
  overrides = next;
  emit();
  return { ok: true };
}

export function reloadEmailOverrides(): void {
  overrides = readOverrides();
  emit();
  if (readRawStorage(STORAGE_KEY) === null) return;
  const rows = Object.values(overrides).map(toOverrideRow);
  enqueueWrite(async (store) => {
    if (rows.length > 0) await store.bulkPutManualOverrideRows(rows);
    removeStorage(STORAGE_KEY);
  });
}


