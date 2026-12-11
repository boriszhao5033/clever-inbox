import type { StoredEmail } from "../types/email";
import type { Stage2BatchTask } from "./microBatchPrompts";
import { detectHighComplexityEmail } from "./factAnchorVerifier";
import { registerWorkerAbort } from "./runEpoch";

export interface DehydratedEmail {
  dehydratedBody: string;
  dedupKey: string;
  hash: string;
}

export interface DehydrateOptions {
  signal?: AbortSignal;
  epoch?: number;
  chunkSize?: number;
}

export interface DehydratedEmailResult {
  email: StoredEmail;
  dehydratedBody: string;
  dedupKey: string;
  hash: string;
}

export interface BroadcastCloneGroup {
  primary: StoredEmail;
  clones: StoredEmail[];
}

export function fnv1aHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

const CJK_CHAR = /[\u3000-\u303F\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/;

/**
 * Bilingual prompt-token estimator. CJK ideographs/kana/fullwidth glyphs encode
 * far denser than latin ASCII, so they are weighted at 1.15 tokens per char while
 * all other characters (latin, digits, punctuation, whitespace) are cheap at 0.28.
 */
export function estimatePromptTokens(text: string): number {
  if (text.length === 0) return 0;
  let cjkChars = 0;
  let otherChars = 0;
  for (const char of text) {
    if (CJK_CHAR.test(char)) cjkChars += 1;
    else otherChars += 1;
  }
  return Math.ceil(cjkChars * 1.15 + otherChars * 0.28);
}

const REPLY_MARKERS: readonly RegExp[] = [
  /^\s*On\s.+\bwrote:\s*$/i,
  /^\s*-{2,}\s*Original Message\s*-{2,}\s*$/i,
  /^\s*-{2,}\s*原始邮件\s*-{2,}\s*$/i,
  /^\s*From:\s.+/i,
];
const CONFIDENTIAL_LINE = /(?:confidentiality notice|this email and any attachments .*confidential|privileged and confidential|for the intended recipient only|免责声明|保密声明|本邮件.{0,12}保密)/i;
const TRACKING_PARAM = /^(?:utm_|spm|fbclid|gclid|mc_|_ga|_gl|ref|ref_|token|sig|signature|expires|exp)/i;

function stripTrackingUrls(text: string): string {
  return text.replace(/https?:\/\/[^\s)\]>"']+/gi, (url: string) => {
    const queryIndex = url.indexOf("?");
    if (queryIndex < 0) return url;
    const base = url.slice(0, queryIndex);
    const query = url.slice(queryIndex + 1);
    const kept = query.split("&").filter((pair) => {
      const eq = pair.indexOf("=");
      const key = (eq < 0 ? pair : pair.slice(0, eq)).trim();
      const value = eq < 0 ? "" : pair.slice(eq + 1);
      if (TRACKING_PARAM.test(key)) return false;
      if (value.length > 40) return false;
      return true;
    });
    if (url.length > 80 && kept.length === 0) return base;
    return kept.length > 0 ? `${base}?${kept.join("&")}` : base;
  });
}

