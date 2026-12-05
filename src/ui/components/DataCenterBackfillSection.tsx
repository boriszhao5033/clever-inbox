import { useEffect, useState } from "react";
import { uiT, type LocaleCode, type StoredEmail } from "../../index";
import { countLegacyBackfillCandidates } from "../services/emailBodyStore";
import { runBackfillJob, useCleanupRunning, useJobState } from "../services/runtime";

export interface DataCenterBackfillSectionProps {
  locale: LocaleCode;
  emails: readonly StoredEmail[];
}

interface BackfillProgress {
  done: number;
  total: number;
}

const DAY_MS = 86_400_000;
const WINDOW_OPTIONS = [
  { days: 7, key: "data.backfillWindow7" },
  { days: 30, key: "data.backfillWindow30" },
  { days: 90, key: "data.backfillWindow90" },
] as const;
const CAP_OPTIONS = [50, 100, 250] as const;

const SECTION_CLASS = "mt-4 border border-[var(--ci-border-default)]";
const INPUT_CLASS =
  "rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-1.5 py-1 text-[11px] text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]";
const LABEL_CLASS = "flex items-center gap-1 text-[11px] text-[var(--ci-text-muted)]";
const BUTTON_CLASS =
  "rounded-sm border border-[var(--ci-border-default)] px-2 py-1 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";

export function DataCenterBackfillSection({ locale, emails }: DataCenterBackfillSectionProps) {
  const [windowDays, setWindowDays] = useState<number>(30);
  const [cap, setCap] = useState<number>(100);
  const [progress, setProgress] = useState<BackfillProgress | null>(null);
  const [result, setResult] = useState<{ scanned: number; updated: number } | null>(null);
  const [running, setRunning] = useState(false);
  const jobState = useJobState();
  const cleanupRunning = useCleanupRunning();
  const [candidateCount, setCandidateCount] = useState(0);
  const minReceivedAt = Date.now() - windowDays * DAY_MS;
  useEffect(() => {
    let cancelled = false;
    const cutoff = Date.now() - windowDays * DAY_MS;
    const windowedEmails = emails.filter((email) => email.receivedAt >= cutoff);
    void countLegacyBackfillCandidates(windowedEmails)
      .then((count) => { if (!cancelled) setCandidateCount(count); })
      .catch(() => { if (!cancelled) setCandidateCount(0); });
    return () => { cancelled = true; };
  }, [windowDays, emails.length]);
  const pendingCount = Math.min(candidateCount, cap);

  async function run(): Promise<void> {
    if (running) return;
    setRunning(true);
    setResult(null);
    setProgress({ done: 0, total: pendingCount });
    let lastDone = 0;
    let lastTotal = pendingCount;
    try {
      const started = await runBackfillJob({
        minReceivedAt,
        limit: cap,
        onProgress: (done, total) => { lastDone = done; lastTotal = total; setProgress({ done, total }); },
      });
      if (started) setResult({ scanned: lastTotal, updated: lastDone });
    } finally {
      setProgress(null);
      setRunning(false);
    }
  }

  return (
    <section className={SECTION_CLASS}>
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.backfillTitle")}</h2>
        <p className="mt-1 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.backfillDesc")}</p>
      </div>
      <div className="flex flex-wrap items-center gap-2 border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
        <label className={LABEL_CLASS}>
          <span>{uiT(locale, "data.backfillWindow")}</span>
          <select value={windowDays} onChange={(event) => setWindowDays(Number(event.target.value))} className={INPUT_CLASS}>
            {WINDOW_OPTIONS.map((option) => (
              <option key={option.days} value={option.days}>{uiT(locale, option.key)}</option>
            ))}
          </select>
        </label>
        <label className={LABEL_CLASS}>
          <span>{uiT(locale, "data.backfillCap")}</span>
          <select value={cap} onChange={(event) => setCap(Number(event.target.value))} className={INPUT_CLASS}>
            {CAP_OPTIONS.map((value) => <option key={value} value={value}>{value}</option>)}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2 p-3">
        <span className="text-[11px] text-[var(--ci-text-muted)]">
          {uiT(locale, "data.backfillCandidates", { count: candidateCount })}
        </span>
        <button type="button" disabled={running || jobState.running || cleanupRunning || pendingCount === 0} onClick={() => void run()} className={BUTTON_CLASS}>
          {uiT(locale, "data.backfillBtn")}
        </button>
      </div>
      {progress !== null ? (
        <p className="px-3 pb-2 text-[11px] text-[var(--ci-text-secondary)]">
          {uiT(locale, "data.backfillRunning", { done: progress.done, total: progress.total })}
        </p>
      ) : null}
      {result !== null ? (
        <p className="px-3 pb-2 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">
          {uiT(locale, "data.backfillDone", { scanned: result.scanned, updated: result.updated })}
        </p>
      ) : null}
    </section>
  );
}