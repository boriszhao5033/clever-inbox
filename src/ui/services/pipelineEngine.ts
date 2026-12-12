import { computeEmailId, computeDualRepairSignatures, getRunEpoch } from "../../index";
import type {
  CleverInboxStore, CoreEngineAPI, EmailMeta, GenerateReportParams, LocaleCode, MailAdapter, RawEmail,
  StoredEmail, SyncProgressEvent, DualRepairSignatures, ExtractedItem, FinalizingStage,
} from "../../index";
import {
  applyIgnoreGateToReportParams, applyPreQueueIgnoreGate, buildIgnoreContext, evictPipelineBridgeCache, finalizePipelineBatch, hasManualReprocessContext,
} from "./aiPipelineBridge";
import {
  awaitAdapterPersistence, awaitAllRawPersistence, backfillSingleEmailBody, evictStructuredCache, resolveStructured,
} from "./bodyBackfillService";
import { invalidateEmailIndex } from "./emailLookupIndex";
import { getProjectsSnapshot } from "../state/projectStore";
import { getOverridesSnapshot } from "../state/manualOverrideStore";
import { evaluateIgnoreGate, type IgnoreGateContext } from "./ignoreGate";
import { buildStoredEmail } from "./pipelineSupport";
import { getEffectiveBootstrapGuidance } from "./promptPolicyStore";
import { noteRateGovernorItemsCompleted } from "./llmRateGovernor";

const MAX_PARTIAL_RETRY = 20;
export const BOUNDED_PIPELINE_WINDOW_SIZE = 320;
const FIRST_PREFETCH_WINDOW = 24;
const STEADY_PREFETCH_WINDOW = BOUNDED_PIPELINE_WINDOW_SIZE;
const PREFETCH_CONCURRENCY = 20;

function buildPrefetchWaveSizes(total: number): number[] {
  if (total <= 0) return [];
  const sizes: number[] = [];
  let remaining = total;
  sizes.push(Math.min(FIRST_PREFETCH_WINDOW, remaining));
  remaining -= FIRST_PREFETCH_WINDOW;
  while (remaining > 0) {
    sizes.push(Math.min(STEADY_PREFETCH_WINDOW, remaining));
    remaining -= STEADY_PREFETCH_WINDOW;
  }
  return sizes;
}

