import { useLiveQuery } from "dexie-react-hooks";
import { t, uiT, type LocaleCode } from "../../index";
import { OnboardingWizard } from "../components/OnboardingWizard";
import { isMailClientEnv, queries } from "../services/runtime";
import { uiActions, useUiState } from "../state/uiStore";

export interface HomePageProps {
  locale: LocaleCode;
}

const reopenClass =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";

export function HomePage({ locale }: HomePageProps) {
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const items = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []);
  const reports = useLiveQuery(() => queries.listReports(), []);
  const namedKeys = useLiveQuery(() => queries.listNamedKeys(), []);
  const config = useLiveQuery(() => queries.getConfig(), []);
  const uiState = useUiState();

  if (emails === undefined || items === undefined || reports === undefined || config === undefined || namedKeys === undefined) {
    return (
      <main className="flex h-full items-center justify-center bg-white text-xs text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">
        {uiT(locale, "common.loading")}
      </main>
    );
  }

  const emailCount = emails.length;
  const reportCount = reports.length;

  const hasConfiguredKey = (namedKeys ?? []).some((key) => key.hasApiKey);
  const showOnboarding =
    emailCount === 0 &&
    reportCount === 0 &&
    !uiState.onboardingCompleted &&
    (!hasConfiguredKey || uiState.onboardingForceOpen);

  if (showOnboarding) {
    return <OnboardingWizard locale={locale} config={config} />;
  }

  const stats = [
    { key: "home.statsEmails" as const, count: emailCount },
    { key: "home.statsItems" as const, count: items.length },
    { key: "home.statsReports" as const, count: reportCount },
  ];

  return (
    <main className="h-full overflow-y-auto bg-white px-4 py-4 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100 sm:px-6">
      <header className="flex flex-wrap items-start justify-between gap-2 border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <div>
          <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.home")}</h1>
          <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{t(locale, "app.description")}</p>
        </div>
        {emailCount === 0 ? (
          <button
            type="button"
            onClick={() => {
              uiActions.setOnboardingCompleted(false);
              uiActions.setOnboardingForceOpen(true);
            }}
            className={reopenClass}
          >
            {uiT(locale, "home.openGuide")}
          </button>
        ) : null}
      </header>
      <section className="mt-3 grid grid-cols-1 border border-neutral-200 sm:grid-cols-3 dark:border-neutral-800">
        {stats.map((entry) => (
          <div key={entry.key} className="border-b border-neutral-200 px-3 py-2 last:border-b-0 sm:border-b-0 sm:border-r sm:last:border-r-0 dark:border-neutral-800">
            <span className="text-xs text-neutral-600 dark:text-neutral-300">{uiT(locale, entry.key, { count: entry.count })}</span>
          </div>
        ))}
      </section>
      <div className="mt-4 grid grid-cols-1 gap-3 lg:grid-cols-[minmax(0,1fr)_320px]">
        <section className="min-h-[240px] border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="text-sm font-semibold">{uiT(locale, "page.home.placeholderTitle")}</h2>
          <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.home.placeholderBody")}</p>
          <div className="mt-6 space-y-2">
            <div className="h-8 border border-neutral-200 dark:border-neutral-800" />
            <div className="h-8 border border-neutral-200 dark:border-neutral-800" />
            <div className="h-8 border border-neutral-200 dark:border-neutral-800" />
          </div>
        </section>
        <section className="min-h-[240px] border border-neutral-200 p-4 dark:border-neutral-800">
          <h2 className="text-sm font-semibold">{uiT(locale, "nav.home")}</h2>
          <p className="mt-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "page.home.placeholderBody")}</p>
          <div className="mt-6 border-t border-neutral-200 pt-4 text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">
            {isMailClientEnv ? uiT(locale, "env.mailClient") : uiT(locale, "env.localDemo")}
          </div>
        </section>
      </div>
    </main>
  );
}