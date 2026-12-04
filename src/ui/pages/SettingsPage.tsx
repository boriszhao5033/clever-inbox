import { uiT, type LocaleCode, type UiKey } from "../../index";
import { AccountAiDateSection } from "../components/AccountAiDateSection";
import { GeneralPrefsSection } from "../components/GeneralPrefsSection";
import { KeyFileDropzone } from "../components/KeyFileDropzone";
import { NamedKeysSection } from "../components/NamedKeysSection";
import { SlotConfigSection } from "../components/SlotConfigSection";
import { UsageAndRerunSection } from "../components/UsageAndRerunSection";
import { uiActions, useUiState, type SettingsTabId } from "../state/uiStore";

export interface SettingsPageProps {
  locale: LocaleCode;
}

const TABS: readonly { id: SettingsTabId; key: UiKey }[] = [
  { id: "keys", key: "settings.tab.keys" },
  { id: "models", key: "settings.tab.models" },
  { id: "general", key: "settings.tab.general" },
  { id: "usage", key: "settings.tab.usage" },
];

const tabBase = "rounded-sm border px-2.5 py-1 text-xs";
const tabActive =
  "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const tabIdle =
  "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";

export function SettingsPage({ locale }: SettingsPageProps) {
  const uiState = useUiState();
  const tab = uiState.settingsTab;

  return (
    <main className="h-full overflow-y-auto bg-white px-4 py-4 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100 sm:px-6">
      <header className="border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "settings.title")}</h1>
        <p className="mt-1 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "settings.subtitle")}</p>
      </header>
      <div className="mt-3 flex flex-wrap items-center gap-1 border-b border-neutral-200 pb-3 dark:border-neutral-800" role="tablist">
        {TABS.map((entry) => (
          <button
            key={entry.id}
            type="button"
            role="tab"
            aria-selected={tab === entry.id}
            onClick={() => uiActions.setSettingsTab(entry.id)}
            className={`${tabBase} ${tab === entry.id ? tabActive : tabIdle}`}
          >
            {uiT(locale, entry.key)}
          </button>
        ))}
      </div>
      <div className="mt-4 space-y-4">
        {tab === "keys" ? (
          <>
            <NamedKeysSection locale={locale} />
            <KeyFileDropzone locale={locale} />
          </>
        ) : null}
        {tab === "models" ? <SlotConfigSection locale={locale} /> : null}
        {tab === "general" ? (
          <>
            <GeneralPrefsSection locale={locale} />
            <AccountAiDateSection locale={locale} />
          </>
        ) : null}
        {tab === "usage" ? <UsageAndRerunSection locale={locale} /> : null}
      </div>
    </main>
  );
}