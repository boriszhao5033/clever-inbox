import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  uiT,
  type ExportKind,
  type ExportResult,
  type ExtractedItem,
  type LocaleCode,
  type ReportFilters,
  type ReportTimeScope,
  type StoredEmail,
} from "../../index";
import { ArchiveAndBackupSection } from "../components/ArchiveAndBackupSection";
import { BriefingHistorySection } from "../components/BriefingHistorySection";
import { DataCenterBackfillSection } from "../components/DataCenterBackfillSection";
import { DataRepairSection } from "../components/DataRepairSection";
import { engine, formatCoreError, queries, useJobState } from "../services/runtime";
import { estimateBodyStoreBytes } from "../services/emailBodyStore";
import { useDataRepairState } from "../services/dataRepairEngine";
import { downloadTextFile } from "../services/workspaceBackup";
import { useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface DataCenterPageProps {
  locale: LocaleCode;
}

type ScopeMode = "all" | "since" | "range";

const INPUT_CLASS = "ci-input px-1.5 py-1 text-xs";
const LABEL_CLASS = "text-[11px] text-[var(--ci-text-muted)]";
const BUTTON_CLASS = "ci-btn ci-btn-sm";
const SECTION_CLASS = "ci-card mt-4 overflow-hidden";
const GRID_KINDS = [
  { kind: "cleaned_md", title: "data.kindCleanedTitle", desc: "data.kindCleanedDesc" },
  { kind: "ai_processed_md", title: "data.kindProcessedMdTitle", desc: "data.kindProcessedMdDesc" },
  { kind: "ai_processed_json", title: "data.kindProcessedJsonTitle", desc: "data.kindProcessedJsonDesc" },
  { kind: "report_md", title: "data.kindReportTitle", desc: "data.kindReportDesc" },
] as const;

function formatSize(bytes: number): string {
  const kb = bytes / 1024;
  return kb < 1024 ? `${kb.toFixed(1)} KB` : `${(kb / 1024).toFixed(1)} MB`;
}

export function DataCenterPage({ locale }: DataCenterPageProps) {
  const jobState = useJobState();
  const repairState = useDataRepairState();
  const activeTaskRunning = jobState.running || repairState.running;
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const emailsRef = useRef<StoredEmail[]>([]);
  const itemsRef = useRef<ExtractedItem[]>([]);
  const emailRows = useLiveQuery(
    () => activeTaskRunning ? Promise.resolve(emailsRef.current) : queries.listEmails({ filters: { excludeIgnored: false } }),
    [activeTaskRunning, refreshEpoch],
  );
  const itemRows = useLiveQuery(
    () => activeTaskRunning ? Promise.resolve(itemsRef.current) : queries.listItems({ filters: { excludeIgnored: false } }),
    [activeTaskRunning, refreshEpoch],
  );
  useEffect(() => {
    if (!activeTaskRunning && emailRows !== undefined) emailsRef.current = [...emailRows];
  }, [activeTaskRunning, emailRows]);
  useEffect(() => {
    if (!activeTaskRunning && itemRows !== undefined) itemsRef.current = [...itemRows];
  }, [activeTaskRunning, itemRows]);
  const reportRows = useLiveQuery(() => queries.listReports(), [refreshEpoch]);
  const config = useLiveQuery(() => queries.getConfig(), [refreshEpoch]);
  const emails = emailRows ?? [];
  const items = itemRows ?? [];
  const reports = reportRows ?? [];
  const rules = config?.rules ?? [];
  const [scopeMode, setScopeMode] = useState<ScopeMode>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [account, setAccount] = useState("");
  const [ruleId, setRuleId] = useState("");
  const [sender, setSender] = useState("");
  const [includeIgnored, setIncludeIgnored] = useState(false);
  const [reportId, setReportId] = useState("");
  const [result, setResult] = useState<{ kind: ExportKind; data: ExportResult } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [bodyStoreBytes, setBodyStoreBytes] = useState<{ count: number; approxBytes: number } | null>(null);

  useEffect(() => {
    function focusRepair(): void {
      const anchor = document.querySelector("[data-ci-repair-anchor]");
      if (anchor !== null && typeof anchor.scrollIntoView === "function") {
        anchor.scrollIntoView({ behavior: "smooth", block: "start" });
      }
    }
    window.addEventListener("ci:focus-data-repair", focusRepair);
    return () => window.removeEventListener("ci:focus-data-repair", focusRepair);
  }, []);

  const accounts = new Map<string, string>();
  for (const email of emails) accounts.set(email.accountId, email.accountName);
  const metaChars = useMemo(() => {
    let chars = 0;
    for (const email of emails) chars += email.subject.length + email.sender.length + email.cleanMarkdown.length + email.rawPlainText.length;
    for (const item of items) chars += item.title.length + item.summary.length + item.reason.length;
    for (const report of reports) chars += report.markdown.length;
    return chars;
  }, [emails, items, reports]);
  useEffect(() => {
    if (activeTaskRunning) return;
    let cancelled = false;
    void estimateBodyStoreBytes()
      .then((value) => { if (!cancelled) setBodyStoreBytes(value); })
      .catch(() => { if (!cancelled) setBodyStoreBytes(null); });
    return () => { cancelled = true; };
  }, [emails.length, activeTaskRunning, refreshEpoch]);
  const totalBytes = metaChars + (bodyStoreBytes?.approxBytes ?? 0);
  const stats = [
    { key: "home.statsEmails" as const, count: emails.length },
    { key: "home.statsItems" as const, count: items.length },
    { key: "home.statsReports" as const, count: reports.length },
    { key: "data.statsRules" as const, count: rules.length },
  ];

  function buildTimeScope(): ReportTimeScope | undefined {
    if (scopeMode === "since") return { mode: "since_last_report" };
    if (scopeMode !== "range") return undefined;
    const fromTs = fromDate.length > 0 ? new Date(`${fromDate}T00:00:00`).getTime() : 0;
    const toTs = toDate.length > 0 ? new Date(`${toDate}T23:59:59.999`).getTime() : Date.now();
    return Number.isFinite(fromTs) && Number.isFinite(toTs) ? { mode: "date_range", fromTs, toTs } : undefined;
  }

  function buildFilters(): ReportFilters {
    const filters: ReportFilters = {};
    filters.excludeIgnored = !includeIgnored;
    if (sender.trim().length > 0) filters.senderQueries = [sender.trim()];
    if (account.length > 0) filters.accountIds = [account];
    if (ruleId.length > 0) filters.ruleIds = [ruleId];
    return filters;
  }

  async function generate(kind: ExportKind): Promise<ExportResult | null> {
    setError(null);
    try {
      const data = await engine.exportData({
        kind,
        reportId: kind === "report_md" && reportId.length > 0 ? reportId : undefined,
        timeScope: buildTimeScope(),
        filters: buildFilters(),
      });
      if (data.recordCount === 0) {
        setResult(null);
        setError(formatCoreError(new Error(uiT(locale, "inbox.emptyFiltered")), locale));
        return null;
      }
      setResult({ kind, data });
      return data;
    } catch (err) {
      setResult(null);
      setError(formatCoreError(err, locale));
      return null;
    }
  }

  async function downloadKind(kind: ExportKind): Promise<void> {
    const data = await generate(kind);
    if (data !== null) downloadTextFile(data.filename, data.content, data.mimeType);
  }

  async function copyKind(kind: ExportKind): Promise<void> {
    const data = await generate(kind);
    if (data === null) return;
    try {
      await navigator.clipboard.writeText(data.content);
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  return (
    <main className="ci-canvas h-full overflow-y-auto ci-scroll px-4 py-4 text-[var(--ci-text-primary)] sm:px-6">
      <header className="border-b border-[var(--ci-border-default)] pb-3 dark:border-[var(--ci-border-default)]">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.data")}</h1>
        <p className="mt-1 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "data.overview")}</p>
      </header>
      <section className="mt-3">
        <div className="grid grid-cols-2 divide-x divide-y divide-[var(--ci-border-subtle)] border border-[var(--ci-border-default)]  dark:border-[var(--ci-border-default)] sm:grid-cols-4">
          {stats.map((stat) => <div key={stat.key} className="px-3 py-2 text-xs"><span className="ci-stat-accent">{uiT(locale, stat.key, { count: stat.count })}</span></div>)}
        </div>
        <p className="mt-2 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.statsApproxSize", { size: formatSize(totalBytes) })}</p>
      </section>

      <section className={SECTION_CLASS}>
        <div className="border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-3 py-2 text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.sliceTitle")}</div>
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "data.sliceTitle")}</span><select value={scopeMode} onChange={(event) => setScopeMode(event.target.value as ScopeMode)} className={INPUT_CLASS}><option value="all">{uiT(locale, "data.scopeAll")}</option><option value="since">{uiT(locale, "data.scopeSinceReport")}</option><option value="range">{uiT(locale, "data.scopeDateRange")}</option></select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "inbox.allAccounts")}</span><select value={account} onChange={(event) => setAccount(event.target.value)} className={INPUT_CLASS}><option value="">{uiT(locale, "inbox.allAccounts")}</option>{[...accounts.entries()].map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.allCategories")}</span><select value={ruleId} onChange={(event) => setRuleId(event.target.value)} className={INPUT_CLASS}><option value="">{uiT(locale, "rules.allCategories")}</option>{rules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.senderPlaceholder")}</span><input value={sender} onChange={(event) => setSender(event.target.value)} placeholder={uiT(locale, "rules.senderPlaceholder")} className={INPUT_CLASS} /></label>
          {scopeMode === "range" ? <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "data.fromDate")}</span><input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className={INPUT_CLASS} /></label> : null}
          {scopeMode === "range" ? <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "data.toDate")}</span><input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className={INPUT_CLASS} /></label> : null}
          <label className="flex items-center gap-1 self-end text-[11px] text-[var(--ci-text-secondary)]"><input type="checkbox" checked={includeIgnored} onChange={(event) => setIncludeIgnored(event.target.checked)} />{uiT(locale, "rules.includeIgnored")}</label>
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className="border-b border-[var(--ci-border-default)] px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-[var(--ci-border-default)]">{uiT(locale, "data.exportTitle")}</div>
        <div className="space-y-3 p-3">
          <div className="rounded border border-[var(--accent-border)] bg-[var(--accent-subtle-bg)] p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold">{uiT(locale, "data.kindKnowledgeTitle")}</h3>
              <span className="rounded border border-[var(--accent-border)] bg-[var(--accent-subtle-bg)] px-1.5 py-0.5 text-[10px] text-[var(--accent-text)]">{uiT(locale, "data.exportFeaturedBadge")}</span>
            </div>
            <p className="mt-1 text-[11px] leading-5 text-[var(--ci-text-muted)]">{uiT(locale, "data.kindKnowledgeDesc")}</p>
            <div className="mt-2 flex flex-wrap gap-1">
              <button type="button" onClick={() => void downloadKind("llm_knowledge_bundle")} className={BUTTON_CLASS}>{uiT(locale, "data.downloadBtn")}</button>
              <button type="button" onClick={() => void copyKind("llm_knowledge_bundle")} className={BUTTON_CLASS}>{uiT(locale, "data.copyBtn")}</button>
            </div>
            {result?.kind === "llm_knowledge_bundle" ? <p className="mt-1 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{uiT(locale, "data.exportedCount", { count: result.data.recordCount })}</p> : null}
          </div>
          {error === null ? null : <p className="text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{error}</p>}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {GRID_KINDS.map((entry) => (
              <div key={entry.kind} className="border border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)]">
                <h3 className="text-xs font-semibold">{uiT(locale, entry.title)}</h3>
                <p className="mt-1 text-[11px] leading-5 text-[var(--ci-text-muted)]">{uiT(locale, entry.desc)}</p>
                {entry.kind === "report_md" ? <select value={reportId} onChange={(event) => setReportId(event.target.value)} className={`mt-2 ${INPUT_CLASS}`}><option value="">{uiT(locale, "data.kindReportTitle")}</option>{reports.map((report) => <option key={report.id} value={report.id}>{new Date(report.createdAt).toLocaleString(locale)}</option>)}</select> : null}
                <div className="mt-2 flex flex-wrap gap-1">
                  <button type="button" onClick={() => void downloadKind(entry.kind)} className={BUTTON_CLASS}>{uiT(locale, "data.downloadBtn")}</button>
                  <button type="button" onClick={() => void copyKind(entry.kind)} className={BUTTON_CLASS}>{uiT(locale, "data.copyBtn")}</button>
                </div>
                {result?.kind === entry.kind ? <p className="mt-1 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{uiT(locale, "data.exportedCount", { count: result.data.recordCount })}</p> : null}
              </div>
            ))}
          </div>
        </div>
      </section>

      <div data-ci-repair-anchor className="scroll-mt-4">
        <DataRepairSection locale={locale} emails={emails} items={items} rules={rules} />
      </div>
      <DataCenterBackfillSection locale={locale} emails={emails} />
      <BriefingHistorySection locale={locale} reports={reports} />
      <ArchiveAndBackupSection locale={locale} emails={emails} items={items} rules={rules} />
    </main>
  );
}


