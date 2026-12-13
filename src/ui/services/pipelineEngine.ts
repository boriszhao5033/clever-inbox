import { computeEmailId, computeDualRepairSignatures, computeUncoveredSyncWindows, getRunEpoch } from "../../index";
import type {
  CleverInboxStore, CoreEngineAPI, EmailCursor, EmailMeta, GenerateReportParams, LocaleCode, MailAccountInfo,
  MailAdapter, RawEmail, StoredEmail, SyncProgressEvent, SyncTimeInterval, DualRepairSignatures, ExtractedItem, FinalizingStage,
} from "../../index";
import {
  applyIgnoreGateToReportParams, applyPreQueueIgnoreGate, buildIgnoreContext, evictPipelineBridgeCache, finalizePipelineBatch, hasManualReprocessContext,
} from "./aiPipelineBridge";
import {
  awaitAdapterPersistence, awaitAllRawPersistence, backfillSingleEmailBody, evictStructuredCache, resolveStructured,
} from "./bodyBackfillService";
import { CURRENT_BODY_SCHEMA_VERSION, bodyStore, type StoredEmailBodyExt } from "./emailBodyStore";
import { invalidateEmailIndex } from "./emailLookupIndex";
import { getProjectsSnapshot } from "../state/projectStore";
import { getOverridesSnapshot } from "../state/manualOverrideStore";
import { evaluateIgnoreGate, type IgnoreGateContext } from "./ignoreGate";
import { buildStoredEmail } from "./pipelineSupport";
import { getEffectiveBootstrapGuidance } from "./promptPolicyStore";
import { noteRateGovernorItemsCompleted } from "./llmRateGovernor";

export const BOUNDED_PIPELINE_WINDOW_SIZE = 320;
export const PER_ACCOUNT_PREFETCH_CONCURRENCY = 5;
export const GLOBAL_PREFETCH_CONCURRENCY = 8;
export const FETCH_MICRO_BATCH_SIZE = 12;
export const FETCH_MICRO_BATCH_INTERVAL_MS = 350;
const PIPELINE_BATCH_ID = "pipeline";
const NEEDS_REFETCH_LOOKBACK_MS = 90 * 86_400_000;
const QUEUE_POLL_TIMEOUT_MS = 250;

interface PipelineEngineDeps {
  rawEngine: CoreEngineAPI;
  store: CleverInboxStore;
  adapter: MailAdapter;
  locale: LocaleCode;
}

interface SyncOptions {
  onProgress?: (event: SyncProgressEvent) => void;
  limitPerAccount?: number;
  onWindowCompleted?: (emailIds: readonly string[]) => Promise<void> | void;
}

interface ExtendedAdapter extends MailAdapter {
  getIncludedAccountIds?: () => readonly string[] | null;
  getMinTimestampFloor?: () => number;
  getAccountMinTimestamps?: () => Readonly<Record<string, number>>;
  getFolderWarningAccounts?: () => ReadonlySet<string>;
  setUncoveredWindows?: (map: ReadonlyMap<string, readonly SyncTimeInterval[]> | null) => void;
  getAbortSignal?: () => AbortSignal | undefined;
}

function isAbortLike(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.name === "AbortError" || candidate.name === "LLMAbortError" || candidate.code === "ABORT_ERR";
}
function collectProjectEmailIds(): ReadonlySet<string> {
  const ids = new Set<string>();
  for (const project of getProjectsSnapshot()) {
    const included = Array.isArray(project.includedEmailIds) ? project.includedEmailIds : [];
    const excluded = new Set(Array.isArray(project.excludedEmailIds) ? project.excludedEmailIds : []);
    for (const id of included) {
      if (!excluded.has(id)) ids.add(id);
    }
  }
  return ids;
}

async function readFinalizationSnapshot(
  store: CleverInboxStore,
  onFinalizingStage?: (stage: FinalizingStage | null) => void,
): Promise<{ emails: StoredEmail[]; items: ExtractedItem[] }> {
  onFinalizingStage?.("reconciling_chains");
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  const [emails, items] = await Promise.all([store.emails.toArray(), store.items.toArray()]);
  return { emails, items };
}

async function computeRepairSignatures(deps: PipelineEngineDeps): Promise<DualRepairSignatures> {
  const config = await deps.store.getConfig(deps.locale);
  const directives = await deps.store.getPromptDirectives();
  return computeDualRepairSignatures(config, directives, getEffectiveBootstrapGuidance(deps.locale));
}

