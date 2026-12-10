import type { EmailTranslationSegment } from "../../index";

const SKIP_TAGS = new Set<string>([
  "style", "script", "noscript", "svg", "math", "code", "pre", "head", "title", "template", "textarea",
]);
const MEDIA_TAGS = new Set<string>(["img", "picture", "svg", "video", "audio", "canvas", "source"]);
const UNIT_BLOCK_TAGS = new Set<string>([
  "p", "li", "td", "th", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "caption", "dt", "dd",
]);
const BLOCK_LEVEL_TAGS = new Set<string>([
  ...UNIT_BLOCK_TAGS,
  "div", "table", "tr", "thead", "tbody", "tfoot", "ul", "ol", "dl", "pre",
  "section", "article", "header", "footer", "main", "nav",
]);
const APPEND_BILINGUAL_TAGS = new Set<string>(["td", "th", "li", "blockquote", "div", "dd", "dt", "caption"]);
const INLINE_WRAPPER_TAGS = new Set<string>(["span", "strong", "em", "b", "i", "u", "font", "small", "mark"]);
const ALLOWED_ANCHOR_ATTRS = new Set<string>(["href", "title", "style", "class", "target", "rel"]);
const PLACEHOLDER_PATTERN = /\[\[A(\d+):([\s\S]*?)\]\]/g;
const PURE_URL = /^(?:https?:\/\/\S+|mailto:\S+|www\.\S+)$/i;
const PURE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CURRENCY_AMOUNT = /^(?:(?:USD|AUD|EUR|GBP|CNY|RMB|JPY|CAD|HKD|SGD|NZD)\s*[$€£¥₩₹]?\s*[\d,.\s]+|[$€£¥₩₹]?\s*[\d,.\s]+\s*(?:USD|AUD|EUR|GBP|CNY|RMB|JPY|CAD|HKD|SGD|NZD))%?$/i;
const LETTER_PATTERN = /\p{L}/u;
const BILINGUAL_STYLE =
  "margin-top: 6px; padding: 4px 8px; border-left: 2px solid #3b82f6; background: rgba(59, 130, 246, 0.07); color: #1e293b; font-size: 0.95em; line-height: 1.55; font-weight: normal;";

type TranslationUnit =
  | { kind: "block"; element: Element }
  | { kind: "inline-run"; parent: Element; nodes: Node[] };

interface ScannedUnit {
  text: string;
  plain: string;
  anchors: HTMLAnchorElement[];
}

export interface ApplyHtmlDomTranslationParams {
  html: string;
  segments: readonly EmailTranslationSegment[];
  mode: "translated" | "bilingual";
  allowRemoteImages: boolean;
  baseCss: string;
  cspBlocked: string;
  cspRemote: string;
}

function normalizeWhitespace(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

function isUnsafeUrl(value: string): boolean {
  const compact = value.replace(/[\u0000-\u0020]/g, "").toLowerCase();
  return compact.startsWith("javascript:") || compact.startsWith("vbscript:");
}

function isElementNode(node: Node): node is Element {
  return node.nodeType === Node.ELEMENT_NODE;
}

/** Removes executable nodes, inline handlers and unsafe URL schemes from a parsed document. */
export function sanitizeHtmlDocument(doc: Document): void {
  for (const element of Array.from(doc.querySelectorAll("script, object, embed, iframe, base, link"))) {
    element.remove();
  }
  for (const meta of Array.from(doc.querySelectorAll("meta[http-equiv]"))) {
    const equiv = (meta.getAttribute("http-equiv") ?? "").trim().toLowerCase();
    if (equiv === "refresh") meta.remove();
  }
  for (const element of Array.from(doc.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      if (name.startsWith("on")) {
        element.removeAttribute(attribute.name);
        continue;
      }
      if (name === "href" || name === "src" || name === "xlink:href" || name === "formaction" || name === "action") {
        if (isUnsafeUrl(attribute.value)) element.removeAttribute(attribute.name);
      }
    }
  }
}

/** True when a text run carries meaningful natural language worth translating. */
export function isSubstantiveTranslatableText(text: string): boolean {
  const trimmed = normalizeWhitespace(text);
  if (trimmed.length < 2) return false;
  if (PURE_URL.test(trimmed)) return false;
  if (PURE_EMAIL.test(trimmed)) return false;
  if (CURRENCY_AMOUNT.test(trimmed)) return false;
  if (!LETTER_PATTERN.test(trimmed)) return false;
  return true;
}

function hasBlockChild(element: Element): boolean {
  for (const child of Array.from(element.children)) {
    if (BLOCK_LEVEL_TAGS.has(child.tagName.toLowerCase())) return true;
  }
  return false;
}

function collectUnits(doc: Document): TranslationUnit[] {
  const units: TranslationUnit[] = [];

  const walkContainer = (container: Element): void => {
    let run: Node[] = [];
    const flush = (): void => {
      if (run.length > 0) {
        units.push({ kind: "inline-run", parent: container, nodes: run });
        run = [];
      }
    };
    for (const child of Array.from(container.childNodes)) {
      if (isElementNode(child)) {
        const tag = child.tagName.toLowerCase();
        if (SKIP_TAGS.has(tag)) {
          flush();
          continue;
        }
        if (BLOCK_LEVEL_TAGS.has(tag)) {
          flush();
          visit(child);
          continue;
        }
      }
      run.push(child);
    }
    flush();
  };

  const visit = (element: Element): void => {
    const tag = element.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag)) return;
    if (hasBlockChild(element)) {
      walkContainer(element);
      return;
    }
    if (UNIT_BLOCK_TAGS.has(tag) || tag === "div") {
      units.push({ kind: "block", element });
      return;
    }
    walkContainer(element);
  };

  const body = doc.body;
  if (body !== null) walkContainer(body);
  return units;
}

