import { useState, type ChangeEvent } from "react";
import {
  uiT,
  type ExtractedItem,
  type LocaleCode,
  type PurgeFilter,
  type ReportFilters,
  type Rule,
  type RulePriority,
  type StoredEmail,
} from "../../index";
import { engine, formatCoreError, store } from "../services/runtime";
import {
  downloadTextFile,
  exportWorkspaceProfileJson,
  importWorkspaceProfileJson,
} from "../services/workspaceBackup";

export interface ArchiveAndBackupSectionProps {
  locale: LocaleCode;
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  rules: readonly Rule[];
}

const INPUT_CLASS =
  "rounded-sm border border-neutral-200 bg-white px-1.5 py-1 text-xs text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100";
const LABEL_CLASS = "text-[11px] text-neutral-500 dark:text-neutral-400";
const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const SECTION_CLASS = "mt-4 border border-neutral-200 dark:border-neutral-800";
const AGE_OPTIONS = [
  { value: "all", key: "data.purgeAgeAll", days: 0 },
  { value: "30", key: "data.purgeAge30", days: 30 },
  { value: "90", key: "data.purgeAge90", days: 90 },
  { value: "180", key: "data.purgeAge180", days: 180 },
] as const;
const PRIORITIES: readonly RulePriority[] = ["low", "medium", "high"];

function computePurgePreview(
  emails: readonly StoredEmail[],
  items: readonly ExtractedItem[],
  filter: PurgeFilter,
  rules: readonly Rule[],
): { emails: number; items: number } {
  const before = filter.beforeTs;
  const isBefore = (timestamp: number): boolean => before === undefined || timestamp < before;
  const ruleIds = filter.ruleIds;
  const hasRules = ruleIds !== undefined && ruleIds.length > 0;
  const priorities = filter.priorities;
  const hasPriorities = priorities !== undefined && priorities.length > 0;
  const onlyIgnored = filter.onlyIgnored === true;
  const emailMap = new Map(emails.map((email) => [email.id, email] as const));
  if (!hasRules && !hasPriorities) {
    const targeted = emails.filter((email) => isBefore(email.receivedAt) && (!onlyIgnored || email.isIgnored));
    const targetedIds = new Set(targeted.map((email) => email.id));
    const targetedItems = items.filter((item) => targetedIds.has(item.emailId)).length;
    const orphanIgnored = onlyIgnored
      ? items.filter((item) => item.isIgnored && isBefore(item.receivedAt) && !targetedIds.has(item.emailId)).length
      : 0;
    return { emails: targeted.length, items: targetedItems + orphanIgnored };
  }
  const priorityIds = new Set<string>();
  if (hasPriorities) {
    for (const rule of rules) if (priorities?.includes(rule.priority) === true) priorityIds.add(rule.id);
  }
  const matched = items.filter((item) => {
    if (!isBefore(item.receivedAt)) return false;
    if (hasRules && ruleIds?.includes(item.ruleId) !== true) return false;
    if (hasPriorities && (item.ruleId === null || !priorityIds.has(item.ruleId))) return false;
    const email = emailMap.get(item.emailId);
    if (onlyIgnored && item.isIgnored !== true && email?.isIgnored !== true) return false;
    return true;
  });
  const matchedIds = new Set(matched.map((item) => item.id));
  const affected = new Set<string>();
  for (const item of matched) {
    if (items.some((other) => other.emailId === item.emailId && !matchedIds.has(other.id))) continue;
    const email = emailMap.get(item.emailId);
    if (email === undefined || !isBefore(email.receivedAt)) continue;
    if (onlyIgnored && !email.isIgnored) continue;
    affected.add(email.id);
  }
  return { emails: affected.size, items: matched.length };
}

