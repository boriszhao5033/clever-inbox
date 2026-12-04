import {
  CoreEngineError, PatchValidationError, resolveLocale, t, uiT,
} from "../../index";
import type { LocaleCode } from "../../index";

export const DETECTED_BROWSER_LOCALE = resolveLocale(
  typeof navigator !== "undefined" && navigator.language ? navigator.language : "en-US",
);

interface MessengerProbe {
  readonly messenger?: { readonly accounts?: unknown };
  readonly browser?: { readonly accounts?: unknown };
}
export function detectMailClient(host: unknown = globalThis): boolean {
  const scope = host as MessengerProbe;
  const accounts = scope.messenger?.accounts ?? scope.browser?.accounts;
  return typeof accounts === "object" && accounts !== null;
}

export function formatCoreError(error: unknown, locale: LocaleCode): string {
  if (error instanceof CoreEngineError || error instanceof PatchValidationError) {
    return t(locale, error.errorKey, error.errorParams);
  }
  if (error instanceof DOMException && error.name === "AbortError") {
    return uiT(locale, "status.cancelled");
  }
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message.length > 0 && message.length <= 160) return message;
  }
  return uiT(locale, "status.error");
}
