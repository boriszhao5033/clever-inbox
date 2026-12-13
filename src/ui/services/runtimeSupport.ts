import { useSyncExternalStore } from "react";
import { tokenActions } from "../state/tokenStore";
import { handleDemoFetch, isDemoEndpoint } from "./demoResponder";
import { createGovernedFetch, estimateBilingualTokens, recordGovernorTokenUsage, setRateGovernorHeartbeat } from "./llmRateGovernor";
import {
  CoreEngineError, PatchValidationError, bumpRunEpoch, markGovernedFetch, resolveLocale, t, uiT,
} from "../../index";
import type {
  CleverInboxStore, GenerateReportParams, LocaleCode, MailAccountInfo, StoredEmail, SyncProgressEvent, UiKey,
} from "../../index";

export const DETECTED_BROWSER_LOCALE = resolveLocale(
  typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US",
);

interface MessengerProbe {
  readonly messenger?: { readonly accounts?: unknown };
  readonly browser?: { readonly accounts?: unknown };
}
export function detectMailClient(host: unknown = globalThis): boolean {
  const scope = host as MessengerProbe;
  const accounts = scope.messenger?.accounts ?? scope.browser?.accounts;
  return typeof accounts === "object" && accounts !== null;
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

let guardAttached = false;
function beforeUnloadHandler(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = "";
}
export function syncUnloadGuard(running: boolean): void {
  if (typeof window === "undefined") return;
  if (running && !guardAttached) {
    window.addEventListener("beforeunload", beforeUnloadHandler);
    guardAttached = true;
  } else if (!running && guardAttached) {
    window.removeEventListener("beforeunload", beforeUnloadHandler);
    guardAttached = false;
  }
}

export const PHASE_KEYS: Record<SyncProgressEvent["phase"], UiKey> = {
  fetching: "status.fetching", cleaning: "status.cleaning", tier1: "status.screening",
  tier2: "status.extracting", done: "status.syncDone", error: "status.error",
};

const cleanupInFlight = new WeakMap<CleverInboxStore, Promise<void>>();

export function cleanupAbortedEmails(store: CleverInboxStore): Promise<void> {
  const existing = cleanupInFlight.get(store);
  if (existing !== undefined) return existing;
  const task = (async (): Promise<void> => {
    const blockedIds = await store.getTombstoneIdSet();
    for (const email of await store.emails.toArray()) {
      if (blockedIds.has(email.id)) continue;
      if (email.errorCode !== "LLMAbortError" && email.errorCode !== "AbortError") continue;
      const latest = await store.emails.get(email.id);
      if (latest === undefined) continue;
      await store.emails.put({
        ...latest,
        status: latest.status === "failed" ? "fetched" : latest.status,
        errorCode: undefined,
        errorMsg: undefined,
      });
    }
  })();
  cleanupInFlight.set(store, task);
  void task.then(
    () => { if (cleanupInFlight.get(store) === task) cleanupInFlight.delete(store); },
    () => { if (cleanupInFlight.get(store) === task) cleanupInFlight.delete(store); },
  );
  return task;
}

interface ReportSummaryRow {
  checkpointEligible?: boolean;
  coveredToTs: number;
}
export interface ReportScopeDeps {
  getCheckpoint(): number;
  listReports(): Promise<readonly ReportSummaryRow[]>;
}
export async function resolveReportScope(
  params: GenerateReportParams,
  deps: ReportScopeDeps,
): Promise<GenerateReportParams> {
  if (params.timeScope.mode !== "since_last_report") return params;
  const checkpoint = deps.getCheckpoint();
  if (checkpoint <= 0) return params;
  let latestCoveredTo = 0;
  for (const report of await deps.listReports()) {
    if (report.checkpointEligible === false) continue;
    latestCoveredTo = Math.max(latestCoveredTo, report.coveredToTs);
  }
  if (checkpoint <= latestCoveredTo) return params;
  return { ...params, timeScope: { mode: "date_range", fromTs: checkpoint + 1, toTs: Date.now() } };
}

export function collectAvailableAccounts(
  accounts: readonly MailAccountInfo[],
  emails: readonly StoredEmail[],
): MailAccountInfo[] {
  const merged = new Map<string, MailAccountInfo>();
  for (const account of accounts) {
    if (account.id.length === 0) continue;
    merged.set(account.id, {
      id: account.id,
      name: account.name || account.id,
      ...(account.type !== undefined ? { type: account.type } : {}),
    });
  }
  for (const email of emails) {
    if (email.accountId.length === 0 || merged.has(email.accountId)) continue;
    merged.set(email.accountId, { id: email.accountId, name: email.accountName || email.accountId });
  }
  return [...merged.values()];
}

const PSEUDO_LOCAL_LABELS: ReadonlySet<string> = new Set([
  "local folders", "\u672c\u5730\u6587\u4ef6\u5939", "local_folders", "local-folders",
]);

export function isPseudoLocalAccount(account: Pick<MailAccountInfo, "id" | "name" | "type">): boolean {
  const type = (account.type ?? "").trim().toLowerCase();
  if (type === "none" || type === "local") return true;
  const name = account.name.trim().toLowerCase();
  const id = account.id.trim().toLowerCase();
  return PSEUDO_LOCAL_LABELS.has(name) || PSEUDO_LOCAL_LABELS.has(id);
}

export interface JobSnapshot {
  completed: number;
  total: number;
  fetchedCount?: number;
  fetchTotal?: number;
  cleanedCount?: number;
}

export function progressToSnapshot(prev: JobSnapshot, progress: SyncProgressEvent): JobSnapshot {
  const fetchedCount = progress.fetchedCount ?? prev.fetchedCount;
  const fetchTotal = progress.fetchTotal ?? prev.fetchTotal;
  const advanceCleaned = progress.cleanedCount !== undefined
    || progress.phase === "tier1"
    || progress.phase === "tier2"
    || progress.phase === "cleaning";
  const cleanedCount = advanceCleaned ? (progress.cleanedCount ?? progress.completed) : prev.cleanedCount;
  return {
    completed: progress.completed,
    total: progress.total,
    ...(fetchedCount !== undefined ? { fetchedCount } : {}),
    ...(fetchTotal !== undefined ? { fetchTotal } : {}),
    ...(cleanedCount !== undefined ? { cleanedCount } : {}),
  };
}

let llmAttemptCount = 0;
let llmSuccessCount = 0;

export function getLlmAttemptCount(): number {
  return llmAttemptCount;
}

export function getLlmSuccessCount(): number {
  return llmSuccessCount;
}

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

interface SseUsage { usageTokens: number; contentChars: number }
function parseSseUsage(text: string): SseUsage {
  let usage = 0;
  let chars = 0;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data.length === 0 || data === "[DONE]") continue;
    let parsed: unknown;
    try { parsed = JSON.parse(data) as unknown; } catch { continue; }
    if (!isRecord(parsed)) continue;
    const frameUsage = usageTokens(parsed);
    if (frameUsage > 0) usage = frameUsage;
    const choices = parsed["choices"];
    if (!Array.isArray(choices)) continue;
    const first = choices[0];
    if (!isRecord(first)) continue;
    const delta = first["delta"];
    if (isRecord(delta) && typeof delta["content"] === "string") { chars += delta["content"].length; continue; }
    const message = first["message"];
    if (isRecord(message) && typeof message["content"] === "string") chars += message["content"].length;
  }
  return { usageTokens: usage, contentChars: chars };
}
async function recordResponseUsage(
  response: Response,
  requestBody: BodyInit | null | undefined,
  input: RequestInfo | URL,
  signal?: AbortSignal,
): Promise<void> {
  const isStream = (() => {
    try {
      const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
      return contentType.includes("text/event-stream") || contentType.includes("application/x-ndjson");
    } catch {
      return false;
    }
  })();
  const requestText = typeof requestBody === "string" ? requestBody : "";
  let tokens = 0;
  if (isStream && response.body !== null && response.body !== undefined) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let text = "";
    try {
      for (;;) {
        if (signal?.aborted === true) { await reader.cancel().catch(() => undefined); return; }
        const chunk = await reader.read();
        if (chunk.done === true) break;
        if (chunk.value !== undefined) text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } catch {
      try { await reader.cancel(); } catch { /* already closed */ }
    } finally {
      try { reader.releaseLock(); } catch { /* already released */ }
    }
    if (signal?.aborted === true) return;
    const parsed = parseSseUsage(text);
    tokens = parsed.usageTokens > 0 ? parsed.usageTokens : estimateBilingualTokens(requestText) + estimateBilingualTokens(text);
  } else {
    const text = await response.text();
    try { tokens = usageTokens(JSON.parse(text) as unknown); } catch { tokens = 0; }
    if (tokens <= 0) tokens = estimateBilingualTokens(requestText) + estimateBilingualTokens(text);
  }
  if (tokens > 0) {
    tokenActions.recordTokens(tokens);
    recordGovernorTokenUsage(input, tokens);
  }
}
const watchdogHeartbeatListeners = new Set<() => void>();

