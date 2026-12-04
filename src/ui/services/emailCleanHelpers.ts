import TurndownService from "turndown";

const UNSAFE = "head,style,script,noscript,template,svg,object,embed,iframe,meta,link,title";
const PIXEL_SRC = /pixel|1x1|spacer|beacon|track(?:ing)?|open\.gif|transparent\.gif|blank\.gif/i;
const TRACKING = /^(?:utm_|fbclid$|gclid$|mc_cid$|mc_eid$|spm$)/i;
const ZERO_WIDTH = /[\u200B\u200C\u200D\uFEFF\u034F\u00AD]+/g;
const QUOTE_SELECTOR = "blockquote.gmail_quote, div.gmail_quote, div.yahoo_quoted, #divRplyFwdMsg";
export interface FoldResult { collapsedQuoteChars: number; marker: string; snippet: string; }
export interface TextFoldResult extends FoldResult { text: string; }
const TURNDOWN = (() => {
  const service = new TurndownService({ headingStyle: "atx", codeBlockStyle: "fenced", bulletListMarker: "-" });
  service.addRule("ciImage", { filter: (node) => node.nodeName.toLowerCase() === "ci-image", replacement: (_content, node) => { const label = (node as HTMLElement).getAttribute("data-label")?.trim(); return label ? `[图片: ${label}]` : "[图片]"; } });
  service.addRule("ciBlock", { filter: (node) => node.nodeName.toLowerCase() === "ci-md-block", replacement: (_content, node) => (node as HTMLElement).getAttribute("data-md") ?? "" });
  return service;
})();
export function stripHiddenMarkup(html: string): string {
  return html.replace(/<!--\[if[\s\S]*?<!\[endif\]-->/gi, "").replace(/<!--\[if[\s\S]*?-->/gi, "").replace(/<!--[\s\S]*?-->/g, "").replace(ZERO_WIDTH, "");
}
export function parseHtml(html: string): Document { return new DOMParser().parseFromString(html, "text/html"); }
function isHidden(el: Element): boolean {
  return el.hasAttribute("hidden") || el.getAttribute("aria-hidden") === "true" || el.getAttribute("type") === "hidden" || isHiddenInline(el.getAttribute("style") ?? "");
}
export function removeUnsafeNodes(root: Element): void {
  const hidden = collectHiddenNames(root);
  for (const el of Array.from(root.querySelectorAll("*"))) {
    if (isHidden(el) || elementHasHiddenName(el, hidden)) el.remove();
  }
  for (const el of Array.from(root.querySelectorAll(UNSAFE))) el.remove();
}
function dimension(el: Element, name: "width" | "height"): number | null {
  const attr = el.getAttribute(name);
  if (attr !== null && /^\s*\d+(?:\.\d+)?\s*(?:px)?\s*$/i.test(attr)) return Number.parseFloat(attr);
  const value = new RegExp(`${name}\\s*:\\s*(\\d+(?:\\.\\d+)?)\\s*(?:px)?`, "i").exec(el.getAttribute("style") ?? "")?.[1];
  return value === undefined ? null : Number.parseFloat(value);
}
function isTrackingPixel(img: Element): boolean {
  const width = dimension(img, "width");
  const height = dimension(img, "height");
  if ((width !== null && width <= 1) || (height !== null && height <= 1)) return true;
  return `${img.getAttribute("alt") ?? ""}${img.getAttribute("title") ?? ""}`.trim().length === 0 && PIXEL_SRC.test(img.getAttribute("src") ?? "");
}
export function removeTrackingPixels(root: Element): void { for (const img of Array.from(root.querySelectorAll("img"))) if (isTrackingPixel(img)) img.remove(); }
export function replaceImages(root: Element): number {
  let count = 0;
  for (const img of Array.from(root.querySelectorAll("img"))) {
    const label = (img.getAttribute("alt")?.trim() || img.getAttribute("title")?.trim() || "").trim();
    const marker = root.ownerDocument.createElement("ci-image");
    marker.setAttribute("data-label", label);
    marker.textContent = label || "图片";
    img.replaceWith(marker);
    count += 1;
  }
  return count;
}
function unwrapSafe(url: string): string { try { return new URL(url).searchParams.get("url") ?? url; } catch { return url; } }
function normalizeHttp(href: string): string | null {
  const value = unwrapSafe(href.trim());
  if (!/^https?:\/\//i.test(value)) return null;
  try { const url = new URL(value); return url.protocol === "http:" || url.protocol === "https:" ? url.href : null; } catch { return null; }
}
function stripTracking(url: string): string {
  try { const parsed = new URL(url); for (const key of Array.from(parsed.searchParams.keys())) if (TRACKING.test(key)) parsed.searchParams.delete(key); return parsed.href; } catch { return url; }
}
function domainOf(url: string): string { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } }
function shouldShorten(url: string): boolean {
  if (url.length > 80) return true;
  try { for (const key of new URL(url).searchParams.keys()) if (TRACKING.test(key)) return true; } catch { return false; }
  return /safelinks|track(?:ing)?|redirect|click\?/i.test(url);
}
export function rewriteLinks(root: Element): Record<string, string> {
  const map: Record<string, string> = {};
  const keys = new Map<string, string>();
  for (const anchor of Array.from(root.querySelectorAll("a[href]"))) {
    const raw = anchor.getAttribute("href")?.trim() ?? "";
    const normalized = normalizeHttp(raw);
    if (normalized === null) { anchor.replaceWith(...Array.from(anchor.childNodes)); continue; }
    const url = stripTracking(normalized);
    let key = keys.get(url);
    if (key === undefined) { key = `LINK_${keys.size + 1}`; keys.set(url, key); map[key] = url; }
    const text = (anchor.textContent ?? "").trim();
    if (shouldShorten(url) || /safelinks|track(?:ing)?|redirect|click\?/i.test(raw)) anchor.textContent = !text || text === raw || /^https?:\/\//i.test(text) ? `链接: ${domainOf(url)}` : `链接: ${text} (${domainOf(url)})`;
    anchor.setAttribute("href", key);
  }
  return map;
}
function cellMarkdown(cell: Element): string { return normalizeInline(TURNDOWN.turndown(cell.innerHTML)).replace(/\|/g, "\\|"); }
function tableRows(table: Element): Element[][] {
  return Array.from(table.querySelectorAll("tr")).map((row) => Array.from(row.children).filter((cell) => cell.tagName === "TD" || cell.tagName === "TH")).filter((cells) => cells.length > 0);
}
function isDataTable(rows: Element[][], maxCols: number): boolean {
  if (maxCols === 0 || maxCols > 12) return false;
  if (rows.reduce((sum, cells) => sum + cells.filter((cell) => cell.tagName === "TH").length, 0) >= 2) return true;
  return rows.filter((cells) => cells.filter((cell) => cellMarkdown(cell).length > 0).length >= 2).length >= 2;
}
function toGfm(rows: Element[][]): string {
  const width = Math.max(...rows.map((cells) => cells.length), 1);
  const matrix = rows.map((cells) => Array.from({ length: width }, (_value, index) => { const cell = cells[index]; return cell === undefined ? "" : cellMarkdown(cell); }));
  const header = matrix[0] ?? Array.from({ length: width }, () => "");
  const lines = [`| ${header.join(" | ")} |`, `| ${Array.from({ length: width }, () => "---").join(" | ")} |`];
  for (const row of matrix.slice(1)) lines.push(`| ${row.join(" | ")} |`);
  return lines.join("\n");
}
function unwrapLayout(table: Element): void {
  const doc = table.ownerDocument;
  const fragment = doc.createDocumentFragment();
  const rows = Array.from(table.querySelectorAll("tr"));
  if (rows.length === 0) { while (table.firstChild !== null) fragment.appendChild(table.firstChild); }
  else rows.forEach((row, index) => { if (index > 0) fragment.appendChild(doc.createElement("br")); for (const cell of Array.from(row.children)) while (cell.firstChild !== null) fragment.appendChild(cell.firstChild); });
  table.replaceWith(fragment);
}
export function convertTables(root: Element): number {
  let count = 0;
  const tables = Array.from(root.querySelectorAll("table"));
  for (let index = tables.length - 1; index >= 0; index -= 1) {
    const table = tables[index];
    if (table === undefined || !table.isConnected) continue;
    if (table.querySelector("table, ci-md-block") !== null) { unwrapLayout(table); continue; }
    const rows = tableRows(table);
    const maxCols = rows.reduce((max, cells) => Math.max(max, cells.length), 0);
    if (isDataTable(rows, maxCols)) { const markdown = toGfm(rows); const marker = root.ownerDocument.createElement("ci-md-block"); marker.setAttribute("data-md", markdown); marker.textContent = markdown; table.replaceWith(marker); count += 1; }
    else unwrapLayout(table);
  }
  return count;
}
function isForwarded(subject: string): boolean { return /^\s*(?:fwd?|fw|转发|轉發)\s*[:：]/i.test(subject); }
export function foldQuoteChains(root: Element, subject: string): FoldResult {
  if (isForwarded(subject)) return { collapsedQuoteChars: 0, marker: "", snippet: "" };
  let collapsed = 0;
  let snippet = "";
  for (const quote of Array.from(root.querySelectorAll(QUOTE_SELECTOR))) {
    if (!quote.isConnected) continue;
    const text = normalizeInline(quote.textContent ?? "");
    if (snippet.length === 0) snippet = text.slice(0, 120);
    collapsed += text.length;
    quote.remove();
  }
  return { collapsedQuoteChars: collapsed, marker: collapsed > 0 ? `> [已折叠历史引用 ${collapsed} 字]` : "", snippet };
}
export function foldTextQuotes(markdown: string, subject: string): TextFoldResult {
  if (isForwarded(subject)) return { text: markdown, collapsedQuoteChars: 0, marker: "", snippet: "" };
  const lines = markdown.split("\n");
  let cut = -1;
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index] ?? "";
    const near = lines.slice(index, index + 10).join("\n");
    const header = /(?:^|\n)\s*>\s*from\s*:/i.test(near) && /(?:^|\n)\s*>\s*(?:sent|date)\s*:/i.test(near);
    if (/^\s*(?:>\s*)?-{2,}\s*original message\s*-{2,}\s*$/i.test(line) || /^\s*(?:>\s*)?(?:on\b.{0,120}\bwrote:|在.{0,80}写道\s*[:：])\s*$/i.test(line) || (/^\s*>/.test(line) && header)) { cut = index; break; }
  }
  if (cut < 0) { let last = lines.length - 1; while (last >= 0 && /^\s*>/.test(lines[last] ?? "")) last -= 1; if (lines.length - 1 - last > 2) cut = last + 1; }
  if (cut <= 0 || cut >= lines.length) return { text: markdown, collapsedQuoteChars: 0, marker: "", snippet: "" };
  const kept = lines.slice(0, cut).join("\n").trimEnd();
  const removed = normalizeInline(lines.slice(cut).join("\n").replace(/^\s*>\s?/gm, ""));
  if (removed.length === 0) return { text: markdown, collapsedQuoteChars: 0, marker: "", snippet: "" };
  return { text: kept, collapsedQuoteChars: removed.length, marker: `> [已折叠历史引用 ${removed.length} 字]`, snippet: removed.slice(0, 120) };
}
export function domToMarkdown(root: Element): string { return TURNDOWN.turndown(root as HTMLElement); }
export function normalizeBlock(text: string): string {
  return text.replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ").replace(/[ \t\f\v]+/g, " ").replace(/ *\n */g, "\n").replace(/\n{3,}/g, "\n\n").trim();
}
export function normalizeInline(text: string): string { return normalizeBlock(text).replace(/\s+/g, " ").trim(); }
export function visibleText(root: Element): string { return normalizeBlock(root.textContent ?? ""); }

