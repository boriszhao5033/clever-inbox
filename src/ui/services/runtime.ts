import { useSyncExternalStore } from "react";
import {
  CleverInboxStore, MockAdapter, ThunderbirdAdapter,
  abortActiveEpoch, beginEpochAbortScope, callCopilotLLM, callTextLLM, createCoreEngine, createCoreQueries,
  getRunEpoch, uiT,
} from "../../index";
import type {
  ChatMessage, CopilotChatMessage, CopilotLLMResult, CoreEngineAPI, FinalizingStage, GenerateReportParams, GlobalConfig, LLMClientOptions,
  MailAccountInfo, MailAdapter, ModelSlotConfig, OpenAiToolDef, RulesConfig, SlotName, StoredEmail, StoredReport, SyncProgressEvent, UiKey,
} from "../../index";
import { getTokenSnapshot, tokenActions } from "../state/tokenStore";
import { buildScopedBackgroundMemory } from "../state/memoryStore";
import { monitoredFetch } from "./runtimeSupport";
import { getAccountAiMinTimestamps, getSavedReportCheckpointTs, saveReportCheckpointTs } from "./runtimeSupport";
import { forceRefreshWorkspace, refreshWorkspaceLiveStore } from "../state/workspaceLiveStore";
import { WindowedAdapter } from "./windowedAdapter";
import { createPipelineFetch } from "./aiPipelineBridge";
import { createPipelineEngine } from "./pipelineEngine";
import { getEffectiveBootstrapGuidance } from "./promptPolicyStore";
import { resolveActiveAcceleratorSlots } from "./batchAcceleratorPool";
import { clearRateGovernorCircuitBreaker, isEndpointHttp11ProxyClamped, registerRateGovernorCircuitBreakerListener } from "./llmRateGovernor";
import {
  backfillLegacyBodies as runBackfillLegacy,
  backfillSingleEmailBody as runBackfillSingle,
  persistDualFormatFromRaw, awaitAllRawPersistence,
  type BackfillProgressOptions,
} from "./bodyBackfillService";
import { forceReprocessEmails } from "./reprocessService";
import { drainLocalCleanup } from "./localCleanupEngine";
import { cancelAllActiveTranslations } from "./emailTranslationService";
import { getEmailBodyExt } from "./emailBodyStore";
import {
  DETECTED_BROWSER_LOCALE, PHASE_KEYS, cleanupAbortedEmails, collectAvailableAccounts,
  detectMailClient, formatCoreError, registerWatchdogHeartbeat, resolveReportScope, syncUnloadGuard,
} from "./runtimeSupport";

export { WindowedAdapter } from "./windowedAdapter";
export {
  DETECTED_BROWSER_LOCALE, PHASE_KEYS, cleanupAbortedEmails, collectAvailableAccounts,
  detectMailClient, formatCoreError, resolveReportScope, syncUnloadGuard,
} from "./runtimeSupport";
export { forceReprocessEmail, forceReprocessEmails } from "./reprocessService";
export {
  ACCOUNT_AI_MIN_DATE_KEY, LAST_REPORT_CHECKPOINT_KEY, clearSavedReportCheckpointTs,
  getAccountAiMinDates, getAccountAiMinTimestamps, getLlmAttemptCount, getLlmSuccessCount,
  getSavedReportCheckpointTs, monitoredFetch, readLastReportTs, replaceAccountAiMinDates, saveReportCheckpointTs, setAccountAiMinDate, setAccountAiMinDatesBatch, useAccountAiMinDates, writeLastReportTs,
} from "./runtimeSupport";

export const isMailClientEnv = detectMailClient();

function loadHarnessAdapter(): Promise<MailAdapter> {
  return import("./devHarnessClient").then((module) => module.getHarnessAdapter());
}

function createLazyHarnessAdapter(): MailAdapter {
  let pending: Promise<MailAdapter> | null = null;
  const load = (): Promise<MailAdapter> => {
    if (pending === null) pending = loadHarnessAdapter();
    return pending;
  };
  return {
    listNew: async (cursors, limitPerAccount) => (await load()).listNew(cursors, limitPerAccount),
    getRaw: async (messageId) => (await load()).getRaw(messageId),
    openInClient: async (messageId) => {
      await (await load()).openInClient(messageId);
    },
    listAccounts: async () => {
      const adapter = await load();
      return adapter.listAccounts === undefined ? [] : adapter.listAccounts();
    },
    refetchRawEmail: async (target) => {
      const adapter = await load();
      return adapter.refetchRawEmail === undefined ? null : adapter.refetchRawEmail(target);
    },
  };
}

