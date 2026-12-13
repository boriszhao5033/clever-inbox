import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type MailAccountInfo, type SyncCoverageRecord } from "../../index";
import { isPseudoLocalAccount } from "../services/runtimeSupport";
import { listAvailableAccountsWithDiagnostics, runSyncJob, store } from "../services/runtime";
import { SyncScopeControls } from "./SyncScopeControls";
import type { SyncScopePrefs, SyncScopeValue } from "./SyncScopeControls";
import {
  computeScopeCutoff,
  defaultSyncScopeValue,
  getScopeTier,
  loadSyncScopePrefs,
  saveSyncScopePrefs,
} from "./SyncScopeControls";

export interface SyncScopeModalProps {
  open: boolean;
  locale: LocaleCode;
  onClose: () => void;
  preselectedAccountIds?: readonly string[] | null;
}

const primaryClass = "ci-btn ci-btn-primary ci-btn-md disabled:cursor-not-allowed disabled:opacity-50";
const secondaryClass = "ci-btn ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";

export function SyncScopeModal({ open, locale, onClose, preselectedAccountIds }: SyncScopeModalProps) {
  if (!open) return null;
  return <SyncScopeModalContent locale={locale} onClose={onClose} preselectedAccountIds={preselectedAccountIds ?? null} />;
}

interface SyncScopeModalContentProps {
  locale: LocaleCode;
  onClose: () => void;
  preselectedAccountIds: readonly string[] | null;
}

function pickInitialSelection(
  accounts: readonly MailAccountInfo[],
  preselectedAccountIds: readonly string[] | null,
  prefs: SyncScopePrefs | null,
): string[] {
  const availableIds = new Set(accounts.map((account) => account.id));
  if (preselectedAccountIds !== null && preselectedAccountIds.length > 0) {
    return preselectedAccountIds.filter((id) => availableIds.has(id));
  }
  if (prefs !== null && prefs.selectedAccountIds.length > 0) {
    const restored = prefs.selectedAccountIds.filter((id) => availableIds.has(id));
    if (restored.length > 0) return restored;
  }
  return accounts.map((account) => account.id);
}

function SyncScopeModalContent({ locale, onClose, preselectedAccountIds }: SyncScopeModalContentProps) {
  const emailCount = useLiveQuery(() => store.emails.count(), []);
  const coverageRows = useLiveQuery(() => store.listSyncCoverage(), []);
  const [accounts, setAccounts] = useState<MailAccountInfo[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [value, setValue] = useState<SyncScopeValue>(defaultSyncScopeValue);
  const [bypassSoftCap, setBypassSoftCap] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    void store.initializeLegacySyncCoverageIfNeeded();
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void listAvailableAccountsWithDiagnostics()
      .then((result) => {
        if (!active) return;
        const realAccounts = result.accounts.filter((account) => !isPseudoLocalAccount(account));
        const available = realAccounts.length > 0 ? realAccounts : result.accounts;
        const prefs = loadSyncScopePrefs();
        if (prefs !== null) {
          setValue(prefs.scope);
          if (prefs.bypassSoftCap !== undefined) setBypassSoftCap(prefs.bypassSoftCap);
        }
        setAccounts(available);
        setSelectedAccountIds(pickInitialSelection(available, preselectedAccountIds, prefs));
        setLoadError(available.length === 0 ? result.error : null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAccounts([]);
        setLoadError(error instanceof Error ? error.message : String(error));
        setLoading(false);
      });
    return () => { active = false; };
  }, [preselectedAccountIds]);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const coverageByAccount = useMemo<ReadonlyMap<string, SyncCoverageRecord>>(
    () => new Map((coverageRows ?? []).map((row) => [row.accountId, row] as const)),
    [coverageRows],
  );
  const cutoffTs = computeScopeCutoff(value);
  const tier = getScopeTier(cutoffTs);
  const canStart = !loading && selectedAccountIds.length > 0;

  function toggleAccount(id: string): void {
    setSelectedAccountIds((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]));
  }
  function start(): void {
    if (!canStart) return;
    const temporaryOverride = preselectedAccountIds !== null && preselectedAccountIds.length > 0;
    const existing = loadSyncScopePrefs();
    saveSyncScopePrefs({
      selectedAccountIds: temporaryOverride ? (existing?.selectedAccountIds ?? []) : selectedAccountIds,
      scope: value,
      bypassSoftCap,
    });
    onClose();
    void runSyncJob({ minTimestampFloor: cutoffTs, accountIds: selectedAccountIds, bypassSoftCap });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-4">
      <div role="dialog" aria-modal="true" aria-label={uiT(locale, "sync.scope.title")} className="max-h-full w-full max-w-lg overflow-y-auto rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] p-3 text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
        <div className="flex items-center justify-between gap-2 border-b border-[var(--ci-border-default)] pb-2 dark:border-[var(--ci-border-default)]">
          <h2 className="text-sm font-semibold">{uiT(locale, "sync.scope.title")}</h2>
          <button type="button" onClick={onClose} className={secondaryClass}>{uiT(locale, "sync.scope.cancel")}</button>
        </div>
        <div className="py-3">
          <SyncScopeControls
            locale={locale}
            accounts={accounts}
            selectedAccountIds={selectedAccountIds}
            onToggleAccount={toggleAccount}
            onSelectAll={() => setSelectedAccountIds(accounts.map((account) => account.id))}
            onClearAll={() => setSelectedAccountIds([])}
            value={value}
            onChange={setValue}
            tier={tier}
            loading={loading}
            loadError={loadError}
            showFirstImportNotice={(emailCount ?? 0) === 0}
            coverageByAccount={coverageByAccount}
          />
        </div>
        <label className="mx-3 mt-1 flex items-start gap-2 rounded border border-[var(--ci-border-default)] px-2 py-2 text-[11px] text-[var(--ci-text-secondary)]">
          <input
            type="checkbox"
            data-testid="sync-bypass-soft-cap-checkbox"
            checked={bypassSoftCap}
            onChange={(event) => setBypassSoftCap(event.target.checked)}
            className="mt-0.5 h-4 w-4"
          />
          <span className="flex flex-col gap-0.5">
            <span className="font-medium">{uiT(locale, "sync.scope.bypassSoftCap")}</span>
            <span className="text-[var(--ci-text-muted)]">{uiT(locale, "sync.scope.bypassSoftCapHint")}</span>
          </span>
        </label>
        <div className="flex items-center justify-end gap-2 border-t border-[var(--ci-border-default)] pt-2 dark:border-[var(--ci-border-default)]">
          <button type="button" onClick={onClose} className={secondaryClass}>{uiT(locale, "sync.scope.cancel")}</button>
          <button type="button" disabled={!canStart} onClick={start} className={primaryClass}>{uiT(locale, "sync.scope.start")}</button>
        </div>
      </div>
    </div>
  );
}