export interface HiddenNames {
  classes: Set<string>;
  ids: Set<string>;
}

const HIDDEN_DECLARATION = /(?:display\s*:\s*none|visibility\s*:\s*hidden|opacity\s*:\s*0(?:\.0+)?(?![.\d]))/i;
const COMMENT = /\/\*[\s\S]*?\*\//g;
const RULE = /([^{}]+)\{([^{}]*)\}/g;
const CLASS_TOKEN = /\.(-?[_a-zA-Z][\w-]*)/g;
const ID_TOKEN = /#(-?[_a-zA-Z][\w-]*)/g;
const STYLE_SEPARATOR = ";";

function addSelectors(selector: string, names: HiddenNames): void {
  for (const part of selector.split(",")) {
    const trimmed = part.trim();
    if (trimmed.length === 0 || trimmed.startsWith("@")) continue;
    for (const match of trimmed.matchAll(CLASS_TOKEN)) {
      const value = match[1];
      if (value !== undefined) names.classes.add(value);
    }
    for (const match of trimmed.matchAll(ID_TOKEN)) {
      const value = match[1];
      if (value !== undefined) names.ids.add(value);
    }
  }
}

function scanCss(css: string, names: HiddenNames): void {
  if (css.length === 0) return;
  const text = css.replace(COMMENT, " ");
  for (const match of text.matchAll(RULE)) {
    const selector = match[1];
    const declarations = match[2];
    if (selector === undefined || declarations === undefined) continue;
    if (HIDDEN_DECLARATION.test(declarations)) addSelectors(selector, names);
  }
}

