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
  turbo: { rpmLimit: Number.POSITIVE_INFINITY, tpmLimit: Number.POSITIVE_INFINITY, pacingMs: 0, initialConcurrency: 12, maxConcurrency: 36, minConcurrency: 4 },
  balanced: { rpmLimit: 180, tpmLimit: 600_000, pacingMs: 40, initialConcurrency: 6, maxConcurrency: 8, minConcurrency: 2 },
  steady: { rpmLimit: 45, tpmLimit: 120_000, pacingMs: 280, initialConcurrency: 2, maxConcurrency: 4, minConcurrency: 2 },
};

const PROFILE_STORAGE_KEY = "ci.apiRateProfile";
const RATE_LIMIT_STATUSES = new Set([429, 503, 529]);
const DEFAULT_BACKOFF_SCHEDULE = [3_000, 7_000, 15_000, 25_000] as const;
const HTTP11_CWND_MAX = 6;
const HTTP11_CWND_MIN = 2;
const DEFAULT_CIRCUIT_BREAKER_EPOCHS = 6;
const DEFAULT_AUTH403_COOLDOWN_MS = 10_000;
const TOKEN_CALIBRATION_MIN = 0.6;
const TOKEN_CALIBRATION_MAX = 1.8;
const CJK_PATTERN = /[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

export interface RateGovernorSnapshot {
  coolingDown: boolean;
  remainingSeconds: number;
  cooldownUntil: number;
  currentConcurrency: number;
  lastStatus: number | null;
  endpoint: string | null;
  circuitBroken: boolean;
  zeroProgressEpochs: number;
  http11ProxyClamped: boolean;
}

export interface RateGovernorTestOverrides {
  pacingMsOverride?: number;
  defaultBackoffScheduleMs?: readonly number[];
  maxRateLimitRetries?: number;
  auth403CooldownMs?: number;
  circuitBreakerEpochs?: number;
  simulatedNextHopProtocol?: string;
}

interface WindowEntry {
  at: number;
  tokens: number;
  requests: number;
  estimatedTokens: number;
}

interface SlotWaiter {
  seq: number;
  priority: number;
  dueAt: number;
  settled: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  signal: AbortSignal | null;
  onAbort: (() => void) | null;
  registration: { dispose: () => void } | null;
  resolve: () => void;
}

interface SlotGrant {
  dispatchEpoch: number;
  isProbe: boolean;
  entry: WindowEntry;
}

interface EndpointState {
  key: string;
  cwndMin: number;
  cwndMax: number;
  currentConcurrency: number;
  inFlight: number;
  consecutiveSuccesses: number;
  rateLimitStreak: number;
  everRateLimited: boolean;
  nextDispatchAt: number;
  cooldownUntil: number;
  lastStatus: number | null;
  window: WindowEntry[];
  congestionEpoch: number;
  halfOpenProbePending: boolean;
  halfOpenProbeInFlight: boolean;
  auth403Streak: number;
  completedItemsSinceCongestion: number;
  zeroProgressCongestionEpochs: number;
  tokenCalibrationFactor: number;
  http11ProxyClamped: boolean;
  waiters: SlotWaiter[];
}

const endpoints = new Map<string, EndpointState>();
const listeners = new Set<() => void>();
let lastEndpoint: string | null = null;
let cooldownTimer: ReturnType<typeof setInterval> | null = null;
let testOverrides: RateGovernorTestOverrides | null = null;
let cachedProfile: ApiRateProfile | null = null;
let governorHeartbeat: () => void = () => undefined;
let waiterSeq = 0;
let circuitBroken = false;
let circuitBreakerHandler: ((info: { endpoint: string; epochs: number; lastStatus: number | null }) => void) | null = null;
const circuitBreakerListeners = new Set<(info: { endpoint: string; epochs: number; lastStatus: number | null }) => void>();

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
    endpoint.cwndMin = config.minConcurrency;
    endpoint.cwndMax = config.maxConcurrency;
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
    circuitBroken,
    zeroProgressEpochs: endpoint?.zeroProgressCongestionEpochs ?? 0,
    http11ProxyClamped: endpoint?.http11ProxyClamped ?? false,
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

export function setRateGovernorCircuitBreakerHandler(
  handler: ((info: { endpoint: string; epochs: number; lastStatus: number | null }) => void) | null,
): void {
  circuitBreakerHandler = handler;
}

export function registerRateGovernorCircuitBreakerListener(
  listener: (info: { endpoint: string; epochs: number; lastStatus: number | null }) => void,
): () => void {
  circuitBreakerListeners.add(listener);
  return () => { circuitBreakerListeners.delete(listener); };
}

export function clearRateGovernorCircuitBreaker(): void {
  circuitBroken = false;
  for (const endpoint of endpoints.values()) endpoint.zeroProgressCongestionEpochs = 0;
  emit();
}

export function noteRateGovernorItemsCompleted(count = 1): void {
  const delta = Number.isFinite(count) && count > 0 ? count : 1;
  for (const endpoint of endpoints.values()) {
    endpoint.completedItemsSinceCongestion += delta;
    endpoint.zeroProgressCongestionEpochs = 0;
  }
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
      else if (endpoint.cooldownUntil !== 0) {
        endpoint.cooldownUntil = 0;
        pumpEndpoint(endpoint);
      }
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
  circuitBreakerHandler = null;
  resetEndpoints();
}

function resetEndpoints(): void {
  endpoints.clear();
  lastEndpoint = null;
  circuitBroken = false;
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

function effectiveMinConcurrency(endpoint: EndpointState): number {
  return endpoint.http11ProxyClamped ? HTTP11_CWND_MIN : Math.max(1, endpoint.cwndMin);
}

function effectiveMaxConcurrency(endpoint: EndpointState): number {
  const ceiling = endpoint.http11ProxyClamped ? Math.min(endpoint.cwndMax, HTTP11_CWND_MAX) : endpoint.cwndMax;
  return Math.max(effectiveMinConcurrency(endpoint), ceiling);
}

function ensureEndpoint(key: string): EndpointState {
  const existing = endpoints.get(key);
  if (existing !== undefined) return existing;
  const config = profileConfig();
  const created: EndpointState = {
    key,
    cwndMin: config.minConcurrency,
    cwndMax: config.maxConcurrency,
    currentConcurrency: Math.min(config.maxConcurrency, Math.max(config.minConcurrency, config.initialConcurrency)),
    inFlight: 0,
    consecutiveSuccesses: 0,
    rateLimitStreak: 0,
    everRateLimited: false,
    nextDispatchAt: 0,
    cooldownUntil: 0,
    lastStatus: null,
    window: [],
    congestionEpoch: 0,
    halfOpenProbePending: false,
    halfOpenProbeInFlight: false,
    auth403Streak: 0,
    completedItemsSinceCongestion: 0,
    zeroProgressCongestionEpochs: 0,
    tokenCalibrationFactor: 1,
    http11ProxyClamped: false,
    waiters: [],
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

export function estimateBilingualTokens(text: string): number {
  let cjkChars = 0;
  let otherChars = 0;
  for (const char of text) {
    if (CJK_PATTERN.test(char)) cjkChars += 1;
    else otherChars += 1;
  }
  return Math.ceil(cjkChars * 1.15 + otherChars * 0.28);
}

function estimateTokens(body: BodyInit | null | undefined, endpoint: EndpointState): number {
  if (typeof body !== "string") return 0;
  const base = estimateBilingualTokens(body);
  const factor = Number.isFinite(endpoint.tokenCalibrationFactor) ? endpoint.tokenCalibrationFactor : 1;
  return Math.ceil(base * factor);
}

function abortError(): Error {
  const error = new Error("Rate governor wait aborted");
  error.name = "AbortError";
  return error;
}

function throwIfAborted(signal: AbortSignal | null | undefined): void {
  if (signal?.aborted === true) throw abortError();
}

function throwIfEpochAborted(epoch: number | undefined): void {
  if (epoch === undefined) return;
  if (!getTaskAbortRegistry().isEpochActive(epoch)) throw abortError();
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
  if (entry === undefined) return;
  entry.tokens = Math.max(entry.tokens, Math.round(tokens));
  if (entry.estimatedTokens > 0) {
    const ratio = tokens / entry.estimatedTokens;
    const clamped = Math.min(TOKEN_CALIBRATION_MAX, Math.max(TOKEN_CALIBRATION_MIN, ratio));
    const next = 0.8 * endpoint.tokenCalibrationFactor + 0.2 * clamped;
    endpoint.tokenCalibrationFactor = Math.min(TOKEN_CALIBRATION_MAX, Math.max(TOKEN_CALIBRATION_MIN, next));
  }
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
  const base = schedule.length === 0 ? DEFAULT_BACKOFF_SCHEDULE[0] : (schedule[Math.min(streak, schedule.length - 1)] ?? DEFAULT_BACKOFF_SCHEDULE[0]);
  const jitter = 0.9 + Math.random() * 0.2;
  return Math.round(base * jitter);
}

function settleWaiter(waiter: SlotWaiter): void {
  if (waiter.settled) return;
  waiter.settled = true;
  if (waiter.timer !== null) {
    clearTimeout(waiter.timer);
    waiter.timer = null;
  }
  if (waiter.signal !== null && waiter.onAbort !== null) {
    waiter.signal.removeEventListener("abort", waiter.onAbort);
  }
  waiter.registration?.dispose();
  waiter.registration = null;
  waiter.resolve();
}

function pumpEndpoint(endpoint: EndpointState): void {
  if (endpoint.waiters.length === 0) return;
  const now = Date.now();
  endpoint.waiters.sort((left, right) => left.priority - right.priority || left.seq - right.seq);
  let free = endpoint.halfOpenProbePending
    ? (endpoint.halfOpenProbeInFlight ? 0 : 1)
    : Math.max(0, endpoint.currentConcurrency - endpoint.inFlight);
  const remaining: SlotWaiter[] = [];
  for (const waiter of endpoint.waiters) {
    if (waiter.settled) continue;
    if (waiter.dueAt > 0) {
      if (waiter.dueAt <= now) settleWaiter(waiter);
      else remaining.push(waiter);
    } else if (free > 0) {
      free -= 1;
      settleWaiter(waiter);
    } else {
      remaining.push(waiter);
    }
  }
  endpoint.waiters = remaining;
}

function wakeAllWaiters(endpoint: EndpointState): void {
  if (endpoint.waiters.length === 0) return;
  const waiters = endpoint.waiters;
  endpoint.waiters = [];
  for (const waiter of waiters) settleWaiter(waiter);
}

function park(
  endpoint: EndpointState,
  signal: AbortSignal | null | undefined,
  dueAt: number,
  priority: number,
): Promise<void> {
  return new Promise<void>((resolve) => {
    const waiter: SlotWaiter = {
      seq: waiterSeq++,
      priority,
      dueAt,
      settled: false,
      timer: null,
      signal: signal ?? null,
      onAbort: null,
      registration: null,
      resolve,
    };
    if (signal != null) {
      const onAbort = (): void => {
        const index = endpoint.waiters.indexOf(waiter);
        if (index >= 0) endpoint.waiters.splice(index, 1);
        settleWaiter(waiter);
      };
      waiter.onAbort = onAbort;
      signal.addEventListener("abort", onAbort, { once: true });
    }
    const epoch = getTaskAbortRegistry().getActiveScope()?.epoch;
    if (epoch !== undefined) {
      waiter.registration = registerAbortTimer(epoch, () => {
        const index = endpoint.waiters.indexOf(waiter);
        if (index >= 0) endpoint.waiters.splice(index, 1);
        settleWaiter(waiter);
      });
    }
    if (dueAt > 0) {
      const delay = Math.max(1, dueAt - Date.now());
      const timer = setTimeout(() => {
        waiter.timer = null;
        pumpEndpoint(endpoint);
      }, delay);
      const maybeUnref = timer as unknown as { unref?: () => void };
      if (typeof maybeUnref.unref === "function") maybeUnref.unref();
      waiter.timer = timer;
    }
    endpoint.waiters.push(waiter);
    pumpEndpoint(endpoint);
  });
}

async function acquireSlot(
  endpoint: EndpointState,
  limits: { rpmLimit: number; tpmLimit: number; pacingMs: number },
  signal: AbortSignal | null | undefined,
  estimatedTokens: number,
  priority: number,
  epoch: number | undefined,
): Promise<SlotGrant> {
  while (true) {
    throwIfAborted(signal);
    throwIfEpochAborted(epoch);
    const now = Date.now();
    let dueAt = 0;
    if (endpoint.cooldownUntil > now) {
      dueAt = endpoint.cooldownUntil;
    } else {
      if (endpoint.cooldownUntil !== 0) {
        endpoint.cooldownUntil = 0;
        emit();
      }
      const isProbe = endpoint.halfOpenProbePending;
      const hasSlot = isProbe
        ? !endpoint.halfOpenProbeInFlight
        : endpoint.inFlight < endpoint.currentConcurrency;
      if (hasSlot) {
        const dispatchWait = Math.max(0, endpoint.nextDispatchAt - now);
        const windowWait = slidingWindowWait(endpoint, limits, estimatedTokens);
        const wait = Math.max(dispatchWait, windowWait);
        if (wait <= 0) {
          if (isProbe) endpoint.halfOpenProbeInFlight = true;
          endpoint.inFlight += 1;
          endpoint.nextDispatchAt = now + limits.pacingMs;
          const entry: WindowEntry = { at: now, tokens: estimatedTokens, requests: 1, estimatedTokens };
          endpoint.window.push(entry);
          trimWindow(endpoint);
          return { dispatchEpoch: endpoint.congestionEpoch, isProbe, entry };
        }
        dueAt = now + wait;
      }
    }
    governorHeartbeat();
    await park(endpoint, signal, dueAt, priority);
  }
}

function pauseForCooldown(endpoint: EndpointState, cooldownMs: number, status: number): void {
  const now = Date.now();
  endpoint.cooldownUntil = Math.max(endpoint.cooldownUntil, now + Math.max(0, cooldownMs));
  endpoint.lastStatus = status;
  lastEndpoint = endpoint.key;
  ensureCooldownTimer();
  wakeAllWaiters(endpoint);
}

function maybeTripCircuitBreaker(endpoint: EndpointState): void {
  if (circuitBroken) return;
  const threshold = testOverrides?.circuitBreakerEpochs ?? DEFAULT_CIRCUIT_BREAKER_EPOCHS;
  if (endpoint.zeroProgressCongestionEpochs < threshold) return;
  circuitBroken = true;
  const info = { endpoint: endpoint.key, epochs: endpoint.zeroProgressCongestionEpochs, lastStatus: endpoint.lastStatus };
  emit();
  if (circuitBreakerHandler !== null) {
    try { circuitBreakerHandler(info); } catch { /* circuit breaker handlers must never break the governor */ }
  }
  for (const listener of circuitBreakerListeners) {
    try { listener(info); } catch { /* circuit breaker listeners must never break the governor */ }
  }
}

function applyCongestion(
  endpoint: EndpointState,
  response: Response,
  dispatchEpoch: number,
  isProbe: boolean,
): void {
  const parsed = parseRetryAfterMs(response);
  const isCurrentGeneration = dispatchEpoch === endpoint.congestionEpoch || isProbe;
  if (!isCurrentGeneration) {
    // Late 429 from an older in-flight generation: never double-shrink or double-count.
    if (parsed !== null) pauseForCooldown(endpoint, parsed, response.status);
    else {
      endpoint.lastStatus = response.status;
      lastEndpoint = endpoint.key;
      ensureCooldownTimer();
      wakeAllWaiters(endpoint);
      emit();
    }
    return;
  }
  const cooldownMs = parsed !== null ? parsed : backoffCooldownMs(endpoint.rateLimitStreak);
  endpoint.congestionEpoch += 1;
  endpoint.currentConcurrency = Math.max(effectiveMinConcurrency(endpoint), Math.floor(endpoint.currentConcurrency * 0.7));
  endpoint.rateLimitStreak += 1;
  endpoint.everRateLimited = true;
  endpoint.halfOpenProbePending = true;
  endpoint.halfOpenProbeInFlight = false;
  endpoint.consecutiveSuccesses = 0;
  if (endpoint.completedItemsSinceCongestion === 0) {
    endpoint.zeroProgressCongestionEpochs += 1;
  } else {
    endpoint.zeroProgressCongestionEpochs = 1;
    endpoint.completedItemsSinceCongestion = 0;
  }
  pauseForCooldown(endpoint, cooldownMs, response.status);
  maybeTripCircuitBreaker(endpoint);
  emit();
}

function handleAuth403(endpoint: EndpointState, status: number): boolean {
  endpoint.auth403Streak += 1;
  endpoint.lastStatus = status;
  lastEndpoint = endpoint.key;
  if (endpoint.auth403Streak >= 3) {
    emit();
    return false;
  }
  const cooldownMs = testOverrides?.auth403CooldownMs ?? DEFAULT_AUTH403_COOLDOWN_MS;
  endpoint.halfOpenProbePending = true;
  endpoint.halfOpenProbeInFlight = false;
  pauseForCooldown(endpoint, cooldownMs, status);
  emit();
  return true;
}

function noteSuccess(endpoint: EndpointState): void {
  endpoint.rateLimitStreak = 0;
  endpoint.auth403Streak = 0;
  if (endpoint.halfOpenProbePending) {
    endpoint.halfOpenProbePending = false;
    endpoint.halfOpenProbeInFlight = false;
  }
  endpoint.consecutiveSuccesses += 1;
  // Turbo cold start: until the first rate-limit signal (and below the 24-flight
  // slow-start ceiling) add +2 every 2 consecutive successes so a healthy fast
  // endpoint ramps quickly toward ~24. After that, or once the endpoint has ever
  // been throttled, fall back to standard AIMD (+1 every 3 successes) up to
  // cwndMax.
  const fastSlowStart = getApiRateProfile() === "turbo"
    && !endpoint.everRateLimited
    && endpoint.currentConcurrency < 24;
  if (fastSlowStart) {
    if (endpoint.consecutiveSuccesses >= 2) {
      endpoint.consecutiveSuccesses = 0;
      endpoint.currentConcurrency = Math.min(effectiveMaxConcurrency(endpoint), endpoint.currentConcurrency + 2);
    }
  } else if (endpoint.consecutiveSuccesses >= 3) {
    endpoint.consecutiveSuccesses = 0;
    endpoint.currentConcurrency = Math.min(effectiveMaxConcurrency(endpoint), endpoint.currentConcurrency + 1);
  }
  pumpEndpoint(endpoint);
  emit();
}

function detectNextHopProtocol(url: URL): string | null {
  if (testOverrides?.simulatedNextHopProtocol !== undefined) return testOverrides.simulatedNextHopProtocol;
  try {
    const performanceScope = (globalThis as { performance?: Performance }).performance;
    const entries = performanceScope?.getEntriesByName?.(url.toString(), "resource");
    if (entries !== undefined && entries.length > 0) {
      const latest = entries[entries.length - 1] as unknown as { nextHopProtocol?: unknown };
      if (typeof latest.nextHopProtocol === "string" && latest.nextHopProtocol.length > 0) return latest.nextHopProtocol;
    }
  } catch {
    /* performance timing is best-effort */
  }
  return null;
}

function maybeApplyHttp11Clamp(endpoint: EndpointState, url: URL): void {
  if (endpoint.http11ProxyClamped) return;
  if (detectNextHopProtocol(url) !== "http/1.1") return;
  const config = profileConfig();
  endpoint.http11ProxyClamped = true;
  endpoint.cwndMax = Math.min(config.maxConcurrency, HTTP11_CWND_MAX);
  endpoint.cwndMin = HTTP11_CWND_MIN;
  endpoint.currentConcurrency = Math.min(endpoint.currentConcurrency, HTTP11_CWND_MAX);
  emit();
}

export function isEndpointHttp11ProxyClamped(endpointUrl?: string | URL | null): boolean {
  if (endpointUrl === undefined || endpointUrl === null) {
    for (const endpoint of endpoints.values()) {
      if (endpoint.http11ProxyClamped) return true;
    }
    return false;
  }
  const url = toUrl(endpointUrl);
  if (url === null) return false;
  return endpoints.get(endpointKey(url))?.http11ProxyClamped ?? false;
}

export function createGovernedFetch(baseFetch: typeof fetch): typeof fetch {
  const governed: typeof fetch = async (input, init) => {
    if (isDemoEndpoint(input)) return baseFetch(input, init);
    const url = toUrl(input);
    if (url === null) return baseFetch(input, init);
    const limits = effectiveLimits(url);
    const endpoint = ensureEndpoint(endpointKey(url));
    lastEndpoint = endpoint.key;
    maybeApplyHttp11Clamp(endpoint, url);
    const estimatedTokens = estimateTokens(init?.body, endpoint);
    const networkTimeoutMs = readNetworkTimeoutMs(init);
    const externalSignal = init?.signal;
    const startEpoch = getTaskAbortRegistry().getActiveScope()?.epoch;
    const maxRetries = testOverrides?.maxRateLimitRetries ?? 16;
    let attempts = 0;
    while (true) {
      const grant = await acquireSlot(endpoint, limits, externalSignal, estimatedTokens, 0, startEpoch);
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
        pumpEndpoint(endpoint);
        emit();
        if (externalSignal?.aborted === true) throw error;
        if (timedOut) throw new LLMTimeoutError(networkTimeoutMs as number);
        throw error;
      } finally {
        if (timer !== null) clearTimeout(timer);
      }
      endpoint.inFlight = Math.max(0, endpoint.inFlight - 1);
      endpoint.lastStatus = response.status;
      if (response.status === 401 || response.status === 402) {
        pumpEndpoint(endpoint);
        emit();
        return response;
      }
      if (response.status === 403) {
        const canRetry = handleAuth403(endpoint, response.status);
        if (canRetry && attempts < maxRetries) {
          attempts += 1;
          continue;
        }
        pumpEndpoint(endpoint);
        return response;
      }
      if (isRateLimitStatus(response.status)) {
        applyCongestion(endpoint, response, grant.dispatchEpoch, grant.isProbe);
        attempts += 1;
        if (attempts > maxRetries) {
          pumpEndpoint(endpoint);
          emit();
          return response;
        }
        continue;
      }
      if (response.ok) {
        noteSuccess(endpoint);
      } else {
        pumpEndpoint(endpoint);
      }
      emit();
      return response;
    }
  };
  return markGovernedFetch(governed);
}