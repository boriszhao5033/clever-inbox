import { useSyncExternalStore } from "react";
import {
  CleverInboxStore, MockAdapter, ThunderbirdAdapter,
  callTextLLM, createCoreEngine, createCoreQueries,
} from "../../index";
import type {
  ChatMessage, CoreEngineAPI, GenerateReportParams, GlobalConfig, LLMClientOptions,
  MailAccountInfo, MailAdapter, ModelSlotConfig, RulesConfig, SlotName, StoredReport, SyncProgressEvent, UiKey,
} from "../../index";
import { getTokenSnapshot, tokenActions } from "../state/tokenStore";
import { buildScopedBackgroundMemory } from "../state/memoryStore";
import { monitoredFetch } from "./llmMonitor";
import { getAccountAiMinTimestamps, getSavedReportCheckpointTs, saveReportCheckpointTs } from "./briefingCheckpoint";
import { WindowedAdapter } from "./windowedAdapter";
import { DETECTED_BROWSER_LOCALE, detectMailClient, formatCoreError } from "./runtimeSupport";

export { WindowedAdapter } from "./windowedAdapter";
export { DETECTED_BROWSER_LOCALE, detectMailClient, formatCoreError } from "./runtimeSupport";

export const isMailClientEnv = detectMailClient();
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
      getAbortSignal: () => activeController?.signal,
    })
  : new MockAdapter();
export const windowedAdapter = new WindowedAdapter(baseAdapter, () => activeController?.signal);
export const adapter: MailAdapter = windowedAdapter;
const llmOptions: LLMClientOptions = { fetchImpl: monitoredFetch, timeoutMs: 65_000 };
Object.defineProperty(llmOptions, "signal", { enumerable: true, get: () => activeController?.signal });
export const engine: CoreEngineAPI = createCoreEngine({
  store, adapter: windowedAdapter, llmOptions, initialLocale: DETECTED_BROWSER_LOCALE,
});

