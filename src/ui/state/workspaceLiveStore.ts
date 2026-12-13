import { liveQuery } from "dexie";
import { startTransition, useMemo, useSyncExternalStore } from "react";
import {
  RulesConfigSchema,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type NamedKeySummary,
  type RulesConfig,
  type StoredEmail,
  type StoredReport,
} from "../../index";
import { isDataRepairRunning, subscribeDataRepairState } from "../services/dataRepairEngine";
import { getJobState, store as runtimeStore, subscribeJobState } from "../services/runtime";
import {
  mergeEmailItemsWithOverride,
  useManualOverrides,
  type EmailManualOverride,
} from "./manualOverrideStore";

export const THROTTLE_MS = 1_000;
export const LIST_PREVIEW_MAX_CHARS = 200;

export interface WorkspaceLiveSnapshot {
  readonly emails: readonly StoredEmail[];
  readonly items: readonly ExtractedItem[];
  readonly reports: readonly StoredReport[];
  readonly config: RulesConfig | undefined;
  readonly namedKeys: readonly NamedKeySummary[];
  readonly eventChains: readonly EventChainRecord[];
  readonly eventNodes: readonly EventNodeRecord[];
}

interface WorkspaceLiveData {
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  reports: readonly StoredReport[];
  config: RulesConfig | undefined;
  namedKeys: readonly NamedKeySummary[];
  eventChains: readonly EventChainRecord[];
  eventNodes: readonly EventNodeRecord[];
}

export interface MergedWorkspaceItems {
  readonly itemsByEmail: ReadonlyMap<string, ExtractedItem[]>;
  readonly effectiveItems: readonly ExtractedItem[];
}

const EMPTY_EMAILS: readonly StoredEmail[] = [];
const EMPTY_ITEMS: readonly ExtractedItem[] = [];
const EMPTY_MERGED_ITEMS: readonly ExtractedItem[] = [];
const EMPTY_MERGED: MergedWorkspaceItems = Object.freeze({
  itemsByEmail: new Map<string, ExtractedItem[]>(),
  effectiveItems: EMPTY_MERGED_ITEMS,
});

let snapshot: WorkspaceLiveSnapshot | undefined;
let pendingData: WorkspaceLiveData | null = null;
let lastData: WorkspaceLiveData | null = null;
let lastCommitAt = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let queryTimer: ReturnType<typeof setTimeout> | null = null;
let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
let lastQueryAt = 0;
let dirtyWhileBusy = false;
let queryCount = 0;

interface QueryWaiter {
  resolve: (data: WorkspaceLiveData) => void;
  reject: (error: unknown) => void;
}
let queryWaiters: QueryWaiter[] = [];
let busy = false;
let subscription: { unsubscribe: () => void } | null = null;
let subscriptionGeneration = 0;
let jobUnsubscribe: (() => void) | null = null;
let repairUnsubscribe: (() => void) | null = null;
let transitionsBound = false;
const listeners = new Set<() => void>();

export type WorkspaceRefreshSource = "mutation" | "manual" | "remote";
export interface ForceRefreshWorkspaceOptions {
  broadcast?: boolean;
  source?: WorkspaceRefreshSource;
}
export const WORKSPACE_MUTATION_CHANNEL = "ci_workspace_mutation_bus";
export const WORKSPACE_MUTATION_STORAGE_KEY = "ci_workspace_mutation_bus.event";

