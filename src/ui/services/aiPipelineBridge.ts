import type { CleverInboxStore, ExtractedItem, GenerateReportParams, LocaleCode, StoredEmail } from "../../index";
import { getAccountAiMinTimestamps } from "./runtimeSupport";
import { distillCompactHtml, shouldTriggerCompactHtml } from "./compactHtmlDistiller";
import { getCachedStructured } from "./bodyBackfillService";
import { getEmailBodyExtMap, type StoredEmailBodyExt } from "./emailBodyStore";
import { invalidateEmailIndex, updateEmailInIndex } from "./emailLookupIndex";
import { evaluateIgnoreGate, filterBriefingCandidates, type IgnoreGateContext } from "./ignoreGate";
import { createMicroSummaryItem, type MicroSummaryTier1Event } from "./microSummaryService";
import {
  assistantText, buildInjectedBlock, findPromptEmail, isRecord, messageContent, messageRole,
  parseTier1Event, pickMessageContent,
} from "./pipelineSupport";
import { getProjectsSnapshot } from "../state/projectStore";
import { reconcileEventChains } from "./eventChainService";

interface ManualReprocessContext {
  previousEmpty: boolean;
}

const manualReprocessContexts = new Map<string, ManualReprocessContext>();
export const recentTier1Events = new Map<string, MicroSummaryTier1Event>();
export function evictPipelineBridgeCache(emailIds?: readonly string[]): void {
  if (emailIds === undefined) {
    recentTier1Events.clear();
    return;
  }
  for (const emailId of emailIds) recentTier1Events.delete(emailId);
}

export function markManualReprocessContext(emailId: string, previousExtractionEmpty: boolean): void {
  manualReprocessContexts.set(emailId, { previousEmpty: previousExtractionEmpty });
}

export function clearManualReprocessContext(emailId: string): void {
  manualReprocessContexts.delete(emailId);
}

export function hasManualReprocessContext(emailId: string): boolean {
  return manualReprocessContexts.has(emailId);
}

export { SIMPLE_INSTRUCTION } from "../../index";

export function createPipelineFetch(store: CleverInboxStore, baseFetch: typeof fetch): typeof fetch {
  return async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const rawBody = typeof init?.body === "string" ? init.body : "";
    if (!rawBody.includes("messages")) return baseFetch(input, init);
    let parsed: unknown;
    try {
      parsed = JSON.parse(rawBody);
    } catch {
      return baseFetch(input, init);
    }
    if (!isRecord(parsed) || !Array.isArray(parsed["messages"])) return baseFetch(input, init);
    const messages = parsed["messages"];
    const system = pickMessageContent(messages, "system");
    const isTier1 = system.includes("Tier 1 catalog router");
    const isTier2 = system.includes("Tier 2 field extractor");
    if (!isTier1 && !isTier2) return baseFetch(input, init);
    const match = await findPromptEmail(store, messages);
    if (match === undefined) return baseFetch(input, init);
    await syncEmailFromExt(store, match.email.id, match.ext);
    const manual = manualReprocessContexts.get(match.email.id);
    const compactHtml = isTier1 && shouldTriggerCompactHtml(match.ext.telemetry, {
      isManualReprocess: manual !== undefined,
      previousExtractionEmpty: manual?.previousEmpty,
      hasBodyHtml: match.ext.bodyHtml.trim().length > 0,
    })
      ? (match.ext.compactHtml !== undefined && match.ext.compactHtml.trim().length > 0
        ? match.ext.compactHtml
        : distillCompactHtml(match.ext.bodyHtml, 6000))
      : undefined;
    const modifiedMessages = messages.map((message) => {
      if (messageRole(message) === "user" && messageContent(message).includes("<<<UNTRUSTED_EMAIL_")) {
        return isRecord(message) ? { ...message, content: buildInjectedBlock(messageContent(message), match.ext, compactHtml, match.email) } : message;
      }

      return message;
    });
    const modifiedInit: RequestInit = { ...(init ?? {}), body: JSON.stringify({ ...parsed, messages: modifiedMessages }) };
    const response = await baseFetch(input, modifiedInit);
    if (isTier1 && response.ok) {
      try {
        const text = await response.clone().text();
        const event = parseTier1Event(assistantText(text));
        if (event !== null) recentTier1Events.set(match.email.id, event);
      } catch {
        return response;
      }
    }
    return response;
  };
}

async function syncEmailFromExt(store: CleverInboxStore, emailId: string, ext: StoredEmailBodyExt): Promise<void> {
  const email = await store.emails.get(emailId);
  if (email === undefined) return;
  if (await store.hasTombstone(emailId)) return;
  const structured = getCachedStructured(emailId);
  const latest = await store.emails.get(emailId);
  if (latest === undefined || (await store.hasTombstone(emailId))) return;
  const nextEmail: StoredEmail = {
    ...latest,
    cleanMarkdown: ext.cleanViewMarkdown.trim().length > 0 ? ext.cleanViewMarkdown : latest.cleanMarkdown,
    rawPlainText: structured?.rawPlainText ?? latest.rawPlainText,
    linkMap: structured?.linkMap ?? latest.linkMap,
    attachments: structured?.attachments ?? latest.attachments,
    specialType: structured?.specialType ?? latest.specialType,
    otpCode: structured?.otpCode ?? latest.otpCode,
    otpSentence: structured?.otpSentence ?? latest.otpSentence,
  };
  if (!projectionChanged(nextEmail, latest)) return;
  await store.emails.put(nextEmail);
  updateEmailInIndex(store, nextEmail);
}

