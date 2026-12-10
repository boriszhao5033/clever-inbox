import { computeEmailId, getRunEpoch } from "../../index";
import type { CleverInboxStore, MailAdapter, RawEmail, StoredEmail } from "../../index";
import { cleanEmailStructured, type StructuredCleanResult } from "./emailContentCleaner";
import { distillCompactHtml, shouldTriggerCompactHtml } from "./compactHtmlDistiller";
import {
  CURRENT_BODY_SCHEMA_VERSION,
  getEmailBodyExt,
  getEmailBodyExtMap,
  needsLegacyBodyBackfill,
  saveEmailBodyExt,
  type StoredEmailBodyExt,
} from "./emailBodyStore";
import { getCleanupEpoch } from "./runtimeSupport";

export const MAX_STRUCTURED_CACHE_ENTRIES = 64;
const structuredCache = new Map<string, StructuredCleanResult>();

export function getStructuredCacheSize(): number {
  return structuredCache.size;
}

export function getCachedStructured(emailId: string): StructuredCleanResult | undefined {
  const cached = structuredCache.get(emailId);
  if (cached === undefined) return undefined;
  structuredCache.delete(emailId);
  structuredCache.set(emailId, cached);
  return cached;
}

export function rememberStructured(emailId: string, structured: StructuredCleanResult): void {
  structuredCache.delete(emailId);
  structuredCache.set(emailId, structured);
  while (structuredCache.size > MAX_STRUCTURED_CACHE_ENTRIES) {
    const oldest = structuredCache.keys().next().value;
    if (oldest === undefined) break;
    structuredCache.delete(oldest);
  }
}

export function evictStructuredCache(emailIds?: readonly string[]): void {
  if (emailIds === undefined) {
    structuredCache.clear();
    return;
  }
  for (const emailId of emailIds) structuredCache.delete(emailId);
}

export function resolveStructured(
  emailId: string,
  raw: RawEmail,
  blockedSenders?: readonly string[],
): StructuredCleanResult {
  return getCachedStructured(emailId) ?? cleanEmailStructured(raw, { blockedSenders });
}

export async function awaitAdapterPersistence(
  adapter: MailAdapter,
  emailId: string,
  rawId?: string,
): Promise<void> {
  const candidate = adapter as MailAdapter & { awaitRawPersistence?: (id: string) => Promise<void> };
  if (candidate.awaitRawPersistence === undefined) return;
  const primary = (rawId ?? emailId).trim();
  if (primary.length > 0) await candidate.awaitRawPersistence(primary);
  const secondary = emailId.trim();
  if (secondary.length > 0 && secondary !== primary) await candidate.awaitRawPersistence(secondary);
}

export async function awaitAllRawPersistence(adapter: MailAdapter): Promise<void> {
  const candidate = adapter as MailAdapter & { flushRawPersistence?: () => Promise<void> };
  if (candidate.flushRawPersistence !== undefined) await candidate.flushRawPersistence();
}

function isAbortError(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { name?: unknown }).name === "AbortError";
}

function sameEntries(left: unknown, right: unknown): boolean {
  return JSON.stringify(left) === JSON.stringify(right);
}

function samePersistedBody(existing: StoredEmailBodyExt, next: StoredEmailBodyExt): boolean {
  return existing.bodyHtml === next.bodyHtml
    && existing.bodyPlain === next.bodyPlain
    && existing.cleanViewMarkdown === next.cleanViewMarkdown
    && existing.bodySchemaVersion === next.bodySchemaVersion
    && existing.ingestionStatus === next.ingestionStatus
    && existing.compactHtml === next.compactHtml
    && sameEntries(existing.attachmentsMeta, next.attachmentsMeta)
    && sameEntries(existing.calendarEvent, next.calendarEvent)
    && sameEntries(existing.forwardedMessages, next.forwardedMessages)
    && sameEntries(existing.cidMap, next.cidMap)
    && sameEntries(existing.telemetry, next.telemetry);
}

async function saveBodyIfChanged(record: StoredEmailBodyExt): Promise<void> {
  const existing = await getEmailBodyExt(record.emailId);
  if (existing !== undefined && samePersistedBody(existing, record)) return;
  await saveEmailBodyExt(record);
}

