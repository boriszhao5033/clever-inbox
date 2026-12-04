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
  "rounded-sm border border-neutral-900 bg-neutral-900 px-3 py-1 text-xs text-white hover:bg-neutral-700 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300";
const secondaryClass =
  "rounded-sm border border-neutral-300 px-3 py-1 text-xs text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";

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
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="max-h-full w-full max-w-lg overflow-y-auto rounded-sm border border-neutral-300 bg-white p-3 text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100">
        <div className="flex items-center justify-between gap-2 border-b border-neutral-200 pb-2 dark:border-neutral-800">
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
        <div className="flex items-center justify-end gap-2 border-t border-neutral-200 pt-2 dark:border-neutral-800">
          <button type="button" onClick={onClose} className={secondaryClass}>{uiT(locale, "sync.scope.cancel")}</button>
          <button type="button" disabled={!canStart} onClick={start} className={primaryClass}>{uiT(locale, "sync.scope.start")}</button>
        </div>
      </div>
    </div>
  );
}