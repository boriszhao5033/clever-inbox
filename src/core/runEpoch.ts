/**
 * Monotonic generation epoch used as a cancellation fence.
 *
 * Every job start / cancellation bumps the epoch. Any worker that captured an
 * epoch before doing slow async work must re-check it before touching Dexie so a
 * cancelled run can never leak "ghost" writes after the fence advanced.
 */
let runEpoch = 0;

export function getRunEpoch(): number {
  return runEpoch;
}

export function bumpRunEpoch(): number {
  runEpoch += 1;
  return runEpoch;
}

/** Cancellation reason surfaced to aborted fetch/stream consumers. */
export type EpochAbortReason = string;

export interface EpochAbortScope {
  readonly epoch: number;
  readonly signal: AbortSignal;
}

type CancelCallback = () => void;

interface ScopeState {
  epoch: number;
  controller: AbortController;
  readerCancels: Set<CancelCallback>;
  abortTimers: Set<CancelCallback>;
  workerAborts: Set<CancelCallback>;
}

export interface EpochAbortRegistration {
  abort(): void;
  dispose(): void;
}

function safeInvoke(fn: CancelCallback): void {
  try {
    fn();
  } catch {
    /* abort callbacks must never throw into the cancellation stack */
  }
}

/**
 * Millisecond-level hard-interrupt registry.
 *
 * Bind every in-flight fetch AbortController, SSE `reader.cancel()`, Web Worker
 * terminate callback and backoff/flush timer to the registry for a given epoch.
 * `abortActive(reason)` synchronously bumps the epoch, aborts the shared
 * controller and drains every registered callback within the same call stack.
 */
export class TaskAbortRegistry {
  private readonly scopes = new Map<number, ScopeState>();
  private active: ScopeState | null = null;

  beginScope(reason?: EpochAbortReason): EpochAbortScope {
    if (this.active !== null) this.abortActive(reason ?? "SUPERSEDED");
    const epoch = bumpRunEpoch();
    const controller = new AbortController();
    const state: ScopeState = {
      epoch,
      controller,
      readerCancels: new Set<CancelCallback>(),
      abortTimers: new Set<CancelCallback>(),
      workerAborts: new Set<CancelCallback>(),
    };
    this.scopes.set(epoch, state);
    this.active = state;
    return { epoch, signal: controller.signal };
  }

  getActiveScope(): EpochAbortScope | null {
    if (this.active === null) return null;
    return { epoch: this.active.epoch, signal: this.active.controller.signal };
  }

  getActiveSignal(): AbortSignal | undefined {
    return this.active?.controller.signal;
  }

  isEpochActive(epoch: number): boolean {
    return this.active !== null && this.active.epoch === epoch && !this.active.controller.signal.aborted;
  }

  /**
   * Synchronous hard interrupt. Returns the freshly-bumped epoch.
   * Guaranteed to run every callback in the same call stack (< 5ms budget).
   */
  abortActive(reason: EpochAbortReason = "USER_PAUSED"): number {
    const state = this.active;
    bumpRunEpoch();
    if (state === null) return getRunEpoch();
    const { controller, readerCancels, abortTimers, workerAborts } = state;
    if (!controller.signal.aborted) {
      try {
        controller.abort(reason);
      } catch {
        /* AbortController.abort never throws in spec-compliant runtimes */
      }
    }
    for (const fn of readerCancels) safeInvoke(fn);
    for (const fn of abortTimers) safeInvoke(fn);
    for (const fn of workerAborts) safeInvoke(fn);
    readerCancels.clear();
    abortTimers.clear();
    workerAborts.clear();
    this.scopes.delete(state.epoch);
    if (this.active === state) this.active = null;
    return getRunEpoch();
  }

  registerStreamReaderCancel(epoch: number, cancelFn: CancelCallback): EpochAbortRegistration {
    return this.register(epoch, "readerCancels", cancelFn);
  }

  registerAbortTimer(epoch: number, clearFn: CancelCallback): EpochAbortRegistration {
    return this.register(epoch, "abortTimers", clearFn);
  }

  registerWorkerAbort(epoch: number, terminateFn: CancelCallback): EpochAbortRegistration {
    return this.register(epoch, "workerAborts", terminateFn);
  }

  private register(
    epoch: number,
    bucket: "readerCancels" | "abortTimers" | "workerAborts",
    fn: CancelCallback,
  ): EpochAbortRegistration {
    const state = this.scopes.get(epoch);
    if (state === undefined || state.controller.signal.aborted) {
      safeInvoke(fn);
      return { abort: () => undefined, dispose: () => undefined };
    }
    const set = state[bucket];
    set.add(fn);
    return {
      abort: () => {
        if (set.delete(fn)) safeInvoke(fn);
      },
      dispose: () => {
        set.delete(fn);
      },
    };
  }

  reset(): void {
    this.active = null;
    this.scopes.clear();
  }
}

const GLOBAL_REGISTRY = new TaskAbortRegistry();

export function getTaskAbortRegistry(): TaskAbortRegistry {
  return GLOBAL_REGISTRY;
}

export function beginEpochAbortScope(reason?: EpochAbortReason): EpochAbortScope {
  return GLOBAL_REGISTRY.beginScope(reason);
}

export function abortActiveEpoch(reason: EpochAbortReason = "USER_PAUSED"): number {
  return GLOBAL_REGISTRY.abortActive(reason);
}

export function getActiveEpochSignal(): AbortSignal | undefined {
  return GLOBAL_REGISTRY.getActiveSignal();
}

export function registerStreamReaderCancel(epoch: number, cancelFn: CancelCallback): EpochAbortRegistration {
  return GLOBAL_REGISTRY.registerStreamReaderCancel(epoch, cancelFn);
}

export function registerAbortTimer(epoch: number, clearFn: CancelCallback): EpochAbortRegistration {
  return GLOBAL_REGISTRY.registerAbortTimer(epoch, clearFn);
}

export function registerWorkerAbort(epoch: number, terminateFn: CancelCallback): EpochAbortRegistration {
  return GLOBAL_REGISTRY.registerWorkerAbort(epoch, terminateFn);
}