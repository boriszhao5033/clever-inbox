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
let lastCommitAt = 0;
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let busy = false;
let subscription: { unsubscribe: () => void } | null = null;
let jobUnsubscribe: (() => void) | null = null;
let repairUnsubscribe: (() => void) | null = null;
let transitionsBound = false;
const listeners = new Set<() => void>();

function isBackgroundBusy(): boolean {
  return getJobState().running || isDataRepairRunning();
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
  };
}

let cachedConfigUpdatedAt: number | null = null;
let cachedConfig: RulesConfig | undefined;
function parseConfig(row: { config: RulesConfig; updatedAt: number } | undefined): RulesConfig | undefined {
  if (row === undefined) {
    cachedConfigUpdatedAt = null;
    cachedConfig = undefined;
    return undefined;
  }
  if (cachedConfigUpdatedAt === row.updatedAt) return cachedConfig;
  const parsed = RulesConfigSchema.safeParse(row.config);
  cachedConfigUpdatedAt = row.updatedAt;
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

async function runQuery(): Promise<WorkspaceLiveData> {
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
  snapshot = buildSnapshot(data);
  lastCommitAt = Date.now();
  emit();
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
  if (isBackgroundBusy()) {
    pendingData = data;
    scheduleFlush();
    return;
  }
  commitData(data);
}

function handleBusyTransition(): void {
  const nextBusy = isBackgroundBusy();
  if (busy && !nextBusy) {
    if (flushTimer !== null) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    flushPending();
  }
  busy = nextBusy;
}

function start(): void {
  if (subscription !== null) return;
  busy = isBackgroundBusy();
  try {
    subscription = liveQuery(runQuery).subscribe({
      next: (data) => handleData(data),
      error: (error: unknown) => {
        console.error("[CleverInbox]", error);
        subscription = null;
      },
    });
  } catch (error) {
    console.error("[CleverInbox]", error);
  }
  if (!transitionsBound) {
    transitionsBound = true;
    jobUnsubscribe = subscribeJobState(handleBusyTransition);
    repairUnsubscribe = subscribeDataRepairState(handleBusyTransition);
  }
}

function stop(): void {
  if (flushTimer !== null) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  flushPending();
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
  merged: ExtractedItem[];
}

const mergeCache = new Map<string, MergeCacheEntry>();

export function mergeWorkspaceItems(
  email: StoredEmail,
  rawItems: readonly ExtractedItem[],
  override: EmailManualOverride | undefined,
): ExtractedItem[] {
  const cached = mergeCache.get(email.id);
  if (cached !== undefined && cached.rawItems === rawItems && cached.override === override) {
    return cached.merged;
  }
  const merged = mergeEmailItemsWithOverride(email, rawItems, override);
  mergeCache.set(email.id, { rawItems, override, merged });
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