export function collectHiddenNames(root: Element): HiddenNames {
  const names: HiddenNames = { classes: new Set<string>(), ids: new Set<string>() };
  const doc = root.ownerDocument;
  const styles = doc !== null ? Array.from(doc.querySelectorAll("style")) : Array.from(root.querySelectorAll("style"));
  for (const style of styles) scanCss(style.textContent ?? "", names);
  return names;
}

function parseStyle(style: string): Map<string, string> {
  const map = new Map<string, string>();
  for (const declaration of style.split(STYLE_SEPARATOR)) {
    const colon = declaration.indexOf(":");
    if (colon < 0) continue;
    const key = declaration.slice(0, colon).trim().toLowerCase();
    const value = declaration.slice(colon + 1).trim().toLowerCase();
    if (key.length > 0) map.set(key, value);
  }
  return map;
}

function isTinyFont(value: string | undefined): boolean {
  const size = numeric(value);
  if (size === null) return false;
  if (size <= 0) return true;
  return size <= 1 && /px/i.test(value ?? "");
}

function numeric(value: string | undefined): number | null {
  if (value === undefined) return null;
  const match = /^-?\d+(?:\.\d+)?/.exec(value.trim());
  const parsed = match === null ? Number.NaN : Number.parseFloat(match[0] ?? "");
  return Number.isFinite(parsed) ? parsed : null;
}

