import { buildDeterministicBlufSummary, needsLocalizedSummary, restoreLinksInText, stripMetaNarrativeShell } from "../../index";
import type { ExtractedItem, LocaleCode, Rule, StoredEmail } from "../../index";
import type { StoredEmailBodyExt } from "./emailBodyStore";

type CalendarMeta = NonNullable<StoredEmailBodyExt["calendarEvent"]>;

function isChinese(locale: LocaleCode): boolean {
  return locale.toLowerCase().startsWith("zh");
}


function inferBodyText(email: StoredEmail, ext: StoredEmailBodyExt | undefined): string {
  return `${email.subject}\n${email.sender}\n${ext?.cleanViewMarkdown ?? email.cleanMarkdown}`.toLowerCase();
}

export function inferEmailCategoryLabel(
  email: StoredEmail,
  ext: StoredEmailBodyExt | undefined,
  locale: LocaleCode,
  rules?: readonly Rule[],
  matchedRuleId?: string | null,
): string {
  const zh = isChinese(locale);
  if (email.specialType === "otp_fasttrack") {
    return zh ? "验证码通知 · 即时有效" : "Verification Code · Time Sensitive";
  }
  if (ext?.calendarEvent) return zh ? "日程邀请 · 建议确认时间" : "Calendar Invite · Check Schedule";
  if (ext?.ingestionStatus === "encrypted") return zh ? "加密邮件 · 需在客户端查看" : "Encrypted Mail · View in Client";
  const rule = matchedRuleId != null ? (rules ?? []).find((entry) => entry.id === matchedRuleId) : undefined;
  if (rule !== undefined) return `${rule.name} · ${zh ? "常规通知" : "Routine Notice"}`;
  const haystack = inferBodyText(email, ext);
  if (/forum|piazza|edstem|moodle|canvas|discussion|论坛|讨论|回帖/.test(haystack)) {
    return zh ? "课程论坛讨论 · 无待办事项" : "Course Discussion · No Action Needed";
  }
  if (/notice|announcement|newsletter|bulletin|university|faculty|通知|公告|简讯|学院|教务/.test(haystack)) {
    return zh ? "校园公告 · 无需回复" : "Campus Notice · No Reply Needed";
  }
  if (/invoice|receipt|statement|payment|order|账单|收据|订单|支付/.test(haystack)) {
    return zh ? "账单与订单 · 仅供留存" : "Billing & Order · For Reference";
  }
  return zh ? "日常邮件 · 无待办事项" : "Routine Mail · No Action Needed";
}