async function collectResumableIds(store: CleverInboxStore, blockedIds: ReadonlySet<string>): Promise<string[]> {
  const rows = await store.emails.where("status").anyOf(["fetched", "tier1_done"]).toArray();
  return rows
    .filter((email) => !blockedIds.has(email.id) && email.needsBodyRefetch !== true && !email.isIgnored)
    .map((email) => email.id);
}

class AsyncBatchQueue<T> {
  private readonly items: T[] = [];
  private closed = false;
  private resolveAvailable: (() => void) | null = null;

  push(values: readonly T[]): void {
    if (values.length === 0) return;
    this.items.push(...values);
    this.wake();
  }

  close(): void {
    this.closed = true;
    this.wake();
  }

  private wake(): void {
    if (this.resolveAvailable === null) return;
    const resolve = this.resolveAvailable;
    this.resolveAvailable = null;
    resolve();
  }

  async take(timeoutMs: number): Promise<T[] | null> {
    return this.takeUpTo(Number.POSITIVE_INFINITY, timeoutMs);
  }

  async takeUpTo(maxItems: number, timeoutMs: number): Promise<T[] | null> {
    const limit = Number.isFinite(maxItems) ? Math.max(0, Math.floor(maxItems)) : Number.POSITIVE_INFINITY;
    if (this.items.length > 0) return this.items.splice(0, Math.min(limit, this.items.length));
    if (this.closed) return null;
    await new Promise<void>((resolve) => {
      this.resolveAvailable = resolve;
      setTimeout(() => {
        if (this.resolveAvailable === resolve) {
          this.resolveAvailable = null;
          resolve();
        }
      }, timeoutMs);
    });
    if (this.items.length > 0) return this.items.splice(0, Math.min(limit, this.items.length));
    if (this.closed) return null;
    return [];
  }
}

async function runAccountFairPool<T extends { accountId: string }>(
  items: readonly T[],
  perAccount: number,
  globalLimit: number,
  worker: (item: T) => Promise<void>,
  shouldStop: () => boolean,
): Promise<void> {
  if (items.length === 0) return;
  const pending = items.slice();
  const accountActive = new Map<string, number>();
  const safePerAccount = Math.max(1, perAccount);
  const safeGlobal = Math.max(1, globalLimit);
  let active = 0;
  let completed = 0;
  await new Promise<void>((resolve) => {
    const launch = (): void => {
      while (!shouldStop() && active < safeGlobal && pending.length > 0) {
        let pick = -1;
        for (let index = 0; index < pending.length; index += 1) {
          const candidate = pending[index];
          if (candidate === undefined) continue;
          if ((accountActive.get(candidate.accountId) ?? 0) < safePerAccount) { pick = index; break; }
        }
        if (pick < 0) break;
        const item = pending[pick];
        pending.splice(pick, 1);
        if (item === undefined) continue;
        active += 1;
        accountActive.set(item.accountId, (accountActive.get(item.accountId) ?? 0) + 1);
        void worker(item).catch(() => undefined).finally(() => {
          active -= 1;
          accountActive.set(item.accountId, (accountActive.get(item.accountId) ?? 1) - 1);
          completed += 1;
          if (completed >= items.length) { resolve(); return; }
          launch();
        });
      }
      if (active === 0 && (pending.length === 0 || shouldStop())) resolve();
    };
    launch();
  });
}
function buildBodyExt(
  emailId: string,
  raw: RawEmail,
  cleaned: ReturnType<typeof resolveStructured>,
): StoredEmailBodyExt {
  return {
    emailId,
    bodyHtml: raw.htmlBody,
    bodyPlain: raw.textBody,
    attachmentsMeta: [...raw.attachments],
    calendarEvent: raw.calendarEvent ?? null,
    forwardedMessages: [...(raw.forwardedMessages ?? [])],
    cidMap: { ...(raw.cidMap ?? {}) },
    ingestionStatus: raw.ingestionStatus ?? "ok",
    bodySchemaVersion: CURRENT_BODY_SCHEMA_VERSION,
    cleanViewMarkdown: cleaned.cleanMarkdown,
    telemetry: cleaned.telemetry,
    updatedAt: Date.now(),
  };
}

