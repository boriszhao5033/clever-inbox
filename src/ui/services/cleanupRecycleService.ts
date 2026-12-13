import type {
  CleanupRecycleChunkRecord,
  CleanupRecycleSnapshotRecord,
  CleverInboxStore,
  EventChainRecord,
  EventNodeRecord,
  ExtractedItem,
  StoredEmail,
  StoredReport,
  SyncRewindRecord,
  SyncCoverageRecord,
} from "../../index";
import type { CleanupMode } from "./localCleanupEngine";
import { bodyStore, type CleverInboxBodyDB, type StoredEmailBodyExt } from "./emailBodyStore";
import {
  getEmailOverride,
  saveEmailOverride,
  type EmailManualOverride,
} from "../state/manualOverrideStore";
import { invalidateEmailIndex } from "./emailLookupIndex";

export const DEFAULT_RECYCLE_RETENTION_MS = 7 * 86_400_000;
const RECYCLE_EMAIL_CHUNK_SIZE = 100;

interface OverrideEntry {
  emailId: string;
  override: EmailManualOverride;
}

interface RecycleChunkPayload {
  emails: StoredEmail[];
  items: ExtractedItem[];
  overrides: OverrideEntry[];
  bodies: StoredEmailBodyExt[];
  chains?: EventChainRecord[];
  nodes?: EventNodeRecord[];
  reports?: StoredReport[];
  syncRewinds?: SyncRewindRecord[];
  syncCoverage?: SyncCoverageRecord[];
  tombstoneEmailIds?: string[];
}

export interface CaptureCleanupRecycleParams {
  store: CleverInboxStore;
  bodyDb?: CleverInboxBodyDB;
  proposalId: string;
  deltaId: string;
  emailIds: readonly string[];
  mode: CleanupMode;
  tombstoneEmailIds?: readonly string[];
  retentionMs?: number;
  now?: number;
}

function uniqueIds(ids: readonly string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const id of ids) {
    if (typeof id !== "string") continue;
    const trimmed = id.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    output.push(trimmed);
  }
  return output;
}