function collectPlainText(root: Element): string {
  let output = "";
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      output += node.textContent ?? "";
      return;
    }
    if (!isElementNode(node)) return;
    const tag = node.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag) || MEDIA_TAGS.has(tag)) return;
    for (const child of Array.from(node.childNodes)) walk(child);
  };
  for (const child of Array.from(root.childNodes)) walk(child);
  return normalizeWhitespace(output);
}

function scanUnit(unit: TranslationUnit): ScannedUnit {
  const anchors: HTMLAnchorElement[] = [];
  let text = "";
  let plain = "";
  const walk = (node: Node): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = node.textContent ?? "";
      text += value;
      plain += value;
      return;
    }
    if (!isElementNode(node)) return;
    const tag = node.tagName.toLowerCase();
    if (SKIP_TAGS.has(tag) || MEDIA_TAGS.has(tag)) return;
    if (tag === "a") {
      const index = anchors.length;
      anchors.push(node as HTMLAnchorElement);
      const label = collectPlainText(node as HTMLAnchorElement);
      text += "[[A" + index + ":" + label + "]]";
      plain += " " + label;
      return;
    }
    for (const child of Array.from(node.childNodes)) walk(child);
  };
  if (unit.kind === "block") {
    for (const child of Array.from(unit.element.childNodes)) walk(child);
  } else {
    for (const node of unit.nodes) walk(node);
  }
  return { text: normalizeWhitespace(text), plain: normalizeWhitespace(plain), anchors };
}

export function extractTranslatableHtmlBlocks(html: string): string[] {
  const doc = new DOMParser().parseFromString(html, "text/html");
  sanitizeHtmlDocument(doc);
  const blocks: string[] = [];
  for (const unit of collectUnits(doc)) {
    const scan = scanUnit(unit);
    if (!isSubstantiveTranslatableText(scan.plain)) continue;
    blocks.push(scan.text);
  }
  return blocks;
}

function cloneSafeAnchor(doc: Document, anchor: HTMLAnchorElement, label: string): HTMLAnchorElement {
  const clone = anchor.cloneNode(false) as HTMLAnchorElement;
  for (const attribute of Array.from(clone.attributes)) {
    const name = attribute.name.toLowerCase();
    if (!ALLOWED_ANCHOR_ATTRS.has(name)) {
      clone.removeAttribute(attribute.name);
      continue;
    }
    if (name === "href" && isUnsafeUrl(attribute.value)) clone.removeAttribute(attribute.name);
  }
  clone.textContent = label;
  return clone;
}

function buildTranslatedFragment(
  doc: Document,
  translated: string,
  anchors: readonly HTMLAnchorElement[],
): DocumentFragment {
  const fragment = doc.createDocumentFragment();
  const used = new Set<number>();
  PLACEHOLDER_PATTERN.lastIndex = 0;
  let lastIndex = 0;
  let match: RegExpExecArray | null = PLACEHOLDER_PATTERN.exec(translated);
  while (match !== null) {
    const before = translated.slice(lastIndex, match.index);
    if (before.length > 0) fragment.appendChild(doc.createTextNode(before));
    const rawIndex = match[1] ?? "";
    const label = match[2] ?? "";
    const index = Number.parseInt(rawIndex, 10);
    const anchor = Number.isInteger(index) ? anchors[index] : undefined;
    if (anchor !== undefined) {
      fragment.appendChild(cloneSafeAnchor(doc, anchor, label));
      used.add(index);
    } else {
      fragment.appendChild(doc.createTextNode(label));
    }
    lastIndex = match.index + match[0].length;
    match = PLACEHOLDER_PATTERN.exec(translated);
  }
  const tail = translated.slice(lastIndex);
  if (tail.length > 0) fragment.appendChild(doc.createTextNode(tail));
  anchors.forEach((anchor, index) => {
    if (used.has(index)) return;
    fragment.appendChild(cloneSafeAnchor(doc, anchor, collectPlainText(anchor)));
  });
  return fragment;
}

