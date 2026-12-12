import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type MailAccountInfo } from "../../index";
import { listAvailableAccountsWithDiagnostics, runSyncJob, store } from "../services/runtime";
import { SyncScopeControls } from "./SyncScopeControls";
import type { SyncScopeValue } from "./SyncScopeControls";
import { computeScopeCutoff, defaultSyncScopeValue, getScopeTier } from "./SyncScopeControls";

export interface SyncScopeModalProps {
  open: boolean;
  locale: LocaleCode;
  onClose: () => void;
}

const primaryClass = "ci-btn ci-btn-primary ci-btn-md disabled:cursor-not-allowed disabled:opacity-50";
const secondaryClass = "ci-btn ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";

export function SyncScopeModal({ open, locale, onClose }: SyncScopeModalProps) {
  if (!open) return null;
  return <SyncScopeModalContent locale={locale} onClose={onClose} />;
}

interface SyncScopeModalContentProps {
  locale: LocaleCode;
  onClose: () => void;
}

function SyncScopeModalContent({ locale, onClose }: SyncScopeModalContentProps) {
  const emailCount = useLiveQuery(() => store.emails.count(), []);
  const [accounts, setAccounts] = useState<MailAccountInfo[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [value, setValue] = useState<SyncScopeValue>(defaultSyncScopeValue);
  const [bypassSoftCap, setBypassSoftCap] = useState(true);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    void listAvailableAccountsWithDiagnostics()
      .then((result) => {
        if (!active) return;
        setAccounts(result.accounts);
        setSelectedAccountIds(result.accounts.map((account) => account.id));
        setLoadError(result.accounts.length === 0 ? result.error : null);
        setLoading(false);
      })
      .catch((error: unknown) => {
        if (!active) return;
        setAccounts([]);
        setLoadError(error instanceof Error ? error.message : String(error));
        setLoading(false);
      });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      onClose();
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [onClose]);

  const cutoffTs = computeScopeCutoff(value);
  const tier = getScopeTier(cutoffTs);
  const canStart = !loading && selectedAccountIds.length > 0;

  function toggleAccount(id: string): void {
    setSelectedAccountIds((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]));
  }
  function start(): void {
    if (!canStart) return;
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