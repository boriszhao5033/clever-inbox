import { BookOpen, PanelRightClose, Plus } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { uiActions } from "../state/uiStore";

export interface CopilotSidebarProps {
  locale: LocaleCode;
  onCollapse?: () => void;
}

export function CopilotSidebar({ locale, onCollapse }: CopilotSidebarProps) {
  const contextPercent = 0;
  const tabClass = "shrink-0 rounded-sm border border-neutral-300 px-2 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
  const iconClass = "rounded-sm border border-neutral-200 p-1 text-neutral-600 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";

  return (
    <aside className="flex h-full flex-col bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <div className="shrink-0 border-b border-neutral-200 dark:border-neutral-800">
        <div className="flex items-center justify-between px-3 py-2">
          <span className="truncate text-xs font-semibold uppercase tracking-wide">{uiT(locale, "copilot.title")}</span>
          <button
            type="button"
            disabled={onCollapse === undefined}
            onClick={onCollapse}
            aria-label={uiT(locale, "top.collapseSidebar")}
            title={uiT(locale, "top.collapseSidebar")}
            className={iconClass}
          >
            <PanelRightClose size={14} />
          </button>
        </div>
        <div className="flex items-center gap-1 overflow-x-auto px-3 pb-2">
          <span className="shrink-0 border border-neutral-200 bg-neutral-50 px-2 py-0.5 text-[11px] font-medium dark:border-neutral-800 dark:bg-neutral-900">
            {uiT(locale, "copilot.sessionTab", { index: 1 })}
          </span>
          <button type="button" className={`${tabClass} flex items-center gap-1`}>
            <Plus size={12} />
            {uiT(locale, "copilot.newSession")}
          </button>
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <span className="border border-neutral-300 px-1.5 py-0.5 text-[11px] tabular-nums text-neutral-600 dark:border-neutral-700 dark:text-neutral-300">
            {uiT(locale, "copilot.contextUsage", { percent: contextPercent })}
          </span>
          <button type="button" disabled className={`${tabClass} disabled:cursor-not-allowed disabled:opacity-50`}>
            {uiT(locale, "copilot.compress")}
          </button>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        <div className="border border-neutral-200 p-3 dark:border-neutral-800">
          <h3 className="text-sm font-semibold">{uiT(locale, "copilot.placeholderTitle")}</h3>
          <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "copilot.placeholderBody")}</p>
          <button
            type="button"
            onClick={() => uiActions.setManualOpen(true)}
            className="mt-3 flex items-center gap-1 rounded-sm border border-neutral-300 px-2 py-1 text-xs text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
          >
            <BookOpen size={13} />
            {uiT(locale, "top.manual")}
          </button>
        </div>
      </div>
    </aside>
  );
}
