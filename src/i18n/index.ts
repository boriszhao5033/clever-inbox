import type {
  I18nDictionary,
  I18nKey,
  I18nParams,
  LocaleCode,
} from "../types/i18n";
import enUS from "./locales/en-US.json";
import zhCN from "./locales/zh-CN.json";

export const FALLBACK_LOCALE = "en-US" as const;

const builtinEnUS: I18nDictionary = enUS;
const builtinZhCN: I18nDictionary = zhCN;

const registry = new Map<string, Partial<I18nDictionary>>([
  ["en-US", builtinEnUS],
  ["zh-CN", builtinZhCN],
]);

function canonicalize(code: string): string {
  const [language, ...rest] = code.split("-");
  if (language === undefined || language.length === 0) {
    return "";
  }
  const parts = rest.map((part) => {
    if (part.length === 2) {
      return part.toUpperCase();
    }
    if (part.length === 4) {
      return part.charAt(0).toUpperCase() + part.slice(1).toLowerCase();
    }
    return part.toLowerCase();
  });
  return [language.toLowerCase(), ...parts].join("-");
}

export function registerLocale(
  code: string,
  dict: Partial<I18nDictionary>,
): void {
  const trimmed = code.trim();
  if (trimmed.length === 0) {
    return;
  }
  const existing = registry.get(trimmed);
  registry.set(trimmed, { ...existing, ...dict });
}

export function resolveLocale(code: string): string {
  const trimmed = code.trim();
  if (trimmed.length === 0) {
    return FALLBACK_LOCALE;
  }

  if (registry.has(trimmed)) {
    return trimmed;
  }

  const canonical = canonicalize(trimmed);
  if (canonical.length > 0 && registry.has(canonical)) {
    return canonical;
  }

  const lower = trimmed.toLowerCase();
  for (const registered of registry.keys()) {
    if (registered.toLowerCase() === lower) {
      return registered;
    }
  }

  const languageCode = trimmed.split("-")[0]?.toLowerCase() ?? "";
  if (languageCode.length > 0) {
    for (const registered of registry.keys()) {
      const registeredLanguage = registered.split("-")[0]?.toLowerCase() ?? "";
      if (registeredLanguage === languageCode) {
        return registered;
      }
    }
  }

  return FALLBACK_LOCALE;
}

export function getRegisteredLocales(): string[] {
  return Array.from(registry.keys());
}

function interpolate(template: string, params?: I18nParams): string {
  if (!params) {
    return template;
  }
  return template.replace(
    /\{([a-zA-Z0-9_]+)\}/g,
    (match: string, token: string): string => {
      const value = params[token];
      return value === undefined ? match : String(value);
    },
  );
}

export function t(
  locale: LocaleCode,
  key: I18nKey,
  params?: I18nParams,
): string {
  const resolved = resolveLocale(locale);
  const dict = registry.get(resolved);
  const template = dict?.[key] ?? builtinEnUS[key];
  return interpolate(template, params);
}
export { uiT, type UiKey } from "./ui";