export function isHarnessActive(): boolean {
  return import.meta.env.DEV
    && !isMailClientEnv
    && typeof window !== "undefined"
    && window.location.protocol !== "moz-extension:"
    && new URLSearchParams(window.location.search).get("harness") === "1";
}
export const store = new CleverInboxStore();
export const queries = createCoreQueries(store, DETECTED_BROWSER_LOCALE);
let activeController: AbortController | null = null;
let activeJobTimeout: ReturnType<typeof setTimeout> | null = null;
const baseAdapter: MailAdapter = isMailClientEnv
  ? new ThunderbirdAdapter({
      getIncludedFolderTypes: async () => (await queries.getConfig()).global.included_folder_types,
      getIncludedAccountIds: () => windowedAdapter.getIncludedAccountIds(),
      getMinTimestampFloor: () => windowedAdapter.getMinTimestampFloor(),
      getAccountMinTimestamps: () => getAccountAiMinTimestamps(),
      getExistingEmailIds: async () => new Set((await store.emails.toCollection().primaryKeys()).map(String)),
      getBlockedEmailIds: () => store.getTombstoneIdSet(),
      shouldRefetchIncompleteEmail: async (id) => {
        const row = await store.emails.get(id);
        if (row?.needsBodyRefetch === true) return true;
        return (await getEmailBodyExt(id))?.ingestionStatus === "partial_error";
      },
      getUncoveredWindows: (accountId, effectiveFromTs, nowTs) =>
        windowedAdapter.getUncoveredWindowsForAccount(accountId) ?? [{ fromTs: effectiveFromTs, toTs: nowTs }],
      onFolderScanWarning: ({ accountId }) => windowedAdapter.recordFolderWarning(accountId),
      getAbortSignal: () => activeController?.signal,
    })
  : import.meta.env.DEV
    && typeof window !== "undefined"
    && window.location.protocol !== "moz-extension:"
    && new URLSearchParams(window.location.search).get("harness") === "1"
    ? createLazyHarnessAdapter()
    : new MockAdapter();
export const windowedAdapter = new WindowedAdapter(baseAdapter, () => activeController?.signal);
windowedAdapter.setBlockedEmailIdsProvider(() => store.getTombstoneIdSet());
windowedAdapter.setOnRawFetched(async (raw, context) => {
  const config = await store.getConfig();
  const emailId = context?.emailId ?? raw.id;
  const scoped = emailId.trim().length > 0 ? { ...raw, id: emailId } : raw;
  const existing = context?.existingEmail
    ?? (emailId.trim().length > 0 ? await store.emails.get(emailId) : undefined);
  await persistDualFormatFromRaw(store, scoped, config.global.blocked_senders, existing);
});
export const adapter: MailAdapter = windowedAdapter;
const llmOptions: LLMClientOptions = { fetchImpl: createPipelineFetch(store, monitoredFetch), onHeartbeat: () => refreshActiveJobWatchdog() };
Object.defineProperty(llmOptions, "signal", { enumerable: true, get: () => activeController?.signal });
const rawEngine: CoreEngineAPI = createCoreEngine({
  store, adapter: windowedAdapter, llmOptions, initialLocale: DETECTED_BROWSER_LOCALE,
  getBootstrapPrompt: () => getEffectiveBootstrapGuidance(),
  getAcceleratorSlots: () => resolveActiveAcceleratorSlots(store),
  onHeartbeat: () => refreshActiveJobWatchdog(),
  isHttp11ProxyClamped: (baseUrl) => isEndpointHttp11ProxyClamped(baseUrl),
});
export const engine: CoreEngineAPI = createPipelineEngine({
  rawEngine, store, adapter: windowedAdapter, locale: DETECTED_BROWSER_LOCALE,
});

