import {
  RulesConfigSchema,
  bumpRunEpoch,
  type ChatDeltaEmailChunkRecord,
  type ChatDeltaRecord,
  type ChatEmailDeltaSnapshot,
  type CleanupTombstoneRecord,
  type CleverInboxStore,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type PromptPolicyRecord,
  type PromptStageId,
  type ScopedEventChainInverseDelta,
  type StoredEmail,
  type StoredTrackedProjectRow,
  type SyncRewindRecord,
} from "../../index";
import { chatActions, findSession } from "../state/chatStore";
import {
  getEmailOverride,
  saveEmailOverride,
  unlockEmailOverride,
  type EmailManualOverride,
} from "../state/manualOverrideStore";
import { getMemorySnapshot, memoryActions, normalizeMemoryNotes } from "../state/memoryStore";
import { getProjectsSnapshot, projectActions, trackedProjectFromRow } from "../state/projectStore";
import { getUiSnapshot, uiActions, type IgnoredDisplayMode, type UiTheme } from "../state/uiStore";
import { getDismissedRadarIds, replaceDismissedRadarIds, setRadarAcknowledgedInPlace } from "../state/radarStore";
import { invalidateEmailIndex } from "./emailLookupIndex";
import { markBootstrapGuidanceCustomized } from "./promptPolicyStore";
import { store as runtimeStore, stopAndDrainActiveJob } from "./runtime";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { normalizeEventChainRecords } from "./eventChainService";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "./runtimeSupport";

export const CHAT_DELTA_EMAIL_CHUNK_SIZE = 200;
export const UI_DATA_REPAIR_SESSION_ID = "__ui_data_repair__";
export const UI_DATA_REPAIR_DELTA_ID = "ui_repair_latest";

export interface RecordChatTurnDeltaInput {
  sessionId: string;
  turnId: string;
  label: string;
  capturePrompts?: readonly PromptStageId[];
  captureBootstrap?: boolean;
  captureRulesConfig?: boolean;
  captureConfig?: boolean;
  captureMemories?: boolean;
  captureProjects?: boolean;
  captureEventChains?: boolean;
  captureReports?: boolean;
  captureAccountDates?: boolean;
  captureRadarDismissed?: boolean;
  radarAckDelta?: {
    acknowledgedItemIds: readonly string[];
    acknowledgedEmailIds: readonly string[];
    restoredItemIds: readonly string[];
    restoredEmailIds: readonly string[];
  };
  captureUiPrefs?: boolean;
  captureTombstones?: boolean;
  captureSyncRewinds?: boolean;
  checkpointPin?: { id: string; pinned: boolean };
  affectedEmailIds?: readonly string[];
  preCapturedEmails?: ChatEmailDeltaSnapshot[];
  createdReportId?: string;
  createdCheckpointId?: string;
  cleanupRecycleSnapshotId?: string;
  scopedEventChainDelta?: ScopedEventChainInverseDelta;
  scopedProjectsBefore?: readonly StoredTrackedProjectRow[];
  scopedCreatedProjectIds?: readonly string[];
  scopedMemoriesBefore?: readonly unknown[];
  scopedCreatedMemoryIds?: readonly string[];
  targetStore?: CleverInboxStore;
}

export interface ChatRollbackPreview {
  canRollback: boolean;
  cutIndex: number;
  removedTurnCount: number;
  deltaCount: number;
  labels: string[];
  affectedEmailCount: number;
}

export interface ChatRollbackResult {
  removedTurns: number;
  revertedDeltas: number;
  restoredEmails: number;
}

let lastDeltaSeq = 0;
let deltaCounter = 0;

function nextDeltaSeq(): number {
  const candidate = Date.now() * 1000;
  lastDeltaSeq = Math.max(candidate, lastDeltaSeq + 1);
  return lastDeltaSeq;
}

function nextDeltaId(): string {
  deltaCounter += 1;
  return `delta_${Date.now()}_${deltaCounter}`;
}

function resolveStore(targetStore?: CleverInboxStore): CleverInboxStore {
  return targetStore ?? runtimeStore;
}

function uniqueEmailIds(emailIds: readonly string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const emailId of emailIds) {
    if (typeof emailId !== "string") continue;
    const trimmed = emailId.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    output.push(trimmed);
  }
  return output;
}