export async function captureCleanupRecycleSnapshot(
  params: CaptureCleanupRecycleParams,
): Promise<CleanupRecycleSnapshotRecord> {
  const { store, proposalId, deltaId } = params;
  const bodyDb = params.bodyDb ?? bodyStore;
  const now = params.now ?? Date.now();
  const retention = params.retentionMs ?? DEFAULT_RECYCLE_RETENTION_MS;
  await store.pruneExpiredCleanupRecycleSnapshots(now);
  const ids = uniqueIds(params.emailIds);
  const id = `recycle_${proposalId}_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const [chains, nodes, reports, syncRewinds, syncCoverage] = await Promise.all([
    store.event_chains.toArray(),
    store.event_nodes.toArray(),
    store.reports.toArray(),
    store.sync_rewinds.toArray(),
    store.listSyncCoverage(),
  ]);
  const tombstoneEmailIds = uniqueIds(params.tombstoneEmailIds ?? []);

  const chunks: CleanupRecycleChunkRecord[] = [];
  const batchCount = Math.max(1, Math.ceil(ids.length / RECYCLE_EMAIL_CHUNK_SIZE));
  for (let chunkIndex = 0; chunkIndex < batchCount; chunkIndex += 1) {
    const slice = ids.slice(chunkIndex * RECYCLE_EMAIL_CHUNK_SIZE, (chunkIndex + 1) * RECYCLE_EMAIL_CHUNK_SIZE);
    const emailRows = await store.emails.bulkGet(slice);
    const itemRows = slice.length === 0 ? [] : await store.items.where("emailId").anyOf(slice).toArray();
    const bodyRows = await bodyDb.bodies.bulkGet(slice);
    const overrides: OverrideEntry[] = [];
    for (const emailId of slice) {
      const override = getEmailOverride(emailId);
      if (override !== undefined) overrides.push({ emailId, override });
    }
    const payload: RecycleChunkPayload = {
      emails: emailRows.filter((row): row is StoredEmail => row !== undefined),
      items: itemRows,
      overrides,
      bodies: bodyRows.filter((row): row is StoredEmailBodyExt => row !== undefined),
    };
    if (chunkIndex === 0) {
      payload.chains = chains;
      payload.nodes = nodes;
      payload.reports = reports;
      payload.syncRewinds = syncRewinds;
      payload.syncCoverage = syncCoverage;
      payload.tombstoneEmailIds = tombstoneEmailIds;
    }
    chunks.push({
      id: `${id}::chunk_${chunkIndex}`,
      snapshotId: id,
      chunkIndex,
      payload: JSON.stringify(payload),
    });
  }

  const snapshot: CleanupRecycleSnapshotRecord = {
    id,
    proposalId,
    deltaId,
    createdAt: now,
    expiresAt: now + retention,
    mode: params.mode,
    emailCount: ids.length,
    chunkCount: chunks.length,
  };
  await store.putCleanupRecycleChunks(chunks);
  await store.putCleanupRecycleSnapshot(snapshot);
  return snapshot;
}

function parsePayload(text: string): RecycleChunkPayload | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed as RecycleChunkPayload;
  } catch {
    return null;
  }
}

export interface RestoreCleanupRecycleOptions {
  bodyDb?: CleverInboxBodyDB;
  release?: boolean;
}

/**
 * Restore every entity captured before a local cleanup: mail rows, extracted
 * items, locked modifications, body extensions, event chains and nodes,
 * reports, sync rewinds, plus removal of the tombstones written by this run.
 */
export async function restoreCleanupRecycleSnapshot(
  store: CleverInboxStore,
  snapshotId: string,
  opts?: RestoreCleanupRecycleOptions,
): Promise<number> {
  const snapshot = await store.getCleanupRecycleSnapshot(snapshotId);
  if (snapshot === undefined) return 0;
  const chunks = await store.listCleanupRecycleChunks(snapshotId);
  const emails: StoredEmail[] = [];
  const items: ExtractedItem[] = [];
  const overrides: OverrideEntry[] = [];
  const bodies: StoredEmailBodyExt[] = [];
  let chains: EventChainRecord[] | undefined;
  let nodes: EventNodeRecord[] | undefined;
  let reports: StoredReport[] | undefined;
  let syncRewinds: SyncRewindRecord[] | undefined;
  let syncCoverage: SyncCoverageRecord[] | undefined;
  let tombstoneEmailIds: string[] = [];
  for (const chunk of chunks) {
    const payload = parsePayload(chunk.payload);
    if (payload === null) continue;
    if (Array.isArray(payload.emails)) emails.push(...payload.emails);
    if (Array.isArray(payload.items)) items.push(...payload.items);
    if (Array.isArray(payload.overrides)) overrides.push(...payload.overrides);
    if (Array.isArray(payload.bodies)) bodies.push(...payload.bodies);
    if (Array.isArray(payload.chains)) chains = payload.chains;
    if (Array.isArray(payload.nodes)) nodes = payload.nodes;
    if (Array.isArray(payload.reports)) reports = payload.reports;
    if (Array.isArray(payload.syncRewinds)) syncRewinds = payload.syncRewinds;
    if (Array.isArray(payload.syncCoverage)) syncCoverage = payload.syncCoverage;
    if (Array.isArray(payload.tombstoneEmailIds)) tombstoneEmailIds = payload.tombstoneEmailIds;
  }
  const emailIds = uniqueIds(emails.map((email) => email.id));
  await store.transaction(
    "rw",
    [store.emails, store.items, store.reports, store.tombstones, store.event_chains, store.event_nodes, store.sync_rewinds, store.sync_coverage],
    async () => {
      if (emailIds.length > 0) {
        await store.items.where("emailId").anyOf(emailIds).delete();
      }
      if (emails.length > 0) await store.emails.bulkPut(emails);
      if (items.length > 0) await store.items.bulkPut(items);
      if (chains !== undefined && nodes !== undefined) {
        await store.event_chains.clear();
        await store.event_nodes.clear();
        if (chains.length > 0) await store.event_chains.bulkPut(chains);
        if (nodes.length > 0) await store.event_nodes.bulkPut(nodes);
      }
      if (reports !== undefined) {
        await store.reports.clear();
        if (reports.length > 0) await store.reports.bulkPut(reports);
      }
      if (syncRewinds !== undefined) {
        await store.sync_rewinds.clear();
        if (syncRewinds.length > 0) await store.sync_rewinds.bulkPut(syncRewinds);
      }
      if (syncCoverage !== undefined) {
        await store.sync_coverage.clear();
        if (syncCoverage.length > 0) await store.sync_coverage.bulkPut(syncCoverage);
      }
      if (tombstoneEmailIds.length > 0) {
        await store.tombstones.bulkDelete(tombstoneEmailIds);
      }
    },
  );
  for (const entry of overrides) saveEmailOverride(entry.override);
  if (bodies.length > 0) await (opts?.bodyDb ?? bodyStore).bodies.bulkPut(bodies);
  invalidateEmailIndex(store);
  if (opts?.release !== false) await store.deleteCleanupRecycleSnapshot(snapshotId);
  return emails.length;
}

export async function restoreCleanupRecycleSnapshotsByDelta(
  store: CleverInboxStore,
  deltaId: string,
  opts?: RestoreCleanupRecycleOptions,
): Promise<number> {
  const ids = await store.listCleanupRecycleSnapshotIdsByDelta(deltaId);
  let restored = 0;
  for (const id of ids) restored += await restoreCleanupRecycleSnapshot(store, id, opts);
  return restored;
}