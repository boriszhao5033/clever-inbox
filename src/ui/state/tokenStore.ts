import { useSyncExternalStore } from "react";
const TOKEN_KEY = "ci.tokenTelemetry";
const DEFAULT_SOFT_CAP = 200_000;
export interface TokenSnapshot {
  dailySoftCap: number;
  todayUsed: number;
  monthUsed: number;
  overriddenDay: string | null;
  isSoftCapReached: boolean;
}
interface PersistedTelemetry {
  dailySoftCap: number;
  dayKey: string;
  monthKey: string;
  todayUsed: number;
  monthUsed: number;
  overriddenDay: string | null;
}
type Listener = () => void;
const listeners = new Set<Listener>();
function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}
function localDayKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}
function localMonthKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}`;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value >= 0
    ? Math.floor(value)
    : fallback;
}
function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}
function freshTelemetry(date: Date): PersistedTelemetry {
  return {
    dailySoftCap: DEFAULT_SOFT_CAP,
    dayKey: localDayKey(date),
    monthKey: localMonthKey(date),
    todayUsed: 0,
    monthUsed: 0,
    overriddenDay: null,
  };
}
function normalize(raw: PersistedTelemetry, date: Date): PersistedTelemetry {
  const dayKey = localDayKey(date);
  const monthKey = localMonthKey(date);
  return {
    dailySoftCap: finiteNumber(raw.dailySoftCap, DEFAULT_SOFT_CAP),
    dayKey,
    monthKey,
    todayUsed: raw.dayKey === dayKey ? Math.max(0, Math.floor(raw.todayUsed)) : 0,
    monthUsed: raw.monthKey === monthKey ? Math.max(0, Math.floor(raw.monthUsed)) : 0,
    overriddenDay: stringOrNull(raw.overriddenDay),
  };
}
function loadTelemetry(date: Date): PersistedTelemetry {
  try {
    if (typeof localStorage === "undefined") return freshTelemetry(date);
    const raw = localStorage.getItem(TOKEN_KEY);
    if (raw === null) return freshTelemetry(date);
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) return freshTelemetry(date);
    return normalize(
      {
        dailySoftCap: finiteNumber(parsed["dailySoftCap"], DEFAULT_SOFT_CAP),
        dayKey: typeof parsed["dayKey"] === "string" ? parsed["dayKey"] : "",
        monthKey: typeof parsed["monthKey"] === "string" ? parsed["monthKey"] : "",
        todayUsed: finiteNumber(parsed["todayUsed"], 0),
        monthUsed: finiteNumber(parsed["monthUsed"], 0),
        overriddenDay: stringOrNull(parsed["overriddenDay"]),
      },
      date,
    );
  } catch {
    return freshTelemetry(date);
  }
}
function persistTelemetry(value: PersistedTelemetry): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(TOKEN_KEY, JSON.stringify(value));
  } catch {
    return;
  }
}
function buildSnapshot(value: PersistedTelemetry, dayKey: string): TokenSnapshot {
  return {
    dailySoftCap: value.dailySoftCap,
    todayUsed: value.todayUsed,
    monthUsed: value.monthUsed,
    overriddenDay: value.overriddenDay,
    isSoftCapReached:
      value.todayUsed >= value.dailySoftCap && value.overriddenDay !== dayKey,
  };
}
const initialDate = new Date();
let telemetry = loadTelemetry(initialDate);
let snapshot = buildSnapshot(telemetry, localDayKey(initialDate));
function emit(): void {
  for (const listener of listeners) listener();
}
function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getTokenSnapshot(): TokenSnapshot {
  const date = new Date();
  const next = normalize(telemetry, date);
  if (next.dayKey !== telemetry.dayKey || next.monthKey !== telemetry.monthKey) {
    telemetry = next;
    persistTelemetry(telemetry);
    snapshot = buildSnapshot(telemetry, next.dayKey);
  }
  return snapshot;
}
function commit(mutator: (current: PersistedTelemetry) => PersistedTelemetry): void {
  const date = new Date();
  telemetry = normalize(mutator(normalize(telemetry, date)), date);
  persistTelemetry(telemetry);
  snapshot = buildSnapshot(telemetry, localDayKey(date));
  emit();
}
function recordTokens(tokens: number): void {
  if (!Number.isFinite(tokens) || tokens <= 0) return;
  const amount = Math.round(tokens);
  commit((current) => ({
    ...current,
    todayUsed: current.todayUsed + amount,
    monthUsed: current.monthUsed + amount,
  }));
}
function setDailySoftCap(cap: number): void {
  if (!Number.isFinite(cap) || cap < 0) return;
  commit((current) => ({ ...current, dailySoftCap: Math.max(1_000, Math.round(cap)) }));
}
function overrideTodayCap(): void {
  commit((current) => ({ ...current, overriddenDay: current.dayKey }));
}
function resetTodayUsage(): void {
  commit((current) => ({ ...current, todayUsed: 0, overriddenDay: null }));
}
export const tokenActions = Object.freeze({
  recordTokens,
  setDailySoftCap,
  overrideTodayCap,
  resetTodayUsage,
});
export function useTokenTelemetry(): TokenSnapshot {
  return useSyncExternalStore(subscribe, getTokenSnapshot, getTokenSnapshot);
}