function parseJsonArray(text: string | null | undefined): unknown[] {
  if (typeof text !== "string" || text.trim().length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseItems(text: string): ExtractedItem[] {
  try {
    const parsed: unknown = JSON.parse(text);
    return Array.isArray(parsed) ? (parsed as ExtractedItem[]) : [];
  } catch {
    return [];
  }
}

function parseEventChains(text: string | undefined): EventChainRecord[] {
  return normalizeEventChainRecords(parseJsonArray(text), []).chains;
}

function parseEventNodes(text: string | undefined): EventNodeRecord[] {
  return normalizeEventChainRecords([], parseJsonArray(text)).nodes;
}

function parseStringArray(text: string): string[] {
  return parseJsonArray(text).filter((entry): entry is string => typeof entry === "string");
}

function parseUiPrefs(text: string): {
  theme: UiTheme;
  accentColor: string;
  autoReportOnStartup: boolean;
  ignoredDisplayMode: IgnoredDisplayMode;
} | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const theme = record["theme"];
    const safeTheme: UiTheme = theme === "dark" || theme === "system" ? theme : "light";
    const mode = record["ignoredDisplayMode"];
    const safeMode: IgnoredDisplayMode = mode === "hidden" ? "hidden" : "collapsed";
    return {
      theme: safeTheme,
      accentColor: typeof record["accentColor"] === "string" ? record["accentColor"] : "",
      autoReportOnStartup: record["autoReportOnStartup"] === true,
      ignoredDisplayMode: safeMode,
    };
  } catch {
    return null;
  }
}

function parseTombstones(text: string): CleanupTombstoneRecord[] {
  const output: CleanupTombstoneRecord[] = [];
  for (const entry of parseJsonArray(text)) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const emailId = record["emailId"];
    const accountId = record["accountId"];
    if (typeof emailId !== "string" || emailId.trim().length === 0) continue;
    if (typeof accountId !== "string") continue;
    const source = record["source"] === "manual" ? "manual" : "ai";
    output.push({
      emailId,
      accountId,
      ...(typeof record["accountName"] === "string" ? { accountName: record["accountName"] } : {}),
      subject: typeof record["subject"] === "string" ? record["subject"] : "",
      sender: typeof record["sender"] === "string" ? record["sender"] : "",
      receivedAt: typeof record["receivedAt"] === "number" ? record["receivedAt"] : 0,
      clearedAt: typeof record["clearedAt"] === "number" ? record["clearedAt"] : 0,
      source,
    });
  }
  return output;
}

function parseSyncRewinds(text: string): SyncRewindRecord[] {
  const output: SyncRewindRecord[] = [];
  for (const entry of parseJsonArray(text)) {
    if (typeof entry !== "object" || entry === null) continue;
    const record = entry as Record<string, unknown>;
    const accountId = record["accountId"];
    if (typeof accountId !== "string" || accountId.trim().length === 0) continue;
    output.push({
      accountId,
      rewindToTs: typeof record["rewindToTs"] === "number" ? record["rewindToTs"] : 0,
      updatedAt: typeof record["updatedAt"] === "number" ? record["updatedAt"] : 0,
    });
  }
  return output;
}

function parseOverride(text: string): EmailManualOverride | null {
  try {
    const parsed: unknown = JSON.parse(text);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return null;
    return parsed as EmailManualOverride;
  } catch {
    return null;
  }
}

function resolveTurnPair(sessionId: string, turnId: string): { userTurnId: string; assistantTurnId: string } {
  const session = findSession(sessionId);
  if (session === null) return { userTurnId: turnId, assistantTurnId: turnId };
  const idx = session.turns.findIndex((turn) => turn.id === turnId);
  if (idx < 0) return { userTurnId: turnId, assistantTurnId: turnId };
  const turn = session.turns[idx];
  if (turn?.role === "assistant") {
    let userTurnId = turnId;
    for (let i = idx - 1; i >= 0; i -= 1) {
      const candidate = session.turns[i];
      if (candidate?.role === "user") {
        userTurnId = candidate.id;
        break;
      }
    }
    return { userTurnId, assistantTurnId: turnId };
  }
  let assistantTurnId = turnId;
  for (let i = idx + 1; i < session.turns.length; i += 1) {
    const candidate = session.turns[i];
    if (candidate?.role === "assistant") {
      assistantTurnId = candidate.id;
      break;
    }
  }
  return { userTurnId: turnId, assistantTurnId };
}

function snapshotForEmail(
  emailId: string,
  email: StoredEmail | undefined,
  items: readonly ExtractedItem[],
  override: EmailManualOverride | undefined,
): ChatEmailDeltaSnapshot {
  return {
    emailId,
    prevEmailMeta: email === undefined ? null : {
      status: email.status,
      isIgnored: email.isIgnored,
      errorCode: email.errorCode,
      errorMsg: email.errorMsg,
      syncBatchId: email.syncBatchId,
    },
    prevItemsJson: JSON.stringify(items),
    prevOverrideJson: override === undefined ? null : JSON.stringify(override),
  };
}

export async function captureEmailExtractionSnapshots(
  emailIds: readonly string[],
  targetStore?: CleverInboxStore,
): Promise<ChatEmailDeltaSnapshot[]> {
  const store = resolveStore(targetStore);
  const uniqueIds = uniqueEmailIds(emailIds);
  const snapshots: ChatEmailDeltaSnapshot[] = [];
  for (const emailId of uniqueIds) {
    const email = await store.emails.get(emailId);
    const items = await store.items.where("emailId").equals(emailId).toArray();
    snapshots.push(snapshotForEmail(emailId, email, items, getEmailOverride(emailId)));
  }
  return snapshots;
}

