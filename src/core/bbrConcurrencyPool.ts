import type { ModelSlotConfig } from "../types/config";

export type TaskPriority = 0 | 1 | 2;

export interface BbrPoolOptions {
  initialConcurrency?: number;
  minConcurrency?: number;
  maxConcurrency?: number;
  evalWindowMs?: number;
  rampStep?: number;
  ttftCollapseRatio?: number;
  ttftHealthyRatio?: number;
}

interface LatencySample {
  at: number;
  normalizedMs: number;
}

const LATENCY_WINDOW_MS = 60_000;
const LATENCY_SAMPLE_CAP = 128;

/**
 * BBR-inspired adaptive concurrency pool. Starts at a configured width, measures
 * normalized latency samples in a rolling window, ramps up while latency stays
 * healthy (Vegas-AIMD), and backs off to a safe floor when latency explodes or
 * the endpoint rate-limits.
 *
 * Tasks queue in three FIFO lanes: P0 (highest), P1, P2 (lowest). The release
 * path strictly drains P0 -> P1 -> P2 while `active < limit`.
 */
export class BbrConcurrencyPool {
  private readonly minConcurrency: number;
  private readonly maxConcurrency: number;
  private readonly evalWindowMs: number;
  private readonly rampStep: number;
  private readonly ttftCollapseRatio: number;
  private readonly ttftHealthyRatio: number;
  private limit: number;
  private active = 0;
  private readonly queueP0: (() => void)[] = [];
  private readonly queueP1: (() => void)[] = [];
  private readonly queueP2: (() => void)[] = [];
  private readonly samples: LatencySample[] = [];
  private completedInWindow = 0;
  private windowStart = Date.now();
  private cooldownUntil = 0;

  constructor(opts?: BbrPoolOptions) {
    this.minConcurrency = Math.max(1, opts?.minConcurrency ?? 4);
    this.maxConcurrency = Math.max(this.minConcurrency, opts?.maxConcurrency ?? 40);
    this.limit = Math.min(this.maxConcurrency, Math.max(this.minConcurrency, opts?.initialConcurrency ?? 12));
    this.evalWindowMs = Math.max(500, opts?.evalWindowMs ?? 2_500);
    this.rampStep = Math.max(1, opts?.rampStep ?? 4);
    this.ttftCollapseRatio = opts?.ttftCollapseRatio ?? 1.8;
    this.ttftHealthyRatio = opts?.ttftHealthyRatio ?? 1.4;
  }

  get concurrency(): number {
    return this.limit;
  }

  get inFlight(): number {
    return this.active;
  }

  get queued(): number {
    return this.queueP0.length + this.queueP1.length + this.queueP2.length;
  }

  async run<T>(
    task: () => Promise<T>,
    opts?: { priority?: TaskPriority; weightUnits?: number } | TaskPriority,
  ): Promise<T> {
    const priority: TaskPriority = typeof opts === "number" ? opts : (opts?.priority ?? 2);
    const weightUnits = typeof opts === "number" ? 1 : (opts?.weightUnits ?? 1);
    await this.acquire(priority);
    const startedAt = Date.now();
    try {
      return await task();
    } finally {
      this.recordLatency(Date.now() - startedAt, weightUnits);
      this.release();
    }
  }

