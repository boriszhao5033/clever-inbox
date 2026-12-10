import { useSyncExternalStore } from "react";
import { LLMHttpError, LLMTimeoutError, getTaskAbortRegistry, markGovernedFetch, readNetworkTimeoutMs, registerAbortTimer } from "../../index";
import { isDemoEndpoint } from "./demoResponder";

export type ApiRateProfile = "steady" | "balanced" | "turbo";

export interface ApiRateProfileConfig {
  rpmLimit: number;
  tpmLimit: number;
  pacingMs: number;
  initialConcurrency: number;
  maxConcurrency: number;
  minConcurrency: number;
}

const PROFILES: Readonly<Record<ApiRateProfile, ApiRateProfileConfig>> = {
  turbo: { rpmLimit: Number.POSITIVE_INFINITY, tpmLimit: Number.POSITIVE_INFINITY, pacingMs: 0, initialConcurrency: 12, maxConcurrency: 36, minConcurrency: 2 },
  balanced: { rpmLimit: 180, tpmLimit: 600_000, pacingMs: 40, initialConcurrency: 4, maxConcurrency: 6, minConcurrency: 1 },
  steady: { rpmLimit: 45, tpmLimit: 120_000, pacingMs: 280, initialConcurrency: 2, maxConcurrency: 3, minConcurrency: 1 },
};

const PROFILE_STORAGE_KEY = "ci.apiRateProfile";
const RATE_LIMIT_STATUSES = new Set([429, 503, 529]);
const DEFAULT_BACKOFF_SCHEDULE = [5_000, 15_000, 30_000, 60_000] as const;

export interface RateGovernorSnapshot {
  coolingDown: boolean;
  remainingSeconds: number;
  cooldownUntil: number;
  currentConcurrency: number;
  lastStatus: number | null;
  endpoint: string | null;
}

export interface RateGovernorTestOverrides {
  pacingMsOverride?: number;
  defaultBackoffScheduleMs?: readonly number[];
  maxRateLimitRetries?: number;
}

interface WindowEntry {
  at: number;
  tokens: number;
  requests: number;
}

interface EndpointState {
  key: string;
  currentConcurrency: number;
  inFlight: number;
  consecutiveSuccesses: number;
  rateLimitStreak: number;
  nextDispatchAt: number;
  cooldownUntil: number;
  lastStatus: number | null;
  window: WindowEntry[];
}

const endpoints = new Map<string, EndpointState>();
const listeners = new Set<() => void>();
let lastEndpoint: string | null = null;
let cooldownTimer: ReturnType<typeof setInterval> | null = null;
let testOverrides: RateGovernorTestOverrides | null = null;
let cachedProfile: ApiRateProfile | null = null;
let governorHeartbeat: () => void = () => undefined;

export function setRateGovernorHeartbeat(fn: () => void): void {
  governorHeartbeat = fn;
}

function readStoredProfile(): ApiRateProfile {
  try {
    if (typeof localStorage === "undefined") return "turbo";
    const raw = localStorage.getItem(PROFILE_STORAGE_KEY);
    if (raw === "steady" || raw === "balanced" || raw === "turbo") return raw;
  } catch {
    return "turbo";
  }
  return "turbo";
}

export function getApiRateProfile(): ApiRateProfile {
  if (cachedProfile === null) cachedProfile = readStoredProfile();
  return cachedProfile;
}

export function setApiRateProfile(profile: ApiRateProfile): void {
  cachedProfile = profile;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(PROFILE_STORAGE_KEY, profile);
  } catch {
    /* storage is optional */
  }
  const config = PROFILES[profile];
  for (const endpoint of endpoints.values()) {
    endpoint.currentConcurrency = Math.min(config.maxConcurrency, Math.max(config.minConcurrency, endpoint.currentConcurrency));
  }
  emit();
}

function profileConfig(): ApiRateProfileConfig {
  return PROFILES[getApiRateProfile()];
}