function buildScanCursors(
  uncoveredByAccount: ReadonlyMap<string, readonly SyncTimeInterval[]>,
  skipAfterTs: number,
): EmailCursor[] {
  if (uncoveredByAccount.size === 0) return [];
  const cursors: EmailCursor[] = [];
  for (const [accountId, windows] of uncoveredByAccount) {
    let minFrom = Number.POSITIVE_INFINITY;
    for (const win of windows) {
      if (Number.isFinite(win.fromTs) && win.fromTs < minFrom) minFrom = win.fromTs;
    }
    cursors.push({ accountId, lastTimestamp: Number.isFinite(minFrom) ? Math.max(0, Math.floor(minFrom)) : skipAfterTs });
  }
  return cursors;
}

interface RetryParams {
  syncStartedAt: number;
  requestedFromTs: number;
  blockedIds: ReadonlySet<string>;
  config: Awaited<ReturnType<CleverInboxStore["getConfig"]>>;
  ignoreCtx: IgnoreGateContext;
  scopedAccountSet: ReadonlySet<string> | null;
}

async function retryNeedsBodyRefetchEmails(
  deps: PipelineEngineDeps,
  params: RetryParams,
  repairEpoch: number,
): Promise<string[]> {
  const retryFloorTs = Math.max(0, Math.min(params.requestedFromTs, params.syncStartedAt - NEEDS_REFETCH_LOOKBACK_MS));
  const candidates = await deps.store.emails.where("receivedAt").aboveOrEqual(retryFloorTs)
    .filter((email) => email.needsBodyRefetch === true
      && !params.blockedIds.has(email.id)
      && (params.scopedAccountSet === null || params.scopedAccountSet.has(email.accountId)))
    .toArray();
  if (candidates.length === 0) return [];
  const ownerHandlesBody = typeof (deps.adapter as { awaitRawPersistence?: unknown }).awaitRawPersistence === "function";
  const upgraded: string[] = [];
  await runAccountFairPool(
    candidates,
    PER_ACCOUNT_PREFETCH_CONCURRENCY,
    GLOBAL_PREFETCH_CONCURRENCY,
    async (email) => {
      try {
        const raw = await deps.adapter.getRaw(email.platformMessageId ?? email.id);
        if (raw.needsBodyRefetch === true || raw.ingestionStatus === "partial_error") return;
        const scopedRaw: RawEmail = { ...raw, id: email.id };
        const fallbackText = [email.subject, email.sender].filter((part) => part.trim().length > 0).join("\n");
        const materialized: RawEmail = scopedRaw.textBody.trim().length > 0 || scopedRaw.htmlBody.trim().length > 0
          ? scopedRaw
          : { ...scopedRaw, textBody: fallbackText };
        const cleaned = resolveStructured(email.id, materialized, params.config.global.blocked_senders);
        const base = buildStoredEmail(email, email.id, materialized, cleaned, PIPELINE_BATCH_ID);
        const priorItems = await deps.store.items.where("emailId").equals(email.id).toArray();
        const radarAcknowledged = email.radarAcknowledged === true
          || priorItems.some((item) => item.radarAcknowledged === true);
        const decision = evaluateIgnoreGate(base, params.ignoreCtx);
        const upgradedEmail: StoredEmail = {
          ...base,
          status: "fetched",
          needsBodyRefetch: false,
          isIgnored: decision.ignored,
          errorCode: undefined,
          errorMsg: undefined,
          ...(radarAcknowledged ? { radarAcknowledged: true } : {}),
        };
        await deps.store.emails.put(upgradedEmail);
        if (!ownerHandlesBody) await bodyStore.bodies.put(buildBodyExt(email.id, materialized, cleaned));
        upgraded.push(email.id);
      } catch (error) {
        if (isAbortLike(error)) throw error;
      }
    },
    () => getRunEpoch() !== repairEpoch,
  );
  return upgraded;
}

