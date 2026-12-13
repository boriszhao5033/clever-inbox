import { useEffect, useMemo, useState } from "react";
import { Loader } from "lucide-react";
import {
  inspectAndCleanStoreTags,
  uiT,
  type DataRepairCheckpointRecord,
  type DirtyTagAuditReport,
  type ExtractedItem,
  type LocaleCode,
  type Rule,
  type SlotName,
  type StoredEmail,
  type UiKey,
} from "../../index";
import {
  canUndoLastUiDataRepair,
  computeRepairPromptSignature,
  discardDataRepairCheckpoint,
  hydrateDataRepairCheckpoint,
  planDataRepairCandidates,
  resolveEffectiveRepairModels,
  resumeDataRepairJob,
  runDataRepairJob,
  stopDataRepairJob,
  undoLastUiDataRepair,
  useDataRepairState,
  type DataRepairMode,
  type DataRepairPlan,
  type DataRepairRange,
  type DataRepairScope,
} from "../services/dataRepairEngine";
import { getEffectiveBootstrapGuidance } from "../services/promptPolicyStore";
import { getOverridesSnapshot, pruneOrphanOverrides } from "../state/manualOverrideStore";
import { store, useCleanupRunning, useJobState } from "../services/runtime";
import { useRateGovernorState } from "../services/llmRateGovernor";
import { uiActions, useUiState } from "../state/uiStore";
import { matchesMailFilters, type MailFilterState } from "./ruleFormHelpers";
import { finalizingStageKey } from "./finalizingStageLabel";
import { forceRefreshWorkspace, useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface DataRepairSectionProps {
  locale: LocaleCode;
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  rules: readonly Rule[];
}

type RepairRangeChoice = DataRepairRange | "filtered";

interface ActiveRepairModels {
  auditModel: string | null;
  auditFallbackSlot: SlotName | null;
  stage1Model: string | null;
  stage2Model: string | null;
}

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

async function yieldToFirstPaint(): Promise<void> {
  await new Promise<void>((resolve) => {
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

export function DataRepairSection({ locale, emails, items, rules }: DataRepairSectionProps) {
  const uiState = useUiState();
  const viewport = uiState.viewportContext;
  const repairState = useDataRepairState();
  const jobState = useJobState();
  const cleanupRunning = useCleanupRunning();
  const governor = useRateGovernorState();
  const liveRepairScope = repairState.running || repairState.paused ? repairState.activeScope : null;
  const [range, setRange] = useState<RepairRangeChoice>(() => {
    if (liveRepairScope === null) return "7d";
    if (liveRepairScope.isFilteredSelection === true && (liveRepairScope.explicitEmailIds?.length ?? 0) > 0) return "filtered";
    return liveRepairScope.range;
  });
  const [accountId, setAccountId] = useState(() => liveRepairScope?.accountId ?? "");
  const [mode, setMode] = useState<DataRepairMode>(() =>
    (repairState.running || repairState.paused) && repairState.mode !== null ? repairState.mode : "smart_layered_audit");
  const [overwriteLocked, setOverwriteLocked] = useState(() => liveRepairScope?.overwriteManualLocks ?? false);
  const [bypassSoftCap, setBypassSoftCap] = useState(true);
  const [hasUndo, setHasUndo] = useState(false);
  const [undoNotice, setUndoNotice] = useState<string | null>(null);
  const [plan, setPlan] = useState<DataRepairPlan | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [tagReport, setTagReport] = useState<DirtyTagAuditReport | null>(null);
  const [tagBusy, setTagBusy] = useState(false);
  const [tagNotice, setTagNotice] = useState<string | null>(null);
  const [started, setStarted] = useState(() => repairState.running || repairState.paused);
  const [preparingBusy, setPreparingBusy] = useState(false);
  const [discardBusy, setDiscardBusy] = useState(false);
  const [runError, setRunError] = useState<string | null>(null);
  const [checkpoint, setCheckpoint] = useState<DataRepairCheckpointRecord | null>(null);
  const [currentPromptSignature, setCurrentPromptSignature] = useState<string | null>(null);
  const [activeModels, setActiveModels] = useState<ActiveRepairModels | null>(null);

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
    const itemsByEmail = new Map<string, ExtractedItem[]>();
    for (const item of items) {
      const bucket = itemsByEmail.get(item.emailId);
      if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
      else bucket.push(item);
    }
    return emails
      .filter((email) => matchesMailFilters(email, itemsByEmail.get(email.id) ?? [], filters, rules, undefined))
      .map((email) => email.id);
  }, [viewport.selected_email_id, hasActiveFilters, filters, emails, items, rules]);

  const savedFilteredIds = useMemo(
    () => (checkpoint?.scope.isFilteredSelection === true ? (checkpoint.scope.explicitEmailIds ?? []) : []),
    [checkpoint],
  );
  const effectiveFilteredIds = currentFilteredIds.length > 0 ? currentFilteredIds : savedFilteredIds;
  const effectiveFilteredKey = effectiveFilteredIds.join("|");
  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const email of emails) map.set(email.accountId, email.accountName);
    return [...map.entries()];
  }, [emails]);

  const running = repairState.running;
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const busy = running || preparingBusy || discardBusy;
  const otherJobRunning = jobState.running && jobState.jobKind !== "repair";
  const circuitPaused = (repairState.paused && repairState.pauseReason === "rate_limit_circuit")
    || (!running && checkpoint?.pauseReason === "rate_limit_circuit");

  useEffect(() => {
    let cancelled = false;
    void hydrateDataRepairCheckpoint(store)
      .then((record) => { if (!cancelled) setCheckpoint(record); })
      .catch(() => { if (!cancelled) setCheckpoint(null); });
    return () => { cancelled = true; };
  }, [refreshEpoch]);

  useEffect(() => {
    if (checkpoint === null) return;
    const scope = checkpoint.scope;
    if (scope.isFilteredSelection === true && (scope.explicitEmailIds?.length ?? 0) > 0) setRange("filtered");
    else setRange(scope.range);
    setAccountId(scope.accountId ?? "");
    setOverwriteLocked(scope.overwriteManualLocks);
    setMode(checkpoint.mode);
    if (checkpoint.bypassSoftCap !== undefined) setBypassSoftCap(checkpoint.bypassSoftCap);
  }, [checkpoint]);

  useEffect(() => {
    if (running) return;
    let cancelled = false;
    void store.getRepairCheckpoint()
      .then((record) => { if (!cancelled) setCheckpoint(record ?? null); })
      .catch(() => { if (!cancelled) setCheckpoint(null); });
    return () => { cancelled = true; };
  }, [running, repairState.paused, repairState.lastCompletedAt, refreshEpoch]);

  useEffect(() => {
    const scope = repairState.activeScope;
    if (scope !== null) {
      if (scope.isFilteredSelection === true && (scope.explicitEmailIds?.length ?? 0) > 0) setRange("filtered");
      else setRange(scope.range);
      setAccountId(scope.accountId ?? "");
      setOverwriteLocked(scope.overwriteManualLocks);
    }
    if (repairState.mode !== null) setMode(repairState.mode);
  }, [repairState.activeScope, repairState.mode]);

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const config = await store.getConfig(locale);
        const directives = await store.getPromptDirectives();
        const signature = computeRepairPromptSignature(config, directives, getEffectiveBootstrapGuidance(locale));
        if (!cancelled) setCurrentPromptSignature(signature);
      } catch {
        if (!cancelled) setCurrentPromptSignature(null);
      }
    })();
    return () => { cancelled = true; };
  }, [locale, checkpoint?.promptSignature, repairState.lastCompletedAt, refreshEpoch]);

  useEffect(() => {
    let cancelled = false;
    void resolveEffectiveRepairModels(store)
      .then((models) => { if (!cancelled) setActiveModels(models); })
      .catch(() => { if (!cancelled) setActiveModels(null); });
    return () => { cancelled = true; };
  }, [checkpoint?.promptSignature, repairState.lastCompletedAt, refreshEpoch]);

  useEffect(() => {
    if (running) return;
    let cancelled = false;
    if (range === "filtered" && effectiveFilteredIds.length === 0) {
      setPlan(null);
      setPlanBusy(false);
      return () => { cancelled = true; };
    }
    setPlanBusy(true);
    const scope: DataRepairScope = range === "filtered"
      ? {
        range: "all",
        accountId: accountId.length > 0 ? accountId : null,
        explicitEmailIds: effectiveFilteredIds,
        overwriteManualLocks: overwriteLocked,
      }
      : { range, accountId: accountId.length > 0 ? accountId : null, overwriteManualLocks: overwriteLocked };
    void planDataRepairCandidates(scope)
      .then((value) => { if (!cancelled) setPlan(value); })
      .catch(() => { if (!cancelled) setPlan(null); })
      .finally(() => { if (!cancelled) setPlanBusy(false); });
    return () => { cancelled = true; };
  }, [range, accountId, effectiveFilteredKey, emails.length, items.length, overwriteLocked, running, repairState.paused, repairState.lastCompletedAt, refreshEpoch]);

  useEffect(() => {
    let cancelled = false;
    void canUndoLastUiDataRepair()
      .then((value) => { if (!cancelled) setHasUndo(value); })
      .catch(() => { if (!cancelled) setHasUndo(false); });
    return () => { cancelled = true; };
  }, [repairState.lastCompletedAt, refreshEpoch]);

  useEffect(() => {
    if (running) return;
    let cancelled = false;
    void inspectAndCleanStoreTags(store, {
      dryRun: true,
      overridesMap: getOverridesSnapshot(),
      activeRuleNames: rules.map((rule) => rule.name),
    })
      .then((report) => { if (!cancelled) setTagReport(report); })
      .catch(() => { if (!cancelled) setTagReport(null); });
    return () => { cancelled = true; };
  }, [emails.length, items.length, rules, running, repairState.lastCompletedAt, repairState.paused, refreshEpoch]);

  const checkpointActive = checkpoint !== null && (checkpoint.pendingEmailIds.length > 0 || checkpoint.failedEmailIds.length > 0) && !running;
  const pausedResumeAvailable = !running && repairState.paused && repairState.remainingCount > 0;
  const resumePendingCount = checkpoint !== null
    ? checkpoint.pendingEmailIds.length + checkpoint.failedEmailIds.length
    : repairState.remainingCount;
  const liveTotals = running || (repairState.paused && (checkpointActive || pausedResumeAvailable));
  const candidates = plan === null ? 0 : plan.candidates.length;
  const displayCandidates = liveTotals && repairState.totalCandidates > 0 ? repairState.totalCandidates : candidates;
  const excludedIgnored = plan === null ? 0 : plan.excludedIgnoredCount;
  const excludedLocked = plan === null ? 0 : plan.excludedLockedCount;
  const includedLocked = plan === null ? 0 : plan.includedLockedCount;
  const activeTagCount = tagReport === null ? 0 : tagReport.activeTags.length;
  const abnormalTagCount = tagReport === null ? 0 : tagReport.removedTagCount + tagReport.orphanOverrideEmailIds.length;
  const total = liveTotals ? repairState.totalCandidates : candidates;
  const processed = Math.min(total, repairState.auditedCount + repairState.failedCount);
  const percent = total > 0 ? Math.min(100, Math.round((processed / total) * 100)) : 0;
  const fillWidth = total > 0 && processed > 0
    ? Math.max(2, Math.min(100, Number(((processed / total) * 100).toFixed(1))))
    : 0;
  const showProgress = started || running || repairState.lastCompletedAt !== null || repairState.paused
    || repairState.auditedCount > 0 || repairState.repairedCount > 0;
  const finalizingStage = running ? (repairState.finalizingStage ?? null) : null;
  const isFinalizing = finalizingStage !== null;
  const finalizingLabelKey = finalizingStageKey(finalizingStage);
  const effectiveError = runError ?? repairState.errorMessage
    ?? (checkpoint?.pauseReason === "fatal_error" ? (checkpoint.fatalErrorMessage ?? null) : null);
  const fatalErrorText = ((): string | null => {
    if (effectiveError === null) return null;
    const fatalPause = repairState.pauseReason === "fatal_error" || checkpoint?.pauseReason === "fatal_error";
    if (!fatalPause) return uiT(locale, "data.repairFailed", { reason: effectiveError });
    if (/\b(?:401|403)\b/.test(effectiveError)) return uiT(locale, "data.repairFatalAuth");
    if (/\b402\b/.test(effectiveError)) return uiT(locale, "data.repairFatalBilling");
    return uiT(locale, "data.repairFatalPaused", { reason: effectiveError });
  })();

  const checkpointScopeChanged = checkpoint !== null && (
    mode !== checkpoint.mode
    || (range === "filtered"
      ? checkpoint.scope.isFilteredSelection !== true
      : range !== checkpoint.scope.range)
    || (accountId.length > 0 ? accountId : "") !== (checkpoint.scope.accountId ?? "")
  );
  const checkpointPromptChanged = checkpoint !== null
    && currentPromptSignature !== null
    && currentPromptSignature !== checkpoint.promptSignature;
  const checkpointChanged = checkpointScopeChanged || checkpointPromptChanged;

  function buildScope(): DataRepairScope {
    if (range === "filtered") {
      return {
        range: "all",
        accountId: accountId.length > 0 ? accountId : null,
        explicitEmailIds: effectiveFilteredIds,
        overwriteManualLocks: overwriteLocked,
      };
    }
    return { range, accountId: accountId.length > 0 ? accountId : null, overwriteManualLocks: overwriteLocked };
  }

  async function refreshCheckpoint(): Promise<void> {
    const record = await store.getRepairCheckpoint();
    setCheckpoint(record ?? null);
  }

  async function handleStart(): Promise<void> {
    if (running || preparingBusy || discardBusy || candidates === 0) return;
    setPreparingBusy(true);
    setStarted(true);
    setRunError(null);
    setUndoNotice(null);
    try {
      await yieldToFirstPaint();
      const progress = await runDataRepairJob({
        mode,
        scope: buildScope(),
        bypassSoftCap,
        locale,
        precomputedPlan: plan ?? undefined,
      });
      if (progress.errorMessage !== null) setRunError(progress.errorMessage);
      setHasUndo(await canUndoLastUiDataRepair());
      await refreshCheckpoint();
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreparingBusy(false);
    }
  }

  async function handleResume(): Promise<void> {
    if (running || preparingBusy || discardBusy) return;
    setPreparingBusy(true);
    setStarted(true);
    setRunError(null);
    setUndoNotice(null);
    try {
      await yieldToFirstPaint();
      const progress = await resumeDataRepairJob({ bypassSoftCap, locale });
      if (progress.errorMessage !== null) setRunError(progress.errorMessage);
      setHasUndo(await canUndoLastUiDataRepair());
      await refreshCheckpoint();
    } catch (err) {
      setRunError(err instanceof Error ? err.message : String(err));
    } finally {
      setPreparingBusy(false);
    }
  }

  async function handleDiscard(): Promise<void> {
    if (running || discardBusy) return;
    setDiscardBusy(true);
    setCheckpoint(null);
    try {
      await yieldToFirstPaint();
      await discardDataRepairCheckpoint();
      await refreshCheckpoint();
      await forceRefreshWorkspace();
    } catch {
      setRunError(null);
    } finally {
      setDiscardBusy(false);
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
      await refreshCheckpoint();
      await forceRefreshWorkspace();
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
      await forceRefreshWorkspace();
    } catch {
      setTagNotice(uiT(locale, "data.repairTagsFailed"));
    } finally {
      setTagBusy(false);
    }
  }

  function configureModel(): void {
    uiActions.openSettingsTab("models");
  }

  const activeModelsText = activeModels !== null && activeModels.auditModel !== null
    ? uiT(locale, "data.repairActiveModels", {
      audit: activeModels.auditModel,
      stage2: activeModels.stage2Model ?? activeModels.auditModel,
    })
    : uiT(locale, "data.repairActiveModelsUnset");

  return (
    <section className={SECTION_CLASS}>
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.repairTitle")}</h2>
        <p className="mt-1 text-[11px] leading-5 ci-text-muted">{uiT(locale, "data.repairDesc")}</p>
        <p className="mt-1 text-[11px] leading-5 ci-text-muted" data-testid="data-repair-active-models">
          {activeModelsText}
        </p>
      </div>

      <div className="space-y-3 p-3">
        <p className="rounded border border-[var(--accent-border)] bg-[var(--accent-subtle-bg)] px-3 py-2 text-xs leading-5">
          {uiT(locale, "data.repairSafetyBanner")}
        </p>

        {circuitPaused ? (
          <p className="border border-[var(--ci-warn-border,var(--ci-border-default))] bg-[var(--ci-bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--ci-warn-text)]" data-testid="data-repair-circuit-paused">
            {uiT(locale, "data.repairCircuitPaused")}
          </p>
        ) : null}

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <span className={LABEL_CLASS}>{uiT(locale, "data.repairRangeLabel")}</span>
            <div className="ci-seg-group flex flex-wrap" role="group" aria-label={uiT(locale, "data.repairRangeLabel")}>
              {RANGE_OPTIONS.map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={range === option.id}
                  data-testid={"repair-range-" + option.id}
                  disabled={running}
                  onClick={() => setRange(option.id)}
                  className={"ci-seg-btn " + (range === option.id ? "ci-seg-btn-active" : "")}
                >
                  {uiT(locale, option.key)}
                </button>
              ))}
              {currentFilteredIds.length > 0 || savedFilteredIds.length > 0 ? (
                <button
                  type="button"
                  aria-pressed={range === "filtered"}
                  data-testid="repair-range-filtered"
                  disabled={running}
                  onClick={() => setRange("filtered")}
                  className={"ci-seg-btn " + (range === "filtered" ? "ci-seg-btn-active" : "")}
                >
                  {uiT(locale, "data.repairRangeFiltered", { count: effectiveFilteredIds.length })}
                </button>
              ) : null}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <label className="flex flex-wrap items-center gap-1">
              <span className={LABEL_CLASS}>{uiT(locale, "data.repairAccount")}</span>
              <select data-testid="repair-account-select" value={accountId} disabled={running} onChange={(event) => setAccountId(event.target.value)} className="ci-input px-1.5 py-1 text-xs">
                <option value="">{uiT(locale, "inbox.allAccounts")}</option>
                {accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <span className="ci-badge-neutral px-2 py-0.5 text-[11px]">{uiT(locale, "data.repairCandidates", { count: displayCandidates })}</span>
            {excludedIgnored > 0 || excludedLocked > 0 ? (
              <span className="ci-badge-warn px-2 py-0.5 text-[11px]">
                {uiT(locale, "data.repairExcluded", { ignored: excludedIgnored, locked: excludedLocked })}
              </span>
            ) : null}
            <button type="button" data-testid="repair-configure-model-btn" disabled={running} onClick={configureModel} className="ci-btn ci-btn-sm">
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
          <label className="flex items-start gap-2 rounded border border-[var(--ci-border-default)] px-2 py-2 text-[11px] ci-text-secondary">
            <input
              type="checkbox"
              data-testid="repair-bypass-soft-cap-checkbox"
              checked={bypassSoftCap}
              disabled={running}
              onChange={(event) => setBypassSoftCap(event.target.checked)}
              className="mt-0.5 h-4 w-4"
            />
            <span className="flex flex-col gap-0.5">
              <span className="font-medium">{uiT(locale, "data.repairBypassSoftCap")}</span>
              <span className="ci-text-muted">{uiT(locale, "data.repairBypassSoftCapHint")}</span>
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
                  disabled={running}
                  onClick={() => setMode(option.id)}
                  className={"rounded border p-3 text-left disabled:cursor-not-allowed disabled:opacity-55 " + tone}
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

        {checkpointActive || pausedResumeAvailable ? (
          <div className="space-y-2 rounded border border-[var(--accent-border)] bg-[var(--accent-subtle-bg)] px-3 py-2">
            {checkpoint !== null && checkpointActive && checkpointChanged ? (
              <p className="text-[11px] leading-5" data-testid="data-repair-checkpoint-changed">
                {uiT(locale, "data.repairCheckpointChanged")}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                data-testid="data-repair-resume-btn"
                onClick={() => { void handleResume(); }}
                className="ci-btn ci-btn-primary ci-btn-sm"
              >
                {uiT(locale, "data.repairResume", { count: resumePendingCount })}
              </button>
              {checkpoint !== null ? (
                <button
                  type="button"
                  data-testid="data-repair-discard-btn"
                  disabled={busy}
                  onClick={() => { void handleDiscard(); }}
                  className="ci-btn ci-btn-sm"
                >
                  {uiT(locale, "data.repairDiscard")}
                </button>
              ) : null}
            </div>
          </div>
        ) : null}

        <div className="rounded border border-[var(--ci-border-default)] px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {running ? (
                <button
                  type="button"
                  data-testid="data-repair-stop-btn"
                  disabled={isFinalizing}
                  onClick={stopDataRepairJob}
                  className="ci-btn ci-btn-danger ci-btn-sm disabled:cursor-not-allowed disabled:opacity-55"
                >
                  {uiT(locale, isFinalizing ? "status.finalizingButton" : "data.repairPause")}
                </button>
              ) : (
                <button
                  type="button"
                  data-testid="data-repair-start-btn"
                  disabled={candidates === 0 || cleanupRunning || otherJobRunning || planBusy || preparingBusy || discardBusy}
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
              {preparingBusy ? <span data-testid="data-repair-preparing" className="text-[11px] ci-text-muted">{uiT(locale, "data.repairPreparingSnapshot")}</span> : null}
              {discardBusy ? <span data-testid="data-repair-discarding" className="text-[11px] ci-text-muted">{uiT(locale, "data.repairDiscardingCheckpoint")}</span> : null}
              {!checkpointActive && displayCandidates === 0 && candidates === 0 && !planBusy && !running ? <span className="text-[11px] ci-text-muted">{uiT(locale, "data.repairNoCandidates")}</span> : null}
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
                aria-valuenow={processed}
                data-testid="data-repair-progress"
              >
                <div className="h-full bg-[var(--accent-primary)]" style={{ width: fillWidth + "%" }} />
              </div>
              <p className="text-[11px] tabular-nums ci-text-secondary" data-testid="data-repair-progress-fraction">
                {uiT(locale, "data.repairProgressFraction", { processed, total, percent })}
              </p>
              {isFinalizing && finalizingLabelKey !== null ? (
                <p className="flex items-center gap-1.5 text-[11px] font-medium text-[var(--ci-text-primary)]" data-testid="data-repair-finalizing-stage">
                  <Loader size={12} className="shrink-0 animate-spin" />
                  {uiT(locale, finalizingLabelKey)}
                </p>
              ) : null}
              {running ? (
                <p className="text-[11px] tabular-nums ci-text-muted" data-testid="data-repair-inflight-heartbeat">
                  {uiT(locale, "data.repairInflightHeartbeat", {
                    processed,
                    total,
                    auditing: repairState.inFlightAuditCount,
                    recleaning: repairState.inFlightRecleanCount,
                  })}
                </p>
              ) : null}
              {repairState.failedCount > 0 ? <p className="text-[11px] text-[var(--ci-danger-text)]">{uiT(locale, "data.repairFailedCount", { count: repairState.failedCount })}</p> : null}
              {repairState.paused && repairState.pauseReason !== null ? (
                <p className="text-[11px] ci-text-secondary" data-testid="data-repair-paused">
                  {uiT(locale, "data.repairPaused", { count: repairState.remainingCount })}
                </p>
              ) : null}
              {running && governor.coolingDown && governor.remainingSeconds > 0 ? (
                <p className="text-[11px] text-[var(--ci-warn-text)]" data-testid="data-repair-rate-cooldown">
                  {uiT(locale, "status.rateLimitCooldown", { seconds: governor.remainingSeconds })}
                </p>
              ) : null}
              {repairState.cancelled && !repairState.stoppedBySoftCap && repairState.pauseReason !== "fatal_error" ? <p className="text-[11px] ci-text-secondary">{uiT(locale, "data.repairStopped")}</p> : null}
              {repairState.stoppedBySoftCap ? <p className="text-[11px] text-[var(--ci-warn-text)]">{uiT(locale, "data.repairSoftCap")}</p> : null}
              {fatalErrorText !== null ? (
                <p className="text-[11px] text-[var(--ci-danger-text)]" data-testid="data-repair-error">{fatalErrorText}</p>
              ) : !running && repairState.lastCompletedAt !== null && !repairState.cancelled && !repairState.stoppedBySoftCap && !repairState.paused ? (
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
