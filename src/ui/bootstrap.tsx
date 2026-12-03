import { StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { t, type LocaleCode } from "../index";
import App from "./App";
import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { DETECTED_BROWSER_LOCALE, queries } from "./services/runtime";

function StartupError({ locale, message }: { locale: LocaleCode; message: string }): JSX.Element {
  const isZh = locale.toLowerCase().startsWith("zh");
  const reload = (): void => {
    if (typeof window !== "undefined") window.location.reload();
  };
  return (
    <div className="flex h-full min-h-screen items-center justify-center bg-neutral-50 px-4 py-8 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <div className="w-full max-w-md border border-neutral-200 bg-white px-5 py-6 dark:border-neutral-800 dark:bg-neutral-950">
        <h1 className="text-base font-semibold tracking-tight">{t(locale, "app.name")}</h1>
        <p className="mt-2 text-sm leading-6 text-neutral-700 dark:text-neutral-300">
          {isZh ? "应用启动失败，请重新加载页面。" : "The app could not start. Please reload the page."}
        </p>
        <p className="mt-2 break-words text-xs text-neutral-500 dark:text-neutral-400">{message}</p>
        <button
          type="button"
          onClick={reload}
          className="mt-4 rounded-sm border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs text-white hover:bg-neutral-700 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300"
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
  try {
    await queries.getConfig();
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