function cleanProse(markdown: string): string {
  return markdown
    .replace(/\[图片[^\]]*\]/g, " ")
    .replace(/^>\s*\[(?:已折叠|近期上下文)[^\]]*\].*$/gim, " ")
    .replace(/\[附件列表\][^\n]*/g, " ")
    .replace(/\[链接:\s*([^\]]*?)(?:\s*\([^)]*\))?\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s*\|?[\s:|-]+\|[\s:|-]*$/gm, " ")
    .replace(/\|/g, " ")
    .replace(/[#>*_`~]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function firstSentences(text: string, limit: number): string {
  const sentences = text.split(/(?<=[.!?。！？])\s*/).map((part) => part.trim()).filter((part) => part.length > 0);
  const picked: string[] = [];
  let length = 0;
  for (const sentence of sentences.slice(0, 2)) {
    if (picked.length > 0 && length + sentence.length > limit) break;
    picked.push(sentence);
    length += sentence.length;
  }
  const joined = picked.join(" ").trim();
  return joined.length > limit ? `${joined.slice(0, limit).trim()}…` : joined;
}

function duplicatesSubject(prose: string, subject: string): boolean {
  const a = prose.replace(/\s+/g, " ").trim().toLowerCase();
  const b = subject.replace(/\s+/g, " ").trim().toLowerCase();
  if (a.length === 0 || b.length === 0) return false;
  if (a === b) return true;
  return a.startsWith(b) && a.length - b.length < 16;
}

function eventTimeRange(event: CalendarMeta): string {
  const start = event.dtStart.trim();
  const end = event.dtEnd.trim();
  if (start.length === 0) return "";
  return end.length > 0 && end !== start ? `${start} - ${end}` : start;
}

function fallbackSummary(
  email: StoredEmail,
  ext: StoredEmailBodyExt | undefined,
  locale: LocaleCode,
): string {
  const zh = isChinese(locale);
  const subject = email.subject.trim() || (zh ? "（无主题）" : "(no subject)");
  const event = ext?.calendarEvent ?? null;
  const attachmentCount = (ext?.attachmentsMeta ?? email.attachments).length;
  const attachmentNote = attachmentCount > 0
    ? (zh ? `，并附带 ${attachmentCount} 个附件` : `, with ${attachmentCount} attachment${attachmentCount === 1 ? "" : "s"}`)
    : "";
  if (event !== null) {
    const range = eventTimeRange(event);
    if (range.length === 0) return `${subject}${attachmentNote}`;
    return zh ? `${subject}：${range}${attachmentNote}` : `${subject}: ${range}${attachmentNote}`;
  }
  if (zh) return `${subject}${attachmentNote}，未发现明确截止日期或待办事项。`;
  return `${subject}${attachmentNote}. No deadline or action item found.`;
}

function hasCjk(text: string): boolean {
  return /[\u4e00-\u9fff]/.test(text);
}

function asciiLetterRatio(text: string): number {
  const ascii = (text.match(/[A-Za-z]/g) ?? []).length;
  const cjk = (text.match(/[\u4e00-\u9fff]/g) ?? []).length;
  const total = ascii + cjk;
  return total === 0 ? 1 : ascii / total;
}

function senderBrand(email: StoredEmail): string {
  const sender = email.sender.trim();
  const display = sender.match(/^"?([^"<]+?)"?\s*</);
  if (display !== null && display[1] !== undefined && display[1].trim().length > 0) {
    return display[1].trim().slice(0, 40);
  }
  const domain = sender.match(/@([^>\s]+)/);
  if (domain !== null && domain[1] !== undefined) {
    const labels = domain[1].toLowerCase().split(".").filter((label) => label.length > 0);
    const skip = new Set(["mail", "email", "no-reply", "noreply", "notifications", "notification", "info", "support", "billing", "news"]);
    const brand = labels.find((label) => !skip.has(label));
    if (brand !== undefined) return brand.charAt(0).toUpperCase() + brand.slice(1);
  }
  const local = sender.split("@")[0]?.trim() ?? "";
  return local.length > 0 ? local : "Email";
}

function firstMatch(text: string, pattern: RegExp): string | undefined {
  return text.match(pattern)?.[0];
}

interface StructuredParts {
  brand: string;
  course: string | undefined;
  amount: string | undefined;
  range: string;
  attachmentCount: number;
}

function collectStructuredParts(email: StoredEmail, ext: StoredEmailBodyExt | undefined): StructuredParts {
  const haystack = `${email.subject}\n${email.sender}\n${ext?.cleanViewMarkdown ?? email.cleanMarkdown}`;
  const event = ext?.calendarEvent ?? null;
  return {
    brand: senderBrand(email),
    course: firstMatch(haystack, /\b[A-Z]{4}\d{4}\b/),
    amount: firstMatch(haystack, /(?:AUD|USD|CNY|EUR|GBP|HKD|\$|\u00a5|\u20ac|\u00a3)\s?\d+(?:,\d{3})*(?:\.\d{1,2})?/i),
    range: event === null ? "" : eventTimeRange(event),
    attachmentCount: (ext?.attachmentsMeta ?? email.attachments).length,
  };
}

function lowerHaystack(email: StoredEmail, ext: StoredEmailBodyExt | undefined): string {
  return `${email.subject}\n${email.sender}\n${ext?.cleanViewMarkdown ?? email.cleanMarkdown}`.toLowerCase();
}