export type JobKind = "sync" | "report" | "rerun";
export interface JobState {
  running: boolean; jobKind: JobKind | null; phaseKey: UiKey; completed: number; total: number;
  cancelled: boolean; errorMessage: string | null;
}
const INITIAL_JOB_STATE: JobState = Object.freeze({
  running: false, jobKind: null, phaseKey: "status.ready", completed: 0, total: 0, cancelled: false, errorMessage: null,
});
const jobListeners = new Set<() => void>();
let jobState: JobState = INITIAL_JOB_STATE;
let guardAttached = false;
function jobSnapshot(): JobState { return jobState; }
function subscribeJob(listener: () => void): () => void {
  jobListeners.add(listener);
  return () => { jobListeners.delete(listener); };
}
function beforeUnloadHandler(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = "";
}
function syncUnloadGuard(running: boolean): void {
  if (typeof window === "undefined") return;
  if (running && !guardAttached) {
    window.addEventListener("beforeunload", beforeUnloadHandler);
    guardAttached = true;
  } else if (!running && guardAttached) {
    window.removeEventListener("beforeunload", beforeUnloadHandler);
    guardAttached = false;
  }
}
function setJobState(patch: Partial<JobState>): void {
  jobState = { ...jobState, ...patch };
  syncUnloadGuard(jobState.running);
  for (const listener of jobListeners) listener();
}
const PHASE_KEYS: Record<SyncProgressEvent["phase"], UiKey> = {
  fetching: "status.fetching", cleaning: "status.cleaning", tier1: "status.screening",
  tier2: "status.extracting", done: "status.syncDone", error: "status.error",
};
function clearJobTimeout(): void {
  if (activeJobTimeout !== null) { clearTimeout(activeJobTimeout); activeJobTimeout = null; }
}
function refreshJobTimeout(controller: AbortController): void {
  clearJobTimeout();
  activeJobTimeout = setTimeout(() => {
    if (activeController !== controller) return;
    controller.abort();
    setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null });
  }, 75_000);
}
function handleProgress(event: SyncProgressEvent): void {
  if (!jobState.running) return;
  if (activeController !== null) refreshJobTimeout(activeController);
  setJobState({ phaseKey: PHASE_KEYS[event.phase], completed: event.completed, total: event.total });
}
function beginJob(kind: JobKind): AbortController {
  activeController?.abort();
  clearJobTimeout();
  windowedAdapter.setAccountMinTimestamps(getAccountAiMinTimestamps());
  const controller = new AbortController();
  activeController = controller;
  setJobState({ running: true, jobKind: kind, phaseKey: "status.fetching", completed: 0, total: 0, cancelled: false, errorMessage: null });
  refreshJobTimeout(controller);
  return controller;
}
async function cleanupAbortedEmails(): Promise<void> {
  for (const email of await store.emails.toArray()) {
    if (email.errorCode !== "LLMAbortError" && email.errorCode !== "AbortError") continue;
    await store.emails.put({
      ...email,
      status: email.status === "failed" ? "fetched" : email.status,
      errorCode: undefined,
      errorMsg: undefined,
    });
  }
}
async function runJob(kind: JobKind, operation: () => Promise<unknown>): Promise<boolean> {
  const controller = beginJob(kind);
  try {
    await operation();
    if (controller.signal.aborted) await cleanupAbortedEmails();
    if (activeController !== controller) return false;
    setJobState({ running: false, jobKind: null, phaseKey: "status.syncDone", cancelled: false, errorMessage: null });
    return true;
  } catch (error) {
    if (controller.signal.aborted) await cleanupAbortedEmails();
    if (activeController !== controller) return false;
    if (controller.signal.aborted) {
      setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null });
      return false;
    }
    console.error("[CleverInbox]", error);
    setJobState({ running: false, jobKind: null, phaseKey: "status.failed", errorMessage: formatCoreError(error, DETECTED_BROWSER_LOCALE) });
    return false;
  } finally {
    if (activeController === controller) { activeController = null; clearJobTimeout(); }
  }
}
export async function runSyncJob(opts: { manualOverride?: boolean; minTimestampFloor?: number; accountIds?: readonly string[] | null } = {}): Promise<boolean> {
  if (getTokenSnapshot().isSoftCapReached && opts.manualOverride !== true) return false;
  if (jobState.running) return false;
  if (opts.manualOverride === true) tokenActions.overrideTodayCap();
  windowedAdapter.setMinTimestampFloor(opts.minTimestampFloor ?? 0);
  windowedAdapter.setIncludedAccountIds(opts.accountIds ?? null);
  windowedAdapter.setAccountMinTimestamps(getAccountAiMinTimestamps());
  try {
    return await runJob("sync", () => engine.syncNew({ onProgress: handleProgress }));
  } finally {
    windowedAdapter.setMinTimestampFloor(0);
    windowedAdapter.setIncludedAccountIds(null);
  }
}
export async function runRerunJob(emailIds: string[]): Promise<boolean> {
  if (jobState.running) return false;
  return runJob("rerun", () => engine.rerunAI([...new Set(emailIds)], { onProgress: handleProgress }));
}
export function stopActiveJob(): void {
  activeController?.abort();
  clearJobTimeout();
  setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null });
  void cleanupAbortedEmails();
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
export async function updateGlobalPreferences(changes: Partial<GlobalConfig>, summary?: string): Promise<RulesConfig> {
  const patch = {
    patch_version: 1, summary: summary ?? "Update global preferences",
    operations: [{ op: "update_global", changes }],
  } as const;
  await queries.previewPatch(patch);
  const result = await engine.applyPatch(patch);
  return result.newConfig;
}
export function useJobState(): JobState {
  return useSyncExternalStore(subscribeJob, jobSnapshot, jobSnapshot);
}
async function resolveReportScope(params: GenerateReportParams): Promise<GenerateReportParams> {
  if (params.timeScope.mode !== "since_last_report") return params;
  const checkpoint = getSavedReportCheckpointTs();
  if (checkpoint <= 0) return params;
  let latestCoveredTo = 0;
  for (const report of await store.reports.toArray()) {
    if (report.checkpointEligible === false) continue;
    latestCoveredTo = Math.max(latestCoveredTo, report.coveredToTs);
  }
  if (checkpoint <= latestCoveredTo) return params;
  return { ...params, timeScope: { mode: "date_range", fromTs: checkpoint + 1, toTs: Date.now() } };
}
export async function runReportJob(params: GenerateReportParams): Promise<StoredReport | null> {
  if (jobState.running) return null;
  const controller = beginJob("report");
  try {
    const effective = await resolveReportScope(params);
    const scopeMemory = buildScopedBackgroundMemory({ ruleId: effective.filters?.ruleIds?.[0] });
    const enriched = scopeMemory.trim().length > 0
      ? { ...effective, customInstruction: [effective.customInstruction, `Background memory:\n${scopeMemory}`].filter((part) => typeof part === "string" && part.length > 0).join("\n\n") }
      : effective;
    const report = await engine.generateReport(enriched);
    if (report.checkpointEligible || (params.timeScope.mode === "since_last_report" && params.filters === undefined)) {
      saveReportCheckpointTs(report.coveredToTs);
    }
    if (controller.signal.aborted) await cleanupAbortedEmails();
    if (activeController !== controller) return null;
    setJobState({ running: false, jobKind: null, phaseKey: "status.syncDone", cancelled: false, errorMessage: null });
    return report;
  } catch (error) {
    if (controller.signal.aborted) await cleanupAbortedEmails();
    if (activeController !== controller) return null;
    if (controller.signal.aborted) { setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null }); return null; }
    console.error("[CleverInbox]", error);
    setJobState({ running: false, jobKind: null, phaseKey: "status.failed", errorMessage: formatCoreError(error, DETECTED_BROWSER_LOCALE) });
    return null;
  } finally {
    if (activeController === controller) { activeController = null; clearJobTimeout(); }
  }
}
export async function listAvailableAccounts(): Promise<MailAccountInfo[]> {
  const merged = new Map<string, MailAccountInfo>();
  for (const account of await windowedAdapter.listAccounts()) {
    if (account.id.length === 0) continue;
    merged.set(account.id, { id: account.id, name: account.name || account.id });
  }
  for (const email of await store.emails.toArray()) {
    if (email.accountId.length === 0 || merged.has(email.accountId)) continue;
    merged.set(email.accountId, { id: email.accountId, name: email.accountName || email.accountId });
  }
  return [...merged.values()];
}
export async function openEmailInClient(platformMessageId: string | undefined): Promise<boolean> {
  try { await adapter.openInClient(platformMessageId ?? ""); return true; } catch { return false; }
}
export { loadOfflineDemoWorkspace } from "./demoWorkspace";
