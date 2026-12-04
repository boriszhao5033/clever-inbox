import { isSenderBlocked, uiT } from "../../index";
import type { LocaleCode, RawEmail } from "../../index";
import { getLlmSuccessCount } from "./llmMonitor";
import {
  adapter, beginJob, DETECTED_BROWSER_LOCALE, engine, formatCoreError, getJobState,
  handleProgress, releaseJobController, setJobState, store,
} from "./runtime";
import {
  cleanForReprocess, isUsableItem, reasonForErrorCode, resetEmailForReprocess,
  verifyReprocessedEmail, type ReprocessBackup,
} from "./reprocessHelpers";

export interface ReprocessResult {
  ok: boolean;
  processedIds: string[];
  failedIds: string[];
  errorMessage: string | null;
}

interface PreparedEntry {
  id: string;
  backup: ReprocessBackup;
}

function failureResult(targetIds: readonly string[], message: string): ReprocessResult {
  return { ok: false, processedIds: [], failedIds: [...targetIds], errorMessage: message };
}

export async function forceReprocessEmails(
  emailIds: readonly string[],
  locale?: LocaleCode,
): Promise<ReprocessResult> {
  const targetIds = [...new Set(emailIds.filter((id) => id.trim().length > 0))];
  const uiLocale = locale ?? DETECTED_BROWSER_LOCALE;
  if (getJobState().running) return failureResult(targetIds, uiT(uiLocale, "detail.reprocessBusy"));
  if (targetIds.length === 0) return failureResult([], uiT(uiLocale, "detail.reprocessEmpty"));

  const controller = beginJob("rerun");
  const processedIds: string[] = [];
  const failedIds: string[] = [];
  const reasons: string[] = [];
  const prepared: PreparedEntry[] = [];

  function markFailed(id: string, reason: string): void {
    if (!failedIds.includes(id)) failedIds.push(id);
    if (!reasons.includes(reason)) reasons.push(reason);
  }

  async function applyFailure(entry: PreparedEntry, errorCode: string, reason: string): Promise<void> {
    const status = entry.backup.items.length > 0 ? entry.backup.email.status : "failed";
    await store.saveEmailItems(entry.id, entry.backup.items);
    await store.emails.put({ ...entry.backup.email, status, errorCode, errorMsg: reason });
    markFailed(entry.id, reason);
  }

  try {
    const config = await store.getConfig(uiLocale);
    const blockedSenders = config.global.blocked_senders;
    for (const id of targetIds) {
      const email = await store.emails.get(id);
      if (email === undefined) {
        markFailed(id, uiT(uiLocale, "status.reasonIncomplete"));
        continue;
      }
      const previousItems = await store.items.where("emailId").equals(id).toArray();
      const backup: ReprocessBackup = { email, items: previousItems.filter(isUsableItem) };
      if (isSenderBlocked(email.sender, blockedSenders)) {
        const reason = uiT(uiLocale, "detail.reprocessBlocked");
        const status = backup.items.length > 0 ? email.status : "failed";
        await store.emails.put({
          ...email, status, errorCode: "SenderBlockedError", errorMsg: reason, isIgnored: false,
        });
        markFailed(id, reason);
        continue;
      }
      let raw: RawEmail | null = null;
      try {
        raw = await adapter.getRaw(email.platformMessageId || email.id);
      } catch {
        raw = null;
      }
      const cleaned = cleanForReprocess(email, raw, blockedSenders);
      await store.saveEmailItems(id, []);
      await store.emails.put(resetEmailForReprocess(email, cleaned));
      prepared.push({ id, backup });
    }

    const llmBefore = getLlmSuccessCount();
    if (!controller.signal.aborted && prepared.length > 0) {
      await engine.rerunAI(prepared.map((entry) => entry.id), { onProgress: handleProgress });
    }
    if (controller.signal.aborted) {
      if (releaseJobController(controller)) {
        setJobState({ running: false, jobKind: null, cancelled: true, errorMessage: null });
      }
      return {
        ok: false,
        processedIds,
        failedIds: [...new Set([...failedIds, ...prepared.map((entry) => entry.id)])],
        errorMessage: null,
      };
    }

    const modelSucceeded = getLlmSuccessCount() > llmBefore;
    for (const entry of prepared) {
      const afterEmail = await store.emails.get(entry.id);
      const afterItems = await store.items.where("emailId").equals(entry.id).toArray();
      const outcome = verifyReprocessedEmail(afterEmail, afterItems, config, modelSucceeded);
      if (outcome.ok) {
        processedIds.push(entry.id);
        continue;
      }
      await applyFailure(entry, outcome.errorCode, reasonForErrorCode(uiLocale, outcome.errorCode, afterEmail));
    }
  } catch (error) {
    const reason = formatCoreError(error, uiLocale);
    for (const entry of prepared) {
      if (!processedIds.includes(entry.id) && !failedIds.includes(entry.id)) {
        await applyFailure(entry, "CoreEngineError", reason);
      }
    }
    if (reasons.length === 0) reasons.push(reason);
  }

  const errorMessage = failedIds.length === 0
    ? null
    : uiT(uiLocale, "detail.reprocessFailed", { reason: reasons.join(" / ") || uiT(uiLocale, "status.error") });
  if (releaseJobController(controller)) {
    setJobState({
      running: false,
      jobKind: null,
      cancelled: false,
      phaseKey: failedIds.length === 0 ? "status.syncDone" : "status.failed",
      errorMessage,
    });
  }
  return { ok: failedIds.length === 0, processedIds, failedIds, errorMessage };
}

export async function forceReprocessEmail(emailId: string, locale?: LocaleCode): Promise<ReprocessResult> {
  return forceReprocessEmails([emailId], locale);
}