const TAB_INSTANCE_ID = `tab_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
let refreshEpoch = 0;
const epochListeners = new Set<() => void>();
let mutationChannel: BroadcastChannel | null = null;
let mutationBusBound = false;

function subscribeEpoch(listener: () => void): () => void {
  epochListeners.add(listener);
  return () => {
    epochListeners.delete(listener);
  };
}
function notifyEpoch(): void {
  for (const listener of epochListeners) listener();
}
export function getWorkspaceRefreshEpoch(): number {
  return refreshEpoch;
}
export function useWorkspaceRefreshEpoch(): number {
  return useSyncExternalStore(subscribeEpoch, getWorkspaceRefreshEpoch, getWorkspaceRefreshEpoch);
}

function getMutationChannel(): BroadcastChannel | null {
  if (typeof BroadcastChannel === "undefined") return null;
  if (mutationChannel === null) {
    try {
      mutationChannel = new BroadcastChannel(WORKSPACE_MUTATION_CHANNEL);
    } catch {
      mutationChannel = null;
    }
  }
  return mutationChannel;
}

function broadcastWorkspaceMutation(): void {
  const payload = { type: "ci_workspace_mutated", senderTabId: TAB_INSTANCE_ID, timestamp: Date.now() };
  const channel = getMutationChannel();
  if (channel !== null) {
    try {
      channel.postMessage(payload);
    } catch {
      /* cross-tab broadcast is best-effort */
    }
  }
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(WORKSPACE_MUTATION_STORAGE_KEY, JSON.stringify(payload));
    }
  } catch {
    /* cross-tab storage fallback is best-effort */
  }
}

function parseMutationPayload(raw: string | null): unknown {
  if (raw === null) return null;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return null;
  }
}

function handleRemoteMutation(payload: unknown): void {
  if (typeof payload !== "object" || payload === null) return;
  const record = payload as Record<string, unknown>;
  const type = record["type"];
  if (type !== undefined && type !== "ci_workspace_mutated") return;
  if (record["senderTabId"] === TAB_INSTANCE_ID) return;
  void forceRefreshWorkspace({ broadcast: false, source: "remote" });
}

function bindMutationBus(): void {
  if (mutationBusBound) return;
  if (typeof window === "undefined") return;
  mutationBusBound = true;
  const channel = getMutationChannel();
  if (channel !== null) {
    channel.onmessage = (event: MessageEvent<unknown>): void => {
      handleRemoteMutation(event.data);
    };
  }
  window.addEventListener("storage", (event: StorageEvent): void => {
    if (event.key !== WORKSPACE_MUTATION_STORAGE_KEY) return;
    handleRemoteMutation(parseMutationPayload(event.newValue));
  });
}

function isBackgroundBusy(): boolean {
  return getJobState().running || isDataRepairRunning();
}

export function getWorkspaceLiveQueryCount(): number {
  return queryCount;
}

export function projectEmailForList(email: StoredEmail): StoredEmail {
  return {
    id: email.id,
    platformMessageId: email.platformMessageId,
    headerMessageId: email.headerMessageId,
    accountId: email.accountId,
    accountName: email.accountName,
    folderId: email.folderId,
    folderName: email.folderName,
    folderType: email.folderType,
    subject: email.subject,
    sender: email.sender,
    receivedAt: email.receivedAt,
    attachments: email.attachments,
    inlineImageCount: email.inlineImageCount,
    specialType: email.specialType,
    otpCode: email.otpCode,
    otpSentence: email.otpSentence,
    status: email.status,
    syncBatchId: email.syncBatchId,
    isIgnored: email.isIgnored,
    errorCode: email.errorCode,
    errorMsg: email.errorMsg,
    cleanMarkdown: "",
    rawPlainText: email.rawPlainText.slice(0, LIST_PREVIEW_MAX_CHARS),
    largeImages: [],
    linkMap: {},
    visionTranscription: undefined,
    ...(email.radarAcknowledged !== undefined ? { radarAcknowledged: email.radarAcknowledged } : {}),
    ...(email.needsBodyRefetch !== undefined ? { needsBodyRefetch: email.needsBodyRefetch } : {}),
  };
}

let cachedConfigUpdatedAt: number | null = null;
let cachedConfigRawRef: RulesConfig | undefined;
let cachedConfig: RulesConfig | undefined;
function parseConfig(row: { config: RulesConfig; updatedAt: number } | undefined): RulesConfig | undefined {
  if (row === undefined) {
    cachedConfigUpdatedAt = null;
    cachedConfigRawRef = undefined;
    cachedConfig = undefined;
    return undefined;
  }
  if (cachedConfigUpdatedAt === row.updatedAt && cachedConfigRawRef === row.config) return cachedConfig;
  const parsed = RulesConfigSchema.safeParse(row.config);
  cachedConfigUpdatedAt = row.updatedAt;
  cachedConfigRawRef = row.config;
  cachedConfig = parsed.success ? parsed.data : row.config;
  return cachedConfig;
}

function summarizeNamedKeys(
  metas: readonly { id: string; name: string; baseUrl: string; createdAt: number }[],
  secrets: readonly { id: string; apiKey: string }[],
): NamedKeySummary[] {
  const secretIds = new Set<string>();
  for (const row of secrets) {
    if (typeof row.apiKey === "string" && row.apiKey.trim().length > 0) secretIds.add(row.id);
  }
  return [...metas]
    .sort((left, right) => left.createdAt - right.createdAt || left.id.localeCompare(right.id))
    .map((meta) => ({
      id: meta.id,
      name: meta.name,
      baseUrl: meta.baseUrl,
      hasApiKey: secretIds.has(meta.id),
    }));
}

async function runQueryNow(): Promise<WorkspaceLiveData> {
  const generation = subscriptionGeneration;
  lastQueryAt = Date.now();
  const data = await runQuery();
  if (generation === subscriptionGeneration) lastData = data;
  return data;
}

async function runQuery(): Promise<WorkspaceLiveData> {
  queryCount += 1;
  const [emails, items, reports, configRow, namedKeyMetas, namedKeySecrets, eventChains, eventNodes] = await Promise.all([
    runtimeStore.emails.toArray(),
    runtimeStore.items.toArray(),
    runtimeStore.reports.toArray(),
    runtimeStore.config.get("active"),
    runtimeStore.named_keys.toArray(),
    runtimeStore.named_secrets.toArray(),
    runtimeStore.event_chains.toArray(),
    runtimeStore.event_nodes.toArray(),
  ]);
  return {
    emails,
    items,
    reports,
    config: parseConfig(configRow),
    namedKeys: summarizeNamedKeys(namedKeyMetas, namedKeySecrets),
    eventChains,
    eventNodes,
  };
}

function buildSnapshot(data: WorkspaceLiveData): WorkspaceLiveSnapshot {
  const emails = data.emails
    .map(projectEmailForList)
    .sort((left, right) => right.receivedAt - left.receivedAt);
  const items = data.items
    .filter((item) => item.ext["tier1Pending"] !== true)
    .sort((left, right) => right.importanceScore - left.importanceScore || right.receivedAt - left.receivedAt);
  const reports = [...data.reports].sort((left, right) => right.createdAt - left.createdAt);
  return {
    emails,
    items,
    reports,
    config: data.config,
    namedKeys: data.namedKeys,
    eventChains: data.eventChains,
    eventNodes: data.eventNodes,
  };
}

function notifyListeners(): void {
  for (const listener of listeners) listener();
}

function emit(): void {
  if (isBackgroundBusy()) startTransition(notifyListeners);
  else notifyListeners();
}

function commitData(data: WorkspaceLiveData): void {
  lastData = data;
  snapshot = buildSnapshot(data);
  lastCommitAt = Date.now();
  emit();
}

function resolveQueryWaiters(data: WorkspaceLiveData): void {
  const waiters = queryWaiters;
  queryWaiters = [];
  for (const waiter of waiters) waiter.resolve(data);
}

async function flushDeferredQuery(): Promise<void> {
  if (queryWaiters.length === 0) return;
  try {
    const data = await runQueryNow();
    resolveQueryWaiters(data);
  } catch (error) {
    const waiters = queryWaiters;
    queryWaiters = [];
    for (const waiter of waiters) waiter.reject(error);
  }
}

function scheduleDeferredQuery(): void {
  if (queryTimer !== null || queryWaiters.length === 0) return;
  const delay = Math.max(0, THROTTLE_MS - (Date.now() - lastQueryAt));
  queryTimer = setTimeout(() => {
    queryTimer = null;
    void flushDeferredQuery();
  }, delay);
}

function queryWorkspaceData(): Promise<WorkspaceLiveData> {
  const current = lastData;
  if (snapshot === undefined || current === null || !isBackgroundBusy()) return runQueryNow();
  dirtyWhileBusy = true;
  if (subscription !== null) {
    subscription.unsubscribe();
    subscription = null;
    subscriptionGeneration += 1;
  }
  return Promise.resolve(current);
}

export async function refreshWorkspaceLiveStore(): Promise<void> {
  cachedConfigUpdatedAt = null;
  cachedConfigRawRef = undefined;
  cachedConfig = undefined;
  mergeCache.clear();
  const data = await runQueryNow();
  commitData(data);
  resolveQueryWaiters(data);
}

function flushPending(): void {
  const data = pendingData;
  pendingData = null;
  if (data !== null) commitData(data);
}

function scheduleFlush(): void {
  if (flushTimer !== null) return;
  const elapsed = Date.now() - lastCommitAt;
  if (elapsed >= THROTTLE_MS) {
    flushPending();
    return;
  }
  flushTimer = setTimeout(() => {
    flushTimer = null;
    flushPending();
  }, THROTTLE_MS - elapsed);
}

function handleData(data: WorkspaceLiveData): void {
  if (isBackgroundBusy() && data === lastData) return;
  if (isBackgroundBusy()) {
    pendingData = data;
    scheduleFlush();
    return;
  }
  commitData(data);
}

function scheduleReconnect(): void {
  if (reconnectTimer !== null) return;
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (listeners.size > 0 && subscription === null && !isBackgroundBusy()) start();
  }, 0);
}

function handleBusyTransition(): void {
  const nextBusy = isBackgroundBusy();
  if (busy === nextBusy) return;
  if (nextBusy) {
    busy = true;
    dirtyWhileBusy = true;
    if (subscription !== null) {
      subscription.unsubscribe();
      subscription = null;
      subscriptionGeneration += 1;
    }
    return;
  }
  busy = false;
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (queryTimer !== null) {
    clearTimeout(queryTimer);
    queryTimer = null;
  }
  pendingData = null;
  dirtyWhileBusy = false;
  if (listeners.size > 0) {
    start();
    void refreshWorkspaceLiveStore();
  }
}

function start(): void {
  if (subscription !== null) return;
  subscriptionGeneration += 1;
  const generation = subscriptionGeneration;
  busy = isBackgroundBusy();
  if (!transitionsBound) {
    transitionsBound = true;
    jobUnsubscribe = subscribeJobState(handleBusyTransition);
    repairUnsubscribe = subscribeDataRepairState(handleBusyTransition);
  }
  if (busy && snapshot !== undefined) {
    dirtyWhileBusy = true;
    return;
  }
  try {
    subscription = liveQuery(queryWorkspaceData).subscribe({
      next: (data) => {
        if (generation !== subscriptionGeneration) return;
        handleData(data);
      },
      error: (error: unknown) => {
        console.error("[CleverInbox]", error);
        if (generation === subscriptionGeneration) subscription = null;
        scheduleReconnect();
      },
    });
  } catch (error) {
    console.error("[CleverInbox]", error);
    subscription = null;
    scheduleReconnect();
  }
}

function stop(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  if (queryTimer !== null) {
    clearTimeout(queryTimer);
    queryTimer = null;
  }
  if (reconnectTimer !== null) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
  if (lastData !== null && queryWaiters.length > 0) resolveQueryWaiters(lastData);
  queryWaiters = [];
  pendingData = null;
  dirtyWhileBusy = false;
  lastData = null;
  snapshot = undefined;
  subscription?.unsubscribe();
  subscription = null;
  subscriptionGeneration += 1;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  if (subscription === null) start();
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0) stop();
  };
}

function getSnapshot(): WorkspaceLiveSnapshot | undefined {
  return snapshot;
}

export function useWorkspaceLiveData(): WorkspaceLiveSnapshot | undefined {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

export function useWorkspaceConfig(): RulesConfig | undefined {
  return useWorkspaceLiveData()?.config;
}

export function useWorkspaceEmails(): readonly StoredEmail[] {
  return useWorkspaceLiveData()?.emails ?? EMPTY_EMAILS;
}

interface MergeCacheEntry {
  rawItems: readonly ExtractedItem[];
  override: EmailManualOverride | undefined;
  isIgnored: boolean;
  merged: ExtractedItem[];
}

const mergeCache = new Map<string, MergeCacheEntry>();

export function mergeWorkspaceItems(
  email: StoredEmail,
  rawItems: readonly ExtractedItem[],
  override: EmailManualOverride | undefined,
): ExtractedItem[] {
  const cached = mergeCache.get(email.id);
  if (
    cached !== undefined
    && cached.rawItems === rawItems
    && cached.override === override
    && cached.isIgnored === email.isIgnored
  ) {
    return cached.merged;
  }
  const merged = mergeEmailItemsWithOverride(email, rawItems, override);
  mergeCache.set(email.id, { rawItems, override, isIgnored: email.isIgnored, merged });
  return merged;
}

function pruneMergeCache(validEmailIds: ReadonlySet<string>): void {
  for (const key of mergeCache.keys()) {
    if (!validEmailIds.has(key)) mergeCache.delete(key);
  }
}

function groupItemsByEmail(items: readonly ExtractedItem[]): Map<string, ExtractedItem[]> {
  const map = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const bucket = map.get(item.emailId);
    if (bucket === undefined) map.set(item.emailId, [item]);
    else bucket.push(item);
  }
  return map;
}

export function useMergedWorkspaceItems(): MergedWorkspaceItems {
  const data = useWorkspaceLiveData();
  const overrides = useManualOverrides();
  return useMemo<MergedWorkspaceItems>(() => {
    if (data === undefined) return EMPTY_MERGED;
    const rawByEmail = groupItemsByEmail(data.items);
    const itemsByEmail = new Map<string, ExtractedItem[]>();
    const effectiveItems: ExtractedItem[] = [];
    const validIds = new Set<string>();
    for (const email of data.emails) {
      validIds.add(email.id);
      const merged = mergeWorkspaceItems(email, rawByEmail.get(email.id) ?? EMPTY_ITEMS, overrides[email.id]);
      itemsByEmail.set(email.id, merged);
      for (const item of merged) effectiveItems.push(item);
    }
    pruneMergeCache(validIds);
    return { itemsByEmail, effectiveItems };
  }, [data, overrides]);
}

export interface WorkspaceTagMetadata {
  readonly tag: string;
  readonly count: number;
}

export interface WorkspaceMetadataIndex {
  readonly ruleHitCounts: ReadonlyMap<string, number>;
  readonly unmatchedCount: number;
  readonly tagPool: readonly WorkspaceTagMetadata[];
  readonly emailIdsByTag: ReadonlyMap<string, ReadonlySet<string>>;
}

const EMPTY_METADATA_INDEX: WorkspaceMetadataIndex = Object.freeze({
  ruleHitCounts: new Map<string, number>(),
  unmatchedCount: 0,
  tagPool: [],
  emailIdsByTag: new Map<string, ReadonlySet<string>>(),
});

function collectExtraTags(item: ExtractedItem): readonly string[] {
  const raw = item.ext["extra_tags"];
  if (!Array.isArray(raw)) return [];
  const tags: string[] = [];
  for (const value of raw) {
    if (typeof value !== "string") continue;
    const tag = value.trim();
    if (tag.length > 0 && !tags.includes(tag)) tags.push(tag);
  }
  return tags;
}

function buildMetadataIndex(
  data: WorkspaceLiveData,
  overrides: Readonly<Record<string, EmailManualOverride>>,
): WorkspaceMetadataIndex {
  const rawByEmail = groupItemsByEmail(data.items);
  const ruleHitCounts = new Map<string, number>();
  const tagEmailIds = new Map<string, Set<string>>();
  let unmatchedCount = 0;
  for (const email of data.emails) {
    const items = rawByEmail.get(email.id) ?? EMPTY_ITEMS;
    const override = overrides[email.id];
    const mergedItems = mergeEmailItemsWithOverride(email, items, override);
    const ruleIds = new Set<string>();
    const tags = new Set<string>();
    for (const item of mergedItems) {
      if (typeof item.ruleId === "string" && item.ruleId.trim().length > 0) ruleIds.add(item.ruleId);
      for (const tag of collectExtraTags(item)) tags.add(tag);
    }
    for (const tag of override?.extraTags ?? []) {
      const trimmed = tag.trim();
      if (trimmed.length > 0) tags.add(trimmed);
    }
    if (ruleIds.size === 0) unmatchedCount += 1;
    for (const ruleId of ruleIds) ruleHitCounts.set(ruleId, (ruleHitCounts.get(ruleId) ?? 0) + 1);
    for (const tag of tags) {
      const bucket = tagEmailIds.get(tag);
      if (bucket === undefined) tagEmailIds.set(tag, new Set([email.id]));
      else bucket.add(email.id);
    }
  }
  const tagPool = [...tagEmailIds.entries()]
    .map(([tag, ids]) => ({ tag, count: ids.size }))
    .sort((left, right) => right.count - left.count || left.tag.localeCompare(right.tag));
  const emailIdsByTag = new Map<string, ReadonlySet<string>>();
  for (const [tag, ids] of tagEmailIds) emailIdsByTag.set(tag, ids);
  return { ruleHitCounts, unmatchedCount, tagPool, emailIdsByTag };
}

export function useWorkspaceMetadataIndex(): WorkspaceMetadataIndex {
  const data = useWorkspaceLiveData();
  const overrides = useManualOverrides();
  return useMemo<WorkspaceMetadataIndex>(
    () => (data === undefined ? EMPTY_METADATA_INDEX : buildMetadataIndex(data, overrides)),
    [data, overrides],
  );
}
export async function forceRefreshWorkspace(options?: ForceRefreshWorkspaceOptions): Promise<void> {
  const source = options?.source ?? "mutation";
  const shouldBroadcast = options?.broadcast !== false;
  try {
  const [
    projectModule,
    overrideModule,
    chatModule,
    radarModule,
    memoryModule,
    uiModule,
    supportModule,
    searchModule,
  ] = await Promise.all([
    import("./projectStore"),
    import("./manualOverrideStore"),
    import("./chatStore"),
    import("./radarStore"),
    import("./memoryStore"),
    import("./uiStore"),
    import("../services/runtimeSupport"),
    import("../services/emailLookupIndex"),
  ]);
  await Promise.all([
    projectModule.flushProjectPersistence(),
    overrideModule.flushOverridePersistence(),
    chatModule.flushChatPersistence(),
  ]);
  searchModule.invalidateEmailIndex(runtimeStore);
  await Promise.all([
    projectModule.syncProjectsFromDb(runtimeStore),
    overrideModule.syncManualOverridesFromDb(runtimeStore),
  ]);
  await radarModule.flushRadarPersistence();
  if (typeof localStorage !== "undefined" && localStorage.getItem(radarModule.RADAR_DISMISSED_KEY) !== null) {
    await radarModule.hydrateRadarAcknowledgedFromDb(runtimeStore);
  } else {
    await radarModule.syncRadarAcknowledgedFromDb(runtimeStore);
  }
  memoryModule.reloadMemoriesFromStorage();
  if (source === "remote" || source === "manual") {
    uiModule.reloadUiPrefsFromStorage();
    supportModule.reloadAccountAiMinDatesFromStorage();
    const chat = chatModule.getChatSnapshot();
    if (!chat.isSending && !chat.isCompacting) {
      try {
        await chatModule.hydrateChatStoreFromDb(runtimeStore);
      } catch {
        /* chat rehydration is best-effort */
      }
    }
  }
  await refreshWorkspaceLiveStore();
  if (listeners.size > 0 && subscription === null && !isBackgroundBusy()) start();
  const latest = snapshot;
  if (latest !== undefined) {
    const ctx = uiModule.getUiSnapshot().viewportContext;
    const emailIds = new Set(latest.emails.map((email) => email.id));
    if (ctx.selected_email_id !== null && !emailIds.has(ctx.selected_email_id)) {
      uiModule.uiActions.setViewportContext({ selected_email_id: null });
    }
    const projectIds = new Set(projectModule.getProjectsSnapshot().map((project) => project.id));
    if (ctx.active_project_id !== null && !projectIds.has(ctx.active_project_id)) {
      uiModule.uiActions.setViewportContext({ active_project_id: null });
    }
  }
  } catch (error) {
    console.warn("[CleverInbox] forceRefreshWorkspace failed:", error);
  }
  refreshEpoch += 1;
  notifyEpoch();
  if (typeof window !== "undefined") window.dispatchEvent(new Event("ci:prompt-policy-updated"));
  if (shouldBroadcast) broadcastWorkspaceMutation();
}

bindMutationBus();