export type JobKind = "sync" | "report" | "rerun" | "backfill" | "repair";
export interface JobState {
  running: boolean; jobKind: JobKind | null; phaseKey: UiKey; completed: number; total: number;
  cancelled: boolean; errorMessage: string | null;
  streamingBriefingMarkdown?: string | null;
  finalizingStage?: FinalizingStage | null;
  fetchedCount?: number;
  fetchTotal?: number;
  cleanedCount?: number;
  processed?: number;
}
const INITIAL_JOB_STATE: JobState = Object.freeze({
  running: false, jobKind: null, phaseKey: "status.ready", completed: 0, total: 0, cancelled: false, errorMessage: null,
  streamingBriefingMarkdown: null, finalizingStage: null, fetchedCount: 0, fetchTotal: 0, cleanedCount: 0, processed: 0,
});
const jobListeners = new Set<() => void>();
let jobState: JobState = INITIAL_JOB_STATE;
function jobSnapshot(): JobState { return jobState; }
function subscribeJob(listener: () => void): () => void {
  jobListeners.add(listener);
  return () => { jobListeners.delete(listener); };
}
const cleanupListeners = new Set<() => void>();
let cleanupRunning = false;
const activeJobPromises = new Set<Promise<unknown>>();
function cleanupSnapshot(): boolean { return cleanupRunning; }
function subscribeCleanup(listener: () => void): () => void {
  cleanupListeners.add(listener);
  return () => { cleanupListeners.delete(listener); };
}
export function isCleanupRunning(): boolean { return cleanupRunning; }
export function setCleanupRunning(active: boolean): void {
  if (cleanupRunning === active) return;
  cleanupRunning = active;
  for (const listener of cleanupListeners) listener();
  for (const listener of jobListeners) listener();
}
export function useCleanupRunning(): boolean {
  return useSyncExternalStore(subscribeCleanup, cleanupSnapshot, cleanupSnapshot);
}
export function getJobState(): JobState { return jobState; }
export function setJobState(patch: Partial<JobState>): void {
  jobState = { ...jobState, ...patch };
  syncUnloadGuard(jobState.running);
  for (const listener of jobListeners) listener();
}
function clearJobTimeout(): void {
  if (activeJobTimeout !== null) { clearTimeout(activeJobTimeout); activeJobTimeout = null; }
}
function refreshJobTimeout(controller: AbortController): void {
  clearJobTimeout();
  activeJobTimeout = setTimeout(() => {
    if (activeController !== controller) return;
    controller.abort();
    clearProgressFlush();
    setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null, finalizingStage: null });
  }, 180_000);
}
export function refreshActiveJobWatchdog(): void {
  if (activeController !== null) refreshJobTimeout(activeController);
}
export function handleFinalizingStage(stage: FinalizingStage | null): void {
  refreshActiveJobWatchdog();
  setJobState({ finalizingStage: stage });
  if (stage === "refreshing_views") void refreshWorkspaceLiveStore();
}
registerWatchdogHeartbeat(refreshActiveJobWatchdog);
let progressFlushTimer: ReturnType<typeof setTimeout> | null = null;
interface ProgressFields {
  phaseKey: UiKey;
  completed: number;
  total: number;
  fetchedCount?: number;
  fetchTotal?: number;
  cleanedCount?: number;
}
let pendingProgress: ProgressFields | null = null;
let lastProgressPushAt = 0;
const PROGRESS_PUSH_THROTTLE_MS = 250;

function clearProgressFlush(): void {
  if (progressFlushTimer !== null) { clearTimeout(progressFlushTimer); progressFlushTimer = null; }
  pendingProgress = null;
}

function flushProgressNow(fields: ProgressFields): void {
  if (progressFlushTimer !== null) { clearTimeout(progressFlushTimer); progressFlushTimer = null; }
  pendingProgress = null;
  lastProgressPushAt = Date.now();
  const fetchedCount = fields.fetchedCount ?? jobState.fetchedCount;
  const fetchTotal = fields.fetchTotal ?? jobState.fetchTotal;
  const cleanedCount = fields.cleanedCount ?? jobState.cleanedCount;
  setJobState({
    phaseKey: fields.phaseKey,
    completed: fields.completed,
    total: fields.total,
    processed: fields.completed,
    ...(fetchedCount !== undefined ? { fetchedCount } : {}),
    ...(fetchTotal !== undefined ? { fetchTotal } : {}),
    ...(cleanedCount !== undefined ? { cleanedCount } : {}),
  });
}