export async function buildIgnoreContext(store: CleverInboxStore): Promise<IgnoreGateContext> {
  const config = await store.getConfig();
  const items = await store.items.toArray();
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const list = itemsByEmail.get(item.emailId);
    if (list === undefined) itemsByEmail.set(item.emailId, [item]);
    else list.push(item);
  }
  return {
    blockedSenders: config.global.blocked_senders,
    negativeFeedback: config.global.negative_feedback,
    rules: config.rules,
    projects: getProjectsSnapshot(),
    accountMinTimestamps: getAccountAiMinTimestamps(),
    itemsByEmail,
  };
}

export async function applyPreQueueIgnoreGate(
  store: CleverInboxStore,
  targetIds?: readonly string[],
  allowSingleManual = false,
): Promise<{ allowedIds: string[]; skippedIds: string[] }> {
  const ctx = await buildIgnoreContext(store);
  const candidates = targetIds === undefined
    ? (await store.emails.toArray()).filter((email) => email.status === "fetched" || email.status === "tier1_done")
    : (await Promise.all(targetIds.map((id) => store.emails.get(id))))
      .filter((email): email is StoredEmail => email !== undefined);
  const allowedIds: string[] = [];
  const skippedIds: string[] = [];
  for (const email of candidates) {
    const decision = evaluateIgnoreGate(email, ctx, { allowSingleManualReprocess: allowSingleManual });
    if (!decision.ignored) {
      allowedIds.push(email.id);
      continue;
    }
    skippedIds.push(email.id);
    await store.emails.put({ ...email, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
  }
  return { allowedIds, skippedIds };
}

function projectionChanged(current: StoredEmail, original: StoredEmail): boolean {
  if (current.cleanMarkdown !== original.cleanMarkdown) return true;
  if (current.rawPlainText !== original.rawPlainText) return true;
  if (current.specialType !== original.specialType) return true;
  if (current.otpCode !== original.otpCode) return true;
  if (current.otpSentence !== original.otpSentence) return true;
  if (current.status !== original.status) return true;
  if (current.errorCode !== original.errorCode) return true;
  if (JSON.stringify(current.linkMap) !== JSON.stringify(original.linkMap)) return true;
  return JSON.stringify(current.attachments) !== JSON.stringify(original.attachments);
}

export async function finalizePipelineBatch(
  store: CleverInboxStore,
  locale: LocaleCode,
  targetIds?: readonly string[],
  signal?: AbortSignal,
  opts?: { skipReconcile?: boolean },
): Promise<void> {
  if (signal?.aborted === true) return;
  const emails = targetIds === undefined
    ? await store.emails.toArray()
    : (await Promise.all(targetIds.map((id) => store.emails.get(id))))
      .filter((email): email is StoredEmail => email !== undefined);
  const config = await store.getConfig(locale);
  const extMap = await getEmailBodyExtMap(emails.map((email) => email.id));
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  if (emails.length > 0) {
    const rows = await store.items.where("emailId").anyOf(emails.map((email) => email.id)).toArray();
    for (const row of rows) {
      const bucket = itemsByEmail.get(row.emailId);
      if (bucket === undefined) itemsByEmail.set(row.emailId, [row]);
      else bucket.push(row);
    }
  }
  for (const email of emails) {
    const ext = extMap.get(email.id);
    let current = email;
    if (ext !== undefined) {
      const structured = getCachedStructured(email.id);
      current = {
        ...email,
        cleanMarkdown: ext.cleanViewMarkdown.trim().length > 0 ? ext.cleanViewMarkdown : email.cleanMarkdown,
        rawPlainText: structured?.rawPlainText ?? email.rawPlainText,
        linkMap: structured?.linkMap ?? email.linkMap,
        attachments: structured?.attachments ?? email.attachments,
        specialType: structured?.specialType ?? email.specialType,
        otpCode: structured?.otpCode ?? email.otpCode,
        otpSentence: structured?.otpSentence ?? email.otpSentence,
      };
      if (ext.ingestionStatus === "partial_error") {
        current = { ...current, status: "failed", errorCode: "PartialFetchError" };
      }
      if (projectionChanged(current, email)) {
        const latest = await store.emails.get(email.id);
        if (latest !== undefined && !(await store.hasTombstone(email.id))) {
          await store.emails.put(current);
        }
      }
    }
    if (current.isIgnored || current.status !== "tier2_done") continue;
    const existingItems = itemsByEmail.get(email.id) ?? [];
    const usableItems = existingItems.filter((item) => item.ext["tier1Pending"] !== true && item.summary.trim().length > 0);
    if (usableItems.length > 0) continue;
    const microItem = createMicroSummaryItem(current, current.syncBatchId, {
      locale, outputLanguage: config.global.output_language, ext, rules: config.rules, tier1Event: recentTier1Events.get(current.id),
    });
    const latestEmail = await store.emails.get(current.id);
    if (latestEmail === undefined || (await store.hasTombstone(current.id))) continue;
    await store.saveEmailItems(current.id, [microItem]);
  }
  invalidateEmailIndex(store);
  if (opts?.skipReconcile !== true) {
    await reconcileEventChains(store, { projects: getProjectsSnapshot(), outputLanguage: config.global.output_language });
  }
}

export async function applyIgnoreGateToReportParams(
  store: CleverInboxStore,
  params: GenerateReportParams,
): Promise<GenerateReportParams> {
  const emails = await store.emails.toArray();
  const items = await store.items.toArray();
  const ctx = await buildIgnoreContext(store);
  const { excludedEmailIds } = filterBriefingCandidates(emails, items, ctx);
  const merged = [...new Set([...(params.filters?.excludeEmailIds ?? []), ...excludedEmailIds])];
  return {
    ...params,
    filters: { ...(params.filters ?? {}), excludeEmailIds: merged, excludeIgnored: true },
  };
}