  recordLatency(latencyMs: number, weightUnits = 1): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return;
    // LLM batch latency is dominated by a fixed network TTFT plus sub-linear
    // generation time, so normalize by a damped coefficient instead of dividing
    // by the raw item count (which unfairly penalizes 13-email batches).
    const clampedWeight = Math.max(1, Math.min(16, weightUnits));
    const scale = 1 + 0.15 * (clampedWeight - 1);
    const normalizedMs = latencyMs / scale;
    const now = Date.now();
    this.samples.push({ at: now, normalizedMs });
    this.pruneSamples(now);
  }

  reportRateLimit(): void {
    this.limit = Math.max(this.minConcurrency, Math.floor(this.limit * 0.7));
    this.cooldownUntil = Date.now() + this.evalWindowMs;
  }

  private queueFor(priority: TaskPriority): (() => void)[] {
    if (priority === 0) return this.queueP0;
    if (priority === 1) return this.queueP1;
    return this.queueP2;
  }

  private acquire(priority: TaskPriority): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queueFor(priority).push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private dequeue(): (() => void) | undefined {
    return this.queueP0.shift() ?? this.queueP1.shift() ?? this.queueP2.shift();
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    this.completedInWindow += 1;
    this.maybeEvaluate();
    // Only refill as many slots as the current (possibly just-shrunk) limit allows.
    while (this.active < this.limit) {
      const next = this.dequeue();
      if (next === undefined) break;
      next();
    }
  }

  private pruneSamples(now: number): void {
    const cutoff = now - LATENCY_WINDOW_MS;
    while (this.samples.length > 0 && (this.samples[0]?.at ?? now) < cutoff) this.samples.shift();
    while (this.samples.length > LATENCY_SAMPLE_CAP) this.samples.shift();
  }

  private windowLatencies(now: number): number[] {
    this.pruneSamples(now);
    const cutoff = now - LATENCY_WINDOW_MS;
    const values: number[] = [];
    for (const sample of this.samples) {
      if (sample.at < cutoff) continue;
      if (!Number.isFinite(sample.normalizedMs) || sample.normalizedMs <= 0) continue;
      values.push(sample.normalizedMs);
    }
    return values;
  }

  private maybeEvaluate(): void {
    const now = Date.now();
    if (now < this.cooldownUntil) return;
    if (now - this.windowStart < this.evalWindowMs) return;
    const throughput = this.completedInWindow;
    const values = this.windowLatencies(now);
    if (values.length > 0) {
      const sorted = [...values].sort((left, right) => left - right);
      // P15 baseline instead of the single extreme minimum sample, so one lucky
      // fast packet cannot pin an unrealistically low RTT floor and freeze the
      // window it should be expanding through.
      const baseRtt = sorted[Math.floor(sorted.length * 0.15)] ?? sorted[0] ?? 0;
      const mid = Math.floor(sorted.length / 2);
      const medianRtt = sorted[mid] ?? 0;
      if (baseRtt > 0 && medianRtt > 0) {
        const diff = this.limit * (1 - baseRtt / medianRtt);
        const enoughLoad = this.queued > 0
          || throughput >= Math.max(2, Math.floor(this.limit * 0.5))
          || values.length >= Math.max(4, this.limit);
        if (diff < 3 && medianRtt <= baseRtt * this.ttftHealthyRatio && enoughLoad) {
          this.limit = Math.min(this.maxConcurrency, this.limit + this.rampStep);
        } else if (diff > 6 || (medianRtt > baseRtt * this.ttftCollapseRatio && throughput < Math.max(1, this.active))) {
          this.limit = Math.max(this.minConcurrency, Math.floor(this.limit * 0.85));
        }
      }
    }
    this.completedInWindow = 0;
    this.windowStart = now;
  }
}

function slotKey(slot: ModelSlotConfig): string {
  return `${slot.slot}::${slot.baseUrl}::${slot.model}`;
}

export interface EndpointHealth {
  slot: ModelSlotConfig;
  inFlight: number;
  ewmaLatencyMs: number;
  healthy: boolean;
  fatal: boolean;
  cooldownUntil: number;
  auth403Streak: number;
}

/**
 * Multi-endpoint weighted dispatcher. Routes each task to the endpoint with the
 * smallest expected completion `EWMA latency * (inFlight + 1)` and auto-ejects a
 * non-primary accelerator endpoint on a fatal auth error. Repeated 403s enter a
 * short half-open cooldown before the endpoint is treated as fatal.
 */
export class EndpointPoolDispatcher {
  private readonly endpoints: EndpointHealth[];

  constructor(slots: readonly ModelSlotConfig[], opts?: { initialLatencyMs?: number }) {
    const initial = Math.max(1, opts?.initialLatencyMs ?? 1_500);
    this.endpoints = slots.map((slot) => ({
      slot,
      inFlight: 0,
      ewmaLatencyMs: initial,
      healthy: true,
      fatal: false,
      cooldownUntil: 0,
      auth403Streak: 0,
    }));
  }

  listHealthy(): readonly ModelSlotConfig[] {
    return this.endpoints.filter((endpoint) => endpoint.healthy && !endpoint.fatal).map((endpoint) => endpoint.slot);
  }

  pick(): ModelSlotConfig | null {
    const now = Date.now();
    let best: EndpointHealth | undefined;
    let bestScore = Number.POSITIVE_INFINITY;
    for (const endpoint of this.endpoints) {
      if (!endpoint.healthy || endpoint.fatal) continue;
      if (endpoint.cooldownUntil > now) continue;
      const score = endpoint.ewmaLatencyMs * (endpoint.inFlight + 1);
      if (score < bestScore) { bestScore = score; best = endpoint; }
    }
    const chosen = best ?? this.endpoints.find((endpoint) => endpoint.healthy && !endpoint.fatal);
    if (chosen === undefined) return null;
    chosen.inFlight += 1;
    return chosen.slot;
  }

