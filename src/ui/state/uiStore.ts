import { useSyncExternalStore } from "react";
import { DEFAULT_ACCENT_HEX, applyAccentVariablesToDocument, resolveSafeAccentHex } from "../theme/accentPalette";
export type ActivePage = "home" | "rules" | "projects" | "data" | "settings";
export type SettingsTabId =
  | "keys"
  | "models"
  | "prompts"
  | "general"
  | "accounts"
  | "advanced"
  | "maintenance"
  | "usage";
export type IgnoredDisplayMode = "collapsed" | "hidden";
export type UiTheme = "light" | "dark" | "system";
export interface ViewportContext {
  current_page: ActivePage;
  active_account: string | null;
  selected_email_id: string | null;
  active_project_id: string | null;
  active_filters: Record<string, string | boolean | null>;
}
export interface UiState {
  theme: UiTheme;
  accentColor: string;
  activePage: ActivePage;
  settingsTab: SettingsTabId;
  manualOpen: boolean;
  failedDrawerOpen: boolean;
  onboardingCompleted: boolean;
  onboardingForceOpen: boolean;
  bootstrapPrompt: string;
  autoReportOnStartup: boolean;
  autoApproveLockedEdits: boolean;
  ignoredDisplayMode: IgnoredDisplayMode;
  syncModalOpen: boolean;
  syncModalPreselectedAccountIds: readonly string[] | null;
  viewportContext: ViewportContext;
}
type ViewportPatch = Partial<ViewportContext>;
type Listener = () => void;
const THEME_KEY = "ci.theme";
export const ACCENT_COLOR_KEY = "ci.accentColor";
const AUTO_REPORT_KEY = "ci.autoReportOnStartup";
const AUTO_APPROVE_LOCKED_EDITS_KEY = "ci.autoApproveLockedEdits";
const IGNORED_MODE_KEY = "ci.ignoredDisplayMode";
const ONBOARDING_KEY = "ci.onboardingCompleted";
const BOOTSTRAP_KEY = "ci.bootstrapPrompt";
const DARK_QUERY = "(prefers-color-scheme: dark)";
const listeners = new Set<Listener>();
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
function readTheme(): UiTheme {
  const raw = readStorage(THEME_KEY);
  return raw === "dark" || raw === "system" ? raw : "light";
}
function readAccentColor(): string {
  return resolveSafeAccentHex(readStorage(ACCENT_COLOR_KEY));
}
function readAutoReport(): boolean {
  return readStorage(AUTO_REPORT_KEY) === "true";
}
function readAutoApproveLockedEdits(): boolean {
  return readStorage(AUTO_APPROVE_LOCKED_EDITS_KEY) === "true";
}
function readOnboardingCompleted(): boolean {
  return readStorage(ONBOARDING_KEY) === "true";
}
function readBootstrapPrompt(): string {
  return readStorage(BOOTSTRAP_KEY) ?? "";
}
function readIgnoredMode(): IgnoredDisplayMode {
  return readStorage(IGNORED_MODE_KEY) === "hidden" ? "hidden" : "collapsed";
}
function systemPrefersDark(): boolean {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return false;
    return window.matchMedia(DARK_QUERY).matches;
  } catch {
    return false;
  }
}
export function resolveIsDarkTheme(theme: UiTheme): boolean {
  if (theme === "system") return systemPrefersDark();
  return theme === "dark";
}
function applyTheme(theme: UiTheme, accentColor: string): void {
  const isDark = resolveIsDarkTheme(theme);
  try {
    if (typeof document === "undefined" || document.documentElement === null) return;
    document.documentElement.classList.toggle("dark", isDark);
  } catch {
    return;
  }
  applyAccentVariablesToDocument(accentColor, isDark);
}
let state: UiState = {
  theme: readTheme(),
  accentColor: readAccentColor(),
  activePage: "home",
  settingsTab: "keys",
  manualOpen: false,
  failedDrawerOpen: false,
  onboardingCompleted: readOnboardingCompleted(),
  onboardingForceOpen: false,
  bootstrapPrompt: readBootstrapPrompt(),
  autoReportOnStartup: readAutoReport(),
  autoApproveLockedEdits: readAutoApproveLockedEdits(),
  ignoredDisplayMode: readIgnoredMode(),
  syncModalOpen: false,
  syncModalPreselectedAccountIds: null,
  viewportContext: {
    current_page: "home",
    active_account: null,
    selected_email_id: null,
    active_project_id: null,
    active_filters: {},
  },
};
applyTheme(state.theme, state.accentColor);
function watchSystemTheme(): void {
  try {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(DARK_QUERY);
    const handleChange = (): void => {
      if (state.theme === "system") applyTheme("system", state.accentColor);
    };
    if (typeof query.addEventListener === "function") query.addEventListener("change", handleChange);
    else if (typeof query.addListener === "function") query.addListener(handleChange);
  } catch {
    return;
  }
}
watchSystemTheme();
function emit(): void {
  for (const listener of listeners) listener();
}
function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getUiSnapshot(): UiState {
  return state;
}
export function reloadUiPrefsFromStorage(): void {
  const theme = readTheme();
  const accentColor = readAccentColor();
  const bootstrapPrompt = readBootstrapPrompt();
  const autoReportOnStartup = readAutoReport();
  const autoApproveLockedEdits = readAutoApproveLockedEdits();
  const ignoredDisplayMode = readIgnoredMode();
  const onboardingCompleted = readOnboardingCompleted();
  applyTheme(theme, accentColor);
  if (
    state.theme === theme
    && state.accentColor === accentColor
    && state.bootstrapPrompt === bootstrapPrompt
    && state.autoReportOnStartup === autoReportOnStartup
    && state.autoApproveLockedEdits === autoApproveLockedEdits
    && state.ignoredDisplayMode === ignoredDisplayMode
    && state.onboardingCompleted === onboardingCompleted
  ) {
    return;
  }
  commit({
    ...state,
    theme,
    accentColor,
    bootstrapPrompt,
    autoReportOnStartup,
    autoApproveLockedEdits,
    ignoredDisplayMode,
    onboardingCompleted,
  });
}
function commit(next: UiState): void {
  state = next;
  emit();
}
function setTheme(theme: UiTheme): void {
  writeStorage(THEME_KEY, theme);
  applyTheme(theme, state.accentColor);
  if (state.theme === theme) return;
  commit({ ...state, theme });
}
function toggleTheme(): void {
  setTheme(resolveIsDarkTheme(state.theme) ? "light" : "dark");
}
function setAccentColor(hex: string): void {
  const accentColor = resolveSafeAccentHex(hex);
  writeStorage(ACCENT_COLOR_KEY, accentColor);
  applyAccentVariablesToDocument(accentColor, resolveIsDarkTheme(state.theme));
  if (state.accentColor === accentColor) return;
  commit({ ...state, accentColor });
}
function resetAccentColor(): void {
  setAccentColor(DEFAULT_ACCENT_HEX);
}
function setActivePage(activePage: ActivePage): void {
  if (state.activePage === activePage) return;
  commit({
    ...state,
    activePage,
    viewportContext: { ...state.viewportContext, current_page: activePage },
  });
}
function setSettingsTab(settingsTab: SettingsTabId): void {
  if (state.settingsTab === settingsTab) return;
  commit({ ...state, settingsTab });
}
function setManualOpen(manualOpen: boolean): void {
  if (state.manualOpen === manualOpen) return;
  commit({ ...state, manualOpen });
}
function setFailedDrawerOpen(failedDrawerOpen: boolean): void {
  if (state.failedDrawerOpen === failedDrawerOpen) return;
  commit({ ...state, failedDrawerOpen });
}
function setOnboardingCompleted(onboardingCompleted: boolean): void {
  writeStorage(ONBOARDING_KEY, onboardingCompleted ? "true" : "false");
  if (state.onboardingCompleted === onboardingCompleted) return;
  commit({ ...state, onboardingCompleted });
}
function setOnboardingForceOpen(onboardingForceOpen: boolean): void {
  if (state.onboardingForceOpen === onboardingForceOpen) return;
  commit({ ...state, onboardingForceOpen });
}
function dismissOnboarding(): void {
  writeStorage(ONBOARDING_KEY, "true");
  if (state.onboardingCompleted && !state.onboardingForceOpen) return;
  commit({ ...state, onboardingCompleted: true, onboardingForceOpen: false });
}
function openSettingsTab(settingsTab: SettingsTabId): void {
  dismissOnboarding();
  setSettingsTab(settingsTab);
  setActivePage("settings");
}
function setBootstrapPrompt(bootstrapPrompt: string): void {
  writeStorage(BOOTSTRAP_KEY, bootstrapPrompt);
  if (state.bootstrapPrompt === bootstrapPrompt) return;
  commit({ ...state, bootstrapPrompt });
}
function setAutoReportOnStartup(autoReportOnStartup: boolean): void {
  writeStorage(AUTO_REPORT_KEY, autoReportOnStartup ? "true" : "false");
  if (state.autoReportOnStartup === autoReportOnStartup) return;
  commit({ ...state, autoReportOnStartup });
}
function setAutoApproveLockedEdits(autoApproveLockedEdits: boolean): void {
  writeStorage(AUTO_APPROVE_LOCKED_EDITS_KEY, autoApproveLockedEdits ? "true" : "false");
  if (state.autoApproveLockedEdits === autoApproveLockedEdits) return;
  commit({ ...state, autoApproveLockedEdits });
}
function setIgnoredDisplayMode(ignoredDisplayMode: IgnoredDisplayMode): void {
  writeStorage(IGNORED_MODE_KEY, ignoredDisplayMode);
  if (state.ignoredDisplayMode === ignoredDisplayMode) return;
  commit({ ...state, ignoredDisplayMode });
}
function setViewportContext(changes: ViewportPatch): void {
  const active_filters =
    changes.active_filters === undefined
      ? state.viewportContext.active_filters
      : { ...state.viewportContext.active_filters, ...changes.active_filters };
  commit({
    ...state,
    viewportContext: { ...state.viewportContext, ...changes, active_filters, current_page: state.activePage },
  });
}
function openSyncScopeModal(preselectedAccountIds?: readonly string[] | null): void {
  const preselected =
    preselectedAccountIds !== undefined && preselectedAccountIds !== null && preselectedAccountIds.length > 0
      ? [...preselectedAccountIds]
      : null;
  commit({ ...state, syncModalOpen: true, syncModalPreselectedAccountIds: preselected });
}
function closeSyncScopeModal(): void {
  commit({ ...state, syncModalOpen: false, syncModalPreselectedAccountIds: null });
}
export const uiActions = Object.freeze({
  setTheme,
  toggleTheme,
  setAccentColor,
  resetAccentColor,
  setActivePage,
  setSettingsTab,
  setManualOpen,
  setFailedDrawerOpen,
  setOnboardingCompleted,
  setOnboardingForceOpen,
  dismissOnboarding,
  openSettingsTab,
  setBootstrapPrompt,
  setAutoReportOnStartup,
  setAutoApproveLockedEdits,
  setIgnoredDisplayMode,
  setViewportContext,
  openSyncScopeModal,
  closeSyncScopeModal,
});
export function useUiState(): UiState {
  return useSyncExternalStore(subscribe, getUiSnapshot, getUiSnapshot);
}