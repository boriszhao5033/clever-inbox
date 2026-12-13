import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { getRegisteredLocales, uiT, type GlobalConfig, type LocaleCode, type UiKey } from "../../index";
import { queries, updateGlobalPreferences } from "../services/runtime";
import { AccentColorPickerCard } from "./AccentColorPickerCard";
import { TimezonePicker } from "./TimezonePicker";
import { uiActions, useUiState, type UiTheme } from "../state/uiStore";
import { useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface GeneralPrefsSectionProps {
  locale: LocaleCode;
}

type SaveStatus = "idle" | "saved" | "error";

const AI_LANGUAGE_OPTIONS: readonly { value: string; label: string }[] = [
  { value: "zh-CN", label: "简体中文 (zh-CN)" },
  { value: "zh-TW", label: "繁體中文 (zh-TW)" },
  { value: "en-US", label: "English (en-US)" },
  { value: "ja-JP", label: "日本語 (ja-JP)" },
  { value: "ko-KR", label: "한국어 (ko-KR)" },
  { value: "fr-FR", label: "Français (fr-FR)" },
  { value: "de-DE", label: "Deutsch (de-DE)" },
  { value: "es-ES", label: "Español (es-ES)" },
];
const KNOWN_AI_LANGUAGES: readonly string[] = AI_LANGUAGE_OPTIONS.map((option) => option.value);
const THEME_OPTIONS: readonly { id: UiTheme; key: UiKey }[] = [
  { id: "light", key: "pref.themeLight" },
  { id: "dark", key: "pref.themeDark" },
  { id: "system", key: "pref.themeSystem" },
];
const inputClass = "ci-input px-2 py-1 text-xs";
const labelClass = "text-[11px] font-medium uppercase tracking-wide ci-text-muted";
const smallButtonClass = "ci-btn ci-btn-xs";
const primaryButtonClass = "ci-btn ci-btn-primary ci-btn-sm";

function localeLabel(code: string): string {
  if (code === "zh-CN") return "简体中文 (zh-CN)";
  if (code === "en-US") return "English (en-US)";
  return code;
}

export function GeneralPrefsSection({ locale }: GeneralPrefsSectionProps) {
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const config = useLiveQuery(() => queries.getConfig(), [refreshEpoch]);
  const uiState = useUiState();
  const uiLocale = config?.global.ui_locale ?? locale;
  const [outputLanguage, setOutputLanguage] = useState("");
  const [customLanguageMode, setCustomLanguageMode] = useState(false);
  const [timezone, setTimezone] = useState("");
  const [maxTagsInput, setMaxTagsInput] = useState("");
  const [blockedInput, setBlockedInput] = useState("");
  const [status, setStatus] = useState<SaveStatus>("idle");
  const [busy, setBusy] = useState(false);
  const initialized = useRef(false);
  const blockedSenders = config?.global.blocked_senders ?? [];

  useEffect(() => {
    if (config === undefined) return;
    initialized.current = true;
    setOutputLanguage(config.global.output_language);
    setTimezone(config.global.timezone);
    setMaxTagsInput(String(config.global.max_tags_per_email ?? 25));
  }, [config?.global.output_language, config?.global.timezone, config?.global.max_tags_per_email]);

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

  function handleLanguageSelect(value: string): void {
    if (value === "__custom__") {
      setCustomLanguageMode(true);
      return;
    }
    setCustomLanguageMode(false);
    setOutputLanguage(value === "follow" ? uiLocale : value);
  }

  function saveMaxTags(): void {
    const parsed = Number.parseInt(maxTagsInput, 10);
    if (!Number.isFinite(parsed)) {
      setStatus("error");
      return;
    }
    const clamped = Math.min(60, Math.max(10, parsed));
    setMaxTagsInput(String(clamped));
    if (clamped === (config?.global.max_tags_per_email ?? 25)) return;
    void persist({ max_tags_per_email: clamped });
  }

  function addBlocked(): void {
    const value = blockedInput.trim();
    if (value.length === 0 || config === undefined) return;
    setBlockedInput("");
    if (blockedSenders.includes(value)) return;
    void persist({ blocked_senders: [...blockedSenders, value] });
  }

  const trimmedLanguage = outputLanguage.trim();
  const languageSelectValue = customLanguageMode
    ? "__custom__"
    : trimmedLanguage === uiLocale
      ? "follow"
      : KNOWN_AI_LANGUAGES.includes(trimmedLanguage)
        ? trimmedLanguage
        : "__custom__";
  const showCustomLanguage = config !== undefined && languageSelectValue === "__custom__";

  return (
    <section className="ci-card overflow-hidden" data-testid="general-prefs-section">
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.general")}</h2>
      </div>
      <div className="space-y-4 px-3 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[var(--ci-border-default)] pb-3">
          <div className="min-w-0">
            <p className={labelClass}>{uiT(locale, "pref.appearance")}</p>
            <p className="mt-0.5 text-[11px] ci-text-muted">{uiT(locale, "pref.appearanceHint")}</p>
          </div>
          <div className="ci-seg-group" role="group" aria-label={uiT(locale, "pref.appearance")}>
            {THEME_OPTIONS.map((option) => (
              <button
                key={option.id}
                type="button"
                data-testid={`theme-${option.id}`}
                aria-pressed={uiState.theme === option.id}
                onClick={() => uiActions.setTheme(option.id)}
                className={`ci-seg-btn ${uiState.theme === option.id ? "ci-seg-btn-active" : ""}`}
              >
                {uiT(locale, option.key)}
              </button>
            ))}
          </div>
        </div>
        <AccentColorPickerCard locale={locale} />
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
            <select
              data-testid="pref-ai-language-select"
              value={languageSelectValue}
              disabled={busy || config === undefined}
              onChange={(event) => handleLanguageSelect(event.target.value)}
              className={inputClass}
            >
              <option value="follow">{uiT(locale, "pref.aiLanguageFollow")}</option>
              {AI_LANGUAGE_OPTIONS.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
              <option value="__custom__">{uiT(locale, "pref.aiLanguageCustom")}</option>
            </select>
            {showCustomLanguage ? (
              <input
                type="text"
                data-testid="pref-ai-language-custom-input"
                value={outputLanguage}
                placeholder={uiT(locale, "pref.aiLanguageCustomPlaceholder")}
                onChange={(event) => {
                  setCustomLanguageMode(true);
                  setOutputLanguage(event.target.value);
                }}
                className={inputClass}
              />
            ) : null}
          </label>
          <div className="flex flex-col gap-1 md:col-span-2">
            <span className={labelClass}>{uiT(locale, "pref.timezone")}</span>
            <TimezonePicker locale={locale} value={timezone} onChange={setTimezone} />
          </div>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "pref.eventChainMode")}</span>
            <select
              data-testid="settings-event-chain-mode-select"
              value={config?.global.event_chain_mode ?? "auto"}
              disabled={busy || config === undefined}
              onChange={(event) => void persist({ event_chain_mode: event.target.value === "update_only" ? "update_only" : "auto" })}
              className={inputClass}
            >
              <option value="auto">{uiT(locale, "pref.eventChainModeAuto")}</option>
              <option value="update_only">{uiT(locale, "pref.eventChainModeUpdateOnly")}</option>
            </select>
            <span className="text-[11px] ci-text-muted">{uiT(locale, "pref.eventChainModeHint")}</span>
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "pref.maxTags")}</span>
            <input
              type="number"
              min={10}
              max={60}
              step={1}
              data-testid="pref-max-tags-input"
              value={maxTagsInput}
              disabled={busy || config === undefined}
              onChange={(event) => setMaxTagsInput(event.target.value)}
              onBlur={saveMaxTags}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  saveMaxTags();
                }
              }}
              className={inputClass}
            />
            <span className="text-[11px] ci-text-muted">{uiT(locale, "pref.maxTagsHint")}</span>
          </label>
          <div className="flex items-end gap-2">
            <button type="button" disabled={busy || config === undefined} onClick={saveLanguageAndZone} className={primaryButtonClass}>
              {uiT(locale, "settings.saveGeneral")}
            </button>
            {status === "saved" ? <span className="text-[11px] ci-text-secondary">{uiT(locale, "settings.saveSuccess")}</span> : null}
            {status === "error" ? <span className="text-[11px] ci-text-secondary">{uiT(locale, "settings.saveError")}</span> : null}
          </div>
        </div>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
          <label className="flex items-center gap-2 text-xs ci-text-secondary">
            <input type="checkbox" checked={uiState.autoReportOnStartup} onChange={(event) => uiActions.setAutoReportOnStartup(event.target.checked)} className="h-4 w-4" />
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
          <label className="flex items-center gap-2 text-xs ci-text-secondary">
            <input type="checkbox" checked={config?.global.auto_vision_for_image_only ?? false} disabled={busy || config === undefined} onChange={(event) => void persist({ auto_vision_for_image_only: event.target.checked })} className="h-4 w-4" />
            {uiT(locale, "pref.imageAuto")}
          </label>
        </div>
        <div className="border-t border-[var(--ci-border-default)] pt-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "pref.assistantPermissions")}</h3>
          <label className="mt-2 flex items-start gap-2 text-xs ci-text-secondary">
            <input
              type="checkbox"
              data-testid="settings-auto-approve-locked-edits"
              checked={uiState.autoApproveLockedEdits}
              onChange={(event) => uiActions.setAutoApproveLockedEdits(event.target.checked)}
              className="mt-0.5 h-4 w-4"
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{uiT(locale, "pref.autoApproveLockedEdits")}</span>
              <span className="text-[11px] ci-text-muted">{uiT(locale, "pref.autoApproveLockedEditsHint")}</span>
            </span>
          </label>
        </div>
        <div className="border-t border-[var(--ci-border-default)] pt-3">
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
              className="ci-input min-w-0 flex-1 px-2 py-1 text-xs"
            />
            <button type="button" disabled={busy || config === undefined} onClick={addBlocked} className={smallButtonClass}>{uiT(locale, "pref.blockedAdd")}</button>
          </div>
          <div className="mt-2 flex flex-wrap gap-1">
            {blockedSenders.map((sender) => (
              <span key={sender} className="ci-chip flex items-center gap-1 px-1.5 py-0.5 text-[11px]">
                {sender}
                <button type="button" aria-label={uiT(locale, "pref.blockedRemove")} title={uiT(locale, "pref.blockedRemove")} disabled={busy} onClick={() => void persist({ blocked_senders: blockedSenders.filter((item) => item !== sender) })} className="px-0.5 ci-text-muted hover:text-[var(--ci-text-primary)]">
                  ×
                </button>
              </span>
            ))}
          </div>
          <p className="mt-2 text-[11px] ci-text-muted">{uiT(locale, "pref.blockedHint")}</p>
        </div>
      </div>
    </section>
  );
}