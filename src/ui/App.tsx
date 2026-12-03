import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  BookOpen,
  CircleStop,
  Database,
  Funnel,
  House,
  ListChecks,
  Moon,
  PanelRight,
  PanelRightOpen,
  RefreshCw,
  Settings,
  Sun,
  type LucideIcon,
} from "lucide-react";
import { t, uiT, type LocaleCode, type UiKey } from "../index";
import { CopilotSidebar } from "./copilot/CopilotSidebar";
import { ManualModal } from "./components/ManualModal";
import { MemoryToast } from "./components/MemoryToast";
import { ResizablePane } from "./components/ResizablePane";
import { StatusBar } from "./components/StatusBar";
import { DataCenterPage } from "./pages/DataCenterPage";
import { HomePage } from "./pages/HomePage";
import { ProjectsPage } from "./pages/ProjectsPage";
import { RulesPage } from "./pages/RulesPage";
import { SettingsPage } from "./pages/SettingsPage";
import { DETECTED_BROWSER_LOCALE, isMailClientEnv, queries, runSyncJob, stopActiveJob, useJobState } from "./services/runtime";
import { tokenActions, useTokenTelemetry } from "./state/tokenStore";
import { uiActions, useUiState, type ActivePage } from "./state/uiStore";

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
const toolButtonClass =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const iconButtonClass =
  "rounded-sm border border-neutral-300 p-1 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const stopButtonClass =
  "flex items-center gap-1 rounded-sm border border-red-500 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";
const COPILOT_PANE_KEY = "ci.pane.copilot";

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
  const config = useLiveQuery(() => queries.getConfig(), []);
  const uiState = useUiState();
  const jobState = useJobState();
  const telemetry = useTokenTelemetry();
  const [copilotCollapsed, setCopilotCollapsed] = useState<boolean>(readCopilotCollapsed);
  const locale: LocaleCode = config?.global.ui_locale ?? DETECTED_BROWSER_LOCALE;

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
          void runSyncJob();
        }
      } else if (event.key === "Escape") {
        uiActions.setManualOpen(false);
      }
    }
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [jobState.running]);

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
        return (
          <button
            key={item.page}
            type="button"
            aria-label={uiT(locale, item.key)}
            title={uiT(locale, item.key)}
            onClick={() => uiActions.setActivePage(item.page)}
            className={`rounded-sm border p-1 ${uiState.activePage === item.page ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900" : "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900"}`}
          >
            <Icon size={14} />
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="flex h-full flex-col bg-neutral-50 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-neutral-200 bg-white px-2 dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex min-w-0 items-center gap-2">
          <span className="truncate text-sm font-semibold tracking-tight">{t(locale, "app.name")}</span>
          <span className="hidden shrink-0 border border-neutral-200 px-1.5 py-0.5 text-[10px] text-neutral-500 dark:border-neutral-800 dark:text-neutral-400 sm:inline">
            {isMailClientEnv ? uiT(locale, "env.mailClient") : uiT(locale, "env.localDemo")}
          </span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {jobState.running ? (
            <button type="button" onClick={stopActiveJob} className={stopButtonClass}>
              <CircleStop size={12} />
              {uiT(locale, "top.stop")}
            </button>
          ) : (
            <button type="button" onClick={() => void runSyncJob()} className={toolButtonClass}>
              <RefreshCw size={12} />
              {uiT(locale, "top.syncNow")}
            </button>
          )}
          <button type="button" onClick={() => uiActions.setManualOpen(true)} aria-label={uiT(locale, "top.manual")} title={uiT(locale, "top.manual")} className={iconButtonClass}>
            <BookOpen size={14} />
          </button>
          <button type="button" onClick={uiActions.toggleTheme} aria-label={uiState.theme === "dark" ? uiT(locale, "top.themeLight") : uiT(locale, "top.themeDark")} title={uiState.theme === "dark" ? uiT(locale, "top.themeLight") : uiT(locale, "top.themeDark")} className={iconButtonClass}>
            {uiState.theme === "dark" ? <Sun size={14} /> : <Moon size={14} />}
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
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-amber-500 bg-amber-50 px-3 py-1.5 text-[11px] text-amber-800 dark:bg-amber-950 dark:text-amber-200">
          <span>
            <span className="font-semibold">{uiT(locale, "usage.capTitle")}</span>
            <span className="ml-2">{uiT(locale, "usage.capBody")}</span>
          </span>
          <button type="button" onClick={tokenActions.overrideTodayCap} className="rounded-sm border border-amber-600 px-2 py-0.5 text-amber-800 hover:bg-amber-100 dark:border-amber-500 dark:text-amber-200 dark:hover:bg-amber-900">
            {uiT(locale, "usage.continue")}
          </button>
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
          collapsedContent={navCollapsed}
        >
          <nav className="flex flex-col gap-0.5 px-1.5 pb-1.5 pt-9">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = uiState.activePage === item.page;
              return (
                <button
                  key={item.page}
                  type="button"
                  onClick={() => uiActions.setActivePage(item.page)}
                  className={`flex items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs ${active ? "bg-neutral-900 text-white dark:bg-neutral-100 dark:text-neutral-900" : "text-neutral-600 hover:bg-neutral-100 dark:text-neutral-300 dark:hover:bg-neutral-900"}`}
                >
                  <Icon size={14} />
                  <span className="truncate">{uiT(locale, item.key)}</span>
                </button>
              );
            })}
          </nav>
        </ResizablePane>
        <div className="min-w-0 flex-1 overflow-y-auto">{renderPage()}</div>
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
        >
          <CopilotSidebar locale={locale} onCollapse={() => setCopilotCollapsed(true)} />
        </ResizablePane>
      </div>
      <StatusBar locale={locale} />
      <MemoryToast locale={locale} />
      <ManualModal open={uiState.manualOpen} locale={locale} onClose={() => uiActions.setManualOpen(false)} />
    </div>
  );
}
