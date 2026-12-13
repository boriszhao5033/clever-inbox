import { useEffect, useMemo, useState, type ChangeEvent } from "react";
import {
  sanitizeSingleTag,
  uiT,
  type ExtractedItem,
  type LocaleCode,
  type Rule,
  type RulePriority,
  type StoredEmail,
} from "../../index";
import { formatCoreError } from "../services/runtime";
import {
  downloadTextFile,
  exportWorkspaceProfileJson,
  importWorkspaceProfileJson,
} from "../services/workspaceBackup";
import {
  ALL_CLEANUP_STAGES,
  countEmailsByStage,
  executeLocalCleanup,
  planLocalCleanup,
  type CleanupMode,
  type CleanupStage,
  type LocalCleanupFilter,
} from "../services/localCleanupEngine";
import { useManualOverrides } from "../state/manualOverrideStore";
import { LocalCleanupTombstoneDrawer } from "./LocalCleanupTombstoneDrawer";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";

export interface ArchiveAndBackupSectionProps {
  locale: LocaleCode;
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  rules: readonly Rule[];
}

const INPUT_CLASS = "ci-input px-1.5 py-1 text-[11px]";
const LABEL_CLASS = "text-[11px] text-[var(--ci-text-muted)]";
const BUTTON_CLASS = "ci-btn ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";
const DANGER_PRIMARY = "ci-btn ci-btn-danger ci-btn-md disabled:cursor-not-allowed disabled:opacity-50";
const SECTION_CLASS = "ci-card mt-4 overflow-hidden";
const DAY_MS = 86_400_000;
const PRIORITIES: readonly RulePriority[] = ["high", "medium", "low"];
const TIME_OPTIONS = [
  { value: "all", key: "data.cleanupTimeAny" },
  { value: "30", key: "data.cleanupTime30" },
  { value: "90", key: "data.cleanupTime90" },
  { value: "180", key: "data.cleanupTime180" },
  { value: "custom", key: "data.cleanupTimeCustom" },
] as const;
const STAGE_META = [
  { stage: "unprocessed", key: "data.cleanupStageUnprocessed" },
  { stage: "tier1_only", key: "data.cleanupStageScreened" },
  { stage: "failed", key: "data.cleanupStageFailed" },
  { stage: "tier2_done", key: "data.cleanupStageExtracted" },
] as const;

type TimeMode = (typeof TIME_OPTIONS)[number]["value"];

function priorityLabelKey(priority: RulePriority): "override.priorityHigh" | "override.priorityMedium" | "override.priorityLow" {
  if (priority === "high") return "override.priorityHigh";
  if (priority === "medium") return "override.priorityMedium";
  return "override.priorityLow";
}

