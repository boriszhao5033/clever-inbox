import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode } from "../../index";
import { queries } from "../services/runtime";

export interface RulesPageProps {
  locale: LocaleCode;
}

const HEX_COLOR = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;

function safeColor(value: string | undefined): string {
  const color = value?.trim() ?? "";
  return HEX_COLOR.test(color) ? color : "#737373";
}

export function RulesPage({ locale }: RulesPageProps) {
  const config = useLiveQuery(() => queries.getConfig(), []);
  const rules = config?.rules ?? [];
  const enabled = rules.filter((rule) => rule.enabled).length;

  return (
    <main className="h-full overflow-y-auto bg-white px-6 py-5 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <header className="border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.rules")}</h1>
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.rules.placeholderBody")}</p>
      </header>
      <section className="mt-4 border border-neutral-200 dark:border-neutral-800">
        <div className="border-b border-neutral-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-neutral-800">
          {uiT(locale, "rules.overview")}
        </div>
        <p className="px-3 py-3 text-sm">
          {config === undefined
            ? uiT(locale, "common.loading")
            : uiT(locale, "rules.activeCount", { enabled, total: rules.length })}
        </p>
      </section>
      <section className="mt-4 border border-neutral-200 dark:border-neutral-800">
        <div className="border-b border-neutral-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-neutral-800">
          {uiT(locale, "rules.presets")}
        </div>
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {rules.map((rule) => (
            <li key={rule.id} className="flex items-center justify-between gap-3 px-3 py-2">
              <div className="flex min-w-0 items-center gap-2">
                <span className="h-3 w-3 shrink-0 border border-neutral-300 dark:border-neutral-700" style={{ backgroundColor: safeColor(rule.color) }} />
                <span className="truncate text-sm">{rule.name}</span>
              </div>
              <span
                className={`shrink-0 border px-1.5 py-0.5 text-[11px] ${
                  rule.enabled
                    ? "border-emerald-600 text-emerald-700 dark:text-emerald-400"
                    : "border-neutral-300 text-neutral-500 dark:border-neutral-700 dark:text-neutral-400"
                }`}
              >
                {rule.enabled ? uiT(locale, "rules.enabled") : uiT(locale, "rules.disabled")}
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="mt-4 border border-neutral-200 p-4 dark:border-neutral-800">
        <h2 className="text-sm font-semibold">{uiT(locale, "page.rules.placeholderTitle")}</h2>
        <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.rules.placeholderBody")}</p>
      </section>
    </main>
  );
}
