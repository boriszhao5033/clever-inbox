import type { StoredEmail } from "../types/email";

export type FactAnchorFailureReason = "numeric_hallucination" | "untranslated_english";

export interface FactAnchorResult {
  ok: boolean;
  reason?: FactAnchorFailureReason;
  mismatchedTokens?: string[];
}

const CURRENCY_AMOUNT_SOURCE =
  "(?:[$¥€£]\\s?\\d[\\d,]*(?:\\.\\d{1,4})?)|(?:\\b(?:USD|AUD|CNY|RMB|EUR|GBP|HKD|CAD|JPY)\\s?\\d[\\d,]*(?:\\.\\d{1,4})?)|(?:\\d[\\d,]*(?:\\.\\d{1,4})?\\s?(?:元|美元|澳元|人民币))";
const PERCENTAGE_SOURCE = "\\d+(?:\\.\\d+)?\\s?%";
const PLAIN_NUMBER_SOURCE = "\\d[\\d,]*(?:\\.\\d+)?";
const OTP_CONTEXT = /(?:验证码|校验码|动态码|登录码|verification\s*code|one[-\s]?time\s*(?:code|password)|\botp\b|passcode)/i;

function canonicalNumber(raw: string): string | null {
  const stripped = raw.replace(/[^\d.]/g, "");
  if (stripped.length === 0) return null;
  const parts = stripped.split(".");
  const integerPart = (parts[0] ?? "").replace(/^0+(?=\d)/, "");
  const fractionPart = (parts[1] ?? "").replace(/0+$/, "");
  const normalizedInteger = integerPart.length > 0 ? integerPart : "0";
  return fractionPart.length > 0 ? `${normalizedInteger}.${fractionPart}` : normalizedInteger;
}

function collectSourceNumbers(text: string): Set<string> {
  const set = new Set<string>();
  const matcher = new RegExp(PLAIN_NUMBER_SOURCE, "g");
  let match = matcher.exec(text);
  while (match !== null) {
    const canonical = canonicalNumber(match[0]);
    if (canonical !== null) set.add(canonical);
    match = matcher.exec(text);
  }
  return set;
}

function collectCandidates(text: string): string[] {
  const candidates: string[] = [];
  const push = (value: string): void => {
    const trimmed = value.trim();
    if (trimmed.length > 0) candidates.push(trimmed);
  };
  for (const source of [CURRENCY_AMOUNT_SOURCE, PERCENTAGE_SOURCE]) {
    const re = new RegExp(source, "gi");
    let match = re.exec(text);
    while (match !== null) { push(match[0]); match = re.exec(text); }
  }
  if (OTP_CONTEXT.test(text)) {
    const re = /\b\d{4,8}\b/g;
    let match = re.exec(text);
    while (match !== null) { push(match[0]); match = re.exec(text); }
  }
  return candidates;
}

function fieldStrings(fields: Record<string, unknown>): string[] {
  const out: string[] = [];
  for (const value of Object.values(fields)) {
    if (typeof value === "string") out.push(value);
    else if (typeof value === "number" && Number.isFinite(value)) out.push(String(value));
  }
  return out;
}

function sourceCorpus(email: StoredEmail): string {
  return [email.subject, email.rawPlainText, email.cleanMarkdown, email.visionTranscription ?? ""]
    .filter((part): part is string => typeof part === "string" && part.length > 0)
    .join("\n");
}

/**
 * Sub-millisecond local fact anchor verifier. Guards against cross-email
 * "micro-batch bleed" by proving every concrete amount / percentage / OTP code
 * in the summary and extracted fields literally exists in the single source
 * email, and by catching un-translated English whole sentences when the output
 * language is Chinese.
 */
export function verifyEmailFactAnchors(
  email: StoredEmail,
  summary: string,
  fields: Record<string, unknown>,
  outputLanguage: string,
): FactAnchorResult {
  const sourceNumbers = collectSourceNumbers(sourceCorpus(email));
  const mismatchedTokens: string[] = [];
  const seen = new Set<string>();
  for (const text of [summary, ...fieldStrings(fields)]) {
    for (const candidate of collectCandidates(text)) {
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      const canonical = canonicalNumber(candidate);
      if (canonical === null) continue;
      if (!sourceNumbers.has(canonical)) mismatchedTokens.push(candidate);
    }
  }
  if (mismatchedTokens.length > 0) {
    return { ok: false, reason: "numeric_hallucination", mismatchedTokens };
  }
  if (isUntranslatedEnglish(summary, outputLanguage)) {
    return { ok: false, reason: "untranslated_english" };
  }
  return { ok: true };
}

