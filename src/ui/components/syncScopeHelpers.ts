export type SyncScopeMode = "years" | "date";
export type ScopeWarningTier = "none" | "over5y" | "over10y";

export interface SyncScopeValue {
  mode: SyncScopeMode;
  years: number;
  startDate: string;
}

export const DAY_MS = 86_400_000;
const YEAR_MS = 365.25 * DAY_MS;
export const MIN_YEARS = 1;
export const MAX_YEARS = 30;

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatDateInput(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function clampYears(years: number): number {
  if (!Number.isFinite(years)) return MIN_YEARS;
  const rounded = Math.round(years);
  if (rounded < MIN_YEARS) return MIN_YEARS;
  if (rounded > MAX_YEARS) return MAX_YEARS;
  return rounded;
}

export function yearsToCutoffTs(years: number, nowMs: number = Date.now()): number {
  return nowMs - clampYears(years) * YEAR_MS;
}

export function dateToCutoffTs(dateText: string, nowMs: number = Date.now()): number {
  const parsed = dateText.trim().length > 0 ? new Date(`${dateText}T00:00:00`).getTime() : Number.NaN;
  const fallback = yearsToCutoffTs(MIN_YEARS, nowMs);
  const value = Number.isFinite(parsed) ? parsed : fallback;
  const floor = nowMs - MAX_YEARS * YEAR_MS;
  if (value < floor) return floor;
  if (value > nowMs) return nowMs;
  return value;
}

export function computeScopeCutoff(value: SyncScopeValue, nowMs: number = Date.now()): number {
  if (value.mode === "years") return yearsToCutoffTs(value.years, nowMs);
  return dateToCutoffTs(value.startDate, nowMs);
}

export function spanYears(cutoffTs: number, nowMs: number = Date.now()): number {
  if (cutoffTs <= 0) return MAX_YEARS;
  return Math.max(0, (nowMs - cutoffTs) / YEAR_MS);
}

export function getScopeTier(cutoffTs: number, nowMs: number = Date.now()): ScopeWarningTier {
  const span = spanYears(cutoffTs, nowMs);
  if (span > 10) return "over10y";
  if (span > 5) return "over5y";
  return "none";
}

export function defaultSyncScopeValue(nowMs: number = Date.now()): SyncScopeValue {
  return { mode: "years", years: MIN_YEARS, startDate: formatDateInput(yearsToCutoffTs(MIN_YEARS, nowMs)) };
}

export function dateInputBounds(nowMs: number = Date.now()): { min: string; max: string } {
  return { min: formatDateInput(nowMs - MAX_YEARS * YEAR_MS), max: formatDateInput(nowMs) };
}