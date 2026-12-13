import { useEffect, useState } from "react";
import { ArrowRight, RotateCcw, Save } from "lucide-react";
import {
  getFactoryStageDirective,
  PROMPT_STAGE_IDS,
  uiT,
  type LocaleCode,
  type PromptPolicyRecord,
  type PromptStageId,
  type UiKey,
} from "../../index";
import {
  computeDirectiveDiff,
  getActiveOutputLanguage,
  hasDirectiveChangedFromDefault,
  listOutdatedCustomStages,
  listPromptPolicies,
  markBootstrapGuidanceCustomized,
  resetPromptPolicy,
  savePromptPolicy,
  syncOutdatedPromptPoliciesToDefault,
} from "../services/promptPolicyStore";
import { uiActions, useUiState } from "../state/uiStore";
import { forceRefreshWorkspace, useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface PromptPolicySectionProps {
  locale: LocaleCode;
}

interface StageTab {
  id: PromptStageId;
  labelKey: UiKey;
}

const STAGES: readonly StageTab[] = [
  { id: "stage1_screening", labelKey: "promptPolicy.stage1" },
  { id: "stage2_extraction", labelKey: "promptPolicy.stage2" },
  { id: "stage3_briefing", labelKey: "promptPolicy.stage3" },
];

const SOURCE_KEYS: Record<PromptPolicyRecord["source"], UiKey> = {
  default: "promptPolicy.sourceDefault",
  manual: "promptPolicy.sourceManual",
  copilot: "promptPolicy.sourceCopilot",
  rollback: "promptPolicy.sourceRollback",
};

const INJECTED_KEYS: readonly UiKey[] = [
  "promptPolicy.injectedCategories",
  "promptPolicy.injectedLanguage",
  "promptPolicy.injectedPrefs",
  "promptPolicy.injectedFeedback",
];

const LOCKED_KEYS: readonly UiKey[] = [
  "promptPolicy.lockedFence",
  "promptPolicy.lockedFilter",
  "promptPolicy.lockedLinks",
  "promptPolicy.lockedFormat",
];

function emptyDrafts(policies: Record<PromptStageId, PromptPolicyRecord>): Record<PromptStageId, string> {
  const drafts = {} as Record<PromptStageId, string>;
  for (const stage of PROMPT_STAGE_IDS) drafts[stage] = policies[stage].directive;
  return drafts;
}

export function PromptPolicySection({ locale }: PromptPolicySectionProps) {
  const uiState = useUiState();
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const [policies, setPolicies] = useState<Record<PromptStageId, PromptPolicyRecord> | null>(null);
  const [drafts, setDrafts] = useState<Record<PromptStageId, string> | null>(null);
  const [stage, setStage] = useState<PromptStageId>("stage1_screening");
  const [diffOpen, setDiffOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bootstrapDraft, setBootstrapDraft] = useState(uiState.bootstrapPrompt);
  const [busy, setBusy] = useState(false);
  const [outputLanguage, setOutputLanguage] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    void Promise.all([listPromptPolicies(), getActiveOutputLanguage()])
      .then(([loaded, language]) => {
        if (cancelled) return;
        setPolicies(loaded);
        setDrafts(emptyDrafts(loaded));
        setOutputLanguage(language);
      })
      .catch(() => {
        if (!cancelled) setError(uiT(locale, "promptPolicy.loadError"));
      });
    return () => { cancelled = true; };
  }, [locale]);

  useEffect(() => {
    function handleExternalUpdate(): void {
      void Promise.all([listPromptPolicies(), getActiveOutputLanguage()]).then(([loaded, language]) => {
        setPolicies(loaded);
        setDrafts(emptyDrafts(loaded));
        setOutputLanguage(language);
      }).catch(() => undefined);
    }
    window.addEventListener("ci:prompt-policy-updated", handleExternalUpdate);
    return () => window.removeEventListener("ci:prompt-policy-updated", handleExternalUpdate);
  }, []);

  useEffect(() => {
    setBootstrapDraft(uiState.bootstrapPrompt);
  }, [uiState.bootstrapPrompt]);

  const currentPolicy = policies === null ? null : policies[stage];
  const currentDraft = drafts === null ? "" : drafts[stage];
  const dirty = currentPolicy !== null && currentDraft !== currentPolicy.directive;
  useEffect(() => {
    if (dirty) return;
    let cancelled = false;
    void Promise.all([listPromptPolicies(), getActiveOutputLanguage()])
      .then(([loaded, language]) => {
        if (cancelled) return;
        setPolicies(loaded);
        setDrafts(emptyDrafts(loaded));
        setOutputLanguage(language);
      })
      .catch(() => undefined);
    return () => { cancelled = true; };
  }, [refreshEpoch]);
  const customized = currentPolicy !== null && hasDirectiveChangedFromDefault(currentPolicy, outputLanguage);
  const outdatedStages = policies === null ? [] : listOutdatedCustomStages(policies);
  const diffLines = diffOpen ? computeDirectiveDiff(getFactoryStageDirective(stage, outputLanguage), currentDraft) : [];

  function handleCompareFactoryUpdate(): void {
    const target = outdatedStages.includes(stage) ? stage : outdatedStages[0];
    if (target === undefined) return;
    setDiffOpen(true);
    if (target !== stage) setStage(target);
  }

  async function handleSyncOutdatedToDefault(): Promise<void> {
    if (outdatedStages.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      const synced = await syncOutdatedPromptPoliciesToDefault(outdatedStages);
      setPolicies(synced);
      setDrafts(emptyDrafts(synced));
      setNotice(uiT(locale, "promptPolicy.factorySyncDone"));
      await forceRefreshWorkspace();
      window.dispatchEvent(new Event("ci:prompt-policy-updated"));
    } catch {
      setError(uiT(locale, "settings.saveError"));
    } finally {
      setBusy(false);
    }
  }

  function updateDraft(value: string): void {
    setDrafts((previous) => previous === null ? previous : { ...previous, [stage]: value });
  }

  async function handleSave(): Promise<void> {
    if (currentPolicy === null) return;
    setBusy(true);
    setError(null);
    try {
      const saved = await savePromptPolicy(stage, currentDraft, "manual");
      setPolicies((previous) => previous === null ? previous : { ...previous, [stage]: saved });
      setDrafts((previous) => previous === null ? previous : { ...previous, [stage]: saved.directive });
      setNotice(uiT(locale, "promptPolicy.saved"));
      await forceRefreshWorkspace();
      window.dispatchEvent(new Event("ci:prompt-policy-updated"));
    } catch {
      setError(uiT(locale, "settings.saveError"));
    } finally {
      setBusy(false);
    }
  }

  async function handleReset(): Promise<void> {
    setBusy(true);
    setError(null);
    try {
      const restored = await resetPromptPolicy(stage, "default");
      setPolicies((previous) => previous === null ? previous : { ...previous, [stage]: restored });
      setDrafts((previous) => previous === null ? previous : { ...previous, [stage]: restored.directive });
      setNotice(uiT(locale, "promptPolicy.resetDone"));
      await forceRefreshWorkspace();
      window.dispatchEvent(new Event("ci:prompt-policy-updated"));
    } catch {
      setError(uiT(locale, "settings.saveError"));
    } finally {
      setBusy(false);
    }
  }

  function saveBootstrap(): void {
    uiActions.setBootstrapPrompt(bootstrapDraft);
    markBootstrapGuidanceCustomized(bootstrapDraft);
    setNotice(uiT(locale, "promptPolicy.bootstrapSaved"));
    void forceRefreshWorkspace();
  }

  function clearBootstrap(): void {
    setBootstrapDraft("");
    uiActions.setBootstrapPrompt("");
    markBootstrapGuidanceCustomized("");
    setNotice(uiT(locale, "promptPolicy.bootstrapSaved"));
    void forceRefreshWorkspace();
  }

  function jumpToDataRepair(): void {
    uiActions.setActivePage("data");
    setTimeout(() => {
      window.dispatchEvent(new Event("ci:focus-data-repair"));
    }, 40);
  }

  return (
    <section className="ci-card p-3">
      {outdatedStages.length > 0 ? (
        <div data-testid="prompt-factory-update-banner" className="mb-2 rounded border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-3 py-2">
          <p className="text-[11px] leading-5 ci-text-secondary">{uiT(locale, "promptPolicy.factoryUpdateBanner")}</p>
          <div className="mt-1 flex flex-wrap gap-1">
            <button type="button" data-testid="prompt-factory-compare-btn" onClick={handleCompareFactoryUpdate} className="ci-btn ci-btn-sm">
              {uiT(locale, "promptPolicy.factoryCompare")}
            </button>
            <button type="button" data-testid="prompt-factory-sync-all-btn" disabled={busy} onClick={() => { void handleSyncOutdatedToDefault(); }} className="ci-btn ci-btn-primary ci-btn-sm">
              {uiT(locale, "promptPolicy.factorySyncAll")}
            </button>
          </div>
        </div>
      ) : null}
      <header className="flex flex-col gap-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-xs font-semibold">{uiT(locale, "promptPolicy.title")}</h2>
          <a
            href="./prompts/readonly-factory-backup.html"
            target="_blank"
            rel="noopener noreferrer"
            data-testid="prompt-readonly-backup-link"
            className="ci-link text-[11px]"
          >
            {uiT(locale, "promptPolicy.readonlyBackupLink")}
          </a>
        </div>
        <p className="text-[11px] leading-5 ci-text-muted">{uiT(locale, "promptPolicy.subtitle")}</p>
        <p className="text-[11px] leading-5 ci-text-secondary">{uiT(locale, "promptPolicy.fixedVisionNote")}</p>
      </header>

      <details className="mt-2 rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-3 py-2">
        <summary className="cursor-pointer text-[11px] font-semibold">{uiT(locale, "promptPolicy.bootstrapTitle")}</summary>
        <p className="mt-1 text-[11px] leading-5 ci-text-muted">{uiT(locale, "promptPolicy.bootstrapDesc")}</p>
        <textarea
          value={bootstrapDraft}
          onChange={(event) => setBootstrapDraft(event.target.value)}
          rows={3}
          placeholder={uiT(locale, "promptPolicy.bootstrapPlaceholder")}
          className="ci-input mt-2 w-full resize-y text-xs leading-5"
        />
        <div className="mt-1 flex flex-wrap gap-1">
          <button type="button" onClick={saveBootstrap} className="ci-btn ci-btn-sm">{uiT(locale, "promptPolicy.bootstrapSave")}</button>
          <button type="button" onClick={clearBootstrap} className="ci-btn ci-btn-sm">{uiT(locale, "promptPolicy.bootstrapClear")}</button>
        </div>
      </details>

      <div className="ci-seg-group mt-3 flex flex-wrap" role="tablist" aria-label={uiT(locale, "promptPolicy.title")}>
        {STAGES.map((tab) => {
          const active = tab.id === stage;
          const record = policies === null ? null : policies[tab.id];
          const tabCustomized = record !== null && hasDirectiveChangedFromDefault(record, outputLanguage);
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={active}
              data-testid={`prompt-stage-tab-${tab.id}`}
              data-stage-tab={tab.id}
              data-customized={tabCustomized ? "true" : "false"}
              onClick={() => { setDiffOpen(false); setStage(tab.id); }}
              className={`ci-seg-btn ${active ? "ci-seg-btn-active" : ""}`}
            >
              {uiT(locale, tab.labelKey)}
              {tabCustomized ? <span className="ml-1 text-[var(--accent-text)]" title={uiT(locale, "promptPolicy.customized")}>•</span> : null}
            </button>
          );
        })}
      </div>

      {currentPolicy === null ? (
        <p className="mt-3 text-[11px] ci-text-muted">{uiT(locale, error === null ? "promptPolicy.loading" : "promptPolicy.loadError")}</p>
      ) : (
        <>
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-3 py-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="ci-badge-neutral px-1.5 py-0.5 text-[10px]">{uiT(locale, "promptPolicy.versionBadge", { version: currentPolicy.version })}</span>
              <span className="ci-badge-neutral px-1.5 py-0.5 text-[10px]">{uiT(locale, SOURCE_KEYS[currentPolicy.source])}</span>
              {currentPolicy.updatedAt > 0 ? (
                <span className="text-[10px] ci-text-muted">
                  {uiT(locale, "promptPolicy.updatedAt", { time: new Date(currentPolicy.updatedAt).toLocaleString(locale) })}
                </span>
              ) : null}
              {customized ? <span className="ci-badge-warn px-1.5 py-0.5 text-[10px]">{uiT(locale, "promptPolicy.customized")}</span> : null}
            </div>
            <button type="button" onClick={jumpToDataRepair} className="ci-btn ci-btn-sm">
              <ArrowRight size={12} />
              {uiT(locale, "promptPolicy.jumpRepair")}
            </button>
          </div>

          <textarea
            data-testid="prompt-directive-editor"
            value={currentDraft}
            onChange={(event) => updateDraft(event.target.value)}
            rows={12}
            aria-label={uiT(locale, STAGES.find((tab) => tab.id === stage)?.labelKey ?? "promptPolicy.title")}
            className="ci-input mt-2 w-full resize-y font-mono text-xs leading-5"
          />

          <div className="mt-1 flex flex-wrap items-center justify-between gap-1 text-[10px] ci-text-muted">
            <span>{uiT(locale, "promptPolicy.charCount", { count: currentDraft.length })}</span>
            {dirty ? <span className="ci-badge-warn px-1.5 py-0.5">{uiT(locale, "promptPolicy.unsaved")}</span> : null}
          </div>

          <div className="mt-2 flex flex-wrap gap-1">
            <button type="button" data-testid="prompt-save-btn" disabled={busy} onClick={() => { void handleSave(); }} className="ci-btn ci-btn-primary ci-btn-sm">
              <Save size={12} />
              {uiT(locale, "promptPolicy.save")}
            </button>
            <button type="button" data-testid="prompt-diff-toggle" onClick={() => setDiffOpen((value) => !value)} className="ci-btn ci-btn-sm">
              {uiT(locale, "promptPolicy.diffToggle")}
            </button>
            <button type="button" data-testid="prompt-reset-stage-btn" disabled={busy} onClick={() => { void handleReset(); }} className="ci-btn ci-btn-sm">
              <RotateCcw size={12} />
              {uiT(locale, "promptPolicy.resetStage")}
            </button>
          </div>

          {notice === null ? null : <p className="mt-2 text-[11px] text-[var(--ci-success-text)]">{notice}</p>}
          {error === null ? null : <p className="mt-2 text-[11px] text-[var(--ci-danger-text)]">{error}</p>}

          {diffOpen ? (
            <div data-testid="prompt-diff-panel" className="mt-2 rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] p-2">
              <p className="mb-1 text-[11px] font-semibold">{uiT(locale, "promptPolicy.diffTitle")}</p>
              <div className="max-h-56 overflow-y-auto ci-scroll font-mono text-[11px] leading-5">
                {diffLines.map((line, index) => {
                  const prefix = line.type === "add" ? "+" : line.type === "remove" ? "-" : " ";
                  const tone = line.type === "add"
                    ? "text-[var(--ci-success-text)]"
                    : line.type === "remove"
                      ? "text-[var(--ci-danger-text)]"
                      : "ci-text-muted";
                  return (
                    <div key={`diff_${index}`} className={`whitespace-pre-wrap ${tone}`}>
                      {prefix} {line.text}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          <details className="mt-3 rounded border border-[var(--ci-border-default)] px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-semibold">{uiT(locale, "promptPolicy.injectedTitle")}</summary>
            <p className="mt-1 text-[11px] leading-5 ci-text-muted">{uiT(locale, "promptPolicy.injectedDesc")}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-5 ci-text-secondary">
              {INJECTED_KEYS.map((key) => <li key={key}>{uiT(locale, key)}</li>)}
            </ul>
          </details>

          <details className="mt-2 rounded border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-3 py-2">
            <summary className="cursor-pointer text-[11px] font-semibold">{uiT(locale, "promptPolicy.lockedTitle")}</summary>
            <p className="mt-1 text-[11px] leading-5 ci-text-secondary">{uiT(locale, "promptPolicy.lockedDesc")}</p>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] leading-5 ci-text-secondary">
              {LOCKED_KEYS.map((key) => <li key={key}>{uiT(locale, key)}</li>)}
            </ul>
          </details>
        </>
      )}
    </section>
  );
}