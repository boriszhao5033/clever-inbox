import { useMemo, useState } from "react";
import { uiT, type LocaleCode, type StoredReport, type UiKey } from "../../index";
import { clearSavedReportCheckpointTs, getSavedReportCheckpointTs, saveReportCheckpointTs } from "../services/runtimeSupport";
import { store } from "../services/runtime";
import { downloadTextFile } from "../services/workspaceBackup";
import { SafeMarkdown } from "./SafeMarkdown";
import { createBriefingTagResolver } from "./briefingTagColorResolver";
import { ActionUndoToast, ConfirmDeleteModal, type BatchProgress } from "./ActionFeedbackOverlay";
import { useProjectState } from "../state/projectStore";
import { resolveIsDarkTheme, useUiState } from "../state/uiStore";
import { forceRefreshWorkspace, useWorkspaceLiveData } from "../state/workspaceLiveStore";

export interface BriefingHistorySectionProps {
  locale: LocaleCode;
  reports: readonly StoredReport[];
}

type CleanupAge = "30d" | "90d" | "180d" | "all";

interface BriefingUndoState {
  reports: StoredReport[];
  previousCheckpoint: number;
}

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
  const [deleteProgress] = useState<BatchProgress | null>(null);
  const [undoState, setUndoState] = useState<BriefingUndoState | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const workspace = useWorkspaceLiveData();
  const liveItems = workspace?.items;
  const liveConfig = workspace?.config;
  const liveChains = workspace?.eventChains;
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
    const previousCheckpoint = getSavedReportCheckpointTs();
    const maxCovered = checkpointMax(targets);
    if (maxCovered > 0) saveReportCheckpointTs(maxCovered);
    await Promise.all(targets.map((report) => store.reports.delete(report.id)));
    if (clearCheckpoint) clearSavedReportCheckpointTs();
    setPending(null);
    setExpandedId(null);
    setUndoState({ reports: [...targets], previousCheckpoint });
    await forceRefreshWorkspace();
    setNote(uiT(locale, "briefing.historyDeleted", { count: targets.length }));
  }

  async function undoDelete(): Promise<void> {
    if (undoState === null) return;
    if (undoState.reports.length > 0) await store.reports.bulkPut([...undoState.reports]);
    if (undoState.previousCheckpoint > 0) saveReportCheckpointTs(undoState.previousCheckpoint);
    else clearSavedReportCheckpointTs();
    setUndoState(null);
    setNote(null);
    await forceRefreshWorkspace();
  }

  function requestDelete(targets: readonly StoredReport[]): void {
    if (targets.length === 0) {
      setNote(uiT(locale, "briefing.historyNoneMatched"));
      return;
    }
    setUndoState(null);
    setNote(null);
    setPending(targets);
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

  const pendingTitles = (pending ?? []).map((report) => `${new Date(report.createdAt).toLocaleString(locale)} · ${formatRange(report, locale)}`);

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
                  <button type="button" data-testid={`briefing-history-delete-btn-${report.id}`} onClick={() => requestDelete([report])} className={BUTTON_CLASS}>{uiT(locale, "briefing.historyDelete")}</button>
                </div>
              </div>
              {expandedId === report.id ? <div className="mt-1"><SafeMarkdown content={report.markdown} briefingTagResolver={resolvers.get(report.id)} isDark={isDark} /></div> : null}
            </li>
          ))}
        </ul>
      )}
      {pending !== null ? (
        <ConfirmDeleteModal
          locale={locale}
          title={uiT(locale, "briefing.historyDeleteTitle")}
          countLabel={uiT(locale, "briefing.historyDeleteCount", { count: pending.length })}
          items={pendingTitles}
          safetyNote={uiT(locale, "briefing.historyDeleteSafety")}
          warning={clearCheckpoint ? uiT(locale, "briefing.historyCheckpointWarn") : undefined}
          confirmLabel={uiT(locale, "briefing.historyConfirmClear")}
          cancelLabel={uiT(locale, "briefing.historyCancel")}
          progress={deleteProgress}
          testId="briefing-history-delete-confirm"
          confirmBtnTestId="briefing-history-confirm-delete-btn"
          cancelBtnTestId="briefing-history-cancel-delete-btn"
          onConfirm={() => { if (pending !== null) void performDelete(pending); }}
          onCancel={() => setPending(null)}
        />
      ) : null}
      {undoState !== null ? (
        <ActionUndoToast
          locale={locale}
          message={uiT(locale, "briefing.historyDeletedToast", { count: undoState.reports.length })}
          undoLabel={uiT(locale, "briefing.historyUndoDelete")}
          onUndo={() => void undoDelete()}
          onDismiss={() => setUndoState(null)}
          testId="briefing-history-undo-toast"
          undoBtnTestId="briefing-history-undo-btn"
          dismissBtnTestId="briefing-history-dismiss-btn"
        />
      ) : null}
    </section>
  );
}