export function ArchiveAndBackupSection({ locale, emails, items, rules }: ArchiveAndBackupSectionProps) {
  const [stages, setStages] = useState<CleanupStage[]>([...ALL_CLEANUP_STAGES]);
  const [selectedTags, setSelectedTags] = useState<string[]>([]);
  const [priorities, setPriorities] = useState<RulePriority[]>([]);
  const [accountId, setAccountId] = useState("");
  const [timeMode, setTimeMode] = useState<TimeMode>("all");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [keyword, setKeyword] = useState("");
  const [onlyIgnored, setOnlyIgnored] = useState(false);
  const [mode, setMode] = useState<CleanupMode>("hard_clear");
  const [backupBefore, setBackupBefore] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmedEmailIds, setConfirmedEmailIds] = useState<string[]>([]);
  const [confirmedItemCount, setConfirmedItemCount] = useState(0);
  const [running, setRunning] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);

  useEffect(() => {
    if (!confirmOpen || running) return;
    function handleKeyDown(event: KeyboardEvent): void {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopPropagation();
      setConfirmOpen(false);
    }
    window.addEventListener("keydown", handleKeyDown, true);
    return () => window.removeEventListener("keydown", handleKeyDown, true);
  }, [confirmOpen, running]);

  const overrides = useManualOverrides();
  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const email of emails) {
      if (email.accountId.length === 0 || map.has(email.accountId)) continue;
      map.set(email.accountId, email.accountName || email.accountId);
    }
    return [...map.entries()];
  }, [emails]);
  const tagOptions = useMemo(() => {
    const options: { value: string; label: string }[] = [];
    const seen = new Set<string>();
    for (const rule of rules) {
      if (seen.has(rule.id)) continue;
      seen.add(rule.id);
      options.push({ value: rule.id, label: rule.name });
    }
    const extraTags = new Set<string>();
    const addTag = (raw: unknown): void => {
      const tag = sanitizeSingleTag(raw);
      if (tag !== null) extraTags.add(tag);
    };
    const liveEmailIds = new Set(emails.map((email) => email.id));
    for (const item of items) {
      if (!liveEmailIds.has(item.emailId)) continue;
      const raw = item.ext["extra_tags"];
      if (!Array.isArray(raw)) continue;
      for (const entry of raw) addTag(entry);
    }
    for (const email of emails) {
      const tags = overrides[email.id]?.extraTags;
      if (!Array.isArray(tags)) continue;
      for (const entry of tags) addTag(entry);
    }
    for (const tag of [...extraTags].sort()) {
      const normalized = tag.toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      options.push({ value: tag, label: tag });
    }
    return options;
  }, [rules, items, emails, overrides]);
  const libraryCounts = useMemo(() => countEmailsByStage(emails), [emails]);
  const filter = useMemo<LocalCleanupFilter>(() => {
    let fromTs: number | undefined;
    let beforeTs: number | undefined;
    if (timeMode === "custom") {
      const parsedFrom = fromDate.length > 0 ? new Date(`${fromDate}T00:00:00`).getTime() : undefined;
      if (parsedFrom !== undefined && Number.isFinite(parsedFrom)) fromTs = parsedFrom;
      const parsedTo = toDate.length > 0 ? new Date(`${toDate}T23:59:59.999`).getTime() : undefined;
      if (parsedTo !== undefined && Number.isFinite(parsedTo)) beforeTs = parsedTo;
    } else if (timeMode !== "all") {
      const days = Number(timeMode);
      if (Number.isFinite(days) && days > 0) beforeTs = Date.now() - days * DAY_MS;
    }
    return {
      stages,
      tags: selectedTags.length > 0 ? selectedTags : undefined,
      priorities: priorities.length > 0 ? priorities : undefined,
      accountId: accountId.length > 0 ? accountId : undefined,
      fromTs,
      beforeTs,
      onlyIgnored: onlyIgnored ? true : undefined,
      keyword: keyword.trim().length > 0 ? keyword.trim() : undefined,
    };
  }, [stages, selectedTags, priorities, accountId, timeMode, fromDate, toDate, keyword, onlyIgnored]);
  const plan = useMemo(
    () => planLocalCleanup({ emails, items, config: { rules }, overrides, filter }),
    [emails, items, rules, overrides, filter],
  );
  const matchedCount = plan.matchedEmails.length;
  const invalidDateRange = filter.fromTs !== undefined && filter.beforeTs !== undefined && filter.fromTs > filter.beforeTs;

  function toggleStage(stage: CleanupStage, checked: boolean): void {
    setStages((current) => checked ? [...current, stage] : current.filter((entry) => entry !== stage));
  }
  function togglePriority(priority: RulePriority, checked: boolean): void {
    setPriorities((current) => checked ? [...current, priority] : current.filter((entry) => entry !== priority));
  }
  function toggleTag(value: string, checked: boolean): void {
    setSelectedTags((current) => checked ? [...current, value] : current.filter((entry) => entry !== value));
  }

  async function downloadFilteredBackup(): Promise<boolean> {
    const targetEmails = plan.matchedEmails;
    if (targetEmails.length === 0) {
      setError(uiT(locale, "inbox.emptyFiltered"));
      return false;
    }
    const targetIds = new Set(targetEmails.map((email) => email.id));
    const itemsByEmail = new Map<string, ExtractedItem[]>();
    for (const item of items) {
      if (!targetIds.has(item.emailId)) continue;
      const bucket = itemsByEmail.get(item.emailId);
      if (bucket === undefined) itemsByEmail.set(item.emailId, [item]);
      else bucket.push(item);
    }
    const payload = {
      format: "clever-inbox-local-backup",
      version: 1,
      exportedAt: new Date().toISOString(),
      emailCount: targetEmails.length,
      itemCount: [...itemsByEmail.values()].reduce((sum, bucket) => sum + bucket.length, 0),
      emails: targetEmails.map((email) => ({
        id: email.id,
        accountId: email.accountId,
        accountName: email.accountName,
        folderName: email.folderName,
        subject: email.subject,
        sender: email.sender,
        receivedAt: email.receivedAt,
        status: email.status,
        isIgnored: email.isIgnored,
        cleanMarkdown: email.cleanMarkdown,
        rawPlainText: email.rawPlainText,
        items: (itemsByEmail.get(email.id) ?? []).map((item) => ({
          id: item.id,
          ruleId: item.ruleId,
          title: item.title,
          summary: item.summary,
          reason: item.reason,
          importanceScore: item.importanceScore,
          deadline: item.deadline ?? null,
          actionUrl: item.actionUrl ?? null,
          fields: item.fields,
          isIgnored: item.isIgnored,
        })),
      })),
    };
    const stamp = new Date().toISOString().slice(0, 10);
    downloadTextFile(`clever-inbox-backup-${stamp}.json`, JSON.stringify(payload, null, 2), "application/json");
    return true;
  }

  async function quickBackup(): Promise<void> {
    setError(null);
    setMessage(null);
    try {
      if (await downloadFilteredBackup()) setMessage(uiT(locale, "data.cleanupBackupReady"));
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  function openConfirm(): void {
    if (matchedCount === 0 || running) return;
    setError(null);
    setMessage(null);
    setConfirmedEmailIds(plan.matchedEmailIds);
    setConfirmedItemCount(plan.matchedItemCount);
    setConfirmOpen(true);
  }

  async function confirmCleanup(): Promise<void> {
    if (running) return;
    setRunning(true);
    setError(null);
    setMessage(null);
    try {
      if (backupBefore && !(await downloadFilteredBackup())) return;
      const result = await executeLocalCleanup({ filter, mode, source: "manual", explicitEmailIds: confirmedEmailIds });
      setMessage(mode === "tombstone_clear"
        ? uiT(locale, "data.cleanupDoneBlock", { emails: result.deletedEmails, items: result.deletedItems, blocked: result.tombstonesWritten })
        : uiT(locale, "data.cleanupDone", { emails: result.deletedEmails, items: result.deletedItems }));
      setConfirmOpen(false);
      await forceRefreshWorkspace();
    } catch (err) {
      setError(formatCoreError(err, locale));
    } finally {
      setRunning(false);
    }
  }

  async function exportBackup(): Promise<void> {
    setBackupError(null);
    setBackupMessage(null);
    try {
      const json = await exportWorkspaceProfileJson();
      downloadTextFile("clever-inbox-workspace.json", json, "application/json");
      setBackupMessage(uiT(locale, "data.backupSuccess"));
    } catch (err) {
      setBackupError(formatCoreError(err, locale));
    }
  }

  async function importBackup(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    setBackupError(null);
    setBackupMessage(null);
    try {
      const text = await file.text();
      await importWorkspaceProfileJson(text);
      await forceRefreshWorkspace();
      setBackupMessage(uiT(locale, "data.backupSuccess"));
    } catch {
      setBackupError(uiT(locale, "data.backupInvalid"));
    }
    input.value = "";
  }

  return (
    <div>
      <section className={SECTION_CLASS}>
        <div className="border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-3 py-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.localCleanupTitle")}</h2>
          <p className="mt-1 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.localCleanupDesc")}</p>
        </div>
        <div className="border-b border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-3 py-2 text-[11px] font-medium text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]">
          {uiT(locale, "data.cleanupSafetyBanner")}
        </div>

        <div className="border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold">{uiT(locale, "data.cleanupStagesTitle")}</span>
            <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupLibraryTotal", { count: libraryCounts.total })}</span>
            <div className="flex flex-wrap items-center gap-1">
              <button type="button" onClick={() => setStages([...ALL_CLEANUP_STAGES])} className={BUTTON_CLASS}>{uiT(locale, "data.cleanupSelectAllStages")}</button>
              <button type="button" onClick={() => setStages([])} className={BUTTON_CLASS}>{uiT(locale, "data.cleanupClearStages")}</button>
            </div>
          </div>
          <div className="mt-2 grid grid-cols-1 gap-1 sm:grid-cols-2">
            {STAGE_META.map((entry) => (
              <label key={entry.stage} className="flex items-center justify-between gap-2 text-[11px] text-[var(--ci-text-secondary)]">
                <span className="flex items-center gap-1">
                  <input type="checkbox" checked={stages.includes(entry.stage)} onChange={(event) => toggleStage(entry.stage, event.target.checked)} />
                  {uiT(locale, entry.key)}
                </span>
                <span className="text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupStageCount", { count: libraryCounts[entry.stage] })}</span>
              </label>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 border-b border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)] lg:grid-cols-2">
          <div className="space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold">{uiT(locale, "data.cleanupTagsTitle")}</span>
              <button type="button" onClick={() => setSelectedTags([])} className={BUTTON_CLASS}>{uiT(locale, "data.cleanupClearTags")}</button>
            </div>
            <div className="max-h-40 overflow-y-auto border border-[var(--ci-border-default)] p-1 dark:border-[var(--ci-border-default)]">
              <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
                <input type="checkbox" checked={selectedTags.includes("__untagged__")} onChange={(event) => toggleTag("__untagged__", event.target.checked)} />
                {uiT(locale, "data.cleanupNoTags")}
              </label>
              {tagOptions.length === 0 ? null : tagOptions.map((option) => (
                <label key={option.value} className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
                  <input type="checkbox" checked={selectedTags.includes(option.value)} onChange={(event) => toggleTag(option.value, event.target.checked)} />
                  <span className="truncate">{option.label}</span>
                </label>
              ))}
            </div>
            <p className="text-[10px] text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupTagsHint")}</p>
          </div>
          <div className="space-y-1">
            <span className="text-xs font-semibold">{uiT(locale, "data.cleanupPriorityTitle")}</span>
            <div className="flex flex-wrap gap-3 text-[11px] text-[var(--ci-text-secondary)]">
              {PRIORITIES.map((priority) => (
                <label key={priority} className="flex items-center gap-1">
                  <input type="checkbox" checked={priorities.includes(priority)} onChange={(event) => togglePriority(priority, event.target.checked)} />
                  {uiT(locale, priorityLabelKey(priority))}
                </label>
              ))}
            </div>
            <p className="text-[10px] text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupPriorityHint")}</p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 border-b border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)] sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1">
            <span className={LABEL_CLASS}>{uiT(locale, "data.cleanupAccountLabel")}</span>
            <select value={accountId} onChange={(event) => setAccountId(event.target.value)} className={INPUT_CLASS}>
              <option value="">{uiT(locale, "inbox.allAccounts")}</option>
              {accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
          </label>
          <label className="space-y-1">
            <span className={LABEL_CLASS}>{uiT(locale, "data.cleanupTimeLabel")}</span>
            <select value={timeMode} onChange={(event) => setTimeMode(event.target.value as TimeMode)} className={INPUT_CLASS}>
              {TIME_OPTIONS.map((option) => <option key={option.value} value={option.value}>{uiT(locale, option.key)}</option>)}
            </select>
          </label>
          {timeMode === "custom" ? (
            <label className="space-y-1">
              <span className={LABEL_CLASS}>{uiT(locale, "data.fromDate")}</span>
              <input type="date" value={fromDate} onChange={(event) => setFromDate(event.target.value)} className={INPUT_CLASS} />
            </label>
          ) : <div />}
          {timeMode === "custom" ? (
            <label className="space-y-1">
              <span className={LABEL_CLASS}>{uiT(locale, "data.toDate")}</span>
              <input type="date" value={toDate} onChange={(event) => setToDate(event.target.value)} className={INPUT_CLASS} />
            </label>
          ) : <div />}
          <label className="space-y-1 sm:col-span-2">
            <span className={LABEL_CLASS}>{uiT(locale, "data.cleanupKeywordLabel")}</span>
            <input value={keyword} onChange={(event) => setKeyword(event.target.value)} placeholder={uiT(locale, "data.cleanupKeywordPlaceholder")} className={INPUT_CLASS} />
          </label>
          <label className="flex items-center gap-1 self-end text-[11px] text-[var(--ci-text-secondary)]">
            <input type="checkbox" checked={onlyIgnored} onChange={(event) => setOnlyIgnored(event.target.checked)} />
            {uiT(locale, "data.cleanupOnlyIgnored")}
          </label>
        </div>
        {invalidDateRange ? (
          <p className="px-3 pb-2 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{uiT(locale, "data.cleanupDateRangeInvalid")}</p>
        ) : null}

        <div className="border-b border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)]">
          <span className="text-xs font-semibold">{uiT(locale, "data.cleanupModeTitle")}</span>
          <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
            <label className={`cursor-pointer border p-2 text-[11px] ${mode === "hard_clear" ? "border-[var(--ci-border-default)]" : "border-[var(--ci-border-default)]"}`}>
              <span className="flex items-center gap-1 font-medium">
                <input type="radio" name="cleanup-mode" checked={mode === "hard_clear"} onChange={() => setMode("hard_clear")} />
                {uiT(locale, "data.cleanupModeHard")}
              </span>
              <span className="mt-1 block text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupModeHardDesc")}</span>
            </label>
            <label className={`cursor-pointer border p-2 text-[11px] ${mode === "tombstone_clear" ? "border-[var(--ci-border-default)]" : "border-[var(--ci-border-default)]"}`}>
              <span className="flex items-center gap-1 font-medium">
                <input type="radio" name="cleanup-mode" checked={mode === "tombstone_clear"} onChange={() => setMode("tombstone_clear")} />
                {uiT(locale, "data.cleanupModeBlock")}
              </span>
              <span className="mt-1 block text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupModeBlockDesc")}</span>
            </label>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
              <input type="checkbox" checked={backupBefore} onChange={(event) => setBackupBefore(event.target.checked)} />
              {uiT(locale, "data.cleanupBackupBefore")}
            </label>
            <button type="button" onClick={() => void quickBackup()} className={BUTTON_CLASS}>{uiT(locale, "data.cleanupBackupNow")}</button>
          </div>
          <button type="button" onClick={openConfirm} disabled={matchedCount === 0 || running} className={DANGER_PRIMARY}>
            {uiT(locale, "data.cleanupMainButton", { count: matchedCount })}
          </button>
        </div>
        {matchedCount === 0 ? (
          <p className="px-3 pb-2 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupNoMatches")}</p>
        ) : null}
        {error === null ? null : <p className="px-3 pb-2 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{error}</p>}
        {message === null ? null : <p className="px-3 pb-2 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{message}</p>}
      </section>

      <LocalCleanupTombstoneDrawer locale={locale} />

      <section className={SECTION_CLASS}>
        <div className="border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-3 py-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.backupTitle")}</h2>
          <p className="mt-1 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.backupDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 p-3">
          <button type="button" onClick={() => void exportBackup()} className={BUTTON_CLASS}>{uiT(locale, "data.backupExport")}</button>
          <label className={`cursor-pointer ${BUTTON_CLASS}`}>
            {uiT(locale, "data.backupImport")}
            <input type="file" accept=".json,application/json" onChange={(event) => void importBackup(event)} className="hidden" />
          </label>
        </div>
        {backupError === null ? null : <p className="px-3 pb-2 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{backupError}</p>}
        {backupMessage === null ? null : <p className="px-3 pb-2 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{backupMessage}</p>}
      </section>

      {confirmOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-[rgba(0,0,0,0.45)] p-4" role="dialog" aria-modal="true" aria-labelledby="cleanup-confirm-title">
          <div className="w-full max-w-lg rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] p-4 text-[var(--ci-text-primary)] shadow-lg dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
            <h3 id="cleanup-confirm-title" className="text-sm font-semibold">{uiT(locale, "data.cleanupConfirmTitle")}</h3>
            <p className="mt-2 text-xs font-medium">{uiT(locale, "data.cleanupConfirmCounts", { emails: confirmedEmailIds.length, items: confirmedItemCount })}</p>
            <div className="mt-2 text-[11px]">
              <span className="font-medium">{uiT(locale, "data.cleanupConfirmStages")}</span>
              <ul className="mt-1 grid grid-cols-1 gap-1 sm:grid-cols-2">
                {STAGE_META.map((entry) => (
                  <li key={entry.stage} className="flex items-center justify-between gap-2">
                    <span>{uiT(locale, entry.key)}</span>
                    <span className="text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupStageCount", { count: plan.stageCounts[entry.stage] })}</span>
                  </li>
                ))}
              </ul>
            </div>
            <div className="mt-2 border border-[var(--ci-border-default)] p-2 text-[11px] dark:border-[var(--ci-border-default)]">
              <p className="font-medium">{uiT(locale, mode === "tombstone_clear" ? "data.cleanupModeBlock" : "data.cleanupModeHard")}</p>
              <p className="mt-1 text-[var(--ci-text-muted)]">{uiT(locale, mode === "tombstone_clear" ? "data.cleanupModeBlockDesc" : "data.cleanupModeHardDesc")}</p>
            </div>
            <p className="mt-2 border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]">
              {uiT(locale, "data.cleanupConfirmSafety")}
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-end gap-2">
              <button type="button" onClick={() => setConfirmOpen(false)} disabled={running} className={BUTTON_CLASS}>{uiT(locale, "data.cleanupCancel")}</button>
              <button type="button" onClick={() => void confirmCleanup()} disabled={running || confirmedEmailIds.length === 0} className={DANGER_PRIMARY}>{uiT(locale, "data.cleanupConfirmExecute")}</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}