function stripHistoryAndDisclaimers(markdown: string): string {
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  let cut = lines.length;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    if (REPLY_MARKERS.some((marker) => marker.test(line))) { cut = index; break; }
    if (/^\s*发件人\s*[:：]/.test(line) && lines.slice(index, index + 5).some((next) => /发送时间/.test(next))) {
      cut = index;
      break;
    }
  }
  let kept = lines.slice(0, cut);
  let lastNonQuote = kept.length - 1;
  while (lastNonQuote >= 0 && /^\s*>/.test(kept[lastNonQuote] ?? "")) lastNonQuote -= 1;
  if (kept.length - 1 - lastNonQuote > 3) kept = kept.slice(0, lastNonQuote + 1);
  kept = kept.filter((line) => !CONFIDENTIAL_LINE.test(line));
  return kept.join("\n").replace(/[ \t]+\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

export function normalizeSender(sender: string): string {
  const match = /[^\s<>@,;]+@[^\s<>@,;]+/.exec(sender);
  return (match?.[0] ?? sender).trim().toLowerCase();
}

export function normalizeSubject(subject: string): string {
  return subject
    .replace(/^(?:(?:re|fw|fwd|回复|转发)\s*[:：]\s*)+/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

/**
 * Zero-loss markdown dehydration: strips marketing tracking query strings, folded
 * historical reply chains and corporate confidentiality footers, then computes a
 * deterministic `dedupKey` for "wash one to copy many" broadcast grouping.
 */
export function dehydrateEmailMarkdown(markdown: string, subject: string, sender: string): DehydratedEmail {
  const withoutTracking = stripTrackingUrls(markdown);
  const dehydratedBody = stripHistoryAndDisclaimers(withoutTracking);
  const hash = fnv1aHash(dehydratedBody);
  const dedupKey = `${normalizeSender(sender)}::${normalizeSubject(subject)}::${hash}`;
  return { dehydratedBody, dedupKey, hash };
}

interface CachedDehydration {
  sourceLength: number;
  sourceHead: string;
  sourceTail: string;
  subject: string;
  sender: string;
  result: DehydratedEmail;
}

export const MAX_DEHYDRATED_CACHE_ENTRIES = 256;

const dehydratedEmailCache = new Map<string, CachedDehydration>();

export function getDehydratedEmailCacheSize(): number {
  return dehydratedEmailCache.size;
}

function cacheFingerprint(markdown: string): { sourceLength: number; sourceHead: string; sourceTail: string } {
  return {
    sourceLength: markdown.length,
    sourceHead: markdown.slice(0, 32),
    sourceTail: markdown.slice(-32),
  };
}

function evictOverflow(): void {
  while (dehydratedEmailCache.size > MAX_DEHYDRATED_CACHE_ENTRIES) {
    const oldest = dehydratedEmailCache.keys().next().value;
    if (oldest === undefined) break;
    dehydratedEmailCache.delete(oldest);
  }
}

/**
 * Run-scoped, LRU-bounded single-pass dehydration cache (max 256 entries). Every
 * pipeline stage that needs the same email body (broadcast de-duplication, batch
 * clustering, bridge enrichment) reuses the result so the regex dehydration runs
 * exactly once per unique body. A cache hit promotes the entry to most-recently
 * used; a cache write evicts the oldest entries once the bound is exceeded. The
 * light fingerprint (length + head/tail + subject + sender) guards against a
 * stale read if the source projection changed between stages.
 */
export function getCachedDehydratedEmail(
  emailId: string,
  markdown: string,
  subject: string,
  sender: string,
): DehydratedEmail {
  const fingerprint = cacheFingerprint(markdown);
  const existing = dehydratedEmailCache.get(emailId);
  if (existing !== undefined
    && existing.sourceLength === fingerprint.sourceLength
    && existing.sourceHead === fingerprint.sourceHead
    && existing.sourceTail === fingerprint.sourceTail
    && existing.subject === subject
    && existing.sender === sender) {
    dehydratedEmailCache.delete(emailId);
    dehydratedEmailCache.set(emailId, existing);
    return existing.result;
  }
  const result = dehydrateEmailMarkdown(markdown, subject, sender);
  if (dehydratedEmailCache.has(emailId)) dehydratedEmailCache.delete(emailId);
  dehydratedEmailCache.set(emailId, { ...fingerprint, subject, sender, result });
  evictOverflow();
  return result;
}

export function clearDehydratedEmailCache(emailIds?: readonly string[]): void {
  if (emailIds === undefined) {
    dehydratedEmailCache.clear();
    return;
  }
  for (const emailId of emailIds) dehydratedEmailCache.delete(emailId);
}

function abortError(): Error {
  const error = new Error("Email dehydration aborted");
  error.name = "LLMAbortError";
  return error;
}

/**
 * Batched, abortable dehydration scheduler. Runs purely on the main thread with a
 * ~16-20ms time-slice budget so the UI can paint, and reuses the run-scoped cache
 * so a body is regex-dehydrated at most once across packing, clustering and
 * bridge enrichment. The historical name is kept for API compatibility.
 */
export async function dehydrateEmailsInWorker(
  emails: readonly StoredEmail[],
  opts?: DehydrateOptions,
): Promise<DehydratedEmailResult[]> {
  const signal = opts?.signal;
  const epoch = opts?.epoch;
  let aborted = false;
  const registration = epoch === undefined ? undefined : registerWorkerAbort(epoch, () => { aborted = true; });
  const chunkSize = Math.max(8, opts?.chunkSize ?? 64);
  let sliceStart = Date.now();
  try {
    const results: DehydratedEmailResult[] = [];
    for (let index = 0; index < emails.length; index += 1) {
      if (aborted || signal?.aborted === true) throw abortError();
      const email = emails[index];
      if (email !== undefined) {
        const dehydrated = getCachedDehydratedEmail(email.id, email.cleanMarkdown, email.subject, email.sender);
        results.push({
          email,
          dehydratedBody: dehydrated.dehydratedBody,
          hash: dehydrated.hash,
          dedupKey: dehydrated.dedupKey,
        });
      }
      if ((index + 1) % chunkSize === 0 || Date.now() - sliceStart >= 18) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        sliceStart = Date.now();
        if (aborted || signal?.aborted) throw abortError();
      }
    }
    return results;
  } finally {
    registration?.dispose();
  }
}

/**
 * "Wash one to copy many" broadcast deduplicator. Emails with an identical
 * (normalized sender + normalized subject + dehydrated body hash) collapse into a
 * single primary (sent to the model) plus clone siblings (receive the result).
 */
export function groupIdenticalBroadcastEmails(emails: readonly StoredEmail[]): BroadcastCloneGroup[] {
  const groups = new Map<string, StoredEmail[]>();
  const order: string[] = [];
  for (const email of emails) {
    const { dedupKey } = getCachedDehydratedEmail(email.id, email.cleanMarkdown, email.subject, email.sender);
    const bucket = groups.get(dedupKey);
    if (bucket === undefined) {
      groups.set(dedupKey, [email]);
      order.push(dedupKey);
    } else {
      bucket.push(email);
    }
  }
  const result: BroadcastCloneGroup[] = [];
  for (const key of order) {
    const list = groups.get(key) ?? [];
    const primary = list[0];
    if (primary === undefined) continue;
    result.push({ primary, clones: list.slice(1) });
  }
  return result;
}

export interface Stage1PackOptions {
  http11ProxyClamped?: boolean;
  maxBatchInputTokens?: number;
}

export interface AsyncDedupeOptions extends Stage1PackOptions {
  signal?: AbortSignal;
  epoch?: number;
  timeBudgetMs?: number;
}

/** Time-sliced variant used by large runs so the main thread paints between chunks. */
export async function groupIdenticalBroadcastEmailsAsync(
  emails: readonly StoredEmail[],
  opts?: AsyncDedupeOptions,
): Promise<BroadcastCloneGroup[]> {
  const groups = new Map<string, StoredEmail[]>();
  const order: string[] = [];
  const budget = Math.max(4, opts?.timeBudgetMs ?? 18);
  let sliceStart = Date.now();
  for (let index = 0; index < emails.length; index += 1) {
    if (opts?.signal?.aborted === true) throw abortError();
    const email = emails[index];
    if (email === undefined) continue;
    const { dedupKey } = getCachedDehydratedEmail(email.id, email.cleanMarkdown, email.subject, email.sender);
    const bucket = groups.get(dedupKey);
    if (bucket === undefined) {
      groups.set(dedupKey, [email]);
      order.push(dedupKey);
    } else {
      bucket.push(email);
    }
    if (Date.now() - sliceStart >= budget) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sliceStart = Date.now();
      if (opts?.signal?.aborted) throw abortError();
    }
  }
  const result: BroadcastCloneGroup[] = [];
  for (const key of order) {
    const list = groups.get(key) ?? [];
    const primary = list[0];
    if (primary === undefined) continue;
    result.push({ primary, clones: list.slice(1) });
  }
  return result;
}

function senderDomain(sender: string): string {
  const normalized = normalizeSender(sender);
  const at = normalized.lastIndexOf("@");
  if (at < 0) return normalized;
  const host = normalized.slice(at + 1);
  const labels = host.split(".").filter((label) => label.length > 0);
  if (labels.length <= 2) return labels.join(".");
  return labels.slice(-2).join(".");
}

function subjectSkeleton(subject: string): string {
  return normalizeSubject(subject)
    .replace(/\d+/g, "#")
    .replace(/[^a-z0-9\u4e00-\u9fff#]+/g, " ")
    .trim()
    .slice(0, 80);
}

const STAGE1_ENVELOPE_RESERVE_TOKENS = 1_100;
const STAGE1_DEFAULT_MAX_BATCH_INPUT_TOKENS = 6_500;
const STAGE1_LIGHT_MAX_BATCH_SIZE = 14;
const STAGE1_LIGHT_MAX_BATCH_SIZE_HTTP11 = 16;
const STAGE1_HEAVY_MAX_BATCH_SIZE = 6;
const STAGE1_HEAVY_CHAR_THRESHOLD = 3_200;
const STAGE1_HEAVY_ITEM_TOKEN_THRESHOLD = 900;
const STAGE1_SINGLE_EMAIL_TOKEN_THRESHOLD = 3_800;
const STAGE1_BLOCK_ESTIMATE_CHARS = 2_800;
const STAGE1_ORPHAN_MERGE_TOKEN_SLACK = 400;

function resolveEmailTokenBudget(opts?: Stage1PackOptions): number {
  const maxInputTokens = opts?.maxBatchInputTokens ?? STAGE1_DEFAULT_MAX_BATCH_INPUT_TOKENS;
  return Math.max(2_000, maxInputTokens - STAGE1_ENVELOPE_RESERVE_TOKENS);
}

function estimateStage1ItemTokens(email: StoredEmail): number {
  return estimatePromptTokens(email.cleanMarkdown.slice(0, STAGE1_BLOCK_ESTIMATE_CHARS))
    + estimatePromptTokens(email.subject)
    + estimatePromptTokens(email.sender)
    + 45;
}

interface Stage1PackerState {
  light: StoredEmail[][];
  heavy: StoredEmail[][];
  currentLight: StoredEmail[];
  currentLightTokens: number;
  currentHeavy: StoredEmail[];
  currentHeavyTokens: number;
}

function createStage1PackerState(): Stage1PackerState {
  return {
    light: [],
    heavy: [],
    currentLight: [],
    currentLightTokens: 0,
    currentHeavy: [],
    currentHeavyTokens: 0,
  };
}

function flushStage1Light(state: Stage1PackerState): void {
  if (state.currentLight.length === 0) return;
  state.light.push(state.currentLight);
  state.currentLight = [];
  state.currentLightTokens = 0;
}

function flushStage1Heavy(state: Stage1PackerState): void {
  if (state.currentHeavy.length === 0) return;
  state.heavy.push(state.currentHeavy);
  state.currentHeavy = [];
  state.currentHeavyTokens = 0;
}

function pushStage1Email(
  state: Stage1PackerState,
  email: StoredEmail,
  opts: Stage1PackOptions | undefined,
  emailTokenBudget: number,
): void {
  const size = email.cleanMarkdown.length;
  const itemTokens = estimateStage1ItemTokens(email);
  if (itemTokens > STAGE1_SINGLE_EMAIL_TOKEN_THRESHOLD) {
    flushStage1Light(state);
    flushStage1Heavy(state);
    state.heavy.push([email]);
    return;
  }
  const heavy = size > STAGE1_HEAVY_CHAR_THRESHOLD
    || itemTokens > STAGE1_HEAVY_ITEM_TOKEN_THRESHOLD
    || detectHighComplexityEmail(email);
  if (heavy) {
    const countExceeded = state.currentHeavy.length >= STAGE1_HEAVY_MAX_BATCH_SIZE;
    const tokenExceeded = state.currentHeavy.length > 0 && state.currentHeavyTokens + itemTokens > emailTokenBudget;
    if (countExceeded || tokenExceeded) flushStage1Heavy(state);
    state.currentHeavy.push(email);
    state.currentHeavyTokens += itemTokens;
    return;
  }
  const lightCap = opts?.http11ProxyClamped === true
    ? STAGE1_LIGHT_MAX_BATCH_SIZE_HTTP11
    : STAGE1_LIGHT_MAX_BATCH_SIZE;
  const countExceeded = state.currentLight.length >= lightCap;
  const tokenExceeded = state.currentLight.length > 0 && state.currentLightTokens + itemTokens > emailTokenBudget;
  if (countExceeded || tokenExceeded) flushStage1Light(state);
  state.currentLight.push(email);
  state.currentLightTokens += itemTokens;
}

function stage1BatchTokens(batch: readonly StoredEmail[]): number {
  let tokens = 0;
  for (const email of batch) tokens += estimateStage1ItemTokens(email);
  return tokens;
}

/**
 * Merges a trailing single-email fragment batch into the previous batch of the
 * SAME queue when the merged tokens stay within the per-batch budget plus a
 * small slack. This removes the 1-email micro-batches that cluster boundaries
 * otherwise produce without ever mixing the light and heavy lanes, which must
 * stay decoupled so the light fast lane can dispatch ahead of slow heavy work.
 */
function mergeStage1QueueOrphanTail(batches: StoredEmail[][], cap: number, tokenCeiling: number): void {
  const tail = batches[batches.length - 1];
  if (tail === undefined || tail.length !== 1) return;
  const orphan = tail[0];
  if (orphan === undefined) return;
  const previous = batches[batches.length - 2];
  if (previous === undefined || previous.length >= cap) return;
  const orphanTokens = estimateStage1ItemTokens(orphan);
  if (stage1BatchTokens(previous) + orphanTokens > tokenCeiling) return;
  previous.push(orphan);
  batches.pop();
}

function mergeStage1OrphanTails(
  state: Stage1PackerState,
  totalEmails: number,
  emailTokenBudget: number,
  lightCap: number,
): void {
  if (totalEmails <= 1) return;
  const ceiling = emailTokenBudget + STAGE1_ORPHAN_MERGE_TOKEN_SLACK;
  mergeStage1QueueOrphanTail(state.light, lightCap, ceiling);
  mergeStage1QueueOrphanTail(state.heavy, STAGE1_HEAVY_MAX_BATCH_SIZE, ceiling);
}

function finalizeStage1Packing(
  state: Stage1PackerState,
  totalEmails: number,
  emailTokenBudget: number,
  opts: Stage1PackOptions | undefined,
): StoredEmail[][] {
  flushStage1Light(state);
  flushStage1Heavy(state);
  const lightCap = opts?.http11ProxyClamped === true
    ? STAGE1_LIGHT_MAX_BATCH_SIZE_HTTP11
    : STAGE1_LIGHT_MAX_BATCH_SIZE;
  mergeStage1OrphanTails(state, totalEmails, emailTokenBudget, lightCap);
  return interleaveStage1BatchesWrr(state.light, state.heavy);
}

/**
 * Global Weighted Round-Robin interleave: strictly 3 light (simple/routine)
 * batches to 1 heavy (complex/long/oversized) batch, appending whichever queue
 * remains once the other is drained. This prevents consecutive heavy batches from
 * occupying every concurrent slot at the same instant.
 */
export function interleaveStage1BatchesWrr(
  lightBatches: readonly StoredEmail[][],
  heavyBatches: readonly StoredEmail[][],
): StoredEmail[][] {
  const out: StoredEmail[][] = [];
  let lightIndex = 0;
  let heavyIndex = 0;
  while (lightIndex < lightBatches.length || heavyIndex < heavyBatches.length) {
    for (let slot = 0; slot < 3 && lightIndex < lightBatches.length; slot += 1) {
      const batch = lightBatches[lightIndex];
      lightIndex += 1;
      if (batch !== undefined) out.push(batch);
    }
    if (heavyIndex < heavyBatches.length) {
      const batch = heavyBatches[heavyIndex];
      heavyIndex += 1;
      if (batch !== undefined) out.push(batch);
    }
  }
  return out;
}

/**
 * Cluster-aware smart Stage-1 packing. Groups by sender domain + normalized
 * subject skeleton, then packs simple/routine mail at 14 (16 on HTTP/1.1-clamped
 * local proxies) and complex/long mail at 4-6 per batch using independent light
 * and heavy accumulators, so alternating simple/complex mail no longer fragments
 * batches. Every batch stays bounded by the per-batch input token budget (default
 * 6,500 total including the 1,100-token system-prompt/envelope reserve). Only an
 * extreme single email above ~3,800 block tokens becomes its own heavy batch;
 * long mail that still fits the budget streams at 4-6 per batch. A trailing
 * 1-email fragment is merged into an adjacent batch when it stays within budget.
 * Batches are finally interleaved with a global 3:1 light:heavy weighted
 * round-robin.
 */
export function clusterAndPackStage1Batches(
  emails: readonly StoredEmail[],
  opts?: Stage1PackOptions,
): StoredEmail[][] {
  const clusters = new Map<string, StoredEmail[]>();
  const order: string[] = [];
  for (const email of emails) {
    const key = `${senderDomain(email.sender)}::${subjectSkeleton(email.subject)}`;
    const bucket = clusters.get(key);
    if (bucket === undefined) { clusters.set(key, [email]); order.push(key); }
    else bucket.push(email);
  }
  const emailTokenBudget = resolveEmailTokenBudget(opts);
  const state = createStage1PackerState();
  for (const key of order) {
    const bucket = clusters.get(key) ?? [];
    bucket.sort((left, right) => right.receivedAt - left.receivedAt);
    for (const email of bucket) pushStage1Email(state, email, opts, emailTokenBudget);
  }
  return finalizeStage1Packing(state, emails.length, emailTokenBudget, opts);
}

/** Time-sliced variant of the smart cluster packer for large candidate sets. */
export async function clusterAndPackStage1BatchesAsync(
  emails: readonly StoredEmail[],
  opts?: AsyncDedupeOptions,
): Promise<StoredEmail[][]> {
  const clusters = new Map<string, StoredEmail[]>();
  const order: string[] = [];
  const budget = Math.max(4, opts?.timeBudgetMs ?? 18);
  let sliceStart = Date.now();
  for (let index = 0; index < emails.length; index += 1) {
    if (opts?.signal?.aborted === true) throw abortError();
    const email = emails[index];
    if (email === undefined) continue;
    const key = `${senderDomain(email.sender)}::${subjectSkeleton(email.subject)}`;
    const bucket = clusters.get(key);
    if (bucket === undefined) { clusters.set(key, [email]); order.push(key); }
    else bucket.push(email);
    if (Date.now() - sliceStart >= budget) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sliceStart = Date.now();
      if (opts?.signal?.aborted) throw abortError();
    }
  }
  const emailTokenBudget = resolveEmailTokenBudget(opts);
  const state = createStage1PackerState();
  for (const key of order) {
    const bucket = clusters.get(key) ?? [];
    bucket.sort((left, right) => right.receivedAt - left.receivedAt);
    for (let index = 0; index < bucket.length; index += 1) {
      if (opts?.signal?.aborted === true) throw abortError();
      const email = bucket[index];
      if (email !== undefined) pushStage1Email(state, email, opts, emailTokenBudget);
      if (Date.now() - sliceStart >= budget) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
        sliceStart = Date.now();
        if (opts?.signal?.aborted) throw abortError();
      }
    }
  }
  return finalizeStage1Packing(state, emails.length, emailTokenBudget, opts);
}

const STAGE2_MAX_EMAILS_PER_BATCH = 6;
const STAGE2_MAX_TASKS_PER_BATCH = 8;
const STAGE2_MAX_EVENTS_PER_EMAIL = 6;
const STAGE2_MAX_BATCH_INPUT_TOKENS = 6_500;
const STAGE2_SINGLE_EMAIL_CHAR_THRESHOLD = 8_000;
const STAGE2_SINGLE_EMAIL_TOKEN_THRESHOLD = 3_800;
const STAGE2_BLOCK_ESTIMATE_CHARS = 4_800;
const STAGE2_TASK_TOKENS_RESERVE = 60;

interface Stage2EmailBucket {
  tasks: Stage2BatchTask[];
  tokens: number;
  standalone: boolean;
}

/**
 * Stage-2 dynamic packing keyed by `email.id`: every event of one email travels
 * in the same request, so the 4,800-char body is counted and sent only once per
 * email id. Batches target 4-6 distinct emails (max 6 emails, max 8 tasks) within
 * the 6,500-token input budget. Oversized single emails (above 8,000 chars or
 * ~3,800 body tokens) keep their whole event group in one standalone request.
 * Only an extreme single email with more than 6 events is chunked by 6.
 */
export function packStage2DynamicBatches(tasks: readonly Stage2BatchTask[]): Stage2BatchTask[][] {
  const groups = new Map<string, Stage2BatchTask[]>();
  for (const task of tasks) {
    const bucket = groups.get(task.email.id);
    if (bucket === undefined) groups.set(task.email.id, [task]);
    else bucket.push(task);
  }
  const orderedGroups = [...groups.values()];
  orderedGroups.sort((left, right) => {
    const leftHead = left[0];
    const rightHead = right[0];
    if (leftHead === undefined || rightHead === undefined) return 0;
    return (leftHead.email.receivedAt - rightHead.email.receivedAt) || leftHead.email.id.localeCompare(rightHead.email.id);
  });
  const buckets: Stage2EmailBucket[] = [];
  for (const group of orderedGroups) {
    group.sort((left, right) => left.eventIndex - right.eventIndex || left.itemKey.localeCompare(right.itemKey));
    const head = group[0];
    if (head === undefined) continue;
    const email = head.email;
    const bodyTokens = estimatePromptTokens(email.cleanMarkdown.slice(0, STAGE2_BLOCK_ESTIMATE_CHARS));
    const standalone = email.cleanMarkdown.length > STAGE2_SINGLE_EMAIL_CHAR_THRESHOLD
      || bodyTokens > STAGE2_SINGLE_EMAIL_TOKEN_THRESHOLD;
    for (let offset = 0; offset < group.length; offset += STAGE2_MAX_EVENTS_PER_EMAIL) {
      const chunk = group.slice(offset, offset + STAGE2_MAX_EVENTS_PER_EMAIL);
      const excerptTokens = chunk.reduce((sum, task) => sum + estimatePromptTokens(task.event.excerpt) + STAGE2_TASK_TOKENS_RESERVE, 0);
      buckets.push({ tasks: chunk, tokens: bodyTokens + excerptTokens, standalone });
    }
  }
  const batches: Stage2BatchTask[][] = [];
  let current: Stage2BatchTask[] = [];
  let currentEmails = 0;
  let currentTokens = 0;
  const flush = (): void => {
    if (current.length > 0) { batches.push(current); current = []; currentEmails = 0; currentTokens = 0; }
  };
  for (const bucket of buckets) {
    if (bucket.standalone) {
      flush();
      batches.push(bucket.tasks);
      continue;
    }
    const exceedsEmails = currentEmails + 1 > STAGE2_MAX_EMAILS_PER_BATCH;
    const exceedsTasks = current.length + bucket.tasks.length > STAGE2_MAX_TASKS_PER_BATCH;
    const exceedsTokens = current.length > 0 && currentTokens + bucket.tokens > STAGE2_MAX_BATCH_INPUT_TOKENS;
    if (current.length > 0 && (exceedsEmails || exceedsTasks || exceedsTokens)) flush();
    current.push(...bucket.tasks);
    currentEmails += 1;
    currentTokens += bucket.tokens;
  }
  flush();
  return batches;
}