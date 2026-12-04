import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { getRegisteredLocales, uiT, type GlobalConfig, type LocaleCode } from "../../index";
import { queries, updateGlobalPreferences } from "../services/runtime";
import { uiActions, useUiState } from "../state/uiStore";

export interface GeneralPrefsSectionProps {
  locale: LocaleCode;
}

type SaveStatus = "idle" | "saved" | "error";

const AI_LANGUAGES = ["zh-CN", "en-US", "ja-JP", "de-DE"];
const COMMON_TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Europe/Berlin",
  "Europe/London",
  "America/New_York",
  "America/Los_Angeles",
  "UTC",
];
const inputClass =
  "w-full rounded-sm border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-[var(--ci-bg-canvas)] dark:text-neutral-100 dark:focus:border-neutral-100";
const labelClass = "text-[11px] font-medium uppercase tracking-wide text-[var(--ci-text-muted)]";
const smallButtonClass =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-[var(--ci-bg-hover)] dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";

function localeLabel(code: string): string {
  if (code === "zh-CN") return "简体中文 (zh-CN)";
  if (code === "en-US") return "English (en-US)";
  return code;
}

export function GeneralPrefsSection({ locale }: GeneralPrefsSectionProps) {
  const config = useLiveQuery(() => queries.getConfig(), []);
  const uiState = useUiState();
  const [outputLanguage, setOutputLanguage] = useState("");
  const [timezone, setTimezone] = useState("");
  const [blockedInput, setBlockedInput] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);
  const detectedTimezone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const timezones = [detectedTimezone, ...COMMON_TIMEZONES.filter((zone) => zone !== detectedTimezone)];
  const blockedSenders = config?.global.blocked_senders ?? [];

  useEffect(() => {
    if (config === undefined || initialized.current) return;
    initialized.current = true;
    setOutputLanguage(config.global.output_language);
    setTimezone(config.global.timezone);
  }, [config]);

  async function persist(changes: Partial<GlobalConfig>): Promise<void> {
    setBusy(true);
    setStatus("idle");
    try {
      await updateGlobalPreferences(changes);
      setStatus("saved");
    } catch {
      setStatus("error");
    } finally {
      setBusy(false);
    }
  }

  function saveLanguageAndZone(): void {
    const language = outputLanguage.trim();
    const zone = timezone.trim();
    if (language.length === 0 || zone.length === 0) {
      setStatus("error");
      return;
    }
    void persist({ output_language: language, timezone: zone });
  }

  function addBlocked(): void {
    const value = blockedInput.trim();
    if (value.length === 0 || config === undefined) return;
    setBlockedInput("");
    if (blockedSenders.includes(value)) return;
    void persist({ blocked_senders: [...blockedSenders, value] });
  }

  return (
    <section className="border border-[var(--ci-border-default)]">
      <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.general")}</h2>
      </div>
      <div className="space-y-4 px-3 py-3">
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "pref.uiLanguage")}</span>
            <select
              value={config?.global.ui_locale ?? ""}
              disabled={busy || config === undefined}
              onChange={(event) => void persist({ ui_locale: event.target.value })}
              className={inputClass}
            >
              {getRegisteredLocales().map((code) => (
                <option key={code} value={code}>{localeLabel(code)}</option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "pref.aiLanguage")}</span>
            <input
              type="text"
              list="ci-ai-languages"
              value={outputLanguage}
              onChange={(event) => setOutputLanguage(event.target.value)}
              className={inputClass}
            />
            <datalist id="ci-ai-languages">
              {AI_LANGUAGES.map((code) => (
                <option key={code} value={code}>{localeLabel(code)}</option>
              ))}
            </datalist>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "pref.timezone")}</span>
            <input
              type="text"
              list="ci-timezones"
              value={timezone}
              onChange={(event) => setTimezone(event.target.value)}
              className={inputClass}
            />
            <datalist id="ci-timezones">
              {timezones.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </label>
          <div className="flex items-end gap-2">
            <button type="button" disabled={busy || config === undefined} onClick={saveLanguageAndZone} className={smallButtonClass}>
              {uiT(locale, "settings.saveGeneral")}
            </button>
            {status === "saved" ? <span className="text-[11px] text-emerald-700 text-[var(--ci-success-text)]">{uiT(locale, "settings.saveSuccess")}</span> : null}
            {status === "error" ? <span className="text-[11px] text-red-600 text-[var(--ci-danger-text)]">{uiT(locale, "settings.saveError")}</span> : null}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          <label className="flex items-center gap-2 text-xs text-[var(--ci-text-secondary)]">
            <input type="checkbox" checked={uiState.autoReportOnStartup} onChange={(event) => uiActions.setAutoReportOnStartup(event.target.checked)} className="h-4 w-4 accent-neutral-900 dark:accent-neutral-100" />
            {uiT(locale, "pref.autoReport")}
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "pref.ignoredMode")}</span>
            <select
              value={uiState.ignoredDisplayMode}
              onChange={(event) => uiActions.setIgnoredDisplayMode(event.target.value === "hidden" ? "hidden" : "collapsed")}
              className={inputClass}
            >
              <option value="collapsed">{uiT(locale, "pref.ignoredCollapse")}</option>
              <option value="hidden">{uiT(locale, "pref.ignoredHide")}</option>
            </select>
          </label>
          <label className="flex items-center gap-2 text-xs text-[var(--ci-text-secondary)]">
            <input type="checkbox" checked={config?.global.auto_vision_for_image_only ?? false} disabled={busy || config === undefined} onChange={(event) => void persist({ auto_vision_for_image_only: event.target.checked })} className="h-4 w-4 accent-neutral-900 dark:accent-neutral-100" />
            {uiT(locale, "pref.imageAuto")}
          </label>
        </div>
        <div className="border-t border-neutral-200 pt-3 dark:border-neutral-800">
          <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.blocked")}</h3>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <input
              type="text"
              value={blockedInput}
              placeholder={uiT(locale, "pref.blockedPlaceholder")}
              onChange={(event) => setBlockedInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  addBlocked();
                }
              }}
              className="min-w-0 flex-1 rounded-sm border border-neutral-300 bg-white px-2 py-1 text-xs outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-[var(--ci-bg-canvas)] dark:focus:border-neutral-100"
            />
            <button type="button" disabled={busy || config === undefined} onClick={addBlocked} className={smallButtonClass}>{uiT(locale, "pref.blockedAdd")}</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {blockedSenders.map((sender) => (
              <span key={sender} className="flex items-center gap-1 rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[11px] text-neutral-700 dark:border-neutral-700 dark:text-neutral-300">
                {sender}
                <button type="button" aria-label={uiT(locale, "pref.blockedRemove")} title={uiT(locale, "pref.blockedRemove")} disabled={busy} onClick={() => void persist({ blocked_senders: blockedSenders.filter((item) => item !== sender) })} className="text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-neutral-100">
                  ×
                </button>
              </span>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "pref.blockedHint")}</p>
        </div>
      </div>
    </section>
  );
}