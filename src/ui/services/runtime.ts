import { useSyncExternalStore } from "react";
import {
  CleverInboxStore, CoreEngineError, MockAdapter, PatchValidationError, ThunderbirdAdapter,
  callTextLLM, createCoreEngine, createCoreQueries, resolveLocale, t, uiT,
} from "../../index";
import type {
  CoreEngineAPI, EmailCursor, EmailMeta, GenerateReportParams, GlobalConfig, LLMClientOptions, LocaleCode,
  MailAdapter, ModelSlotConfig, RawEmail, RulesConfig, StoredReport, SyncProgressEvent, UiKey,
} from "../../index";
import { getTokenSnapshot, tokenActions } from "../state/tokenStore";
import { handleDemoFetch, isDemoEndpoint } from "./demoResponder";

export const DETECTED_BROWSER_LOCALE = resolveLocale(
  typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US",
);

interface MessengerProbe { readonly messenger?: { readonly accounts?: unknown } }
function detectMailClient(): boolean {
  const accounts = (globalThis as unknown as MessengerProbe).messenger?.accounts;
  return typeof accounts === "object" && accounts !== null;
}
export const isMailClientEnv = detectMailClient();
export const store = new CleverInboxStore();
export const queries = createCoreQueries(store, DETECTED_BROWSER_LOCALE);

export class WindowedAdapter implements MailAdapter {
  private readonly inner: MailAdapter;
  private minTimestampFloor = 0;
  constructor(inner: MailAdapter) { this.inner = inner; }
  setMinTimestampFloor(timestamp: number): void {
    this.minTimestampFloor = Number.isFinite(timestamp) && timestamp > 0 ? timestamp : 0;
  }
  async listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]> {
    const metas = await this.inner.listNew(cursors, limitPerAccount);
    return this.minTimestampFloor > 0 ? metas.filter((meta) => meta.receivedAt >= this.minTimestampFloor) : metas;
  }
  getRaw(messageId: string): Promise<RawEmail> { return this.inner.getRaw(messageId); }
  openInClient(messageId: string): Promise<void> { return this.inner.openInClient(messageId); }
}
const baseAdapter: MailAdapter = isMailClientEnv
  ? new ThunderbirdAdapter({
      getIncludedFolderTypes: async () => (await queries.getConfig()).global.included_folder_types,
    })
  : new MockAdapter();
export const windowedAdapter = new WindowedAdapter(baseAdapter);
export const adapter: MailAdapter = windowedAdapter;
let activeController: AbortController | null = null;
let activeJobTimeout: ReturnType<typeof setTimeout> | null = null;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function usageTokens(payload: unknown): number {
  if (!isRecord(payload) || !isRecord(payload["usage"])) return 0;
  const usage = payload["usage"];
  const total = usage["total_tokens"];
  if (typeof total === "number" && Number.isFinite(total) && total > 0) return Math.round(total);
  const prompt = usage["prompt_tokens"];
  const completion = usage["completion_tokens"];
  if (typeof prompt !== "number" || !Number.isFinite(prompt) || typeof completion !== "number" || !Number.isFinite(completion)) return 0;
  const sum = prompt + completion;
  return sum > 0 ? Math.round(sum) : 0;
}
async function recordResponseUsage(response: Response, requestBody: BodyInit | null | undefined): Promise<void> {
  const text = await response.text();
  let tokens = 0;
  try { tokens = usageTokens(JSON.parse(text) as unknown); } catch { tokens = 0; }
  if (tokens <= 0) {
    const requestChars = typeof requestBody === "string" ? requestBody.length : 0;
    tokens = Math.ceil((requestChars + text.length) / 4);
  }
  if (tokens > 0) tokenActions.recordTokens(tokens);
}
async function monitoredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const response = isDemoEndpoint(input) ? await handleDemoFetch(input, init) : await globalThis.fetch(input, init);
  if (response.ok) void recordResponseUsage(response.clone(), init?.body).catch(() => undefined);
  return response;
}
const llmOptions: LLMClientOptions = { fetchImpl: monitoredFetch, timeoutMs: 65_000 };
Object.defineProperty(llmOptions, "signal", { enumerable: true, get: () => activeController?.signal });

export const engine: CoreEngineAPI = createCoreEngine({
  store, adapter: windowedAdapter, llmOptions, initialLocale: DETECTED_BROWSER_LOCALE,
});

