import type { ExtractedItem, StoredEmail } from "../types/email";
import type { DataRepairCheckpointRecord } from "../types/config";
import type { CleverInboxStore } from "./store";
import { getRunEpoch, getTaskAbortRegistry, type EpochAbortRegistration } from "./runEpoch";
import { MAX_TAGS_PER_EMAIL, sanitizeExtractedItemsForEmail } from "./tagHygiene";

export interface WriteBehindBatch {
  email: StoredEmail;
  items: readonly ExtractedItem[];
}

export interface WriteBehindFlusherOptions {
  flushIntervalMs?: number;
  /** Maximum emails committed per atomic transaction (default 32). */
  flushBatchSize?: number;
  expectedEpoch?: number;
  signal?: AbortSignal;
  /**
   * When true, an email already carrying `ext.user_locked === true` in the local store
   * may be overwritten. Defaults to false so a manual lock is never silently clobbered.
   */
  overwriteExistingLocks?: boolean;
  /**
   * UI guard: return true when a user locked the email after the current run started.
   * Such emails are skipped even when `overwriteExistingLocks` is true.
   */
  isConcurrentlyLocked?: (emailId: string) => boolean;
  /**
   * Optional hook invoked inside the same Dexie transaction as the batch write.
   * Return a checkpoint record to persist atomically with the committed emails.
   */
  buildCheckpointForTx?: (committedEmailIds: readonly string[]) => DataRepairCheckpointRecord | null | undefined;

  onFlushed?: (committedEmailIds: readonly string[]) => void;
  /** Copy-on-write hook: called with the email ids about to be overwritten. */
  beforeFlushCommit?: (emailIds: readonly string[]) => Promise<void>;
  /** Optional watchdog heartbeat, invoked after a successful commit. */
  onHeartbeat?: () => void;
}

interface CommitChunkResult {
  committed: string[];
  handled: string[];
}

const ABORTED_WRITE = Symbol("write-behind-aborted");
const DEFAULT_FLUSH_BATCH_SIZE = 32;
const DEFAULT_FLUSH_INTERVAL_MS = 500;
const RETRY_DELAYS_MS: readonly number[] = [25, 60, 140];

function isTransientLockError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const name = error.name;
  if (name === "TransactionInactiveError" || name === "InvalidStateError") return true;
  if (name === "AbortError") return true;
  return false;
}

export class WriteBehindFlusher {
  private readonly store: CleverInboxStore;
  private readonly flushIntervalMs: number;
  private readonly flushBatchSize: number;
  private readonly expectedEpoch: number | undefined;
  private readonly signal: AbortSignal | undefined;
  private readonly overwriteExistingLocks: boolean;
  private readonly isConcurrentlyLocked: ((emailId: string) => boolean) | undefined;
  private readonly buildCheckpointForTx:
    | ((committedEmailIds: readonly string[]) => DataRepairCheckpointRecord | null | undefined)
    | undefined;
  private readonly onFlushed: ((committedEmailIds: readonly string[]) => void) | undefined;
  private readonly beforeFlushCommit: ((emailIds: readonly string[]) => Promise<void>) | undefined;
  private readonly onHeartbeat: (() => void) | undefined;
  private readonly buffer = new Map<string, WriteBehindBatch>();
  private readonly abortRegistration: EpochAbortRegistration | null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private tail: Promise<number> = Promise.resolve(0);
  private aborted = false;
  private committedTransactions = 0;
  private readonly onSignalAbort = (): void => {
    // Keep the finalized buffer intact on a soft (signal-only) abort so the runner can
    // persist already-completed emails. Hard interrupts still discard via the epoch registry.
    this.clearTimer();
  };

