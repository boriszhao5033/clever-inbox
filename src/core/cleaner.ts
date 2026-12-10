import DOMPurify from "dompurify";
import TurndownService from "turndown";
import type { RawEmail } from "../types/adapter";
import type { CleanedEmail, SpecialEmailType } from "../types/email";

const REMOVED = ["style","script","iframe","noscript","svg","object","embed","title","head"];
const HIDDEN = /display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?![.\d])|font-size\s*:\s*0(?![.\d])|mso-hide\s*:\s*all/i;
const OTP_SRC = "verification\\s+code|passcode|security\\s+code|one[-\\s]?time\\s+password|\\botp\\b|验证码|校验码|动态码|安全码";

export async function computeEmailId(input: { accountId: string; headerMessageId?: string; sender: string; receivedAt: number; subject: string }): Promise<string> {
  const header = input.headerMessageId?.trim();
  if (header) return `${input.accountId}::${header}`;
  const payload = `${input.accountId}\n${input.sender}\n${input.receivedAt}\n${input.subject}`;
  const digest = await globalThis.crypto.subtle.digest("SHA-256", new TextEncoder().encode(payload));
  const hex = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
  return `${input.accountId}::sha256:${hex}`;
}

export function isSenderBlocked(sender: string, blockedSenders: readonly string[]): boolean {
  const angle = /<([^<>]+)>/.exec(sender);
  const candidate = (angle?.[1] ?? sender).trim();
  const email = (/[^\s<>@,;]+@[^\s<>@,;]+/.exec(candidate)?.[0] ?? "").toLowerCase().replace(/^[("']+|[)"'.,;:>]+$/g, "");
  if (!email) return false;
  const domain = email.slice(email.lastIndexOf("@") + 1);
  for (const raw of blockedSenders) {
    const pattern = raw.trim().toLowerCase();
    if (!pattern) continue;
    if (pattern.startsWith("@") && matches(domain, pattern.slice(1))) return true;
    if (pattern.includes("@") && !pattern.startsWith("@") && email === pattern) return true;
    if (!pattern.includes("@") && matches(domain, pattern)) return true;
  }
  return false;
}

export function cleanEmail(raw: RawEmail, opts?: { blockedSenders?: readonly string[] }): CleanedEmail {
  const root = raw.htmlBody.trim() ? sanitize(raw.htmlBody) : null;
  let visible = "";
  if (root) {
    removeHidden(root);
    for (const img of Array.from(root.querySelectorAll("img"))) img.remove();
    visible = root.textContent ?? "";
    removeReplies(root);
  }
  const parts = [raw.subject, visible];
  if (raw.textBody.trim()) parts.push(raw.textBody);
  const rawPlainText = normalize(parts.filter((p) => p.trim()).join("\n"));
  let linkMap: Record<string, string> = {};
  let markdown = "";
  if (root) {
    linkMap = extractLinks(root);
    markdown = TURNDOWN.turndown(root.innerHTML);
  } else if (raw.textBody.trim()) {
    const fallback = extractTextLinks(raw.textBody);
    linkMap = fallback.linkMap;
    markdown = fallback.text;
  }
  markdown = trimReplyChains(markdown);
  const visibleChars = visibleBody(markdown);
  const large = raw.largeImages.some((img) => img.estimatedBytes > 15 * 1024);
  const otp = extractOtp(`${raw.subject}\n${markdown}`, markdown);
  let specialType: SpecialEmailType = "normal";
  let otpCode: string | undefined;
  let otpSentence: string | undefined;
  if (visibleChars.length < 50 && large) specialType = "image_only";
  else if (visibleChars.length < 600 && otp) {
    specialType = "otp_fasttrack";
    otpCode = otp.code;
    otpSentence = otp.sentence;
  }
  let cleanMarkdown = markdown;
  if (raw.attachments.length) {
    const names = raw.attachments.map((a) => a.name).join(", ");
    cleanMarkdown = `${markdown}\n\n[Attachments: ${names}]`;
  }
  const threadRootKey = deriveThreadRootKey(raw);
  return { cleanMarkdown, rawPlainText, linkMap, specialType, otpCode, otpSentence,
    isBlockedSender: isSenderBlocked(raw.sender, opts?.blockedSenders ?? []), attachments: [...raw.attachments],
    inReplyTo: raw.inReplyTo, references: raw.references, listUnsubscribe: raw.listUnsubscribe,
    autoSubmitted: raw.autoSubmitted, threadRootKey };
}

function sanitize(html: string): Element | null {
  return DOMPurify.sanitize(html, { RETURN_DOM: true, FORBID_TAGS: REMOVED, FORBID_CONTENTS: REMOVED, ADD_ATTR: ["hidden"] });
}

function removeHidden(root: Element): void {
  for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
    const style = el.getAttribute("style") ?? "";
    if (el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || HIDDEN.test(style)) el.remove();
  }
}

function removeReplies(root: Element): void {
  for (const quote of Array.from(root.querySelectorAll("blockquote"))) {
    const text = quote.textContent ?? "";
    const lines = quote.querySelectorAll("p, div, li, tr, br").length;
    const marker = /-{2,}\s*original message\s*-{2,}/i.test(text);
    const headers = /\bfrom\s*:/i.test(text) && /\bsent\s*:/i.test(text);
    if (lines > 6 || marker || headers) quote.remove();
  }
}

function createTurndown(): TurndownService {
  const service = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
  const block = (content: string): string => content.trim() ? `\n\n${content}\n\n` : "";
  service.addRule("layoutTable", { filter: ["table", "thead", "tbody", "tfoot"], replacement: (content) => block(content) });
  service.addRule("layoutRow", { filter: ["tr"], replacement: (content) => block(content) });
  service.addRule("layoutCell", { filter: ["td", "th"], replacement: (content) => block(content) });
  return service;
}

const TURNDOWN = createTurndown();

function normalizeHttp(href: string): string | undefined {
  try {
    const url = new URL(href);
    return url.protocol === "http:" || url.protocol === "https:" ? url.href : undefined;
  } catch {
    return undefined;
  }
}

function shortenLabel(url: string): string {
  try {
    const parsed = new URL(url);
    const path = parsed.pathname === "/" ? "" : parsed.pathname;
    const label = `${parsed.hostname}${path}`;
    return label.length > 60 ? parsed.hostname : label;
  } catch {
    return url.slice(0, 60);
  }
}

function extractLinks(root: Element): Record<string, string> {
  const map: Record<string, string> = {};
  const seen = new Map<string, string>();
  for (const anchor of Array.from(root.querySelectorAll<HTMLAnchorElement>("a[href]"))) {
    const href = anchor.getAttribute("href")?.trim() ?? "";
    const url = normalizeHttp(href);
    if (!url) continue;
    let key = seen.get(url);
    if (!key) {
      key = `LINK_${seen.size + 1}`;
      seen.set(url, key);
      map[key] = url;
    }
    const label = (anchor.textContent ?? "").trim();
    if (label === href && href.length > 60) anchor.textContent = shortenLabel(url);
    anchor.setAttribute("href", key);
  }
  return map;
}

function extractTextLinks(textBody: string): { text: string; linkMap: Record<string, string> } {
  const linkMap: Record<string, string> = {};
  const seen = new Map<string, string>();
  const text = textBody.replace(/https?:\/\/[^\s<>()"']+/gi, (match) => {
    const trailing = match.match(/[.,;:!?。，；：！？]+$/)?.[0] ?? "";
    const trimmed = trailing ? match.slice(0, -trailing.length) : match;
    const url = normalizeHttp(trimmed) ?? trimmed;
    let key = seen.get(url);
    if (!key) {
      key = `LINK_${seen.size + 1}`;
      seen.set(url, key);
      linkMap[key] = url;
    }
    return `[${key}]${trailing}`;
  });
  return { text: normalize(text), linkMap };
}

function trimReplyChains(markdown: string): string {
  const lines = markdown.split("\n");
  const markerIndex = lines.findIndex((line, i) => {
    if (/^\s*>?\s*-{2,}\s*original message\s*-{2,}\s*$/i.test(line)) return true;
    return /^\s*>/.test(line) && /\bfrom\s*:/i.test(line) && lines.slice(i, i + 4).some((next) => /\bsent\s*:/i.test(next));
  });
  if (markerIndex >= 0) return normalize(lines.slice(0, markerIndex).join("\n"));
  let last = lines.length - 1;
  while (last >= 0 && /^\s*>/.test(lines[last] ?? "")) last -= 1;
  if (lines.length - 1 - last > 6) return normalize(lines.slice(0, last + 1).join("\n"));
  return normalize(markdown);
}

function normalize(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/[ \t\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}

function visibleBody(markdown: string): string {
  return markdown.replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\((?:LINK_\d+|[^)]*)\)/g, "$1").replace(/\[LINK_\d+\]/g, " ").replace(/LINK_\d+/g, " ").replace(/[#>*_`~|\-]/g, " ").replace(/\s+/g, " ").trim();
}

function extractOtp(haystack: string, body: string): { code: string; sentence: string } | null {
  if (!new RegExp(OTP_SRC, "i").test(haystack)) return null;
  const keywords: number[] = [];
  const keywordRe = new RegExp(OTP_SRC, "gi");
  let keywordMatch = keywordRe.exec(haystack);
  while (keywordMatch !== null) {
    keywords.push(keywordMatch.index);
    keywordMatch = keywordRe.exec(haystack);
  }
  if (!keywords.length) return null;
  let best: { code: string; score: number } | null = null;
  const tokenRe = /[A-Za-z0-9]{4,8}/g;
  let tokenMatch = tokenRe.exec(haystack);
  while (tokenMatch !== null) {
    const code = tokenMatch[0];
    if (/\d/.test(code)) {
      const start = tokenMatch.index;
      const distance = Math.min(...keywords.map((index) => Math.abs(start - index)));
      const penalty = /^(?:19|20)\d{2}$/.test(code) ? 1000 : 0;
      const score = distance + penalty;
      if (best === null || score < best.score) best = { code, score };
    }
    tokenMatch = tokenRe.exec(haystack);
  }
  if (best === null) return null;
  const sentence = findSentence(body, best.code) ?? findSentence(haystack, best.code) ?? best.code;
  return { code: best.code, sentence };
}

function findSentence(text: string, code: string): string | undefined {
  const index = text.indexOf(code);
  if (index < 0) return undefined;
  const before = text.slice(0, index);
  let start = 0;
  for (const boundary of ["\n", "。", ".", "！", "!", "？", "?"]) {
    const position = before.lastIndexOf(boundary);
    if (position + 1 > start) start = position + 1;
  }
  const endMatch = /[。.!！?？\n]/.exec(text.slice(index + code.length));
  const end = endMatch ? index + code.length + endMatch.index + 1 : text.length;
  return text.slice(start, end).trim();
}

function matches(domain: string, pattern: string): boolean {
  return domain === pattern || domain.endsWith(`.${pattern}`);
}

function deriveThreadRootKey(raw: RawEmail): string | undefined {
  const references = raw.references ?? [];
  const candidate = [references[0], raw.inReplyTo, raw.threadRootKey, raw.headerMessageId]
    .find((value): value is string => typeof value === "string" && value.trim().length > 0) ?? "";
  const normalized = candidate.trim().replace(/^</, "").replace(/>$/, "").trim().toLowerCase();
  return normalized.length > 0 ? normalized : undefined;
}