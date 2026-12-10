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

function canUseWorker(): boolean {
  return typeof Worker === "function"
    && typeof Blob === "function"
    && typeof URL !== "undefined"
    && typeof URL.createObjectURL === "function";
}

async function hashBodiesInWorker(bodies: readonly string[]): Promise<string[] | null> {
  if (!canUseWorker() || bodies.length === 0) return null;
  const script = "const fnv=(s)=>{let h=0x811c9dc5;for(let i=0;i<s.length;i++){h^=s.charCodeAt(i);h=Math.imul(h,0x01000193);}return (h>>>0).toString(16).padStart(8,\"0\");};self.onmessage=(e)=>{const b=e.data;self.postMessage(b.map(fnv));};";
  let worker: Worker | undefined;
  let url = "";
  try {
    const blob = new Blob([script], { type: "application/javascript" });
    url = URL.createObjectURL(blob);
    worker = new Worker(url);
    const activeWorker = worker;
    return await new Promise<string[]>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("dehydrate worker timeout")), 1500);
      activeWorker.onmessage = (event: MessageEvent) => {
        clearTimeout(timer);
        const data: unknown = event.data;
        if (Array.isArray(data)) resolve(data.map((value) => String(value)));
        else reject(new Error("bad dehydrate worker result"));
      };
      activeWorker.onerror = () => { clearTimeout(timer); reject(new Error("dehydrate worker error")); };
      activeWorker.postMessage([...bodies]);
    });
  } catch {
    return null;
  } finally {
    worker?.terminate();
    if (url.length > 0) { try { URL.revokeObjectURL(url); } catch { /* ignore */ } }
  }
}

function abortError(): Error {
  const error = new Error("Email dehydration aborted");
  error.name = "LLMAbortError";
  return error;
}

/**
 * Batched, abortable dehydration scheduler. Uses an inline Blob Web Worker to
 * offload hashing when the runtime supports it, and transparently falls back to
 * async chunked main-thread execution in Node / JSDOM so Vitest stays stable.
 */
export async function dehydrateEmailsInWorker(
  emails: readonly StoredEmail[],
  opts?: DehydrateOptions,
): Promise<DehydratedEmailResult[]> {
  const signal = opts?.signal;
  const epoch = opts?.epoch;
  let aborted = false;
  const registration = epoch === undefined ? undefined : registerWorkerAbort(epoch, () => { aborted = true; });
  try {
    const prepared: { email: StoredEmail; dehydrated: DehydratedEmail }[] = [];
    const chunkSize = Math.max(8, opts?.chunkSize ?? 64);
    for (let index = 0; index < emails.length; index += 1) {
      if (aborted || signal?.aborted === true) throw abortError();
      const email = emails[index];
      if (email !== undefined) {
        prepared.push({ email, dehydrated: dehydrateEmailMarkdown(email.cleanMarkdown, email.subject, email.sender) });
      }
      if ((index + 1) % chunkSize === 0) await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
    if (aborted || signal?.aborted === true) throw abortError();
    const workerHashes = await hashBodiesInWorker(prepared.map((entry) => entry.dehydrated.dehydratedBody));
    return prepared.map((entry, index) => {
      const hash = workerHashes?.[index] ?? entry.dehydrated.hash;
      return {
        email: entry.email,
        dehydratedBody: entry.dehydrated.dehydratedBody,
        hash,
        dedupKey: entry.dehydrated.dedupKey,
      };
    });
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
    const { dedupKey } = dehydrateEmailMarkdown(email.cleanMarkdown, email.subject, email.sender);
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

/**
 * Cluster-aware stage-1 packing: group by sender domain + normalized subject
 * skeleton, then pack simple short mail at 14-18 per batch and shrink complex /
 * very long mail to 5-6 (single-email batch above 12,000 chars).
 */
export function clusterAndPackStage1Batches(emails: readonly StoredEmail[]): StoredEmail[][] {
  const clusters = new Map<string, StoredEmail[]>();
  const order: string[] = [];
  for (const email of emails) {
    const key = `${senderDomain(email.sender)}::${subjectSkeleton(email.subject)}`;
    const bucket = clusters.get(key);
    if (bucket === undefined) { clusters.set(key, [email]); order.push(key); }
    else bucket.push(email);
  }
  const ordered: StoredEmail[] = [];
  for (const key of order) {
    const bucket = clusters.get(key) ?? [];
    bucket.sort((left, right) => right.receivedAt - left.receivedAt);
    ordered.push(...bucket);
  }
  const batches: StoredEmail[][] = [];
  let current: StoredEmail[] = [];
  let currentComplex = false;
  let currentChars = 0;
  const flush = (): void => {
    if (current.length > 0) { batches.push(current); current = []; currentChars = 0; currentComplex = false; }
  };
  for (const email of ordered) {
    const size = email.cleanMarkdown.length;
    if (size > 12_000) { flush(); batches.push([email]); continue; }
    const complex = size > 3_500 || detectHighComplexityEmail(email);
    if (current.length === 0) {
      currentComplex = complex;
    } else if (currentComplex !== complex) {
      flush();
      currentComplex = complex;
    } else {
      const maxCount = currentComplex ? 6 : 16;
      if (current.length >= maxCount) flush();
    }
    current.push(email);
    currentChars += size;
    if (!currentComplex && currentChars > 48_000) flush();
  }
  flush();
  return batches;
}

/** Stage-2 dynamic packing: 4-6 tasks per batch, never splitting one email. */
export function packStage2DynamicBatches(tasks: readonly Stage2BatchTask[]): Stage2BatchTask[][] {
  const ordered = [...tasks].sort((left, right) =>
    left.email.receivedAt - right.email.receivedAt
    || left.itemKey.localeCompare(right.itemKey));
  const batches: Stage2BatchTask[][] = [];
  let current: Stage2BatchTask[] = [];
  let currentChars = 0;
  const flush = (): void => {
    if (current.length > 0) { batches.push(current); current = []; currentChars = 0; }
  };
  for (const task of ordered) {
    const size = task.email.cleanMarkdown.length + task.event.excerpt.length + 300;
    if (size > 8_000) { flush(); batches.push([task]); continue; }
    if (current.length >= 6) flush();
    else if (current.some((existing) => existing.email.id === task.email.id)) flush();
    else if (currentChars + size > 28_000 && current.length > 0) flush();
    current.push(task);
    currentChars += size;
  }
  flush();
  return batches;
}