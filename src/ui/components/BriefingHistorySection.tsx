import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type StoredReport, type UiKey } from "../../index";
import { clearSavedReportCheckpointTs, saveReportCheckpointTs } from "../services/runtimeSupport";
import { queries, store } from "../services/runtime";
import { downloadTextFile } from "../services/workspaceBackup";
import { SafeMarkdown } from "./SafeMarkdown";
import { createBriefingTagResolver } from "./briefingTagColorResolver";
import { useProjectState } from "../state/projectStore";
import { resolveIsDarkTheme, useUiState } from "../state/uiStore";

export interface BriefingHistorySectionProps {
  locale: LocaleCode;
  reports: readonly StoredReport[];
}

type CleanupAge = "30d" | "90d" | "180d" | "all";

const CLEANUP_AGES: readonly { id: CleanupAge; key: UiKey; days: number }[] = [
  { id: "30d", key: "briefing.historyAge30", days: 30 },
  { id: "90d", key: "briefing.historyAge90", days: 90 },
  { id: "180d", key: "briefing.historyAge180", days: 180 },
  { id: "all", key: "briefing.historyAgeAll", days: 0 },
];
const CHIP_BASE = "ci-seg-btn";
const CHIP_ACTIVE = "ci-seg-btn-active";
const CHIP_IDLE = "";
const BUTTON_CLASS = "ci-btn ci-btn-xs";

function checkpointMax(reports: readonly StoredReport[]): number {
  let max = 0;
  for (const report of reports) {
    if (report.checkpointEligible === false) continue;
    max = Math.max(max, report.coveredToTs);
  }
  return max;
}

function formatRange(report: StoredReport, locale: LocaleCode): string {
  const from = new Date(report.coveredFromTs).toLocaleDateString(locale);
  const to = new Date(report.coveredToTs).toLocaleDateString(locale);
  return `${from} – ${to}`;
}

export function BriefingHistorySection({ locale, reports }: BriefingHistorySectionProps) {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [cleanupAge, setCleanupAge] = useState<CleanupAge>("90d");
  const [clearCheckpoint, setClearCheckpoint] = useState(false);
  const [pending, setPending] = useState<readonly StoredReport[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const liveItems = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []);
  const liveConfig = useLiveQuery(() => queries.getConfig(), []);
  const liveChains = useLiveQuery(() => store.event_chains.toArray(), []);
  const projects = useProjectState();
  const uiState = useUiState();
  const isDark = resolveIsDarkTheme(uiState.theme);
  const resolvers = useMemo(() => {
    const map = new Map<string, ReturnType<typeof createBriefingTagResolver>>();
    for (const report of reports) {
      map.set(report.id, createBriefingTagResolver({
        rules: liveConfig?.rules ?? [],
        projects,
        items: liveItems ?? [],
        reportItemIds: report.itemIds,
        eventChains: liveChains ?? [],
      }));
    }
    return map;
  }, [reports, liveConfig, projects, liveItems, liveChains]);
  const sorted = [...reports].sort((left, right) => right.createdAt - left.createdAt);

  async function performDelete(targets: readonly StoredReport[]): Promise<void> {
    if (targets.length === 0) {
      setPending(null);
      setNote(uiT(locale, "briefing.historyNoneMatched"));
      return;
    }
    const maxCovered = checkpointMax(targets);
    saveReportCheckpointTs(maxCovered);
    await Promise.all(targets.map((report) => store.reports.delete(report.id)));
    if (clearCheckpoint) clearSavedReportCheckpointTs();
    setPending(null);
    setExpandedId(null);
    setNote(uiT(locale, "briefing.historyDeleted", { count: targets.length }));
  }

  function requestDelete(targets: readonly StoredReport[]): void {
    if (targets.length === 0) {
      setPending(null);
      setNote(uiT(locale, "briefing.historyNoneMatched"));
      return;
    }
    if (clearCheckpoint) {
      setNote(null);
      setPending(targets);
      return;
    }
    void performDelete(targets);
  }

  function cleanOld(): void {
    const days = CLEANUP_AGES.find((entry) => entry.id === cleanupAge)?.days ?? 0;
    const cutoff = days > 0 ? Date.now() - days * 86_400_000 : Number.POSITIVE_INFINITY;
    requestDelete(sorted.filter((report) => report.createdAt < cutoff));
  }

  function download(report: StoredReport): void {
    downloadTextFile(`briefing-${report.id}.md`, report.markdown, "text/markdown");
  }

  async function copy(report: StoredReport): Promise<void> {
    try {
      await navigator.clipboard.writeText(report.markdown);
      setNote(uiT(locale, "briefing.historyCopied"));
    } catch {
      setNote(null);
    }
  }

  return (
    <section className="mt-4 border border-[var(--ci-border-default)]">
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-[var(--ci-border-default)]">{uiT(locale, "briefing.historyTitle")}</div>
      <div className="flex flex-wrap items-center gap-1 border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
        <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "briefing.historyCleanup")}</span>
        {CLEANUP_AGES.map((entry) => (
          <button key={entry.id} type="button" onClick={() => setCleanupAge(entry.id)} className={`${CHIP_BASE} ${cleanupAge === entry.id ? CHIP_ACTIVE : CHIP_IDLE}`}>
            {uiT(locale, entry.key)}
          </button>
        ))}
        <button type="button" onClick={cleanOld} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyClean")}</button>
        <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
          <input type="checkbox" checked={clearCheckpoint} onChange={(event) => setClearCheckpoint(event.target.checked)} className="h-3.5 w-3.5" />
          {uiT(locale, "briefing.historyClearCheckpoint")}
        </label>
      </div>
      {pending ? (
        <div className="border-b border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-3 py-2 text-[11px] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]">
          <p>{uiT(locale, "briefing.historyCheckpointWarn")}</p>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            <button type="button" onClick={() => void performDelete(pending)} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyConfirmClear")}</button>
            <button type="button" onClick={() => setPending(null)} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyCancel")}</button>
          </div>
        </div>
      ) : null}
      {note ? <p className="px-3 py-1 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{note}</p> : null}
      {sorted.length === 0 ? (
        <p className="px-3 py-3 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "briefing.historyEmpty")}</p>
      ) : (
        <ul className="divide-y divide-[var(--ci-border-subtle)]">
          {sorted.map((report) => (
            <li key={report.id} className="px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0 text-[11px] text-[var(--ci-text-secondary)]">
                  <p className="font-medium text-[var(--ci-text-primary)]">{new Date(report.createdAt).toLocaleString(locale)}</p>
                  <p>{uiT(locale, "briefing.historyMeta", { range: formatRange(report, locale), count: report.itemIds.length })}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => setExpandedId(expandedId === report.id ? null : report.id)} className={BUTTON_CLASS}>{uiT(locale, expandedId === report.id ? "briefing.historyCollapse" : "briefing.historyPreview")}</button>
                  <button type="button" onClick={() => download(report)} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyDownload")}</button>
                  <button type="button" onClick={() => void copy(report)} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyCopy")}</button>
                  <button type="button" onClick={() => requestDelete([report])} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyDelete")}</button>
                </div>
              </div>
              {expandedId === report.id ? <div className="mt-1"><SafeMarkdown content={report.markdown} briefingTagResolver={resolvers.get(report.id)} isDark={isDark} /></div> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}