async function runPrefetchPool<T>(items: readonly T[], limit: number, worker: (item: T) => Promise<void>): Promise<void> {
  if (items.length === 0) return;
  const width = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runners = Array.from({ length: width }, async () => {
    while (cursor < items.length) {
      const item = items[cursor];
      cursor += 1;
      if (item !== undefined) await worker(item);
    }
  });
  await Promise.all(runners);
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

function isAbortLike(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.name === "AbortError" || candidate.name === "LLMAbortError" || candidate.code === "ABORT_ERR";
}

async function ingestMetaWave(
  deps: PipelineEngineDeps,
  wave: readonly EmailMeta[],
  blockedIds: ReadonlySet<string>,
  config: Awaited<ReturnType<CleverInboxStore["getConfig"]>>,
  ignoreCtx: IgnoreGateContext,
): Promise<string[]> {
  const storedEmails: StoredEmail[] = [];
  const ids: string[] = [];
  await runPrefetchPool(wave, PREFETCH_CONCURRENCY, async (meta) => {
    const emailId = await computeEmailId(meta);
    ids.push(emailId);
    if (blockedIds.has(emailId)) return;
    const existing = await deps.store.emails.get(emailId);
    if (existing !== undefined && existing.errorCode !== "PartialFetchError") return;
    let raw: RawEmail | null = null;
    try {
      raw = await deps.adapter.getRaw(meta.platformMessageId ?? meta.id);
    } catch (error) {
      if (isAbortLike(error)) throw error;
      raw = null;
    }
    if (raw === null) return;
    await awaitAdapterPersistence(deps.adapter, emailId, raw.id);
    const merged: RawEmail = { ...raw, ...meta, id: emailId };
    const cleaned = resolveStructured(emailId, merged, config.global.blocked_senders);
    const stored = buildStoredEmail(meta, emailId, merged, cleaned, "pre");
    const decision = evaluateIgnoreGate(stored, ignoreCtx);
    const email: StoredEmail = decision.ignored
      ? { ...stored, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined }
      : stored;
    storedEmails.push(email);
  });
  if (storedEmails.length > 0) await deps.store.emails.bulkPut(storedEmails);
  return ids;
}

async function retryPartialEmails(deps: PipelineEngineDeps): Promise<string[]> {
  const emails = await deps.store.emails.toArray();
  const blockedIds = await deps.store.getTombstoneIdSet();
  const partials = emails
    .filter((email) => email.errorCode === "PartialFetchError" && !blockedIds.has(email.id))
    .slice(0, MAX_PARTIAL_RETRY);
  const retriedIds: string[] = [];
  for (const email of partials) {
    try {
      const ok = await backfillSingleEmailBody({ store: deps.store, adapter: deps.adapter }, email.id);
      if (ok) retriedIds.push(email.id);
    } catch (error) {
      if (isAbortLike(error)) throw error;
    }
  }
  if (retriedIds.length > 0) invalidateEmailIndex(deps.store);
  return retriedIds;
}

async function computeRepairSignatures(deps: PipelineEngineDeps): Promise<DualRepairSignatures> {
  const config = await deps.store.getConfig(deps.locale);
  const directives = await deps.store.getPromptDirectives();
  return computeDualRepairSignatures(config, directives, getEffectiveBootstrapGuidance(deps.locale));
}

async function collectResumableIds(store: CleverInboxStore, blockedIds: ReadonlySet<string>): Promise<string[]> {
  return (await store.emails.toArray())
    .filter((email) => (email.status === "fetched" || email.status === "tier1_done")
      && !email.isIgnored && email.errorCode === undefined && !blockedIds.has(email.id))
    .map((email) => email.id);
}

export function createPipelineEngine(deps: PipelineEngineDeps): CoreEngineAPI {
  return {
    async syncNew(opts) {
      const ignoreCtx = await buildIgnoreContext(deps.store);
      await applyPreQueueIgnoreGate(deps.store, undefined, false, { ignoreCtx });
      const config = await deps.store.getConfig(deps.locale);
      const blockedIds = await deps.store.getTombstoneIdSet();
      const dualSignatures = await computeRepairSignatures(deps);
      const repairSignature = dualSignatures.combined;
      const startingCursors = await deps.store.listAccountCursors();
      const startingTimestampByAccount = new Map<string, number>();
      for (const cursor of startingCursors) {
        const previous = startingTimestampByAccount.get(cursor.accountId);
        if (previous === undefined || cursor.lastTimestamp > previous) startingTimestampByAccount.set(cursor.accountId, cursor.lastTimestamp);
      }
      const { cursors } = await deps.store.getEffectiveSyncCursors();
      const metas = [...await deps.adapter.listNew(cursors, opts?.limitPerAccount)].sort((left, right) => right.receivedAt - left.receivedAt);
      const resumableIds = await collectResumableIds(deps.store, blockedIds);
      const total = metas.length + resumableIds.length;
      const resumableQueue = [...resumableIds];
      const allTargetIds = new Set<string>();
      const projectEmailIds = opts?.projectEmailIds ?? collectProjectEmailIds();
      let done = 0;
      let processed = 0;
      let failed = 0;
      let progressDone = 0;
      let lastBatchId = "pipeline";
      let rawEngineCalls = 0;

      const runScoped = async (scopedIds: readonly string[], offset: number, scopedTotal: number): Promise<boolean> => {
        rawEngineCalls += 1;
        const result = await deps.rawEngine.syncNew({
          repairSignature,
          dualSignatures,
          projectEmailIds,
          scopedEmailIds: scopedIds,
          onProgress: opts?.onProgress === undefined ? undefined : (event) => {
            opts.onProgress?.({ ...event, completed: offset + event.completed, total: scopedTotal });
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

      const runBoundedWindows = async (source: readonly string[]): Promise<boolean> => {
        for (let windowStart = 0; windowStart < source.length; windowStart += BOUNDED_PIPELINE_WINDOW_SIZE) {
          const windowIds = source.slice(windowStart, windowStart + BOUNDED_PIPELINE_WINDOW_SIZE);
          if (windowIds.length === 0) continue;
          const windowAborted = await runScoped(windowIds, progressDone, total);
          progressDone += windowIds.length;
          evictStructuredCache(windowIds);
          evictPipelineBridgeCache(windowIds);
          if (windowAborted) return true;
        }
        return false;
      };

      let aborted = false;
      try {
        for (const size of buildPrefetchWaveSizes(metas.length)) {
          const wave = metas.slice(done, done + size);
          const waveIds = await ingestMetaWave(deps, wave, blockedIds, config, ignoreCtx);
          for (const id of waveIds) allTargetIds.add(id);
          const windowSource = [...waveIds, ...resumableQueue.splice(0, resumableQueue.length)];
          const windowAborted = await runBoundedWindows(windowSource);
          done += wave.length;
          if (windowAborted) { aborted = true; break; }
        }
      } catch (error) {
        if (isAbortLike(error)) {
          await recordRewind(deps.store, metas.slice(done), startingTimestampByAccount);
        }
        throw error;
      }
      if (aborted) {
        await recordRewind(deps.store, metas.slice(done), startingTimestampByAccount);
        await awaitAllRawPersistence(deps.adapter);
        invalidateEmailIndex(deps.store);
        return { batchId: lastBatchId, processedCount: processed, failedCount: failed, aborted: true };
      }
      const stillResumable = await collectResumableIds(deps.store, blockedIds);
      if (stillResumable.length > 0) {
        try {
          for (let windowStart = 0; windowStart < stillResumable.length; windowStart += BOUNDED_PIPELINE_WINDOW_SIZE) {
            const windowIds = stillResumable.slice(windowStart, windowStart + BOUNDED_PIPELINE_WINDOW_SIZE);
            await runScoped(windowIds, windowStart, stillResumable.length);
            evictStructuredCache(windowIds);
            evictPipelineBridgeCache(windowIds);
          }
        } catch (error) {
          if (isAbortLike(error)) await recordRewind(deps.store, metas.slice(done), startingTimestampByAccount);
          throw error;
        }
        for (const id of stillResumable) allTargetIds.add(id);
      }
      await awaitAllRawPersistence(deps.adapter);
      if (rawEngineCalls === 0) await runScoped([], 0, total);
      const remainingResumable = await collectResumableIds(deps.store, blockedIds);
      const targetIds = [...new Set([...allTargetIds, ...remainingResumable])];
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
      invalidateEmailIndex(deps.store);
      return { batchId: lastBatchId, processedCount: processed, failedCount: failed };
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

async function recordRewind(
  store: CleverInboxStore,
  remainingMetas: readonly EmailMeta[],
  startingTimestampByAccount: ReadonlyMap<string, number>,
): Promise<void> {
  const uningestedAccounts = new Set<string>();
  for (const meta of remainingMetas) uningestedAccounts.add(meta.accountId);
  for (const accountId of uningestedAccounts) {
    await store.recordSyncRewind(accountId, startingTimestampByAccount.get(accountId) ?? 0);
  }
}