function scheduleProgressFlush(): void {
  if (progressFlushTimer !== null) return;
  const delay = Math.max(0, PROGRESS_PUSH_THROTTLE_MS - (Date.now() - lastProgressPushAt));
  progressFlushTimer = setTimeout(() => {
    progressFlushTimer = null;
    const pending = pendingProgress;
    pendingProgress = null;
    if (pending === null) return;
    flushProgressNow(pending);
  }, delay);
}

export function handleProgress(event: SyncProgressEvent): void {
  if (!jobState.running) return;
  if (activeController !== null) refreshJobTimeout(activeController);
  const phaseKey = PHASE_KEYS[event.phase];
  const now = Date.now();
  const fields: ProgressFields = {
    phaseKey,
    completed: event.completed,
    total: event.total,
    ...(event.fetchedCount !== undefined ? { fetchedCount: event.fetchedCount } : {}),
    ...(event.fetchTotal !== undefined ? { fetchTotal: event.fetchTotal } : {}),
    ...(event.cleanedCount !== undefined ? { cleanedCount: event.cleanedCount } : {}),
  };
  const immediate = phaseKey !== jobState.phaseKey
    || event.completed === 0
    || event.completed >= event.total
    || now - lastProgressPushAt >= PROGRESS_PUSH_THROTTLE_MS;
  if (immediate) {
    flushProgressNow(fields);
    return;
  }
  pendingProgress = fields;
  scheduleProgressFlush();
}