function subscribeGovernor(listener: () => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

function computeSnapshot(): RateGovernorSnapshot {
  const endpoint = lastEndpoint === null ? undefined : endpoints.get(lastEndpoint);
  const now = Date.now();
  const cooldownUntil = endpoint !== undefined && endpoint.cooldownUntil > now ? endpoint.cooldownUntil : 0;
  const coolingDown = cooldownUntil > now;
  return {
    coolingDown,
    remainingSeconds: coolingDown ? Math.ceil((cooldownUntil - now) / 1_000) : 0,
    cooldownUntil,
    currentConcurrency: endpoint?.currentConcurrency ?? profileConfig().initialConcurrency,
    lastStatus: endpoint?.lastStatus ?? null,
    endpoint: lastEndpoint,
  };
}

let snapshotCache: RateGovernorSnapshot = computeSnapshot();

function emit(): void {
  snapshotCache = computeSnapshot();
  for (const listener of listeners) listener();
}

export function getRateGovernorSnapshot(): RateGovernorSnapshot {
  return snapshotCache;
}

export function useRateGovernorState(): RateGovernorSnapshot {
  return useSyncExternalStore(subscribeGovernor, getRateGovernorSnapshot, getRateGovernorSnapshot);
}

export function useApiRateProfile(): ApiRateProfile {
  return useSyncExternalStore(subscribeGovernor, getApiRateProfile, getApiRateProfile);
}

function stopCooldownTimer(): void {
  if (cooldownTimer !== null) {
    clearInterval(cooldownTimer);
    cooldownTimer = null;
  }
}

function ensureCooldownTimer(): void {
  if (cooldownTimer !== null) return;
  const timer = setInterval(() => {
    const now = Date.now();
    let active = false;
    for (const endpoint of endpoints.values()) {
      if (endpoint.cooldownUntil > now) active = true;
      else if (endpoint.cooldownUntil !== 0) endpoint.cooldownUntil = 0;
    }
    emit();
    if (!active) {
      stopCooldownTimer();
    }
  }, 1_000);
  const maybeUnref = timer as unknown as { unref?: () => void };
  if (typeof maybeUnref.unref === "function") maybeUnref.unref();
  cooldownTimer = timer;
}

export function configureRateGovernorForTests(overrides: RateGovernorTestOverrides | null): void {
  testOverrides = overrides;
  resetEndpoints();
}

export function resetRateGovernor(): void {
  testOverrides = null;
  cachedProfile = null;
  resetEndpoints();
}

function resetEndpoints(): void {
  endpoints.clear();
  lastEndpoint = null;
  stopCooldownTimer();
  snapshotCache = computeSnapshot();
  for (const listener of listeners) listener();
}

export function isFatalAuthOrBillingStatus(status: number): boolean {
  return status === 401 || status === 402 || status === 403;
}

export function isFatalAuthOrBillingError(error: unknown): { fatal: boolean; status: number | null } {
  if (error instanceof LLMHttpError) {
    return { fatal: isFatalAuthOrBillingStatus(error.status), status: error.status };
  }
  if (typeof error === "object" && error !== null) {
    const status = (error as { status?: unknown }).status;
    if (typeof status === "number") return { fatal: isFatalAuthOrBillingStatus(status), status };
  }
  return { fatal: false, status: null };
}

function isRateLimitStatus(status: number): boolean {
  return RATE_LIMIT_STATUSES.has(status);
}

function toUrl(input: RequestInfo | URL): URL | null {
  try {
    if (input instanceof URL) return input;
    if (typeof input === "string") return new URL(input, "https://governor.local");
    const raw = (input as Request).url;
    return typeof raw === "string" ? new URL(raw, "https://governor.local") : null;
  } catch {
    return null;
  }
}

function basePathname(pathname: string): string {
  const trimmed = pathname.replace(/\/+$/, "");
  const index = trimmed.lastIndexOf("/");
  return index <= 0 ? "" : trimmed.slice(0, index);
}

function endpointKey(url: URL): string {
  return `${url.origin}${basePathname(url.pathname)}`;
}

function ensureEndpoint(key: string): EndpointState {
  const existing = endpoints.get(key);
  if (existing !== undefined) return existing;
  const config = profileConfig();
  const created: EndpointState = {
    key,
    currentConcurrency: config.initialConcurrency,
    inFlight: 0,
    consecutiveSuccesses: 0,
    rateLimitStreak: 0,
    nextDispatchAt: 0,
    cooldownUntil: 0,
    lastStatus: null,
    window: [],
  };
  endpoints.set(key, created);
  return created;
}

function effectiveLimits(url: URL): { rpmLimit: number; tpmLimit: number; pacingMs: number } {
  const config = profileConfig();
  const isTestHost = testOverrides !== null || url.hostname === "llm.test";
  if (isTestHost) {
    return {
      rpmLimit: Number.POSITIVE_INFINITY,
      tpmLimit: Number.POSITIVE_INFINITY,
      pacingMs: testOverrides?.pacingMsOverride ?? (url.hostname === "llm.test" ? 0 : config.pacingMs),
    };
  }
  return { rpmLimit: config.rpmLimit, tpmLimit: config.tpmLimit, pacingMs: config.pacingMs };
}

function estimateTokens(body: BodyInit | null | undefined): number {
  return typeof body === "string" ? Math.ceil(body.length / 4) : 0;
}

function abortError(): Error {
  const error = new Error("Rate governor wait aborted");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal: AbortSignal | null | undefined): void {
  if (signal?.aborted === true) throw abortError();
}

function sleep(ms: number, signal?: AbortSignal | null, heartbeatEveryMs = 2_000): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const started = Date.now();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let settled = false;
    let registration: { dispose: () => void } | null = null;
    const cleanup = (): void => {
      if (timer !== null) clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      registration?.dispose();
      registration = null;
    };
    const finish = (action: () => void): void => {
      if (settled) return;
      settled = true;
      cleanup();
      action();
    };
    const onAbort = (): void => finish(() => reject(abortError()));
    const tick = (): void => {
      if (signal?.aborted === true) { finish(() => reject(abortError())); return; }
      const elapsed = Date.now() - started;
      if (elapsed >= ms) { finish(() => resolve()); return; }
      governorHeartbeat();
      timer = setTimeout(tick, Math.min(heartbeatEveryMs, ms - elapsed));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
    const epoch = getTaskAbortRegistry().getActiveScope()?.epoch;
    if (epoch !== undefined && signal?.aborted !== true) {
      registration = registerAbortTimer(epoch, () => finish(() => reject(abortError())));
    }
    timer = setTimeout(tick, Math.min(heartbeatEveryMs, ms));
  });
}
function trimWindow(endpoint: EndpointState): void {
  const cutoff = Date.now() - 60_000;
  endpoint.window = endpoint.window.filter((entry) => entry.at >= cutoff);
}