export function registerWatchdogHeartbeat(fn: () => void): () => void {
  watchdogHeartbeatListeners.add(fn);
  return () => { watchdogHeartbeatListeners.delete(fn); };
}

export function notifyWatchdogHeartbeat(): void {
  for (const listener of watchdogHeartbeatListeners) {
    try { listener(); } catch { /* heartbeat listeners must never break a fetch */ }
  }
}

setRateGovernorHeartbeat(notifyWatchdogHeartbeat);

const baseNetworkFetch: typeof fetch = async (input, init) =>
  isDemoEndpoint(input) ? handleDemoFetch(input, init) : globalThis.fetch(input, init);
const governedNetworkFetch = createGovernedFetch(baseNetworkFetch);

export const monitoredFetch: typeof fetch = markGovernedFetch(async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
  llmAttemptCount += 1;
  notifyWatchdogHeartbeat();
  try {
    const response = await governedNetworkFetch(input, init);
    notifyWatchdogHeartbeat();
    if (response.ok) {
      llmSuccessCount += 1;
      void recordResponseUsage(response.clone(), init?.body, input, init?.signal ?? undefined).catch(() => undefined);
    }
    return response;
  } catch (error) {
    notifyWatchdogHeartbeat();
    throw error;
  }
});
export const LAST_REPORT_CHECKPOINT_KEY = "ci.lastReportCheckpointTs";
export const ACCOUNT_AI_MIN_DATE_KEY = "ci.accountAiMinDates";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    return;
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