export function createPipelineEngine(deps: PipelineEngineDeps): CoreEngineAPI {
  return {
    async syncNew(opts) {      const syncStartedAt = Date.now();
      await deps.store.initializeLegacySyncCoverageIfNeeded();
      const ignoreCtx = await buildIgnoreContext(deps.store);
      await applyPreQueueIgnoreGate(deps.store, undefined, false, { ignoreCtx });
      const config = await deps.store.getConfig(deps.locale);
      const blockedIds = await deps.store.getTombstoneIdSet();
      const dualSignatures = await computeRepairSignatures(deps);
      const repairSignature = dualSignatures.combined;
      const projectEmailIds = opts?.projectEmailIds ?? collectProjectEmailIds();
      const repairEpoch = getRunEpoch();
      const adapterExt = deps.adapter as ExtendedAdapter;
      const includedAccounts = adapterExt.getIncludedAccountIds?.() ?? null;
      const scopedAccountSet = includedAccounts === null ? null : new Set(includedAccounts);
      const globalFloorTs = Math.max(0, adapterExt.getMinTimestampFloor?.() ?? 0);
      const accountMinTsMap = adapterExt.getAccountMinTimestamps?.() ?? {};
      const requestedFromTs = globalFloorTs;

      const resumableInitial = await collectResumableIds(deps.store, blockedIds);
      const upgradedRefetchIds = await retryNeedsBodyRefetchEmails(deps, {
        syncStartedAt,
        requestedFromTs,
        blockedIds,
        config,
        ignoreCtx,
        scopedAccountSet,
      }, repairEpoch);
      const upgradedSet = new Set(upgradedRefetchIds);

      const accountIds = new Set<string>();
      if (includedAccounts !== null) {
        for (const accountId of includedAccounts) accountIds.add(accountId);
      }
      try {
        if (deps.adapter.listAccounts !== undefined) {
          for (const account of await deps.adapter.listAccounts()) {
            if (scopedAccountSet === null || scopedAccountSet.has(account.id)) accountIds.add(account.id);
          }
        }
      } catch { /* account discovery must never break a sync */ }
      try {
        for (const coverage of await deps.store.listSyncCoverage()) {
          if (scopedAccountSet === null || scopedAccountSet.has(coverage.accountId)) accountIds.add(coverage.accountId);
        }
        const rawAccountKeys = await deps.store.emails.orderBy("accountId").uniqueKeys();
        for (const rawKey of rawAccountKeys) {
          if (typeof rawKey !== "string" || rawKey.trim().length === 0) continue;
          if (scopedAccountSet === null || scopedAccountSet.has(rawKey)) accountIds.add(rawKey);
        }
      } catch { /* coverage and account-key discovery must never break a sync */ }

      const uncoveredByAccount = new Map<string, SyncTimeInterval[]>();
      for (const accountId of accountIds) {
        const cov = await deps.store.getSyncCoverage(accountId);
        const accReqFrom = Math.max(requestedFromTs, accountMinTsMap[accountId] ?? 0);
        uncoveredByAccount.set(accountId, computeUncoveredSyncWindows(accReqFrom, syncStartedAt, cov?.intervals ?? []));
      }
      if (uncoveredByAccount.size > 0) adapterExt.setUncoveredWindows?.(uncoveredByAccount);

      const scanCursors = buildScanCursors(uncoveredByAccount, syncStartedAt + 1);
      const skipScan = uncoveredByAccount.size > 0
        && [...uncoveredByAccount.values()].every((windows) => windows.length === 0);
      const rawMetas = skipScan
        ? []
        : await deps.adapter.listNew(scanCursors, opts?.limitPerAccount);
      const existingIds = new Set((await deps.store.emails.toCollection().primaryKeys()).map(String));
      const metas = rawMetas
        .filter((meta) => !existingIds.has(meta.id) && !blockedIds.has(meta.id))
        .sort((left, right) => right.receivedAt - left.receivedAt);

      const resumableIds = resumableInitial.filter((id) => !upgradedSet.has(id));
      const fetchTotal = metas.length;
      const totalWork = metas.length + resumableIds.length + upgradedRefetchIds.length;

      const winMetasByAccount = new Map<string, Array<{ window: SyncTimeInterval; metas: EmailMeta[] }>>();
      for (const [accountId, windows] of uncoveredByAccount) {
        winMetasByAccount.set(accountId, windows.map((window) => ({ window, metas: [] })));
      }
      for (const meta of metas) {
        const entries = winMetasByAccount.get(meta.accountId);
        if (entries === undefined) continue;
        for (const entry of entries) {
          if (meta.receivedAt >= entry.window.fromTs && meta.receivedAt <= entry.window.toTs) {
            entry.metas.push(meta);
            break;
          }
        }
      }

      let processed = 0;
      let failed = 0;
      let lastBatchId = PIPELINE_BATCH_ID;
      let rawEngineCalls = 0;
      let internalAborted = false;
      const persistedIds = new Set<string>();
      const progressState = { fetchedCount: 0, cleanedCount: 0 };
      const ownerHandlesBody = typeof (deps.adapter as { awaitRawPersistence?: unknown }).awaitRawPersistence === "function";
      const shouldStop = (): boolean => internalAborted
        || getRunEpoch() !== repairEpoch
        || adapterExt.getAbortSignal?.()?.aborted === true;

      const emitProgress = (phase: SyncProgressEvent["phase"], completed: number): void => {
        opts?.onProgress?.({
          batchId: lastBatchId,
          phase,
          completed,
          total: totalWork,
          fetchedCount: progressState.fetchedCount,
          fetchTotal,
          cleanedCount: progressState.cleanedCount,
        });
      };

      const runScoped = async (scopedIds: readonly string[], offset: number, total: number): Promise<boolean> => {
        rawEngineCalls += 1;
        const result = await deps.rawEngine.syncNew({
          repairSignature,
          dualSignatures,
          projectEmailIds,
          scopedEmailIds: [...scopedIds],
          onProgress: opts?.onProgress === undefined ? undefined : (event) => {
            const completed = offset + event.completed;
            progressState.cleanedCount = Math.max(progressState.cleanedCount, completed);
            opts.onProgress?.({
              ...event,
              completed,
              total,
              fetchedCount: progressState.fetchedCount,
              fetchTotal,
              cleanedCount: progressState.cleanedCount,
            });
          },
          onWindowCompleted: async (emailIds) => {
            await finalizePipelineBatch(deps.store, deps.locale, emailIds, undefined, { skipReconcile: true, repairSignature, dualSignatures });
            await opts?.onWindowCompleted?.(emailIds);
          },
          onItemsCompleted: (count) => noteRateGovernorItemsCompleted(count),
        });
        lastBatchId = result.batchId;
        processed += result.processedCount;
        failed += result.failedCount;
        return result.aborted === true;
      };

      const queue = new AsyncBatchQueue<string>();
      const receivedAtById = new Map<string, number>();
      let pendingStored: StoredEmail[] = [];
      let pendingBodies: StoredEmailBodyExt[] = [];
      let pendingDegraded: ExtractedItem[] = [];
      let flushChain: Promise<void> = Promise.resolve();
      let flushTimer: ReturnType<typeof setTimeout> | null = null;

      const flushBuffer = async (): Promise<void> => {
        const stored = pendingStored;
        const bodies = pendingBodies;
        const degraded = pendingDegraded;
        pendingStored = [];
        pendingBodies = [];
        pendingDegraded = [];
        if (stored.length === 0 && degraded.length === 0) return;
        if (stored.length > 0) await deps.store.emails.bulkPut(stored);
        if (bodies.length > 0 && !ownerHandlesBody) await bodyStore.bodies.bulkPut(bodies);
        if (degraded.length > 0) await deps.store.items.bulkPut(degraded);
        for (const email of stored) {
          persistedIds.add(email.id);
          receivedAtById.set(email.id, email.receivedAt);
        }
        progressState.fetchedCount += stored.length;
        const readyIds = [...stored]
          .sort((left, right) => right.receivedAt - left.receivedAt)
          .filter((email) => !email.isIgnored && email.needsBodyRefetch !== true)
          .map((email) => email.id);
        if (readyIds.length > 0) queue.push(readyIds);
        emitProgress("fetching", progressState.cleanedCount);
      };

      const scheduleFlush = (): Promise<void> => {
        flushChain = flushChain.then(flushBuffer, flushBuffer);
        return flushChain;
      };

      const maybeFlush = async (): Promise<void> => {
        if (pendingStored.length >= FETCH_MICRO_BATCH_SIZE) {
          if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
          await scheduleFlush();
          return;
        }
        if (flushTimer !== null) return;
        flushTimer = setTimeout(() => {
          flushTimer = null;
          void scheduleFlush();
        }, FETCH_MICRO_BATCH_INTERVAL_MS);
      };      const processMeta = async (meta: EmailMeta): Promise<void> => {
        if (shouldStop()) return;
        const emailId = await computeEmailId(meta);
        receivedAtById.set(emailId, meta.receivedAt);
        if (blockedIds.has(emailId) || persistedIds.has(emailId) || existingIds.has(emailId)) return;
        let raw: RawEmail;
        try {
          raw = await deps.adapter.getRaw(meta.platformMessageId ?? meta.id);
        } catch (error) {
          if (isAbortLike(error)) { internalAborted = true; return; }
          console.warn("[CleverInbox][pipeline] skipping unreadable email:", emailId, error instanceof Error ? error.message : String(error));
          return;
        }
        await awaitAdapterPersistence(deps.adapter, emailId, raw.id);
        const merged: RawEmail = { ...raw, ...meta, id: emailId };
        if (raw.needsBodyRefetch === true) {
          const fallbackText = [meta.subject, meta.sender].filter((part) => part.trim().length > 0).join("\n");
          const degradedRaw: RawEmail = {
            ...merged,
            textBody: merged.textBody.trim().length > 0 ? merged.textBody : fallbackText,
            ingestionStatus: "partial_error",
            needsBodyRefetch: true,
          };
          const cleaned = resolveStructured(emailId, degradedRaw, config.global.blocked_senders);
          const base = buildStoredEmail(meta, emailId, degradedRaw, cleaned, PIPELINE_BATCH_ID);
          const decision = evaluateIgnoreGate(base, ignoreCtx);
          const degraded: StoredEmail = {
            ...base,
            status: "tier1_done",
            needsBodyRefetch: true,
            isIgnored: decision.ignored,
          };
          pendingStored.push(degraded);
          pendingDegraded.push({
            id: `${emailId}::degraded`,
            emailId,
            ruleId: null,
            syncBatchId: PIPELINE_BATCH_ID,
            receivedAt: meta.receivedAt,
            title: meta.subject || "(No subject)",
            summary: cleaned.cleanMarkdown.trim().length > 0 ? cleaned.cleanMarkdown : meta.subject,
            reason: "",
            importanceScore: 3,
            deadline: null,
            actionUrl: null,
            fields: {},
            verifyMap: {},
            isIgnored: decision.ignored,
            ext: { needsBodyRefetch: true },
          });
          if (!ownerHandlesBody) pendingBodies.push(buildBodyExt(emailId, degradedRaw, cleaned));
          await maybeFlush();
          return;
        }
        const cleaned = resolveStructured(emailId, merged, config.global.blocked_senders);
        const base = buildStoredEmail(meta, emailId, merged, cleaned, PIPELINE_BATCH_ID);
        const decision = evaluateIgnoreGate(base, ignoreCtx);
        const stored: StoredEmail = decision.ignored
          ? { ...base, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined }
          : base;
        pendingStored.push(stored);
        if (!ownerHandlesBody) pendingBodies.push(buildBodyExt(emailId, merged, cleaned));
        await maybeFlush();
      };

      const producer = async (): Promise<void> => {
        try {
          await runAccountFairPool(
            metas,
            PER_ACCOUNT_PREFETCH_CONCURRENCY,
            GLOBAL_PREFETCH_CONCURRENCY,
            processMeta,
            shouldStop,
          );
        } finally {
          if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
          await scheduleFlush();
          queue.close();
        }
      };

      const sortNewestFirst = (ids: readonly string[]): string[] => [...ids].sort(
        (left, right) => (receivedAtById.get(right) ?? 0) - (receivedAtById.get(left) ?? 0),
      );

      const consumer = async (): Promise<void> => {
        try {
          let offset = 0;
          const initial = [...upgradedRefetchIds, ...resumableIds];
          for (let index = 0; index < initial.length; index += BOUNDED_PIPELINE_WINDOW_SIZE) {
            if (internalAborted || shouldStop()) { internalAborted = true; queue.close(); return; }
            const chunk = initial.slice(index, index + BOUNDED_PIPELINE_WINDOW_SIZE);
            const aborted = await runScoped(chunk, offset, totalWork);
            offset += chunk.length;
            evictStructuredCache(chunk);
            evictPipelineBridgeCache(chunk);
            if (aborted) { internalAborted = true; queue.close(); return; }
          }
          let firstFetchWindow = initial.length === 0 && fetchTotal > 0;
          const hotCoalesceTarget = firstFetchWindow ? Math.min(24, fetchTotal) : 0;
          for (;;) {
            if (internalAborted || shouldStop()) { internalAborted = true; queue.close(); return; }
            const taken = firstFetchWindow
              ? await queue.takeUpTo(hotCoalesceTarget, QUEUE_POLL_TIMEOUT_MS)
              : await queue.take(QUEUE_POLL_TIMEOUT_MS);
            if (taken === null) break;
            if (taken.length === 0) continue;
            let batch = taken;
            if (firstFetchWindow) {
              firstFetchWindow = false;
              if (batch.length < hotCoalesceTarget) {
                const deadline = Date.now() + FETCH_MICRO_BATCH_INTERVAL_MS;
                while (batch.length < hotCoalesceTarget) {
                  const remaining = deadline - Date.now();
                  if (remaining <= 0) break;
                  const more = await queue.takeUpTo(hotCoalesceTarget - batch.length, remaining);
                  if (more === null || more.length === 0) break;
                  batch = batch.concat(more);
                }
              }
            }
            const sortedBatch = sortNewestFirst(batch);
            const aborted = await runScoped(sortedBatch, offset, totalWork);
            offset += sortedBatch.length;
            evictStructuredCache(sortedBatch);
            evictPipelineBridgeCache(sortedBatch);
            if (aborted) { internalAborted = true; queue.close(); return; }
          }
        } catch (error) {
          internalAborted = true;
          queue.close();
          throw error;
        }
      };
      const commitCoverage = async (aborted: boolean): Promise<void> => {
        if (opts?.limitPerAccount !== undefined) return;
        const warnAccounts = adapterExt.getFolderWarningAccounts?.() ?? new Set<string>();
        for (const [accountId, entries] of winMetasByAccount) {
          if (warnAccounts.has(accountId)) continue;
          const toMerge: SyncTimeInterval[] = [];
          for (const entry of entries) {
            const win = entry.window;
            if (entry.metas.length === 0) {
              if (!aborted) toMerge.push({ fromTs: win.fromTs, toTs: win.toTs });
              continue;
            }
            const allPersisted = entry.metas.every((meta) => persistedIds.has(meta.id));
            if (allPersisted) {
              toMerge.push({ fromTs: win.fromTs, toTs: win.toTs });
              continue;
            }
            const sortedDesc = [...entry.metas].sort((left, right) => right.receivedAt - left.receivedAt);
            const firstUnfetched = sortedDesc.find((meta) => !persistedIds.has(meta.id));
            if (firstUnfetched === undefined) {
              toMerge.push({ fromTs: win.fromTs, toTs: win.toTs });
              continue;
            }
            const prefixFrom = firstUnfetched.receivedAt + 1;
            if (prefixFrom <= win.toTs) toMerge.push({ fromTs: prefixFrom, toTs: win.toTs });
          }
          if (toMerge.length > 0) await deps.store.mergeAccountSyncCoverage(accountId, toMerge, syncStartedAt);
        }
      };

      let thrown: unknown = null;
      try {
        if (totalWork === 0) {
          await runScoped([], 0, 0);
          await commitCoverage(false);
        } else {
          try {
            await Promise.all([producer(), consumer()]);
          } catch (error) {
            thrown = error;
          }
          await flushChain;
          await awaitAllRawPersistence(deps.adapter);
          await commitCoverage(internalAborted || thrown !== null);
          if (thrown !== null) throw thrown;
          const remainingResumable = await collectResumableIds(deps.store, blockedIds);
          const targetIds = [...new Set([...persistedIds, ...resumableIds, ...upgradedRefetchIds, ...remainingResumable])];
          const snapshot = await readFinalizationSnapshot(deps.store, opts?.onFinalizingStage);
          try {
            await finalizePipelineBatch(deps.store, deps.locale, targetIds, undefined, {
              repairSignature,
              dualSignatures,
              preloadedEmails: snapshot.emails,
              preloadedItems: snapshot.items,
              onFinalizingStage: opts?.onFinalizingStage,
              runTagCleanup: true,
              overridesMap: getOverridesSnapshot(),
              onHeartbeat: opts?.onHeartbeat,
            });
          } finally {
            opts?.onFinalizingStage?.(null);
          }
          void rawEngineCalls;
        }
        return { batchId: lastBatchId, processedCount: processed, failedCount: failed, ...(internalAborted ? { aborted: true } : {}) };
      } catch (error) {
        if (isAbortLike(error)) {
          await flushChain.catch(() => undefined);
          await awaitAllRawPersistence(deps.adapter).catch(() => undefined);
          await commitCoverage(true).catch(() => undefined);
          return { batchId: lastBatchId, processedCount: processed, failedCount: failed, aborted: true };
        }
        throw error;
      } finally {
        adapterExt.setUncoveredWindows?.(null);
        invalidateEmailIndex(deps.store);
      }
    },
    async rerunAI(emailIds, opts) {
      const expectedEpoch = opts?.expectedEpoch ?? getRunEpoch();
      const allowSingleManual = emailIds.length > 0 && emailIds.every((id) => hasManualReprocessContext(id));
      const ignoreCtx = await buildIgnoreContext(deps.store);
      const gate = await applyPreQueueIgnoreGate(deps.store, emailIds, allowSingleManual, {
        ignoreCtx,
        signal: opts?.signal,
        expectedEpoch,
        onHeartbeat: opts?.onHeartbeat,
      });
      const dualSignatures = await computeRepairSignatures(deps);
      const repairSignature = dualSignatures.combined;
      const onProgressCallback = opts?.onProgress;
      const rerunOpts = {
        ...opts,
        projectEmailIds: opts?.projectEmailIds ?? collectProjectEmailIds(),
        repairSignature,
        dualSignatures,
        expectedEpoch,
        onItemsCompleted: (count: number) => noteRateGovernorItemsCompleted(count),
      };
      const allowedIds = gate.allowedIds;
      const totalAllowed = allowedIds.length;
      const windowCount = Math.max(1, Math.ceil(totalAllowed / BOUNDED_PIPELINE_WINDOW_SIZE));
      let processedCount = 0;
      let failedCount = 0;
      let lastBatchId = "rerun";
      let aborted = false;
      const committedEmailIds: string[] = [];
      const seenCommitted = new Set<string>();
      for (let windowIndex = 0; windowIndex < windowCount; windowIndex += 1) {
        const windowStart = windowIndex * BOUNDED_PIPELINE_WINDOW_SIZE;
        const windowIds = allowedIds.slice(windowStart, windowStart + BOUNDED_PIPELINE_WINDOW_SIZE);
        const completedOffset = windowStart;
        const windowOpts = {
          ...rerunOpts,
          onProgress: onProgressCallback === undefined ? undefined : (event: SyncProgressEvent): void => {
            onProgressCallback({ ...event, completed: completedOffset + event.completed, total: totalAllowed });
          },
        };
        const result = await deps.rawEngine.rerunAI(windowIds, windowOpts);
        lastBatchId = result.batchId;
        processedCount += result.processedCount;
        failedCount += result.failedCount;
        if (result.committedEmailIds !== undefined) {
          for (const id of result.committedEmailIds) {
            if (seenCommitted.has(id)) continue;
            seenCommitted.add(id);
            committedEmailIds.push(id);
          }
        }
        evictStructuredCache(windowIds);
        evictPipelineBridgeCache(windowIds);
        if (result.aborted === true || getRunEpoch() !== expectedEpoch) { aborted = true; break; }
      }
      const aggregated = {
        batchId: lastBatchId,
        processedCount,
        failedCount,
        committedEmailIds,
        ...(aborted ? { aborted: true } : {}),
      };
      if (aborted) return aggregated;
      if (opts?.skipReconcile === true) {
        await finalizePipelineBatch(deps.store, deps.locale, allowedIds, opts?.signal, {
          skipReconcile: true,
          expectedEpoch,
          repairSignature,
          dualSignatures,
          onHeartbeat: opts?.onHeartbeat,
        });
        return aggregated;
      }
      const snapshot = await readFinalizationSnapshot(deps.store, opts?.onFinalizingStage);
      try {
        await finalizePipelineBatch(deps.store, deps.locale, allowedIds, opts?.signal, {
          expectedEpoch,
          repairSignature,
          dualSignatures,
          onHeartbeat: opts?.onHeartbeat,
          preloadedEmails: snapshot.emails,
          preloadedItems: snapshot.items,
          onFinalizingStage: opts?.onFinalizingStage,
          runTagCleanup: true,
          overridesMap: getOverridesSnapshot(),
        });
      } finally {
        opts?.onFinalizingStage?.(null);
      }
      return aggregated;
    },
    async generateReport(params: GenerateReportParams) {
      return deps.rawEngine.generateReport(await applyIgnoreGateToReportParams(deps.store, params));
    },
    setIgnored: (target, ignored) => deps.rawEngine.setIgnored(target, ignored),
    exportData: (params) => deps.rawEngine.exportData(params),
    applyPatch: (patchJson, selectedOpIndices) => deps.rawEngine.applyPatch(patchJson, selectedOpIndices),
  };
}