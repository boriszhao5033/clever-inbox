import { computeEmailId } from "../../index";
import type {
  CleverInboxStore, CoreEngineAPI, GenerateReportParams, LocaleCode, MailAdapter, RawEmail,
  StoredEmail, SyncProgressEvent,
} from "../../index";
import {
  applyIgnoreGateToReportParams, applyPreQueueIgnoreGate, buildIgnoreContext, finalizePipelineBatch, hasManualReprocessContext,
} from "./aiPipelineBridge";
import { awaitAdapterPersistence, awaitAllRawPersistence, backfillSingleEmailBody, resolveStructured } from "./bodyBackfillService";
import { invalidateEmailIndex } from "./emailLookupIndex";
import { getProjectsSnapshot } from "../state/projectStore";
import { evaluateIgnoreGate } from "./ignoreGate";
import { buildStoredEmail } from "./pipelineSupport";

const MAX_PARTIAL_RETRY = 20;
const FIRST_PREFETCH_WINDOW = 24;
const STEADY_PREFETCH_WINDOW = 108;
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

interface PipelineEngineDeps {
  rawEngine: CoreEngineAPI;
  store: CleverInboxStore;
  adapter: MailAdapter;
  locale: LocaleCode;
}

interface SyncOptions {
  onProgress?: (event: SyncProgressEvent) => void;
  limitPerAccount?: number;
}

function isAbortLike(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

async function preingestNewEmails(deps: PipelineEngineDeps, opts?: SyncOptions): Promise<string[]> {
  const config = await deps.store.getConfig(deps.locale);
  const blockedIds = await deps.store.getTombstoneIdSet();
  const ctx = await buildIgnoreContext(deps.store);
  const startingCursors = await deps.store.listAccountCursors();
  const startingTimestampByAccount = new Map<string, number>();
  for (const cursor of startingCursors) {
    const previous = startingTimestampByAccount.get(cursor.accountId);
    if (previous === undefined || cursor.lastTimestamp > previous) startingTimestampByAccount.set(cursor.accountId, cursor.lastTimestamp);
  }
  const { cursors } = await deps.store.getEffectiveSyncCursors();
  const metas = [...await deps.adapter.listNew(cursors, opts?.limitPerAccount)].sort((left, right) => right.receivedAt - left.receivedAt);
  const processedIds: string[] = [];
  let done = 0;
  const total = metas.length;
  opts?.onProgress?.({ batchId: "pre", phase: "fetching", completed: 0, total });
  try {
    for (const size of buildPrefetchWaveSizes(total)) {
      const wave = metas.slice(done, done + size);
      const storedEmails: StoredEmail[] = [];
      await runPrefetchPool(wave, PREFETCH_CONCURRENCY, async (meta) => {
        const emailId = await computeEmailId(meta);
        if (blockedIds.has(emailId)) {
          processedIds.push(emailId);
          return;
        }
        processedIds.push(emailId);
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
        const decision = evaluateIgnoreGate(stored, ctx);
        const email: StoredEmail = decision.ignored
          ? { ...stored, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined }
          : stored;
        storedEmails.push(email);
      });
      if (storedEmails.length > 0) await deps.store.emails.bulkPut(storedEmails);
      done += wave.length;
      opts?.onProgress?.({ batchId: "pre", phase: "fetching", completed: done, total });
    }
  } catch (error) {
    if (isAbortLike(error)) {
      const uningestedAccounts = new Set<string>();
      for (const meta of metas.slice(done)) uningestedAccounts.add(meta.accountId);
      for (const accountId of uningestedAccounts) {
        await deps.store.recordSyncRewind(accountId, startingTimestampByAccount.get(accountId) ?? 0);
      }
    }
    throw error;
  }
  invalidateEmailIndex(deps.store);
  return processedIds;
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

export function createPipelineEngine(deps: PipelineEngineDeps): CoreEngineAPI {
  return {
    async syncNew(opts) {
      await applyPreQueueIgnoreGate(deps.store);
      const preingestIds = await preingestNewEmails(deps, opts);
      const retriedIds = await retryPartialEmails(deps);
      const result = await deps.rawEngine.syncNew({
        ...opts,
        projectEmailIds: opts?.projectEmailIds ?? collectProjectEmailIds(),
        onWindowCompleted: async (emailIds) => {
          await finalizePipelineBatch(deps.store, deps.locale, emailIds);
          await opts?.onWindowCompleted?.(emailIds);
        },
      });
      await awaitAllRawPersistence(deps.adapter);
      const resumable = await deps.store.emails
        .filter((email) => email.status === "fetched" || email.status === "tier1_done")
        .toArray();
      const targetIds = [...new Set([...preingestIds, ...retriedIds, ...resumable.map((email) => email.id)])];
      await finalizePipelineBatch(deps.store, deps.locale, targetIds);
      return result;
    },
    async rerunAI(emailIds, opts) {
      const allowSingleManual = emailIds.length > 0 && emailIds.every((id) => hasManualReprocessContext(id));
      const gate = await applyPreQueueIgnoreGate(deps.store, emailIds, allowSingleManual);
      const rerunOpts = { ...opts, projectEmailIds: opts?.projectEmailIds ?? collectProjectEmailIds() };
      const result = await deps.rawEngine.rerunAI(gate.allowedIds, rerunOpts);
      await finalizePipelineBatch(deps.store, deps.locale, gate.allowedIds, undefined, { skipReconcile: opts?.skipReconcile === true });
      return result;
    },
    async generateReport(params: GenerateReportParams) {
      return deps.rawEngine.generateReport(await applyIgnoreGateToReportParams(deps.store, params));
    },
    setIgnored: (target, ignored) => deps.rawEngine.setIgnored(target, ignored),
    exportData: (params) => deps.rawEngine.exportData(params),
    applyPatch: (patchJson, selectedOpIndices) => deps.rawEngine.applyPatch(patchJson, selectedOpIndices),
  };
}
