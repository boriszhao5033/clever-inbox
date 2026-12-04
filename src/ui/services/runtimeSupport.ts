import {
  CoreEngineError, PatchValidationError, resolveLocale, t, uiT,
} from "../../index";
import type {
  CleverInboxStore, GenerateReportParams, LocaleCode, MailAccountInfo, StoredEmail, SyncProgressEvent, UiKey,
} from "../../index";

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

let guardAttached = false;
function beforeUnloadHandler(event: BeforeUnloadEvent): void {
  event.preventDefault();
  event.returnValue = "";
}
export function syncUnloadGuard(running: boolean): void {
  if (typeof window === "undefined") return;
  if (running && !guardAttached) {
    window.addEventListener("beforeunload", beforeUnloadHandler);
    guardAttached = true;
  } else if (!running && guardAttached) {
    window.removeEventListener("beforeunload", beforeUnloadHandler);
    guardAttached = false;
  }
}

export const PHASE_KEYS: Record<SyncProgressEvent["phase"], UiKey> = {
  fetching: "status.fetching", cleaning: "status.cleaning", tier1: "status.screening",
  tier2: "status.extracting", done: "status.syncDone", error: "status.error",
};

export async function cleanupAbortedEmails(store: CleverInboxStore): Promise<void> {
  for (const email of await store.emails.toArray()) {
    if (email.errorCode !== "LLMAbortError" && email.errorCode !== "AbortError") continue;
    await store.emails.put({
      ...email,
      status: email.status === "failed" ? "fetched" : email.status,
      errorCode: undefined,
      errorMsg: undefined,
    });
  }
}

interface ReportSummaryRow {
  checkpointEligible?: boolean;
  coveredToTs: number;
}
export interface ReportScopeDeps {
  getCheckpoint(): number;
  listReports(): Promise<readonly ReportSummaryRow[]>;
}
export async function resolveReportScope(
  params: GenerateReportParams,
  deps: ReportScopeDeps,
): Promise<GenerateReportParams> {
  if (params.timeScope.mode !== "since_last_report") return params;
  const checkpoint = deps.getCheckpoint();
  if (checkpoint <= 0) return params;
  let latestCoveredTo = 0;
  for (const report of await deps.listReports()) {
    if (report.checkpointEligible === false) continue;
    latestCoveredTo = Math.max(latestCoveredTo, report.coveredToTs);
  }
  if (checkpoint <= latestCoveredTo) return params;
  return { ...params, timeScope: { mode: "date_range", fromTs: checkpoint + 1, toTs: Date.now() } };
}

export function collectAvailableAccounts(
  accounts: readonly MailAccountInfo[],
  emails: readonly StoredEmail[],
): MailAccountInfo[] {
  const merged = new Map<string, MailAccountInfo>();
  for (const account of accounts) {
    if (account.id.length === 0) continue;
    merged.set(account.id, { id: account.id, name: account.name || account.id });
  }
  for (const email of emails) {
    if (email.accountId.length === 0 || merged.has(email.accountId)) continue;
    merged.set(email.accountId, { id: email.accountId, name: email.accountName || email.accountId });
  }
  return [...merged.values()];
}