function structuredSummary(
  email: StoredEmail,
  ext: StoredEmailBodyExt | undefined,
  zh: boolean,
): string {
  const parts = collectStructuredParts(email, ext);
  const hay = lowerHaystack(email, ext);
  const attachmentZh = parts.attachmentCount > 0 ? `，并附带 ${parts.attachmentCount} 个附件` : "";
  const attachmentEn = parts.attachmentCount > 0 ? `, with ${parts.attachmentCount} attachment${parts.attachmentCount === 1 ? "" : "s"}` : "";
  const amountZh = parts.amount !== undefined ? `（涉及金额 ${parts.amount}）` : "";
  const amountEn = parts.amount !== undefined ? ` (amount ${parts.amount})` : "";
  if (email.specialType === "otp_fasttrack" && email.otpCode !== undefined && email.otpCode.trim().length > 0) {
    return zh ? `\u3010\u9a8c\u8bc1\u7801 ${email.otpCode}\u3011${parts.brand} \u767b\u5f55\u9a8c\u8bc1\uff0c\u8bf7\u5728\u6709\u6548\u671f\u5185\u4f7f\u7528\u3002` : `[Verification code ${email.otpCode}] ${parts.brand} sign-in verification; use it before the code expires.`;
  }
  const isForum = /forum|piazza|edstem|moodle|canvas|discussion|\u8bba\u575b|\u8ba8\u8bba|\u56de\u5e16/.test(hay);
  const isBilling = /invoice|receipt|statement|payment|order|bill|\u8d26\u5355|\u6536\u636e|\u8ba2\u5355|\u652f\u4ed8/.test(hay);
  const isPromo = /promo|coupon|discount|offer|sale|deal|\u6298\u6263|\u4f18\u60e0|\u4fc3\u9500/.test(hay);
  const isNotice = /notice|announcement|newsletter|university|faculty|\u901a\u77e5|\u516c\u544a|\u7b80\u8baf|\u5b66\u9662|\u6559\u52a1/.test(hay);
  if (isForum) {
    const label = parts.course ?? parts.brand;
    return zh ? `${label} \u8bfe\u7a0b\u8bba\u575b\u8ba8\u8bba\u66f4\u65b0\uff0c\u65e0\u660e\u786e\u622a\u6b62\u5f85\u529e\u3002` : `${label} course discussion update; no clear deadline or action required.`;
  }
  if (parts.range.length > 0) {
    return zh ? `${parts.brand} \u65e5\u7a0b\u9080\u8bf7\uff08${parts.range}\uff09\uff0c\u8bf7\u786e\u8ba4\u65f6\u95f4\u5b89\u6392\u3002` : `${parts.brand} calendar invite (${parts.range}); please confirm the schedule.`;
  }
  if (isBilling) {
    return zh ? `${parts.brand} \u8d26\u5355\u4e0e\u8ba2\u5355\u901a\u77e5${amountZh}${attachmentZh}\uff0c\u8be6\u60c5\u8bf7\u67e5\u9605\u539f\u90ae\u4ef6\u3002` : `${parts.brand} billing & order notice${amountEn}${attachmentEn}; see the original email for details.`;
  }
  if (isPromo) {
    return zh ? `${parts.brand} \u63a8\u5e7f\u4f18\u60e0\u901a\u77e5${amountZh}\uff0c\u8be6\u60c5\u8bf7\u67e5\u9605\u539f\u90ae\u4ef6\u3002` : `${parts.brand} promotion notice${amountEn}; see the original email for details.`;
  }
  if (isNotice) {
    return zh ? `${parts.brand} \u6821\u56ed\u516c\u544a\u901a\u77e5${attachmentZh}\uff0c\u8be6\u60c5\u8bf7\u67e5\u9605\u539f\u90ae\u4ef6\u3002` : `${parts.brand} campus notice${attachmentEn}; see the original email for details.`;
  }
  return zh ? `${parts.brand} \u5e38\u89c4\u90ae\u4ef6\u901a\u77e5\uff0c\u65e0\u660e\u786e\u5f85\u529e\u4e8b\u9879\u3002` : `${parts.brand} routine notice; no clear deadline or action required.`;
}

export interface DeterministicMicroSummary {
  title: string;
  summary: string;
  categoryLabel: string;
}