function slidingWindowWait(endpoint: EndpointState, limits: { rpmLimit: number; tpmLimit: number }, estimatedTokens: number): number {
  const now = Date.now();
  trimWindow(endpoint);
  const entries = endpoint.window;
  if (entries.length === 0) return 0;
  let wait = 0;
  if (Number.isFinite(limits.rpmLimit) && entries.length >= limits.rpmLimit) {
    const expiring = entries[entries.length - limits.rpmLimit];
    if (expiring !== undefined) wait = Math.max(wait, expiring.at + 60_000 - now);
  }
  if (Number.isFinite(limits.tpmLimit)) {
    const total = entries.reduce((sum, entry) => sum + entry.tokens, 0);
    if (total + estimatedTokens > limits.tpmLimit) {
      let tokensToFree = total + estimatedTokens - limits.tpmLimit;
      for (const entry of entries) {
        tokensToFree -= entry.tokens;
        if (tokensToFree <= 0) { wait = Math.max(wait, entry.at + 60_000 - now); break; }
      }
    }
  }
  return Math.max(0, wait);
}

export function recordGovernorTokenUsage(input: RequestInfo | URL, tokens: number): void {
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  const url = toUrl(input);
  if (url === null) return;
  const endpoint = endpoints.get(endpointKey(url));
  if (endpoint === undefined) return;
  const entry = endpoint.window[endpoint.window.length - 1];
  if (entry !== undefined) entry.tokens = Math.max(entry.tokens, Math.round(tokens));
}

function parseRetryAfterMs(response: Response): number | null {
  const headers = response.headers as unknown as { get?: (name: string) => string | null } | undefined;
  if (headers === undefined || typeof headers.get !== "function") return null;
  const millisHeader = headers.get("retry-after-ms");
  if (millisHeader !== null && millisHeader.trim().length > 0) {
    const parsed = Number(millisHeader);
    if (Number.isFinite(parsed)) return Math.max(0, parsed);
  }
  const retryAfter = headers.get("retry-after");
  if (retryAfter !== null && retryAfter.trim().length > 0) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, seconds * 1_000);
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - Date.now());
  }
  return null;
}

function backoffCooldownMs(streak: number): number {
  const schedule = testOverrides?.defaultBackoffScheduleMs ?? DEFAULT_BACKOFF_SCHEDULE;
  const base = schedule.length === 0 ? 5_000 : (schedule[Math.min(streak, schedule.length - 1)] ?? 5_000);
  const jitter = 0.9 + Math.random() * 0.25;
  return Math.round(base * jitter);
}

function applyCooldown(endpoint: EndpointState, response: Response, limits: { pacingMs: number }): void {
  void limits;
  const parsed = parseRetryAfterMs(response);
  const cooldownMs = parsed !== null ? parsed : backoffCooldownMs(endpoint.rateLimitStreak);
  endpoint.rateLimitStreak += 1;
  endpoint.cooldownUntil = Math.max(endpoint.cooldownUntil, Date.now() + cooldownMs);
  endpoint.currentConcurrency = Math.max(1, Math.floor(endpoint.currentConcurrency / 2));
  endpoint.consecutiveSuccesses = 0;
  endpoint.lastStatus = response.status;
  lastEndpoint = endpoint.key;
  ensureCooldownTimer();
  emit();
}

