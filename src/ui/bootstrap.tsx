import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { t, type LocaleCode } from "../index";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { DETECTED_BROWSER_LOCALE, isHarnessActive, queries, store } from "./services/runtime";
import { hydrateDataRepairCheckpoint, isDataRepairRunning } from "./services/dataRepairEngine";
import { flushChatPersistence, hydrateChatStoreFromDb } from "./state/chatStore";
import { flushProjectPersistence, hydrateProjectsFromDb } from "./state/projectStore";
import { flushOverridePersistence, hydrateManualOverridesFromDb } from "./state/manualOverrideStore";
import { hydrateRadarAcknowledgedFromDb } from "./state/radarStore";
import { healWorkspaceOrphanReferences } from "./services/orphanSelfHealService";

function flushAllPersistence(): void {
  void Promise.all([flushChatPersistence(), flushProjectPersistence(), flushOverridePersistence()]);
}

function StartupError({ locale, message }: { locale: LocaleCode; message: string }): JSX.Element {
  const isZh = locale.toLowerCase().startsWith("zh");
  const reload = (): void => {
    if (typeof window !== "undefined") window.location.reload();
  };
  return (
    <div className="ci-canvas flex h-full min-h-screen items-center justify-center px-4 py-8 text-[var(--ci-text-primary)]">
      <div className="ci-card w-full max-w-md px-5 py-6">
        <h1 className="text-base font-semibold tracking-tight">{t(locale, "app.name")}</h1>
        <p className="mt-2 text-sm leading-6 text-[var(--ci-text-secondary)]">
          {isZh ? "应用启动失败，请重新加载页面。" : "The app could not start. Please reload the page."}
        </p>
        <p className="mt-2 break-words text-xs text-[var(--ci-text-muted)]">{message}</p>
        <button
          type="button"
          onClick={reload}
          className="ci-btn ci-btn-primary ci-btn-md mt-4"
        >
          {isZh ? "重新加载" : "Reload"}
        </button>
      </div>
    </div>
  );
}

function startupMessage(error: unknown): string {
  if (error instanceof Error) {
    const message = error.message.trim();
    if (message.length > 0) return message;
  }
  return typeof error === "string" && error.trim().length > 0 ? error.trim() : "Unknown startup error";
}

export async function mountApp(container: HTMLElement): Promise<Root> {
  const locale = DETECTED_BROWSER_LOCALE;
  if (typeof window !== "undefined") {
    window.addEventListener("pagehide", flushAllPersistence);
    window.addEventListener("beforeunload", flushAllPersistence);
  }
  try {
    if (import.meta.env.DEV && isHarnessActive()) {
      const { hydrateDevHarnessIfRequested } = await import("./services/devHarnessClient");
      await hydrateDevHarnessIfRequested(store);
    }
    let projectsHydrated: { ok: boolean } = { ok: false };
    try {
      const [_chatHydrated, hydratedProjects, _overridesHydrated, _radarHydrated] = await Promise.all([
        hydrateChatStoreFromDb(store),
        hydrateProjectsFromDb(store),
        hydrateManualOverridesFromDb(store),
        hydrateRadarAcknowledgedFromDb(store),
      ]);
      projectsHydrated = hydratedProjects;
    } catch {
      /* local migration failures must never block startup */
    }
    await queries.getConfig();
    await store.migratePromptPolicies();
    if (projectsHydrated.ok === true) {
      try {
        await healWorkspaceOrphanReferences(store);
      } catch {
        /* orphan reference healing must never block startup */
      }
    }
    if (!isDataRepairRunning()) {
      try {
        await hydrateDataRepairCheckpoint(store);
      } catch {
        /* checkpoint hydration must never block startup */
      }
    }
    try {
      await store.pruneExpiredCleanupRecycleSnapshots();
    } catch {
      /* expired recycle snapshot pruning must never block startup */
    }
  } catch (error) {
    const root = createRoot(container);
    root.render(<StartupError locale={locale} message={startupMessage(error)} />);
    return root;
  }
  const root = createRoot(container);
  root.render(
    <StrictMode>
      <AppErrorBoundary>
        <App />
      </AppErrorBoundary>
    </StrictMode>,
  );
  return root;
}