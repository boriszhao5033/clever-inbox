import { useSyncExternalStore } from "react";
import type { CleverInboxStore, ExtractedItem, StoredEmail } from "../../index";

export const RADAR_DISMISSED_KEY = "ci.radar.dismissed";
export const HOME_RADAR_DEFAULT_CAPACITY = 6;

function sanitizeIds(value: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    output.push(trimmed);
  }
  return output;
}

type Listener = () => void;
const listeners = new Set<Listener>();
const displayListeners = new Set<Listener>();
let dismissed: readonly string[] = Object.freeze([]);
let currentlyDisplayedRadarIds: readonly string[] = Object.freeze([]);
let currentlyDisplayedRadarCapacity = HOME_RADAR_DEFAULT_CAPACITY;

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

function parseLegacyIds(raw: string | null): string[] {
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? sanitizeIds(parsed) : [];
  } catch {
    return [];
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function emitDisplay(): void {
  for (const listener of displayListeners) listener();
}

function applyDismissed(next: readonly string[]): void {
  const sanitized = sanitizeIds(next);
  const changed = sanitized.length !== dismissed.length || sanitized.some((id, index) => id !== dismissed[index]);
  if (!changed) return;
  dismissed = Object.freeze(sanitized);
  emit();
}

function addToDismissed(ids: readonly string[]): void {
  applyDismissed([...dismissed, ...sanitizeIds(ids)]);
}

function removeFromDismissed(ids: readonly string[]): void {
  const remove = new Set(sanitizeIds(ids));
  if (remove.size === 0) return;
  applyDismissed(dismissed.filter((id) => !remove.has(id)));
}

function buildDismissedFromRows(items: readonly ExtractedItem[], emails: readonly StoredEmail[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const item of items) {
    if (item.radarAcknowledged !== true) continue;
    if (seen.has(item.id)) continue;
    seen.add(item.id);
    output.push(item.id);
  }
  for (const email of emails) {
    if (email.radarAcknowledged !== true) continue;
    if (seen.has(email.id)) continue;
    seen.add(email.id);
    output.push(email.id);
  }
  return output;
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

export function flushRadarPersistence(): Promise<void> {
  if (pendingTasks.length === 0 && !drainStarted) return Promise.resolve();
  return startDrain();
}

interface RadarAckChanges {
  changedItemIds: string[];
  changedEmailIds: string[];
}

async function applyAcknowledge(store: CleverInboxStore, ids: readonly string[]): Promise<RadarAckChanges> {
  const safe = sanitizeIds(ids);
  const changes: RadarAckChanges = { changedItemIds: [], changedEmailIds: [] };
  if (safe.length === 0) return changes;
  const [itemRows, emailRows] = await Promise.all([store.items.bulkGet(safe), store.emails.bulkGet(safe)]);
  const itemUpdates = new Map<string, ExtractedItem>();
  const emailUpdates = new Map<string, StoredEmail>();
  for (const item of itemRows) {
    if (item === undefined) continue;
    if (item.radarAcknowledged === true) continue;
    itemUpdates.set(item.id, { ...item, radarAcknowledged: true });
  }
  const emailIds: string[] = [];
  for (const email of emailRows) {
    if (email === undefined) continue;
    emailIds.push(email.id);
    if (email.radarAcknowledged === true) continue;
    emailUpdates.set(email.id, { ...email, radarAcknowledged: true });
  }
  if (emailIds.length > 0) {
    const siblings = await store.items.where("emailId").anyOf(emailIds).toArray();
    for (const sibling of siblings) {
      if (sibling.radarAcknowledged === true) continue;
      if (itemUpdates.has(sibling.id)) continue;
      itemUpdates.set(sibling.id, { ...sibling, radarAcknowledged: true });
    }
  }
  const itemsToPut = [...itemUpdates.values()];
  const emailsToPut = [...emailUpdates.values()];
  if (itemsToPut.length > 0) await store.items.bulkPut(itemsToPut);
  if (emailsToPut.length > 0) await store.emails.bulkPut(emailsToPut);
  changes.changedItemIds = itemsToPut.map((item) => item.id);
  changes.changedEmailIds = emailsToPut.map((email) => email.id);
  return changes;
}

async function applyRestore(store: CleverInboxStore, ids: readonly string[]): Promise<RadarAckChanges> {
  const safe = sanitizeIds(ids);
  const changes: RadarAckChanges = { changedItemIds: [], changedEmailIds: [] };
  if (safe.length === 0) return changes;
  const [itemRows, emailRows] = await Promise.all([store.items.bulkGet(safe), store.emails.bulkGet(safe)]);
  const itemUpdates = new Map<string, ExtractedItem>();
  const emailUpdates = new Map<string, StoredEmail>();
  const parentEmailIds = new Set<string>();
  const directEmailIds: string[] = [];
  for (const item of itemRows) {
    if (item === undefined) continue;
    parentEmailIds.add(item.emailId);
    if (item.radarAcknowledged !== true) continue;
    itemUpdates.set(item.id, { ...item, radarAcknowledged: false });
  }
  for (const email of emailRows) {
    if (email === undefined) continue;
    directEmailIds.push(email.id);
    if (email.radarAcknowledged !== true) continue;
    emailUpdates.set(email.id, { ...email, radarAcknowledged: false });
  }
  if (directEmailIds.length > 0) {
    const siblings = await store.items.where("emailId").anyOf(directEmailIds).toArray();
    for (const sibling of siblings) {
      if (sibling.radarAcknowledged !== true) continue;
      if (itemUpdates.has(sibling.id)) continue;
      itemUpdates.set(sibling.id, { ...sibling, radarAcknowledged: false });
    }
  }
  const parentCandidates = [...parentEmailIds].filter((id) => !emailUpdates.has(id));
  if (parentCandidates.length > 0) {
    const parentRows = await store.emails.bulkGet(parentCandidates);
    for (const parent of parentRows) {
      if (parent === undefined) continue;
      if (parent.radarAcknowledged !== true) continue;
      emailUpdates.set(parent.id, { ...parent, radarAcknowledged: false });
    }
  }
  const itemsToPut = [...itemUpdates.values()];
  const emailsToPut = [...emailUpdates.values()];
  if (itemsToPut.length > 0) await store.items.bulkPut(itemsToPut);
  if (emailsToPut.length > 0) await store.emails.bulkPut(emailsToPut);
  changes.changedItemIds = itemsToPut.map((item) => item.id);
  changes.changedEmailIds = emailsToPut.map((email) => email.id);
  return changes;
}

async function clearAllRadarAckInStore(store: CleverInboxStore): Promise<void> {
  const [items, emails] = await Promise.all([store.items.toArray(), store.emails.toArray()]);
  const itemsToPut = items
    .filter((item) => item.radarAcknowledged === true)
    .map((item) => ({ ...item, radarAcknowledged: false }));
  const emailsToPut = emails
    .filter((email) => email.radarAcknowledged === true)
    .map((email) => ({ ...email, radarAcknowledged: false }));
  if (itemsToPut.length > 0) await store.items.bulkPut(itemsToPut);
  if (emailsToPut.length > 0) await store.emails.bulkPut(emailsToPut);
}

async function replaceRadarAckInStore(store: CleverInboxStore, next: readonly string[]): Promise<void> {
  const target = new Set(next);
  const [items, emails] = await Promise.all([store.items.toArray(), store.emails.toArray()]);
  const itemsToPut: ExtractedItem[] = [];
  for (const item of items) {
    const isAck = item.radarAcknowledged === true;
    if (target.has(item.id)) {
      if (!isAck) itemsToPut.push({ ...item, radarAcknowledged: true });
    } else if (isAck) {
      itemsToPut.push({ ...item, radarAcknowledged: false });
    }
  }
  const emailsToPut: StoredEmail[] = [];
  for (const email of emails) {
    const isAck = email.radarAcknowledged === true;
    if (target.has(email.id)) {
      if (!isAck) emailsToPut.push({ ...email, radarAcknowledged: true });
    } else if (isAck) {
      emailsToPut.push({ ...email, radarAcknowledged: false });
    }
  }
  if (itemsToPut.length > 0) await store.items.bulkPut(itemsToPut);
  if (emailsToPut.length > 0) await store.emails.bulkPut(emailsToPut);
}

export interface SetRadarAcknowledgedInPlaceParams {
  itemIds?: readonly string[];
  emailIds?: readonly string[];
  acknowledged: boolean;
  targetStore?: CleverInboxStore;
}

export async function setRadarAcknowledgedInPlace(
  params: SetRadarAcknowledgedInPlaceParams,
): Promise<RadarAckChanges> {
  const combined = sanitizeIds([...(params.itemIds ?? []), ...(params.emailIds ?? [])]);
  const isRuntime = params.targetStore === undefined;
  if (isRuntime) {
    if (params.acknowledged) addToDismissed(combined);
    else removeFromDismissed(combined);
  }
  const store = params.targetStore ?? await resolvePersistenceStore();
  if (isRuntime) await flushRadarPersistence();
  const changes = combined.length === 0
    ? { changedItemIds: [], changedEmailIds: [] }
    : params.acknowledged
      ? await applyAcknowledge(store, combined)
      : await applyRestore(store, combined);
  if (isRuntime) {
    const changedIds = sanitizeIds([...changes.changedItemIds, ...changes.changedEmailIds]);
    if (params.acknowledged) {
      addToDismissed(changedIds);
      const changedSet = new Set(changedIds);
      removeFromDismissed(combined.filter((id) => !changedSet.has(id)));
    } else {
      removeFromDismissed(changedIds);
    }
  }
  return changes;
}

export async function hydrateRadarAcknowledgedFromDb(
  targetStore?: CleverInboxStore,
): Promise<{ ok: boolean; migratedCount: number }> {
  let store: CleverInboxStore;
  try {
    store = targetStore ?? await resolvePersistenceStore();
  } catch (error) {
    console.warn("[CleverInbox] hydrateRadarAcknowledgedFromDb failed:", error);
    return { ok: false, migratedCount: 0 };
  }
  let migratedCount = 0;
  const raw = readRawStorage(RADAR_DISMISSED_KEY);
  if (raw !== null) {
    try {
      const legacyIds = parseLegacyIds(raw);
      const [allItems, allEmails] = await Promise.all([store.items.toArray(), store.emails.toArray()]);
      const itemById = new Map<string, ExtractedItem>();
      for (const item of allItems) itemById.set(item.id, item);
      const emailById = new Map<string, StoredEmail>();
      for (const email of allEmails) emailById.set(email.id, email);
      const itemUpdates = new Map<string, ExtractedItem>();
      const emailUpdates = new Map<string, StoredEmail>();
      const emailIds = new Set<string>();
      for (const id of legacyIds) {
        const item = itemById.get(id);
        if (item !== undefined && item.radarAcknowledged !== true) {
          itemUpdates.set(item.id, { ...item, radarAcknowledged: true });
        }
        const email = emailById.get(id);
        if (email !== undefined) {
          emailIds.add(email.id);
          if (email.radarAcknowledged !== true) {
            emailUpdates.set(email.id, { ...email, radarAcknowledged: true });
          }
        }
      }
      if (emailIds.size > 0) {
        for (const item of allItems) {
          if (!emailIds.has(item.emailId)) continue;
          if (item.radarAcknowledged === true) continue;
          if (itemUpdates.has(item.id)) continue;
          itemUpdates.set(item.id, { ...item, radarAcknowledged: true });
        }
      }
      const itemsToPut = [...itemUpdates.values()];
      const emailsToPut = [...emailUpdates.values()];
      if (itemsToPut.length > 0) await store.items.bulkPut(itemsToPut);
      if (emailsToPut.length > 0) await store.emails.bulkPut(emailsToPut);
      migratedCount = itemsToPut.length + emailsToPut.length;
      removeStorage(RADAR_DISMISSED_KEY);
    } catch (error) {
      console.warn("[CleverInbox] radar legacy migration failed:", error);
    }
  }
  try {
    const [items, emails] = await Promise.all([store.items.toArray(), store.emails.toArray()]);
    applyDismissed(buildDismissedFromRows(items, emails));
    return { ok: true, migratedCount };
  } catch (error) {
    console.warn("[CleverInbox] hydrateRadarAcknowledgedFromDb failed:", error);
    return { ok: false, migratedCount };
  }
}

export async function syncRadarAcknowledgedFromDb(
  targetStore?: CleverInboxStore,
): Promise<{ ok: boolean }> {
  if (targetStore === undefined) await flushRadarPersistence();
  let store: CleverInboxStore;
  try {
    store = targetStore ?? await resolvePersistenceStore();
  } catch (error) {
    console.warn("[CleverInbox] syncRadarAcknowledgedFromDb failed:", error);
    return { ok: false };
  }
  try {
    const [items, emails] = await Promise.all([store.items.toArray(), store.emails.toArray()]);
    applyDismissed(buildDismissedFromRows(items, emails));
    return { ok: true };
  } catch (error) {
    console.warn("[CleverInbox] syncRadarAcknowledgedFromDb failed:", error);
    return { ok: false };
  }
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function subscribeDisplay(listener: Listener): () => void {
  displayListeners.add(listener);
  return () => {
    displayListeners.delete(listener);
  };
}

export function getDismissedRadarIds(): readonly string[] {
  return dismissed;
}

export function acknowledgeRadarEntries(ids: readonly string[]): void {
  const safe = sanitizeIds(ids);
  if (safe.length === 0) return;
  addToDismissed(safe);
  enqueueWrite(async (store) => {
    await applyAcknowledge(store, safe);
  });
}

export function restoreRadarEntries(ids: readonly string[]): void {
  const safe = sanitizeIds(ids);
  if (safe.length === 0) return;
  removeFromDismissed(safe);
  enqueueWrite(async (store) => {
    const changes = await applyRestore(store, safe);
    if (changes.changedEmailIds.length > 0) removeFromDismissed(changes.changedEmailIds);
  });
}

export function replaceDismissedRadarIds(ids: readonly string[]): void {
  const next = sanitizeIds(ids);
  dismissed = Object.freeze(next);
  emit();
  enqueueWrite(async (store) => {
    await replaceRadarAckInStore(store, next);
  });
}

export function clearDismissedRadarItems(): void {
  dismissed = Object.freeze([]);
  emit();
  removeStorage(RADAR_DISMISSED_KEY);
  enqueueWrite(async (store) => {
    await clearAllRadarAckInStore(store);
  });
}

export function reloadRadarDismissedFromStorage(): void {
  if (readRawStorage(RADAR_DISMISSED_KEY) !== null) {
    void hydrateRadarAcknowledgedFromDb();
  } else {
    void syncRadarAcknowledgedFromDb();
  }
}

export function useDismissedRadarIds(): readonly string[] {
  return useSyncExternalStore(subscribe, getDismissedRadarIds, getDismissedRadarIds);
}

export function getCurrentlyDisplayedRadarIds(): readonly string[] {
  return currentlyDisplayedRadarIds;
}

export function getCurrentlyDisplayedRadarCapacity(): number {
  return currentlyDisplayedRadarCapacity;
}

export function setCurrentlyDisplayedRadarIds(ids: readonly string[], capacity?: number): void {
  currentlyDisplayedRadarIds = Object.freeze(sanitizeIds(ids));
  if (capacity !== undefined && Number.isFinite(capacity) && capacity >= 0) {
    currentlyDisplayedRadarCapacity = Math.floor(capacity);
  }
  emitDisplay();
}

export function clearCurrentlyDisplayedRadarIds(): void {
  currentlyDisplayedRadarIds = Object.freeze([]);
  emitDisplay();
}

export function useCurrentlyDisplayedRadarIds(): readonly string[] {
  return useSyncExternalStore(subscribeDisplay, getCurrentlyDisplayedRadarIds, getCurrentlyDisplayedRadarIds);
}