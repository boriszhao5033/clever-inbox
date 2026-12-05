import { uiT, type LocaleCode, type MailAccountInfo } from "../../index";

export type SyncScopeMode = "years" | "date";
export type ScopeWarningTier = "none" | "over5y" | "over10y";

export interface SyncScopeValue {
  mode: SyncScopeMode;
  years: number;
  startDate: string;
}

export const DAY_MS = 86_400_000;
const YEAR_MS = 365.25 * DAY_MS;
export const MIN_YEARS = 1;
export const MAX_YEARS = 30;

function pad(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

export function formatDateInput(timestamp: number): string {
  const date = new Date(timestamp);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

export function clampYears(years: number): number {
  if (!Number.isFinite(years)) return MIN_YEARS;
  const rounded = Math.round(years);
  if (rounded < MIN_YEARS) return MIN_YEARS;
  if (rounded > MAX_YEARS) return MAX_YEARS;
  return rounded;
}

export function yearsToCutoffTs(years: number, nowMs: number = Date.now()): number {
  return nowMs - clampYears(years) * YEAR_MS;
}

export function dateToCutoffTs(dateText: string, nowMs: number = Date.now()): number {
  const parsed = dateText.trim().length > 0 ? new Date(`${dateText}T00:00:00`).getTime() : Number.NaN;
  const fallback = yearsToCutoffTs(MIN_YEARS, nowMs);
  const value = Number.isFinite(parsed) ? parsed : fallback;
  const floor = nowMs - MAX_YEARS * YEAR_MS;
  if (value < floor) return floor;
  if (value > nowMs) return nowMs;
  return value;
}

export function computeScopeCutoff(value: SyncScopeValue, nowMs: number = Date.now()): number {
  if (value.mode === "years") return yearsToCutoffTs(value.years, nowMs);
  return dateToCutoffTs(value.startDate, nowMs);
}

export function spanYears(cutoffTs: number, nowMs: number = Date.now()): number {
  if (cutoffTs <= 0) return MAX_YEARS;
  return Math.max(0, (nowMs - cutoffTs) / YEAR_MS);
}

export function getScopeTier(cutoffTs: number, nowMs: number = Date.now()): ScopeWarningTier {
  const span = spanYears(cutoffTs, nowMs);
  if (span > 10) return "over10y";
  if (span > 5) return "over5y";
  return "none";
}

export function defaultSyncScopeValue(nowMs: number = Date.now()): SyncScopeValue {
  return { mode: "years", years: MIN_YEARS, startDate: formatDateInput(yearsToCutoffTs(MIN_YEARS, nowMs)) };
}

export function dateInputBounds(nowMs: number = Date.now()): { min: string; max: string } {
  return { min: formatDateInput(nowMs - MAX_YEARS * YEAR_MS), max: formatDateInput(nowMs) };
}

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
const chipActive = "ci-active";
const chipIdle = "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const inputClass = "w-24 rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]";
const labelClass = "text-[11px] font-medium text-[var(--ci-text-secondary)]";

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
          <p className="mt-1 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "sync.scope.noAccountsAvailable")}</p>
        ) : (
          <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto pr-1">
            {accounts.map((account) => (
              <li key={account.id}>
                <label className="flex items-center gap-2 text-xs text-[var(--ci-text-secondary)]">
                  <input type="checkbox" checked={selectedAccountIds.includes(account.id)} onChange={() => onToggleAccount(account.id)} className="h-3.5 w-3.5 accent-neutral-900 dark:accent-neutral-100" />
                  <span className="truncate">{account.name}</span>
                </label>
              </li>
            ))}
          </ul>
        )}
        {selectedAccountIds.length === 0 ? (
          <p className="mt-1 text-[11px] text-[var(--ci-warn-text)] ">{uiT(locale, "sync.scope.noAccounts")}</p>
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
            <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
              {uiT(locale, "sync.scope.yearsLabel")}
              <input type="number" min={MIN_YEARS} max={MAX_YEARS} value={value.years} onChange={(event) => onChange({ ...value, years: clampYears(Number(event.target.value)) })} className={inputClass} />
              <span>{uiT(locale, "sync.scope.yearsUnit")}</span>
            </label>
          </div>
        ) : (
          <label className="mt-1 flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
            {uiT(locale, "sync.scope.startDate")}
            <input type="date" min={bounds.min} max={bounds.max} value={value.startDate} onChange={(event) => onChange({ ...value, startDate: event.target.value })} className={inputClass} />
          </label>
        )}
      </div>

      {tier === "over10y" ? (
        <p className="border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] px-2 py-1 text-[11px] text-[var(--ci-danger-text)]  ">{uiT(locale, "sync.scope.warn10y")}</p>
      ) : null}
      {tier === "over5y" ? (
        <p className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]">{uiT(locale, "sync.scope.warn5y")}</p>
      ) : null}
      {showFirstImportNotice ? (
        <p className="border border-sky-500 bg-sky-50 px-2 py-1 text-[11px] text-sky-800 dark:bg-sky-950 dark:text-sky-200">{uiT(locale, "sync.scope.firstImport")}</p>
      ) : null}
    </div>
  );
}