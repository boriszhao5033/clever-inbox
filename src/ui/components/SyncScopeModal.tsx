import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type MailAccountInfo } from "../../index";
import { listAvailableAccounts, runSyncJob, store } from "../services/runtime";
import { SyncScopeControls } from "./SyncScopeControls";
import type { SyncScopeValue } from "./SyncScopeControls";
import { computeScopeCutoff, defaultSyncScopeValue, getScopeTier } from "./SyncScopeControls";

export interface SyncScopeModalProps {
  open: boolean;
  locale: LocaleCode;
  onClose: () => void;
}

const primaryClass =
  "rounded-sm border border-[var(--ci-border-focus)] bg-[var(--ci-cta-bg)] px-3 py-1 text-xs text-[var(--ci-cta-text)] hover:bg-[var(--ci-cta-hover)] disabled:cursor-not-allowed disabled:opacity-50 ci-active ";
const secondaryClass =
  "rounded-sm border border-[var(--ci-border-default)] px-3 py-1 text-xs text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";

export function SyncScopeModal({ open, locale, onClose }: SyncScopeModalProps) {
  const emailCount = useLiveQuery(() => store.emails.count(), []);
  const [accounts, setAccounts] = useState<MailAccountInfo[]>([]);
  const [selectedAccountIds, setSelectedAccountIds] = useState<string[]>([]);
  const [value, setValue] = useState<SyncScopeValue>(defaultSyncScopeValue);

  useEffect(() => {
    if (!open) return;
    let active = true;
    setSelectedAccountIds([]);
    setValue(defaultSyncScopeValue());
    void listAvailableAccounts()
      .then((rows) => { if (active) setAccounts(rows); })
      .catch(() => { if (active) setAccounts([]); });
    return () => { active = false; };
  }, [open]);

  if (!open) return null;

  const cutoffTs = computeScopeCutoff(value);
  const tier = getScopeTier(cutoffTs);
  const canStart = selectedAccountIds.length > 0;

  function toggleAccount(id: string): void {
    setSelectedAccountIds((previous) => (previous.includes(id) ? previous.filter((item) => item !== id) : [...previous, id]));
  }
  function start(): void {
    if (!canStart) return;
    onClose();
    void runSyncJob({ minTimestampFloor: cutoffTs, accountIds: selectedAccountIds });
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-4">
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] p-3 text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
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
            showFirstImportNotice={(emailCount ?? 0) === 0}
          />
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[var(--ci-border-default)] pt-2 dark:border-[var(--ci-border-default)]">
          <button type="button" onClick={onClose} className={secondaryClass}>{uiT(locale, "sync.scope.cancel")}</button>
          <button type="button" disabled={!canStart} onClick={start} className={primaryClass}>{uiT(locale, "sync.scope.start")}</button>
        </div>
      </div>
    </div>
  );
}