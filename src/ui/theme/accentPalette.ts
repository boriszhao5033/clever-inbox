import type { UiKey } from "../../index";

export const DEFAULT_ACCENT_HEX = "#0067C0";

export interface AccentPreset {
  readonly id: string;
  readonly hex: string;
  readonly labelKey: UiKey;
}

export const ACCENT_PRESETS: readonly AccentPreset[] = [
  { id: "blue", hex: "#0067C0", labelKey: "pref.accentPreset.blue" },
  { id: "indigo", hex: "#364FC7", labelKey: "pref.accentPreset.indigo" },
  { id: "teal", hex: "#0B7285", labelKey: "pref.accentPreset.teal" },
  { id: "green", hex: "#2B8A3E", labelKey: "pref.accentPreset.green" },
  { id: "amber", hex: "#D97706", labelKey: "pref.accentPreset.amber" },
  { id: "crimson", hex: "#C92A2A", labelKey: "pref.accentPreset.crimson" },
  { id: "purple", hex: "#5F3DC4", labelKey: "pref.accentPreset.purple" },
  { id: "graphite", hex: "#495057", labelKey: "pref.accentPreset.graphite" },
];

export interface RgbColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
}

export interface HslColor {
  readonly h: number;
  readonly s: number;
  readonly l: number;
}

export interface HsvColor {
  readonly h: number;
  readonly s: number;
  readonly v: number;
}

export interface AccentCssVariables {
  readonly "--accent-source": string;
  readonly "--accent-primary": string;
  readonly "--accent-hover": string;
  readonly "--accent-active": string;
  readonly "--accent-on-primary": string;
  readonly "--accent-subtle-bg": string;
  readonly "--accent-subtle-hover": string;
  readonly "--accent-border": string;
  readonly "--accent-text": string;
  readonly "--accent-focus-ring": string;
}

const DEFAULT_ACCENT_RGB: RgbColor = { r: 0, g: 103, b: 192 };
const SHADE_LIGHTNESS: readonly number[] = [0.66, 0.56, 0.46, 0.36, 0.26];
const LIGHT_CANVAS = "#ffffff";
const DARK_CANVAS = "#13161a";
const DARK_SURFACE = "#1a1e24";

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clamp01(value: number): number {
  return clamp(value, 0, 1);
}

export function normalizeHexColor(input: string): string | null {
  const trimmed = input.trim();
  const body = trimmed.startsWith("#") ? trimmed.slice(1) : trimmed;
  if (/^[0-9a-fA-F]{3}$/.test(body)) {
    const r = body.charAt(0);
    const g = body.charAt(1);
    const b = body.charAt(2);
    return `#${r}${r}${g}${g}${b}${b}`.toUpperCase();
  }
  if (/^[0-9a-fA-F]{6}$/.test(body)) {
    return `#${body.toUpperCase()}`;
  }
  return null;
}

export function resolveSafeAccentHex(input: string | null | undefined): string {
  if (typeof input !== "string") return DEFAULT_ACCENT_HEX;
  return normalizeHexColor(input) ?? DEFAULT_ACCENT_HEX;
}

function parseNormalizedHex(hex: string): RgbColor {
  const body = hex.startsWith("#") ? hex.slice(1) : hex;
  return {
    r: Number.parseInt(body.slice(0, 2), 16),
    g: Number.parseInt(body.slice(2, 4), 16),
    b: Number.parseInt(body.slice(4, 6), 16),
  };
}

export function hexToRgb(hex: string): RgbColor {
  const normalized = normalizeHexColor(hex);
  if (normalized === null) return DEFAULT_ACCENT_RGB;
  return parseNormalizedHex(normalized);
}

export function rgbToHex(rgb: RgbColor): string {
  const channel = (value: number): string =>
    clamp(Math.round(value), 0, 255).toString(16).padStart(2, "0").toUpperCase();
  return `#${channel(rgb.r)}${channel(rgb.g)}${channel(rgb.b)}`;
}

