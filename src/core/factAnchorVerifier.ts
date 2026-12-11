import type { StoredEmail } from "../types/email";

export type FactAnchorFailureReason = "numeric_hallucination" | "untranslated_english";

export interface FactAnchorResult {
  ok: boolean;
  reason?: FactAnchorFailureReason;
  mismatchedTokens?: string[];
}

const CURRENCY_SYMBOLS = "[$¥€£]";
const CURRENCY_CODES = "USD|AUD|CNY|RMB|EUR|GBP|HKD|CAD|JPY|NZD|SGD|TWD|CHF|KRW";
const CURRENCY_UNITS = "万元|万|千元|千|亿元|亿|元|美元|澳元|人民币|円|日元|港币|英镑|欧元|加元|新币|台币";
const EUROPEAN_AMOUNT_SOURCE = "\\d{1,3}(?:\\.\\d{3})*,\\d{1,4}";
const STANDARD_AMOUNT_SOURCE = "\\d[\\d,]*(?:\\.\\d{1,4})?";
const ANY_AMOUNT_SOURCE = `(?:${EUROPEAN_AMOUNT_SOURCE}|${STANDARD_AMOUNT_SOURCE})`;
const CURRENCY_AMOUNT_SOURCE = [
  `${CURRENCY_SYMBOLS}\\s?${ANY_AMOUNT_SOURCE}`,
  `${EUROPEAN_AMOUNT_SOURCE}\\s?${CURRENCY_SYMBOLS}`,
  `\\b(?:${CURRENCY_CODES})\\s?${ANY_AMOUNT_SOURCE}`,
  `${ANY_AMOUNT_SOURCE}\\s?(?:${CURRENCY_UNITS})`,
].join("|");
const PERCENTAGE_SOURCE = "\\d+(?:\\.\\d+)?\\s?%";
const PLAIN_NUMBER_SOURCE = "\\d[\\d,]*(?:\\.\\d+)?";
const OTP_CONTEXT = /(?:验证码|校验码|动态码|登录码|verification\s*code|one[-\s]?time\s*(?:code|password)|\botp\b|passcode)/i;

const CHINESE_UNIT_FACTORS: readonly { unit: string; factor: number }[] = [
  { unit: "亿", factor: 100_000_000 },
  { unit: "万", factor: 10_000 },
  { unit: "千", factor: 1_000 },
];

function foldFullwidthNumeric(text: string): string {
  return text
    .replace(/[\uFF10-\uFF19]/g, (character) => String.fromCharCode(character.charCodeAt(0) - 0xFEE0))
    .replace(/，/g, ",")
    .replace(/．/g, ".")
    .replace(/％/g, "%")
    .replace(/￥/g, "¥")
    .replace(/＄/g, "$");
}

function canonicalNumber(raw: string): string | null {
  const stripped = raw.replace(/[^\d.,]/g, "");
  if (stripped.length === 0) return null;
  let integerPart = "";
  let fractionPart = "";
  const lastDot = stripped.lastIndexOf(".");
  const lastComma = stripped.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimalSeparator = lastDot > lastComma ? "." : ",";
    const thousandsSeparator = decimalSeparator === "." ? "," : ".";
    const withoutThousands = stripped.split(thousandsSeparator).join("");
    const decimalIndex = withoutThousands.lastIndexOf(decimalSeparator);
    integerPart = withoutThousands.slice(0, decimalIndex);
    fractionPart = withoutThousands.slice(decimalIndex + 1);
  } else if (lastComma >= 0) {
    const parts = stripped.split(",");
    const tail = parts[parts.length - 1] ?? "";
    if (parts.length === 2 && tail.length >= 1 && tail.length <= 2) {
      integerPart = parts[0] ?? "";
      fractionPart = tail;
    } else {
      integerPart = parts.join("");
      fractionPart = "";
    }
  } else if (lastDot >= 0) {
    const parts = stripped.split(".");
    if (parts.length === 2) {
      integerPart = parts[0] ?? "";
      fractionPart = parts[1] ?? "";
    } else {
      integerPart = parts.slice(0, -1).join("");
      fractionPart = parts[parts.length - 1] ?? "";
    }
  } else {
    integerPart = stripped;
  }
  integerPart = integerPart.replace(/^0+(?=\d)/, "");
  fractionPart = fractionPart.replace(/0+$/, "");
  if (integerPart.length === 0 && fractionPart.length === 0) return null;
  const normalizedInteger = integerPart.length > 0 ? integerPart : "0";
  return fractionPart.length > 0 ? `${normalizedInteger}.${fractionPart}` : normalizedInteger;
}

function scaleCanonicalNumber(canonical: string, factor: number): string | null {
  if (factor === 1) return canonical;
  const value = Number(canonical);
  if (!Number.isFinite(value)) return null;
  const scaled = value * factor;
  if (!Number.isFinite(scaled)) return null;
  const rounded = Math.round(scaled * 1e6) / 1e6;
  return canonicalNumber(String(rounded));
}

