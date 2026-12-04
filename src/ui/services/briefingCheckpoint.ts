import { useSyncExternalStore } from "react";

export const LAST_REPORT_CHECKPOINT_KEY = "ci.lastReportCheckpointTs";
export const ACCOUNT_AI_MIN_DATE_KEY = "ci.accountAiMinDates";

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function readStorage(key: string): string | null {
  try {
    if (typeof localStorage === "undefined") return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}
function writeStorage(key: string, value: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(key, value);
  } catch {
    return;
  }
}
function removeStorage(key: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.removeItem(key);
  } catch {
    return;
  }
}

export function getSavedReportCheckpointTs(): number {
  const raw = readStorage(LAST_REPORT_CHECKPOINT_KEY);
  const value = raw === null ? Number.NaN : Number(raw);
  return Number.isFinite(value) && value >= 0 ? value : 0;
}
export function saveReportCheckpointTs(ts: number): void {
  if (!Number.isFinite(ts) || ts <= 0) return;
  writeStorage(LAST_REPORT_CHECKPOINT_KEY, String(Math.max(getSavedReportCheckpointTs(), ts)));
}
export function clearSavedReportCheckpointTs(): void {
  removeStorage(LAST_REPORT_CHECKPOINT_KEY);
}

function parseAccountDates(raw: string | null): Record<string, string> {
  if (raw === null || raw.trim().length === 0) return {};
  try {
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [accountId, value] of Object.entries(parsed)) {
      if (typeof value === "string" && ISO_DATE.test(value)) result[accountId] = value;
    }
    return result;
  } catch {
    return {};
  }
}
function readAccountDates(): Record<string, string> {
  return parseAccountDates(readStorage(ACCOUNT_AI_MIN_DATE_KEY));
}

let hookSnapshot: Record<string, string> | null = null;
const accountDateListeners = new Set<() => void>();
function getHookSnapshot(): Record<string, string> {
  if (hookSnapshot === null) hookSnapshot = readAccountDates();
  return hookSnapshot;
}
function subscribeAccountDates(listener: () => void): () => void {
  accountDateListeners.add(listener);
  return () => {
    accountDateListeners.delete(listener);
  };
}

export function getAccountAiMinDates(): Record<string, string> {
  return { ...readAccountDates() };
}
export function setAccountAiMinDate(accountId: string, isoDate: string | null): Record<string, string> {
  const next = { ...readAccountDates() };
  if (isoDate === null || !ISO_DATE.test(isoDate)) delete next[accountId];
  else next[accountId] = isoDate;
  hookSnapshot = next;
  writeStorage(ACCOUNT_AI_MIN_DATE_KEY, JSON.stringify(next));
  for (const listener of accountDateListeners) listener();
  return { ...next };
}
export function getAccountAiMinTimestamps(): Record<string, number> {
  const result: Record<string, number> = {};
  for (const [accountId, isoDate] of Object.entries(readAccountDates())) {
    const timestamp = new Date(`${isoDate}T00:00:00`).getTime();
    if (Number.isFinite(timestamp) && timestamp > 0) result[accountId] = timestamp;
  }
  return result;
}
export function useAccountAiMinDates(): Record<string, string> {
  return useSyncExternalStore(subscribeAccountDates, getHookSnapshot, getHookSnapshot);
}
