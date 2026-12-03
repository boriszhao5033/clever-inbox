import { Component, type ErrorInfo, type ReactNode } from "react";
import { t, type LocaleCode } from "../../index";
import { DETECTED_BROWSER_LOCALE } from "../services/runtime";

export interface AppErrorBoundaryProps {
  children: ReactNode;
}

interface AppErrorBoundaryState {
  hasError: boolean;
}

function fallbackLocale(): LocaleCode {
  return DETECTED_BROWSER_LOCALE;
}

export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  override state: AppErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): AppErrorBoundaryState {
    return { hasError: true };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Clever Inbox UI error", error, info.componentStack);
  }

  override render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }
    const locale = fallbackLocale();
    const isZh = locale.toLowerCase().startsWith("zh");
    const reload = (): void => {
      if (typeof window !== "undefined") window.location.reload();
    };
    return (
      <div className="flex h-full min-h-screen items-center justify-center bg-neutral-50 px-4 py-8 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
        <div className="w-full max-w-md border border-neutral-200 bg-white px-5 py-6 dark:border-neutral-800 dark:bg-neutral-950">
          <h1 className="text-base font-semibold tracking-tight">{t(locale, "app.name")}</h1>
          <p className="mt-2 text-sm leading-6 text-neutral-700 dark:text-neutral-300">
            {isZh ? "界面出现异常，请重新加载页面。" : "Something went wrong. Please reload the page."}
          </p>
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
}
