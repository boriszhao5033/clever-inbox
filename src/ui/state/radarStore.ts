import { useSyncExternalStore } from "react";

export const RADAR_DISMISSED_KEY = "ci.radar.dismissed";

function sanitizeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const output: string[] = [];
  for (const entry of value) {
    if (typeof entry !== "string") continue;
    const trimmed = entry.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    output.push(trimmed);
  }
  return output;
}

function readDismissed(): string[] {
  try {
    if (typeof localStorage === "undefined") return [];
    const raw = localStorage.getItem(RADAR_DISMISSED_KEY);
    if (raw === null) return [];
    return sanitizeIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

type Listener = () => void;
const listeners = new Set<Listener>();
let dismissed: readonly string[] = readDismissed();

function persist(): void {
  try {
    if (typeof localStorage === "undefined") return;
    localStorage.setItem(RADAR_DISMISSED_KEY, JSON.stringify(dismissed));
  } catch {
    return;
  }
}

function emit(): void {
  for (const listener of listeners) listener();
}

function commit(next: readonly string[]): void {
  const normalized = sanitizeIds(next);
  if (normalized.length === dismissed.length && normalized.every((id, index) => id === dismissed[index])) return;
  dismissed = normalized;
  persist();
  emit();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getDismissedRadarIds(): readonly string[] {
  return dismissed;
}

export function acknowledgeRadarEntries(ids: readonly string[]): void {
  commit([...dismissed, ...sanitizeIds(ids)]);
}

export function restoreRadarEntries(ids: readonly string[]): void {
  const remove = new Set(sanitizeIds(ids));
  if (remove.size === 0) return;
  commit(dismissed.filter((id) => !remove.has(id)));
}

export function replaceDismissedRadarIds(ids: readonly string[]): void {
  commit(sanitizeIds(ids));
}

export function clearDismissedRadarItems(): void {
  commit([]);
}

export function reloadRadarDismissedFromStorage(): void {
  dismissed = readDismissed();
  emit();
}

export function useDismissedRadarIds(): readonly string[] {
  return useSyncExternalStore(subscribe, getDismissedRadarIds, getDismissedRadarIds);
}