import { restoreLinksInText } from "../../index";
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
): DeterministicMicroSummary {
  const zh = isChinese(locale);
  const subject = email.subject.trim();
  const categoryLabel = inferEmailCategoryLabel(email, ext, locale, rules);
  const title = subject.length > 0 ? subject : (zh ? "邮件摘要" : "Email Summary");
  const prose = cleanProse(ext?.cleanViewMarkdown ?? email.cleanMarkdown);
  const usable = prose.length > 0 && !duplicatesSubject(prose, subject);
  const summary = usable ? firstSentences(prose, 160) : "";
  if (summary.length > 0) return { title, summary, categoryLabel };
  return { title, summary: fallbackSummary(email, ext, locale), categoryLabel };
}

export interface MicroSummaryTier1Event {
  temp_title: string;
  excerpt: string;
  importance_score: number;
  matched_rule_id: string | null;
}

export interface CreateMicroSummaryOptions {
  locale: LocaleCode;
  ext?: StoredEmailBodyExt;
  rules?: readonly Rule[];
  tier1Event?: MicroSummaryTier1Event;
}

export function createMicroSummaryItem(
  email: StoredEmail,
  batchId: string,
  opts: CreateMicroSummaryOptions,
): ExtractedItem {
  const fallback = buildDeterministicMicroSummary(email, opts.ext, opts.locale, opts.rules);
  const event = opts.tier1Event;
  const rawTitle = event?.temp_title.trim() ?? "";
  const rawExcerpt = event?.excerpt.trim() ?? "";
  const restoredTitle = rawTitle.length > 0 ? restoreLinksInText(rawTitle, email.linkMap) : "";
  const restoredExcerpt = rawExcerpt.length > 0 ? restoreLinksInText(rawExcerpt, email.linkMap) : "";
  const title = restoredTitle.trim().length > 0 ? restoredTitle : fallback.title;
  const summary = restoredExcerpt.trim().length > 0 ? restoredExcerpt : fallback.summary;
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