export async function streamCaptureEmailDeltaChunks(params: {
  store: CleverInboxStore;
  deltaId: string;
  sessionId: string;
  emailIds: readonly string[];
  overridesReader?: (emailId: string) => EmailManualOverride | undefined;
  startChunkIndex?: number;
}): Promise<number> {
  const { store, deltaId, sessionId } = params;
  const uniqueIds = uniqueEmailIds(params.emailIds);
  const overridesReader = params.overridesReader ?? getEmailOverride;
  let chunkIndex = params.startChunkIndex ?? 0;
  for (let offset = 0; offset < uniqueIds.length; offset += CHAT_DELTA_EMAIL_CHUNK_SIZE) {
    const slice = uniqueIds.slice(offset, offset + CHAT_DELTA_EMAIL_CHUNK_SIZE);
    const [emailRows, itemRows] = await Promise.all([
      store.emails.bulkGet(slice),
      store.items.where("emailId").anyOf(slice).toArray(),
    ]);
    const emailById = new Map<string, (typeof emailRows)[number]>();
    for (let index = 0; index < slice.length; index += 1) {
      const emailId = slice[index];
      if (emailId === undefined) continue;
      emailById.set(emailId, emailRows[index]);
    }
    const itemsByEmail = new Map<string, ExtractedItem[]>();
    for (const item of itemRows) {
      const bucket = itemsByEmail.get(item.emailId);
      if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
      else bucket.push(item);
    }
    const emails: ChatEmailDeltaSnapshot[] = slice.map((emailId) => snapshotForEmail(
      emailId,
      emailById.get(emailId),
      itemsByEmail.get(emailId) ?? [],
      overridesReader(emailId),
    ));
    const chunk: ChatDeltaEmailChunkRecord = {
      id: `${deltaId}::chunk_${chunkIndex}`,
      deltaId,
      sessionId,
      chunkIndex,
      emails,
    };
    await store.putChatDeltaChunk(chunk);
    chunkIndex += 1;
  }
  return uniqueIds.length;
}

async function writePreCapturedChunks(
  store: CleverInboxStore,
  deltaId: string,
  sessionId: string,
  snapshots: readonly ChatEmailDeltaSnapshot[],
): Promise<number> {
  const byEmail = new Map<string, ChatEmailDeltaSnapshot>();
  for (const snapshot of snapshots) {
    if (typeof snapshot.emailId !== "string" || snapshot.emailId.trim().length === 0) continue;
    byEmail.set(snapshot.emailId, snapshot);
  }
  const unique = [...byEmail.values()];
  let chunkIndex = 0;
  for (let offset = 0; offset < unique.length; offset += CHAT_DELTA_EMAIL_CHUNK_SIZE) {
    const chunk: ChatDeltaEmailChunkRecord = {
      id: `${deltaId}::chunk_${chunkIndex}`,
      deltaId,
      sessionId,
      chunkIndex,
      emails: unique.slice(offset, offset + CHAT_DELTA_EMAIL_CHUNK_SIZE),
    };
    await store.putChatDeltaChunk(chunk);
    chunkIndex += 1;
  }
  return unique.length;
}