export function isHiddenInline(style: string): boolean {
  if (style.trim().length === 0) return false;
  const map = parseStyle(style);
  if ((map.get("display") ?? "").startsWith("none")) return true;
  if ((map.get("visibility") ?? "").startsWith("hidden")) return true;
  if (numeric(map.get("opacity")) === 0) return true;
  if (isTinyFont(map.get("font-size"))) return true;
  if ((map.get("mso-hide") ?? "").includes("all")) return true;
  const overflow = `${map.get("overflow") ?? ""} ${map.get("overflow-x") ?? ""} ${map.get("overflow-y") ?? ""}`;
  if (overflow.includes("hidden") && (numeric(map.get("height")) === 0 || numeric(map.get("width")) === 0)) return true;
  const indent = numeric(map.get("text-indent"));
  if (indent !== null && indent < 0) return true;
  if ((map.get("position") ?? "").startsWith("absolute")) {
    const left = numeric(map.get("left"));
    const top = numeric(map.get("top"));
    if ((left !== null && left <= -999) || (top !== null && top <= -999)) return true;
  }
  return false;
}

export function elementHasHiddenName(el: Element, names: HiddenNames): boolean {
  const id = el.getAttribute("id");
  if (id !== null && names.ids.has(id.trim())) return true;
  const classes = el.getAttribute("class");
  if (classes === null) return false;
  for (const name of classes.split(/\s+/)) {
    if (name.length > 0 && names.classes.has(name)) return true;
  }
  return false;
}
