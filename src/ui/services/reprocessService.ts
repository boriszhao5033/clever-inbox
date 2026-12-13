import { cleanEmail, uiT } from "../../index";
import type {
  AttachmentMeta, ExtractedItem, LargeImage, LocaleCode, RawEmail, RulesConfig, SpecialEmailType, StoredEmail,
} from "../../index";
import {
  clearManualReprocessContext, buildIgnoreContext, markManualReprocessContext,
} from "./aiPipelineBridge";
import { resolveStructured } from "./bodyBackfillService";
import { evaluateIgnoreGate } from "./ignoreGate";
import { getCleanupEpoch, getLlmSuccessCount } from "./runtimeSupport";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import {
  adapter, beginJob, DETECTED_BROWSER_LOCALE, engine, formatCoreError, getJobState,
  handleFinalizingStage, handleProgress, isCleanupRunning, releaseJobController, setJobState, store, trackActiveJobPromise,
} from "./runtime";


export interface ReprocessBackup {
  email: StoredEmail;
  items: ExtractedItem[];
}

export interface ReprocessClean {
  cleanMarkdown: string;
  rawPlainText: string;
  linkMap: Record<string, string>;
  attachments: AttachmentMeta[];
  inlineImageCount: number;
  largeImages: LargeImage[];
  specialType: SpecialEmailType;
  otpCode?: string;
  otpSentence?: string;
}

export function isUsableItem(item: ExtractedItem): boolean {
  return item.isParseFallback !== true && item.ext["tier1Pending"] !== true;
}

export function cleanForReprocess(
  email: StoredEmail,
  raw: RawEmail | null,
  blockedSenders: readonly string[],
): ReprocessClean {
  if (raw === null) {
    return {
      cleanMarkdown: email.cleanMarkdown,
      rawPlainText: email.rawPlainText,
      linkMap: email.linkMap,
      attachments: email.attachments,
      inlineImageCount: email.inlineImageCount,
      largeImages: email.largeImages,
      specialType: email.specialType,
      otpCode: email.otpCode,
      otpSentence: email.otpSentence,
    };
  }
  const cleaned = cleanEmail(raw, { blockedSenders });
  return {
    cleanMarkdown: cleaned.cleanMarkdown,
    rawPlainText: cleaned.rawPlainText,
    linkMap: cleaned.linkMap,
    attachments: cleaned.attachments,
    inlineImageCount: raw.inlineImageCount,
    largeImages: raw.largeImages,
    specialType: cleaned.specialType,
    otpCode: cleaned.otpCode,
    otpSentence: cleaned.otpSentence,
  };
}

export function resetEmailForReprocess(email: StoredEmail, clean: ReprocessClean): StoredEmail {
  return {
    ...email,
    cleanMarkdown: clean.cleanMarkdown,
    rawPlainText: clean.rawPlainText,
    linkMap: clean.linkMap,
    attachments: clean.attachments,
    inlineImageCount: clean.inlineImageCount,
    largeImages: clean.largeImages,
    specialType: clean.specialType,
    otpCode: clean.otpCode,
    otpSentence: clean.otpSentence,
    visionTranscription: undefined,
    status: "fetched",
    errorCode: undefined,
    errorMsg: undefined,
    isIgnored: false,
  };
}

export type ReprocessCheck = { ok: true } | { ok: false; errorCode: string };

export function verifyReprocessedEmail(
  email: StoredEmail | undefined,
  items: readonly ExtractedItem[],
  config: RulesConfig,
  modelSucceeded: boolean,
): ReprocessCheck {
  if (items.some((item) => item.isParseFallback === true)) {
    return { ok: false, errorCode: "StructuredParseError" };
  }
  if (email === undefined) return { ok: false, errorCode: "MissingEmailError" };
  const needsModel =
    email.specialType === "normal" ||
    (email.specialType === "image_only" && config.global.auto_vision_for_image_only);
  if (email.status !== "tier2_done" || email.errorCode !== undefined) {
    const errorCode = email.errorCode ?? (needsModel && !modelSucceeded ? "LLMNotInvokedError" : "IncompleteProcessingError");
    return { ok: false, errorCode };
  }
  if (needsModel && !modelSucceeded) return { ok: false, errorCode: "LLMNotInvokedError" };
  return { ok: true };
}

export function reasonForErrorCode(locale: LocaleCode, errorCode: string, email: StoredEmail | undefined): string {
  switch (errorCode) {
    case "SenderBlockedError":
      return uiT(locale, "detail.reprocessBlocked");
    case "LLMNotInvokedError":
      return uiT(locale, "detail.reprocessNoModel");
    case "StructuredParseError":
      return uiT(locale, "status.reasonResponse");
    case "LLMTimeoutError":
      return uiT(locale, "status.reasonTimeout");
    case "LLMHttpError":
      return uiT(locale, "status.reasonConnection");
    case "CoreEngineError":
      return email?.errorMsg?.toLowerCase().includes("key") === true
        ? uiT(locale, "status.reasonMissingKey")
        : uiT(locale, "status.reasonIncomplete");
    default:
      return uiT(locale, "status.reasonIncomplete");
  }
}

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

interface ReprocessOptions {
  singleManual?: boolean;
}

function failureResult(targetIds: readonly string[], message: string): ReprocessResult {
  return { ok: false, processedIds: [], failedIds: [...targetIds], errorMessage: message };
}

async function readRaw(email: StoredEmail): Promise<RawEmail | null> {
  try {
    if (adapter.refetchRawEmail !== undefined) {
      return await adapter.refetchRawEmail({
        id: email.id,
        platformMessageId: email.platformMessageId,
        headerMessageId: email.headerMessageId,
        accountId: email.accountId,
        folderId: email.folderId,
      });
    }
    return await adapter.getRaw(email.platformMessageId || email.id);
  } catch {
    return null;
  }
}

