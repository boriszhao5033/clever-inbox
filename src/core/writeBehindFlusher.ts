import type { ExtractedItem, StoredEmail } from "../types/email";
import type { CleverInboxStore } from "./store";
import { getRunEpoch, getTaskAbortRegistry, type EpochAbortRegistration } from "./runEpoch";
import { MAX_TAGS_PER_EMAIL, sanitizeExtractedItemsForEmail } from "./tagHygiene";

export interface WriteBehindBatch {
  email: StoredEmail;
  items: readonly ExtractedItem[];
}

export interface WriteBehindFlusherOptions {
  flushIntervalMs?: number;
  expectedEpoch?: number;
  signal?: AbortSignal;

  onFlushed?: (committedEmailIds: readonly string[]) => void;
  /** Copy-on-write hook: called with the email ids about to be overwritten. */
  beforeFlushCommit?: (emailIds: readonly string[]) => Promise<void>;
  /** Optional watchdog heartbeat, invoked after a successful commit. */
  onHeartbeat?: () => void;
}

const ABORTED_WRITE = Symbol("write-behind-aborted");

export class WriteBehindFlusher {
  private readonly store: CleverInboxStore;
  private readonly flushIntervalMs: number;
  private readonly expectedEpoch: number | undefined;
  private readonly signal: AbortSignal | undefined;
  private readonly onFlushed: ((committedEmailIds: readonly string[]) => void) | undefined;
  private readonly beforeFlushCommit: ((emailIds: readonly string[]) => Promise<void>) | undefined;
  private readonly onHeartbeat: (() => void) | undefined;
  private readonly buffer = new Map<string, WriteBehindBatch>();
  private readonly abortRegistration: EpochAbortRegistration | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tail: Promise<number> = Promise.resolve(0);
  private aborted = false;
  private readonly onSignalAbort = (): void => {
    this.discard();
  };

  constructor(store: CleverInboxStore, opts?: WriteBehindFlusherOptions) {
    this.store = store;
    this.flushIntervalMs = Math.max(0, opts?.flushIntervalMs ?? 400);
    this.expectedEpoch = opts?.expectedEpoch;
    this.signal = opts?.signal;
    this.onFlushed = opts?.onFlushed;
    this.beforeFlushCommit = opts?.beforeFlushCommit;
    this.onHeartbeat = opts?.onHeartbeat;
    if (this.signal !== undefined) {
      if (this.signal.aborted) this.aborted = true;
      else this.signal.addEventListener("abort", this.onSignalAbort, { once: true });
    }
    const epoch = this.expectedEpoch;
    const registry = getTaskAbortRegistry();
    this.abortRegistration = epoch !== undefined && registry.isEpochActive(epoch)
      ? registry.registerAbortTimer(epoch, () => this.discard())
      : null;
  }

  get pending(): number {
    return this.buffer.size;
  }

  enqueue(batch: WriteBehindBatch): void {
    if (this.aborted) return;
    this.buffer.set(batch.email.id, batch);
    this.schedule();
  }

  flush(): Promise<number> {
    if (this.aborted) return Promise.resolve(0);
    if (this.isStale()) {
      this.discard();
      return Promise.resolve(0);
    }
    const run = this.tail.then(() => this.flushBuffer());
    this.tail = run.catch(() => 0);
    return run;
  }

  drain(): Promise<number> {
    if (this.aborted) return Promise.resolve(0);
    if (this.isStale()) {
      this.discard();
      return Promise.resolve(0);
    }
    const run = this.tail.then(() => this.flushBuffer());
    this.tail = run.catch(() => 0);
    return run;
  }

  discard(): void {
    this.aborted = true;
    this.clearTimer();
    this.buffer.clear();
  }

  abort(): void {
    this.discard();
  }

  dispose(): void {
    this.signal?.removeEventListener("abort", this.onSignalAbort);
    this.abortRegistration?.dispose();
    this.abort();
  }

  private async flushBuffer(): Promise<number> {
    if (this.buffer.size === 0 || this.aborted) return 0;
    if (this.isStale()) {
      this.discard();
      return 0;
    }
    const pending = [...this.buffer.values()];
    this.buffer.clear();
    const committed: string[] = [];
    try {
      if (this.beforeFlushCommit !== undefined && pending.length > 0) {
        await this.beforeFlushCommit(pending.map((batch) => batch.email.id));
      }
      const configRow = await this.store.config.get("active");
      const maxTags = configRow?.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL;
      await this.store.transaction("rw", [this.store.emails, this.store.items, this.store.tombstones], async () => {
        for (const batch of pending) {
          if (this.aborted || this.isStale()) throw ABORTED_WRITE;
          if (await this.store.tombstones.get(batch.email.id) !== undefined) continue;
          const sanitized = sanitizeExtractedItemsForEmail(batch.items, undefined, maxTags);
          await this.store.emails.put(batch.email);
          await this.store.items.where("emailId").equals(batch.email.id).delete();
          if (sanitized.length > 0) await this.store.items.bulkPut(sanitized);
          if (this.aborted || this.isStale()) throw ABORTED_WRITE;
          committed.push(batch.email.id);
        }
      });
      if (committed.length > 0 && this.onFlushed !== undefined) {
        try {
          this.onFlushed(committed);
        } catch {

        }
      }
      if (this.onHeartbeat !== undefined) {
        try { this.onHeartbeat(); } catch { /* heartbeat must never break a flush */ }
      }
      return committed.length;
    } catch (error) {
      if (error === ABORTED_WRITE) return 0;
      if (!this.aborted) {
        for (const batch of pending) {
          if (!this.buffer.has(batch.email.id)) this.buffer.set(batch.email.id, batch);
        }
      }
      throw error;
    }
  }

  private isStale(): boolean {
    if (this.signal?.aborted === true) return true;
    if (this.expectedEpoch !== undefined && getRunEpoch() !== this.expectedEpoch) return true;
    return false;
  }

  private schedule(): void {
    if (this.timer !== null || this.aborted || this.flushIntervalMs === 0) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      void this.flush().catch(() => undefined);
    }, this.flushIntervalMs);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}
