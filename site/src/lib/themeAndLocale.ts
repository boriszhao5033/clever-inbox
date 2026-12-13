import { useCallback, useEffect, useState } from "react";
import { SITE_COPY } from "../i18n/siteCopy";

export type ThemeMode = "auto" | "light" | "dark";
export type SiteLocale = "zh-CN" | "en-US";
export type ResolvedTheme = "light" | "dark";

export const THEME_STORAGE_KEY = "ci-site-theme";
export const LOCALE_STORAGE_KEY = "ci-site-locale";
const DARK_QUERY = "(prefers-color-scheme: dark)";

function isThemeMode(value: string | null): value is ThemeMode {
  return value === "auto" || value === "light" || value === "dark";
}

function isSiteLocale(value: string | null): value is SiteLocale {
  return value === "zh-CN" || value === "en-US";
}

function safeStorageGet(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeStorageSet(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage may be disabled; preferences simply stay for this session.
  }
}

export function prefersDarkScheme(): boolean {
  try {
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}

export function resolveThemeMode(mode: ThemeMode): ResolvedTheme {
  if (mode === "auto") return prefersDarkScheme() ? "dark" : "light";
  return mode;
}

export function readThemeMode(): ThemeMode {
  const stored = safeStorageGet(THEME_STORAGE_KEY);
  return isThemeMode(stored) ? stored : "auto";
}

export function detectInitialLocale(): SiteLocale {
  const stored = safeStorageGet(LOCALE_STORAGE_KEY);
  if (isSiteLocale(stored)) return stored;
  const languages =
    typeof navigator !== "undefined" && Array.isArray(navigator.languages) && navigator.languages.length > 0
      ? navigator.languages
      : typeof navigator !== "undefined" && typeof navigator.language === "string"
        ? [navigator.language]
        : [];
  for (const language of languages) {
    if (typeof language === "string" && language.toLowerCase().startsWith("zh")) return "zh-CN";
  }
  return "en-US";
}

export function applyThemeMode(mode: ThemeMode): ResolvedTheme {
  const resolved = resolveThemeMode(mode);
  const root = document.documentElement;
  root.setAttribute("data-theme", resolved);
  root.setAttribute("data-theme-mode", mode);
  root.classList.toggle("dark", resolved === "dark");
  root.style.colorScheme = resolved;
  root.style.backgroundColor = resolved === "dark" ? "#0a0e15" : "#f6f8fc";
  const themeColor = document.getElementById("ci-theme-color");
  if (themeColor !== null) {
    themeColor.setAttribute("content", resolved === "dark" ? "#0a0e15" : "#f6f8fc");
  }
  return resolved;
}

export function applyLocale(locale: SiteLocale): void {
  const copy = SITE_COPY[locale];
  document.documentElement.lang = locale;
  document.title = copy.meta.title;
  const description = document.querySelector('meta[name="description"]');
  if (description !== null) description.setAttribute("content", copy.meta.description);
}

export function setLocale(locale: SiteLocale): void {
  applyLocale(locale);
  safeStorageSet(LOCALE_STORAGE_KEY, locale);
}

export function setThemeMode(mode: ThemeMode): void {
  applyThemeMode(mode);
  safeStorageSet(THEME_STORAGE_KEY, mode);
}

export interface SitePreferences {
  themeMode: ThemeMode;
  resolvedTheme: ResolvedTheme;
  locale: SiteLocale;
  setThemeMode: (mode: ThemeMode) => void;
  setLocale: (locale: SiteLocale) => void;
}

export function useSitePreferences(): SitePreferences {
  const [themeModeState, setThemeModeState] = useState<ThemeMode>(() => readThemeMode());
  const [localeState, setLocaleStateState] = useState<SiteLocale>(() => detectInitialLocale());
  const [resolvedTheme, setResolvedTheme] = useState<ResolvedTheme>(() => resolveThemeMode(readThemeMode()));

  const changeThemeMode = useCallback((mode: ThemeMode) => {
    setThemeModeState(mode);
    setResolvedTheme(applyThemeMode(mode));
    safeStorageSet(THEME_STORAGE_KEY, mode);
  }, []);

  const changeLocale = useCallback((locale: SiteLocale) => {
    setLocaleStateState(locale);
    applyLocale(locale);
    safeStorageSet(LOCALE_STORAGE_KEY, locale);
  }, []);

  useEffect(() => {
    const resolved = applyThemeMode(themeModeState);
    setResolvedTheme(resolved);
  }, [themeModeState]);

  useEffect(() => {
    applyLocale(localeState);
  }, [localeState]);

  useEffect(() => {
    if (themeModeState !== "auto") return undefined;
    let media: MediaQueryList;
    try {
      media = window.matchMedia(DARK_QUERY);
    } catch {
      return undefined;
    }
    const onChange = (): void => {
      setResolvedTheme(applyThemeMode("auto"));
    };
    media.addEventListener("change", onChange);
    return () => {
      media.removeEventListener("change", onChange);
    };
  }, [themeModeState]);

  return {
    themeMode: themeModeState,
    resolvedTheme,
    locale: localeState,
    setThemeMode: changeThemeMode,
    setLocale: changeLocale,
  };
}