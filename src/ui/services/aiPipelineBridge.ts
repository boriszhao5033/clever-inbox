import {
  extractDirtyJson, getRunEpoch, isGovernedFetch, markGovernedFetch,
  STAGE1_BLOCK_MARKDOWN_CAP, STAGE2_BLOCK_MARKDOWN_CAP, trimBlockMarkdown,
  neutralizeBatchMarkers, needsLocalizedSummary, getCachedDehydratedEmail, clearDehydratedEmailCache, sanitizeExtractedItemsForEmail, MAX_TAGS_PER_EMAIL,
  selectScopedData, withPreloadedScopedSelection, inspectAndCleanStoreTags,
} from "../../index";
import type { CleverInboxStore, ExtractedItem, FinalizingStage, GenerateReportParams, LocaleCode, ScopedSelection, StoredEmail } from "../../index";
import { getAccountAiMinTimestamps, notifyWatchdogHeartbeat } from "./runtimeSupport";
import { buildAiPreprocessHeader, distillCompactHtml, shouldTriggerCompactHtml } from "./compactHtmlDistiller";
import { getCachedStructured } from "./bodyBackfillService";
import { getEmailBodyExt, getEmailBodyExtMap, type StoredEmailBodyExt } from "./emailBodyStore";
import { invalidateEmailIndex, updateEmailInIndex } from "./emailLookupIndex";
import { computeIgnoredProjectSets, evaluateIgnoreGate, filterBriefingCandidates, type IgnoreGateContext } from "./ignoreGate";
import { createMicroSummaryItem, type MicroSummaryTier1Event } from "./microSummaryService";
import {
  assistantText, buildInjectedBlock, findPromptEmail, isRecord, messageContent, messageRole,
  parseTier1Event, pickMessageContent, readString, splitUntrustedBlock,
} from "./pipelineSupport";
import { getProjectsSnapshot } from "../state/projectStore";
import { reconcileEventChains } from "./eventChainService";

interface ManualReprocessContext {
  previousEmpty: boolean;
}

const manualReprocessContexts = new Map<string, ManualReprocessContext>();
export const recentTier1Events = new Map<string, MicroSummaryTier1Event>();
export const MAX_RECENT_TIER1_EVENTS = 256;
function setRecentTier1Event(emailId: string, event: MicroSummaryTier1Event): void {
  if (recentTier1Events.has(emailId)) recentTier1Events.delete(emailId);
  recentTier1Events.set(emailId, event);
  while (recentTier1Events.size > MAX_RECENT_TIER1_EVENTS) {
    const oldest = recentTier1Events.keys().next().value;
    if (oldest === undefined) break;
    recentTier1Events.delete(oldest);
  }
}
export function evictPipelineBridgeCache(emailIds?: readonly string[]): void {
  if (emailIds === undefined) {
    recentTier1Events.clear();
    clearDehydratedEmailCache();
    return;
  }
  for (const emailId of emailIds) recentTier1Events.delete(emailId);
  clearDehydratedEmailCache(emailIds);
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
  const wrapped: typeof fetch = async (input, init) => {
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
    const isStage1Batch = system.includes("[STAGE1_MICRO_BATCH]");
    const isStage2Batch = system.includes("[STAGE2_MICRO_BATCH]");
    if (isStage1Batch || isStage2Batch) {
      const enriched = await enrichBatchPrompt(store, messages, isStage1Batch);
      const modifiedInit: RequestInit = { ...(init ?? {}), body: JSON.stringify({ ...parsed, messages: enriched }) };
      const response = await baseFetch(input, modifiedInit);
      if (isStage1Batch && response.ok) {
        const batchEmailIds = collectBatchStage1EmailIds(enriched);
        void cacheStage1BatchEvents(response.clone(), init?.signal ?? undefined, batchEmailIds).catch(() => undefined);
      }
      return response;
    }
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
        if (event !== null) setRecentTier1Event(match.email.id, event);
      } catch {
        return response;
      }
    }
    return response;
  };

  return isGovernedFetch(baseFetch) ? markGovernedFetch(wrapped) : wrapped;
}

