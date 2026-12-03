import type { CleverInboxStore } from "./store";
import type { ExtractedItem, ReportFilters, ReportTimeScope, StoredEmail, StoredReport } from "../types/email";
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
  const allEmails = await store.emails.toArray();
  const allItems = await store.items.toArray();
  const reports = await store.reports.toArray();
  let latestPreviousReport: StoredReport | undefined;
  for (const report of reports) {
    if (report.checkpointEligible === false) continue;
    if (latestPreviousReport === undefined || report.createdAt > latestPreviousReport.createdAt) latestPreviousReport = report;
  }
  const prevTo = latestPreviousReport?.coveredToTs ?? 0;
  const emailMap = new Map(allEmails.map((email) => [email.id, email] as const));
  const excludeIgnored = filters?.excludeIgnored ?? true;
  const accountIds = filters?.accountIds;
  const senderQueries = filters?.senderQueries;
  const excludeEmailIds = filters?.excludeEmailIds;
  const ruleIds = filters?.ruleIds;
  const keyword = filters?.eventKeyword?.trim().toLowerCase();

  const baseOk = (email: StoredEmail): boolean => {
    if (excludeIgnored && email.isIgnored) return false;
    if (accountIds !== undefined && accountIds.length > 0 && !accountIds.includes(email.accountId)) return false;
    if (senderQueries !== undefined && senderQueries.length > 0) {
      const sender = email.sender.toLowerCase();
      if (!senderQueries.some((query) => sender.includes(query.toLowerCase()))) return false;
    }
    if (excludeEmailIds !== undefined && excludeEmailIds.length > 0 && excludeEmailIds.includes(email.id)) return false;
    return true;
  };

  const items: ExtractedItem[] = [];
  for (const item of allItems) {
    if (item.ext["tier1Pending"] === true) continue;
    const parent = emailMap.get(item.emailId);
    if (parent === undefined) continue;
    if (!inScope(parent.receivedAt, parent.syncBatchId, scope, prevTo) || !baseOk(parent)) continue;
    if (excludeIgnored && item.isIgnored) continue;
    if (ruleIds !== undefined && ruleIds.length > 0 && (item.ruleId === null || !ruleIds.includes(item.ruleId))) continue;
    if (keyword !== undefined && keyword.length > 0 && !matchesKeyword(item, keyword)) continue;
    items.push(item);
  }

  const hasItemFilters = (ruleIds !== undefined && ruleIds.length > 0) || (keyword !== undefined && keyword.length > 0);
  const matchingEmailIds = new Set(items.map((item) => item.emailId));
  const emails = allEmails.filter((email) =>
    inScope(email.receivedAt, email.syncBatchId, scope, prevTo) && baseOk(email) && (!hasItemFilters || matchingEmailIds.has(email.id)),
  );

  const times: number[] = [];
  for (const email of emails) times.push(email.receivedAt);
  for (const item of items) times.push(item.receivedAt);
  const now = Date.now();
  return {
    emails, items, emailMap,
    coveredFromTs: times.length > 0 ? Math.min(...times) : now,
    coveredToTs: times.length > 0 ? Math.max(...times) : now,
    latestPreviousReport,
  };
}
