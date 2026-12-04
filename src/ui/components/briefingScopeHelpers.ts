import type { ExtractedItem, LocaleCode, ReportTimeScope, StoredEmail, StoredReport } from "../../index";

export type BriefingScopeMode = "since" | "today" | "7d" | "range" | "all";

export interface BriefingScopeValue {
  mode: BriefingScopeMode;
  fromDate: string;
  toDate: string;
}

export interface BriefingScopeWindow {
  timeScope: ReportTimeScope;
  fromTs: number;
  toTs: number;
  sinceMode: boolean;
}

export interface BriefingScopeStats {
  matchedCount: number;
  matchedEmails: number;
  earliestMs: number;
  latestMs: number;
  spanMs: number;
}

const DAY_MS = 86_400_000;
export const SCALE_ITEM_LIMIT = 100;
export const SCALE_SPAN_MS = 180 * DAY_MS;

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function toDateInput(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(0, 0, 0, 0);
  return date.getTime();
}

function endOfDay(timestamp: number): number {
  const date = new Date(timestamp);
  date.setHours(23, 59, 59, 999);
  return date.getTime();
}

function parseDate(dateText: string, fallback: number, end: boolean): number {
  if (dateText.trim().length === 0) return fallback;
  const parsed = new Date(`${dateText}T00:00:00`).getTime();
  if (!Number.isFinite(parsed)) return fallback;
  return end ? endOfDay(parsed) : startOfDay(parsed);
}

function lastEligibleCoveredTo(reports: readonly StoredReport[]): number {
  let latest = 0;
  for (const report of reports) {
    if (report.checkpointEligible === false) continue;
    latest = Math.max(latest, report.coveredToTs);
  }
  return latest;
}

export function defaultBriefingScopeValue(nowMs: number = Date.now()): BriefingScopeValue {
  return { mode: "since", fromDate: toDateInput(nowMs - 7 * DAY_MS), toDate: toDateInput(nowMs) };
}

export function buildBriefingScopeWindow(value: BriefingScopeValue, reports: readonly StoredReport[], checkpointTs: number, nowMs: number = Date.now()): BriefingScopeWindow {
  if (value.mode === "since") {
    const fromTs = Math.max(lastEligibleCoveredTo(reports), checkpointTs);
    return { timeScope: { mode: "since_last_report" }, fromTs, toTs: nowMs, sinceMode: true };
  }
  if (value.mode === "today") {
    const fromTs = startOfDay(nowMs);
    return { timeScope: { mode: "date_range", fromTs, toTs: nowMs }, fromTs, toTs: nowMs, sinceMode: false };
  }
  if (value.mode === "7d") {
    const fromTs = nowMs - 7 * DAY_MS;
    return { timeScope: { mode: "date_range", fromTs, toTs: nowMs }, fromTs, toTs: nowMs, sinceMode: false };
  }
  if (value.mode === "range") {
    const fromTs = parseDate(value.fromDate, 0, false);
    const toTs = parseDate(value.toDate, nowMs, true);
    return { timeScope: { mode: "date_range", fromTs, toTs }, fromTs, toTs, sinceMode: false };
  }
  return { timeScope: { mode: "date_range", fromTs: 0, toTs: nowMs }, fromTs: 0, toTs: nowMs, sinceMode: false };
}

function inWindow(timestamp: number, window: BriefingScopeWindow): boolean {
  if (window.sinceMode) return timestamp > window.fromTs && timestamp <= window.toTs;
  return timestamp >= window.fromTs && timestamp <= window.toTs;
}

export function computeBriefingStats(items: readonly ExtractedItem[], emails: readonly StoredEmail[], window: BriefingScopeWindow): BriefingScopeStats {
  let matchedCount = 0;
  let matchedEmails = 0;
  let earliestMs = Number.POSITIVE_INFINITY;
  let latestMs = Number.NEGATIVE_INFINITY;
  for (const item of items) {
    if (!inWindow(item.receivedAt, window)) continue;
    matchedCount += 1;
    earliestMs = Math.min(earliestMs, item.receivedAt);
    latestMs = Math.max(latestMs, item.receivedAt);
  }
  for (const email of emails) {
    if (!inWindow(email.receivedAt, window)) continue;
    matchedEmails += 1;
    earliestMs = Math.min(earliestMs, email.receivedAt);
    latestMs = Math.max(latestMs, email.receivedAt);
  }
  if (matchedCount === 0 && matchedEmails === 0) return { matchedCount: 0, matchedEmails: 0, earliestMs: 0, latestMs: 0, spanMs: 0 };
  return { matchedCount, matchedEmails, earliestMs, latestMs, spanMs: Math.max(0, window.toTs - earliestMs) };
}

export function needsScaleConfirm(stats: BriefingScopeStats): boolean {
  return stats.matchedCount > SCALE_ITEM_LIMIT || stats.spanMs > SCALE_SPAN_MS;
}

export function formatScopeSpan(spanMs: number, locale: LocaleCode): string {
  const isZh = locale.toLowerCase().startsWith("zh");
  const totalDays = Math.max(0, Math.round(spanMs / DAY_MS));
  const months = Math.floor(totalDays / 30);
  const days = totalDays % 30;
  if (months === 0) return isZh ? `${days} 天` : `${days} days`;
  if (days === 0) return isZh ? `${months} 个月` : `${months} months`;
  return isZh ? `${months} 个月 ${days} 天` : `${months} months ${days} days`;
}