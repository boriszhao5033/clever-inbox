import { Loader } from "lucide-react";
import { uiT, type LocaleCode, type MailAccountInfo, type SyncCoverageRecord } from "../../index";

export type SyncScopeMode = "years" | "date";
export type ScopeWarningTier = "none" | "over5y" | "over10y";

export interface SyncScopeValue {
  mode: SyncScopeMode;
  years: number;
  startDate: string;
}

export interface SyncScopePrefs {
  selectedAccountIds: string[];
  scope: SyncScopeValue;
  bypassSoftCap?: boolean;
}

export const SYNC_SCOPE_PREFS_KEY = "ci.syncScopePrefs";
export const DAY_MS = 86_400_000;
const YEAR_MS = 365.25 * DAY_MS;
export const MIN_YEARS = 1;
export const MAX_YEARS = 30;
const PRESENT_THRESHOLD_MS = 36 * 3_600_000;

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

function parseScopePref(value: unknown): SyncScopeValue | null {
  if (typeof value !== "object" || value === null) return null;
  const record = value as Record<string, unknown>;
  const rawMode = record["mode"];
  if (rawMode !== "years" && rawMode !== "date") return null;
  const mode: SyncScopeMode = rawMode === "date" ? "date" : "years";
  const rawYears = record["years"];
  const years = typeof rawYears === "number" && Number.isFinite(rawYears) ? clampYears(rawYears) : MIN_YEARS;
  const rawStartDate = record["startDate"];
  const startDate = typeof rawStartDate === "string" && rawStartDate.length > 0
    ? rawStartDate
    : formatDateInput(yearsToCutoffTs(years));
  return { mode, years, startDate };
}

export function loadSyncScopePrefs(): SyncScopePrefs | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(SYNC_SCOPE_PREFS_KEY);
    if (raw === null) return null;
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return null;
    const record = parsed as Record<string, unknown>;
    const rawSelected = record["selectedAccountIds"];
    const selectedAccountIds = Array.isArray(rawSelected)
      ? rawSelected.filter((value): value is string => typeof value === "string" && value.length > 0)
      : [];
    const scope = parseScopePref(record["scope"]) ?? defaultSyncScopeValue();
    const prefs: SyncScopePrefs = { selectedAccountIds, scope };
    if (typeof record["bypassSoftCap"] === "boolean") prefs.bypassSoftCap = record["bypassSoftCap"];
    return prefs;
  } catch {
    return null;
  }
}

export function saveSyncScopePrefs(prefs: SyncScopePrefs): void {
  try {
    if (typeof localStorage === "undefined") return;
    const payload: Record<string, unknown> = {
      selectedAccountIds: [...prefs.selectedAccountIds],
      scope: prefs.scope,
    };
    if (prefs.bypassSoftCap !== undefined) payload["bypassSoftCap"] = prefs.bypassSoftCap;
    localStorage.setItem(SYNC_SCOPE_PREFS_KEY, JSON.stringify(payload));
  } catch {
    return;
  }
}

export function formatCoverageLabel(
  locale: LocaleCode,
  record: SyncCoverageRecord | undefined,
  nowMs: number = Date.now(),
): string | null {
  if (record === undefined || record.intervals.length === 0) return null;
  let minFromTs = Number.POSITIVE_INFINITY;
  let maxToTs = Number.NEGATIVE_INFINITY;
  for (const interval of record.intervals) {
    if (interval.fromTs < minFromTs) minFromTs = interval.fromTs;
    if (interval.toTs > maxToTs) maxToTs = interval.toTs;
  }
  if (!Number.isFinite(minFromTs) || !Number.isFinite(maxToTs)) return null;
  const fromDate = formatDateInput(minFromTs);
  const toLabel = nowMs - maxToTs < PRESENT_THRESHOLD_MS ? uiT(locale, "sync.scope.coveragePresent") : formatDateInput(maxToTs);
  return uiT(locale, "sync.scope.coverageSynced", { fromDate, toLabel });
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
  loading?: boolean;
  loadError?: string | null;
  coverageByAccount?: ReadonlyMap<string, SyncCoverageRecord>;
}

const YEARS_PRESETS = [1, 2, 5, 10] as const;
const chipBase = "ci-seg-btn";
const chipActive = "ci-seg-btn-active";
const chipIdle = "";
const inputClass = "w-24 rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]";
const labelClass = "text-[11px] font-medium text-[var(--ci-text-secondary)]";

export function SyncScopeControls(props: SyncScopeControlsProps) {
  const { locale, accounts, selectedAccountIds, onToggleAccount, onSelectAll, onClearAll, value, onChange, tier, showFirstImportNotice, loading, loadError, coverageByAccount } = props;
  const bounds = dateInputBounds();
  const isLoading = loading === true;
  const showCoverage = coverageByAccount !== undefined;

  return (
    <div className="space-y-3">
      <div>
        <div className="flex items-center justify-between gap-2">
          <span className={labelClass}>{uiT(locale, "sync.scope.accounts")}</span>
          <div className="flex gap-1">
            <button type="button" disabled={isLoading} onClick={onSelectAll} className={`${chipBase} ${chipIdle} disabled:cursor-not-allowed disabled:opacity-50`}>{uiT(locale, "sync.scope.selectAll")}</button>
            <button type="button" disabled={isLoading} onClick={onClearAll} className={`${chipBase} ${chipIdle} disabled:cursor-not-allowed disabled:opacity-50`}>{uiT(locale, "sync.scope.clearAll")}</button>
          </div>
        </div>
        {isLoading ? (
          <p data-testid="sync-scope-loading" className="mt-1 flex items-center gap-1 text-[11px] text-[var(--ci-text-muted)]">
            <Loader size={12} className="animate-spin" />
            <span>{uiT(locale, "sync.scope.loadingAccounts")}</span>
          </p>
        ) : accounts.length === 0 ? (
          loadError !== undefined && loadError !== null && loadError.length > 0 ? (
            <div data-testid="sync-scope-error" className="mt-1 space-y-0.5 border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] px-2 py-1 text-[11px] text-[var(--ci-danger-text)]">
              <p>{uiT(locale, "sync.scope.noAccountsAvailable")}</p>
              <p>{uiT(locale, "sync.scope.loadError", { detail: loadError })}</p>
            </div>
          ) : (
            <p className="mt-1 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "sync.scope.noAccountsAvailable")}</p>
          )
        ) : (
          <ul className="mt-1 max-h-36 space-y-0.5 overflow-y-auto pr-1">
            {accounts.map((account) => {
              const coverageLabel = showCoverage
                ? (formatCoverageLabel(locale, coverageByAccount?.get(account.id)) ?? uiT(locale, "sync.scope.coverageNone"))
                : null;
              return (
                <li key={account.id}>
                  <label className="flex items-center gap-2 text-xs text-[var(--ci-text-secondary)]">
                    <input type="checkbox" checked={selectedAccountIds.includes(account.id)} onChange={() => onToggleAccount(account.id)} className="h-3.5 w-3.5" />
                    <span className="truncate">{account.name}</span>
                  </label>
                  {coverageLabel !== null ? (
                    <p data-testid={`sync-account-coverage-${account.id}`} className="ml-5 text-[10px] leading-4 text-[var(--ci-text-muted)]">
                      {coverageLabel}
                    </p>
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
        {!isLoading && accounts.length > 0 && selectedAccountIds.length === 0 ? (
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