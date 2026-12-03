import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { CircleStop, Play, RefreshCw } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { computeRangeCutoffTs } from "../services/historyEstimator";
import { queries, runRerunJob, stopActiveJob, useJobState } from "../services/runtime";
import { tokenActions, useTokenTelemetry } from "../state/tokenStore";

export interface UsageAndRerunSectionProps {
  locale: LocaleCode;
}

type RerunRange = "7d" | "30d" | "90d" | "all";

const RANGES: readonly { value: RerunRange; key: "rerun.range7" | "rerun.range30" | "rerun.range90" | "rerun.rangeAll" }[] = [
  { value: "7d", key: "rerun.range7" },
  { value: "30d", key: "rerun.range30" },
  { value: "90d", key: "rerun.range90" },
  { value: "all", key: "rerun.rangeAll" },
];
const rangeBase = "rounded-sm border px-2 py-1 text-[11px]";
const rangeActive = "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const rangeIdle = "border-neutral-200 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
const actionClass =
  "flex items-center gap-1 rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const stopClass =
  "flex items-center gap-1 rounded-sm border border-red-500 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";

function usagePercent(used: number, limit: number): number {
  return limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
}

export function UsageAndRerunSection({ locale }: UsageAndRerunSectionProps) {
  const telemetry = useTokenTelemetry();
  const jobState = useJobState();
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const [capDraft, setCapDraft] = useState(() => String(telemetry.dailySoftCap));
  const [range, setRange] = useState<RerunRange>("30d");
  const cutoff = computeRangeCutoffTs(range);
  const matched = (emails ?? []).filter((email) => email.receivedAt >= cutoff);
  const todayPercent = usagePercent(telemetry.todayUsed, telemetry.dailySoftCap);
  const monthPercent = usagePercent(telemetry.monthUsed, telemetry.dailySoftCap * 30);

  function saveCap(): void {
    const value = Number.parseInt(capDraft, 10);
    if (Number.isFinite(value) && value >= 0) tokenActions.setDailySoftCap(value);
  }

  return (
    <section className="border border-neutral-200 dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.usage")}</h2>
      </div>
      <div className="space-y-3 px-3 py-3">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <p className="text-[11px] text-neutral-600 dark:text-neutral-300">{uiT(locale, "usage.today", { used: telemetry.todayUsed.toLocaleString() })}</p>
            <div className="mt-1 h-1.5 w-full border border-neutral-300 dark:border-neutral-700">
              <div className="h-full bg-neutral-800 dark:bg-neutral-200" style={{ width: `${todayPercent}%` }} />
            </div>
          </div>
          <div>
            <p className="text-[11px] text-neutral-600 dark:text-neutral-300">{uiT(locale, "usage.month", { used: telemetry.monthUsed.toLocaleString() })}</p>
            <div className="mt-1 h-1.5 w-full border border-neutral-300 dark:border-neutral-700">
              <div className="h-full bg-neutral-500 dark:bg-neutral-400" style={{ width: `${monthPercent}%` }} />
            </div>
          </div>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400">{uiT(locale, "settings.dailyLimit")}</span>
            <input type="number" min={0} value={capDraft} onChange={(event) => setCapDraft(event.target.value)} className="w-40 rounded-sm border border-neutral-300 bg-white px-2 py-1 text-xs outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:focus:border-neutral-100" />
          </label>
          <button type="button" onClick={saveCap} className={actionClass}>{uiT(locale, "settings.saveLimit")}</button>
          <button type="button" onClick={tokenActions.resetTodayUsage} className={actionClass}>{uiT(locale, "usage.resetToday")}</button>
        </div>
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "settings.dailyLimitHint")}</p>
      </div>
      <div className="border-t border-neutral-200 px-3 py-3 dark:border-neutral-800">
        <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.rerun")}</h3>
        <div className="mt-2 flex flex-wrap items-center gap-1">
          <span className="mr-1 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "rerun.rangeLabel")}</span>
          {RANGES.map((entry) => (
            <button key={entry.value} type="button" onClick={() => setRange(entry.value)} className={`${rangeBase} ${range === entry.value ? rangeActive : rangeIdle}`}>
              {uiT(locale, entry.key)}
            </button>
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-neutral-600 dark:text-neutral-300">{uiT(locale, "rerun.matched", { count: matched.length })}</span>
          {jobState.running ? (
            <button type="button" onClick={stopActiveJob} className={stopClass}>
              <CircleStop size={12} />
              {uiT(locale, "rerun.stop")}
            </button>
          ) : (
            <button type="button" disabled={matched.length === 0} onClick={() => void runRerunJob(matched.map((email) => email.id))} className={actionClass}>
              <Play size={12} />
              {uiT(locale, "rerun.start")}
            </button>
          )}
          {jobState.running ? <RefreshCw size={12} className="animate-spin text-neutral-500" /> : null}
        </div>
        <p className="mt-2 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "rerun.hint")}</p>
      </div>
    </section>
  );
}