function dehydratedProjection(email: StoredEmail, ext: StoredEmailBodyExt | undefined): string {
  const view = ext?.cleanViewMarkdown ?? "";
  const source = view.trim().length > 0 ? view : email.cleanMarkdown;
  return getCachedDehydratedEmail(email.id, source, email.subject, email.sender).dehydratedBody;
}
function enrichedBody(
  email: StoredEmail,
  ext: StoredEmailBodyExt | undefined,
  stage1: boolean,
  dehydratedMarkdown: string,
): string {
  const manual = manualReprocessContexts.get(email.id);
  const compactHtml = stage1 && ext !== undefined && shouldTriggerCompactHtml(ext.telemetry, {
    isManualReprocess: manual !== undefined,
    previousExtractionEmpty: manual?.previousEmpty,
    hasBodyHtml: ext.bodyHtml.trim().length > 0,
  })
    ? (ext.compactHtml !== undefined && ext.compactHtml.trim().length > 0 ? ext.compactHtml : distillCompactHtml(ext.bodyHtml, 1400))
    : undefined;
  const header = ext !== undefined && ext.telemetry !== undefined ? buildAiPreprocessHeader(ext.telemetry).header : "";
  const cap = stage1 ? STAGE1_BLOCK_MARKDOWN_CAP : STAGE2_BLOCK_MARKDOWN_CAP;
  let body = `${header}\n\n${trimBlockMarkdown(dehydratedMarkdown, cap)}`;
  if (compactHtml !== undefined && compactHtml.trim().length > 0) body += `\n\n[精简语义HTML骨架]\n${compactHtml.slice(0, 1400)}`;
  if (email.visionTranscription !== undefined && email.visionTranscription.trim().length > 0) body += `\n\n[图片转写]\n${email.visionTranscription}`;
  return body;
}
function rebuildStage1Block(
  match: RegExpExecArray,
  emailMap: ReadonlyMap<string, StoredEmail>,
  extMap: ReadonlyMap<string, StoredEmailBodyExt>,
): string {
  const emailId = match[3]?.trim() ?? "";
  if (emailId.length === 0) return match[0];
  const email = emailMap.get(emailId);
  if (email === undefined) return match[0];
  const ext = extMap.get(emailId);
  const body = enrichedBody(email, ext, true, dehydratedProjection(email, ext));
  return `${match[1] ?? ""}\nSubject: ${neutralizeBatchMarkers(email.subject)}\nFrom: ${neutralizeBatchMarkers(email.sender)}\n\n${neutralizeBatchMarkers(body)}\n${match[5] ?? ""}`;
}
function rebuildStage2Block(
  match: RegExpExecArray,
  emailMap: ReadonlyMap<string, StoredEmail>,
  extMap: ReadonlyMap<string, StoredEmailBodyExt>,
): string {
  const emailId = match[4]?.trim() ?? "";
  if (emailId.length === 0) return match[0];
  const email = emailMap.get(emailId);
  if (email === undefined) return match[0];
  const ext = extMap.get(emailId);
  const excerpt = /Event excerpt:\n([\s\S]*?)\n\nEmail:/.exec(match[0])?.[1] ?? "";
  const body = enrichedBody(email, ext, false, dehydratedProjection(email, ext));
  return `${match[1] ?? ""}\nEvent excerpt:\n${neutralizeBatchMarkers(excerpt)}\n\nEmail:\n${neutralizeBatchMarkers(body)}\n${match[6] ?? ""}`;
}
async function replaceBlocks(
  inner: string,
  pattern: RegExp,
  rebuild: (match: RegExpExecArray) => Promise<string>,
): Promise<string> {
  let result = "";
  let lastIndex = 0;
  for (const match of inner.matchAll(pattern)) {
    if (match.index === undefined) continue;
    result += inner.slice(lastIndex, match.index);
    result += await rebuild(match);
    lastIndex = match.index + match[0].length;
  }
  result += inner.slice(lastIndex);
  return result;
}
function collectBatchStage1EmailIds(messages: readonly unknown[]): string[] {
  const ids: string[] = [];
  const seen = new Set<string>();
  const pattern = /=== \[EMAIL #\d+ \| email_id: ([^|\]\n]+)/g;
  for (const message of messages) {
    if (messageRole(message) !== "user") continue;
    for (const match of messageContent(message).matchAll(pattern)) {
      const id = match[1]?.trim() ?? "";
      if (id.length > 0 && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
  }
  return ids;
}
async function enrichBatchPrompt(
  store: CleverInboxStore,
  messages: readonly unknown[],
  stage1: boolean,
): Promise<readonly unknown[]> {
  const ids: string[] = [];
  const seen = new Set<string>();
  const collectPattern = stage1
    ? /=== \[EMAIL #\d+ \| email_id: ([^|\]\n]+)/g
    : /=== \[ITEM #\d+ \| item_key: [^|\]\n]+ \| email_id: ([^|\]\n]+)/g;
  for (const message of messages) {
    if (messageRole(message) !== "user" || !messageContent(message).includes("<<<UNTRUSTED_EMAIL_")) continue;
    for (const match of messageContent(message).matchAll(collectPattern)) {
      const id = match[1]?.trim() ?? "";
      if (id.length > 0 && !seen.has(id)) { seen.add(id); ids.push(id); }
    }
  }
  const emailMap = new Map<string, StoredEmail>();
  if (ids.length > 0) {
    for (const row of await store.emails.bulkGet(ids)) {
      if (row !== undefined) emailMap.set(row.id, row);
    }
  }
  const extMap = ids.length > 0 ? await getEmailBodyExtMap(ids) : new Map<string, StoredEmailBodyExt>();
  const enriched: unknown[] = [];
  for (const message of messages) {
    const content = messageContent(message);
    if (messageRole(message) !== "user" || !content.includes("<<<UNTRUSTED_EMAIL_")) {
      enriched.push(message);
      continue;
    }
    const parts = splitUntrustedBlock(content);
    if (parts === null) { enriched.push(message); continue; }
    const stage1Pattern = /(=== \[EMAIL #(\d+) \| email_id: ([^|\]\n]+)[^\n]*\] ===)([\s\S]*?)(=== \[END EMAIL #\2 \| email_id: [^\]\n]+\] ===)/g;
    const stage2Pattern = /(=== \[ITEM #(\d+) \| item_key: ([^|\]\n]+) \| email_id: ([^|\]\n]+)[^\n]*\] ===)([\s\S]*?)(=== \[END ITEM #\2 \| item_key: [^\]\n]+\] ===)/g;
    const inner = stage1
      ? await replaceBlocks(parts.inner, stage1Pattern, (match) => Promise.resolve(rebuildStage1Block(match, emailMap, extMap)))
      : await replaceBlocks(parts.inner, stage2Pattern, (match) => Promise.resolve(rebuildStage2Block(match, emailMap, extMap)));
    const closeIndex = content.indexOf(parts.close);
    const suffix = closeIndex >= 0 ? content.slice(closeIndex + parts.close.length) : "";
    enriched.push(isRecord(message) ? { ...message, content: `${parts.open}\n${inner}\n${parts.close}${suffix}` } : message);
  }
  return enriched;
}
async function cacheStage1BatchEvents(
  response: Response,
  signal?: AbortSignal,
  batchEmailIds?: readonly string[],
): Promise<void> {
  if (signal?.aborted) return;
  const text = await response.text();
  if (signal?.aborted) return;
  // Legacy JSON `{ results: [{ email_id, atomic_events }] }`
  try {
    const payload = extractDirtyJson(assistantText(text));
    if (isRecord(payload) && Array.isArray(payload["results"])) {
      for (const entry of payload["results"]) {
        if (!isRecord(entry) || typeof entry["email_id"] !== "string") continue;
        const events = entry["atomic_events"];
        if (!Array.isArray(events) || events.length === 0) continue;
        const first = events[0];
        if (!isRecord(first)) continue;
        const rawScore = first["importance_score"];
        const score = typeof rawScore === "number" && Number.isFinite(rawScore) ? rawScore : 3;
        const rawRule = first["matched_rule_id"];
        setRecentTier1Event(entry["email_id"], {
          temp_title: readString(first, "temp_title"),
          excerpt: readString(first, "excerpt"),
          importance_score: score,
          matched_rule_id: typeof rawRule === "string" ? rawRule : null,
        });
      }
      return;
    }
  } catch { /* fall through to NDJSON */ }
  // Streaming NDJSON / SSE lines carrying compact `{ "i": n, "s": summary }` objects.
  for (const line of assistantText(text).split(/\r?\n/)) {
    if (signal?.aborted) return;
    const trimmed = line.trim().replace(/^data:\s*/, "");
    if (!trimmed.startsWith("{") || trimmed === "[DONE]") continue;
    let parsed: unknown;
    try { parsed = JSON.parse(trimmed); } catch { continue; }
    if (!isRecord(parsed)) continue;
    const index = parsed["i"];
    const summary = readString(parsed, "s");
    if (typeof index === "number" && Number.isInteger(index) && summary.length > 0) {
      const emailId = batchEmailIds?.[index];
      if (emailId !== undefined) {
        setRecentTier1Event(emailId, { temp_title: summary, excerpt: summary, importance_score: 3, matched_rule_id: null });
      }
    }
  }
}async function syncEmailFromExt(store: CleverInboxStore, emailId: string, ext: StoredEmailBodyExt): Promise<void> {
  const epoch = getRunEpoch();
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
  if (getRunEpoch() !== epoch) return;
  await store.emails.put(nextEmail);
  updateEmailInIndex(store, nextEmail);
}

export async function buildIgnoreContext(
  store: CleverInboxStore,
  opts?: { preloadedItems?: readonly ExtractedItem[] },
): Promise<IgnoreGateContext> {
  const config = await store.getConfig();
  const items = opts?.preloadedItems ?? await store.items.toArray();
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const list = itemsByEmail.get(item.emailId);
    if (list === undefined) itemsByEmail.set(item.emailId, [item]);
    else list.push(item);
  }
  const projects = getProjectsSnapshot();
  return {
    blockedSenders: config.global.blocked_senders,
    negativeFeedback: config.global.negative_feedback,
    rules: config.rules,
    projects,
    ignoredProjectSets: computeIgnoredProjectSets(projects),
    accountMinTimestamps: getAccountAiMinTimestamps(),
    itemsByEmail,
  };
}

export interface PreQueueGateOptions {
  ignoreCtx?: IgnoreGateContext;
  signal?: AbortSignal;
  expectedEpoch?: number;
  onHeartbeat?: () => void;
}

export async function applyPreQueueIgnoreGate(
  store: CleverInboxStore,
  targetIds?: readonly string[],
  allowSingleManual = false,
  opts?: PreQueueGateOptions,
): Promise<{ allowedIds: string[]; skippedIds: string[] }> {
  const ctx = opts?.ignoreCtx ?? await buildIgnoreContext(store);
  const heartbeat = opts?.onHeartbeat ?? notifyWatchdogHeartbeat;
  const signal = opts?.signal;
  const epoch = opts?.expectedEpoch;
  const aborted = (): boolean => signal?.aborted === true || (epoch !== undefined && getRunEpoch() !== epoch);
  const candidates: StoredEmail[] = [];
  if (targetIds === undefined) {
    heartbeat();
    const all = await store.emails.toArray();
    heartbeat();
    for (const email of all) {
      if (email.status === "fetched" || email.status === "tier1_done") candidates.push(email);
    }
  } else {
    const ids = [...new Set(targetIds)];
    for (let offset = 0; offset < ids.length; offset += 500) {
      if (aborted()) return { allowedIds: [], skippedIds: [] };
      heartbeat();
      const rows = await store.emails.bulkGet(ids.slice(offset, offset + 500));
      for (const row of rows) if (row !== undefined) candidates.push(row);
      heartbeat();
    }
  }
  const tombstones = await store.getTombstoneIdSet();
  const allowedIds: string[] = [];
  const skippedIds: string[] = [];
  const skippedUpdates: StoredEmail[] = [];
  for (const email of candidates) {
    if (aborted()) return { allowedIds, skippedIds };
    const decision = evaluateIgnoreGate(email, ctx, { allowSingleManualReprocess: allowSingleManual });
    if (!decision.ignored) {
      allowedIds.push(email.id);
      continue;
    }
    skippedIds.push(email.id);
    if (tombstones.has(email.id)) continue;
    skippedUpdates.push({ ...email, isIgnored: true, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
  }
  if (!aborted() && skippedUpdates.length > 0) await store.emails.bulkPut(skippedUpdates);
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
  opts?: {
    skipReconcile?: boolean;
    expectedEpoch?: number;
    repairSignature?: string;
    dualSignatures?: { combined: string; stage1Sig: string; stage2Sig: string };
    onHeartbeat?: () => void;
    preloadedEmails?: readonly StoredEmail[];
    preloadedItems?: readonly ExtractedItem[];
    onFinalizingStage?: (stage: FinalizingStage | null) => void;
    runTagCleanup?: boolean;
    overridesMap?: Record<string, { extraTags?: readonly string[] }>;
  },
): Promise<void> {
  if (signal?.aborted) return;
  const epoch = opts?.expectedEpoch ?? getRunEpoch();
  const heartbeat = opts?.onHeartbeat ?? notifyWatchdogHeartbeat;
  const aborted = (): boolean => signal?.aborted === true || getRunEpoch() !== epoch;
  const emails: StoredEmail[] = [];
  if (targetIds === undefined) {
    heartbeat();
    if (opts?.preloadedEmails !== undefined) emails.push(...opts.preloadedEmails);
    else emails.push(...await store.emails.toArray());
    heartbeat();
  } else {
    const ids = [...new Set(targetIds)];
    if (opts?.preloadedEmails !== undefined) {
      heartbeat();
      const byId = new Map(opts.preloadedEmails.map((email) => [email.id, email] as const));
      for (const id of ids) {
        const row = byId.get(id);
        if (row !== undefined) emails.push(row);
      }
      heartbeat();
    } else {
      for (let offset = 0; offset < ids.length; offset += 500) {
        if (aborted()) return;
        heartbeat();
        const rows = await store.emails.bulkGet(ids.slice(offset, offset + 500));
        for (const row of rows) if (row !== undefined) emails.push(row);
        heartbeat();
      }
    }
  }
  const config = await store.getConfig(locale);
  const maxTags = config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL;
  const tombstones = await store.getTombstoneIdSet();
  const emailIds = emails.map((email) => email.id);
  const extMap = await getEmailBodyExtMap(emailIds);
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  if (opts?.preloadedItems !== undefined) {
    heartbeat();
    const wanted = new Set(emailIds);
    for (const row of opts.preloadedItems) {
      if (!wanted.has(row.emailId)) continue;
      const bucket = itemsByEmail.get(row.emailId);
      if (bucket === undefined) itemsByEmail.set(row.emailId, [row]);
      else bucket.push(row);
    }
    heartbeat();
  } else {
    for (let offset = 0; offset < emailIds.length; offset += 500) {
      if (aborted()) return;
      heartbeat();
      const slice = emailIds.slice(offset, offset + 500);
      const rows = await store.items.where("emailId").anyOf(slice).toArray();
      for (const row of rows) {
        const bucket = itemsByEmail.get(row.emailId);
        if (bucket === undefined) itemsByEmail.set(row.emailId, [row]);
        else bucket.push(row);
      }
      heartbeat();
    }
  }
  const emailUpdates: StoredEmail[] = [];
  const microByEmail = new Map<string, ExtractedItem[]>();
  for (const email of emails) {
    if (aborted()) return;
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
      if (projectionChanged(current, email) && !tombstones.has(email.id)) emailUpdates.push(current);
    }
    if (current.isIgnored || current.status !== "tier2_done") continue;
    const existingItems = itemsByEmail.get(email.id) ?? [];
    const usableItems = existingItems.filter((item) => item.ext["tier1Pending"] !== true && item.summary.trim().length > 0);
    const cleanItems = usableItems.filter((item) => !needsLocalizedSummary(item.summary, config.global.output_language));
    if (cleanItems.length > 0) continue;
    if (usableItems.some((item) => item.isParseFallback === true)) continue;
    if (tombstones.has(current.id)) continue;
    const microItem = createMicroSummaryItem(current, current.syncBatchId, {
      locale, outputLanguage: config.global.output_language, ext, rules: config.rules, tier1Event: recentTier1Events.get(current.id),
    });
    if (opts?.repairSignature !== undefined) microItem.ext = { ...microItem.ext, repair_sig: opts.repairSignature };
    if (opts?.dualSignatures !== undefined) {
      microItem.ext = {
        ...microItem.ext,
        repair_sig: opts.repairSignature ?? opts.dualSignatures.combined,
        stage1_sig: opts.dualSignatures.stage1Sig,
        stage2_sig: opts.dualSignatures.stage2Sig,
      };
    }
    microByEmail.set(current.id, [microItem]);
  }
  if (aborted()) return;
  if (emailUpdates.length === 1) {
    const single = emailUpdates[0];
    if (single !== undefined) await store.emails.put(single);
  } else {
    for (let offset = 0; offset < emailUpdates.length; offset += 500) {
      if (aborted()) return;
      await store.emails.bulkPut(emailUpdates.slice(offset, offset + 500));
    }
  }
  const microIds = [...microByEmail.keys()];
  const writtenMicroItems: ExtractedItem[] = [];
  for (let offset = 0; offset < microIds.length; offset += 500) {
    if (aborted()) return;
    const slice = microIds.slice(offset, offset + 500);
    const sanitized = slice.flatMap((id) => sanitizeExtractedItemsForEmail(microByEmail.get(id) ?? [], undefined, maxTags));
    writtenMicroItems.push(...sanitized);
    await store.transaction("rw", store.items, async () => {
      await store.items.where("emailId").anyOf(slice).delete();
      if (sanitized.length > 0) await store.items.bulkPut(sanitized);
    });
    heartbeat();
  }
  const microIdSet = new Set(microByEmail.keys());
  let effectiveAllEmails: readonly StoredEmail[] | undefined = opts?.preloadedEmails;
  if (effectiveAllEmails !== undefined && emailUpdates.length > 0) {
    const updateById = new Map(emailUpdates.map((email) => [email.id, email] as const));
    effectiveAllEmails = effectiveAllEmails.map((email) => updateById.get(email.id) ?? email);
  }
  let effectiveAllItems: readonly ExtractedItem[] | undefined = opts?.preloadedItems;
  if (effectiveAllItems !== undefined && (microIdSet.size > 0 || writtenMicroItems.length > 0)) {
    effectiveAllItems = [
      ...effectiveAllItems.filter((item) => !microIdSet.has(item.emailId)),
      ...writtenMicroItems,
    ];
  }

  if (opts?.skipReconcile !== true && getRunEpoch() === epoch && !aborted()) {
    const yieldMacrotask = (): Promise<void> => new Promise<void>((resolve) => setTimeout(resolve, 0));
    if (opts?.onFinalizingStage !== undefined && opts?.preloadedEmails === undefined) {
      opts.onFinalizingStage("reconciling_chains");
      await yieldMacrotask();
    }
    try {
      const reconcileEmails: readonly StoredEmail[] = effectiveAllEmails ?? await store.emails.toArray();
      const reconcileItems: readonly ExtractedItem[] = effectiveAllItems ?? await store.items.toArray();
      await reconcileEventChains(store, {
        projects: getProjectsSnapshot(),
        outputLanguage: config.global.output_language,
        preloadedEmails: reconcileEmails,
        preloadedItems: reconcileItems,
        onHeartbeat: heartbeat,
      });
      if (opts?.onFinalizingStage !== undefined) {
        opts.onFinalizingStage("cleaning_tags");
        await yieldMacrotask();
      }
      if (opts?.runTagCleanup === true && !aborted()) {
        try {
          await inspectAndCleanStoreTags(store, {
            overridesMap: opts.overridesMap,
            preloadedEmailIds: new Set(reconcileEmails.map((email) => email.id)),
            preloadedItems: reconcileItems,
            onHeartbeat: heartbeat,
          });
        } catch { /* tag sweep must never break finalization */ }
      }
      if (opts?.onFinalizingStage !== undefined) {
        opts.onFinalizingStage("refreshing_views");
        await yieldMacrotask();
      }
    } finally {
      opts?.onFinalizingStage?.(null);
    }
  }
  invalidateEmailIndex(store);
}
export async function applyIgnoreGateToReportParams(
  store: CleverInboxStore,
  params: GenerateReportParams,
): Promise<GenerateReportParams> {
  const rawSelection = await selectScopedData(store, params.timeScope, { ...(params.filters ?? {}), excludeIgnored: false });
  const ctx = await buildIgnoreContext(store, { preloadedItems: rawSelection.items });
  const { allowedEmails, allowedItems, excludedEmailIds } = filterBriefingCandidates(rawSelection.emails, rawSelection.items, ctx);
  const mergedExcludeIds = [...new Set([...(params.filters?.excludeEmailIds ?? []), ...excludedEmailIds])];
  const nextFilters = { ...(params.filters ?? {}), excludeEmailIds: mergedExcludeIds, excludeIgnored: true };
  const hasItemFilters = (nextFilters.ruleIds?.length ?? 0) > 0 || (nextFilters.eventKeyword?.trim().length ?? 0) > 0;
  const matchingEmailIds = new Set(allowedItems.map((item) => item.emailId));
  const emails = allowedEmails.filter((email) => !hasItemFilters || matchingEmailIds.has(email.id));
  const emailMap = new Map(emails.map((email) => [email.id, email] as const));
  const now = Date.now();
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;
  let hasTime = false;
  for (const email of emails) {
    hasTime = true;
    if (email.receivedAt < minTs) minTs = email.receivedAt;
    if (email.receivedAt > maxTs) maxTs = email.receivedAt;
  }
  for (const item of allowedItems) {
    hasTime = true;
    if (item.receivedAt < minTs) minTs = item.receivedAt;
    if (item.receivedAt > maxTs) maxTs = item.receivedAt;
  }
  const filteredSelection: ScopedSelection = {
    emails,
    items: allowedItems,
    emailMap,
    coveredFromTs: hasTime ? minTs : now,
    coveredToTs: hasTime ? maxTs : now,
    latestPreviousReport: rawSelection.latestPreviousReport,
  };
  return withPreloadedScopedSelection({ ...params, filters: nextFilters }, filteredSelection);
}