export async function persistDualFormatFromRaw(
  store: CleverInboxStore,
  raw: RawEmail,
  blockedSenders?: readonly string[],
  existingEmail?: StoredEmail,
): Promise<{ cleaned: StructuredCleanResult; ext: StoredEmailBodyExt }> {
  const epoch = getCleanupEpoch();
  const runEpoch = getRunEpoch();
  const computedId = await computeEmailId(raw);
  const emailId = existingEmail?.id ?? (raw.id.trim().length > 0 ? raw.id : computedId);
  const cleaned = cleanEmailStructured(raw, { blockedSenders });
  const compactHtml = shouldTriggerCompactHtml(cleaned.telemetry, {
    hasBodyHtml: raw.htmlBody.trim().length > 0,
  })
    ? distillCompactHtml(raw.htmlBody, 6000)
    : undefined;
  const buildExt = (id: string): StoredEmailBodyExt => ({
    emailId: id,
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
    compactHtml,
    updatedAt: Date.now(),
  });
  const ext = buildExt(emailId);
  if (getCleanupEpoch() !== epoch || getRunEpoch() !== runEpoch || (await store.hasTombstone(emailId))) {
    return { cleaned, ext };
  }
  rememberStructured(emailId, cleaned);
  rememberStructured(computedId, cleaned);
  await saveBodyIfChanged(ext);
  if (computedId !== emailId) await saveBodyIfChanged(buildExt(computedId));
  const latest = await store.emails.get(emailId);
  if (latest !== undefined && getCleanupEpoch() === epoch && getRunEpoch() === runEpoch && !(await store.hasTombstone(emailId))) {
    await store.emails.put({
      ...latest,
      cleanMarkdown: cleaned.cleanMarkdown,
      rawPlainText: cleaned.rawPlainText,
      linkMap: cleaned.linkMap,
      attachments: cleaned.attachments,
      inlineImageCount: raw.inlineImageCount,
      largeImages: raw.largeImages,
      specialType: cleaned.specialType,
      otpCode: cleaned.otpCode,
      otpSentence: cleaned.otpSentence,
    });
  }
  return { cleaned, ext };
}

async function readRaw(adapter: MailAdapter, email: StoredEmail): Promise<RawEmail | null> {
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
  } catch (error) {
    if (isAbortError(error)) throw error;
    return null;
  }
}

export async function backfillSingleEmailBody(
  deps: { store: CleverInboxStore; adapter: MailAdapter },
  emailId: string,
): Promise<boolean> {
  if (await deps.store.hasTombstone(emailId)) return false;
  const email = await deps.store.emails.get(emailId);
  if (email === undefined) return false;
  const raw = await readRaw(deps.adapter, email);
  if (raw === null) return false;
  const scopedRaw: RawEmail = { ...raw, id: email.id };
  if (getCachedStructured(email.id) === undefined) {
    const blockedSenders = (await deps.store.getConfig()).global.blocked_senders;
    await persistDualFormatFromRaw(deps.store, scopedRaw, blockedSenders, email);
  }
  return true;
}

export interface BackfillProgressOptions {
  onProgress?: (done: number, total: number) => void;
  signal?: AbortSignal;
  minReceivedAt?: number;
  limit?: number;
}

export interface BackfillResult {
  scanned: number;
  updated: number;
  skipped: number;
}

export async function backfillLegacyBodies(
  deps: { store: CleverInboxStore; adapter: MailAdapter },
  opts?: BackfillProgressOptions,
): Promise<BackfillResult> {
  const emails = await deps.store.emails.toArray();
  const blockedIds = await deps.store.getTombstoneIdSet();
  const minReceivedAt = opts?.minReceivedAt;
  const scoped = minReceivedAt === undefined
    ? emails
    : emails.filter((email) => email.receivedAt >= minReceivedAt);
  const extMap = await getEmailBodyExtMap(scoped.map((email) => email.id));
  let candidates = scoped.filter((email) => !blockedIds.has(email.id) && needsLegacyBodyBackfill(email, extMap.get(email.id)));
  if (opts?.limit !== undefined) candidates = candidates.slice(0, opts.limit);
  let updated = 0;
  let skipped = 0;
  let done = 0;
  for (const email of candidates) {
    if (opts?.signal?.aborted === true) break;
    const ok = await backfillSingleEmailBody(deps, email.id);
    if (ok) updated += 1;
    else skipped += 1;
    done += 1;
    opts?.onProgress?.(done, candidates.length);
  }
  return { scanned: candidates.length, updated, skipped };
}