const URL_PATTERN = /https?:\/\/\S+/gi;
const LINK_TOKEN = /LINK_\d+/gi;
const EMAIL_ADDRESS = /[^\s<>@,;]+@[^\s<>@,;]+/g;
const DOMAIN_PATTERN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi;
const MARKDOWN_LINK_URL = /\]\([^)]*\)/g;
const COURSE_CODE = /\b[A-Z]{2,6}\d{2,5}\b/g;

function stripNonTranslatable(text: string): string {
  return text
    .replace(URL_PATTERN, " ")
    .replace(MARKDOWN_LINK_URL, "]")
    .replace(LINK_TOKEN, " ")
    .replace(EMAIL_ADDRESS, " ")
    .replace(DOMAIN_PATTERN, " ")
    .replace(COURSE_CODE, " ")
    .replace(new RegExp(CURRENCY_AMOUNT_SOURCE, "gi"), " ")
    .replace(new RegExp(PERCENTAGE_SOURCE, "gi"), " ");
}

function longestOrdinaryLatinRun(text: string): number {
  let longest = 0;
  let current = 0;
  for (const rawWord of text.split(/\s+/)) {
    const match = /^[A-Za-z][A-Za-z'-]*$/.exec(rawWord);
    if (match === null) { current = 0; continue; }
    const word = match[0];
    const isAcronym = word.length > 1 && word === word.toUpperCase();
    const isProper = word.length > 1 && word.charAt(0) === word.charAt(0).toUpperCase()
      && word.slice(1) === word.slice(1).toLowerCase();
    if (isAcronym || isProper) { current = 0; continue; }
    current += 1;
    if (current > longest) longest = current;
  }
  return longest;
}

/**
 * Returns true when `zh-CN` output still contains an un-translated English whole
 * sentence (>= 6 consecutive ordinary latin words) or is overwhelmingly latin.
 */
export function isUntranslatedEnglish(text: string, outputLanguage: string): boolean {
  if (!outputLanguage.trim().toLowerCase().startsWith("zh")) return false;
  const cleaned = stripNonTranslatable(text);
  if (longestOrdinaryLatinRun(cleaned) >= 6) return true;
  const cjk = (cleaned.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (cleaned.match(/[A-Za-z]/g) ?? []).length;
  return cjk === 0 && latin >= 30;
}

const HIGH_COMPLEXITY_KEYWORDS =
  /(?:合同|违约|仲裁|申诉|纠纷|对账|法务|诉讼|赔偿|理赔|contract|dispute|arbitration|breach|liability|indemnif|litigation|legal\s+notice)/i;
const DATE_PATTERN_SOURCE =
  "(?:\\b\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}\\b)|(?:\\b\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}\\b)|(?:\\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\s+\\d{1,2}\\b)|(?:\\d{1,2}\\s*(?:月|日))";

/**
 * Local sub-millisecond probe that flags ~3% high-complexity emails which should
 * be re-read through the single-email escalating channel.
 */
export function detectHighComplexityEmail(email: StoredEmail): boolean {
  const body = `${email.subject}\n${email.rawPlainText || email.cleanMarkdown}`;
  if (HIGH_COMPLEXITY_KEYWORDS.test(body)) return true;
  const length = email.cleanMarkdown.length + email.rawPlainText.length;
  if (length <= 3500) return false;
  const amountTokens = new Set<string>();
  const amountRe = new RegExp(CURRENCY_AMOUNT_SOURCE, "gi");
  let amountMatch = amountRe.exec(body);
  while (amountMatch !== null) {
    const canonical = canonicalNumber(amountMatch[0]);
    if (canonical !== null) amountTokens.add(canonical);
    amountMatch = amountRe.exec(body);
  }
  const dateCount = new Set((body.match(new RegExp(DATE_PATTERN_SOURCE, "gi")) ?? []).map((token) => token.toLowerCase())).size;
  return amountTokens.size >= 3 && dateCount >= 2;
}