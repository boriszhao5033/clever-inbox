import { cleanEmail, isSenderBlocked } from "../../index";
import type { AttachmentMeta, CalendarEventMeta, ForwardedMessageSummary, RawEmail, SpecialEmailType } from "../../index";
import {
  convertTables, domToMarkdown, foldQuoteChains, foldTextQuotes, normalizeBlock, normalizeInline, parseHtml,
  removeTrackingPixels, removeUnsafeNodes, replaceImages, rewriteLinks, stripHiddenMarkup, visibleText,
} from "./emailCleanHelpers";

export interface CleaningTelemetry {
  rawHtmlChars: number;
  cleanedChars: number;
  strippedMarkupRatio: number;
  collapsedQuoteChars: number;
  tableCount: number;
  imageCount: number;
  attachmentCount: number;
  fragmentedLineRatio: number;
  nonEmptyLineCount: number;
  usedSource: "html" | "plain";
}

export interface StructuredCleanResult {
  cleanMarkdown: string;
  rawPlainText: string;
  linkMap: Record<string, string>;
  specialType: SpecialEmailType;
  otpCode?: string;
  otpSentence?: string;
  isBlockedSender: boolean;
  attachments: AttachmentMeta[];
  telemetry: CleaningTelemetry;
}

const OTP_KEYWORD = /verification\s+code|passcode|security\s+code|one[-\s]?time\s+password|\botp\b|验证码|校验码|动态码|安全码/i;

interface HtmlClean { markdown: string; text: string; linkMap: Record<string, string>; tableCount: number; imageCount: number; collapsed: number; }
interface PlainClean { markdown: string; visible: string; linkMap: Record<string, string>; collapsed: number; }

export function cleanEmailStructured(raw: RawEmail, opts?: { blockedSenders?: readonly string[] }): StructuredCleanResult {
  const htmlClean = raw.htmlBody.trim().length > 0 ? cleanHtml(raw.htmlBody, raw.subject) : null;
  const plain = raw.textBody.trim().length > 0 ? cleanPlain(raw.textBody, raw.subject) : null;
  const useHtml = htmlClean !== null && shouldUseHtml(raw, htmlClean, plain);
  const core = useHtml ? htmlClean.markdown : plain?.markdown ?? "";
  const linkMap = useHtml ? htmlClean.linkMap : plain?.linkMap ?? {};
  const tableCount = useHtml ? htmlClean.tableCount : 0;
  const imageCount = useHtml ? htmlClean.imageCount : 0;
  const collapsed = useHtml ? htmlClean.collapsed : plain?.collapsed ?? 0;
  const htmlText = htmlClean?.text ?? "";
  const cleanMarkdown = appendSections(core, raw);
  const coreLines = core.split("\n").map((line) => line.trim()).filter((line) => line.length > 0);
  const rawPlainText = normalizeBlock([raw.subject, useHtml ? htmlText : "", raw.textBody].filter((part) => part.trim().length > 0).join("\n"));
  const otp = resolveOtp(`${raw.subject}\n${core}`, raw);
  const visible = visibleMarkdownText(core);
  const hasLarge = raw.largeImages.some((image) => image.estimatedBytes > 15360);
  let specialType: SpecialEmailType = "normal";
  if (visible.length < 50 && hasLarge && tableCount === 0 && !raw.calendarEvent) specialType = "image_only";
  else if (otp.code !== undefined) specialType = "otp_fasttrack";
  const cleanedChars = cleanMarkdown.length;
  const nonEmptyLineCount = coreLines.length;
  return {
    cleanMarkdown,
    rawPlainText,
    linkMap,
    specialType,
    otpCode: otp.code,
    otpSentence: otp.sentence,
    isBlockedSender: isSenderBlocked(raw.sender, opts?.blockedSenders ?? []),
    attachments: [...raw.attachments],
    telemetry: {
      rawHtmlChars: raw.htmlBody.length,
      cleanedChars,
      strippedMarkupRatio: raw.htmlBody.length > 0 ? Math.max(0, 1 - cleanedChars / raw.htmlBody.length) : 0,
      collapsedQuoteChars: collapsed,
      tableCount,
      imageCount,
      attachmentCount: raw.attachments.length,
      fragmentedLineRatio: nonEmptyLineCount === 0 ? 0 : coreLines.filter((line) => line.length < 12).length / nonEmptyLineCount,
      nonEmptyLineCount,
      usedSource: useHtml ? "html" : "plain",
    },
  };
}

function cleanHtml(html: string, subject: string): HtmlClean {
  const body = parseHtml(stripHiddenMarkup(html)).body;
  removeUnsafeNodes(body);
  removeTrackingPixels(body);
  const domFold = foldQuoteChains(body, subject);
  const imageCount = replaceImages(body);
  const linkMap = rewriteLinks(body);
  const tableCount = convertTables(body);
  const text = visibleText(body);
  const textFold = foldTextQuotes(domToMarkdown(body), subject);
  const snippet = domFold.snippet || textFold.snippet;
  const context = snippet.length > 0 ? `> [近期上下文] ${snippet}` : "";
  const quoted = [textFold.text, context, textFold.marker, domFold.marker].filter((part) => part.length > 0).join("\n\n");
  return {
    markdown: normalizeBlock(quoted), text, linkMap, tableCount, imageCount,
    collapsed: domFold.collapsedQuoteChars + textFold.collapsedQuoteChars,
  };
}

