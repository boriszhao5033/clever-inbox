import { startTransition, useEffect, useState } from "react";
import {
  BookOpen,
  Database,
  Funnel,
  House,
  ListChecks,
  Moon,
  PanelRight,
  PanelRightOpen,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { t, uiT, type LocaleCode, type UiKey } from "../index";
import { CopilotSidebar } from "./copilot/CopilotSidebar";
import { LockedEditsReviewModal } from "./copilot/LockedEditsReviewModal";
import { LockedEditsStandalonePage } from "./copilot/LockedEditsStandalonePage";
import { ManualModal } from "./components/ManualModal";
import { MemoryToast } from "./components/MemoryToast";
import { ResizablePane } from "./components/ResizablePane";
import { StatusBar } from "./components/StatusBar";
import { SyncScopeModal } from "./components/SyncScopeModal";
import { TopSyncControls } from "./components/TopSyncControls";
import { DataCenterPage } from "./pages/DataCenterPage";
import { HomePage } from "./pages/HomePage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { RulesPage } from "./pages/RulesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { DETECTED_BROWSER_LOCALE, isMailClientEnv, useJobState } from "./services/runtime";
import { tokenActions, useTokenTelemetry } from "./state/tokenStore";
import { getUiSnapshot, resolveIsDarkTheme, uiActions, useUiState, type ActivePage } from "./state/uiStore";
import { useWorkspaceConfig } from "./state/workspaceLiveStore";

interface NavItem {
  page: ActivePage;
  key: UiKey;
  icon: LucideIcon;
}

const NAV_ITEMS: readonly NavItem[] = [
  { page: "home", key: "nav.home", icon: House },
  { page: "rules", key: "nav.rules", icon: Funnel },
  { page: "projects", key: "nav.projects", icon: ListChecks },
  { page: "data", key: "nav.data", icon: Database },
  { page: "settings", key: "nav.settings", icon: Settings },
];
const iconButtonClass = "ci-btn ci-btn-icon";
const COPILOT_PANE_KEY = "ci.pane.copilot";

function isStandaloneLockedEditsView(): boolean {
  try {
    if (typeof window === "undefined") return false;
    return new URLSearchParams(window.location.search).get("view") === "locked-edits-review";
  } catch {
    return false;
  }
}

function readCopilotCollapsed(): boolean {
  try {
    if (typeof localStorage === "undefined") return false;
    const raw = localStorage.getItem(COPILOT_PANE_KEY);
    if (raw === null) return false;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return false;
    return (parsed as Record<string, unknown>)["collapsed"] === true;
  } catch {
    return false;
  }
}

export default function App() {
  const config = useWorkspaceConfig();
  const uiState = useUiState();
  const isDarkTheme = resolveIsDarkTheme(uiState.theme);
  const jobState = useJobState();
  const telemetry = useTokenTelemetry();
  const [copilotCollapsed, setCopilotCollapsed] = useState<boolean>(readCopilotCollapsed);
  const [optimisticPage, setOptimisticPage] = useState<ActivePage | null>(null);
  const locale: LocaleCode = config?.global.ui_locale ?? DETECTED_BROWSER_LOCALE;
  const displayedPage = optimisticPage ?? uiState.activePage;
  const [standaloneLockedEdits] = useState<boolean>(isStandaloneLockedEditsView);

  useEffect(() => {
    function handleKey(event: KeyboardEvent): void {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && !event.shiftKey && event.key.toLowerCase() === "b") {
        event.preventDefault();
        setCopilotCollapsed((current) => !current);
      } else if (modifier && event.shiftKey && event.key.toLowerCase() === "l") {
        event.preventDefault();
        uiActions.toggleTheme();
      } else if (modifier && event.key === "Enter") {
        if (!jobState.running) {
          event.preventDefault();
          uiActions.openSyncScopeModal();
        }
      } else if (event.key === "Escape") {
        const target = event.target;
        if (
          target instanceof HTMLElement &&
          target.closest("input, textarea, select, [contenteditable='true'], [role='dialog'], [aria-modal='true']") !== null
        ) {
          return;
        }
        const snapshot = getUiSnapshot();
        if (snapshot.manualOpen) {
          uiActions.setManualOpen(false);
          return;
        }
        if (snapshot.syncModalOpen) {
          uiActions.closeSyncScopeModal();
          return;
        }
        if (document.querySelector("[role='dialog'], [aria-modal='true']") !== null) {
          return;
        }
        if (snapshot.activePage === "home" && snapshot.viewportContext.selected_email_id !== null) {
          uiActions.setViewportContext({ selected_email_id: null });
        }
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [jobState.running]);

  useEffect(() => {
    setOptimisticPage(null);
  }, [uiState.activePage]);

  function navigate(page: ActivePage): void {
    if (page === uiState.activePage) return;
    setOptimisticPage(page);
    startTransition(() => {
      uiActions.setActivePage(page);
    });
  }

  if (standaloneLockedEdits) {
    return <LockedEditsStandalonePage locale={locale} />;
  }

  function renderPage(): JSX.Element {
    switch (uiState.activePage) {
      case "rules":
        return <RulesPage locale={locale} />;
      case "projects":
        return <ProjectsPage locale={locale} />;
      case "data":
        return <DataCenterPage locale={locale} />;
      case "settings":
        return <SettingsPage locale={locale} />;
      default:
        return <HomePage locale={locale} />;
    }
  }

  const navCollapsed = (
    <div className="flex flex-col items-center gap-1">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = displayedPage === item.page;
        return (
          <button
            key={item.page}
            type="button"
            aria-label={uiT(locale, item.key)}
            title={uiT(locale, item.key)}
            onClick={() => navigate(item.page)}
            className={`ci-nav-item justify-center p-1.5 ${active ? "ci-nav-item-active" : ""}`}
          >
            <Icon size={14} />
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="ci-canvas flex h-full flex-col text-[var(--ci-text-primary)]">
      <header className="ci-rail flex h-10 shrink-0 items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-2">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-tight">{t(locale, "app.name")}</span>
          <span className="ci-badge-neutral hidden shrink-0 px-1.5 py-0.5 text-[10px] sm:inline">
            {isMailClientEnv ? uiT(locale, "env.mailClient") : uiT(locale, "env.localDemo")}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          <span
            className="ci-badge-neutral ci-stat-accent hidden px-1.5 py-0.5 text-[10px] md:inline"
            title={uiT(locale, "top.usageBadgeTitle", { used: telemetry.todayUsed.toLocaleString(), limit: telemetry.dailySoftCap.toLocaleString() })}
          >
            {uiT(locale, "top.usageBadge", { used: telemetry.todayUsed.toLocaleString() })}
          </span>
          <TopSyncControls locale={locale} onOpenScope={() => uiActions.openSyncScopeModal()} />
          <button type="button" onClick={() => uiActions.setManualOpen(true)} aria-label={uiT(locale, "top.manual")} title={uiT(locale, "top.manual")} className={iconButtonClass}>
            <BookOpen size={14} />
          </button>
          <button type="button" onClick={uiActions.toggleTheme} aria-label={isDarkTheme ? uiT(locale, "top.themeLight") : uiT(locale, "top.themeDark")} title={isDarkTheme ? uiT(locale, "top.themeLight") : uiT(locale, "top.themeDark")} className={iconButtonClass}>
            {isDarkTheme ? <Sun size={14} /> : <Moon size={14} />}
          </button>
          <button
            type="button"
            onClick={() => setCopilotCollapsed((current) => !current)}
            aria-label={copilotCollapsed ? uiT(locale, "top.expandSidebar") : uiT(locale, "top.collapseSidebar")}
            title={copilotCollapsed ? uiT(locale, "top.expandSidebar") : uiT(locale, "top.collapseSidebar")}
            className={iconButtonClass}
          >
            {copilotCollapsed ? <PanelRightOpen size={14} /> : <PanelRight size={14} />}
          </button>
        </div>
      </header>
      {telemetry.isSoftCapReached ? (
        <div className="ci-badge-warn flex shrink-0 flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-[11px]">
          <span>
            <span className="font-semibold">{uiT(locale, "usage.capTitle")}</span>
            <span className="ml-2">{uiT(locale, "usage.capBody")}</span>
          </span>
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" onClick={tokenActions.resetTodayUsage} className="ci-btn ci-btn-primary ci-btn-sm">
              {uiT(locale, "usage.resetTodayContinue")}
            </button>
            <button type="button" onClick={tokenActions.overrideTodayCap} className="ci-btn ci-btn-sm">
              {uiT(locale, "usage.continue")}
            </button>
          </div>
        </div>
      ) : null}
      <div className="flex min-h-0 flex-1">
        <ResizablePane
          storageKey="ci.pane.nav"
          side="left"
          defaultWidth={200}
          minWidth={150}
          maxWidth={280}
          collapsedWidth={44}
          locale={locale}
          surface="rail"
          collapsedContent={navCollapsed}
        >
          <nav className="flex flex-col gap-1 px-1.5 pb-1.5 pt-9">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = displayedPage === item.page;
              return (
                <button
                  key={item.page}
                  type="button"
                  onClick={() => navigate(item.page)}
                  className={`ci-nav-item text-xs ${active ? "ci-nav-item-active" : ""}`}
                >
                  <Icon size={14} />
                  <span className="truncate">{uiT(locale, item.key)}</span>
                </button>
              );
            })}
          </nav>
        </ResizablePane>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{renderPage()}</div>
        <ResizablePane
          storageKey="ci.pane.copilot"
          side="right"
          defaultWidth={320}
          minWidth={250}
          maxWidth={500}
          collapsedWidth={40}
          collapsed={copilotCollapsed}
          onCollapsedChange={setCopilotCollapsed}
          locale={locale}
          surface="elevated"
        >
          <CopilotSidebar locale={locale} onCollapse={() => setCopilotCollapsed(true)} />
        </ResizablePane>
      </div>
      <StatusBar locale={locale} />
      <MemoryToast locale={locale} />
      <ManualModal open={uiState.manualOpen} locale={locale} onClose={() => uiActions.setManualOpen(false)} />
      <SyncScopeModal
        open={uiState.syncModalOpen}
        locale={locale}
        preselectedAccountIds={uiState.syncModalPreselectedAccountIds}
        onClose={() => uiActions.closeSyncScopeModal()}
      />
      <LockedEditsReviewModal locale={locale} />
    </div>
  );
}
