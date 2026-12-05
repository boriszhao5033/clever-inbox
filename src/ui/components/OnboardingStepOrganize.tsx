import { useEffect, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CircleStop, Loader } from "lucide-react";
import { getBootstrapPrompt, uiT, type LocaleCode, type MailAccountInfo, type RulesConfig } from "../../index";
import { estimateHistoryScope, type HistoryEstimateResult } from "../services/historyEstimator";
import { adapter, listAvailableAccounts, runSyncJob, stopActiveJob, store, useJobState } from "../services/runtime";
import { uiActions, useUiState } from "../state/uiStore";
import { SyncScopeControls } from "./SyncScopeControls";
import type { SyncScopeValue } from "./SyncScopeControls";
import { computeScopeCutoff, defaultSyncScopeValue, getScopeTier } from "./SyncScopeControls";

export interface OnboardingStepOrganizeProps {
  locale: LocaleCode;
  config: RulesConfig;
}

const primaryClass =
  "flex items-center gap-1 rounded-sm border border-[var(--ci-border-focus)] bg-[var(--ci-cta-bg)] px-3 py-1.5 text-xs text-[var(--ci-cta-text)] hover:bg-[var(--ci-cta-hover)] disabled:cursor-not-allowed disabled:opacity-50 ci-active ";
const secondaryClass =
  "flex items-center gap-1 rounded-sm border border-[var(--ci-border-default)] px-3 py-1.5 text-xs text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const stopClass =
  "flex items-center gap-1 rounded-sm border border-[var(--ci-danger-border)] px-3 py-1.5 text-xs text-[var(--ci-danger-text)] hover:bg-[var(--ci-danger-bg)] text-[var(--ci-danger-text)] ";