function cleanPlain(textBody: string, subject: string): PlainClean {
  const links = extractTextLinks(textBody);
  const folded = foldTextQuotes(normalizeBlock(links.text), subject);
  const context = folded.snippet.length > 0 ? `> [近期上下文] ${folded.snippet}` : "";
  const markdown = normalizeBlock([folded.text, context, folded.marker].filter((part) => part.length > 0).join("\n\n"));
  return { markdown, visible: folded.text, linkMap: links.linkMap, collapsed: folded.collapsedQuoteChars };
}

function shouldUseHtml(raw: RawEmail, html: HtmlClean, plain: PlainClean | null): boolean {
  if (plain === null) return true;
  const text = raw.textBody.trim();
  const plainLength = normalizeInline(plain.visible).length;
  return text.length < 120 || isViewerNotice(text, raw.subject) || html.tableCount > 0 || html.text.length >= plainLength * 0.75;
}

function isViewerNotice(text: string, subject: string): boolean {
  const compact = (value: string): string => value.replace(/https?:\/\/\S+/gi, " ").replace(/[^a-z0-9\u4e00-\u9fff]+/gi, "").toLowerCase();
  const body = compact(text);
  if (body.length === 0) return true;
  if (body === compact(subject)) return true;
  return /view(?:this|the)(?:email|message)(?:in|on)(?:a|your)?(?:browser|web)|bestviewed(?:in|with)(?:a|your)?(?:browser|emailclient)|(?:在|请)(?:浏览器|网页).{0,6}(?:查看|打开)/i.test(body);
}

function extractTextLinks(text: string): { text: string; linkMap: Record<string, string> } {
  const linkMap: Record<string, string> = {};
  const keys = new Map<string, string>();
  const output = text.replace(/https?:\/\/[^\s<>()"']+/gi, (match) => {
    const trailing = /[.,;:!?。，；：！？]+$/.exec(match)?.[0] ?? "";
    const url = trailing.length > 0 ? match.slice(0, -trailing.length) : match;
    let key = keys.get(url);
    if (key === undefined) { key = `LINK_${keys.size + 1}`; keys.set(url, key); linkMap[key] = url; }
    return `[${key}]${trailing}`;
  });
  return { text: output, linkMap };
}

function appendSections(core: string, raw: RawEmail): string {
  const sections = [core];
  if (raw.calendarEvent) sections.push(calendarSection(raw.calendarEvent));
  if ((raw.forwardedMessages?.length ?? 0) > 0) sections.push(forwardSection(raw.forwardedMessages ?? []));
  if (raw.attachments.length > 0) sections.push(attachmentSection(raw.attachments));
  return sections.filter((section) => section.trim().length > 0).join("\n\n");
}

function calendarSection(event: CalendarEventMeta): string {
  const rows: Array<[string, string]> = [["SUMMARY", event.summary], ["DTSTART", event.dtStart], ["DTEND", event.dtEnd], ["LOCATION", event.location], ["ORGANIZER", event.organizer]];
  return ["[日历邀请]", ...rows.filter(([, value]) => value.trim().length > 0).map(([key, value]) => `- ${key}: ${value.trim()}`)].join("\n");
}

function forwardSection(items: readonly ForwardedMessageSummary[]): string {
  const lines = ["[转发原信]"];
  for (const item of items) {
    lines.push(`- 发件人: ${item.sender || "未知"}`);
    if (item.subject.trim()) lines.push(`  主题: ${item.subject.trim()}`);
    if (item.snippet.trim()) lines.push(`  摘要: ${item.snippet.trim()}`);
  }
  return lines.join("\n");
}

function attachmentSection(items: readonly AttachmentMeta[]): string {
  return ["[附件列表]", ...items.map((item) => `- ${item.name} (${item.contentType || "unknown"}, ${item.size} 字节)`)].join("\n");
}

function resolveOtp(text: string, raw: RawEmail): { code?: string; sentence?: string } {
  const legacy = cleanEmail(raw);
  if (legacy.otpCode !== undefined) return { code: legacy.otpCode, sentence: legacy.otpSentence };
  return extractOtpLocal(text);
}

function extractOtpLocal(text: string): { code?: string; sentence?: string } {
  const keyword = OTP_KEYWORD.exec(text);
  if (keyword === null) return {};
  let best: { code: string; score: number } | null = null;
  for (const match of text.matchAll(/[A-Za-z0-9]{4,8}/g)) {
    const code = match[0];
    if (code === undefined || !/\d/.test(code)) continue;
    const penalty = /^(?:19|20)\d{2}$/.test(code) ? 1000 : 0;
    const score = Math.abs((match.index ?? 0) - keyword.index) + penalty;
    if (best === null || score < best.score) best = { code, score };
  }
  return best === null ? {} : { code: best.code, sentence: sentenceAround(text, best.code) };
}

function sentenceAround(text: string, code: string): string {
  const index = text.indexOf(code);
  if (index < 0) return code;
  const before = text.slice(0, index);
  const start = Math.max(0, before.lastIndexOf("\n") + 1, before.lastIndexOf("。") + 1, before.lastIndexOf(".") + 1);
  const match = /[。.!！?？\n]/.exec(text.slice(index + code.length));
  const end = match === null ? text.length : index + code.length + match.index + 1;
  return text.slice(start, end).trim();
}

function visibleMarkdownText(markdown: string): string {
  return markdown
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[图片(?::[^\]]*)?\]/g, " ")
    .replace(/\[([^\]]*)\]\((?:LINK_\d+|[^)]*)\)/g, "$1")
    .replace(/\[LINK_\d+\]/g, " ")
    .replace(/LINK_\d+/g, " ")
    .replace(/[#>*_`~|\-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
