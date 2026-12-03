import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type Rule } from "../../index";
import { RuleEditorForm } from "../components/RuleEditorForm";
import { TagBadgeGroup } from "../components/TagBadgeGroup";
import {
  displayModeLabel,
  EMPTY_MAIL_FILTERS,
  formatDateTime,
  matchesMailFilters,
  priorityLabel,
  safeColor,
  type MailFilterState,
  type MergedMailRow,
} from "../components/ruleFormHelpers";
import { engine, formatCoreError, queries, store } from "../services/runtime";
import { mergeEmailItemsWithOverride, useManualOverrides } from "../state/manualOverrideStore";
import { uiActions } from "../state/uiStore";

export interface RulesPageProps {
  locale: LocaleCode;
}

const INPUT_CLASS =
  "rounded-sm border border-neutral-200 bg-white px-1.5 py-1 text-xs text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100";
const LABEL_CLASS = "text-[11px] text-neutral-500 dark:text-neutral-400";
const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const BADGE_CLASS = "border border-neutral-200 px-1.5 py-0.5 text-[10px] text-neutral-600 dark:border-neutral-800 dark:text-neutral-300";
const SECTION_CLASS = "mt-4 border border-neutral-200 dark:border-neutral-800";

export function RulesPage({ locale }: RulesPageProps) {
  const emailRows = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const itemRows = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []);
  const config = useLiveQuery(() => queries.getConfig(), []);
  const snapshots = useLiveQuery(() => queries.listSnapshots(), []);
  const overrides = useManualOverrides();
  const [filters, setFilters] = useState<MailFilterState>(EMPTY_MAIL_FILTERS);
  const [editorRule, setEditorRule] = useState<Rule | null | undefined>(undefined);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const emails = emailRows ?? [];
  const items = itemRows ?? [];
  const rules = config?.rules ?? [];

  useEffect(() => {
    uiActions.setViewportContext({
      active_filters: {
        keyword: filters.keyword,
        sender: filters.sender,
        account: filters.account,
        category: filters.category,
        priority: filters.priority,
        includeIgnored: filters.includeIgnored,
      },
    });
  }, [filters]);

  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const email of emails) map.set(email.accountId, email.accountName);
    return [...map.entries()];
  }, [emails]);

  const rows = useMemo(() => {
    const result: MergedMailRow[] = [];
    for (const email of emails) {
      const own = items.filter((item) => item.emailId === email.id);
      const merged = mergeEmailItemsWithOverride(email, own, overrides[email.id]);
      if (!matchesMailFilters(email, merged, filters, rules, overrides[email.id]?.priority)) continue;
      result.push({ email, items: merged, title: merged[0]?.title ?? email.subject });
    }
    result.sort((left, right) => right.email.receivedAt - left.email.receivedAt);
    return result;
  }, [emails, items, overrides, filters, rules]);

  function updateFilters(changes: Partial<MailFilterState>): void {
    setFilters((current) => ({ ...current, ...changes }));
  }

  async function mutate(summary: string, operations: readonly Record<string, unknown>[]): Promise<void> {
    setError(null);
    setNotice(null);
    try {
      const patch = { patch_version: 1, summary, operations };
      await queries.previewPatch(patch);
      await engine.applyPatch(patch);
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  async function rollback(snapshotId: number): Promise<void> {
    setError(null);
    try {
      await store.rollbackToSnapshot(snapshotId);
      setNotice(uiT(locale, "rules.rolledBack"));
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  function inspectInInbox(emailId: string): void {
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: emailId });
  }

  return (
    <main className="h-full overflow-y-auto bg-white px-4 py-4 text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100 sm:px-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-neutral-200 pb-3 dark:border-neutral-800">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.rules")}</h1>
        <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "rules.activeCount", { enabled: rules.filter((rule) => rule.enabled).length, total: rules.length })}</span>
      </header>
      {error === null ? null : <p className="mt-2 text-[11px] text-red-600 dark:text-red-400">{error}</p>}
      {notice === null ? null : <p className="mt-2 text-[11px] text-emerald-700 dark:text-emerald-400">{notice}</p>}

      <section className={SECTION_CLASS}>
        <div className="border-b border-neutral-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-neutral-800">{uiT(locale, "rules.filterTitle")}</div>
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.keywordPlaceholder")}</span><input value={filters.keyword} onChange={(event) => updateFilters({ keyword: event.target.value })} placeholder={uiT(locale, "rules.keywordPlaceholder")} className={INPUT_CLASS} /></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.senderPlaceholder")}</span><input value={filters.sender} onChange={(event) => updateFilters({ sender: event.target.value })} placeholder={uiT(locale, "rules.senderPlaceholder")} className={INPUT_CLASS} /></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "inbox.allAccounts")}</span><select value={filters.account} onChange={(event) => updateFilters({ account: event.target.value })} className={INPUT_CLASS}><option value="">{uiT(locale, "inbox.allAccounts")}</option>{accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.allCategories")}</span><select value={filters.category} onChange={(event) => updateFilters({ category: event.target.value })} className={INPUT_CLASS}><option value="">{uiT(locale, "rules.allCategories")}</option><option value="__unmatched__">{uiT(locale, "inbox.unmatched")}</option>{rules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.allPriorities")}</span><select value={filters.priority} onChange={(event) => updateFilters({ priority: event.target.value })} className={INPUT_CLASS}><option value="">{uiT(locale, "rules.allPriorities")}</option><option value="high">{uiT(locale, "override.priorityHigh")}</option><option value="medium">{uiT(locale, "override.priorityMedium")}</option><option value="low">{uiT(locale, "override.priorityLow")}</option></select></label>
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <label className="flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-300"><input type="checkbox" checked={filters.includeIgnored} onChange={(event) => updateFilters({ includeIgnored: event.target.checked })} />{uiT(locale, "rules.includeIgnored")}</label>
          <span className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "rules.matchedCount", { count: rows.length })}</span>
        </div>
        <div className="max-h-[320px] divide-y divide-neutral-200 overflow-y-auto border-t border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
          {rows.length === 0 ? <p className="px-3 py-3 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "inbox.emptyFiltered")}</p> : rows.map((row) => (
            <div key={row.email.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 space-y-1">
                <p className="truncate text-xs font-medium">{row.title}</p>
                <TagBadgeGroup rules={rules} ruleIds={row.items.map((item) => item.ruleId)} extraTags={overrides[row.email.id]?.extraTags} locale={locale} />
                <p className="truncate text-[11px] text-neutral-500 dark:text-neutral-400">{row.email.sender} · {formatDateTime(row.email.receivedAt, locale)}</p>
              </div>
              <button type="button" onClick={() => inspectInInbox(row.email.id)} className={BUTTON_CLASS}>{uiT(locale, "rules.inspectInInbox")}</button>
            </div>
          ))}
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
          <span className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "rules.manageTitle")}</span>
          <button type="button" onClick={() => setEditorRule(null)} className={PRIMARY_CLASS}>{uiT(locale, "rules.newRule")}</button>
        </div>
        <div className="p-3">
          {editorRule !== undefined ? <RuleEditorForm locale={locale} rule={editorRule} onClose={() => setEditorRule(undefined)} /> : null}
          {rules.length === 0 ? <p className="mt-2 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "rules.emptyRules")}</p> : (
            <div className="mt-2 divide-y divide-neutral-200 border border-neutral-200 dark:divide-neutral-800 dark:border-neutral-800">
              {rules.map((rule) => (
                <div key={rule.id} className="space-y-2 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-3 w-3 shrink-0 border border-neutral-300 dark:border-neutral-700" style={{ backgroundColor: safeColor(rule.color) }} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{rule.name}</span>
                    <span className={BADGE_CLASS}>{priorityLabel(locale, rule.priority)}</span>
                    <span className={BADGE_CLASS}>{displayModeLabel(locale, rule.display_mode)}</span>
                    <span className={BADGE_CLASS}>{uiT(locale, "rules.fieldsHeading")}: {rule.custom_fields.length}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button type="button" onClick={() => void mutate(`Toggle rule ${rule.name}`, [{ op: "toggle_rule", rule_id: rule.id, enabled: !rule.enabled }])} className={BUTTON_CLASS}>{rule.enabled ? uiT(locale, "rules.disabled") : uiT(locale, "rules.enabled")}</button>
                    <button type="button" onClick={() => setEditorRule(rule)} className={BUTTON_CLASS}>{uiT(locale, "rules.editRule")}</button>
                    <button type="button" onClick={() => void mutate(`Delete rule ${rule.name}`, [{ op: "delete_rule", rule_id: rule.id }])} className={BUTTON_CLASS}>{uiT(locale, "rules.deleteRule")}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className="border-b border-neutral-200 px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-neutral-800">{uiT(locale, "rules.historyTitle")}</div>
        <ul className="divide-y divide-neutral-200 dark:divide-neutral-800">
          {(snapshots ?? []).slice(0, 10).map((snapshot) => {
            const id = snapshot.id;
            return id === undefined ? null : (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0"><p className="text-[11px] text-neutral-500 dark:text-neutral-400">{formatDateTime(snapshot.createdAt, locale)}</p><p className="truncate text-xs">{snapshot.patchSummary}</p></div>
                <button type="button" onClick={() => void rollback(id)} className={BUTTON_CLASS}>{uiT(locale, "rules.rollback")}</button>
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}