function isPreservedMediaNode(node: Node): boolean {
  if (!isElementNode(node)) return false;
  const tag = node.tagName.toLowerCase();
  if (MEDIA_TAGS.has(tag)) return true;
  if (node.querySelector("img, picture, svg, video, audio, canvas") === null) return false;
  return normalizeWhitespace(node.textContent ?? "").length === 0;
}

function replaceContentPreservingMedia(
  doc: Document,
  parent: Element,
  nodes: readonly Node[],
  translated: string,
  anchors: readonly HTMLAnchorElement[],
): void {
  const marker = doc.createComment("ci-translation");
  const removable = nodes.filter((node) => !isPreservedMediaNode(node));
  const firstRemovable = removable[0];
  if (firstRemovable !== undefined && firstRemovable.parentNode === parent) parent.insertBefore(marker, firstRemovable);
  else parent.appendChild(marker);
  for (const node of removable) {
    if (node.parentNode === parent) parent.removeChild(node);
  }
  const fragment = buildTranslatedFragment(doc, translated, anchors);
  if (fragment.childNodes.length === 0) parent.removeChild(marker);
  else parent.replaceChild(fragment, marker);
}

function tryReplaceSingleStyledInlineWrapper(element: Element, translated: string): boolean {
  if (element.querySelector("a, img, picture, svg, video, audio, canvas") !== null) return false;
  const children = Array.from(element.children);
  if (children.length !== 1) return false;
  const wrapper = children[0];
  if (wrapper === undefined) return false;
  if (!INLINE_WRAPPER_TAGS.has(wrapper.tagName.toLowerCase())) return false;
  if (!wrapper.hasAttribute("style")) return false;
  const hasDirectText = Array.from(element.childNodes).some((node) =>
    node !== wrapper && node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim().length > 0);
  if (hasDirectText) return false;
  wrapper.textContent = translated;
  return true;
}

function applyTranslated(
  doc: Document,
  unit: TranslationUnit,
  translated: string,
  anchors: readonly HTMLAnchorElement[],
): void {
  if (unit.kind === "block") {
    if (tryReplaceSingleStyledInlineWrapper(unit.element, translated)) return;
    replaceContentPreservingMedia(doc, unit.element, Array.from(unit.element.childNodes), translated, anchors);
    return;
  }
  replaceContentPreservingMedia(doc, unit.parent, unit.nodes, translated, anchors);
}

function applyBilingual(
  doc: Document,
  unit: TranslationUnit,
  translated: string,
  anchors: readonly HTMLAnchorElement[],
): void {
  const biDiv = doc.createElement("div");
  biDiv.setAttribute("data-ci-bilingual", "1");
  biDiv.setAttribute("style", BILINGUAL_STYLE);
  biDiv.appendChild(buildTranslatedFragment(doc, translated, anchors));
  if (unit.kind === "block") {
    const tag = unit.element.tagName.toLowerCase();
    if (APPEND_BILINGUAL_TAGS.has(tag)) {
      unit.element.appendChild(biDiv);
      return;
    }
    const parent = unit.element.parentNode;
    if (parent !== null) parent.insertBefore(biDiv, unit.element.nextSibling);
    return;
  }
  const last = unit.nodes[unit.nodes.length - 1];
  if (last !== undefined && last.parentNode !== null) last.parentNode.insertBefore(biDiv, last.nextSibling);
  else unit.parent.appendChild(biDiv);
}

export function applyHtmlDomTranslation(params: ApplyHtmlDomTranslationParams): string {
  const doc = new DOMParser().parseFromString(params.html, "text/html");
  sanitizeHtmlDocument(doc);
  let segmentIndex = 0;
  for (const unit of collectUnits(doc)) {
    const scan = scanUnit(unit);
    if (!isSubstantiveTranslatableText(scan.plain)) continue;
    const segment = params.segments[segmentIndex];
    segmentIndex += 1;
    if (segment === undefined) continue;
    const translated = segment.translated.trim().length > 0 ? segment.translated : "";
    if (translated.length === 0) continue;
    if (params.mode === "bilingual") applyBilingual(doc, unit, translated, scan.anchors);
    else applyTranslated(doc, unit, translated, scan.anchors);
  }
  const head = doc.head;
  const cspMeta = doc.createElement("meta");
  cspMeta.setAttribute("http-equiv", "Content-Security-Policy");
  cspMeta.setAttribute("content", params.allowRemoteImages ? params.cspRemote : params.cspBlocked);
  head.appendChild(cspMeta);
  const style = doc.createElement("style");
  style.textContent = params.baseCss;
  head.appendChild(style);
  return "<!DOCTYPE html>" + doc.documentElement.outerHTML;
}