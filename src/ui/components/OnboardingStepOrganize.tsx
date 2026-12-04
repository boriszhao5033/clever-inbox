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
  "flex items-center gap-1 rounded-sm border border-neutral-900 bg-neutral-900 px-3 py-1.5 text-xs text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300";
const secondaryClass =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-3 py-1.5 text-xs text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const stopClass =
  "flex items-center gap-1 rounded-sm border border-red-500 px-3 py-1.5 text-xs text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";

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
      <details className="border border-neutral-200 dark:border-neutral-800">
        <summary className="cursor-pointer px-3 py-2 text-xs font-semibold uppercase tracking-wide">
          {uiT(locale, "onboarding.step3.bootstrapTitle")}
        </summary>
        <div className="border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <p className="mb-2 text-xs leading-5 text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step3.bootstrapBody")}</p>
          <textarea
            value={prompt}
            rows={7}
            onChange={(event) => { setPrompt(event.target.value); uiActions.setBootstrapPrompt(event.target.value); }}
            className="w-full rounded-sm border border-neutral-300 bg-white px-2 py-1.5 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-100"
          />
        </div>
      </details>

      <div className="border border-neutral-200 p-3 dark:border-neutral-800">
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
            <span className="flex items-center gap-1 text-xs text-neutral-600 dark:text-neutral-300">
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
        <div className="border border-neutral-200 dark:border-neutral-800">
          <div className="border-b border-neutral-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-neutral-800">
            {uiT(locale, "onboarding.step3.statsTitle")}
          </div>
          {estimate.total === 0 ? (
            <p className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step3.empty")}</p>
          ) : (
            <div className="space-y-1 px-3 py-2 text-xs text-neutral-700 dark:text-neutral-300">
              <p>{uiT(locale, "onboarding.step3.total", { total: estimate.total })}</p>
              <p>{uiT(locale, "onboarding.step3.normal", { normal: estimate.normal })}</p>
              <p>{uiT(locale, "onboarding.step3.otp", { otp: estimate.otp })}</p>
              <p>{uiT(locale, "onboarding.step3.image", { image: estimate.image })}</p>
              <p>{uiT(locale, "onboarding.step3.blocked", { blocked: estimate.blocked })}</p>
              <p>{uiT(locale, "onboarding.step3.chars", { chars: estimate.cleanedChars.toLocaleString() })}</p>
              <p className="border-t border-neutral-200 pt-1 text-sm font-medium text-neutral-900 dark:border-neutral-800 dark:text-neutral-100">
                {uiT(locale, "onboarding.step3.cost", { minTokens: estimate.minTokens.toLocaleString(), maxTokens: estimate.maxTokens.toLocaleString() })}
              </p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "onboarding.step3.costNote")}</p>
            </div>
          )}
          {estimate.total > 0 && !jobState.running && !showDone ? (
            <div className="border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
              <button type="button" disabled={selectedAccountIds.length === 0} onClick={startOrganize} className={primaryClass}>{uiT(locale, "onboarding.step3.confirm")}</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {jobState.running ? (
        <div className="flex flex-wrap items-center gap-2 border border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <span className="flex min-w-0 items-center gap-1 text-xs text-neutral-700 dark:text-neutral-300">
            <Loader size={12} className="animate-spin" />
            {uiT(locale, "onboarding.step3.running")}
            <span className="text-neutral-500 dark:text-neutral-400">{uiT(locale, jobState.phaseKey)}</span>
            <span className="tabular-nums text-neutral-500 dark:text-neutral-400">{uiT(locale, "status.progress", { completed: jobState.completed, total: jobState.total })}</span>
          </span>
          <button type="button" onClick={stopActiveJob} className={`ml-auto ${stopClass}`}>
            <CircleStop size={12} />
            {uiT(locale, "onboarding.step3.cancel")}
          </button>
        </div>
      ) : null}
      {showDone ? <p className="text-xs text-emerald-700 dark:text-emerald-400">{uiT(locale, "onboarding.step3.done")}</p> : null}
      {!jobState.running && jobState.errorMessage !== null ? <p className="text-xs text-red-600 dark:text-red-400">{jobState.errorMessage}</p> : null}
    </div>
  );
}