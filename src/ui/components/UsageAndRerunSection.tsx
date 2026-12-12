import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CircleStop, Play, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode, type UiKey } from "../../index";
import { setApiRateProfile, useApiRateProfile, type ApiRateProfile } from "../services/llmRateGovernor";
import { computeRangeCutoffTs } from "../services/historyEstimator";
import { queries, runRerunJob, stopActiveJob, useJobState } from "../services/runtime";
import { tokenActions, useTokenTelemetry } from "../state/tokenStore";

export interface UsageAndRerunSectionProps {
  locale: LocaleCode;
  mode?: "usage" | "maintenance" | "all";
}

type RerunRange = "7d" | "30d" | "90d" | "all";

const RATE_PROFILES: readonly { id: ApiRateProfile; labelKey: UiKey; testId: string }[] = [
  { id: "steady", labelKey: "usage.rateProfileSteady", testId: "rate-profile-steady" },
  { id: "balanced", labelKey: "usage.rateProfileBalanced", testId: "rate-profile-balanced" },
  { id: "turbo", labelKey: "usage.rateProfileTurbo", testId: "rate-profile-turbo" },
];

const RANGES: readonly { value: RerunRange; key: "rerun.range7" | "rerun.range30" | "rerun.range90" | "rerun.rangeAll" }[] = [
  { value: "7d", key: "rerun.range7" },
  { value: "30d", key: "rerun.range30" },
  { value: "90d", key: "rerun.range90" },
  { value: "all", key: "rerun.rangeAll" },
];

function usagePercent(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
}

export function UsageAndRerunSection({ locale, mode = "all" }: UsageAndRerunSectionProps) {
  const telemetry = useTokenTelemetry();
  const jobState = useJobState();
  const profile = useApiRateProfile();
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const [capDraft, setCapDraft] = useState(() => String(telemetry.dailySoftCap));
  const [range, setRange] = useState<RerunRange>("30d");
  const cutoff = computeRangeCutoffTs(range);
  const matched = (emails ?? []).filter((email) => email.receivedAt >= cutoff);
  const todayPercent = usagePercent(telemetry.todayUsed, telemetry.dailySoftCap);
  const monthPercent = usagePercent(telemetry.monthUsed, telemetry.dailySoftCap * 30);
  const showUsage = mode === "all" || mode === "usage";
  const showRerun = mode === "all" || mode === "maintenance";

  function saveCap(): void {
    const value = Number.parseInt(capDraft, 10);
    if (Number.isFinite(value) && value >= 0) tokenActions.setDailySoftCap(value);
  }

  return (
    <section className="ci-card overflow-hidden">
      {showUsage ? (
        <div className="space-y-3 p-3">
          <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.usage")}</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <p className="text-[11px] ci-text-secondary">{uiT(locale, "usage.today", { used: telemetry.todayUsed.toLocaleString() })}</p>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={todayPercent}
                className="mt-1 h-1.5 w-full overflow-hidden rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-hover)]"
              >
                <div className="h-full bg-[var(--accent-primary)]" style={{ width: `${todayPercent}%` }} />
              </div>
            </div>
            <div>
              <p className="text-[11px] ci-text-secondary">{uiT(locale, "usage.month", { used: telemetry.monthUsed.toLocaleString() })}</p>
              <div
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={monthPercent}
                className="mt-1 h-1.5 w-full overflow-hidden rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-hover)]"
              >
                <div className="h-full bg-[var(--accent-primary)] opacity-70" style={{ width: `${monthPercent}%` }} />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <label className="flex flex-col gap-1">
              <span className="text-[11px] font-medium uppercase tracking-wide ci-text-muted">{uiT(locale, "settings.dailyLimit")}</span>
              <input type="number" min={0} value={capDraft} onChange={(event) => setCapDraft(event.target.value)} className="ci-input w-40 px-2 py-1 text-xs" />
            </label>
            <button type="button" onClick={saveCap} className="ci-btn ci-btn-sm">{uiT(locale, "settings.saveLimit")}</button>
            <button type="button" onClick={tokenActions.resetTodayUsage} className="ci-btn ci-btn-sm">{uiT(locale, "usage.resetToday")}</button>
          </div>
          <p className="text-[11px] ci-text-muted">{uiT(locale, "settings.dailyLimitHint")}</p>
          <div className="space-y-2 border-t border-[var(--ci-border-default)] pt-3">
            <p className="text-[11px] font-medium uppercase tracking-wide ci-text-muted">{uiT(locale, "usage.rateProfileLabel")}</p>
            <div className="ci-seg-group flex flex-wrap" role="group" aria-label={uiT(locale, "usage.rateProfileLabel")}>
              {RATE_PROFILES.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  data-testid={option.testId}
                  aria-pressed={profile === option.id}
                  onClick={() => setApiRateProfile(option.id)}
                  className={`ci-seg-btn ${profile === option.id ? "ci-seg-btn-active" : ""}`}
                >
                  {uiT(locale, option.labelKey)}
                </button>
              ))}
            </div>
            <p className="text-[11px] ci-text-muted">{uiT(locale, "usage.rateProfileHint")}</p>
          </div>
        </div>
      ) : null}
      {showUsage && showRerun ? <div className="border-t border-[var(--ci-border-default)]" /> : null}
      {showRerun ? (
        <div className="p-3">
          <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.rerun")}</h3>
          <div className="mt-2 flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[11px] ci-text-muted">{uiT(locale, "rerun.rangeLabel")}</span>
            <div className="ci-seg-group" role="group">
              {RANGES.map((entry) => (
                <button
                  key={entry.value}
                  type="button"
                  disabled={jobState.running}
                  onClick={() => setRange(entry.value)}
                  className={`ci-seg-btn ${range === entry.value ? "ci-seg-btn-active" : ""}`}
                >
                  {uiT(locale, entry.key)}
                </button>
              ))}
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <span className="text-[11px] ci-text-secondary">{uiT(locale, "rerun.matched", { count: matched.length })}</span>
            {jobState.running ? (
              <button type="button" onClick={() => stopActiveJob()} className="ci-btn ci-btn-danger ci-btn-sm">
                <CircleStop size={12} />
                {uiT(locale, "rerun.stop")}
              </button>
            ) : (
              <button type="button" disabled={matched.length === 0} onClick={() => void runRerunJob(matched.map((email) => email.id))} className="ci-btn ci-btn-primary ci-btn-sm">
                <Play size={12} />
                {uiT(locale, "rerun.start")}
              </button>
            )}
            {jobState.running ? <RefreshCw size={12} className="animate-spin ci-text-muted" /> : null}
          </div>
          <p className="mt-2 text-[11px] ci-text-muted">{uiT(locale, "rerun.hint")}</p>
        </div>
      ) : null}
    </section>
  );
}