export function ArchiveAndBackupSection({ locale, emails, items, rules }: ArchiveAndBackupSectionProps) {
  const [age, setAge] = useState("all");
  const [priorities, setPriorities] = useState<RulePriority[]>([]);
  const [ruleChoice, setRuleChoice] = useState("");
  const [onlyIgnored, setOnlyIgnored] = useState(false);
  const [archivedReady, setArchivedReady] = useState(false);
  const [directConfirm, setDirectConfirm] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const days = AGE_OPTIONS.find((option) => option.value === age)?.days ?? 0;
  const ruleIds = ruleChoice.length === 0 ? undefined : ruleChoice === "__unmatched__" ? [null] : [ruleChoice];
  const purgeFilter: PurgeFilter = {
    beforeTs: days > 0 ? Date.now() - days * 86400000 : undefined,
    ruleIds,
    priorities: priorities.length > 0 ? priorities : undefined,
    onlyIgnored: onlyIgnored ? true : undefined,
  };
  const hasFilter = purgeFilter.beforeTs !== undefined || ruleIds !== undefined || priorities.length > 0 || onlyIgnored;
  const preview = computePurgePreview(emails, items, purgeFilter, rules);

  function togglePriority(priority: RulePriority, checked: boolean): void {
    setPriorities((current) => (checked ? [...current, priority] : current.filter((item) => item !== priority)));
  }

  async function archive(): Promise<void> {
    setError(null);
    setMessage(null);
    try {
      const filters: ReportFilters = {};
      const namedRuleIds = purgeFilter.ruleIds?.filter((id): id is string => id !== null);
      if (namedRuleIds !== undefined && namedRuleIds.length > 0) filters.ruleIds = namedRuleIds;
      const timeScope = purgeFilter.beforeTs === undefined ? undefined : { mode: "date_range" as const, fromTs: 0, toTs: purgeFilter.beforeTs };
      let result = await engine.exportData({ kind: "llm_knowledge_bundle", filters, timeScope });
      if (result.recordCount === 0) result = await engine.exportData({ kind: "cleaned_md", filters, timeScope });
      if (result.recordCount === 0) {
        setError(formatCoreError(new Error(uiT(locale, "inbox.emptyFiltered")), locale));
        return;
      }
      downloadTextFile(result.filename, result.content, result.mimeType);
      setArchivedReady(true);
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  async function purge(): Promise<void> {
    if (!hasFilter) return;
    setError(null);
    setMessage(null);
    try {
      const result = await store.purgeByFilter(purgeFilter);
      setMessage(uiT(locale, "data.purgeDone", { emails: result.deletedEmails, items: result.deletedItems }));
      setArchivedReady(false);
      setDirectConfirm(false);
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  async function exportBackup(): Promise<void> {
    setError(null);
    try {
      const json = await exportWorkspaceProfileJson();
      downloadTextFile("clever-inbox-workspace.json", json, "application/json");
      setMessage(uiT(locale, "data.backupSuccess"));
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  async function importBackup(event: ChangeEvent<HTMLInputElement>): Promise<void> {
    const input = event.currentTarget;
    const file = input.files?.[0];
    if (file === undefined) return;
    setError(null);
    setMessage(null);
    try {
      const text = await file.text();
      await importWorkspaceProfileJson(text);
      setMessage(uiT(locale, "data.backupSuccess"));
    } catch {
      setError(uiT(locale, "data.backupInvalid"));
    }
    input.value = "";
  }

  return (
    <div>
      <section className={SECTION_CLASS}>
        <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.purgeTitle")}</h2>
          <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "data.purgeDesc")}</p>
        </div>
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "data.purgeAgeLabel")}</span><select value={age} onChange={(event) => setAge(event.target.value)} className={INPUT_CLASS}>{AGE_OPTIONS.map((option) => <option key={option.value} value={option.value}>{uiT(locale, option.key)}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.allCategories")}</span><select value={ruleChoice} onChange={(event) => setRuleChoice(event.target.value)} className={INPUT_CLASS}><option value="">{uiT(locale, "rules.allCategories")}</option><option value="__unmatched__">{uiT(locale, "inbox.unmatched")}</option>{rules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}</select></label>
          <div className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "override.priority")}</span><div className="flex flex-wrap gap-2 text-[11px] text-neutral-600 dark:text-neutral-300">{PRIORITIES.map((priority) => <label key={priority} className="flex items-center gap-1"><input type="checkbox" checked={priorities.includes(priority)} onChange={(event) => togglePriority(priority, event.target.checked)} />{uiT(locale, priority === "high" ? "override.priorityHigh" : priority === "medium" ? "override.priorityMedium" : "override.priorityLow")}</label>)}</div></div>
          <label className="flex items-center gap-1 self-end text-[11px] text-neutral-600 dark:text-neutral-300"><input type="checkbox" checked={onlyIgnored} onChange={(event) => setOnlyIgnored(event.target.checked)} />{uiT(locale, "data.purgeOnlyIgnored")}</label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "data.purgePreview", { emails: preview.emails, items: preview.items })}</span>
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" onClick={() => void archive()} disabled={!hasFilter} className={BUTTON_CLASS}>{uiT(locale, "data.archiveStep1")}</button>
            <label className="flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-300"><input type="checkbox" checked={directConfirm} onChange={(event) => setDirectConfirm(event.target.checked)} />{uiT(locale, "data.archiveStep2")}</label>
            <button type="button" onClick={() => void purge()} disabled={!hasFilter || (!archivedReady && !directConfirm)} className={BUTTON_CLASS}>{uiT(locale, "data.archiveStep2")}</button>
          </div>
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "data.backupTitle")}</h2>
          <p className="mt-1 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "data.backupDesc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 p-3">
          <button type="button" onClick={() => void exportBackup()} className={BUTTON_CLASS}>{uiT(locale, "data.backupExport")}</button>
          <label className={`cursor-pointer ${BUTTON_CLASS}`}>
            {uiT(locale, "data.backupImport")}
            <input type="file" accept=".json,application/json" onChange={(event) => void importBackup(event)} className="hidden" />
          </label>
        </div>
        {error === null ? null : <p className="px-3 pb-2 text-[11px] text-red-600 dark:text-red-400">{error}</p>}
        {message === null ? null : <p className="px-3 pb-2 text-[11px] text-emerald-700 dark:text-emerald-400">{message}</p>}
      </section>
    </div>
  );
}
