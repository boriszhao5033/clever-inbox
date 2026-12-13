import Dexie, { type Table } from "dexie";
import {
  ModelSlotConfigSchema, PROMPT_STAGE_IDS, RulesConfigSchema,
  type ChatDeltaEmailChunkRecord, type ChatDeltaRecord, type ConfigSnapshot, type DataRepairCheckpointRecord, type GlobalCheckpointRecord, type ModelSlotConfig,
  type NamedKeyMeta, type NamedKeySecretRow, type NamedKeySummary, type PromptPolicyRecord,
  type PromptStageId, type PromptUpdateSource, type RulePriority, type RulesConfig, type SlotBinding,
  type SlotName, type ScopedEventChainInverseDelta, type StoredChatSessionRow, type StoredManualOverrideRow,
  type StoredTrackedProjectRow,
} from "../types/config";
import type { EmailCursor } from "../types/adapter";
import type { EmailTranslationRecord, EventChainRecord, EventChainSuppressionRecord, EventNodeRecord, ExtractedItem, StoredEmail, StoredReport } from "../types/email";
import type { LocaleCode } from "../types/i18n";
import { createDefaultConfig } from "../presets/defaultRules";
import { sanitizeEditableDirective } from "./prompts";
import { FACTORY_PROMPT_VERSION, getFactoryStageDirective } from "../config/defaultPrompts";
import { MAX_TAGS_PER_EMAIL, sanitizeExtractedItemsForEmail } from "./tagHygiene";
import { MAX_EVENT_CHAIN_NODES } from "./eventChains";
import {
  deleteNamedKeyImpl, deleteSlotBindingImpl, listMaskedSlotsImpl, listNamedKeysImpl,
  resolveSlotConfigImpl, saveNamedKeyImpl, saveSlotBindingImpl, type SaveNamedKeyInput,
} from "./namedKeys";
export const MAX_CONFIG_SNAPSHOTS = 10;
export const MAX_GLOBAL_CHECKPOINTS = 50;
export class EventChainNodeLimitError extends Error {
  readonly code = "CHAIN_NODE_LIMIT_EXCEEDED";
  readonly limit = MAX_EVENT_CHAIN_NODES;
  constructor() {
    super("Event chain node limit reached");
    this.name = "EventChainNodeLimitError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}
export function isEventChainNodeLimitError(error: unknown): error is EventChainNodeLimitError {
  return error instanceof EventChainNodeLimitError;
}

export const SYNC_COVERAGE_SAFETY_OVERLAP_MS = 120_000;

export interface SyncTimeInterval {
  fromTs: number;
  toTs: number;
}

export interface SyncCoverageRecord {
  accountId: string;
  intervals: SyncTimeInterval[];
  lastSyncedAt: number;
}

export function mergeIntervals(intervals: readonly SyncTimeInterval[]): SyncTimeInterval[] {
  const normalized: SyncTimeInterval[] = [];
  for (const interval of intervals) {
    if (typeof interval.fromTs !== "number" || typeof interval.toTs !== "number") continue;
    if (!Number.isFinite(interval.fromTs) || !Number.isFinite(interval.toTs)) continue;
    if (interval.toTs < interval.fromTs) continue;
    const fromTs = Math.max(0, Math.floor(interval.fromTs));
    const toTs = Math.max(fromTs, Math.floor(interval.toTs));
    normalized.push({ fromTs, toTs });
  }
  normalized.sort((a, b) => a.fromTs - b.fromTs || a.toTs - b.toTs);
  const merged: SyncTimeInterval[] = [];
  for (const next of normalized) {
    const current = merged[merged.length - 1];
    if (current === undefined) {
      merged.push({ fromTs: next.fromTs, toTs: next.toTs });
      continue;
    }
    if (next.fromTs <= current.toTs + 1) {
      current.toTs = Math.max(current.toTs, next.toTs);
    } else {
      merged.push({ fromTs: next.fromTs, toTs: next.toTs });
    }
  }
  return merged;
}

export function subtractInterval(intervals: readonly SyncTimeInterval[], cutFromTs: number, cutToTs: number): SyncTimeInterval[] {
  const merged = mergeIntervals(intervals);
  const cutFrom = Math.floor(cutFromTs);
  const cutTo = Math.floor(cutToTs);
  const result: SyncTimeInterval[] = [];
  for (const c of merged) {
    if (c.toTs < cutFrom || c.fromTs > cutTo) {
      result.push({ fromTs: c.fromTs, toTs: c.toTs });
      continue;
    }
    if (c.fromTs < cutFrom) {
      const leftTo = cutFrom - 1;
      if (leftTo >= c.fromTs) result.push({ fromTs: c.fromTs, toTs: leftTo });
    }
    if (c.toTs > cutTo) {
      const rightFrom = cutTo + 1;
      if (c.toTs >= rightFrom) result.push({ fromTs: rightFrom, toTs: c.toTs });
    }
  }
  return mergeIntervals(result);
}

export function computeUncoveredSyncWindows(
  requestedFromTs: number,
  requestedToTs: number,
  coveredIntervals: readonly SyncTimeInterval[],
  overlapMs: number = SYNC_COVERAGE_SAFETY_OVERLAP_MS,
): SyncTimeInterval[] {
  const reqFrom = Math.max(0, Math.floor(requestedFromTs));
  const reqTo = Math.max(reqFrom, Math.floor(requestedToTs));
  const covered = mergeIntervals(coveredIntervals);
  if (covered.length === 0) return [{ fromTs: reqFrom, toTs: reqTo }];
  const safeOverlap = Number.isFinite(overlapMs) ? Math.max(0, Math.floor(overlapMs)) : SYNC_COVERAGE_SAFETY_OVERLAP_MS;
  const skips: SyncTimeInterval[] = [];
  for (const c of covered) {
    const effectiveFrom = reqFrom < c.fromTs ? c.fromTs + safeOverlap : c.fromTs;
    const effectiveTo = reqTo >= c.toTs ? c.toTs - safeOverlap : c.toTs;
    if (effectiveFrom < effectiveTo) skips.push({ fromTs: effectiveFrom, toTs: effectiveTo });
  }
  const windows: SyncTimeInterval[] = [];
  let cursor = reqFrom;
  for (const skip of skips) {
    if (skip.toTs <= cursor) continue;
    if (skip.fromTs >= reqTo) break;
    if (skip.fromTs > cursor) windows.push({ fromTs: cursor, toTs: Math.min(reqTo, skip.fromTs) });
    cursor = Math.max(cursor, skip.toTs);
  }
  if (cursor < reqTo || (windows.length === 0 && reqFrom === reqTo)) {
    windows.push({ fromTs: cursor, toTs: reqTo });
  }
  return mergeIntervals(windows);
}
export interface ActiveConfigRow {
  key: "active";
  config: RulesConfig;
  updatedAt: number;
}
export interface MaskedSlotSummary {
  slot: SlotName;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  usePrimarySlot: boolean;
  keyId?: string;
  keyName?: string;
}
export interface PurgeFilter {
  beforeTs?: number;
  ruleIds?: ReadonlyArray<string | null>;
  priorities?: readonly RulePriority[];
  onlyIgnored?: boolean;
}
export interface PurgeResult {
  deletedEmails: number;
  deletedItems: number;
}
export interface SyncRewindRecord {
  accountId: string;
  rewindToTs: number;
  updatedAt: number;
}
export type CleanupTombstoneSource = "manual" | "ai";
export interface CleanupTombstoneRecord {
  emailId: string;
  accountId: string;
  accountName?: string;
  subject: string;
  sender: string;
  receivedAt: number;
  clearedAt: number;
  source: CleanupTombstoneSource;
}
export type CleanupRecycleMode = "hard_clear" | "tombstone_clear";
export interface CleanupRecycleSnapshotRecord {
  id: string;
  proposalId: string;
  deltaId: string;
  createdAt: number;
  expiresAt: number;
  mode: CleanupRecycleMode;
  emailCount: number;
  chunkCount: number;
}
export interface CleanupRecycleChunkRecord {
  id: string;
  snapshotId: string;
  chunkIndex: number;
  payload: string;
}
export class CleverInboxStore extends Dexie {
  secrets!: Table<ModelSlotConfig, SlotName>;
  emails!: Table<StoredEmail, string>;
  items!: Table<ExtractedItem, string>;
  reports!: Table<StoredReport, string>;
  config!: Table<ActiveConfigRow, "active">;
  config_history!: Table<ConfigSnapshot, number>;
  named_keys!: Table<NamedKeyMeta, string>;
  named_secrets!: Table<NamedKeySecretRow, string>;
  slot_bindings!: Table<SlotBinding, SlotName>;
  tombstones!: Table<CleanupTombstoneRecord, string>;
  sync_rewinds!: Table<SyncRewindRecord, string>;
  prompt_policies!: Table<PromptPolicyRecord, PromptStageId>;
  checkpoints!: Table<GlobalCheckpointRecord, string>;
  chat_deltas!: Table<ChatDeltaRecord, string>;
  chat_delta_chunks!: Table<ChatDeltaEmailChunkRecord, string>;
  event_chains!: Table<EventChainRecord, string>;
  event_nodes!: Table<EventNodeRecord, string>;
  event_chain_suppressions!: Table<EventChainSuppressionRecord, string>;
  email_translations!: Table<EmailTranslationRecord, string>;
  repair_checkpoints!: Table<DataRepairCheckpointRecord, "active">;
  cleanup_recycle_snapshots!: Table<CleanupRecycleSnapshotRecord, string>;
  cleanup_recycle_chunks!: Table<CleanupRecycleChunkRecord, string>;
  chat_sessions!: Table<StoredChatSessionRow, string>;
  tracked_projects!: Table<StoredTrackedProjectRow, string>;
  manual_overrides!: Table<StoredManualOverrideRow, string>;
  sync_coverage!: Table<SyncCoverageRecord, string>;
  constructor(dbName = "CleverInboxDB") {
    super(dbName);
    this.version(1).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
    });
    this.version(2).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
    });
    this.version(3).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
    });
    this.version(4).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
    });
    this.version(5).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
    });
    this.version(6).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
    });
    this.version(7).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
    });
    this.version(8).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
      email_translations: "&cacheKey, emailId, targetLanguage, createdAt",
    });
    this.version(9).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
      email_translations: "&cacheKey, emailId, targetLanguage, createdAt",
      repair_checkpoints: "&id, updatedAt",
    });
    this.version(10).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
      email_translations: "&cacheKey, emailId, targetLanguage, createdAt",
      repair_checkpoints: "&id, updatedAt",
      cleanup_recycle_snapshots: "&id, proposalId, deltaId, expiresAt, createdAt",
      cleanup_recycle_chunks: "&id, snapshotId, [snapshotId+chunkIndex]",
    });
    this.version(11).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
      email_translations: "&cacheKey, emailId, targetLanguage, createdAt",
      repair_checkpoints: "&id, updatedAt",
      cleanup_recycle_snapshots: "&id, proposalId, deltaId, expiresAt, createdAt",
      cleanup_recycle_chunks: "&id, snapshotId, [snapshotId+chunkIndex]",
      event_chain_suppressions: "&id, topicKey, projectId, updatedAt",
    });
    this.version(12).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
      email_translations: "&cacheKey, emailId, targetLanguage, createdAt",
      repair_checkpoints: "&id, updatedAt",
      cleanup_recycle_snapshots: "&id, proposalId, deltaId, expiresAt, createdAt",
      cleanup_recycle_chunks: "&id, snapshotId, [snapshotId+chunkIndex]",
      event_chain_suppressions: "&id, topicKey, projectId, updatedAt",
      chat_sessions: "&id, updatedAt, createdAt",
      tracked_projects: "&id, setName, updatedAt",
      manual_overrides: "&emailId, updatedAt",
    });
    this.version(13).stores({
      secrets: "&slot",
      emails: "&id, accountId, receivedAt, [accountId+receivedAt], status, syncBatchId",
      items: "&id, emailId, ruleId, syncBatchId, receivedAt, importanceScore",
      reports: "&id, createdAt, batchId",
      config: "&key",
      config_history: "++id, createdAt",
      named_keys: "&id, name",
      named_secrets: "&id",
      slot_bindings: "&slot, keyId",
      tombstones: "&emailId, accountId, receivedAt, clearedAt, source",
      sync_rewinds: "&accountId",
      prompt_policies: "&stage, updatedAt",
      checkpoints: "&id, createdAt",
      chat_deltas: "&id, seq, sessionId, userTurnId, assistantTurnId, createdAt",
      chat_delta_chunks: "&id, deltaId, sessionId, [deltaId+chunkIndex]",
      event_chains: "&id, topicKey, projectId, canonicalStage, lastActivityAt, updatedAt",
      event_nodes: "&id, chainId, emailId, source, occurredAt",
      email_translations: "&cacheKey, emailId, targetLanguage, createdAt",
      repair_checkpoints: "&id, updatedAt",
      cleanup_recycle_snapshots: "&id, proposalId, deltaId, expiresAt, createdAt",
      cleanup_recycle_chunks: "&id, snapshotId, [snapshotId+chunkIndex]",
      event_chain_suppressions: "&id, topicKey, projectId, updatedAt",
      chat_sessions: "&id, updatedAt, createdAt",
      tracked_projects: "&id, setName, updatedAt",
      manual_overrides: "&emailId, updatedAt",
      sync_coverage: "&accountId, lastSyncedAt",
    });
  }

  async putCleanupRecycleSnapshot(record: CleanupRecycleSnapshotRecord): Promise<void> {
    await this.cleanup_recycle_snapshots.put(record);
  }
  async putCleanupRecycleChunks(chunks: readonly CleanupRecycleChunkRecord[]): Promise<void> {
    if (chunks.length === 0) return;
    await this.cleanup_recycle_chunks.bulkPut([...chunks]);
  }
  async getCleanupRecycleSnapshot(id: string): Promise<CleanupRecycleSnapshotRecord | undefined> {
    return this.cleanup_recycle_snapshots.get(id);
  }
  async findCleanupRecycleSnapshotByProposal(proposalId: string): Promise<CleanupRecycleSnapshotRecord | undefined> {
    return this.cleanup_recycle_snapshots.where("proposalId").equals(proposalId).first();
  }
  async listCleanupRecycleSnapshotIdsByDelta(deltaId: string): Promise<string[]> {
    const rows = await this.cleanup_recycle_snapshots.where("deltaId").equals(deltaId).toArray();
    return rows.map((row) => row.id);
  }
  async listCleanupRecycleChunks(snapshotId: string): Promise<CleanupRecycleChunkRecord[]> {
    const rows = await this.cleanup_recycle_chunks.where("snapshotId").equals(snapshotId).toArray();
    return rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  }
  async deleteCleanupRecycleSnapshot(id: string): Promise<void> {
    await this.transaction("rw", this.cleanup_recycle_snapshots, this.cleanup_recycle_chunks, async () => {
      await this.cleanup_recycle_chunks.where("snapshotId").equals(id).delete();
      await this.cleanup_recycle_snapshots.delete(id);
    });
  }
  async releaseCleanupRecycleSnapshot(id: string): Promise<void> {
    await this.deleteCleanupRecycleSnapshot(id);
  }
  async pruneExpiredCleanupRecycleSnapshots(now = Date.now()): Promise<string[]> {
    const expired = await this.cleanup_recycle_snapshots.where("expiresAt").belowOrEqual(now).toArray();
    const ids = expired.map((row) => row.id);
    for (const id of ids) await this.deleteCleanupRecycleSnapshot(id);
    return ids;
  }  private async resolveMaxTagsPerEmail(): Promise<number> {
    const row = await this.config.get("active");
    return row?.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL;
  }
  async saveSecret(slotConfig: ModelSlotConfig): Promise<void> {
    await this.secrets.put(ModelSlotConfigSchema.parse(slotConfig));
    await this.slot_bindings.delete(slotConfig.slot);
  }
  async getSecret(slot: SlotName): Promise<ModelSlotConfig | undefined> {
    return this.secrets.get(slot);
  }
  async deleteSecret(slot: SlotName): Promise<void> {
    await this.secrets.delete(slot);
    await this.slot_bindings.delete(slot);
  }
  async resolveSlotConfig(slot: SlotName): Promise<ModelSlotConfig | undefined> {
    return resolveSlotConfigImpl(this, slot);
  }
  async listMaskedSlots(): Promise<MaskedSlotSummary[]> {
    return listMaskedSlotsImpl(this);
  }
  async listNamedKeys(): Promise<NamedKeySummary[]> {
    return listNamedKeysImpl(this);
  }

  async listSlotBindings(): Promise<SlotBinding[]> {
    return this.slot_bindings.toArray();
  }
  async saveNamedKey(input: SaveNamedKeyInput): Promise<NamedKeySummary> {
    return saveNamedKeyImpl(this, input);
  }
  async deleteNamedKey(id: string): Promise<void> {
    return deleteNamedKeyImpl(this, id);
  }
  async saveSlotBinding(binding: SlotBinding): Promise<void> {
    return saveSlotBindingImpl(this, binding);
  }
  async deleteSlotBinding(slot: SlotName): Promise<void> {
    return deleteSlotBindingImpl(this, slot);
  }
  async getEmailTranslation(cacheKey: string): Promise<EmailTranslationRecord | undefined> {
    return this.email_translations.get(cacheKey);
  }
  async putEmailTranslation(record: EmailTranslationRecord): Promise<EmailTranslationRecord> {
    await this.email_translations.put(record);
    return record;
  }
  async deleteEmailTranslationsForEmails(emailIds: readonly string[]): Promise<void> {
    const ids = [...new Set(emailIds.filter((id) => typeof id === "string" && id.trim().length > 0))];
    if (ids.length === 0) return;
    await this.email_translations.where("emailId").anyOf(ids).delete();
  }
  async getConfig(initialLocale: LocaleCode = "en-US"): Promise<RulesConfig> {
    const row = await this.config.get("active");
    if (row) {
      const raw: unknown = row.config;
      const parsed = RulesConfigSchema.safeParse(raw);
      if (parsed.success) {
        if (JSON.stringify(parsed.data) !== JSON.stringify(raw)) {
          await this.config.put({ key: "active", config: parsed.data, updatedAt: Date.now() });
        }
        return parsed.data;
      }
      const defaultGlobal = createDefaultConfig({ uiLocale: initialLocale }).global;
      const record = typeof raw === "object" && raw !== null ? raw as Record<string, unknown> : {};
      const rawGlobal = typeof record["global"] === "object" && record["global"] !== null
        ? record["global"] as Record<string, unknown>
        : {};
      const merged: Record<string, unknown> = { ...record, global: { ...defaultGlobal, ...rawGlobal } };
      const reparsed = RulesConfigSchema.safeParse(merged);
      if (reparsed.success) {
        await this.config.put({ key: "active", config: reparsed.data, updatedAt: Date.now() });
        return reparsed.data;
      }
      return row.config;
    }
    const created = createDefaultConfig({ uiLocale: initialLocale });
    await this.config.put({ key: "active", config: created, updatedAt: Date.now() });
    return created;
  }
  async saveConfigWithSnapshot(
    nextConfig: RulesConfig,
    patchSummary: string,
  ): Promise<{ snapshotId: number; newConfig: RulesConfig }> {
    const parsed = RulesConfigSchema.parse(nextConfig);
    return this.transaction("rw", this.config, this.config_history, this.prompt_policies, async () => {
      const active = await this.config.get("active");
      const current = active?.config ?? createDefaultConfig({ uiLocale: parsed.global.ui_locale });
      const snapshotId = await this.config_history.add({ createdAt: Date.now(), patchSummary, config: current });
      const keys = await this.config_history.orderBy("id").primaryKeys();
      if (keys.length > MAX_CONFIG_SNAPSHOTS) {
        await this.config_history.bulkDelete(keys.slice(0, keys.length - MAX_CONFIG_SNAPSHOTS));
      }
      const languageChanged = current.global.output_language !== parsed.global.output_language;
      if (languageChanged) {
        const rows = await this.prompt_policies.toArray();
        for (const row of rows) {
          if (row.source !== "default") continue;
          await this.prompt_policies.put({ ...row, directive: getFactoryStageDirective(row.stage, parsed.global.output_language) });
        }
      }
      await this.config.put({ key: "active", config: parsed, updatedAt: Date.now() });
      return { snapshotId, newConfig: parsed };
    });
  }
  async listSnapshots(): Promise<ConfigSnapshot[]> {
    return this.config_history.orderBy("id").reverse().toArray();
  }
  async rollbackToSnapshot(snapshotId: number): Promise<RulesConfig> {
    return this.transaction("rw", this.config, this.config_history, async () => {
      const snap = await this.config_history.get(snapshotId);
      if (!snap) throw new Error(`Snapshot ${snapshotId} not found`);
      const restored = RulesConfigSchema.parse(snap.config);
      await this.config.put({ key: "active", config: restored, updatedAt: Date.now() });
      return restored;
    });
  }
  private async resolveActiveOutputLanguage(): Promise<string> {
    const row = await this.config.get("active");
    return row?.config.global.output_language ?? "en-US";
  }
  async getPromptPolicy(stage: PromptStageId): Promise<PromptPolicyRecord> {
    const lang = await this.resolveActiveOutputLanguage();
    const row = await this.prompt_policies.get(stage);
    if (row === undefined) {
      return { stage, directive: getFactoryStageDirective(stage, lang), version: 1, updatedAt: 0, source: "default", factoryVersion: FACTORY_PROMPT_VERSION };
    }
    if (row.source === "default") {
      if (row.factoryVersion !== FACTORY_PROMPT_VERSION) {
        const upgraded: PromptPolicyRecord = {
          ...row,
          directive: getFactoryStageDirective(stage, lang),
          factoryVersion: FACTORY_PROMPT_VERSION,
          updatedAt: Date.now(),
        };
        await this.prompt_policies.put(upgraded);
        return upgraded;
      }
      return { ...row, directive: getFactoryStageDirective(stage, lang) };
    }
    return row;
  }
  async listPromptPolicies(): Promise<Record<PromptStageId, PromptPolicyRecord>> {
    const lang = await this.resolveActiveOutputLanguage();
    const rows = await this.prompt_policies.toArray();
    const byStage = new Map<PromptStageId, PromptPolicyRecord>(rows.map((row) => [row.stage, row] as const));
    const result = {} as Record<PromptStageId, PromptPolicyRecord>;
    for (const stage of PROMPT_STAGE_IDS) {
      const stored = byStage.get(stage);
      if (stored === undefined) {
        result[stage] = { stage, directive: getFactoryStageDirective(stage, lang), version: 1, updatedAt: 0, source: "default", factoryVersion: FACTORY_PROMPT_VERSION };
      } else if (stored.source === "default") {
        const directive = getFactoryStageDirective(stage, lang);
        result[stage] = {
          ...stored,
          directive,
          factoryVersion: FACTORY_PROMPT_VERSION,
        };
        if (stored.factoryVersion !== FACTORY_PROMPT_VERSION || stored.directive !== directive) {
          await this.prompt_policies.put({ ...stored, directive, factoryVersion: FACTORY_PROMPT_VERSION });
        }
      } else {
        result[stage] = stored;
      }
    }
    return result;
  }
  async migratePromptPolicies(): Promise<{ upgradedStages: PromptStageId[]; outdatedCustomStages: PromptStageId[] }> {
    const lang = await this.resolveActiveOutputLanguage();
    const rows = await this.prompt_policies.toArray();
    const byStage = new Map<PromptStageId, PromptPolicyRecord>(rows.map((row) => [row.stage, row] as const));
    const upgradedStages: PromptStageId[] = [];
    const outdatedCustomStages: PromptStageId[] = [];
    for (const stage of PROMPT_STAGE_IDS) {
      const stored = byStage.get(stage);
      if (stored === undefined) continue;
      if (stored.source === "default") {
        if (stored.factoryVersion !== FACTORY_PROMPT_VERSION) {
          await this.prompt_policies.put({
            ...stored,
            directive: getFactoryStageDirective(stage, lang),
            factoryVersion: FACTORY_PROMPT_VERSION,
            updatedAt: Date.now(),
          });
          upgradedStages.push(stage);
        }
      } else if (stored.factoryVersion !== FACTORY_PROMPT_VERSION) {
        outdatedCustomStages.push(stage);
      }
    }
    return { upgradedStages, outdatedCustomStages };
  }
  async acknowledgePromptFactoryVersion(stage?: PromptStageId): Promise<void> {
    const lang = await this.resolveActiveOutputLanguage();
    const stages: readonly PromptStageId[] = stage === undefined ? PROMPT_STAGE_IDS : [stage];
    for (const id of stages) {
      const existing = await this.prompt_policies.get(id);
      await this.prompt_policies.put({
        stage: id,
        directive: getFactoryStageDirective(id, lang),
        version: (existing?.version ?? 1) + (existing === undefined ? 0 : 1),
        updatedAt: Date.now(),
        source: "default",
        factoryVersion: FACTORY_PROMPT_VERSION,
      });
    }
  }
  async getPromptDirectives(): Promise<Record<PromptStageId, string>> {
    const lang = await this.resolveActiveOutputLanguage();
    const policies = await this.listPromptPolicies();
    const result = {} as Record<PromptStageId, string>;
    for (const stage of PROMPT_STAGE_IDS) {
      const record = policies[stage];
      result[stage] = record.source === "default" ? getFactoryStageDirective(stage, lang) : record.directive;
    }
    return result;
  }
  async savePromptPolicy(
    stage: PromptStageId,
    directive: string,
    source: Exclude<PromptUpdateSource, "default"> = "manual",
    opts?: { preserveFactoryVersion?: boolean },
  ): Promise<PromptPolicyRecord> {
    const existing = await this.prompt_policies.get(stage);
    const record: PromptPolicyRecord = {
      stage,
      directive: sanitizeEditableDirective(directive),
      version: (existing?.version ?? 1) + 1,
      updatedAt: Date.now(),
      source,
      factoryVersion: opts?.preserveFactoryVersion === true && existing !== undefined
        ? existing.factoryVersion
        : FACTORY_PROMPT_VERSION,
    };
    await this.prompt_policies.put(record);
    return record;
  }
  async resetPromptPolicy(stage: PromptStageId, source: PromptUpdateSource = "default"): Promise<PromptPolicyRecord> {
    const existing = await this.prompt_policies.get(stage);
    const lang = await this.resolveActiveOutputLanguage();
    const record: PromptPolicyRecord = {
      stage,
      directive: getFactoryStageDirective(stage, lang),
      version: (existing?.version ?? 1) + 1,
      updatedAt: Date.now(),
      source,
      factoryVersion: FACTORY_PROMPT_VERSION,
    };
    await this.prompt_policies.put(record);
    return record;
  }  async resetAllPromptPolicies(): Promise<Record<PromptStageId, PromptPolicyRecord>> {
    const result = {} as Record<PromptStageId, PromptPolicyRecord>;
    for (const stage of PROMPT_STAGE_IDS) {
      result[stage] = await this.resetPromptPolicy(stage);
    }
    return result;
  }
  async listAccountCursors(): Promise<EmailCursor[]> {
    const cursors = new Map<string, EmailCursor>();
    for (const email of await this.emails.toArray()) {
      const key = `${email.accountId}\u0000${email.folderId ?? `name:${email.folderName}`}`;
      const previous = cursors.get(key);
      if (previous === undefined) {
        cursors.set(key, { accountId: email.accountId, folderId: email.folderId, folderName: email.folderName, lastTimestamp: email.receivedAt });
      } else if (email.receivedAt > previous.lastTimestamp) previous.lastTimestamp = email.receivedAt;
    }
    return [...cursors.values()].sort((a, b) =>
      a.accountId.localeCompare(b.accountId) ||
      (a.folderId ?? a.folderName ?? "").localeCompare(b.folderId ?? b.folderName ?? ""));
  }
  async saveEmailItems(emailId: string, newItems: readonly ExtractedItem[]): Promise<void> {
    const maxTagsPerEmail = await this.resolveMaxTagsPerEmail();
    const sanitized = sanitizeExtractedItemsForEmail(newItems, undefined, maxTagsPerEmail);
    await this.transaction("rw", [this.items, this.emails], async () => {
      const existingItems = await this.items.where("emailId").equals(emailId).toArray();
      const existingEmail = await this.emails.get(emailId);
      const wasRadarAck = existingEmail?.radarAcknowledged === true
        || existingItems.some((item) => item.radarAcknowledged === true)
        || newItems.some((item) => item.radarAcknowledged === true);
      await this.items.where("emailId").equals(emailId).delete();
      let itemsToPut = sanitized;
      if (wasRadarAck) {
        if (existingEmail !== undefined && existingEmail.radarAcknowledged !== true) {
          await this.emails.put({ ...existingEmail, radarAcknowledged: true });
        }
        itemsToPut = sanitized.map((item) => ({ ...item, radarAcknowledged: true }));
      }
      if (itemsToPut.length > 0) await this.items.bulkPut(itemsToPut);
    });
  }
  async putEmailItems(newItems: readonly ExtractedItem[]): Promise<void> {
    if (newItems.length === 0) return;
    const maxTagsPerEmail = await this.resolveMaxTagsPerEmail();
    const groups = new Map<string, ExtractedItem[]>();
    for (const item of newItems) {
      const bucket = groups.get(item.emailId);
      if (bucket === undefined) groups.set(item.emailId, [item]);
      else bucket.push(item);
    }
    const sanitized: ExtractedItem[] = [];
    for (const group of groups.values()) sanitized.push(...sanitizeExtractedItemsForEmail(group, undefined, maxTagsPerEmail));
    await this.items.bulkPut(sanitized);
  }
  async setIgnored(
    target: { emailIds?: readonly string[]; itemIds?: readonly string[] },
    ignored: boolean,
  ): Promise<void> {
    await this.transaction("rw", this.emails, this.items, async () => {
      for (const emailId of target.emailIds ?? []) {
        const email = await this.emails.get(emailId);
        if (email) await this.emails.put({ ...email, isIgnored: ignored });
        await this.items.where("emailId").equals(emailId).modify((item) => {
          item.isIgnored = ignored;
        });
      }
      for (const itemId of target.itemIds ?? []) {
        const item = await this.items.get(itemId);
        if (item) await this.items.put({ ...item, isIgnored: ignored });
      }
    });
  }
  async getTombstoneIdSet(): Promise<Set<string>> {
    const keys = await this.tombstones.toCollection().primaryKeys();
    return new Set(keys);
  }
  async hasTombstone(emailId: string): Promise<boolean> {
    return (await this.tombstones.get(emailId)) !== undefined;
  }
  async putTombstones(records: readonly CleanupTombstoneRecord[]): Promise<void> {
    if (records.length === 0) return;
    await this.tombstones.bulkPut([...records]);
  }
  async listTombstones(): Promise<CleanupTombstoneRecord[]> {
    return this.tombstones.orderBy("clearedAt").reverse().toArray();
  }
  async deleteTombstones(emailIds: readonly string[]): Promise<number> {
    if (emailIds.length === 0) return 0;
    const rows = await this.tombstones.bulkGet([...emailIds]);
    const existing = rows.filter((row): row is CleanupTombstoneRecord => row !== undefined);
    await this.tombstones.bulkDelete([...emailIds]);
    await this.recordRewindsForRemoved(existing);
    return existing.length;
  }
  async clearAllTombstones(): Promise<void> {
    const existing = await this.tombstones.toArray();
    await this.tombstones.clear();
    await this.recordRewindsForRemoved(existing);
  }
  async recordSyncRewind(accountId: string, rewindToTs: number, opts?: { preserveNewerCoverage?: boolean }): Promise<void> {
    const id = typeof accountId === "string" ? accountId.trim() : "";
    if (id.length === 0) return;
    const safeTs = typeof rewindToTs === "number" && Number.isFinite(rewindToTs)
      ? Math.max(0, Math.floor(rewindToTs))
      : 0;
    const existing = await this.sync_rewinds.get(id);
    const nextTs = existing === undefined ? safeTs : Math.min(existing.rewindToTs, safeTs);
    await this.sync_rewinds.put({ accountId: id, rewindToTs: nextTs, updatedAt: Date.now() });
    if (opts?.preserveNewerCoverage !== true) {
      await this.carveOutSyncCoverage(id, safeTs, Number.MAX_SAFE_INTEGER);
    }
  }
  async getEffectiveSyncCursors(): Promise<{ cursors: EmailCursor[]; rewoundAccounts: string[] }> {
    const cursors = await this.listAccountCursors();
    const rewinds = await this.sync_rewinds.toArray();
    if (rewinds.length === 0) return { cursors, rewoundAccounts: [] };
    const rewindMap = new Map<string, number>();
    for (const rewind of rewinds) rewindMap.set(rewind.accountId, rewind.rewindToTs);
    const rewoundAccounts: string[] = [];
    const adjusted = cursors.map((cursor) => {
      const rewindToTs = rewindMap.get(cursor.accountId);
      if (rewindToTs === undefined || rewindToTs >= cursor.lastTimestamp) return cursor;
      if (!rewoundAccounts.includes(cursor.accountId)) rewoundAccounts.push(cursor.accountId);
      return { ...cursor, lastTimestamp: rewindToTs };
    });
    return { cursors: adjusted, rewoundAccounts };
  }
  async clearSyncRewinds(accountIds?: readonly string[]): Promise<void> {
    if (accountIds === undefined) {
      await this.sync_rewinds.clear();
      return;
    }
    const ids = [...new Set(accountIds.filter((id) => typeof id === "string" && id.trim().length > 0))];
    if (ids.length === 0) return;
    await this.sync_rewinds.bulkDelete(ids);
  }
  private async recordRewindsForRemoved(records: readonly CleanupTombstoneRecord[]): Promise<void> {
    const minByAccount = new Map<string, number>();
    for (const record of records) {
      const previous = minByAccount.get(record.accountId);
      if (previous === undefined || record.receivedAt < previous) minByAccount.set(record.accountId, record.receivedAt);
    }
    for (const [accountId, minReceivedAt] of minByAccount) {
      await this.recordSyncRewind(accountId, Math.max(0, minReceivedAt - 1));
    }
  }
  async listSyncRewinds(): Promise<SyncRewindRecord[]> {
    return this.sync_rewinds.toArray();
  }
  async initializeLegacySyncCoverageIfNeeded(): Promise<void> {
    if ((await this.sync_coverage.count()) > 0) return;
    if ((await this.emails.count()) === 0) return;
    const rawAccountKeys = await this.emails.orderBy("accountId").uniqueKeys();
    const rewinds = await this.listSyncRewinds();
    const rewindMap = new Map(rewinds.map((rewind) => [rewind.accountId, rewind.rewindToTs] as const));
    for (const rawKey of rawAccountKeys) {
      if (typeof rawKey !== "string") continue;
      const accountId = rawKey;
      if (accountId.trim().length === 0) continue;
      let earliestReceivedAt = Number.POSITIVE_INFINITY;
      let latestReceivedAt = Number.NEGATIVE_INFINITY;
      await this.emails
        .where("[accountId+receivedAt]")
        .between([accountId, 0], [accountId, Number.MAX_SAFE_INTEGER], true, true)
        .eachKey((key) => {
          if (!Array.isArray(key)) return;
          const receivedAt = key[1];
          if (typeof receivedAt !== "number" || !Number.isFinite(receivedAt)) return;
          if (receivedAt < earliestReceivedAt) earliestReceivedAt = receivedAt;
          if (receivedAt > latestReceivedAt) latestReceivedAt = receivedAt;
        });
      if (!Number.isFinite(earliestReceivedAt) || !Number.isFinite(latestReceivedAt)) continue;
      if (latestReceivedAt < earliestReceivedAt) continue;
      let intervals: SyncTimeInterval[] = [{ fromTs: earliestReceivedAt, toTs: latestReceivedAt }];
      const rewindToTs = rewindMap.get(accountId);
      if (rewindToTs !== undefined) {
        intervals = subtractInterval(intervals, rewindToTs, Number.MAX_SAFE_INTEGER);
      }
      if (intervals.length === 0) continue;
      await this.sync_coverage.put({ accountId, intervals, lastSyncedAt: Date.now() });
    }
  }
  async getSyncCoverage(accountId: string): Promise<SyncCoverageRecord | undefined> {
    return this.sync_coverage.get(accountId);
  }
  async listSyncCoverage(): Promise<SyncCoverageRecord[]> {
    return this.sync_coverage.toArray();
  }
  async mergeAccountSyncCoverage(
    accountId: string,
    newIntervals: readonly SyncTimeInterval[],
    syncedAt: number = Date.now(),
  ): Promise<SyncCoverageRecord> {
    const existing = await this.sync_coverage.get(accountId);
    const intervals = mergeIntervals([...(existing?.intervals ?? []), ...newIntervals]);
    const record: SyncCoverageRecord = { accountId, intervals, lastSyncedAt: syncedAt };
    await this.sync_coverage.put(record);
    return record;
  }
  async carveOutSyncCoverage(accountId: string, cutFromTs: number, cutToTs: number): Promise<void> {
    const existing = await this.sync_coverage.get(accountId);
    if (existing === undefined) return;
    const intervals = subtractInterval(existing.intervals, cutFromTs, cutToTs);
    if (intervals.length === 0) {
      await this.sync_coverage.delete(accountId);
      return;
    }
    await this.sync_coverage.put({ ...existing, intervals });
  }
  async purgeByFilter(filter: PurgeFilter): Promise<PurgeResult> {
    const beforeTs = filter.beforeTs;
    const ruleIds = filter.ruleIds;
    const priorities = filter.priorities;
    const hasBefore = beforeTs !== undefined;
    const hasRules = ruleIds !== undefined && ruleIds.length > 0;
    const hasPriorities = priorities !== undefined && priorities.length > 0;
    const onlyIgnored = filter.onlyIgnored === true;
    if (!hasBefore && !hasRules && !hasPriorities && !onlyIgnored) {
      return { deletedEmails: 0, deletedItems: 0 };
    }
    const isBefore = (ts: number): boolean => beforeTs === undefined || ts < beforeTs;
    const removedForCoverage: Array<{ accountId: string; receivedAt: number }> = [];
    const result = await this.transaction("rw", [this.emails, this.items, this.config, this.event_chains, this.event_nodes, this.email_translations], async () => {
      let deletedEmails = 0;
      let deletedItems = 0;
      const deletedEmailIdSet = new Set<string>();
      if (!hasRules && !hasPriorities) {
        for (const email of await this.emails.toArray()) {
          if (onlyIgnored && !email.isIgnored) continue;
          if (!isBefore(email.receivedAt)) continue;
          deletedItems += await this.items.where("emailId").equals(email.id).delete();
          removedForCoverage.push({ accountId: email.accountId, receivedAt: email.receivedAt });
          await this.emails.delete(email.id);
          deletedEmailIdSet.add(email.id);
          deletedEmails += 1;
        }
        if (onlyIgnored) {
          for (const item of await this.items.toArray()) {
            if (item.isIgnored && isBefore(item.receivedAt)) {
              await this.items.delete(item.id);
              deletedItems += 1;
            }
          }
        }
        await this.pruneEventChainsForDeletedEmails(deletedEmailIdSet);
        await this.deleteEmailTranslationsForEmails([...deletedEmailIdSet]);
        return { deletedEmails, deletedItems };
      }
      const priorityRuleIds = new Set<string>();
      if (hasPriorities) {
        const config = (await this.config.get("active"))?.config ?? createDefaultConfig();
        for (const rule of config.rules) {
          if (priorities?.includes(rule.priority)) priorityRuleIds.add(rule.id);
        }
      }
      const emailMap = new Map((await this.emails.toArray()).map((email) => [email.id, email] as const));
      const matched: ExtractedItem[] = [];
      for (const item of await this.items.toArray()) {
        if (!isBefore(item.receivedAt)) continue;
        if (hasRules && ruleIds?.includes(item.ruleId) !== true) continue;
        if (hasPriorities && (item.ruleId === null || !priorityRuleIds.has(item.ruleId))) continue;
        if (onlyIgnored && !item.isIgnored && emailMap.get(item.emailId)?.isIgnored !== true) continue;
        matched.push(item);
      }
      if (matched.length > 0) {
        const ids = matched.map((item) => item.id);
        const affectedEmailIds = new Set(matched.map((item) => item.emailId));
        await this.items.bulkDelete(ids);
        deletedItems += ids.length;
        for (const emailId of affectedEmailIds) {
          if ((await this.items.where("emailId").equals(emailId).count()) > 0) continue;
          const email = emailMap.get(emailId);
          if (!email || !isBefore(email.receivedAt)) continue;
          if (onlyIgnored && !email.isIgnored) continue;
          removedForCoverage.push({ accountId: email.accountId, receivedAt: email.receivedAt });
          await this.emails.delete(emailId);
          deletedEmailIdSet.add(emailId);
          deletedEmails += 1;
        }
      }
      await this.pruneEventChainsForDeletedEmails(deletedEmailIdSet);
      await this.deleteEmailTranslationsForEmails([...deletedEmailIdSet]);
      return { deletedEmails, deletedItems };
    });
    if (removedForCoverage.length > 0) {
      const rangeByAccount = new Map<string, { min: number; max: number }>();
      for (const entry of removedForCoverage) {
        const existing = rangeByAccount.get(entry.accountId);
        if (existing === undefined) {
          rangeByAccount.set(entry.accountId, { min: entry.receivedAt, max: entry.receivedAt });
        } else {
          if (entry.receivedAt < existing.min) existing.min = entry.receivedAt;
          if (entry.receivedAt > existing.max) existing.max = entry.receivedAt;
        }
      }
      for (const [accountId, range] of rangeByAccount) {
        await this.carveOutSyncCoverage(accountId, Math.max(0, range.min - 1), range.max + 1);
      }
    }
    return result;
  }
  async putCheckpoint(record: GlobalCheckpointRecord): Promise<GlobalCheckpointRecord> {
    await this.checkpoints.put(record);
    const rows = await this.checkpoints.orderBy("createdAt").toArray();
    const unpinned = rows.filter((row) => row.pinned !== true);
    if (unpinned.length > MAX_GLOBAL_CHECKPOINTS) {
      const overflow = unpinned.slice(0, unpinned.length - MAX_GLOBAL_CHECKPOINTS);
      await this.checkpoints.bulkDelete(overflow.map((row) => row.id));
    }
    return record;
  }
  async getCheckpoint(id: string): Promise<GlobalCheckpointRecord | undefined> {
    return this.checkpoints.get(id);
  }
  async listCheckpoints(): Promise<GlobalCheckpointRecord[]> {
    const rows = await this.checkpoints.toArray();
    return rows.sort((a, b) => b.createdAt - a.createdAt || (a.id < b.id ? 1 : a.id > b.id ? -1 : 0));
  }
  async deleteCheckpoint(id: string): Promise<void> {
    await this.checkpoints.delete(id);
  }
  async getRepairCheckpoint(): Promise<DataRepairCheckpointRecord | undefined> {
    return this.repair_checkpoints.get("active");
  }
  async putRepairCheckpoint(record: DataRepairCheckpointRecord): Promise<DataRepairCheckpointRecord> {
    await this.repair_checkpoints.put(record);
    return record;
  }
  async clearRepairCheckpoint(): Promise<void> {
    await this.repair_checkpoints.delete("active");
  }
  async setCheckpointPinned(id: string, pinned: boolean): Promise<GlobalCheckpointRecord | undefined> {
    const existing = await this.checkpoints.get(id);
    if (existing === undefined) return undefined;
    const updated: GlobalCheckpointRecord = { ...existing, pinned };
    await this.checkpoints.put(updated);
    const rows = await this.checkpoints.orderBy("createdAt").toArray();
    const unpinned = rows.filter((row) => row.pinned !== true);
    if (unpinned.length > MAX_GLOBAL_CHECKPOINTS) {
      const overflow = unpinned.slice(0, unpinned.length - MAX_GLOBAL_CHECKPOINTS);
      await this.checkpoints.bulkDelete(overflow.map((row) => row.id));
    }
    return updated;
  }
  async restorePromptPoliciesSnapshot(prompts: Partial<Record<PromptStageId, PromptPolicyRecord>>): Promise<void> {
    await this.transaction("rw", this.prompt_policies, async () => {
      for (const stage of PROMPT_STAGE_IDS) {
        const record = prompts[stage];
        if (record === undefined) continue;
        const existing = await this.prompt_policies.get(stage);
        await this.prompt_policies.put({
          stage,
          directive: record.directive,
          version: Math.max(record.version, (existing?.version ?? 1) + 1),
          updatedAt: Date.now(),
          source: record.source === "default" ? "default" : "rollback",
        });
      }
    });
  }
  async addChatDelta(record: ChatDeltaRecord): Promise<ChatDeltaRecord> {
    await this.chat_deltas.put(record);
    return record;
  }
  async listSessionChatDeltas(sessionId: string): Promise<ChatDeltaRecord[]> {
    const rows = await this.chat_deltas.where("sessionId").equals(sessionId).toArray();
    return rows.sort((a, b) => a.seq - b.seq);
  }
  async putChatDeltaChunk(chunk: ChatDeltaEmailChunkRecord): Promise<void> {
    await this.chat_delta_chunks.put(chunk);
  }
  async listChatDeltaChunks(deltaId: string): Promise<ChatDeltaEmailChunkRecord[]> {
    const rows = await this.chat_delta_chunks.where("deltaId").equals(deltaId).toArray();
    return rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
  }
  async iterateChatDeltaChunks(
    deltaId: string,
    onChunk: (chunk: ChatDeltaEmailChunkRecord) => Promise<void> | void,
  ): Promise<void> {
    const rows = await this.chat_delta_chunks.where("deltaId").equals(deltaId).toArray();
    rows.sort((a, b) => a.chunkIndex - b.chunkIndex);
    for (const chunk of rows) await onChunk(chunk);
  }
  async deleteChatDeltas(ids: readonly string[]): Promise<void> {
    if (ids.length === 0) return;
    const unique = [...ids];
    await this.transaction("rw", this.chat_deltas, this.chat_delta_chunks, async () => {
      await this.chat_deltas.bulkDelete(unique);
      await this.chat_delta_chunks.where("deltaId").anyOf(unique).delete();
    });
  }
  async clearSessionChatDeltas(sessionId: string): Promise<void> {
    await this.transaction("rw", this.chat_deltas, this.chat_delta_chunks, async () => {
      await this.chat_delta_chunks.where("sessionId").equals(sessionId).delete();
      await this.chat_deltas.where("sessionId").equals(sessionId).delete();
    });
  }
  async listEventChains(opts?: { includeArchived?: boolean; projectId?: string | null }): Promise<EventChainRecord[]> {
    const rows = await this.event_chains.toArray();
    const includeArchived = opts?.includeArchived === true;
    const projectFilter = opts?.projectId;
    return rows
      .filter((row) => {
        if (!includeArchived && row.isArchived === true) return false;
        if (projectFilter === undefined) return true;
        return projectFilter === null ? row.projectId === null : row.projectId === projectFilter;
      })
      .sort((a, b) => a.manualRank - b.manualRank || b.lastActivityAt - a.lastActivityAt);
  }
  async listEventNodes(chainId?: string): Promise<EventNodeRecord[]> {
    const rows = chainId === undefined
      ? await this.event_nodes.toArray()
      : await this.event_nodes.where("chainId").equals(chainId).toArray();
    return rows.sort((a, b) => a.occurredAt - b.occurredAt || a.createdAt - b.createdAt);
  }
  async putEventChain(chain: EventChainRecord): Promise<EventChainRecord> {
    await this.event_chains.put(chain);
    return chain;
  }
  async putEventNode(node: EventNodeRecord): Promise<EventNodeRecord> {
    const existing = await this.event_nodes.get(node.id);
    if (existing === undefined || existing.chainId !== node.chainId) {
      const count = await this.event_nodes.where("chainId").equals(node.chainId).count();
      if (count >= MAX_EVENT_CHAIN_NODES) throw new EventChainNodeLimitError();
    }
    await this.event_nodes.put(node);
    return node;
  }
  async deleteEventNode(nodeId: string): Promise<void> {
    const node = await this.event_nodes.get(nodeId);
    if (node === undefined) return;
    await this.transaction("rw", this.event_nodes, this.event_chains, async () => {
      await this.event_nodes.delete(nodeId);
      const chain = await this.event_chains.get(node.chainId);
      if (chain === undefined) return;
      const remaining = await this.event_nodes.where("chainId").equals(node.chainId).toArray();
      const lastActivityAt = remaining.reduce((max, row) => Math.max(max, row.occurredAt), 0);
      await this.event_chains.put({ ...chain, lastActivityAt: lastActivityAt > 0 ? lastActivityAt : chain.lastActivityAt, updatedAt: Date.now() });
    });
  }
  async listEventChainSuppressions(): Promise<EventChainSuppressionRecord[]> {
    return this.event_chain_suppressions.toArray();
  }
  async putEventChainSuppressions(rows: readonly EventChainSuppressionRecord[]): Promise<void> {
    if (rows.length === 0) return;
    await this.event_chain_suppressions.bulkPut([...rows]);
  }
  async deleteEventChainSuppressions(ids: readonly string[]): Promise<void> {
    const unique = [...new Set(ids.filter((id) => typeof id === "string" && id.trim().length > 0))];
    if (unique.length === 0) return;
    await this.event_chain_suppressions.bulkDelete(unique);
  }
  async replaceAllEventChainSuppressions(rows: readonly EventChainSuppressionRecord[]): Promise<void> {
    await this.transaction("rw", this.event_chain_suppressions, async () => {
      await this.event_chain_suppressions.clear();
      if (rows.length > 0) await this.event_chain_suppressions.bulkPut([...rows]);
    });
  }
  async replaceAllEventChainsAndNodes(
    chains: readonly EventChainRecord[],
    nodes: readonly EventNodeRecord[],
    suppressions?: readonly EventChainSuppressionRecord[],
  ): Promise<void> {
    const tables = suppressions === undefined
      ? [this.event_chains, this.event_nodes]
      : [this.event_chains, this.event_nodes, this.event_chain_suppressions];
    await this.transaction("rw", tables, async () => {
      await this.event_chains.clear();
      await this.event_nodes.clear();
      if (chains.length > 0) await this.event_chains.bulkPut([...chains]);
      if (nodes.length > 0) await this.event_nodes.bulkPut([...nodes]);
      if (suppressions !== undefined) {
        await this.event_chain_suppressions.clear();
        if (suppressions.length > 0) await this.event_chain_suppressions.bulkPut([...suppressions]);
      }
    });
  }
  async putChatSessionRow(row: StoredChatSessionRow): Promise<void> {
    await this.chat_sessions.put(row);
  }
  async bulkPutChatSessionRows(rows: readonly StoredChatSessionRow[]): Promise<void> {
    if (rows.length === 0) return;
    await this.chat_sessions.bulkPut([...rows]);
  }
  async deleteChatSessionRow(id: string): Promise<void> {
    await this.chat_sessions.delete(id);
  }
  async listChatSessionRows(): Promise<StoredChatSessionRow[]> {
    const rows = await this.chat_sessions.toArray();
    return rows.sort((a, b) => a.createdAt - b.createdAt);
  }
  async clearChatSessionRows(): Promise<void> {
    await this.chat_sessions.clear();
  }
  async putTrackedProjectRow(row: StoredTrackedProjectRow): Promise<void> {
    await this.tracked_projects.put(row);
  }
  async bulkPutTrackedProjectRows(rows: readonly StoredTrackedProjectRow[]): Promise<void> {
    if (rows.length === 0) return;
    await this.tracked_projects.bulkPut([...rows]);
  }
  async deleteTrackedProjectRow(id: string): Promise<void> {
    await this.tracked_projects.delete(id);
  }
  async listTrackedProjectRows(): Promise<StoredTrackedProjectRow[]> {
    const rows = await this.tracked_projects.toArray();
    return rows.sort((a, b) => a.updatedAt - b.updatedAt);
  }
  async replaceTrackedProjectRows(rows: readonly StoredTrackedProjectRow[]): Promise<void> {
    await this.transaction("rw", this.tracked_projects, async () => {
      await this.tracked_projects.clear();
      if (rows.length > 0) await this.tracked_projects.bulkPut([...rows]);
    });
  }
  async putManualOverrideRow(row: StoredManualOverrideRow): Promise<void> {
    await this.manual_overrides.put(row);
  }
  async bulkPutManualOverrideRows(rows: readonly StoredManualOverrideRow[]): Promise<void> {
    if (rows.length === 0) return;
    await this.manual_overrides.bulkPut([...rows]);
  }
  async deleteManualOverrideRow(emailId: string): Promise<void> {
    await this.manual_overrides.delete(emailId);
  }
  async bulkDeleteManualOverrideRows(emailIds: readonly string[]): Promise<void> {
    const ids = [...new Set(emailIds.filter((id) => typeof id === "string" && id.trim().length > 0))];
    if (ids.length === 0) return;
    await this.manual_overrides.bulkDelete(ids);
  }
  async listManualOverrideRows(): Promise<StoredManualOverrideRow[]> {
    return this.manual_overrides.toArray();
  }
  async replaceManualOverrideRows(rows: readonly StoredManualOverrideRow[]): Promise<void> {
    await this.transaction("rw", this.manual_overrides, async () => {
      await this.manual_overrides.clear();
      if (rows.length > 0) await this.manual_overrides.bulkPut([...rows]);
    });
  }
  async applyScopedEventChainDelta(delta: ScopedEventChainInverseDelta): Promise<void> {
    await this.transaction(
      "rw",
      [this.event_chains, this.event_nodes, this.event_chain_suppressions, this.items],
      async () => {
        if (delta.createdNodeIds.length > 0) await this.event_nodes.bulkDelete([...delta.createdNodeIds]);
        if (delta.upsertedNodesBefore.length > 0) await this.event_nodes.bulkPut([...delta.upsertedNodesBefore]);
        if (delta.createdChainIds.length > 0) await this.event_chains.bulkDelete([...delta.createdChainIds]);
        if (delta.upsertedChainsBefore.length > 0) await this.event_chains.bulkPut([...delta.upsertedChainsBefore]);
        if (delta.createdSuppressionIds.length > 0) await this.event_chain_suppressions.bulkDelete([...delta.createdSuppressionIds]);
        if (delta.upsertedSuppressionsBefore.length > 0) await this.event_chain_suppressions.bulkPut([...delta.upsertedSuppressionsBefore]);
        if (delta.affectedItemFlags.length > 0) {
          const flags = new Map(delta.affectedItemFlags.map((entry) => [entry.itemId, entry.prevChainSuppressed] as const));
          const rows = await this.items.bulkGet([...flags.keys()]);
          const puts: ExtractedItem[] = [];
          for (const item of rows) {
            if (item === undefined) continue;
            const shouldSuppress = flags.get(item.id) === true;
            const isSuppressed = item.ext["chain_suppressed"] === true;
            if (shouldSuppress === isSuppressed) continue;
            const ext = { ...item.ext };
            if (shouldSuppress) ext["chain_suppressed"] = true;
            else delete ext["chain_suppressed"];
            puts.push({ ...item, ext });
          }
          if (puts.length > 0) await this.items.bulkPut(puts);
        }
      },
    );
  }
  private async pruneEventChainsForDeletedEmails(deletedEmailIds: ReadonlySet<string>): Promise<void> {
    if (deletedEmailIds.size === 0) return;
    const affectedChainIds = new Set<string>();
    const nodes = await this.event_nodes.toArray();
    for (const node of nodes) {
      if (node.emailId !== null && deletedEmailIds.has(node.emailId)) {
        affectedChainIds.add(node.chainId);
        await this.event_nodes.delete(node.id);
      }
    }
    for (const chain of await this.event_chains.toArray()) {
      if (chain.boundEmailIds.some((id) => deletedEmailIds.has(id)) || chain.unboundEmailIds.some((id) => deletedEmailIds.has(id))) {
        affectedChainIds.add(chain.id);
      }
    }
    for (const chainId of affectedChainIds) {
      const chain = await this.event_chains.get(chainId);
      if (chain === undefined) continue;
      const remaining = await this.event_nodes.where("chainId").equals(chainId).toArray();
      if (remaining.length === 0) {
        await this.event_chains.delete(chainId);
        continue;
      }
      const lastActivityAt = remaining.reduce((max, row) => Math.max(max, row.occurredAt), 0);
      const boundEmailIds = chain.boundEmailIds.filter((id) => !deletedEmailIds.has(id));
      const unboundEmailIds = chain.unboundEmailIds.filter((id) => !deletedEmailIds.has(id));
      await this.event_chains.put({ ...chain, boundEmailIds, unboundEmailIds, lastActivityAt: lastActivityAt > 0 ? lastActivityAt : chain.lastActivityAt, updatedAt: Date.now() });
    }
  }
}




