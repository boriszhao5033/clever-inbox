import type { ModelSlotConfig } from "../types/config";

export interface BbrPoolOptions {
  initialConcurrency?: number;
  minConcurrency?: number;
  maxConcurrency?: number;
  evalWindowMs?: number;
  rampStep?: number;
  ttftCollapseRatio?: number;
  ttftHealthyRatio?: number;
}

/**
 * BBR-inspired adaptive concurrency pool. Starts at a configured width, measures
 * throughput and median latency per evaluation window, ramps up while latency
 * stays healthy, and backs off to a safe floor when latency explodes or the
 * endpoint rate-limits.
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
  private readonly queue: (() => void)[] = [];
  private readonly latencies: number[] = [];
  private completedInWindow = 0;
  private windowStart = Date.now();
  private baselineLatency: number | null = null;
  private cooldownUntil = 0;

  constructor(opts?: BbrPoolOptions) {
    this.minConcurrency = Math.max(1, opts?.minConcurrency ?? 4);
    this.maxConcurrency = Math.max(this.minConcurrency, opts?.maxConcurrency ?? 40);
    this.limit = Math.min(this.maxConcurrency, Math.max(this.minConcurrency, opts?.initialConcurrency ?? 12));
    this.evalWindowMs = Math.max(500, opts?.evalWindowMs ?? 3_000);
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
    return this.queue.length;
  }

  async run<T>(task: () => Promise<T>): Promise<T> {
    await this.acquire();
    const startedAt = Date.now();
    try {
      return await task();
    } finally {
      this.recordLatency(Date.now() - startedAt);
      this.release();
    }
  }

  recordLatency(latencyMs: number): void {
    if (!Number.isFinite(latencyMs) || latencyMs < 0) return;
    this.latencies.push(latencyMs);
    while (this.latencies.length > 200) this.latencies.shift();
  }

  reportRateLimit(): void {
    this.limit = Math.max(this.minConcurrency, Math.floor(this.limit / 2));
    this.cooldownUntil = Date.now() + this.evalWindowMs;
  }

  private acquire(): Promise<void> {
    if (this.active < this.limit) {
      this.active += 1;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) => {
      this.queue.push(() => {
        this.active += 1;
        resolve();
      });
    });
  }

  private release(): void {
    this.active = Math.max(0, this.active - 1);
    this.completedInWindow += 1;
    this.maybeEvaluate();
    // Only refill as many slots as the current (possibly just-shrunk) limit allows.
    while (this.active < this.limit && this.queue.length > 0) {
      const next = this.queue.shift();
      if (next === undefined) break;
      next();
    }
  }

  private medianLatency(): number {
    if (this.latencies.length === 0) return 0;
    const sorted = [...this.latencies].sort((left, right) => left - right);
    const mid = Math.floor(sorted.length / 2);
    const value = sorted[mid];
    return value === undefined ? 0 : value;
  }

  private maybeEvaluate(): void {
    const now = Date.now();
    if (now < this.cooldownUntil) return;
    if (now - this.windowStart < this.evalWindowMs) return;
    const median = this.medianLatency();
    const throughput = this.completedInWindow;
    if (this.baselineLatency === null && median > 0) this.baselineLatency = median;
    const baseline = this.baselineLatency;
    if (baseline !== null && median > 0) {
      if (median > baseline * this.ttftCollapseRatio && throughput < Math.max(1, this.active)) {
        this.limit = Math.max(this.minConcurrency, this.limit - this.rampStep);
      } else if (median <= baseline * this.ttftHealthyRatio) {
        this.limit = Math.min(this.maxConcurrency, this.limit + this.rampStep);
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
}

const FATAL_STATUSES = new Set<number>([401, 402, 403]);

/**
 * Multi-endpoint weighted dispatcher. Routes each task to the endpoint with the
 * smallest expected completion `EWMA latency * (inFlight + 1)` and auto-ejects a
 * non-primary accelerator endpoint on a fatal auth error.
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
  }

  reportError(slot: ModelSlotConfig, status: number): void {
    const endpoint = this.find(slot);
    if (endpoint === undefined) return;
    endpoint.inFlight = Math.max(0, endpoint.inFlight - 1);
    if (FATAL_STATUSES.has(status)) {
      endpoint.healthy = false;
      endpoint.fatal = true;
      endpoint.inFlight = 0;
    } else if (status === 429 || status === 503) {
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