function handleRuntimeRateCircuit(): void {
  if (!jobState.running || jobState.jobKind === "repair") return;
  const controller = activeController;
  if (controller !== null && !controller.signal.aborted) {
    try { controller.abort("RATE_LIMIT_CIRCUIT"); } catch { /* abort is best effort */ }
  }
  clearProgressFlush();
  setJobState({
    running: false,
    jobKind: null,
    phaseKey: "status.rateCircuitPaused",
    cancelled: false,
    errorMessage: uiT(DETECTED_BROWSER_LOCALE, "status.rateCircuitPaused"),
    finalizingStage: null,
  });
}
registerRateGovernorCircuitBreakerListener(handleRuntimeRateCircuit);
export function beginJob(kind: JobKind): AbortController {
  activeController?.abort();
  clearJobTimeout();
  clearProgressFlush();
  lastProgressPushAt = 0;
  clearRateGovernorCircuitBreaker();
  beginEpochAbortScope("SUPERSEDED");
  windowedAdapter.setAccountMinTimestamps(getAccountAiMinTimestamps());
  const controller = new AbortController();
  activeController = controller;
  setJobState({ running: true, jobKind: kind, phaseKey: "status.fetching", completed: 0, total: 0, cancelled: false, errorMessage: null, streamingBriefingMarkdown: null, finalizingStage: null, fetchedCount: 0, fetchTotal: 0, cleanedCount: 0, processed: 0 });
  refreshJobTimeout(controller);
  return controller;
}
export function releaseJobController(controller: AbortController): boolean {
  if (activeController !== controller) return false;
  activeController = null;
  clearJobTimeout();
  clearProgressFlush();
  return true;
}
async function runJob(kind: JobKind, operation: () => Promise<unknown>): Promise<boolean> {
  const controller = beginJob(kind);
  const expectedEpoch = getRunEpoch();
  const task = (async (): Promise<boolean> => {
    try {
      await operation();
      if (getRunEpoch() !== expectedEpoch || activeController !== controller) return false;
      if (controller.signal.aborted) {
        await cleanupAbortedEmails(store);
        if (getRunEpoch() !== expectedEpoch || activeController !== controller) return false;
        setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null, finalizingStage: null });
        return false;
      }
      setJobState({ running: false, jobKind: null, phaseKey: "status.syncDone", cancelled: false, errorMessage: null, finalizingStage: null });
      return true;
    } catch (error) {
      if (controller.signal.aborted) await cleanupAbortedEmails(store);
      if (getRunEpoch() !== expectedEpoch || activeController !== controller) return false;
      if (controller.signal.aborted) {
        setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null, finalizingStage: null });
        return false;
      }
      console.error("[CleverInbox]", error);
      setJobState({ running: false, jobKind: null, phaseKey: "status.failed", errorMessage: formatCoreError(error, DETECTED_BROWSER_LOCALE), finalizingStage: null });
      return false;
    } finally {
      if (activeController === controller) { activeController = null; clearJobTimeout(); clearProgressFlush(); }
      await forceRefreshWorkspace();
    }
  })();
  activeJobPromises.add(task);
  try {
    return await task;
  } finally {
    activeJobPromises.delete(task);
  }
}
export async function runSyncJob(opts: {
  manualOverride?: boolean;
  bypassSoftCap?: boolean;
  background?: boolean;
  minTimestampFloor?: number;
  accountIds?: readonly string[] | null;
} = {}): Promise<boolean> {
  if (opts.background === true && (jobState.running || isCleanupRunning())) return false;
  if (getTokenSnapshot().isSoftCapReached && opts.manualOverride !== true && opts.bypassSoftCap !== true) return false;
  if (jobState.running || isCleanupRunning()) return false;
  if (opts.manualOverride === true) tokenActions.overrideTodayCap();
  windowedAdapter.setMinTimestampFloor(opts.minTimestampFloor ?? 0);
  windowedAdapter.setIncludedAccountIds(opts.accountIds ?? null);
  windowedAdapter.setAccountMinTimestamps(getAccountAiMinTimestamps());
  try {
    return await runJob("sync", () => engine.syncNew({ onProgress: handleProgress, onFinalizingStage: handleFinalizingStage }));
  } finally {
    windowedAdapter.setMinTimestampFloor(0);
    windowedAdapter.setIncludedAccountIds(null);
  }
}
export async function runBackgroundAutoSyncIfIdle(): Promise<boolean> {
  if (jobState.running || isCleanupRunning() || getTokenSnapshot().isSoftCapReached) return false;
  return runSyncJob({ background: true });
}export async function runRerunJob(emailIds: string[]): Promise<boolean> {
  return (await forceReprocessEmails(emailIds)).ok;
}
export function stopActiveJob(opts?: { force?: boolean }): void {
  if (opts?.force !== true && jobState.running && (jobState.finalizingStage ?? null) !== null) return;
  const controller = activeController;
  const hadActive = controller !== null || jobState.running;
  abortActiveEpoch("USER_PAUSED");
  if (controller !== null && !controller.signal.aborted) {
    try { controller.abort("USER_PAUSED"); } catch { }
  }
  clearJobTimeout();
  clearProgressFlush();
  if (!hadActive) return;
  if (controller !== null) releaseJobController(controller);
  setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null, streamingBriefingMarkdown: null, finalizingStage: null });
  void cleanupAbortedEmails(store);
}
export function trackActiveJobPromise<T>(task: Promise<T>): Promise<T> {
  activeJobPromises.add(task);
  void task.then(
    () => { activeJobPromises.delete(task); },
    () => { activeJobPromises.delete(task); },
  );
  return task;
}
export async function stopAndDrainActiveJob(): Promise<void> {
  cancelAllActiveTranslations();
  stopActiveJob({ force: true });
  const pending = [...activeJobPromises];
  if (pending.length > 0) await Promise.allSettled(pending);
  await drainLocalCleanup();
  await cleanupAbortedEmails(store);
  await awaitAllRawPersistence(adapter);
}
export async function testModelConnection(slotConfig: ModelSlotConfig, signal: AbortSignal): Promise<void> {
  await callTextLLM(slotConfig, [{ role: "user", content: "Reply with OK." }], {
    fetchImpl: monitoredFetch, signal, maxRetries: 0, timeoutMs: 25_000, temperature: 0,
  });
}
export async function invokeCopilotSlot(slot: SlotName, messages: readonly ChatMessage[], signal: AbortSignal): Promise<string> {
  const config = (await store.resolveSlotConfig(slot)) ?? (await store.resolveSlotConfig("tier1"));
  if (config === undefined) throw new Error("No model key configured for this slot");
  return callTextLLM(config, messages, {
    fetchImpl: monitoredFetch, signal, timeoutMs: 60_000, maxRetries: 0, temperature: 0.2,
  });
}
const COPILOT_LLM_TIMEOUT_MS = 65_000;

