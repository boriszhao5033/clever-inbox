import type { CleverInboxStore } from "./store";
import type { ExtractedItem, GenerateReportParams, ReportFilters, ReportTimeScope, StoredEmail, StoredReport } from "../types/email";
import type { I18nKey, I18nParams } from "../types/i18n";
import { t } from "../i18n";

export class CoreEngineError extends Error {
  public readonly errorKey: I18nKey;
  public readonly errorParams?: I18nParams;
  constructor(errorKey: I18nKey, errorParams?: I18nParams) {
    super(t("en-US", errorKey, errorParams));
    this.name = "CoreEngineError";
    this.errorKey = errorKey;
    this.errorParams = errorParams;
  }
}
export { CoreEngineError as EngineError };

export interface ScopedSelection {
  emails: StoredEmail[];
  items: ExtractedItem[];
  emailMap: Map<string, StoredEmail>;
  coveredFromTs: number;
  coveredToTs: number;
  latestPreviousReport?: StoredReport;
}

export function hasNarrowReportFilters(filters?: ReportFilters): boolean {
  return (filters?.accountIds?.length ?? 0) > 0 || (filters?.senderQueries?.length ?? 0) > 0 ||
    (filters?.ruleIds?.length ?? 0) > 0 || (filters?.eventKeyword?.trim().length ?? 0) > 0 ||
    (filters?.excludeEmailIds?.length ?? 0) > 0;
}

export function advancesGlobalCheckpoint(scope: ReportTimeScope, filters?: ReportFilters): boolean {
  if (hasNarrowReportFilters(filters)) return false;
  if (scope.mode === "since_last_report") return true;
  return scope.mode === "date_range" && scope.fromTs <= 0 && scope.toTs >= Number.MAX_SAFE_INTEGER;
}

function inScope(receivedAt: number, syncBatchId: string, scope: ReportTimeScope, prevTo: number): boolean {
  if (scope.mode === "since_last_report") return receivedAt > prevTo;
  if (scope.mode === "batch") return syncBatchId === scope.batchId;
  return receivedAt >= scope.fromTs && receivedAt <= scope.toTs;
}
function matchesKeyword(item: ExtractedItem, keyword: string): boolean {
  return `${item.title}\n${item.summary}\n${JSON.stringify(item.fields)}`.toLowerCase().includes(keyword);
}