export async function forceReprocessEmails(
  emailIds: readonly string[],
  locale?: LocaleCode,
  opts?: ReprocessOptions,
): Promise<ReprocessResult> {
  return trackActiveJobPromise(forceReprocessEmailsBody(emailIds, locale, opts));
}

async function forceReprocessEmailsBody(
  emailIds: readonly string[],
  locale?: LocaleCode,
  opts?: ReprocessOptions,
): Promise<ReprocessResult> {
  const targetIds = [...new Set(emailIds.filter((id) => id.trim().length > 0))];
  const uiLocale = locale ?? DETECTED_BROWSER_LOCALE;
  if (getJobState().running || isCleanupRunning()) return failureResult(targetIds, uiT(uiLocale, "detail.reprocessBusy"));
  if (targetIds.length === 0) return failureResult([], uiT(uiLocale, "detail.reprocessEmpty"));

  const controller = beginJob("rerun");
  const startEpoch = getCleanupEpoch();
  const processedIds: string[] = [];
  const failedIds: string[] = [];
  const reasons: string[] = [];
  const prepared: PreparedEntry[] = [];
  const manualContextIds: string[] = [];

  function markFailed(id: string, reason: string): void {
    if (!failedIds.includes(id)) failedIds.push(id);
    if (!reasons.includes(reason)) reasons.push(reason);
  }

  async function shouldSkipWrite(emailId: string): Promise<boolean> {
    if (controller.signal.aborted) return true;
    if (getCleanupEpoch() !== startEpoch) return true;
    if ((await store.emails.get(emailId)) === undefined) return true;
    return store.hasTombstone(emailId);
  }

  async function applyFailure(entry: PreparedEntry, errorCode: string, reason: string): Promise<void> {
    if (await shouldSkipWrite(entry.id)) return;
    const status = entry.backup.items.length > 0 ? entry.backup.email.status : "failed";
    await store.saveEmailItems(entry.id, entry.backup.items);
    await store.emails.put({ ...entry.backup.email, status, errorCode, errorMsg: reason });
    markFailed(entry.id, reason);
  }

  try {
    const config = await store.getConfig(uiLocale);
    const blockedSenders = config.global.blocked_senders;
    const ignoreCtx = await buildIgnoreContext(store);
    const single = opts?.singleManual === true || targetIds.length === 1;
    for (const id of targetIds) {
      const email = await store.emails.get(id);
      if (email === undefined) {
        markFailed(id, uiT(uiLocale, "status.reasonIncomplete"));
        continue;
      }
      const priorItems = await store.items.where("emailId").equals(id).toArray();
      const hadRadarAck = email.radarAcknowledged === true || priorItems.some((item) => item.radarAcknowledged === true);
      const backup: ReprocessBackup = { email, items: priorItems.filter(isUsableItem) };
      const decision = evaluateIgnoreGate(email, ignoreCtx, { allowSingleManualReprocess: opts?.singleManual === true });
      if (decision.reason === "blocked_sender" && !single) {
        if (!(await shouldSkipWrite(id))) {
          await store.emails.put({ ...email, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
        }
        continue;
      }
      if (decision.reason === "blocked_sender") {
        const reason = uiT(uiLocale, "detail.reprocessBlocked");
        const status = backup.items.length > 0 ? email.status : "failed";
        if (!(await shouldSkipWrite(id))) {
          await store.emails.put({ ...email, status, errorCode: "SenderBlockedError", errorMsg: reason, isIgnored: false });
          markFailed(id, reason);
        }
        continue;
      }
      if (decision.ignored) {
        if (!(await shouldSkipWrite(id))) {
          await store.emails.put({ ...email, isIgnored: true });
        }
        continue;
      }
      if (opts?.singleManual === true) {
        const previousExtractionEmpty = backup.items.every((item) => item.summary.trim().length === 0);
        markManualReprocessContext(id, previousExtractionEmpty);
        manualContextIds.push(id);
      }
      const raw = await readRaw(email);
      let clean: ReprocessClean;
      if (raw !== null) {
        const cleaned = resolveStructured(email.id, { ...raw, id: email.id }, blockedSenders);
        clean = {
          cleanMarkdown: cleaned.cleanMarkdown,
          rawPlainText: cleaned.rawPlainText,
          linkMap: cleaned.linkMap,
          attachments: cleaned.attachments,
          inlineImageCount: raw.inlineImageCount,
          largeImages: raw.largeImages,
          specialType: cleaned.specialType,
          otpCode: cleaned.otpCode,
          otpSentence: cleaned.otpSentence,
        };
      } else {
        clean = cleanForReprocess(email, null, blockedSenders);
      }
      if (await shouldSkipWrite(id)) continue;
      await store.saveEmailItems(id, []);
      await store.emails.put({
        ...resetEmailForReprocess(email, clean),
        ...(hadRadarAck ? { radarAcknowledged: true } : {}),
      });
      prepared.push({ id, backup });
    }

    const llmBefore = getLlmSuccessCount();
    if (!controller.signal.aborted && prepared.length > 0) {
      await engine.rerunAI(prepared.map((entry) => entry.id), { onProgress: handleProgress, onFinalizingStage: handleFinalizingStage });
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
  } finally {
    for (const id of manualContextIds) clearManualReprocessContext(id);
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
  await forceRefreshWorkspace();
  return { ok: failedIds.length === 0, processedIds, failedIds, errorMessage };
}

export async function forceReprocessEmail(emailId: string, locale?: LocaleCode): Promise<ReprocessResult> {
  return forceReprocessEmails([emailId], locale, { singleManual: true });
}