export async function invokeCopilotLLM(
  slot: SlotName,
  messages: readonly CopilotChatMessage[],
  tools: readonly OpenAiToolDef[],
  signal: AbortSignal,
): Promise<CopilotLLMResult> {
  const config = (await store.resolveSlotConfig(slot)) ?? (await store.resolveSlotConfig("tier1"));
  if (config === undefined) throw new Error("No model key configured for this slot");
  return callCopilotLLM(config, messages, {
    fetchImpl: monitoredFetch,
    signal,
    thinkingMode: "disabled",
    temperature: 0.1,
    maxRetries: 2,
    timeoutMs: COPILOT_LLM_TIMEOUT_MS,
    tools,
  });
}
export async function updateGlobalPreferences(changes: Partial<GlobalConfig>, summary?: string): Promise<RulesConfig> {
  const patch = {
    patch_version: 1, summary: summary ?? "Update global preferences",
    operations: [{ op: "update_global", changes }],
  } as const;
  await queries.previewPatch(patch);
  const result = await engine.applyPatch(patch);
  if (changes.output_language !== undefined && typeof window !== "undefined") {
    window.dispatchEvent(new Event("ci:prompt-policy-updated"));
  }
  await forceRefreshWorkspace();
  return result.newConfig;
}
export function useJobState(): JobState {
  return useSyncExternalStore(subscribeJob, jobSnapshot, jobSnapshot);
}
export function subscribeJobState(listener: () => void): () => void {
  return subscribeJob(listener);
}
export async function runReportJob(params: GenerateReportParams): Promise<StoredReport | null> {
  if (jobState.running || isCleanupRunning()) return null;
  return trackActiveJobPromise(runReportJobBody(params));
}
async function runReportJobBody(params: GenerateReportParams): Promise<StoredReport | null> {
  const controller = beginJob("report");
  let throttleTimer: ReturnType<typeof setTimeout> | null = null;
  let pendingStreaming: string | null = null;
  let lastStreamingPushAt = 0;
  let firstStreamChunkHandled = false;
  const clearStreamingThrottle = (): void => {
    if (throttleTimer !== null) { clearTimeout(throttleTimer); throttleTimer = null; }
    pendingStreaming = null;
  };
  const pushStreamingMarkdown = (accumulated: string, immediate: boolean): void => {
    if (activeController !== controller || controller.signal.aborted) return;
    const now = Date.now();
    if (immediate || now - lastStreamingPushAt >= 120) {
      clearStreamingThrottle();
      lastStreamingPushAt = now;
      setJobState({ streamingBriefingMarkdown: accumulated });
      refreshActiveJobWatchdog();
      return;
    }
    pendingStreaming = accumulated;
    if (throttleTimer !== null) return;
    throttleTimer = setTimeout(() => {
      throttleTimer = null;
      const value = pendingStreaming;
      pendingStreaming = null;
      if (value === null) return;
      if (activeController !== controller || controller.signal.aborted) return;
      lastStreamingPushAt = Date.now();
      setJobState({ streamingBriefingMarkdown: value });
      refreshActiveJobWatchdog();
    }, Math.max(0, 120 - (Date.now() - lastStreamingPushAt)));
  };
  try {
    const effective = await resolveReportScope(params, {
      getCheckpoint: getSavedReportCheckpointTs,
      listReports: () => store.reports.toArray(),
    });
    const scopeMemory = buildScopedBackgroundMemory({ ruleId: effective.filters?.ruleIds?.[0] });
    const enriched = scopeMemory.trim().length > 0
      ? { ...effective, customInstruction: [effective.customInstruction, `Background memory:\n${scopeMemory}`].filter((part) => typeof part === "string" && part.length > 0).join("\n\n") }
      : effective;
    const report = await engine.generateReport({
      ...enriched,
      signal: controller.signal,
      onStreamChunk: (_delta: string, accumulated: string) => {
        const immediate = !firstStreamChunkHandled;
        firstStreamChunkHandled = true;
        pushStreamingMarkdown(accumulated, immediate);
      },
    });
    clearStreamingThrottle();
    if (controller.signal.aborted) await cleanupAbortedEmails(store);
    if (activeController !== controller) return null;
    if (controller.signal.aborted) {
      setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null, streamingBriefingMarkdown: null });
      return null;
    }
    if (report.checkpointEligible || (params.timeScope.mode === "since_last_report" && params.filters === undefined)) {
      saveReportCheckpointTs(report.coveredToTs);
    }
    try { await forceRefreshWorkspace(); } catch { /* workspace snapshot refresh is best-effort */ }
    setJobState({ running: false, jobKind: null, phaseKey: "status.syncDone", cancelled: false, errorMessage: null, streamingBriefingMarkdown: null });
    return report;
  } catch (error) {
    clearStreamingThrottle();
    if (controller.signal.aborted) await cleanupAbortedEmails(store);
    if (activeController !== controller) return null;
    setJobState({ streamingBriefingMarkdown: null });
    if (controller.signal.aborted) { setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null }); return null; }
    console.error("[CleverInbox]", error);
    setJobState({ running: false, jobKind: null, phaseKey: "status.failed", errorMessage: formatCoreError(error, DETECTED_BROWSER_LOCALE) });
    return null;
  } finally {
    clearStreamingThrottle();
    if (activeController === controller) { activeController = null; clearJobTimeout(); clearProgressFlush(); }
  }
}
interface AccountFallbackEntry {
  accountId: string;
  accountName: string;
}

