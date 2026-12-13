import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CircleStop, Loader } from "lucide-react";
import { getBootstrapPrompt, uiT, type LocaleCode, type MailAccountInfo, type RulesConfig } from "../../index";
import { markBootstrapGuidanceCustomized } from "../services/promptPolicyStore";
import { isPseudoLocalAccount } from "../services/runtimeSupport";
import { listAvailableAccountsWithDiagnostics, runSyncJob, stopActiveJob, store, useJobState } from "../services/runtime";
import { uiActions, useUiState } from "../state/uiStore";
import { SyncScopeControls } from "./SyncScopeControls";
import type { SyncScopeValue } from "./SyncScopeControls";
import { computeScopeCutoff, defaultSyncScopeValue, getScopeTier, saveSyncScopePrefs } from "./SyncScopeControls";

export interface OnboardingStepOrganizeProps {
  locale: LocaleCode;
  config: RulesConfig;
}

const primaryClass = "ci-btn ci-btn-primary ci-btn-md disabled:cursor-not-allowed disabled:opacity-50";
const skipClass = "ci-btn ci-btn-ghost ci-btn-md";
const stopClass = "ci-btn ci-btn-danger ci-btn-md";

export function OnboardingStepOrganize({ locale }: OnboardingStepOrganizeProps) {
  const jobState = useJobState();
  const uiState = useUiState();
  const emailCount = useLiveQuery(() => store.emails.count(), []);
  const [prompt, setPrompt] = useState(uiState.bootstrapPrompt || getBootstrapPrompt(locale));
  const [accounts, setAccounts] = useState<MailAccountInfo[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [scope, setScope] = useState<SyncScopeValue>(defaultSyncScopeValue);
  const [started, setStarted] = useState(false);

  useEffect(() => {
    let active = true;
    setAccountsLoading(true);
    setAccountsError(null);
    void listAvailableAccountsWithDiagnostics()
      .then((result) => {
        if (!active) return;
        const realAccounts = result.accounts.filter((account) => !isPseudoLocalAccount(account));
        const available = realAccounts.length > 0 ? realAccounts : result.accounts;
        setAccounts(available);
        setAccountsError(available.length === 0 ? result.error : null);
        setAccountsLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAccounts([]);
        setAccountsError(error instanceof Error ? error.message : String(error));
        setAccountsLoading(false);
      });
    return () => { active = false; };
  }, []);

  function changeAccounts(next: string[]): void {
    setSelectedAccountIds(next);
  }
  function toggleAccount(id: string): void {
    changeAccounts(selectedAccountIds.includes(id) ? selectedAccountIds.filter((item) => item !== id) : [...selectedAccountIds, id]);
  }
  function changeScope(next: SyncScopeValue): void {
    setScope(next);
  }

  const liveCutoffTs = computeScopeCutoff(scope);
  const tier = getScopeTier(liveCutoffTs);
  const canStart = !accountsLoading && selectedAccountIds.length > 0;

  function startSync(): void {
    if (!canStart) return;
    markBootstrapGuidanceCustomized(prompt);
    saveSyncScopePrefs({ selectedAccountIds, scope, bypassSoftCap: true });
    setStarted(true);
    void runSyncJob({
      manualOverride: true,
      bypassSoftCap: true,
      minTimestampFloor: liveCutoffTs,
      accountIds: selectedAccountIds,
    });
  }

  const showDone = started && !jobState.running && jobState.errorMessage === null && jobState.phaseKey === "status.syncDone";
  const syncTotal = Math.max(jobState.total, jobState.fetchTotal ?? 0);
  const syncFetched = Math.min(syncTotal, jobState.fetchedCount ?? jobState.completed);
  const syncCleaned = Math.min(syncTotal, jobState.cleanedCount ?? jobState.completed);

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
            onChange={(event) => { setPrompt(event.target.value); uiActions.setBootstrapPrompt(event.target.value); markBootstrapGuidanceCustomized(event.target.value); }}
            className="ci-input"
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
          loading={accountsLoading}
          loadError={accountsError}
          showFirstImportNotice={(emailCount ?? 0) === 0}
        />
      </div>

      <div
        data-testid="onboarding-static-sync-hint"
        className="border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-3 py-2 text-[11px] leading-5 text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-secondary)]"
      >
        {uiT(locale, "onboarding.step3.staticHint")}
      </div>

      {jobState.running ? (
        <div className="flex flex-wrap items-center gap-2 border border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <span className="flex min-w-0 items-center gap-1 text-xs text-[var(--ci-text-secondary)]">
            <Loader size={12} className="animate-spin" />
            <span>{uiT(locale, "onboarding.step3.running")}</span>
            <span className="tabular-nums text-[var(--ci-text-muted)]">
              {uiT(locale, "status.syncingProgress", { fetched: syncFetched, total: syncTotal, cleaned: syncCleaned })}
            </span>
          </span>
          <button type="button" onClick={() => stopActiveJob()} className={`ml-auto ${stopClass}`}>
            <CircleStop size={12} />
            {uiT(locale, "onboarding.step3.cancel")}
          </button>
          <button type="button" onClick={() => uiActions.dismissOnboarding()} className={skipClass}>
            {uiT(locale, "onboarding.step3.enterWorkspaceBackground")}
          </button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="onboarding-start-sync-btn"
            disabled={!canStart}
            onClick={startSync}
            className={primaryClass}
          >
            {uiT(locale, "onboarding.step3.startSync")}
          </button>
          <button
            type="button"
            data-testid="onboarding-skip-to-workspace-btn"
            onClick={() => uiActions.dismissOnboarding()}
            className={skipClass}
          >
            {uiT(locale, "onboarding.step3.skipToWorkspace")}
          </button>
        </div>
      )}

      {showDone ? <p className="text-xs text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{uiT(locale, "onboarding.step3.done")}</p> : null}
      {!jobState.running && jobState.errorMessage !== null ? <p className="text-xs text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{jobState.errorMessage}</p> : null}
    </div>
  );
}