export async function selectScopedData(
  store: CleverInboxStore,
  timeScope?: ReportTimeScope,
  filters?: ReportFilters,
): Promise<ScopedSelection> {
  const scope: ReportTimeScope = timeScope ?? { mode: "date_range", fromTs: 0, toTs: Number.MAX_SAFE_INTEGER };
  const reports = await store.reports.toArray();
  let latestPreviousReport: StoredReport | undefined;
  for (const report of reports) {
    if (report.checkpointEligible === false) continue;
    if (latestPreviousReport === undefined || report.createdAt > latestPreviousReport.createdAt) latestPreviousReport = report;
  }
  const prevTo = latestPreviousReport?.coveredToTs ?? 0;

  let scopedEmails: StoredEmail[];
  let scopedItems: ExtractedItem[];
  if (scope.mode === "since_last_report") {
    scopedEmails = await store.emails.where("receivedAt").aboveOrEqual(prevTo).toArray();
    scopedItems = await store.items.where("receivedAt").aboveOrEqual(prevTo).toArray();
  } else if (scope.mode === "date_range") {
    const hasFrom = scope.fromTs > 0;
    const boundedTo = scope.toTs < Number.MAX_SAFE_INTEGER;
    if (hasFrom && boundedTo) {
      scopedEmails = await store.emails.where("receivedAt").between(scope.fromTs, scope.toTs, true, true).toArray();
      scopedItems = await store.items.where("receivedAt").between(scope.fromTs, scope.toTs, true, true).toArray();
    } else if (hasFrom) {
      scopedEmails = await store.emails.where("receivedAt").aboveOrEqual(scope.fromTs).toArray();
      scopedItems = await store.items.where("receivedAt").aboveOrEqual(scope.fromTs).toArray();
    } else if (boundedTo) {
      scopedEmails = await store.emails.where("receivedAt").between(0, scope.toTs, true, true).toArray();
      scopedItems = await store.items.where("receivedAt").between(0, scope.toTs, true, true).toArray();
    } else {
      scopedEmails = await store.emails.toArray();
      scopedItems = await store.items.toArray();
    }
  } else {
    scopedEmails = await store.emails.where("syncBatchId").equals(scope.batchId).toArray();
    const batchEmailIds = scopedEmails.map((email) => email.id);
    scopedItems = batchEmailIds.length > 0
      ? await store.items.where("emailId").anyOf(batchEmailIds).toArray()
      : [];
  }

  const emailMap = new Map(scopedEmails.map((email) => [email.id, email] as const));
  const excludeIgnored = filters?.excludeIgnored ?? true;
  const accountIds = filters?.accountIds;
  const senderQueries = filters?.senderQueries;
  const excludeEmailIds = filters?.excludeEmailIds;
  const ruleIds = filters?.ruleIds;
  const keyword = filters?.eventKeyword?.trim().toLowerCase();
  const accountIdSet = accountIds !== undefined && accountIds.length > 0 ? new Set(accountIds) : null;
  const excludeEmailIdSet = excludeEmailIds !== undefined && excludeEmailIds.length > 0 ? new Set(excludeEmailIds) : null;
  const ruleIdSet = ruleIds !== undefined && ruleIds.length > 0 ? new Set(ruleIds) : null;

  const baseOk = (email: StoredEmail): boolean => {
    if (excludeIgnored && email.isIgnored) return false;
    if (accountIdSet !== null && !accountIdSet.has(email.accountId)) return false;
    if (senderQueries !== undefined && senderQueries.length > 0) {
      const sender = email.sender.toLowerCase();
      if (!senderQueries.some((query) => sender.includes(query.toLowerCase()))) return false;
    }
    if (excludeEmailIdSet !== null && excludeEmailIdSet.has(email.id)) return false;
    return true;
  };

  const items: ExtractedItem[] = [];
  for (const item of scopedItems) {
    if (item.ext["tier1Pending"] === true) continue;
    const parent = emailMap.get(item.emailId);
    if (parent === undefined) continue;
    if (!inScope(parent.receivedAt, parent.syncBatchId, scope, prevTo) || !baseOk(parent)) continue;
    if (excludeIgnored && item.isIgnored) continue;
    if (ruleIdSet !== null && (item.ruleId === null || !ruleIdSet.has(item.ruleId))) continue;
    if (keyword !== undefined && keyword.length > 0 && !matchesKeyword(item, keyword)) continue;
    items.push(item);
  }

  const hasItemFilters = ruleIdSet !== null || (keyword !== undefined && keyword.length > 0);
  const matchingEmailIds = new Set(items.map((item) => item.emailId));
  const emails = scopedEmails.filter((email) =>
    inScope(email.receivedAt, email.syncBatchId, scope, prevTo) && baseOk(email) && (!hasItemFilters || matchingEmailIds.has(email.id)),
  );

  const now = Date.now();
  let minTs = Number.POSITIVE_INFINITY;
  let maxTs = Number.NEGATIVE_INFINITY;
  let hasTime = false;
  for (const email of emails) {
    hasTime = true;
    if (email.receivedAt < minTs) minTs = email.receivedAt;
    if (email.receivedAt > maxTs) maxTs = email.receivedAt;
  }
  for (const item of items) {
    hasTime = true;
    if (item.receivedAt < minTs) minTs = item.receivedAt;
    if (item.receivedAt > maxTs) maxTs = item.receivedAt;
  }
  return {
    emails, items, emailMap,
    coveredFromTs: hasTime ? minTs : now,
    coveredToTs: hasTime ? maxTs : now,
    latestPreviousReport,
  };
}

const PRELOADED_SCOPED_SELECTION: unique symbol = Symbol("ci.preloadedScopedSelection");

function isScopedSelection(value: unknown): value is ScopedSelection {
  if (typeof value !== "object" || value === null) return false;
  const candidate = value as { emails?: unknown; items?: unknown; emailMap?: unknown };
  return Array.isArray(candidate.emails) && Array.isArray(candidate.items) && candidate.emailMap instanceof Map;
}

export function withPreloadedScopedSelection(
  params: GenerateReportParams,
  selection: ScopedSelection,
): GenerateReportParams {
  const next: GenerateReportParams = { ...params };
  Object.defineProperty(next, PRELOADED_SCOPED_SELECTION, {
    value: selection,
    enumerable: false,
    configurable: true,
  });
  return next;
}

export function readPreloadedScopedSelection(params: GenerateReportParams): ScopedSelection | undefined {
  const value: unknown = (params as { [PRELOADED_SCOPED_SELECTION]?: unknown })[PRELOADED_SCOPED_SELECTION];
  return isScopedSelection(value) ? value : undefined;
}