export async function recordChatTurnDelta(input: RecordChatTurnDeltaInput): Promise<ChatDeltaRecord | null> {
  const store = resolveStore(input.targetStore);
  const pair = resolveTurnPair(input.sessionId, input.turnId);
  const record: ChatDeltaRecord = {
    id: nextDeltaId(),
    seq: nextDeltaSeq(),
    sessionId: input.sessionId,
    userTurnId: pair.userTurnId,
    assistantTurnId: pair.assistantTurnId,
    createdAt: Date.now(),
    label: input.label,
  };
  let captured = false;

  if (input.capturePrompts !== undefined && input.capturePrompts.length > 0) {
    const policies = await store.listPromptPolicies();
    const prevPrompts: Partial<Record<PromptStageId, PromptPolicyRecord>> = {};
    for (const stage of input.capturePrompts) prevPrompts[stage] = policies[stage];
    record.prevPrompts = prevPrompts;
    captured = true;
  }
  if (input.captureBootstrap === true) {
    record.prevBootstrapPrompt = getUiSnapshot().bootstrapPrompt;
    captured = true;
  }
  if (input.captureRulesConfig === true || input.captureConfig === true) {
    record.prevRulesConfig = await store.getConfig();
    captured = true;
  }
  if (input.captureMemories === true) {
    record.prevMemoriesJson = JSON.stringify(getMemorySnapshot());
    captured = true;
  }
  if (input.captureProjects === true) {
    record.prevProjectsJson = JSON.stringify(getProjectsSnapshot());
    captured = true;
  }
  if (input.captureEventChains === true) {
    const [chains, nodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
    record.prevEventChainsJson = JSON.stringify(chains);
    record.prevEventNodesJson = JSON.stringify(nodes);
    record.eventChainSuppressions = await store.listEventChainSuppressions();
    const items = await store.items.toArray();
    record.suppressedItemSnapshots = items
      .filter((item) => item.ext["chain_suppressed"] === true)
      .map((item) => ({ itemId: item.id, prevChainSuppressed: true }));
    captured = true;
  }
  if (input.captureReports === true) {
    record.reports = await store.reports.toArray();
    captured = true;
  }
  if (input.captureAccountDates === true) {
    record.prevAccountAiMinDates = getAccountAiMinDates();
    captured = true;
  }
  if (input.radarAckDelta !== undefined) {
    record.radarAckDelta = {
      acknowledgedItemIds: [...input.radarAckDelta.acknowledgedItemIds],
      acknowledgedEmailIds: [...input.radarAckDelta.acknowledgedEmailIds],
      restoredItemIds: [...input.radarAckDelta.restoredItemIds],
      restoredEmailIds: [...input.radarAckDelta.restoredEmailIds],
    };
    captured = true;
  }
  if (input.captureRadarDismissed === true && input.radarAckDelta === undefined) {
    record.prevRadarDismissedJson = JSON.stringify(getDismissedRadarIds());
    captured = true;
  }
  if (input.captureUiPrefs === true) {
    const ui = getUiSnapshot();
    record.prevUiPrefsJson = JSON.stringify({
      theme: ui.theme,
      accentColor: ui.accentColor,
      autoReportOnStartup: ui.autoReportOnStartup,
      ignoredDisplayMode: ui.ignoredDisplayMode,
    });
    captured = true;
  }
  if (input.captureTombstones === true) {
    record.prevTombstonesJson = JSON.stringify(await store.listTombstones());
    captured = true;
  }
  if (input.captureSyncRewinds === true) {
    record.prevSyncRewindsJson = JSON.stringify(await store.sync_rewinds.toArray());
    captured = true;
  }
  if (input.checkpointPin !== undefined) {
    record.prevCheckpointPin = { id: input.checkpointPin.id, pinned: input.checkpointPin.pinned };
    captured = true;
  }
  if (input.preCapturedEmails !== undefined && input.preCapturedEmails.length > 0) {
    const count = await writePreCapturedChunks(store, record.id, input.sessionId, input.preCapturedEmails);
    if (count > 0) {
      record.chunkedEmails = true;
      record.affectedEmailCount = count;
      captured = true;
    }
  } else if (input.affectedEmailIds !== undefined && input.affectedEmailIds.length > 0) {
    const count = await streamCaptureEmailDeltaChunks({
      store,
      deltaId: record.id,
      sessionId: input.sessionId,
      emailIds: input.affectedEmailIds,
    });
    if (count > 0) {
      record.chunkedEmails = true;
      record.affectedEmailCount = count;
      captured = true;
    }
  }
  if (input.createdReportId !== undefined && input.createdReportId.length > 0) {
    record.createdReportId = input.createdReportId;
    captured = true;
  }
  if (input.createdCheckpointId !== undefined && input.createdCheckpointId.length > 0) {
    record.createdCheckpointId = input.createdCheckpointId;
    captured = true;
  }
  if (input.cleanupRecycleSnapshotId !== undefined && input.cleanupRecycleSnapshotId.length > 0) {
    record.cleanupRecycleSnapshotId = input.cleanupRecycleSnapshotId;
    captured = true;
  }
  if (input.scopedEventChainDelta !== undefined) {
    record.scopedEventChainDelta = input.scopedEventChainDelta;
    captured = true;
  }
  if (input.scopedProjectsBefore !== undefined || input.scopedCreatedProjectIds !== undefined) {
    record.scopedProjectsBefore = input.scopedProjectsBefore === undefined ? [] : [...input.scopedProjectsBefore];
    record.scopedCreatedProjectIds = input.scopedCreatedProjectIds === undefined ? [] : [...input.scopedCreatedProjectIds];
    captured = true;
  }
  if (input.scopedMemoriesBefore !== undefined || input.scopedCreatedMemoryIds !== undefined) {
    record.scopedMemoriesBefore = input.scopedMemoriesBefore === undefined ? [] : [...input.scopedMemoriesBefore];
    record.scopedCreatedMemoryIds = input.scopedCreatedMemoryIds === undefined ? [] : [...input.scopedCreatedMemoryIds];
    captured = true;
  }
  if (!captured) return null;
  await store.addChatDelta(record);
  return record;
}

function selectRollbackDeltas(deltas: readonly ChatDeltaRecord[], removedTurnIds: readonly string[]): ChatDeltaRecord[] {
  const removedSet = new Set(removedTurnIds);
  return deltas.filter((delta) => removedSet.has(delta.userTurnId) || removedSet.has(delta.assistantTurnId));
}

async function collectAffectedEmailIds(store: CleverInboxStore, deltas: readonly ChatDeltaRecord[]): Promise<Set<string>> {
  const affected = new Set<string>();
  for (const delta of deltas) {
    for (const snapshot of delta.affectedEmails ?? []) affected.add(snapshot.emailId);
  }
  const deltaIds = deltas.map((delta) => delta.id);
  if (deltaIds.length > 0) {
    const chunks = await store.chat_delta_chunks.where("deltaId").anyOf(deltaIds).toArray();
    for (const chunk of chunks) {
      for (const snapshot of chunk.emails) affected.add(snapshot.emailId);
    }
  }
  return affected;
}

export async function previewChatRollback(
  sessionId: string,
  targetTurnId: string,
  targetStore?: CleverInboxStore,
): Promise<ChatRollbackPreview> {
  const store = resolveStore(targetStore);
  const preview = chatActions.previewTruncateFromTurn(sessionId, targetTurnId);
  if (preview.cutIndex < 0) {
    return { canRollback: false, cutIndex: -1, removedTurnCount: 0, deltaCount: 0, labels: [], affectedEmailCount: 0 };
  }
  const deltas = await store.listSessionChatDeltas(sessionId);
  const matching = selectRollbackDeltas(deltas, preview.removedTurnIds);
  const affectedEmails = await collectAffectedEmailIds(store, matching);
  return {
    canRollback: true,
    cutIndex: preview.cutIndex,
    removedTurnCount: preview.removedTurnIds.length,
    deltaCount: matching.length,
    labels: matching.map((delta) => delta.label),
    affectedEmailCount: affectedEmails.size,
  };
}

async function applyEmailSnapshot(store: CleverInboxStore, snapshot: ChatEmailDeltaSnapshot): Promise<void> {
  const meta = snapshot.prevEmailMeta;
  if (meta !== null) {
    const current = await store.emails.get(snapshot.emailId);
    if (current !== undefined) {
      await store.emails.put({
        ...current,
        status: meta.status,
        isIgnored: meta.isIgnored,
        errorCode: meta.errorCode,
        errorMsg: meta.errorMsg,
        syncBatchId: meta.syncBatchId,
      });
    }
    await store.saveEmailItems(snapshot.emailId, parseItems(snapshot.prevItemsJson));
  }
  if (snapshot.prevOverrideJson === null) {
    unlockEmailOverride(snapshot.emailId);
  } else if (typeof snapshot.prevOverrideJson === "string") {
    const parsed = parseOverride(snapshot.prevOverrideJson);
    if (parsed !== null) saveEmailOverride(parsed);
  }
}

async function restoreSuppressedItemSnapshots(
  store: CleverInboxStore,
  snapshots: readonly { itemId: string; prevChainSuppressed: boolean }[],
  chains: readonly EventChainRecord[],
  nodes: readonly EventNodeRecord[],
): Promise<void> {
  const capturedTrue = new Set(snapshots.filter((entry) => entry.prevChainSuppressed).map((entry) => entry.itemId));
  const restoredEmailIds = new Set<string>();
  for (const chain of chains) for (const emailId of chain.boundEmailIds) restoredEmailIds.add(emailId);
  for (const node of nodes) if (node.emailId !== null) restoredEmailIds.add(node.emailId);
  if (restoredEmailIds.size === 0) return;
  const items = await store.items.where("emailId").anyOf([...restoredEmailIds]).toArray();
  const toPut: ExtractedItem[] = [];
  for (const item of items) {
    const shouldBeSuppressed = capturedTrue.has(item.id);
    const isSuppressed = item.ext["chain_suppressed"] === true;
    if (shouldBeSuppressed === isSuppressed) continue;
    const ext = { ...item.ext };
    if (shouldBeSuppressed) ext["chain_suppressed"] = true;
    else delete ext["chain_suppressed"];
    toPut.push({ ...item, ext });
  }
  if (toPut.length > 0) await store.items.bulkPut(toPut);
}

async function applyDelta(store: CleverInboxStore, delta: ChatDeltaRecord): Promise<number> {
  let restoredEmails = 0;
  if (delta.cleanupRecycleSnapshotId !== undefined && delta.cleanupRecycleSnapshotId.length > 0) {
    const { restoreCleanupRecycleSnapshot } = await import("./cleanupRecycleService");
    await restoreCleanupRecycleSnapshot(store, delta.cleanupRecycleSnapshotId);
  }
  for (const snapshot of delta.affectedEmails ?? []) {
    await applyEmailSnapshot(store, snapshot);
    restoredEmails += 1;
  }
  await store.iterateChatDeltaChunks(delta.id, async (chunk) => {
    for (const snapshot of chunk.emails) {
      await applyEmailSnapshot(store, snapshot);
      restoredEmails += 1;
    }
  });
  if (delta.prevPrompts !== undefined) {
    await store.restorePromptPoliciesSnapshot(delta.prevPrompts);
  }
  if (delta.prevBootstrapPrompt !== undefined) {
    uiActions.setBootstrapPrompt(delta.prevBootstrapPrompt);
    markBootstrapGuidanceCustomized(delta.prevBootstrapPrompt);
  }
  if (delta.prevRulesConfig !== undefined) {
    await store.config.put({
      key: "active",
      config: RulesConfigSchema.parse(delta.prevRulesConfig),
      updatedAt: Date.now(),
    });
  }
  if (delta.scopedMemoriesBefore !== undefined || delta.scopedCreatedMemoryIds !== undefined) {
    memoryActions.restoreScopedMemories({
      upsertedBefore: normalizeMemoryNotes(delta.scopedMemoriesBefore ?? []),
      createdIds: delta.scopedCreatedMemoryIds ?? [],
    });
    memoryActions.dismissToast();
  } else if (delta.prevMemoriesJson !== undefined) {
    memoryActions.replaceAllNotes(parseJsonArray(delta.prevMemoriesJson));
    memoryActions.dismissToast();
  }
  if (delta.scopedProjectsBefore !== undefined || delta.scopedCreatedProjectIds !== undefined) {
    projectActions.restoreScopedProjects({
      upsertedBefore: (delta.scopedProjectsBefore ?? []).map(trackedProjectFromRow),
      createdIds: delta.scopedCreatedProjectIds ?? [],
    });
  } else if (delta.prevProjectsJson !== undefined) {
    projectActions.replaceAllProjects(parseJsonArray(delta.prevProjectsJson));
  }
  if (delta.scopedEventChainDelta !== undefined) {
    await store.applyScopedEventChainDelta(delta.scopedEventChainDelta);
  } else if (delta.prevEventChainsJson !== undefined && delta.prevEventNodesJson !== undefined) {
    const restoredChains = parseEventChains(delta.prevEventChainsJson);
    const restoredNodes = parseEventNodes(delta.prevEventNodesJson);
    await store.replaceAllEventChainsAndNodes(restoredChains, restoredNodes, delta.eventChainSuppressions);
    if (delta.suppressedItemSnapshots !== undefined) {
      await restoreSuppressedItemSnapshots(store, delta.suppressedItemSnapshots, restoredChains, restoredNodes);
    }
  }
  if (delta.reports !== undefined && delta.reports.length > 0) {
    await store.reports.bulkPut([...delta.reports]);
  }
  if (delta.prevAccountAiMinDates !== undefined) {
    replaceAccountAiMinDates(delta.prevAccountAiMinDates);
  }
  if (delta.radarAckDelta !== undefined) {
    await setRadarAcknowledgedInPlace({
      itemIds: delta.radarAckDelta.acknowledgedItemIds,
      emailIds: delta.radarAckDelta.acknowledgedEmailIds,
      acknowledged: false,
      targetStore: store,
    });
    await setRadarAcknowledgedInPlace({
      itemIds: delta.radarAckDelta.restoredItemIds,
      emailIds: delta.radarAckDelta.restoredEmailIds,
      acknowledged: true,
      targetStore: store,
    });
  } else if (delta.prevRadarDismissedJson !== undefined) {
    replaceDismissedRadarIds(parseStringArray(delta.prevRadarDismissedJson));
  }
  if (delta.prevUiPrefsJson !== undefined) {
    const prefs = parseUiPrefs(delta.prevUiPrefsJson);
    if (prefs !== null) {
      uiActions.setTheme(prefs.theme);
      uiActions.setAccentColor(prefs.accentColor);
      uiActions.setAutoReportOnStartup(prefs.autoReportOnStartup);
      uiActions.setIgnoredDisplayMode(prefs.ignoredDisplayMode);
    }
  }
  if (delta.prevTombstonesJson !== undefined) {
    const records = parseTombstones(delta.prevTombstonesJson);
    await store.tombstones.clear();
    if (records.length > 0) await store.putTombstones(records);
  }
  if (delta.prevSyncRewindsJson !== undefined) {
    const rewinds = parseSyncRewinds(delta.prevSyncRewindsJson);
    await store.sync_rewinds.clear();
    if (rewinds.length > 0) await store.sync_rewinds.bulkPut(rewinds);
  }
  if (delta.prevCheckpointPin !== undefined) {
    await store.setCheckpointPinned(delta.prevCheckpointPin.id, delta.prevCheckpointPin.pinned);
  }
  if (delta.createdReportId !== undefined) {
    await store.reports.delete(delta.createdReportId);
  }
  if (delta.createdCheckpointId !== undefined) {
    await store.deleteCheckpoint(delta.createdCheckpointId);
  }
  return restoredEmails;
}

let rollbackQueue: Promise<void> = Promise.resolve();

async function runRollback(
  sessionId: string,
  targetTurnId: string,
  targetStore?: CleverInboxStore,
): Promise<ChatRollbackResult> {
  bumpRunEpoch();
  if (targetStore === undefined) await stopAndDrainActiveJob();
  const store = resolveStore(targetStore);
  const preview = chatActions.previewTruncateFromTurn(sessionId, targetTurnId);
  if (preview.cutIndex < 0) return { removedTurns: 0, revertedDeltas: 0, restoredEmails: 0 };
  const deltas = await store.listSessionChatDeltas(sessionId);
  const matching = selectRollbackDeltas(deltas, preview.removedTurnIds).sort((a, b) => b.seq - a.seq);
  let restoredEmails = 0;
  let policyRestored = false;
  for (const delta of matching) {
    if (delta.prevPrompts !== undefined || delta.prevBootstrapPrompt !== undefined) policyRestored = true;
    restoredEmails += await applyDelta(store, delta);
  }
  await store.deleteChatDeltas(matching.map((delta) => delta.id));
  invalidateEmailIndex(store);
  chatActions.truncateFromTurn(sessionId, targetTurnId);
  if (policyRestored && typeof window !== "undefined") {
    window.dispatchEvent(new Event("ci:prompt-policy-updated"));
  }
  await forceRefreshWorkspace();
  return { removedTurns: preview.removedTurnIds.length, revertedDeltas: matching.length, restoredEmails };
}

export function rollbackChatToBeforeTurn(
  sessionId: string,
  targetTurnId: string,
  targetStore?: CleverInboxStore,
): Promise<ChatRollbackResult> {
  const task = rollbackQueue.then(
    () => runRollback(sessionId, targetTurnId, targetStore),
    () => runRollback(sessionId, targetTurnId, targetStore),
  );
  rollbackQueue = task.then(() => undefined, () => undefined);
  return task;
}

export async function deleteChatSessionWithDeltas(sessionId: string, targetStore?: CleverInboxStore): Promise<void> {
  await resolveStore(targetStore).clearSessionChatDeltas(sessionId);
  chatActions.deleteSession(sessionId);
  await forceRefreshWorkspace();
}

export async function captureUiDataRepairSnapshot(
  emailIds: readonly string[],
  targetStore?: CleverInboxStore,
  opts?: { append?: boolean },
): Promise<number> {
  const store = resolveStore(targetStore);
  const uniqueIds = uniqueEmailIds(emailIds);
  const existing = opts?.append === true ? await store.chat_deltas.get(UI_DATA_REPAIR_DELTA_ID) : undefined;
  if (existing !== undefined) {
    const existingChunks = await store.chat_delta_chunks.where("deltaId").equals(UI_DATA_REPAIR_DELTA_ID).toArray();
    const captured = new Set<string>();
    for (const chunk of existingChunks) {
      for (const snapshot of chunk.emails) captured.add(snapshot.emailId);
    }
    const newIds = uniqueIds.filter((id) => !captured.has(id));
    const total = captured.size + newIds.length;
    if (newIds.length === 0) return existing.affectedEmailCount ?? captured.size;
    const startChunkIndex = existingChunks.reduce((max, chunk) => Math.max(max, chunk.chunkIndex + 1), 0);
    await streamCaptureEmailDeltaChunks({
      store,
      deltaId: UI_DATA_REPAIR_DELTA_ID,
      sessionId: UI_DATA_REPAIR_SESSION_ID,
      emailIds: newIds,
      startChunkIndex,
    });
    existing.affectedEmailCount = total;
    existing.chunkedEmails = true;
    await store.addChatDelta(existing);
    return total;
  }
  await store.deleteChatDeltas([UI_DATA_REPAIR_DELTA_ID]);
  await store.clearSessionChatDeltas(UI_DATA_REPAIR_SESSION_ID);
  if (uniqueIds.length === 0) return 0;
  const [prevChains, prevNodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
  const record: ChatDeltaRecord = {
    id: UI_DATA_REPAIR_DELTA_ID,
    seq: nextDeltaSeq(),
    sessionId: UI_DATA_REPAIR_SESSION_ID,
    userTurnId: "ui_repair",
    assistantTurnId: "ui_repair",
    createdAt: Date.now(),
    label: "UI data repair",
    prevEventChainsJson: JSON.stringify(prevChains),
    prevEventNodesJson: JSON.stringify(prevNodes),
    chunkedEmails: true,
  };
  const count = await streamCaptureEmailDeltaChunks({
    store,
    deltaId: record.id,
    sessionId: record.sessionId,
    emailIds: uniqueIds,
  });
  record.affectedEmailCount = count;
  await store.addChatDelta(record);
  return count;
}

export interface CoWRepairSnapshotSessionOptions {
  store?: CleverInboxStore;
  deltaId?: string;
  sessionId?: string;
  turnId?: string;
  label?: string;
  append?: boolean;
}

export interface CoWRepairSnapshotSession {
  captureBeforeOverwrite(emailIds: readonly string[]): Promise<void>;
  finish(): Promise<void>;
  readonly capturedCount: number;
}

/**
 * Copy-on-write repair snapshot. Captures event-chain heads up front and then
 * only lazily snapshots the lightweight metadata + old items of emails that are
 * actually about to be overwritten, so starting a 3,501-email repair no longer
 * pre-reads the whole store.
 */
export async function beginCoWRepairSnapshotSession(
  opts?: CoWRepairSnapshotSessionOptions,
): Promise<CoWRepairSnapshotSession> {
  const store = resolveStore(opts?.store);
  const deltaId = opts?.deltaId ?? UI_DATA_REPAIR_DELTA_ID;
  const sessionId = opts?.sessionId ?? UI_DATA_REPAIR_SESSION_ID;
  const userTurnId = opts?.turnId ?? "ui_repair";
  const capturedIds = new Set<string>();
  let chunkIndex = 0;
  let queue: Promise<void> = Promise.resolve();
  const existing = opts?.append === true ? await store.chat_deltas.get(deltaId) : undefined;
  let record: ChatDeltaRecord;
  if (existing !== undefined) {
    record = existing;
    const chunks = await store.chat_delta_chunks.where("deltaId").equals(deltaId).toArray();
    for (const chunk of chunks) {
      for (const snapshot of chunk.emails) capturedIds.add(snapshot.emailId);
      chunkIndex = Math.max(chunkIndex, chunk.chunkIndex + 1);
    }
  } else {
    await store.deleteChatDeltas([deltaId]);
    await store.clearSessionChatDeltas(sessionId);
    const [chains, nodes] = await Promise.all([store.event_chains.toArray(), store.event_nodes.toArray()]);
    record = {
      id: deltaId,
      seq: nextDeltaSeq(),
      sessionId,
      userTurnId,
      assistantTurnId: "ui_repair",
      createdAt: Date.now(),
      label: opts?.label ?? "UI data repair",
      prevEventChainsJson: JSON.stringify(chains),
      prevEventNodesJson: JSON.stringify(nodes),
      chunkedEmails: true,
      affectedEmailCount: 0,
    };
    await store.addChatDelta(record);
  }
  const captureBeforeOverwrite = (emailIds: readonly string[]): Promise<void> => {
    queue = queue.then(async () => {
      const fresh = uniqueEmailIds(emailIds).filter((emailId) => !capturedIds.has(emailId));
      if (fresh.length === 0) return;
      for (let offset = 0; offset < fresh.length; offset += CHAT_DELTA_EMAIL_CHUNK_SIZE) {
        const slice = fresh.slice(offset, offset + CHAT_DELTA_EMAIL_CHUNK_SIZE);
        const [emailRows, itemRows] = await Promise.all([
          store.emails.bulkGet(slice),
          store.items.where("emailId").anyOf(slice).toArray(),
        ]);
        const emailById = new Map<string, StoredEmail>();
        for (let index = 0; index < slice.length; index += 1) {
          const emailId = slice[index];
          const row = emailRows[index];
          if (emailId !== undefined && row !== undefined) emailById.set(emailId, row);
        }
        const itemsByEmail = new Map<string, ExtractedItem[]>();
        for (const item of itemRows) {
          const bucket = itemsByEmail.get(item.emailId);
          if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
          else bucket.push(item);
        }
        const emails = slice.map((emailId) => snapshotForEmail(
          emailId,
          emailById.get(emailId),
          itemsByEmail.get(emailId) ?? [],
          getEmailOverride(emailId),
        ));
        const chunk: ChatDeltaEmailChunkRecord = {
          id: `${deltaId}::chunk_${chunkIndex}`,
          deltaId,
          sessionId,
          chunkIndex,
          emails,
        };
        await store.putChatDeltaChunk(chunk);
        chunkIndex += 1;
        for (const emailId of slice) capturedIds.add(emailId);
      }
      record.affectedEmailCount = capturedIds.size;
      record.chunkedEmails = true;
      await store.addChatDelta(record);
    });
    return queue;
  };
  return {
    captureBeforeOverwrite,
    finish: async (): Promise<void> => { await queue; },
    get capturedCount(): number { return capturedIds.size; },
  };
}

export async function canUndoLastUiDataRepair(targetStore?: CleverInboxStore): Promise<boolean> {
  const store = resolveStore(targetStore);
  const delta = await store.chat_deltas.get(UI_DATA_REPAIR_DELTA_ID);
  if (delta === undefined) return false;
  if ((delta.affectedEmails?.length ?? 0) > 0) return true;
  if ((delta.affectedEmailCount ?? 0) > 0) return true;
  return (await store.chat_delta_chunks.where("deltaId").equals(UI_DATA_REPAIR_DELTA_ID).count()) > 0;
}

export async function undoLastUiDataRepair(targetStore?: CleverInboxStore): Promise<number> {
  bumpRunEpoch();
  if (targetStore === undefined) await stopAndDrainActiveJob();
  const store = resolveStore(targetStore);
  const delta = await store.chat_deltas.get(UI_DATA_REPAIR_DELTA_ID);
  if (delta === undefined) return 0;
  const restored = await applyDelta(store, delta);
  await store.deleteChatDeltas([UI_DATA_REPAIR_DELTA_ID]);
  invalidateEmailIndex(store);
  await forceRefreshWorkspace();
  return restored;
}

export async function revertChatDeltaById(deltaId: string, targetStore?: CleverInboxStore): Promise<number> {
  bumpRunEpoch();
  if (targetStore === undefined) await stopAndDrainActiveJob();
  const store = resolveStore(targetStore);
  const delta = await store.chat_deltas.get(deltaId);
  if (delta === undefined) return 0;
  const restored = await applyDelta(store, delta);
  await store.deleteChatDeltas([deltaId]);
  invalidateEmailIndex(store);
  await forceRefreshWorkspace();
  return restored;
}