export function OnboardingStepOrganize({ locale, config }: OnboardingStepOrganizeProps) {
  const jobState = useJobState();
  const uiState = useUiState();
  const emailCount = useLiveQuery(() => store.emails.count(), []);
  const [prompt, setPrompt] = useState(uiState.bootstrapPrompt || getBootstrapPrompt(locale));
  const [accounts, setAccounts] = useState<MailAccountInfo[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [scope, setScope] = useState<SyncScopeValue>(defaultSyncScopeValue);
  const [estimate, setEstimate] = useState<HistoryEstimateResult | null>(null);
  const [estimating, setEstimating] = useState(false);
  const [started, setStarted] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    let active = true;
    void listAvailableAccounts()
      .then((rows) => { if (active) setAccounts(rows); })
      .catch(() => { if (active) setAccounts([]); });
    return () => { active = false; };
  }, []);

  function resetEstimate(): void {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setEstimating(false);
    setEstimate(null);
  }
  function changeAccounts(next: string[]): void {
    resetEstimate();
    setSelectedAccountIds(next);
  }
  function toggleAccount(id: string): void {
    changeAccounts(selectedAccountIds.includes(id) ? selectedAccountIds.filter((item) => item !== id) : [...selectedAccountIds, id]);
  }
  function changeScope(next: SyncScopeValue): void {
    resetEstimate();
    setScope(next);
  }
  function stopEstimate(): void {
    controllerRef.current?.abort();
    controllerRef.current = null;
    setEstimating(false);
  }
  function startEstimate(): void {
    if (selectedAccountIds.length === 0) return;
    const controller = new AbortController();
    controllerRef.current = controller;
    const cutoff = computeScopeCutoff(scope);
    setEstimate(null);
    setEstimating(true);
    estimateHistoryScope({ adapter, config, cutoffTs: cutoff, accountIds: selectedAccountIds, signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) setEstimate(result); })
      .catch(() => undefined)
      .finally(() => {
        if (controllerRef.current === controller) {
          controllerRef.current = null;
          setEstimating(false);
        }
      });
  }
  function startOrganize(): void {
    if (estimate === null || estimate.total === 0 || selectedAccountIds.length === 0) return;
    setStarted(true);
    void runSyncJob({ manualOverride: true, minTimestampFloor: estimate.cutoffTs, accountIds: selectedAccountIds });
  }

  const liveCutoffTs = computeScopeCutoff(scope);
  const tier = getScopeTier(liveCutoffTs);
  const showDone = started && !jobState.running && jobState.errorMessage === null && jobState.phaseKey === "status.syncDone";

  return (
    <div className="space-y-3">
      <details className="border border-[var(--ci-border-default)]">
        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold uppercase tracking-wide">
          {uiT(locale, "onboarding.step3.bootstrapTitle")}
        </summary>
        <div className="border-t border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <p className="mb-2 text-xs leading-5 text-[var(--ci-text-muted)]">{uiT(locale, "onboarding.step3.bootstrapBody")}</p>
          <textarea
            value={prompt}
            rows={7}
            onChange={(event) => { setPrompt(event.target.value); uiActions.setBootstrapPrompt(event.target.value); }}
            className="w-full rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1.5 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)] dark:focus:border-[var(--ci-border-focus)]"
          />
        </div>
      </details>

      <div className="border border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)]">
        <SyncScopeControls
          locale={locale}
          accounts={accounts}
          selectedAccountIds={selectedAccountIds}
          onToggleAccount={toggleAccount}
          onSelectAll={() => changeAccounts(accounts.map((account) => account.id))}
          onClearAll={() => changeAccounts([])}
          value={scope}
          onChange={changeScope}
          tier={tier}
          showFirstImportNotice={(emailCount ?? 0) === 0}
        />
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {estimating ? (
          <>
            <span className="flex items-center gap-1 text-xs text-[var(--ci-text-secondary)]">
              <Loader size={12} className="animate-spin" />
              {uiT(locale, "onboarding.step3.estimating")}
            </span>
            <button type="button" onClick={stopEstimate} className={stopClass}>
              <CircleStop size={12} />
              {uiT(locale, "onboarding.step3.cancel")}
            </button>
          </>
        ) : (
          <button type="button" disabled={selectedAccountIds.length === 0} onClick={startEstimate} className={secondaryClass}>
            {uiT(locale, "onboarding.step3.estimate")}
          </button>
        )}
      </div>

      {estimate !== null ? (
        <div className="border border-[var(--ci-border-default)]">
          <div className="border-b border-[var(--ci-border-default)] px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-[var(--ci-border-default)]">
            {uiT(locale, "onboarding.step3.statsTitle")}
          </div>
          {estimate.total === 0 ? (
            <p className="px-3 py-3 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "onboarding.step3.empty")}</p>
          ) : (
            <div className="space-y-1 px-3 py-2 text-xs text-[var(--ci-text-secondary)]">
              <p>{uiT(locale, "onboarding.step3.total", { total: estimate.total })}</p>
              <p>{uiT(locale, "onboarding.step3.normal", { normal: estimate.normal })}</p>
              <p>{uiT(locale, "onboarding.step3.otp", { otp: estimate.otp })}</p>
              <p>{uiT(locale, "onboarding.step3.image", { image: estimate.image })}</p>
              <p>{uiT(locale, "onboarding.step3.blocked", { blocked: estimate.blocked })}</p>
              <p>{uiT(locale, "onboarding.step3.chars", { chars: estimate.cleanedChars.toLocaleString() })}</p>
              <p className="border-t border-[var(--ci-border-default)] pt-1 text-sm font-medium text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-primary)]">
                {uiT(locale, "onboarding.step3.cost", { minTokens: estimate.minTokens.toLocaleString(), maxTokens: estimate.maxTokens.toLocaleString() })}
              </p>
              <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "onboarding.step3.costNote")}</p>
            </div>
          )}
          {estimate.total > 0 && !jobState.running && !showDone ? (
            <div className="border-t border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
              <button type="button" disabled={selectedAccountIds.length === 0} onClick={startOrganize} className={primaryClass}>{uiT(locale, "onboarding.step3.confirm")}</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {jobState.running ? (
        <div className="flex flex-wrap items-center gap-2 border border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <span className="flex min-w-0 items-center gap-1 text-xs text-[var(--ci-text-secondary)]">
            <Loader size={12} className="animate-spin" />
            {uiT(locale, "onboarding.step3.running")}
            <span className="text-[var(--ci-text-muted)]">{uiT(locale, jobState.phaseKey)}</span>
            <span className="tabular-nums text-[var(--ci-text-muted)]">{uiT(locale, "status.progress", { completed: jobState.completed, total: jobState.total })}</span>
          </span>
          <button type="button" onClick={stopActiveJob} className={`ml-auto ${stopClass}`}>
            <CircleStop size={12} />
            {uiT(locale, "onboarding.step3.cancel")}
          </button>
        </div>
      ) : null}
      {showDone ? <p className="text-xs text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{uiT(locale, "onboarding.step3.done")}</p> : null}
      {!jobState.running && jobState.errorMessage !== null ? <p className="text-xs text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{jobState.errorMessage}</p> : null}
    </div>
  );
}