export interface AccountListDiagnostics {
  accounts: MailAccountInfo[];
  error: string | null;
}

async function readFallbackAccountEntries(): Promise<AccountFallbackEntry[]> {
  const rawKeys = await store.emails.orderBy("accountId").uniqueKeys();
  const accountIds = [...new Set(rawKeys.filter((key): key is string => typeof key === "string" && key.length > 0))];
  return Promise.all(accountIds.map(async (accountId) => {
    const sample = await store.emails.where("accountId").equals(accountId).first();
    return { accountId, accountName: sample?.accountName ?? accountId };
  }));
}

export async function listAvailableAccountsWithDiagnostics(): Promise<AccountListDiagnostics> {
  let adapterError: string | null = null;
  let adapterAccounts: MailAccountInfo[] = [];
  try {
    adapterAccounts = await windowedAdapter.listAccounts();
  } catch (error) {
    adapterError = error instanceof Error ? error.message : String(error);
    adapterAccounts = [];
  }
  if (adapterAccounts.length === 0 && adapterError === null && baseAdapter instanceof ThunderbirdAdapter) {
    const lastError = baseAdapter.getLastAccountReadError();
    if (lastError !== null && lastError.length > 0) adapterError = lastError;
  }
  let fallbackEntries: AccountFallbackEntry[] = [];
  try {
    fallbackEntries = await readFallbackAccountEntries();
  } catch (error) {
    if (adapterError === null) adapterError = error instanceof Error ? error.message : String(error);
  }
  const accounts = collectAvailableAccounts(adapterAccounts, fallbackEntries as unknown as readonly StoredEmail[]);
  return { accounts, error: adapterError };
}

export async function listAvailableAccounts(): Promise<MailAccountInfo[]> {
  const result = await listAvailableAccountsWithDiagnostics();
  return result.accounts;
}
export async function openEmailInClient(platformMessageId: string | undefined): Promise<boolean> {
  try { await adapter.openInClient(platformMessageId ?? ""); return true; } catch { return false; }
}
export function backfillSingleEmailBody(emailId: string): Promise<boolean> {
  return runBackfillSingle({ store, adapter: windowedAdapter }, emailId);
}
export function backfillLegacyBodies(opts?: BackfillProgressOptions): Promise<{ scanned: number; updated: number; skipped: number }> {
  return runBackfillLegacy({ store, adapter: windowedAdapter }, {
    ...opts,
    signal: opts?.signal ?? activeController?.signal,
  });
}
export async function runBackfillJob(opts?: BackfillProgressOptions): Promise<boolean> {
  if (jobState.running || isCleanupRunning()) return false;
  return runJob("backfill", async () => {
    const userOnProgress = opts?.onProgress;
    await runBackfillLegacy({ store, adapter: windowedAdapter }, {
      ...opts,
      signal: opts?.signal ?? activeController?.signal,
      onProgress: (done, total) => {
        handleProgress({ batchId: "backfill", phase: "fetching", completed: done, total });
        userOnProgress?.(done, total);
      },
    });
  });
}
export { loadOfflineDemoWorkspace } from "./demoWorkspace";

