import { useState } from "react";
import { uiT, type LocaleCode } from "../../index";

type ProjectView = "timeline" | "comparison";

export interface ProjectsPageProps {
  locale: LocaleCode;
}

const tabBase = "rounded-sm border px-3 py-1 text-xs";
const tabActive = "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const tabIdle = "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";

export function ProjectsPage({ locale }: ProjectsPageProps) {
  const [view, setView] = useState<ProjectView>("timeline");
  const timeline = view === "timeline";
  const title = timeline ? uiT(locale, "projects.timeline") : uiT(locale, "projects.comparison");
  const body = timeline ? uiT(locale, "projects.timelineBody") : uiT(locale, "projects.comparisonBody");

  return (
    <main className="h-full overflow-y-auto bg-white px-6 py-5 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.projects")}</h1>
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.projects.placeholderBody")}</p>
      </header>
      <div className="mt-4 inline-flex border border-neutral-200 p-0.5 dark:border-neutral-800">
        <button type="button" onClick={() => setView("timeline")} className={`${tabBase} ${timeline ? tabActive : tabIdle}`}>
          {uiT(locale, "projects.timeline")}
        </button>
        <button type="button" onClick={() => setView("comparison")} className={`${tabBase} ${timeline ? tabIdle : tabActive}`}>
          {uiT(locale, "projects.comparison")}
        </button>
      </div>
      <section className="mt-4 min-h-[240px] border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-sm font-semibold">{title}</h2>
        <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{body}</p>
        <div className="mt-6 border-t border-neutral-200 pt-4 text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
          {uiT(locale, "page.projects.placeholderTitle")}
        </div>
      </section>
    </main>
  );
}