function addReceivedAtAnchors(set: Set<string>, receivedAt: number): void {
  if (!Number.isFinite(receivedAt) || receivedAt <= 0) return;
  const date = new Date(receivedAt);
  if (!Number.isFinite(date.getTime())) return;
  const values = [
    date.getUTCFullYear(),
    date.getUTCMonth() + 1,
    date.getUTCDate(),
    date.getFullYear(),
    date.getMonth() + 1,
    date.getDate(),
  ];
  for (const value of values) {
    if (Number.isFinite(value)) set.add(String(value));
  }
}

function collectSourceNumbers(text: string): Set<string> {
  const set = new Set<string>();
  const folded = foldFullwidthNumeric(text);
  for (const pattern of [PLAIN_NUMBER_SOURCE, EUROPEAN_AMOUNT_SOURCE]) {
    const matcher = new RegExp(pattern, "g");
    let match = matcher.exec(folded);
    while (match !== null) {
      const canonical = canonicalNumber(match[0]);
      if (canonical !== null) set.add(canonical);
      match = matcher.exec(folded);
    }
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
    while (match !== null) {
      const token = match[0];
      const start = match.index;
      const before = start > 0 ? text.charAt(start - 1) : "";
      const after = text.charAt(start + token.length);
      const numeric = Number(token);
      const isYearLike = token.length === 4 && Number.isFinite(numeric) && numeric >= 1900 && numeric <= 2100;
      const isDateAdjacent =
        before === "-" || before === "/" || before === "." ||
        after === "-" || after === "/" || after === "." || after === "年";
      if (!(isYearLike && isDateAdjacent)) push(token);
      match = re.exec(text);
    }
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

function matchesAnyCanonical(candidate: string, canonical: string, sourceNumbers: Set<string>): boolean {
  if (sourceNumbers.has(canonical)) return true;
  for (const { unit, factor } of CHINESE_UNIT_FACTORS) {
    if (!candidate.includes(unit)) continue;
    const scaled = scaleCanonicalNumber(canonical, factor);
    if (scaled !== null && sourceNumbers.has(scaled)) return true;
  }
  return false;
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
  addReceivedAtAnchors(sourceNumbers, email.receivedAt);
  const mismatchedTokens: string[] = [];
  const seen = new Set<string>();
  for (const text of [summary, ...fieldStrings(fields)]) {
    const folded = foldFullwidthNumeric(text);
    for (const candidate of collectCandidates(folded)) {
      if (seen.has(candidate)) continue;
      seen.add(candidate);
      const canonical = canonicalNumber(candidate);
      if (canonical === null) continue;
      if (!matchesAnyCanonical(candidate, canonical, sourceNumbers)) mismatchedTokens.push(candidate);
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

/**
 * Builds a targeted retry hint that tells the model exactly which fact-anchor
 * check failed, so a single repair retry can correct the specific defect.
 */
export function buildFactAnchorRetryHint(
  reason: FactAnchorFailureReason | undefined,
  mismatchedTokens: readonly string[] | undefined,
  outputLanguage: string,
): string {
  if (reason === "numeric_hallucination") {
    const tokens = (mismatchedTokens ?? []).join(", ");
    return `Fact-anchor check failed: numbers [${tokens}] do not appear in the source email. Re-extract using ONLY exact numbers/amounts verbatim from the email.`;
  }
  if (reason === "untranslated_english") {
    return `Language check failed: summary still contains untranslated English sentences. Rewrite title, summary, and reason strictly in ${outputLanguage}.`;
  }
  return "";
}

const URL_PATTERN = /https?:\/\/\S+/gi;
const LINK_TOKEN = /LINK_\d+/gi;
const EMAIL_ADDRESS = /[^\s<>@,;]+@[^\s<>@,;]+/g;
const DOMAIN_PATTERN = /\b[a-z0-9-]+(?:\.[a-z0-9-]+)+\b/gi;
const MARKDOWN_LINK_URL = /\]\([^)]*\)/g;
const COURSE_CODE = /\b[A-Z]{2,6}\d{2,5}\b/g;

const QUOTED_TITLE_PATTERNS: readonly RegExp[] = [
  /"[^"\n]{1,60}"/g,
  /“[^”\n]{1,60}”/g,
  /《[^》\n]{1,60}》/g,
  /「[^」\n]{1,60}」/g,
  /`[^`\n]{1,60}`/g,
];
const ATTACHMENT_FILENAME = /\b[\w.-]+\.(?:pdf|docx?|xlsx?|pptx?|csv|zip|txt|ics|json|png|jpe?g|html?)\b/gi;
const DIGIT_IDENTIFIER = /\b(?=[A-Za-z0-9_./:-]*\d)[A-Za-z0-9_./:-]{2,}\b/g;
const CAMEL_CASE_IDENTIFIER = /\b[A-Za-z][a-z0-9]*(?:[A-Z][a-z0-9]*)+\b/g;
const SNAKE_CASE_IDENTIFIER = /\b[a-z0-9]+(?:_[a-z0-9]+)+\b/gi;

function stripNonTranslatable(text: string): string {
  let cleaned = text
    .replace(URL_PATTERN, " ")
    .replace(MARKDOWN_LINK_URL, "]")
    .replace(LINK_TOKEN, " ")
    .replace(EMAIL_ADDRESS, " ")
    .replace(DOMAIN_PATTERN, " ")
    .replace(COURSE_CODE, " ")
    .replace(new RegExp(CURRENCY_AMOUNT_SOURCE, "gi"), " ")
    .replace(new RegExp(PERCENTAGE_SOURCE, "gi"), " ");
  const cjkCount = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  if (cjkCount >= 4) {
    for (const pattern of QUOTED_TITLE_PATTERNS) cleaned = cleaned.replace(pattern, " ");
    cleaned = cleaned
      .replace(ATTACHMENT_FILENAME, " ")
      .replace(DIGIT_IDENTIFIER, " ")
      .replace(CAMEL_CASE_IDENTIFIER, " ")
      .replace(SNAKE_CASE_IDENTIFIER, " ");
  }
  return cleaned;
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
 * sentence. Predominantly Chinese sentences tolerate up to 7 consecutive ordinary
 * latin words (proper nouns, titles, product names); otherwise the original
 * threshold of 6 applies, and a fully latin result of >= 30 letters is blocked.
 */
export function isUntranslatedEnglish(text: string, outputLanguage: string): boolean {
  if (!outputLanguage.trim().toLowerCase().startsWith("zh")) return false;
  const cleaned = stripNonTranslatable(text);
  const cjk = (cleaned.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const latin = (cleaned.match(/[A-Za-z]/g) ?? []).length;
  const runThreshold = cjk >= 8 ? 8 : 6;
  if (longestOrdinaryLatinRun(cleaned) >= runThreshold) return true;
  return cjk === 0 && latin >= 30;
}

const HIGH_RISK_LEGAL_SIGNAL =
  /(?:违约|仲裁|诉讼|法务函|律师函|理赔争议|索赔通知|arbitration|litigation|legal\s+notice|breach\s+of\s+contract|indemnif)/i;
const CONTRACT_DISPUTE_SIGNAL = /(?:合同|纠纷|申诉|赔偿|理赔|contract|dispute|liability)/i;
const DATE_PATTERN_SOURCE =
  "(?:\\b\\d{4}[-/.]\\d{1,2}[-/.]\\d{1,2}\\b)|(?:\\b\\d{1,2}[-/.]\\d{1,2}[-/.]\\d{2,4}\\b)|(?:\\b(?:jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\s+\\d{1,2}\\b)|(?:\\d{1,2}\\s*(?:月|日))";

function uniqueAmountCount(text: string): number {
  const tokens = new Set<string>();
  const re = new RegExp(CURRENCY_AMOUNT_SOURCE, "gi");
  let match = re.exec(text);
  while (match !== null) {
    const canonical = canonicalNumber(match[0]);
    if (canonical !== null) tokens.add(canonical);
    match = re.exec(text);
  }
  return tokens.size;
}

function uniqueDateCount(text: string): number {
  return new Set((text.match(new RegExp(DATE_PATTERN_SOURCE, "gi")) ?? []).map((token) => token.toLowerCase())).size;
}

/**
 * Local sub-millisecond probe that flags the ~1%-3% genuinely high-complexity
 * emails (legal disputes, long multi-anchor contracts, huge multi-amount/date
 * documents) which should be re-read through the single-email escalating channel.
 * Routine monthly statements and short bulk footer disclaimers are excluded.
 */
export function detectHighComplexityEmail(email: StoredEmail): boolean {
  const body = email.cleanMarkdown || email.rawPlainText;
  const lead = `${email.subject}\n${body.slice(0, 2_400)}`;
  const isBulk = email.listUnsubscribe === true || email.autoSubmitted === true;
  if (isBulk && !HIGH_RISK_LEGAL_SIGNAL.test(email.subject)) return false;
  if (HIGH_RISK_LEGAL_SIGNAL.test(lead) && body.length >= 300) return true;
  if (CONTRACT_DISPUTE_SIGNAL.test(lead) && body.length >= 1_200) {
    if (uniqueAmountCount(lead) + uniqueDateCount(lead) >= 2) return true;
  }
  if (email.cleanMarkdown.length >= 3_800) {
    if (uniqueAmountCount(body) >= 4 && uniqueDateCount(body) >= 3) return true;
  }
  return false;
}