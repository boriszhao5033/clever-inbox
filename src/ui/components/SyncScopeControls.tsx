import { uiT, type LocaleCode, type MailAccountInfo } from "../../index";
import type { ScopeWarningTier, SyncScopeValue } from "./syncScopeHelpers";
import { MAX_YEARS, MIN_YEARS, clampYears, dateInputBounds } from "./syncScopeHelpers";

export interface SyncScopeControlsProps {
  locale: LocaleCode;
  accounts: readonly MailAccountInfo[];
  selectedAccountIds: readonly string[];
  onToggleAccount(id: string): void;
  onSelectAll(): void;
  onClearAll(): void;
  value: SyncScopeValue;
  onChange(next: SyncScopeValue): void;
  tier: ScopeWarningTier;
  showFirstImportNotice: boolean;
}

const YEARS_PRESETS = [1, 2, 5, 10] as const;
const chipBase = "rounded-sm border px-2 py-0.5 text-[11px]";
const chipActive = "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const chipIdle = "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
const inputClass = "w-24 rounded-sm border border-neutral-300 bg-white px-1.5 py-0.5 text-[11px] text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100";
const labelClass = "text-[11px] font-medium text-neutral-600 dark:text-neutral-300";

export function SyncScopeControls(props: SyncScopeControlsProps) {
  const { locale, accounts, selectedAccountIds, onToggleAccount, onSelectAll, onClearAll, value, onChange, tier, showFirstImportNotice } = props;
  const bounds = dateInputBounds();

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className={labelClass}>{uiT(locale, "sync.scope.accounts")}</span>
          <div className="flex gap-1">
            <button type="button" onClick={onSelectAll} className={`${chipBase} ${chipIdle}`}>{uiT(locale, "sync.scope.selectAll")}</button>
            <button type="button" onClick={onClearAll} className={`${chipBase} ${chipIdle}`}>{uiT(locale, "sync.scope.clearAll")}</button>
          </div>
        </div>
        {accounts.length === 0 ? (
          <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "sync.scope.noAccountsAvailable")}</p>
        ) : (
          <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto pr-1">
            {accounts.map((account) => (
              <li key={account.id}>
                <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
                  <input type="checkbox" checked={selectedAccountIds.includes(account.id)} onChange={() => onToggleAccount(account.id)} className="h-3.5 w-3.5 accent-neutral-900 dark:accent-neutral-100" />
                  <span className="truncate">{account.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {selectedAccountIds.length === 0 ? (
          <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{uiT(locale, "sync.scope.noAccounts")}</p>
        ) : null}
      </div>

      <div>
        <span className={labelClass}>{uiT(locale, "sync.scope.timeRange")}</span>
        <div className="mt-1 flex flex-wrap gap-1">
          <button type="button" onClick={() => onChange({ ...value, mode: "years" })} className={`${chipBase} ${value.mode === "years" ? chipActive : chipIdle}`}>{uiT(locale, "sync.scope.byYears")}</button>
          <button type="button" onClick={() => onChange({ ...value, mode: "date" })} className={`${chipBase} ${value.mode === "date" ? chipActive : chipIdle}`}>{uiT(locale, "sync.scope.byDate")}</button>
        </div>
        {value.mode === "years" ? (
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {YEARS_PRESETS.map((years) => (
              <button key={years} type="button" onClick={() => onChange({ ...value, years })} className={`${chipBase} ${value.years === years ? chipActive : chipIdle}`}>{`${years}y`}</button>
            ))}
            <label className="flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-300">
              {uiT(locale, "sync.scope.yearsLabel")}
              <input type="number" min={MIN_YEARS} max={MAX_YEARS} value={value.years} onChange={(event) => onChange({ ...value, years: clampYears(Number(event.target.value)) })} className={inputClass} />
              <span>{uiT(locale, "sync.scope.yearsUnit")}</span>
            </label>
          </div>
        ) : (
          <label className="mt-1 flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-300">
            {uiT(locale, "sync.scope.startDate")}
            <input type="date" min={bounds.min} max={bounds.max} value={value.startDate} onChange={(event) => onChange({ ...value, startDate: event.target.value })} className={inputClass} />
          </label>
        )}
      </div>

      {tier === "over10y" ? (
        <p className="border border-red-500 bg-red-50 px-2 py-1 text-[11px] text-red-700 dark:bg-red-950 dark:text-red-200">{uiT(locale, "sync.scope.warn10y")}</p>
      ) : null}
      {tier === "over5y" ? (
        <p className="border border-amber-500 bg-amber-50 px-2 py-1 text-[11px] text-amber-800 dark:bg-amber-950 dark:text-amber-200">{uiT(locale, "sync.scope.warn5y")}</p>
      ) : null}
      {showFirstImportNotice ? (
        <p className="border border-sky-500 bg-sky-50 px-2 py-1 text-[11px] text-sky-800 dark:bg-sky-950 dark:text-sky-200">{uiT(locale, "sync.scope.firstImport")}</p>
      ) : null}
    </div>
  );
}