export interface JobState {
  running: boolean; phaseKey: UiKey; completed: number; total: number;
  cancelled: boolean; errorMessage: string | null;
}
const INITIAL_JOB_STATE: JobState = Object.freeze({
  running: false, phaseKey: "status.ready", completed: 0, total: 0, cancelled: false, errorMessage: null,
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

function handleProgress(event: SyncProgressEvent): void {
  if (!jobState.running) return;
  setJobState({ phaseKey: PHASE_KEYS[event.phase], completed: event.completed, total: event.total });
}
function clearJobTimeout(): void {
  if (activeJobTimeout !== null) { clearTimeout(activeJobTimeout); activeJobTimeout = null; }
}
function beginJob(): AbortController {
  activeController?.abort();
  clearJobTimeout();
  const controller = new AbortController();
  activeController = controller;
  setJobState({ running: true, phaseKey: "status.fetching", completed: 0, total: 0, cancelled: false, errorMessage: null });
  activeJobTimeout = setTimeout(() => {
    if (activeController !== controller) return;
    controller.abort();
    setJobState({ running: false, cancelled: true, errorMessage: null });
  }, 75_000);
  return controller;
}
async function runJob(operation: () => Promise<unknown>): Promise<boolean> {
  const controller = beginJob();
  try {
    await operation();
    if (activeController !== controller) return false;
    setJobState({ running: false, phaseKey: "status.syncDone", cancelled: false, errorMessage: null });
    return true;
  } catch (error) {
    if (activeController !== controller) return false;
    if (controller.signal.aborted) {
      setJobState({ running: false, cancelled: true, errorMessage: null });
      return false;
    }
    setJobState({ running: false, phaseKey: "status.failed", errorMessage: formatCoreError(error, DETECTED_BROWSER_LOCALE) });
    return false;
  } finally {
    if (activeController === controller) { activeController = null; clearJobTimeout(); }
  }
}
export async function runSyncJob(opts: { manualOverride?: boolean; minTimestampFloor?: number } = {}): Promise<boolean> {
  if (getTokenSnapshot().isSoftCapReached && opts.manualOverride !== true) return false;
  if (jobState.running) return false;
  if (opts.manualOverride === true) tokenActions.overrideTodayCap();
  windowedAdapter.setMinTimestampFloor(opts.minTimestampFloor ?? 0);
  try {
    return await runJob(() => engine.syncNew({ onProgress: handleProgress }));
  } finally {
    windowedAdapter.setMinTimestampFloor(0);
  }
}
export async function runRerunJob(emailIds: string[]): Promise<boolean> {
  if (jobState.running) return false;
  return runJob(() => engine.rerunAI([...new Set(emailIds)], { onProgress: handleProgress }));
}
export function stopActiveJob(): void {
  activeController?.abort();
  clearJobTimeout();
  setJobState({ running: false, cancelled: true, errorMessage: null });
}
export async function testModelConnection(slotConfig: ModelSlotConfig, signal: AbortSignal): Promise<void> {
  await callTextLLM(slotConfig, [{ role: "user", content: "Reply with OK." }], {
    fetchImpl: monitoredFetch, signal, maxRetries: 0, timeoutMs: 25_000, temperature: 0,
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
export function formatCoreError(error: unknown, locale: LocaleCode): string {
  if (error instanceof CoreEngineError || error instanceof PatchValidationError) {
    return t(locale, error.errorKey, error.errorParams);
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return uiT(locale, "status.cancelled");
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message.length > 0 && message.length <= 160) return message;
  }
  return uiT(locale, "status.error");
}
export function useJobState(): JobState {
  return useSyncExternalStore(subscribeJob, jobSnapshot, jobSnapshot);
}

export async function runReportJob(params: GenerateReportParams): Promise<StoredReport | null> {
  if (jobState.running) return null;
  const controller = beginJob();
  try {
    const report = await engine.generateReport(params);
    if (activeController !== controller) return null;
    setJobState({ running: false, phaseKey: "status.syncDone", cancelled: false, errorMessage: null });
    return report;
  } catch (error) {
    if (activeController !== controller) return null;
    if (controller.signal.aborted) { setJobState({ running: false, cancelled: true, errorMessage: null }); return null; }
    setJobState({ running: false, phaseKey: "status.failed", errorMessage: formatCoreError(error, DETECTED_BROWSER_LOCALE) });
    return null;
  } finally {
    if (activeController === controller) { activeController = null; clearJobTimeout(); }
  }
}

export async function openEmailInClient(platformMessageId: string | undefined): Promise<boolean> {
  try { await adapter.openInClient(platformMessageId ?? ""); return true; } catch { return false; }
}

export { loadOfflineDemoWorkspace } from "./demoWorkspace";