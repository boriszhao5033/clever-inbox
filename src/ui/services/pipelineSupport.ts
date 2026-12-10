import { extractDirtyJson, capEmailMarkdown } from "../../index";
import type { CleverInboxStore, EmailMeta, RawEmail, StoredEmail } from "../../index";
import { buildAiPreprocessHeader } from "./compactHtmlDistiller";
import type { StructuredCleanResult } from "./emailContentCleaner";
import { getEmailBodyExt, type StoredEmailBodyExt } from "./emailBodyStore";
import { candidateEmails, getEmailIndex, getItemIndex } from "./emailLookupIndex";
import type { MicroSummaryTier1Event } from "./microSummaryService";

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

export function readString(record: Record<string, unknown>, key: string): string {
  const value = record[key];
  return typeof value === "string" ? value : "";
}

export function messageRole(message: unknown): string {
  return isRecord(message) ? readString(message, "role") : "";
}

export function messageContent(message: unknown): string {
  return isRecord(message) ? readString(message, "content") : "";
}

export function pickMessageContent(messages: readonly unknown[], role: string): string {
  return messages.filter((message) => messageRole(message) === role).map(messageContent).join("\n");
}

export interface UntrustedBlockParts {
  open: string;
  inner: string;
  close: string;
  token: string;
}

const OPEN_TOKEN = /<<<UNTRUSTED_EMAIL_([0-9a-f]+)>>>/;

export function splitUntrustedBlock(content: string): UntrustedBlockParts | null {
  const open = OPEN_TOKEN.exec(content);
  if (open === null || open.index === undefined) return null;
  const token = open[1];
  if (token === undefined) return null;
  const closeMarker = `<<<END_UNTRUSTED_EMAIL_${token}>>>`;
  const rest = content.slice(open.index + open[0].length);
  const closeIndex = rest.indexOf(closeMarker);
  if (closeIndex < 0) return null;
  const inner = rest.slice(0, closeIndex).replace(/^\n/, "").replace(/\n$/, "");
  return { open: open[0], inner, close: closeMarker, token };
}

export interface PromptEmailMatch {
  email: StoredEmail;
  ext: StoredEmailBodyExt;
}

export async function findPromptEmail(
  store: CleverInboxStore,
  messages: readonly unknown[],
): Promise<PromptEmailMatch | undefined> {
  const user = messages.find((message) => messageRole(message) === "user" && messageContent(message).includes("<<<UNTRUSTED_EMAIL_"));
  if (user === undefined) return undefined;
  const parts = splitUntrustedBlock(messageContent(user));
  if (parts === null) return undefined;
  const email = await matchEmail(store, parts.inner);
  if (email === undefined) return undefined;
  const ext = await getEmailBodyExt(email.id);
  return ext === undefined ? undefined : { email, ext };
}

function bestContained(
  emails: readonly StoredEmail[],
  inner: string,
  minLength: number,
): StoredEmail | undefined {
  let best: StoredEmail | undefined;
  let bestLength = 0;
  for (const email of emails) {
    const markdown = email.cleanMarkdown.trim();
    if (markdown.length < minLength || markdown.length <= bestLength || !inner.includes(markdown)) continue;
    best = email;
    bestLength = markdown.length;
  }
  return best;
}

async function matchEmail(store: CleverInboxStore, inner: string): Promise<StoredEmail | undefined> {
  const index = await getEmailIndex(store);
  const subject = /(?:^|\n)Subject:\s*(.+)/.exec(inner)?.[1]?.trim();
  const from = /(?:^|\n)From:\s*(.+)/.exec(inner)?.[1]?.trim();
  const candidates = subject === undefined ? [] : candidateEmails(index, subject, from ?? "");
  if (candidates.length === 1) return candidates[0];
  if (candidates.length > 1) {
    const contained = bestContained(candidates, inner, 1);
    if (contained !== undefined) return contained;
    return [...candidates].sort((left, right) => right.receivedAt - left.receivedAt)[0];
  }
  const byBody = bestContained(index.all, inner, 20);
  if (byBody !== undefined) return byBody;
  const items = await getItemIndex(store);
  for (const item of items) {
    const excerpt = item.summary.trim();
    if (excerpt.length < 4 || !inner.includes(excerpt)) continue;
    const found = index.byId.get(item.emailId);
    if (found !== undefined) return found;
  }
  return undefined;
}

function emailPrefix(inner: string): string {
  if (inner.startsWith("Subject:")) {
    const split = inner.indexOf("\n\n");
    return split >= 0 ? inner.slice(0, split + 2) : "";
  }
  const marker = "\nEmail:\n";
  const split = inner.indexOf(marker);
  return split >= 0 ? inner.slice(0, split + marker.length) : "";
}

export function buildInjectedBlock(
  content: string,
  ext: StoredEmailBodyExt,
  compactHtml: string | undefined,
  email?: Pick<StoredEmail, "visionTranscription">,
): string {
  const parts = splitUntrustedBlock(content);
  if (parts === null) return content;
  const header = ext.telemetry !== undefined && ext.telemetry !== null
    ? buildAiPreprocessHeader(ext.telemetry).header
    : "";
  let inner = `${emailPrefix(parts.inner)}${header}\n\n${capEmailMarkdown(ext.cleanViewMarkdown ?? "")}`;
  if (compactHtml !== undefined && compactHtml.trim().length > 0) {
    inner += `\n\n[精简语义HTML骨架]\n${compactHtml}`;
  }
  const transcription = email?.visionTranscription ?? "";
  if (transcription.trim().length > 0) {
    inner += `\n\n[图片转写]\n${transcription}`;
  }
  return `${parts.open}\n${inner}\n${parts.close}`;
}

export function assistantText(text: string): string {
  try {
    const payload: unknown = JSON.parse(text);
    if (!isRecord(payload) || !Array.isArray(payload["choices"])) return text;
    const first = payload["choices"][0];
    if (!isRecord(first) || !isRecord(first["message"])) return text;
    const content = first["message"]["content"];
    return typeof content === "string" ? content : text;
  } catch {
    return text;
  }
}

export function parseTier1Event(text: string): MicroSummaryTier1Event | null {
  try {
    const payload = extractDirtyJson(text);
    if (!isRecord(payload) || !Array.isArray(payload["atomic_events"])) return null;
    const first = payload["atomic_events"][0];
    if (!isRecord(first)) return null;
    const title = readString(first, "temp_title");
    const excerpt = readString(first, "excerpt");
    const rawScore = first["importance_score"];
    const score = typeof rawScore === "number" && Number.isFinite(rawScore) ? rawScore : 3;
    const rawRule = first["matched_rule_id"];
    return { temp_title: title, excerpt, importance_score: score, matched_rule_id: typeof rawRule === "string" ? rawRule : null };
  } catch {
    return null;
  }
}

export function buildStoredEmail(
  meta: EmailMeta,
  id: string,
  raw: RawEmail,
  cleaned: StructuredCleanResult,
  batchId: string,
): StoredEmail {
  return {
    ...meta,
    id,
    cleanMarkdown: cleaned.cleanMarkdown,
    rawPlainText: cleaned.rawPlainText,
    linkMap: cleaned.linkMap,
    attachments: cleaned.attachments,
    inlineImageCount: raw.inlineImageCount,
    largeImages: raw.largeImages,
    specialType: cleaned.specialType,
    otpCode: cleaned.otpCode,
    otpSentence: cleaned.otpSentence,
    status: "fetched",
    syncBatchId: batchId,
    isIgnored: cleaned.isBlockedSender,
  };
}
