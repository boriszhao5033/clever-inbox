import { useEffect, useMemo, useState } from "react";
import {
  inspectAndCleanStoreTags,
  uiT,
  type DirtyTagAuditReport,
  type ExtractedItem,
  type LocaleCode,
  type Rule,
  type StoredEmail,
  type UiKey,
} from "../../index";
import {
  canUndoLastUiDataRepair,
  captureUiDataRepairSnapshot,
  planDataRepairCandidates,
  runDataRepairJob,
  stopDataRepairJob,
  undoLastUiDataRepair,
  useDataRepairState,
  type DataRepairMode,
  type DataRepairPlan,
  type DataRepairRange,
  type DataRepairScope,
} from "../services/dataRepairEngine";
import { getOverridesSnapshot, pruneOrphanOverrides } from "../state/manualOverrideStore";
import { store, useCleanupRunning, useJobState } from "../services/runtime";
import { uiActions, useUiState } from "../state/uiStore";
import { matchesMailFilters, type MailFilterState } from "./ruleFormHelpers";

export interface DataRepairSectionProps {
  locale: LocaleCode;
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  rules: readonly Rule[];
}

type RepairRangeChoice = DataRepairRange | "filtered";

const RANGE_OPTIONS: readonly { id: DataRepairRange; key: UiKey }[] = [
  { id: "7d", key: "data.repairRange7" },
  { id: "30d", key: "data.repairRange30" },
  { id: "90d", key: "data.repairRange90" },
  { id: "all", key: "data.repairRangeAll" },
];

const MODE_OPTIONS: readonly { id: DataRepairMode; labelKey: UiKey; descKey: UiKey }[] = [
  { id: "smart_layered_audit", labelKey: "data.repairModeSmart", descKey: "data.repairModeSmartDesc" },
  { id: "full_reclean", labelKey: "data.repairModeFull", descKey: "data.repairModeFullDesc" },
];

const SECTION_CLASS = "ci-card mt-4 overflow-hidden";
const LABEL_CLASS = "text-[11px] ci-text-muted";

