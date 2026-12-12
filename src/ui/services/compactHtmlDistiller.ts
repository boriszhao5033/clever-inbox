import { parseHtml, removeTrackingPixels, removeUnsafeNodes, stripHiddenMarkup } from "./emailCleanHelpers";
import type { CleaningTelemetry } from "./emailContentCleaner";

const KEEP = new Set(["TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TH", "TD", "H1", "H2", "H3", "H4", "H5", "H6", "P", "UL", "OL", "LI", "BLOCKQUOTE", "STRONG", "EM", "A", "IMG", "BR", "DIV", "SPAN"]);
const TRACKING = /^(?:utm_|fbclid$|gclid$|mc_cid$|mc_eid$|spm$)/i;

export function buildAiPreprocessHeader(telemetry: CleaningTelemetry): { header: string; hasPosterWarning: boolean } {
  const percent = Math.round(telemetry.strippedMarkupRatio * 100);
  const line = `[邮件预处理摘要] 原始 HTML ${telemetry.rawHtmlChars} 字；清洗后 ${telemetry.cleanedChars} 字；标记剥离率 ${percent}%；表格 ${telemetry.tableCount}；图片 ${telemetry.imageCount}；附件 ${telemetry.attachmentCount}；折叠引用 ${telemetry.collapsedQuoteChars} 字。`;
  const warning = (telemetry.rawHtmlChars > 2500 && telemetry.cleanedChars < 60)
    || (telemetry.imageCount >= 2 && telemetry.cleanedChars < 80)
    || (telemetry.rawHtmlChars > 1200 && telemetry.imageCount >= 1 && telemetry.cleanedChars < 40);
  const note = "\n[⚠️ 预处理预警] 该邮件可能是海报/纯图片/按钮邮件。请结合主题、图片 alt/title、链接与附件合成摘要，绝不能误判为空白邮件。";
  return { header: warning ? `${line}${note}` : line, hasPosterWarning: warning };
}

export function shouldTriggerCompactHtml(
  telemetry: CleaningTelemetry,
  opts?: { isManualReprocess?: boolean; previousExtractionEmpty?: boolean; hasBodyHtml?: boolean },
): boolean {
  if (opts?.hasBodyHtml === false || telemetry.rawHtmlChars === 0) return false;
  if (telemetry.nonEmptyLineCount >= 3 && telemetry.fragmentedLineRatio > 0.55) return true;
  if (telemetry.rawHtmlChars > 2000 && telemetry.cleanedChars < 80) return true;
  return opts?.isManualReprocess === true && opts?.previousExtractionEmpty === true;
}

export function distillCompactHtml(rawHtml: string, maxChars = 6000): string {
  const body = parseHtml(stripHiddenMarkup(rawHtml)).body;
  removeUnsafeNodes(body);
  removeTrackingPixels(body);
  unwrapUnknown(body);
  for (const el of Array.from(body.querySelectorAll("*"))) sanitize(el);
  flatten(body);
  stripEmpty(body);
  normalizeWhitespace(body);
  return truncate(body.innerHTML.trim(), maxChars);
}

function unwrapUnknown(root: Element): void {
  for (const el of Array.from(root.querySelectorAll("*"))) if (!KEEP.has(el.tagName)) el.replaceWith(...Array.from(el.childNodes));
}

function cleanHref(raw: string): string | null {
  let href = raw.trim();
  try { href = new URL(href).searchParams.get("url") ?? href; } catch { href = raw.trim(); }
  try {
    const url = new URL(href);
    if (url.protocol !== "http:" && url.protocol !== "https:" && url.protocol !== "mailto:") return null;
    for (const key of Array.from(url.searchParams.keys())) if (TRACKING.test(key)) url.searchParams.delete(key);
    return url.href;
  } catch { return null; }
}

function sanitize(el: Element): void {
  const tag = el.tagName;
  const href = tag === "A" ? el.getAttribute("href") : null;
  const alt = tag === "IMG" ? el.getAttribute("alt") : null;
  const title = tag === "IMG" ? el.getAttribute("title") : null;
  const colspan = tag === "TD" || tag === "TH" ? el.getAttribute("colspan") : null;
  const rowspan = tag === "TD" || tag === "TH" ? el.getAttribute("rowspan") : null;
  for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
  if (tag === "A") { const clean = href === null ? null : cleanHref(href); if (clean !== null) el.setAttribute("href", clean); }
  if (tag === "IMG") { if (alt !== null && alt.trim()) el.setAttribute("alt", alt.trim()); if (title !== null && title.trim()) el.setAttribute("title", title.trim()); }
  if (tag === "TD" || tag === "TH") {
    if (colspan !== null && /^\d+$/.test(colspan)) el.setAttribute("colspan", colspan);
    if (rowspan !== null && /^\d+$/.test(rowspan)) el.setAttribute("rowspan", rowspan);
  }
}

function flatten(root: Element): void {
  for (let pass = 0; pass < 2; pass += 1) {
    for (const el of Array.from(root.querySelectorAll("div, span"))) {
      const child = el.firstElementChild;
      if (el.childNodes.length === 1 && child !== null && el.textContent === child.textContent) el.replaceWith(child);
    }
  }
}

function stripEmpty(root: Element): void {
  const keep = ["IMG", "BR", "TD", "TH", "TR", "TABLE", "THEAD", "TBODY", "TFOOT"];
  for (const el of Array.from(root.querySelectorAll("*")).reverse()) {
    if (keep.includes(el.tagName)) continue;
    if ((el.textContent ?? "").trim().length === 0 && el.querySelector("img, br") === null) el.remove();
  }
}

function normalizeWhitespace(root: Element): void {
  const walker = root.ownerDocument.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) node.nodeValue = (node.nodeValue ?? "").replace(/[ \t\r\n\f\v]+/g, " ");
}

function truncate(html: string, maxChars: number): string {
  if (html.length <= maxChars) return html;
  const slice = html.slice(0, maxChars);
  const cut = slice.lastIndexOf(">");
  return cut >= 0 ? slice.slice(0, cut + 1) : slice;
}