function noteSuccess(endpoint: EndpointState): void {
  const config = profileConfig();
  endpoint.consecutiveSuccesses += 1;
  if (endpoint.consecutiveSuccesses >= 3) {
    endpoint.currentConcurrency = Math.min(config.maxConcurrency, endpoint.currentConcurrency + 1);
    endpoint.consecutiveSuccesses = 0;
    emit();
  }
}

async function waitForCooldown(endpoint: EndpointState, signal?: AbortSignal | null): Promise<void> {
  while (true) {
    const remaining = endpoint.cooldownUntil - Date.now();
    if (remaining <= 0) {
      if (endpoint.cooldownUntil !== 0) { endpoint.cooldownUntil = 0; emit(); }
      return;
    }
    governorHeartbeat();
    await sleep(Math.min(remaining, 2_000), signal, 2_000);
  }
}

async function acquireSlot(
  endpoint: EndpointState,
  limits: { rpmLimit: number; tpmLimit: number; pacingMs: number },
  signal: AbortSignal | null | undefined,
  estimatedTokens: number,
): Promise<void> {
  while (true) {
    throwIfAborted(signal);
    await waitForCooldown(endpoint, signal);
    throwIfAborted(signal);
    const now = Date.now();
    if (endpoint.inFlight >= endpoint.currentConcurrency) {
      await sleep(10, signal, 5_000);
      continue;
    }
    const dispatchWait = Math.max(0, endpoint.nextDispatchAt - now);
    const windowWait = slidingWindowWait(endpoint, limits, estimatedTokens);
    const wait = Math.max(dispatchWait, windowWait);
    if (wait <= 0) {
      endpoint.inFlight += 1;
      endpoint.nextDispatchAt = now + limits.pacingMs;
      endpoint.window.push({ at: now, tokens: estimatedTokens, requests: 1 });
      trimWindow(endpoint);
      return;
    }
    if (windowWait > 0) governorHeartbeat();
    await sleep(Math.min(wait, 1_000), signal, 5_000);
  }
}

export function createGovernedFetch(baseFetch: typeof fetch): typeof fetch {
  const governed: typeof fetch = async (input, init) => {
    if (isDemoEndpoint(input)) return baseFetch(input, init);
    const url = toUrl(input);
    if (url === null) return baseFetch(input, init);
    const limits = effectiveLimits(url);
    const endpoint = ensureEndpoint(endpointKey(url));
    lastEndpoint = endpoint.key;
    const estimatedTokens = estimateTokens(init?.body);
    const networkTimeoutMs = readNetworkTimeoutMs(init);
    const externalSignal = init?.signal;
    const maxRetries = testOverrides?.maxRateLimitRetries ?? 16;
    let attempts = 0;
    while (true) {
      await acquireSlot(endpoint, limits, externalSignal, estimatedTokens);
      let timer: ReturnType<typeof setTimeout> | null = null;
      let timedOut = false;
      let requestSignal: AbortSignal = new AbortController().signal;
      if (networkTimeoutMs === undefined) {
        requestSignal = externalSignal ?? requestSignal;
      } else {
        const timeoutController = new AbortController();
        if (externalSignal != null) {
          if (externalSignal.aborted) timeoutController.abort();
          else externalSignal.addEventListener("abort", () => timeoutController.abort(), { once: true });
        }
        timer = setTimeout(() => { timedOut = true; timeoutController.abort(); }, networkTimeoutMs);
        requestSignal = timeoutController.signal;
      }
      let response: Response;
      try {
        response = await baseFetch(input, { ...(init ?? {}), signal: requestSignal });
      } catch (error) {
        endpoint.inFlight = Math.max(0, endpoint.inFlight - 1);
        endpoint.lastStatus = null;
        emit();
        if (externalSignal?.aborted === true) throw error;
        if (timedOut) throw new LLMTimeoutError(networkTimeoutMs as number);
        throw error;
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      endpoint.inFlight = Math.max(0, endpoint.inFlight - 1);
      endpoint.lastStatus = response.status;
      if (isRateLimitStatus(response.status)) {
        applyCooldown(endpoint, response, limits);
        attempts += 1;
        if (attempts > maxRetries) {
          emit();
          return response;
        }
        continue;
      }
      if (isFatalAuthOrBillingStatus(response.status)) {
        emit();
        return response;
      }
      if (response.ok) {
        endpoint.rateLimitStreak = 0;
        noteSuccess(endpoint);
      }
      emit();
      return response;
    }
  };
  return markGovernedFetch(governed);
}