function hueFromRgb(r: number, g: number, b: number, max: number, min: number): number {
  const delta = max - min;
  if (delta === 0) return 0;
  let hue: number;
  if (max === r) hue = ((g - b) / delta) % 6;
  else if (max === g) hue = (b - r) / delta + 2;
  else hue = (r - g) / delta + 4;
  return (hue * 60 + 360) % 360;
}

export function rgbToHsl(rgb: RgbColor): HslColor {
  const r = clamp01(rgb.r / 255);
  const g = clamp01(rgb.g / 255);
  const b = clamp01(rgb.b / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const delta = max - min;
  if (delta === 0) return { h: 0, s: 0, l };
  const denominator = 1 - Math.abs(2 * l - 1);
  const s = denominator === 0 ? 0 : delta / denominator;
  return { h: hueFromRgb(r, g, b, max, min), s: clamp01(s), l };
}

function hueSectionToRgb(hue: number, chroma: number): RgbColor {
  const hp = (((hue % 360) + 360) % 360) / 60;
  const x = chroma * (1 - Math.abs((hp % 2) - 1));
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;
  if (hp < 1) {
    r1 = chroma;
    g1 = x;
  } else if (hp < 2) {
    r1 = x;
    g1 = chroma;
  } else if (hp < 3) {
    g1 = chroma;
    b1 = x;
  } else if (hp < 4) {
    g1 = x;
    b1 = chroma;
  } else if (hp < 5) {
    r1 = x;
    b1 = chroma;
  } else {
    r1 = chroma;
    b1 = x;
  }
  return { r: r1, g: g1, b: b1 };
}

export function hslToRgb(hsl: HslColor): RgbColor {
  const s = clamp01(hsl.s);
  const l = clamp01(hsl.l);
  const chroma = (1 - Math.abs(2 * l - 1)) * s;
  const section = hueSectionToRgb(hsl.h, chroma);
  const m = l - chroma / 2;
  return {
    r: clamp(Math.round((section.r + m) * 255), 0, 255),
    g: clamp(Math.round((section.g + m) * 255), 0, 255),
    b: clamp(Math.round((section.b + m) * 255), 0, 255),
  };
}

export function rgbToHsv(rgb: RgbColor): HsvColor {
  const r = clamp01(rgb.r / 255);
  const g = clamp01(rgb.g / 255);
  const b = clamp01(rgb.b / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const delta = max - min;
  const s = max === 0 ? 0 : delta / max;
  return { h: hueFromRgb(r, g, b, max, min), s: clamp01(s), v: max };
}

export function hsvToRgb(hsv: HsvColor): RgbColor {
  const s = clamp01(hsv.s);
  const v = clamp01(hsv.v);
  const chroma = v * s;
  const section = hueSectionToRgb(hsv.h, chroma);
  const m = v - chroma;
  return {
    r: clamp(Math.round((section.r + m) * 255), 0, 255),
    g: clamp(Math.round((section.g + m) * 255), 0, 255),
    b: clamp(Math.round((section.b + m) * 255), 0, 255),
  };
}

function linearizeChannel(channel: number): number {
  const c = clamp01(channel / 255);
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

export function relativeLuminance(hex: string): number {
  const rgb = hexToRgb(hex);
  return (
    0.2126 * linearizeChannel(rgb.r) +
    0.7152 * linearizeChannel(rgb.g) +
    0.0722 * linearizeChannel(rgb.b)
  );
}

export function contrastRatio(hexA: string, hexB: string): number {
  const a = relativeLuminance(hexA);
  const b = relativeLuminance(hexB);
  const lighter = Math.max(a, b);
  const darker = Math.min(a, b);
  return (lighter + 0.05) / (darker + 0.05);
}

function adjustLightnessForContrast(
  base: HslColor,
  startLightness: number,
  background: string,
  target: number,
  direction: 1 | -1,
): HslColor {
  let lightness = clamp01(startLightness);
  const s = clamp01(base.s);
  for (let step = 0; step < 120; step += 1) {
    const candidate: HslColor = { h: base.h, s, l: lightness };
    if (contrastRatio(rgbToHex(hslToRgb(candidate)), background) >= target) {
      return candidate;
    }
    const next = clamp01(lightness + direction * 0.01);
    if (next === lightness) return candidate;
    lightness = next;
  }
  return { h: base.h, s, l: lightness };
}

export function buildAccentShadeSteps(hex: string): readonly string[] {
  const base = rgbToHsl(hexToRgb(resolveSafeAccentHex(hex)));
  return SHADE_LIGHTNESS.map((lightness) =>
    rgbToHex(hslToRgb({ h: base.h, s: base.s, l: lightness })),
  );
}

function rgba(rgb: RgbColor, alpha: number): string {
  return `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha.toFixed(2)})`;
}

export function deriveAccentVariables(rawHex: string, isDark: boolean): AccentCssVariables {
  const source = resolveSafeAccentHex(rawHex);
  const base = rgbToHsl(hexToRgb(source));

  let primary: HslColor;
  if (isDark) {
    const softenedS = base.s > 0.82 ? 0.8 : base.s;
    const startLightness = clamp(base.l, 0.5, 0.74);
    const seed: HslColor = { h: base.h, s: softenedS, l: startLightness };
    primary = adjustLightnessForContrast(seed, startLightness, DARK_SURFACE, 3.3, 1);
  } else {
    const startLightness = clamp(base.l, 0.22, 0.48);
    const seed: HslColor = { h: base.h, s: base.s, l: startLightness };
    primary = adjustLightnessForContrast(seed, startLightness, LIGHT_CANVAS, 3.3, -1);
  }

  let primaryHex = rgbToHex(hslToRgb(primary));
  let primaryRgb = hexToRgb(primaryHex);

  const contrastWhite = contrastRatio(primaryHex, "#ffffff");
  const contrastInk = contrastRatio(primaryHex, "#0f1216");
  let onPrimary = contrastWhite >= contrastInk ? "#ffffff" : "#0f1216";
  if (contrastRatio(primaryHex, onPrimary) < 4.5) {
    const surface = isDark ? "#0f1216" : "#ffffff";
    primary = adjustLightnessForContrast(primary, primary.l, surface, 4.5, isDark ? 1 : -1);
    primaryHex = rgbToHex(hslToRgb(primary));
    primaryRgb = hexToRgb(primaryHex);
    onPrimary = isDark ? "#0f1216" : "#ffffff";
  }

  const hoverLightness = isDark
    ? clamp01(primary.l + 0.06)
    : primary.l < 0.14
      ? clamp01(primary.l + 0.04)
      : clamp01(primary.l - 0.05);
  const activeLightness = isDark
    ? clamp01(primary.l - 0.05)
    : Math.max(0.04, primary.l - 0.09);

  const hoverHex = rgbToHex(hslToRgb({ h: primary.h, s: primary.s, l: hoverLightness }));
  const activeHex = rgbToHex(hslToRgb({ h: primary.h, s: primary.s, l: activeLightness }));

  const border = isDark
    ? adjustLightnessForContrast(primary, primary.l, DARK_CANVAS, 3.0, 1)
    : adjustLightnessForContrast(primary, primary.l, LIGHT_CANVAS, 3.0, -1);
  const text = isDark
    ? adjustLightnessForContrast(primary, primary.l, DARK_SURFACE, 4.5, 1)
    : adjustLightnessForContrast(primary, primary.l, LIGHT_CANVAS, 4.5, -1);

  return {
    "--accent-source": source,
    "--accent-primary": primaryHex,
    "--accent-hover": hoverHex,
    "--accent-active": activeHex,
    "--accent-on-primary": onPrimary,
    "--accent-subtle-bg": rgba(primaryRgb, isDark ? 0.17 : 0.1),
    "--accent-subtle-hover": rgba(primaryRgb, isDark ? 0.24 : 0.15),
    "--accent-border": rgbToHex(hslToRgb(border)),
    "--accent-text": rgbToHex(hslToRgb(text)),
    "--accent-focus-ring": rgba(primaryRgb, isDark ? 0.32 : 0.24),
  };
}

export interface TagPillPalette {
  readonly backgroundColor: string;
  readonly borderColor: string;
  readonly color: string;
}

function parseRgbaString(value: string): { rgb: RgbColor; alpha: number } {
  const match = /rgba?\(([^)]+)\)/.exec(value);
  if (match === null) return { rgb: hexToRgb(value), alpha: 1 };
  const parts = (match[1] ?? "").split(",").map((part) => Number(part.trim()));
  const alphaPart = parts[3];
  return {
    rgb: { r: parts[0] ?? 0, g: parts[1] ?? 0, b: parts[2] ?? 0 },
    alpha: typeof alphaPart === "number" && Number.isFinite(alphaPart) ? alphaPart : 1,
  };
}

function blendOverHex(rgbaValue: string, canvasHex: string): string {
  const { rgb, alpha } = parseRgbaString(rgbaValue);
  const canvas = hexToRgb(canvasHex);
  return rgbToHex({
    r: rgb.r * alpha + canvas.r * (1 - alpha),
    g: rgb.g * alpha + canvas.g * (1 - alpha),
    b: rgb.b * alpha + canvas.b * (1 - alpha),
  });
}

export function deriveTagPillPalette(hexColor: string, isDark: boolean): TagPillPalette {
  const variables = deriveAccentVariables(hexColor, isDark);
  const backgroundColor = variables["--accent-subtle-bg"];
  const borderColor = variables["--accent-border"];
  const effectiveBackground = blendOverHex(backgroundColor, isDark ? DARK_CANVAS : LIGHT_CANVAS);
  const seedText = variables["--accent-text"];
  let color = seedText;
  if (contrastRatio(seedText, effectiveBackground) < 4.5) {
    const base = rgbToHsl(hexToRgb(seedText));
    const adjusted = adjustLightnessForContrast(base, base.l, effectiveBackground, 4.5, isDark ? 1 : -1);
    color = rgbToHex(hslToRgb(adjusted));
  }
  return { backgroundColor, borderColor, color };
}

export function applyAccentVariablesToDocument(
  rawHex: string,
  isDark: boolean,
  root?: HTMLElement | null,
): AccentCssVariables {
  const variables = deriveAccentVariables(rawHex, isDark);
  const target = root ?? (typeof document === "undefined" ? null : document.documentElement);
  if (target !== null) {
    target.style.setProperty("--accent-source", variables["--accent-source"]);
    target.style.setProperty("--accent-primary", variables["--accent-primary"]);
    target.style.setProperty("--accent-hover", variables["--accent-hover"]);
    target.style.setProperty("--accent-active", variables["--accent-active"]);
    target.style.setProperty("--accent-on-primary", variables["--accent-on-primary"]);
    target.style.setProperty("--accent-subtle-bg", variables["--accent-subtle-bg"]);
    target.style.setProperty("--accent-subtle-hover", variables["--accent-subtle-hover"]);
    target.style.setProperty("--accent-border", variables["--accent-border"]);
    target.style.setProperty("--accent-text", variables["--accent-text"]);
    target.style.setProperty("--accent-focus-ring", variables["--accent-focus-ring"]);
    target.style.setProperty("--ci-accent-indicator", variables["--accent-primary"]);
    target.style.setProperty("--ci-border-focus", variables["--accent-primary"]);
    target.style.setProperty("--ci-cta-bg", variables["--accent-primary"]);
    target.style.setProperty("--ci-cta-hover", variables["--accent-hover"]);
    target.style.setProperty("--ci-cta-text", variables["--accent-on-primary"]);
  }
  return variables;
}