  reportSuccess(slot: ModelSlotConfig, latencyMs: number): void {
    const endpoint = this.find(slot);
    if (endpoint === undefined) return;
    endpoint.inFlight = Math.max(0, endpoint.inFlight - 1);
    if (Number.isFinite(latencyMs) && latencyMs > 0) {
      endpoint.ewmaLatencyMs = endpoint.ewmaLatencyMs * 0.7 + latencyMs * 0.3;
    }
    endpoint.healthy = true;
    endpoint.auth403Streak = 0;
  }

  reportError(slot: ModelSlotConfig, status: number): void {
    const endpoint = this.find(slot);
    if (endpoint === undefined) return;
    endpoint.inFlight = Math.max(0, endpoint.inFlight - 1);
    if (status === 401 || status === 402) {
      endpoint.healthy = false;
      endpoint.fatal = true;
      endpoint.inFlight = 0;
      return;
    }
    if (status === 403) {
      endpoint.auth403Streak += 1;
      if (endpoint.auth403Streak >= 3) {
        endpoint.healthy = false;
        endpoint.fatal = true;
        endpoint.inFlight = 0;
      } else {
        endpoint.cooldownUntil = Date.now() + 10_000;
      }
      return;
    }
    if (status === 429 || status === 503) {
      endpoint.cooldownUntil = Date.now() + 3_000;
    }
  }

  private find(slot: ModelSlotConfig): EndpointHealth | undefined {
    const key = slotKey(slot);
    return this.endpoints.find((endpoint) => slotKey(endpoint.slot) === key);
  }
}

export interface CanarySplit<T> {
  canary: readonly T[];
  remaining: readonly (readonly T[])[];
}

/** Splits the first micro-batch into a single-flight canary (<= maxCanary items). */
export function splitCanaryWarmup<T>(
  batches: readonly (readonly T[])[],
  maxCanary = 3,
): CanarySplit<T> {
  const first = batches[0];
  if (first === undefined) return { canary: [], remaining: [] };
  const canary = first.slice(0, maxCanary);
  const leftover = first.slice(maxCanary);
  const remaining: (readonly T[])[] = [];
  if (leftover.length > 0) remaining.push(leftover);
  remaining.push(...batches.slice(1));
  return { canary, remaining };
}

/**
 * Single-flight canary warmup: when more than the threshold items are queued,
 * send one small warmup batch first and await it before unlocking the full pool.
 * Returns the remaining items so the caller can dispatch them concurrently.
 */
export async function runSingleFlightCanaryWarmup<T>(
  items: readonly T[],
  send: (batch: readonly T[]) => Promise<void>,
  opts?: { maxCanary?: number; threshold?: number },
): Promise<readonly T[]> {
  const threshold = opts?.threshold ?? 3;
  if (items.length <= threshold) return items;
  const maxCanary = Math.max(1, Math.min(opts?.maxCanary ?? 3, items.length));
  await send(items.slice(0, maxCanary));
  return items.slice(maxCanary);
}

export interface TailHedgeInput {
  progressRatio: number;
  idleSlots: number;
  elapsedMs: number;
  medianLatencyMs: number;
}

export function shouldTailHedge(input: TailHedgeInput): boolean {
  if (input.progressRatio <= 0.92) return false;
  if (input.idleSlots <= 0) return false;
  const floor = Math.max(2_000, input.medianLatencyMs);
  return input.elapsedMs > floor * 3;
}

/**
 * Runs a primary and a hedge request in parallel and adopts whichever resolves
 * first. The loser is aborted so no wasted work lingers.
 */
export async function runWithTailHedge<T>(
  primary: (signal: AbortSignal) => Promise<T>,
  hedge: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const primaryController = new AbortController();
  const hedgeController = new AbortController();
  const first = await Promise.race([
    primary(primaryController.signal).then((value) => ({ value })),
    hedge(hedgeController.signal).then((value) => ({ value })),
  ]);
  primaryController.abort("HEDGE_SETTLED");
  hedgeController.abort("HEDGE_SETTLED");
  return first.value;
}