  constructor(store: CleverInboxStore, opts?: WriteBehindFlusherOptions) {
    this.store = store;
    this.flushIntervalMs = Math.max(0, opts?.flushIntervalMs ?? DEFAULT_FLUSH_INTERVAL_MS);
    this.flushBatchSize = Math.max(1, Math.floor(opts?.flushBatchSize ?? DEFAULT_FLUSH_BATCH_SIZE));
    this.expectedEpoch = opts?.expectedEpoch;
    this.signal = opts?.signal;
    this.overwriteExistingLocks = opts?.overwriteExistingLocks === true;
    this.isConcurrentlyLocked = opts?.isConcurrentlyLocked;
    this.buildCheckpointForTx = opts?.buildCheckpointForTx;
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

  /** Number of Dexie transactions that have committed successfully. */
  get transactionCount(): number {
    return this.committedTransactions;
  }

  enqueue(batch: WriteBehindBatch): void {
    if (this.aborted || this.signal?.aborted === true) return;
    this.buffer.set(batch.email.id, batch);
    if (this.buffer.size >= this.flushBatchSize) {
      this.clearTimer();
      void this.flush().catch(() => undefined);
      return;
    }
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
    return this.flush();
  }

  /**
   * Persist emails finalized before a soft (signal-only) abort. Hard interrupts
   * (runEpoch changes) still discard the buffer, preserving the zero-dirty-write fence.
   */
  flushFinal(): Promise<number> {
    if (this.aborted) return Promise.resolve(0);
    if (this.expectedEpoch !== undefined && getRunEpoch() !== this.expectedEpoch) {
      this.discard();
      return Promise.resolve(0);
    }
    if (this.buffer.size === 0) return Promise.resolve(0);
    const run = this.tail.then(() => this.flushBuffer(true));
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

  private async flushBuffer(ignoreSignal = false): Promise<number> {
    if (this.buffer.size === 0 || this.aborted) return 0;
    if (this.isAbortRequested(ignoreSignal)) {
      this.discard();
      return 0;
    }
    const pending = [...this.buffer.values()];
    this.buffer.clear();
    const settled = new Set<string>();
    const committed: string[] = [];
    const chunkSize = Math.max(DEFAULT_FLUSH_BATCH_SIZE, this.flushBatchSize);
    try {
      if (this.beforeFlushCommit !== undefined && pending.length > 0) {
        await this.beforeFlushCommit(pending.map((batch) => batch.email.id));
      }
      const configRow = await this.store.config.get("active");
      const maxTags = configRow?.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL;
      for (let start = 0; start < pending.length; start += chunkSize) {
        if (this.isAbortRequested(ignoreSignal)) throw ABORTED_WRITE;
        const chunk = pending.slice(start, start + chunkSize);
        const result = await this.commitChunkWithRetry(chunk, maxTags, ignoreSignal);
        for (const id of result.handled) settled.add(id);
        if (result.committed.length > 0) {
          for (const id of result.committed) committed.push(id);
          if (this.onFlushed !== undefined) {
            try {
              this.onFlushed(result.committed);
            } catch {
              /* flushed hooks must never break a flush */
            }
          }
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
          if (settled.has(batch.email.id)) continue;
          if (!this.buffer.has(batch.email.id)) this.buffer.set(batch.email.id, batch);
        }
      }
      throw error;
    }
  }

  private async commitChunkWithRetry(
    chunk: readonly WriteBehindBatch[],
    maxTags: number,
    ignoreSignal: boolean,
  ): Promise<CommitChunkResult> {
    let lastError: unknown;
    for (let attempt = 0; attempt <= RETRY_DELAYS_MS.length; attempt += 1) {
      if (this.isAbortRequested(ignoreSignal)) throw ABORTED_WRITE;
      try {
        return await this.commitChunk(chunk, maxTags, ignoreSignal);
      } catch (error) {
        if (error === ABORTED_WRITE) throw error;
        if (!isTransientLockError(error) || this.isAbortRequested(ignoreSignal)) throw error;
        lastError = error;
        if (attempt >= RETRY_DELAYS_MS.length) break;
        await new Promise<void>((resolve) => setTimeout(resolve, RETRY_DELAYS_MS[attempt] ?? 140));
        if (this.isAbortRequested(ignoreSignal)) throw ABORTED_WRITE;
      }
    }
    throw lastError;
  }

  private async commitChunk(
    chunk: readonly WriteBehindBatch[],
    maxTags: number,
    ignoreSignal: boolean,
  ): Promise<CommitChunkResult> {
    const committed: string[] = [];
    const handled: string[] = [];
    await this.store.transaction(
      "rw",
      [this.store.emails, this.store.items, this.store.tombstones, this.store.repair_checkpoints],
      async () => {
        if (this.isAbortRequested(ignoreSignal)) throw ABORTED_WRITE;
        const batchIds = chunk.map((batch) => batch.email.id);
        const tombstoneRows = await this.store.tombstones.bulkGet(batchIds);
        const tombstoned = new Set<string>();
        tombstoneRows.forEach((row, index) => {
          if (row !== undefined) {
            const id = batchIds[index];
            if (id !== undefined) tombstoned.add(id);
          }
        });
        const candidateIds = batchIds.filter((id) => !tombstoned.has(id));
        const lockedInDb = new Set<string>();
        if (candidateIds.length > 0) {
          const currentItems = await this.store.items.where("emailId").anyOf(candidateIds).toArray();
          for (const item of currentItems) {
            if (item.ext["user_locked"] === true) lockedInDb.add(item.emailId);
          }
        }
        const emailsToPut: StoredEmail[] = [];
        const idsToPut: string[] = [];
        const sanitizedItemsToPut: ExtractedItem[] = [];
        for (const batch of chunk) {
          const id = batch.email.id;
          if (tombstoned.has(id)) { handled.push(id); continue; }
          const concurrentlyLocked = this.isConcurrentlyLocked?.(id) === true;
          const existingLocked = !this.overwriteExistingLocks && lockedInDb.has(id);
          if (concurrentlyLocked || existingLocked) { handled.push(id); continue; }
          const sanitized = sanitizeExtractedItemsForEmail(batch.items, undefined, maxTags);
          emailsToPut.push(batch.email);
          idsToPut.push(id);
          for (const item of sanitized) sanitizedItemsToPut.push(item);
          committed.push(id);
        }
        if (this.isAbortRequested(ignoreSignal)) throw ABORTED_WRITE;
        if (emailsToPut.length > 0) {
          const priorItems = await this.store.items.where("emailId").anyOf(idsToPut).toArray();
          const priorEmails = await this.store.emails.bulkGet(idsToPut);
          const ackEmailIds = new Set<string>();
          for (const item of priorItems) {
            if (item.radarAcknowledged === true) ackEmailIds.add(item.emailId);
          }
          for (const email of priorEmails) {
            if (email !== undefined && email.radarAcknowledged === true) ackEmailIds.add(email.id);
          }
          for (const email of emailsToPut) {
            if (email.radarAcknowledged === true) ackEmailIds.add(email.id);
          }
          const finalEmailsToPut = ackEmailIds.size === 0
            ? emailsToPut
            : emailsToPut.map((email) => ackEmailIds.has(email.id) && email.radarAcknowledged !== true
              ? { ...email, radarAcknowledged: true }
              : email);
          const finalItemsToPut = ackEmailIds.size === 0
            ? sanitizedItemsToPut
            : sanitizedItemsToPut.map((item) => ackEmailIds.has(item.emailId) && item.radarAcknowledged !== true
              ? { ...item, radarAcknowledged: true }
              : item);
          await this.store.emails.bulkPut(finalEmailsToPut);
          await this.store.items.where("emailId").anyOf(idsToPut).delete();
          if (finalItemsToPut.length > 0) await this.store.items.bulkPut(finalItemsToPut);
          const checkpointRecord = this.buildCheckpointForTx?.(idsToPut);
          if (checkpointRecord !== undefined && checkpointRecord !== null) {
            await this.store.repair_checkpoints.put(checkpointRecord);
          }
        }
        if (this.isAbortRequested(ignoreSignal)) throw ABORTED_WRITE;
      },
    );
    this.committedTransactions += 1;
    return { committed, handled };
  }

  private isStale(): boolean {
    if (this.signal?.aborted === true) return true;
    if (this.expectedEpoch !== undefined && getRunEpoch() !== this.expectedEpoch) return true;
    return false;
  }

  private isAbortRequested(ignoreSignal: boolean): boolean {
    if (this.aborted) return true;
    if (!ignoreSignal && this.signal?.aborted === true) return true;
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