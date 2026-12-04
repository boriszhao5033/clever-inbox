import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BookOpen, CircleStop } from "lucide-react";
import { uiT, type LocaleCode, type ModelSlotConfig, type RulesConfig } from "../../index";
import { ALL_SLOTS } from "../services/keyFile";
import { DETECTED_BROWSER_LOCALE, engine, queries, store, testModelConnection } from "../services/runtime";
import { uiActions } from "../state/uiStore";
import { KeyFileDropzone } from "./KeyFileDropzone";
import { OnboardingStepOrganize } from "./OnboardingStepOrganize";

export interface OnboardingWizardProps {
  locale: LocaleCode;
  config?: RulesConfig;
}

type TestStatus = "idle" | "testing" | "success" | "failed";

const STEP_TITLES = ["onboarding.step0.title", "onboarding.step1.title", "onboarding.step2.title", "onboarding.step3.title"] as const;
const inputClass =
  "w-full rounded-sm border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-100";
const labelClass = "text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400";
const primaryClass =
  "flex items-center gap-1 rounded-sm border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300";
const secondaryClass =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const stopClass =
  "flex items-center gap-1 rounded-sm border border-red-500 px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";

export function OnboardingWizard({ locale, config }: OnboardingWizardProps) {
  const [step, setStep] = useState(0);
  const [localeBusy, setLocaleBusy] = useState(false);
  const [localeError, setLocaleError] = useState(false);
  const [form, setForm] = useState({ keyName: "Primary", baseUrl: "https://api.openai.com/v1", apiKey: "", model: "gpt-4o-mini" });
  const [reuseAll, setReuseAll] = useState(true);
  const [transientPrimary, setTransientPrimary] = useState<ModelSlotConfig | undefined>(undefined);
  const [testStatus, setTestStatus] = useState<TestStatus>("idle");
  const testController = useRef<AbortController | null>(null);
  const masked = useLiveQuery(() => queries.listMaskedSlots(), []);
  const tier1HasKey = masked?.some((row) => row.slot === "tier1" && row.hasApiKey) ?? false;

  useEffect(() => {
    uiActions.setOnboardingForceOpen(true);
    return () => uiActions.setOnboardingForceOpen(false);
  }, []);

  async function chooseLanguage(next: LocaleCode): Promise<void> {
    setLocaleBusy(true);
    setLocaleError(false);
    try {
      const operations: unknown[] = [{ op: "update_global", changes: { ui_locale: next, output_language: next } }];
      const patch = { patch_version: 1, summary: "Update interface language", operations };
      await queries.previewPatch(patch);
      await engine.applyPatch(patch);
    } catch {
      setLocaleError(true);
    } finally {
      setLocaleBusy(false);
    }
  }

  function stopTest(): void {
    testController.current?.abort();
    testController.current = null;
    setTestStatus("idle");
  }

  async function runTest(): Promise<void> {
    if (testStatus === "testing") return;
    const controller = new AbortController();
    testController.current = controller;
    setTestStatus("testing");
    const imported = transientPrimary;
    try {
      let target: ModelSlotConfig;
      if (imported !== undefined) {
        target = imported;
      } else {
        const key = form.apiKey.trim();
        if (key.length === 0) {
          setTestStatus("failed");
          return;
        }
        const saved = await store.saveNamedKey({
          name: form.keyName.trim() || "Primary",
          baseUrl: form.baseUrl.trim(),
          apiKey: key,
        });
        await store.saveSlotBinding({ slot: "tier1", keyId: saved.id, model: form.model.trim() });
        if (reuseAll) {
          for (const slot of ALL_SLOTS) {
            if (slot !== "tier1") await store.saveSlotBinding({ slot, keyId: saved.id, model: "", usePrimarySlot: true });
          }
        }
        setForm((previous) => ({ ...previous, apiKey: "" }));
        target = { slot: "tier1", baseUrl: form.baseUrl.trim(), apiKey: key, model: form.model.trim() };
      }
      await testModelConnection(target, controller.signal);
      if (!controller.signal.aborted) setTestStatus("success");
    } catch {
      setTestStatus(controller.signal.aborted ? "idle" : "failed");
    } finally {
      if (testController.current === controller) testController.current = null;
      if (imported !== undefined) setTransientPrimary(undefined);
    }
  }

  const detectedLabel = DETECTED_BROWSER_LOCALE.toLowerCase().startsWith("zh")
    ? uiT(locale, "onboarding.step0.langZh")
    : uiT(locale, "onboarding.step0.langEn");
  const languageOptions = [
    { code: "zh-CN", label: uiT(locale, "onboarding.step0.langZh") },
    { code: "en-US", label: uiT(locale, "onboarding.step0.langEn") },
  ];

  return (
    <div className="flex h-full items-start justify-center overflow-y-auto bg-neutral-50 px-4 py-8 dark:bg-neutral-950">
      <div className="w-full max-w-3xl border border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-4 py-2 dark:border-neutral-800">
          <div className="flex flex-1 flex-wrap gap-1">
            {STEP_TITLES.map((title, index) => (
              <div key={title} className={`min-w-0 flex-1 border px-2 py-1 text-[10px] ${index === step ? "border-neutral-900 text-neutral-900 dark:border-neutral-100 dark:text-neutral-100" : "border-neutral-200 text-neutral-400 dark:border-neutral-800 dark:text-neutral-500"}`}>
                <span className="mr-1 tabular-nums">{index + 1}</span>
                <span className="truncate">{uiT(locale, title)}</span>
              </div>
            ))}
          </div>
          <button type="button" onClick={uiActions.dismissOnboarding} className={secondaryClass}>{uiT(locale, "onboarding.enterWorkspace")}</button>
        </div>
        <div className="px-5 py-5">
          {step === 0 ? (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">{uiT(locale, "onboarding.step0.title")}</h2>
              <p className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step0.body")}</p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step0.detected", { language: detectedLabel })}</p>
              <p className={labelClass}>{uiT(locale, "onboarding.step0.language")}</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                {languageOptions.map((option) => (
                  <button key={option.code} type="button" disabled={localeBusy} onClick={() => void chooseLanguage(option.code)} className={`border px-4 py-4 text-left text-sm ${locale === option.code ? "border-neutral-900 bg-neutral-50 dark:border-neutral-100 dark:bg-neutral-900" : "border-neutral-200 hover:bg-neutral-50 dark:border-neutral-800 dark:hover:bg-neutral-900"}`}>
                    {option.label}
                  </button>
                ))}
              </div>
              {localeBusy ? <p className="text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "common.loading")}</p> : null}
              {localeError ? <p className="text-xs text-red-600 dark:text-red-400">{uiT(locale, "settings.saveError")}</p> : null}
            </div>
          ) : null}
          {step === 1 ? (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">{uiT(locale, "onboarding.step1.title")}</h2>
              <p className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step1.body")}</p>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className={labelClass}>{uiT(locale, "namedKeys.name")}</span>
                  <input type="text" value={form.keyName} placeholder={uiT(locale, "namedKeys.namePlaceholder")} onChange={(event) => setForm((previous) => ({ ...previous, keyName: event.target.value }))} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={labelClass}>{uiT(locale, "field.baseUrl")}</span>
                  <input type="text" value={form.baseUrl} onChange={(event) => setForm((previous) => ({ ...previous, baseUrl: event.target.value }))} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1">
                  <span className={labelClass}>{uiT(locale, "field.model")}</span>
                  <input type="text" value={form.model} onChange={(event) => setForm((previous) => ({ ...previous, model: event.target.value }))} className={inputClass} />
                </label>
                <label className="flex flex-col gap-1 sm:col-span-2">
                  <span className={labelClass}>{uiT(locale, "field.apiKey")}</span>
                  <input type="password" autoComplete="new-password" value={form.apiKey} placeholder={uiT(locale, "field.apiKeyPlaceholder")} onChange={(event) => setForm((previous) => ({ ...previous, apiKey: event.target.value }))} className={inputClass} />
                </label>
              </div>
              <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
                <input type="checkbox" checked={reuseAll} onChange={(event) => setReuseAll(event.target.checked)} className="h-4 w-4 accent-neutral-900 dark:accent-neutral-100" />
                {uiT(locale, "onboarding.step1.reuseForAll")}
              </label>
              <KeyFileDropzone locale={locale} onImported={(info) => setTransientPrimary(info.transientPrimary)} />
              <div className="flex flex-wrap items-center gap-2">
                {testStatus === "testing" ? (
                  <button type="button" onClick={stopTest} className={stopClass}>
                    <CircleStop size={12} />
                    {uiT(locale, "onboarding.step1.stopTest")}
                  </button>
                ) : (
                  <button type="button" onClick={() => void runTest()} className={primaryClass}>
                    {transientPrimary !== undefined ? uiT(locale, "onboarding.step1.testImported") : uiT(locale, "onboarding.step1.saveAndTest")}
                  </button>
                )}
                <button type="button" onClick={uiActions.dismissOnboarding} className={secondaryClass}>{uiT(locale, "onboarding.step1.skip")}</button>
                <button type="button" onClick={() => uiActions.openSettingsTab("models")} className={secondaryClass}>{uiT(locale, "onboarding.step1.detailedModels")}</button>
              </div>
              {testStatus === "success" ? <p className="text-xs text-emerald-700 dark:text-emerald-400">{uiT(locale, "onboarding.step1.testSuccess")}</p> : null}
              {testStatus === "failed" ? <p className="text-xs text-red-600 dark:text-red-400">{uiT(locale, "onboarding.step1.testFailed")}</p> : null}
              {testStatus === "failed" && form.apiKey.trim().length === 0 && tier1HasKey ? <p className="text-xs text-amber-700 dark:text-amber-400">{uiT(locale, "settings.reenterKeyHint")}</p> : null}
            </div>
          ) : null}
          {step === 2 ? (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">{uiT(locale, "onboarding.step2.title")}</h2>
              <p className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step2.body")}</p>
              <button type="button" onClick={() => uiActions.setManualOpen(true)} className={primaryClass}><BookOpen size={13} />{uiT(locale, "onboarding.step2.read")}</button>
              <p className="text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step2.copilotHint")}</p>
            </div>
          ) : null}
          {step === 3 ? (
            <div className="space-y-3">
              <h2 className="text-base font-semibold">{uiT(locale, "onboarding.step3.title")}</h2>
              <p className="text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step3.body")}</p>
              {config !== undefined ? <OnboardingStepOrganize locale={locale} config={config} /> : <p className="text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "common.loading")}</p>}
            </div>
          ) : null}
        </div>
        <div className="flex items-center justify-between gap-2 border-t border-neutral-200 px-4 py-2 dark:border-neutral-800">
          <button type="button" disabled={step === 0} onClick={() => setStep((current) => Math.max(0, current - 1))} className={secondaryClass}>{uiT(locale, "onboarding.back")}</button>
          {step < 3 ? (
            <button type="button" onClick={() => setStep((current) => Math.min(3, current + 1))} className={primaryClass}>{uiT(locale, "onboarding.next")}</button>
          ) : (
            <button type="button" onClick={uiActions.dismissOnboarding} className={primaryClass}>{uiT(locale, "onboarding.enterWorkspace")}</button>
          )}
        </div>
      </div>
    </div>
  );
}