export function computeScopedEventChainInverseDelta(
  before: {
    chains: readonly EventChainRecord[];
    nodes: readonly EventNodeRecord[];
    suppressions: readonly EventChainSuppressionRecord[];
    items?: readonly ExtractedItem[];
  },
  after: {
    chains: readonly EventChainRecord[];
    nodes: readonly EventNodeRecord[];
    suppressions: readonly EventChainSuppressionRecord[];
    items?: readonly ExtractedItem[];
  },
): ScopedEventChainInverseDelta {
  const indexById = <T extends { id: string }>(rows: readonly T[]): Map<string, T> => {
    const map = new Map<string, T>();
    for (const row of rows) map.set(row.id, row);
    return map;
  };
  const beforeChains = indexById(before.chains);
  const afterChains = indexById(after.chains);
  const beforeNodes = indexById(before.nodes);
  const afterNodes = indexById(after.nodes);
  const beforeSuppressions = indexById(before.suppressions);
  const afterSuppressions = indexById(after.suppressions);
  const delta: ScopedEventChainInverseDelta = {
    upsertedChainsBefore: [],
    createdChainIds: [],
    upsertedNodesBefore: [],
    createdNodeIds: [],
    upsertedSuppressionsBefore: [],
    createdSuppressionIds: [],
    affectedItemFlags: [],
  };
  for (const [id, row] of afterChains) {
    const previous = beforeChains.get(id);
    if (previous === undefined) delta.createdChainIds.push(id);
    else if (JSON.stringify(previous) !== JSON.stringify(row)) delta.upsertedChainsBefore.push(previous);
  }
  for (const [id, row] of beforeChains) {
    if (!afterChains.has(id)) delta.upsertedChainsBefore.push(row);
  }
  for (const [id, row] of afterNodes) {
    const previous = beforeNodes.get(id);
    if (previous === undefined) delta.createdNodeIds.push(id);
    else if (JSON.stringify(previous) !== JSON.stringify(row)) delta.upsertedNodesBefore.push(previous);
  }
  for (const [id, row] of beforeNodes) {
    if (!afterNodes.has(id)) delta.upsertedNodesBefore.push(row);
  }
  for (const [id, row] of afterSuppressions) {
    const previous = beforeSuppressions.get(id);
    if (previous === undefined) delta.createdSuppressionIds.push(id);
    else if (JSON.stringify(previous) !== JSON.stringify(row)) delta.upsertedSuppressionsBefore.push(previous);
  }
  for (const [id, row] of beforeSuppressions) {
    if (!afterSuppressions.has(id)) delta.upsertedSuppressionsBefore.push(row);
  }
  if (before.items !== undefined && after.items !== undefined) {
    const beforeItems = indexById(before.items);
    for (const item of after.items) {
      const previous = beforeItems.get(item.id);
      if (previous === undefined) continue;
      const previousFlag = previous.ext["chain_suppressed"] === true;
      const nextFlag = item.ext["chain_suppressed"] === true;
      if (previousFlag !== nextFlag) delta.affectedItemFlags.push({ itemId: item.id, prevChainSuppressed: previousFlag });
    }
  }
  return delta;
}
