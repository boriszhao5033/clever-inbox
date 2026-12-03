import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode } from "../../index";
import { queries } from "../services/runtime";

export interface DataCenterPageProps {
  locale: LocaleCode;
}

export function DataCenterPage({ locale }: DataCenterPageProps) {
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const items = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []);
  const reports = useLiveQuery(() => queries.listReports(), []);
  const stats = [
    uiT(locale, "home.statsEmails", { count: emails?.length ?? 0 }),
    uiT(locale, "home.statsItems", { count: items?.length ?? 0 }),
    uiT(locale, "home.statsReports", { count: reports?.length ?? 0 }),
  ];

  return (
    <main className="h-full overflow-y-auto bg-white px-6 py-5 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.data")}</h1>
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.data.placeholderBody")}</p>
      </header>
      <section className="mt-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300">{uiT(locale, "data.overview")}</h2>
        <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3">
          {stats.map((label) => (
            <div key={label} className="border border-neutral-200 px-3 py-3 text-sm dark:border-neutral-800">
              {label}
            </div>
          ))}
        </div>
      </section>
      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        <section className="border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="text-sm font-semibold">{uiT(locale, "data.exportTitle")}</h2>
          <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "data.exportBody")}</p>
        </section>
        <section className="border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="text-sm font-semibold">{uiT(locale, "data.archiveTitle")}</h2>
          <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "data.archiveBody")}</p>
        </section>
      </div>
      <section className="mt-4 border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-sm font-semibold">{uiT(locale, "page.data.placeholderTitle")}</h2>
        <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.data.placeholderBody")}</p>
      </section>
    </main>
  );
}
