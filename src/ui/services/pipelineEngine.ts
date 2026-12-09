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
import { evaluateIgnoreGate } from "./ignoreGate";
import { buildStoredEmail } from "./pipelineSupport";

const MAX_PARTIAL_RETRY = 20;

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
    for (; done < metas.length; done += 1) {
      const meta = metas[done];
      if (meta === undefined) continue;
      const emailId = await computeEmailId(meta);
      if (blockedIds.has(emailId)) {
        opts?.onProgress?.({ batchId: "pre", phase: "fetching", completed: done + 1, total });
        continue;
      }
      processedIds.push(emailId);
      const existing = await deps.store.emails.get(emailId);
      if (existing !== undefined && existing.errorCode !== "PartialFetchError") {
        opts?.onProgress?.({ batchId: "pre", phase: "fetching", completed: done + 1, total });
        continue;
      }
      let raw: RawEmail | null = null;
      try {
        raw = await deps.adapter.getRaw(meta.platformMessageId ?? meta.id);
      } catch (error) {
        if (isAbortLike(error)) throw error;
        raw = null;
      }
      if (raw === null) {
        opts?.onProgress?.({ batchId: "pre", phase: "fetching", completed: done + 1, total });
        continue;
      }
      await awaitAdapterPersistence(deps.adapter, emailId, raw.id);
      const merged: RawEmail = { ...raw, ...meta, id: emailId };
      const cleaned = resolveStructured(emailId, merged, config.global.blocked_senders);
      const stored = buildStoredEmail(meta, emailId, merged, cleaned, "pre");
      const decision = evaluateIgnoreGate(stored, ctx);
      const email: StoredEmail = decision.ignored
        ? { ...stored, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined }
        : stored;
      await deps.store.emails.put(email);
      opts?.onProgress?.({ batchId: "pre", phase: "fetching", completed: done + 1, total });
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
      const result = await deps.rawEngine.rerunAI(gate.allowedIds, opts);
      await finalizePipelineBatch(deps.store, deps.locale, gate.allowedIds);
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