export function getSavedReportCheckpointTs(): number {
  const raw = readStorage(LAST_REPORT_CHECKPOINT_KEY);
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}
export function saveReportCheckpointTs(ts: number): void {
  if (!Number.isFinite(ts) || ts <= 0) return;
  writeStorage(LAST_REPORT_CHECKPOINT_KEY, String(Math.max(getSavedReportCheckpointTs(), ts)));
}
export function clearSavedReportCheckpointTs(): void {
  removeStorage(LAST_REPORT_CHECKPOINT_KEY);
}

export function readLastReportTs(): number {
  return getSavedReportCheckpointTs();
}

export function writeLastReportTs(ts: number): void {
  if (!Number.isFinite(ts) || ts <= 0) {
    removeStorage(LAST_REPORT_CHECKPOINT_KEY);
    return;
  }
  writeStorage(LAST_REPORT_CHECKPOINT_KEY, String(Math.floor(ts)));
}

function parseAccountDates(raw: string | null): Record<string, string> {
  if (raw === null || raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [accountId, value] of Object.entries(parsed)) {
      if (typeof value === "string" && ISO_DATE.test(value)) result[accountId] = value;
    }
    return result;
  } catch {
    return {};
  }
}
function readAccountDates(): Record<string, string> {
  return parseAccountDates(readStorage(ACCOUNT_AI_MIN_DATE_KEY));
}

let hookSnapshot: Record<string, string> | null = null;
const accountDateListeners = new Set<() => void>();
function getHookSnapshot(): Record<string, string> {
  if (hookSnapshot === null) hookSnapshot = readAccountDates();
  return hookSnapshot;
}
function subscribeAccountDates(listener: () => void): () => void {
  accountDateListeners.add(listener);
  return () => {
    accountDateListeners.delete(listener);
  };
}

export function getAccountAiMinDates(): Record<string, string> {
  return { ...readAccountDates() };
}
export function setAccountAiMinDate(accountId: string, isoDate: string | null): Record<string, string> {
  const next = { ...readAccountDates() };
  if (isoDate === null || !ISO_DATE.test(isoDate)) delete next[accountId];
  else next[accountId] = isoDate;
  hookSnapshot = next;
  writeStorage(ACCOUNT_AI_MIN_DATE_KEY, JSON.stringify(next));
  for (const listener of accountDateListeners) listener();
  return { ...next };
}
export function setAccountAiMinDatesBatch(updates: Readonly<Record<string, string | null>>): void {
  const next = { ...readAccountDates() };
  let changed = false;
  for (const [accountId, isoDate] of Object.entries(updates)) {
    if (typeof accountId !== "string" || accountId.trim().length === 0) continue;
    if (isoDate === null || !ISO_DATE.test(isoDate)) {
      if (Object.prototype.hasOwnProperty.call(next, accountId)) {
        delete next[accountId];
        changed = true;
      }
      continue;
    }
    if (next[accountId] !== isoDate) {
      next[accountId] = isoDate;
      changed = true;
    }
  }
  if (!changed) return;
  hookSnapshot = next;
  writeStorage(ACCOUNT_AI_MIN_DATE_KEY, JSON.stringify(next));
  for (const listener of accountDateListeners) listener();
}
export function replaceAccountAiMinDates(nextDates: Readonly<Record<string, string>>): Record<string, string> {
  const next: Record<string, string> = {};
  for (const [accountId, value] of Object.entries(nextDates)) {
    if (typeof value === "string" && ISO_DATE.test(value)) next[accountId] = value;
  }
  hookSnapshot = next;
  writeStorage(ACCOUNT_AI_MIN_DATE_KEY, JSON.stringify(next));
  for (const listener of accountDateListeners) listener();
  return { ...next };
}
export function getAccountAiMinTimestamps(): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [accountId, isoDate] of Object.entries(readAccountDates())) {
    const timestamp = new Date(`${isoDate}T00:00:00`).getTime();
    if (Number.isFinite(timestamp) && timestamp > 0) result[accountId] = timestamp;
  }
  return result;
}
export function useAccountAiMinDates(): Record<string, string> {
  return useSyncExternalStore(subscribeAccountDates, getHookSnapshot, getHookSnapshot);
}
export function reloadAccountAiMinDatesFromStorage(): void {
  hookSnapshot = readAccountDates();
  for (const listener of accountDateListeners) listener();
}

let cleanupEpoch = 0;

export function getCleanupEpoch(): number {
  return cleanupEpoch;
}

export function bumpCleanupEpoch(): number {
  cleanupEpoch += 1;
  bumpRunEpoch();
  return cleanupEpoch;
}