export function buildDeterministicMicroSummary(
  email: StoredEmail,
  ext: StoredEmailBodyExt | undefined,
  locale: LocaleCode,
  rules?: readonly Rule[],
  outputLanguage?: string,
): DeterministicMicroSummary {
  const explicitLanguage = outputLanguage !== undefined && outputLanguage.trim().length > 0;
  const configuredLanguage = (outputLanguage ?? locale).trim();
  const sourceHaystack = `${email.subject}\n${ext?.cleanViewMarkdown ?? email.cleanMarkdown}`;
  const targetLanguage = configuredLanguage.toLowerCase() === "en-us" && isChinese(locale) && hasCjk(sourceHaystack)
    ? locale
    : configuredLanguage;
  const zh = isChinese(targetLanguage);
  const subject = stripMetaNarrativeShell(email.subject.trim());
  const rawBody = ext?.cleanViewMarkdown ?? email.cleanMarkdown;
  const categoryLabel = inferEmailCategoryLabel(email, ext, targetLanguage, rules);
  const prose = cleanProse(rawBody);
  const subjectIsEnglish = zh && explicitLanguage && subject.length > 0 && !hasCjk(subject) && /[A-Za-z]{3,}/.test(subject);
  const crossLanguage = zh
    ? (!hasCjk(prose) && /[A-Za-z]{3,}/.test(prose))
    : (hasCjk(prose) && asciiLetterRatio(prose) < 0.2);
  const title = subject.length > 0 ? subject : (zh ? "邮件摘要" : "Email Summary");
  if (zh && explicitLanguage && (crossLanguage || subjectIsEnglish)) {
    const bluf = buildDeterministicBlufSummary({ subject: email.subject, sender: email.sender, body: rawBody, outputLanguage: targetLanguage });
    return { title: bluf.title, summary: bluf.summary, categoryLabel };
  }
  const usable = prose.length > 0 && !duplicatesSubject(prose, subject);
  if (usable && crossLanguage) {
    return { title, summary: structuredSummary(email, ext, zh), categoryLabel };
  }
  const summary = usable ? firstSentences(prose, 160) : "";
  if (summary.length > 0) return { title, summary, categoryLabel };
  return { title, summary: fallbackSummary(email, ext, targetLanguage), categoryLabel };
}

export interface MicroSummaryTier1Event {
  temp_title: string;
  excerpt: string;
  importance_score: number;
  matched_rule_id: string | null;
}

export interface CreateMicroSummaryOptions {
  locale: LocaleCode;
  outputLanguage?: string;
  ext?: StoredEmailBodyExt;
  rules?: readonly Rule[];
  tier1Event?: MicroSummaryTier1Event;
}

export function createMicroSummaryItem(
  email: StoredEmail,
  batchId: string,
  opts: CreateMicroSummaryOptions,
): ExtractedItem {
  const fallback = buildDeterministicMicroSummary(email, opts.ext, opts.locale, opts.rules, opts.outputLanguage);
  const event = opts.tier1Event;
  const rawTitle = event?.temp_title.trim() ?? "";
  const rawExcerpt = event?.excerpt.trim() ?? "";
  const restoredTitle = rawTitle.length > 0 ? restoreLinksInText(rawTitle, email.linkMap) : "";
  const restoredExcerpt = rawExcerpt.length > 0 ? restoreLinksInText(rawExcerpt, email.linkMap) : "";
  const targetLang = opts.outputLanguage ?? opts.locale;
  let title = restoredTitle.trim().length > 0 ? restoredTitle : fallback.title;
  let summary = restoredExcerpt.trim().length > 0 ? restoredExcerpt : fallback.summary;
  if (needsLocalizedSummary(summary, targetLang)) summary = fallback.summary;
  if (needsLocalizedSummary(title, targetLang)) title = fallback.title;
  title = stripMetaNarrativeShell(title) || fallback.title;
  summary = stripMetaNarrativeShell(summary) || fallback.summary;
  const score = event?.importance_score ?? 3;
  return {
    id: `${email.id}::micro_0`,
    emailId: email.id,
    ruleId: event?.matched_rule_id ?? null,
    syncBatchId: batchId,
    receivedAt: email.receivedAt,
    title,
    summary,
    reason: fallback.categoryLabel,
    importanceScore: Math.min(5, Math.max(1, score)),
    fields: {},
    verifyMap: {},
    isIgnored: email.isIgnored,
    ext: { microSummary: true, categoryLabel: fallback.categoryLabel },
  };
}