export function DataRepairSection({ locale, emails, items, rules }: DataRepairSectionProps) {
  const uiState = useUiState();
  const viewport = uiState.viewportContext;
  const repairState = useDataRepairState();
  const jobState = useJobState();
  const cleanupRunning = useCleanupRunning();
  const [range, setRange] = useState<RepairRangeChoice>("7d");
  const [accountId, setAccountId] = useState("");
  const [mode, setMode] = useState<DataRepairMode>("smart_layered_audit");
  const [overwriteLocked, setOverwriteLocked] = useState(false);
  const [hasUndo, setHasUndo] = useState(false);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  const [plan, setPlan] = useState<DataRepairPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [tagReport, setTagReport] = useState<DirtyTagAuditReport | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);

  const filters = useMemo<MailFilterState>(() => {
    const raw = viewport.active_filters;
    const read = (key: string): string => {
      const value = raw[key];
      return typeof value === "string" ? value : "";
    };
    return {
      keyword: read("keyword"),
      sender: read("sender"),
      account: read("account"),
      category: read("category"),
      priority: read("priority"),
      includeIgnored: raw.includeIgnored === true,
    };
  }, [viewport]);

  const hasActiveFilters = filters.keyword.length > 0 || filters.sender.length > 0
    || filters.account.length > 0 || filters.category.length > 0 || filters.priority.length > 0;

  const currentFilteredIds = useMemo(() => {
    const selected = viewport.selected_email_id;
    if (typeof selected === "string" && selected.trim().length > 0) return [selected];
    if (!hasActiveFilters) return [];
    return emails
      .filter((email) => matchesMailFilters(email, items.filter((item) => item.emailId === email.id), filters, rules, undefined))
      .map((email) => email.id);
  }, [viewport.selected_email_id, hasActiveFilters, filters, emails, items, rules]);

  const filteredKey = currentFilteredIds.join("|");
  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const email of emails) map.set(email.accountId, email.accountName);
    return [...map.entries()];
  }, [emails]);

  useEffect(() => {
    let cancelled = false;
    if (range === "filtered" && currentFilteredIds.length === 0) {
      setPlan(null);
      setPlanBusy(false);
      return () => { cancelled = true; };
    }
    setPlanBusy(true);
    const scope: DataRepairScope = range === "filtered"
      ? {
        range: "all",
        accountId: accountId.length > 0 ? accountId : null,
        explicitEmailIds: currentFilteredIds,
        overwriteManualLocks: overwriteLocked,
      }
      : { range, accountId: accountId.length > 0 ? accountId : null, overwriteManualLocks: overwriteLocked };
    void planDataRepairCandidates(scope)
      .then((value) => { if (!cancelled) setPlan(value); })
      .catch(() => { if (!cancelled) setPlan(null); })
      .finally(() => { if (!cancelled) setPlanBusy(false); });
    return () => { cancelled = true; };
  }, [range, accountId, filteredKey, emails.length, items.length, overwriteLocked]);

  useEffect(() => {
    let cancelled = false;
    void canUndoLastUiDataRepair()
      .then((value) => { if (!cancelled) setHasUndo(value); })
      .catch(() => { if (!cancelled) setHasUndo(false); });
    return () => { cancelled = true; };
  }, [repairState.lastCompletedAt]);

  useEffect(() => {
    let cancelled = false;
    void inspectAndCleanStoreTags(store, {
      dryRun: true,
      overridesMap: getOverridesSnapshot(),
      activeRuleNames: rules.map((rule) => rule.name),
    })
      .then((report) => { if (!cancelled) setTagReport(report); })
      .catch(() => { if (!cancelled) setTagReport(null); });
    return () => { cancelled = true; };
  }, [emails.length, items.length, rules]);

  const candidates = plan === null ? 0 : plan.candidates.length;
  const excludedIgnored = plan === null ? 0 : plan.excludedIgnoredCount;
  const excludedLocked = plan === null ? 0 : plan.excludedLockedCount;
  const includedLocked = plan === null ? 0 : plan.includedLockedCount;
  const activeTagCount = tagReport === null ? 0 : tagReport.activeTags.length;
  const abnormalTagCount = tagReport === null ? 0 : tagReport.removedTagCount + tagReport.orphanOverrideEmailIds.length;
  const running = repairState.running;
  const otherJobRunning = jobState.running && jobState.jobKind !== "repair";
  const total = repairState.totalCandidates > 0 ? repairState.totalCandidates : candidates;
  const percent = total > 0 ? Math.min(100, Math.round((repairState.auditedCount / total) * 100)) : 0;
  const showProgress = started || running || repairState.lastCompletedAt !== null
    || repairState.auditedCount > 0 || repairState.repairedCount > 0;

  function buildScope(): DataRepairScope {
    if (range === "filtered") {
      return {
        range: "all",
        accountId: accountId.length > 0 ? accountId : null,
        explicitEmailIds: currentFilteredIds,
        overwriteManualLocks: overwriteLocked,
      };
    }
    return { range, accountId: accountId.length > 0 ? accountId : null, overwriteManualLocks: overwriteLocked };
  }

  async function handleStart(): Promise<void> {
    if (running || candidates === 0) return;
    setStarted(true);
    setRunError(null);
    setUndoNotice(null);
    try {
      if (plan !== null && plan.candidates.length > 0) {
        await captureUiDataRepairSnapshot(plan.candidates.map((email) => email.id));
      }
      const progress = await runDataRepairJob({ mode, scope: buildScope(), locale });
      if (progress.errorMessage !== null) setRunError(progress.errorMessage);
      setHasUndo(await canUndoLastUiDataRepair());
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    }
  }

  async function handleUndo(): Promise<void> {
    setUndoNotice(null);
    try {
      await undoLastUiDataRepair();
      setHasUndo(false);
      setUndoNotice(uiT(locale, "data.repairUndoDone"));
      setPlan(await planDataRepairCandidates(buildScope()));
      const fresh = await inspectAndCleanStoreTags(store, {
        dryRun: true,
        overridesMap: getOverridesSnapshot(),
        activeRuleNames: rules.map((rule) => rule.name),
      });
      setTagReport(fresh);
    } catch {
      setUndoNotice(uiT(locale, "data.repairUndoFailed"));
    }
  }

  async function handleCleanTags(): Promise<void> {
    setTagBusy(true);
    setTagNotice(null);
    try {
      const audit = await inspectAndCleanStoreTags(store, {
        dryRun: false,
        overridesMap: getOverridesSnapshot(),
        activeRuleNames: rules.map((rule) => rule.name),
      });
      const validIds = new Set((await store.emails.toCollection().primaryKeys()).map(String));
      const pruned = pruneOrphanOverrides(validIds);
      setTagNotice(uiT(locale, "data.repairTagsCleaned", {
        tags: audit.removedTagCount,
        orphans: audit.orphanOverrideEmailIds.length + pruned.length,
      }));
      const fresh = await inspectAndCleanStoreTags(store, {
        dryRun: true,
        overridesMap: getOverridesSnapshot(),
        activeRuleNames: rules.map((rule) => rule.name),
      });
      setTagReport(fresh);
    } catch {
      setTagNotice(uiT(locale, "data.repairTagsFailed"));
    } finally {
      setTagBusy(false);
    }
  }

  function configureModel(): void {
    uiActions.openSettingsTab("models");
  }

  return (
    <section className={SECTION_CLASS}>
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.repairTitle")}</h2>
        <p className="mt-1 text-[11px] leading-5 ci-text-muted">{uiT(locale, "data.repairDesc")}</p>
      </div>

      <div className="space-y-3 p-3">
        <p className="rounded border border-[var(--accent-border)] bg-[var(--accent-subtle-bg)] px-3 py-2 text-xs leading-5">
          {uiT(locale, "data.repairSafetyBanner")}
        </p>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={LABEL_CLASS}>{uiT(locale, "data.repairRangeLabel")}</span>
            <div className="ci-seg-group flex flex-wrap" role="group" aria-label={uiT(locale, "data.repairRangeLabel")}>
              {RANGE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={range === option.id}
                  data-testid={`repair-range-${option.id}`}
                  onClick={() => setRange(option.id)}
                  className={`ci-seg-btn ${range === option.id ? "ci-seg-btn-active" : ""}`}
                >
                  {uiT(locale, option.key)}
                </button>
              ))}
              {currentFilteredIds.length > 0 ? (
                <button
                  type="button"
                  aria-pressed={range === "filtered"}
                  data-testid="repair-range-filtered"
                  onClick={() => setRange("filtered")}
                  className={`ci-seg-btn ${range === "filtered" ? "ci-seg-btn-active" : ""}`}
                >
                  {uiT(locale, "data.repairRangeFiltered", { count: currentFilteredIds.length })}
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-wrap items-center gap-1">
              <span className={LABEL_CLASS}>{uiT(locale, "data.repairAccount")}</span>
              <select data-testid="repair-account-select" value={accountId} onChange={(event) => setAccountId(event.target.value)} className="ci-input px-1.5 py-1 text-xs">
                <option value="">{uiT(locale, "inbox.allAccounts")}</option>
                {accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <span className="ci-badge-neutral px-2 py-0.5 text-[11px]">{uiT(locale, "data.repairCandidates", { count: candidates })}</span>
            {excludedIgnored > 0 || excludedLocked > 0 ? (
              <span className="ci-badge-warn px-2 py-0.5 text-[11px]">
                {uiT(locale, "data.repairExcluded", { ignored: excludedIgnored, locked: excludedLocked })}
              </span>
            ) : null}
            <button type="button" data-testid="repair-configure-model-btn" onClick={configureModel} className="ci-btn ci-btn-sm">
              {uiT(locale, "data.repairConfigureModel")}
            </button>
          </div>
          <label className="flex items-start gap-2 rounded border border-[var(--ci-border-default)] px-2 py-2 text-[11px] ci-text-secondary">
            <input
              type="checkbox"
              data-testid="repair-overwrite-locked-checkbox"
              checked={overwriteLocked}
              disabled={running}
              onChange={(event) => setOverwriteLocked(event.target.checked)}
              className="mt-0.5 h-4 w-4"
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{uiT(locale, "data.repairOverwriteLocked")}</span>
              <span className="ci-text-muted">{uiT(locale, "data.repairOverwriteLockedHint")}</span>
              {overwriteLocked && includedLocked > 0 ? (
                <span className="ci-badge-warn w-fit px-2 py-0.5 text-[10px]">
                  {uiT(locale, "data.repairOverwriteLockedCount", { count: includedLocked })}
                </span>
              ) : null}
            </span>
          </label>
          {planBusy ? <p className="text-[10px] ci-text-muted">{uiT(locale, "data.repairPlanning")}</p> : null}
        </div>

        <div className="space-y-1">
          <p className={LABEL_CLASS}>{uiT(locale, "data.repairMode")}</p>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {MODE_OPTIONS.map((option) => {
              const active = mode === option.id;
              const tone = active
                ? "border-[var(--accent-border)] bg-[var(--accent-subtle-bg)]"
                : "border-[var(--ci-border-default)]";
              return (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={active}
                  data-testid={option.id === "smart_layered_audit" ? "repair-mode-smart" : "repair-mode-full"}
                  onClick={() => setMode(option.id)}
                  className={`rounded border p-3 text-left ${tone}`}
                >
                  <span className="block text-xs font-semibold">{uiT(locale, option.labelKey)}</span>
                  <span className="mt-1 block text-[11px] leading-5 ci-text-muted">{uiT(locale, option.descKey)}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 rounded border border-[var(--ci-border-default)] px-3 py-2">
          <div className="space-y-0.5 text-[11px] ci-text-secondary">
            <p className="font-semibold">{uiT(locale, "data.repairTagsTitle")}</p>
            <p>{uiT(locale, "data.repairTagsActive", { count: activeTagCount })}</p>
            <p className={abnormalTagCount > 0 ? "text-[var(--ci-warn-text)]" : "ci-text-muted"}>
              {abnormalTagCount > 0
                ? uiT(locale, "data.repairTagsAbnormal", { count: abnormalTagCount })
                : uiT(locale, "data.repairTagsHealthy")}
            </p>
            {tagNotice === null ? null : <p className="text-[var(--ci-success-text)]">{tagNotice}</p>}
          </div>
          <button type="button" data-testid="repair-clean-tags-btn" disabled={tagBusy || running || cleanupRunning} onClick={() => { void handleCleanTags(); }} className="ci-btn ci-btn-sm">
            {uiT(locale, "data.repairTagsClean")}
          </button>
        </div>

        <div className="rounded border border-[var(--ci-border-default)] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {running ? (
                <button type="button" data-testid="data-repair-stop-btn" onClick={stopDataRepairJob} className="ci-btn ci-btn-danger ci-btn-sm">
                  {uiT(locale, "data.repairStop")}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="data-repair-start-btn"
                  disabled={candidates === 0 || cleanupRunning || otherJobRunning || planBusy}
                  onClick={() => { void handleStart(); }}
                  className="ci-btn ci-btn-primary ci-btn-sm"
                >
                  {uiT(locale, "data.repairStart")}
                </button>
              )}
              {hasUndo ? (
                <button
                  type="button"
                  data-testid="data-repair-undo-btn"
                  disabled={running || cleanupRunning || otherJobRunning}
                  onClick={() => { void handleUndo(); }}
                  className="ci-btn ci-btn-sm"
                >
                  {uiT(locale, "data.repairUndoLast")}
                </button>
              ) : null}
              {candidates === 0 && !planBusy ? <span className="text-[11px] ci-text-muted">{uiT(locale, "data.repairNoCandidates")}</span> : null}
              {otherJobRunning ? <span className="text-[11px] ci-text-muted">{uiT(locale, "data.repairBusy")}</span> : null}
            </div>
            {showProgress ? (
              <span className="text-[11px] tabular-nums ci-text-secondary">
                {uiT(locale, "data.repairCounters", {
                  audited: repairState.auditedCount,
                  repaired: repairState.repairedCount,
                  stage1: repairState.repairedStage1Count,
                  stage2: repairState.repairedStage2Count,
                  skipped: repairState.skippedCount,
                })}
              </span>
            ) : null}
          </div>

          {showProgress ? (
            <div className="mt-2 space-y-1">
              <div
                className="h-2 w-full overflow-hidden rounded bg-[var(--ci-bg-hover)]"
                role="progressbar"
                aria-label={uiT(locale, "data.repairProgressLabel")}
                aria-valuemin={0}
                aria-valuemax={total}
                aria-valuenow={repairState.auditedCount}
                data-testid="data-repair-progress"
              >
                <div className="h-full bg-[var(--accent-primary)]" style={{ width: `${percent}%` }} />
              </div>
              {repairState.failedCount > 0 ? <p className="text-[11px] text-[var(--ci-danger-text)]">{uiT(locale, "data.repairFailedCount", { count: repairState.failedCount })}</p> : null}
              {repairState.cancelled ? <p className="text-[11px] ci-text-secondary">{uiT(locale, "data.repairStopped")}</p> : null}
              {repairState.stoppedBySoftCap ? <p className="text-[11px] text-[var(--ci-warn-text)]">{uiT(locale, "data.repairSoftCap")}</p> : null}
              {runError !== null ? (
                <p className="text-[11px] text-[var(--ci-danger-text)]">{uiT(locale, "data.repairFailed", { reason: runError })}</p>
              ) : !running && repairState.lastCompletedAt !== null && !repairState.cancelled && !repairState.stoppedBySoftCap ? (
                <p className="text-[11px] text-[var(--ci-success-text)]">{uiT(locale, "data.repairDone")}</p>
              ) : null}
              {undoNotice !== null ? <p className="text-[11px] ci-text-secondary">{undoNotice}</p> : null}
            </div>
          ) : null}
        </div>
      </div>
    </section>
  );
}