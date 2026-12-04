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
