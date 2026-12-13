import { useSyncExternalStore } from "react";

export const RADAR_DISMISSED_KEY = "ci.radar.dismissed";
export const HOME_RADAR_DEFAULT_CAPACITY = 6;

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
const displayListeners = new Set<Listener>();
let dismissed: readonly string[] = Object.freeze(readDismissed());
let currentlyDisplayedRadarIds: readonly string[] = Object.freeze([]);
let currentlyDisplayedRadarCapacity = HOME_RADAR_DEFAULT_CAPACITY;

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

function emitDisplay(): void {
  for (const listener of displayListeners) listener();
}

function commit(next: readonly string[]): void {
  dismissed = Object.freeze(sanitizeIds(next));
  persist();
  emit();
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function subscribeDisplay(listener: Listener): () => void {
  displayListeners.add(listener);
  return () => {
    displayListeners.delete(listener);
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
  const next = sanitizeIds(readDismissed());
  const changed = next.length !== dismissed.length || next.some((id, index) => id !== dismissed[index]);
  dismissed = Object.freeze(next);
  if (changed) emit();
}

export function useDismissedRadarIds(): readonly string[] {
  return useSyncExternalStore(subscribe, getDismissedRadarIds, getDismissedRadarIds);
}

export function getCurrentlyDisplayedRadarIds(): readonly string[] {
  return currentlyDisplayedRadarIds;
}

export function getCurrentlyDisplayedRadarCapacity(): number {
  return currentlyDisplayedRadarCapacity;
}

export function setCurrentlyDisplayedRadarIds(ids: readonly string[], capacity?: number): void {
  currentlyDisplayedRadarIds = Object.freeze(sanitizeIds(ids));
  if (capacity !== undefined && Number.isFinite(capacity) && capacity >= 0) {
    currentlyDisplayedRadarCapacity = Math.floor(capacity);
  }
  emitDisplay();
}

export function clearCurrentlyDisplayedRadarIds(): void {
  currentlyDisplayedRadarIds = Object.freeze([]);
  emitDisplay();
}

export function useCurrentlyDisplayedRadarIds(): readonly string[] {
  return useSyncExternalStore(subscribeDisplay, getCurrentlyDisplayedRadarIds, getCurrentlyDisplayedRadarIds);
}

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event: StorageEvent): void => {
    if (event.key !== RADAR_DISMISSED_KEY) return;
    reloadRadarDismissedFromStorage();
  });
}