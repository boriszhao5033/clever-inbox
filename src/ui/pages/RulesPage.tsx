import { useEffect, useMemo, useRef, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type Rule } from "../../index";
import { RuleEditorForm } from "../components/RuleEditorForm";
import { ActionUndoToast, ConfirmDeleteModal } from "../components/ActionFeedbackOverlay";
import { TagBadgeGroup } from "../components/TagBadgeGroup";
import {
  displayModeLabel,
  emailMatchesTag,
  EMPTY_MAIL_FILTERS,
  formatDateTime,
  matchesMailFilters,
  matchesTagQuery,
  priorityLabel,
  safeColor,
  type MailFilterState,
  type MergedMailRow,
} from "../components/ruleFormHelpers";
import { engine, formatCoreError, queries, store } from "../services/runtime";
import { useManualOverrides } from "../state/manualOverrideStore";
import { useMergedWorkspaceItems, useWorkspaceLiveData, useWorkspaceMetadataIndex, useWorkspaceRefreshEpoch, forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { uiActions } from "../state/uiStore";

export interface RulesPageProps {
  locale: LocaleCode;
}

const INPUT_CLASS = "ci-input px-1.5 py-1 text-xs";
const LABEL_CLASS = "text-[11px] text-[var(--ci-text-muted)]";
const BUTTON_CLASS = "ci-btn ci-btn-xs";
const PRIMARY_CLASS = "ci-btn ci-btn-primary ci-btn-sm";
const BADGE_CLASS = "ci-badge-neutral px-1.5 py-0.5 text-[10px]";
const SECTION_CLASS = "ci-card mt-4 overflow-hidden";
export const RULES_TAG_POOL_CHUNK_SIZE = 60;
export const RULES_PREVIEW_CHUNK_SIZE = 50;
const RULES_LOAD_GATE_MS = 200;

export function RulesPage({ locale }: RulesPageProps) {
  const workspace = useWorkspaceLiveData();
  const { itemsByEmail } = useMergedWorkspaceItems();
  const metadataIndex = useWorkspaceMetadataIndex();
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const snapshots = useLiveQuery(() => queries.listSnapshots(), [refreshEpoch]);
  const overrides = useManualOverrides();
  const [filters, setFilters] = useState<MailFilterState>(EMPTY_MAIL_FILTERS);
  const [editorRule, setEditorRule] = useState<Rule | null | undefined>(undefined);
  const [deleteTarget, setDeleteTarget] = useState<Rule | null>(null);
  const [ruleUndo, setRuleUndo] = useState<{ rule: Rule } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tagSearch, setTagSearch] = useState("");
  const [selectedTag, setSelectedTag] = useState("");
  const [tagLimit, setTagLimit] = useState(RULES_TAG_POOL_CHUNK_SIZE);
  const [previewLimit, setPreviewLimit] = useState(RULES_PREVIEW_CHUNK_SIZE);
  const tagPoolRef = useRef<HTMLDivElement | null>(null);
  const tagSentinelRef = useRef<HTMLDivElement | null>(null);
  const previewRef = useRef<HTMLDivElement | null>(null);
  const previewSentinelRef = useRef<HTMLDivElement | null>(null);
  const tagLoadGateRef = useRef(0);
  const previewLoadGateRef = useRef(0);
  const emails = workspace?.emails ?? [];
  const rules = workspace?.config?.rules ?? [];

  useEffect(() => {
    uiActions.setViewportContext({
      active_filters: {
        keyword: filters.keyword,
        sender: filters.sender,
        account: filters.account,
        category: filters.category,
        priority: filters.priority,
        includeIgnored: filters.includeIgnored,
        selectedTag: selectedTag.length > 0 ? selectedTag : null,
        searchQuery: null,
        ruleIds: null,
        priorities: null,
        dateFrom: null,
        dateTo: null,
        hasAttachments: null,
        onlyLocked: null,
      },
    });
  }, [filters, selectedTag]);

  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const email of emails) map.set(email.accountId, email.accountName);
    return [...map.entries()];
  }, [emails]);

  const rows = useMemo(() => {
    const result: MergedMailRow[] = [];
    for (const email of emails) {
      const merged = itemsByEmail.get(email.id) ?? [];
      if (!matchesMailFilters(email, merged, filters, rules, overrides[email.id]?.priority)) continue;
      if (!emailMatchesTag(email.id, selectedTag, metadataIndex.emailIdsByTag)) continue;
      result.push({ email, items: merged, title: merged[0]?.title ?? email.subject });
    }
    result.sort((left, right) => right.email.receivedAt - left.email.receivedAt);
    return result;
  }, [emails, itemsByEmail, overrides, filters, rules, selectedTag, metadataIndex]);
  const filteredTagPool = metadataIndex.tagPool.filter((entry) => matchesTagQuery(entry.tag, tagSearch));
  const visibleTags = filteredTagPool.slice(0, tagLimit);
  const visibleRows = rows.slice(0, previewLimit);
  const loadMoreTags = (): void => {
    const now = Date.now();
    if (now - tagLoadGateRef.current < RULES_LOAD_GATE_MS) return;
    tagLoadGateRef.current = now;
    setTagLimit((current) => (current >= filteredTagPool.length ? current : Math.min(current + RULES_TAG_POOL_CHUNK_SIZE, filteredTagPool.length)));
  };
  const loadMoreRows = (): void => {
    const now = Date.now();
    if (now - previewLoadGateRef.current < RULES_LOAD_GATE_MS) return;
    previewLoadGateRef.current = now;
    setPreviewLimit((current) => (current >= rows.length ? current : Math.min(current + RULES_PREVIEW_CHUNK_SIZE, rows.length)));
  };

  useEffect(() => { setTagLimit(RULES_TAG_POOL_CHUNK_SIZE); tagLoadGateRef.current = 0; }, [tagSearch]);
  useEffect(() => {
    if (selectedTag.length === 0) return;
    if (metadataIndex.emailIdsByTag.has(selectedTag)) return;
    setSelectedTag("");
  }, [selectedTag, metadataIndex]);
  useEffect(() => { setPreviewLimit(RULES_PREVIEW_CHUNK_SIZE); previewLoadGateRef.current = 0; }, [filters, selectedTag]);
  useEffect(() => {
    const sentinel = tagSentinelRef.current;
    if (sentinel === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreTags();
    }, { rootMargin: "0px 0px 200px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [filteredTagPool.length, tagLimit]);
  useEffect(() => {
    const sentinel = previewSentinelRef.current;
    if (sentinel === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMoreRows();
    }, { rootMargin: "0px 0px 200px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [rows.length, previewLimit]);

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
      await forceRefreshWorkspace();
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  async function rollback(snapshotId: number): Promise<void> {
    setError(null);
    try {
      await store.rollbackToSnapshot(snapshotId);
      await forceRefreshWorkspace();
      setNotice(uiT(locale, "rules.rolledBack"));
    } catch (err) {
      setError(formatCoreError(err, locale));
    }
  }

  function requestDeleteRule(rule: Rule): void {
    setRuleUndo(null);
    setDeleteTarget(rule);
  }

  async function confirmDeleteRule(): Promise<void> {
    if (deleteTarget === null) return;
    const target = deleteTarget;
    setDeleteTarget(null);
    await mutate(`Delete rule ${target.name}`, [{ op: "delete_rule", rule_id: target.id }]);
    setRuleUndo({ rule: target });
  }

  async function undoDeleteRule(): Promise<void> {
    if (ruleUndo === null) return;
    const target = ruleUndo.rule;
    await mutate(`Restore rule ${target.name}`, [{ op: "add_rule", rule: target }]);
    setRuleUndo(null);
  }
  function inspectInInbox(emailId: string): void {
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: emailId });
  }

  return (
    <main className="ci-canvas h-full overflow-y-auto ci-scroll px-4 py-4 text-[var(--ci-text-primary)] sm:px-6">
      <header className="flex flex-wrap items-baseline justify-between gap-2 border-b border-[var(--ci-border-default)] pb-3 dark:border-[var(--ci-border-default)]">
        <h1 className="text-base font-semibold tracking-tight">{uiT(locale, "nav.rules")}</h1>
        <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "rules.activeCount", { enabled: rules.filter((rule) => rule.enabled).length, total: rules.length })}</span>
      </header>
      {error === null ? null : <p className="mt-2 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{error}</p>}
      {notice === null ? null : <p className="mt-2 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{notice}</p>}

      <section className={SECTION_CLASS}>
        <div className="border-b border-[var(--ci-border-default)] px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-[var(--ci-border-default)]">{uiT(locale, "rules.filterTitle")}</div>
        <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2 lg:grid-cols-5">
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.keywordPlaceholder")}</span><input value={filters.keyword} onChange={(event) => updateFilters({ keyword: event.target.value })} placeholder={uiT(locale, "rules.keywordPlaceholder")} className={INPUT_CLASS} /></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.senderPlaceholder")}</span><input value={filters.sender} onChange={(event) => updateFilters({ sender: event.target.value })} placeholder={uiT(locale, "rules.senderPlaceholder")} className={INPUT_CLASS} /></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "inbox.allAccounts")}</span><select value={filters.account} onChange={(event) => updateFilters({ account: event.target.value })} className={INPUT_CLASS}><option value="">{uiT(locale, "inbox.allAccounts")}</option>{accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.allCategories")}</span><select value={filters.category} onChange={(event) => updateFilters({ category: event.target.value })} className={INPUT_CLASS}><option value="">{uiT(locale, "rules.allCategories")}</option><option value="__unmatched__">{uiT(locale, "inbox.unmatched")}</option>{rules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}</select></label>
          <label className="space-y-1"><span className={LABEL_CLASS}>{uiT(locale, "rules.allPriorities")}</span><select value={filters.priority} onChange={(event) => updateFilters({ priority: event.target.value })} className={INPUT_CLASS}><option value="">{uiT(locale, "rules.allPriorities")}</option><option value="high">{uiT(locale, "override.priorityHigh")}</option><option value="medium">{uiT(locale, "override.priorityMedium")}</option><option value="low">{uiT(locale, "override.priorityLow")}</option></select></label>
        </div>
        <div className="border-t border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <div className="flex flex-wrap items-center gap-2">
            <span className={LABEL_CLASS}>{uiT(locale, "rules.tagPoolTitle")}</span>
            <input
              data-testid="rules-tag-search-input"
              value={tagSearch}
              onChange={(event) => setTagSearch(event.target.value)}
              placeholder={uiT(locale, "rules.tagSearchPlaceholder")}
              className={`${INPUT_CLASS} min-w-0 flex-1`}
            />
            {selectedTag.length > 0 ? (
              <button type="button" className={BUTTON_CLASS} onClick={() => setSelectedTag("")}>{uiT(locale, "rules.clearTagFilter")}</button>
            ) : null}
          </div>
          <div
            ref={tagPoolRef}
            data-testid="rules-tag-pool"
            onScroll={(event) => {
              const element = event.currentTarget;
              if (element.scrollHeight - element.scrollTop - element.clientHeight <= 200) {
                loadMoreTags();
              }
            }}
            className="mt-1 flex max-h-28 flex-wrap gap-1 overflow-y-auto border border-[var(--ci-border-subtle)] p-1"
          >
            {visibleTags.length === 0 ? <p className="px-1 py-1 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "rules.emptyTagPool")}</p> : null}
            {visibleTags.map((entry) => (
              <button
                key={entry.tag}
                type="button"
                data-testid="rules-tag-capsule"
                aria-pressed={selectedTag === entry.tag}
                className={`${selectedTag === entry.tag ? "ci-badge-accent" : BADGE_CLASS} px-1.5 py-0.5 text-[10px]`}
                onClick={() => setSelectedTag((current) => current === entry.tag ? "" : entry.tag)}
              >
                {entry.tag} ({entry.count})
              </button>
            ))}
            {visibleTags.length < filteredTagPool.length ? <div ref={tagSentinelRef} data-testid="rules-tag-load-more-sentinel" className="h-px w-full" /> : null}
          </div>
          {visibleTags.length < filteredTagPool.length ? (
            <button
              type="button"
              data-testid="rules-tag-load-more-btn"
              className={`${BUTTON_CLASS} mt-1`}
              onClick={loadMoreTags}
            >
              {uiT(locale, "rules.loadMoreTags")}
            </button>
          ) : null}
        </div>
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]"><input type="checkbox" checked={filters.includeIgnored} onChange={(event) => updateFilters({ includeIgnored: event.target.checked })} />{uiT(locale, "rules.includeIgnored")}</label>
          <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "rules.matchedCount", { count: rows.length })}</span>
        </div>
        <div
          ref={previewRef}
          data-testid="rules-matched-scroll-container"
          onScroll={(event) => {
            const element = event.currentTarget;
            if (element.scrollHeight - element.scrollTop - element.clientHeight <= 200) {
              loadMoreRows();
            }
          }}
          className="max-h-[320px] divide-y divide-[var(--ci-border-subtle)] overflow-y-auto border-t border-[var(--ci-border-default)] dark:border-[var(--ci-border-default)]"
        >
          {rows.length === 0 ? <p className="px-3 py-3 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "inbox.emptyFiltered")}</p> : visibleRows.map((row) => (
            <div key={row.email.id} data-testid="rules-matched-mail-row" className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
              <div className="min-w-0 space-y-1">
                <p className="truncate text-xs font-medium">{row.title}</p>
                <TagBadgeGroup rules={rules} ruleIds={row.items.map((item) => item.ruleId)} extraTags={overrides[row.email.id]?.extraTags} locale={locale} />
                <p className="truncate text-[11px] text-[var(--ci-text-muted)]">{row.email.sender} · {formatDateTime(row.email.receivedAt, locale)}</p>
              </div>
              <button type="button" onClick={() => inspectInInbox(row.email.id)} className={BUTTON_CLASS}>{uiT(locale, "rules.inspectInInbox")}</button>
            </div>
          ))}
          {visibleRows.length < rows.length ? <div ref={previewSentinelRef} data-testid="rules-matched-load-more-sentinel" className="h-px w-full" /> : null}
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
          <span className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "rules.manageTitle")}</span>
          <button type="button" onClick={() => setEditorRule(null)} className={PRIMARY_CLASS}>{uiT(locale, "rules.newRule")}</button>
        </div>
        <div className="p-3">
          {editorRule !== undefined ? <RuleEditorForm locale={locale} rule={editorRule} onClose={() => setEditorRule(undefined)} /> : null}
          {rules.length === 0 ? <p className="mt-2 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "rules.emptyRules")}</p> : (
            <div className="mt-2 divide-y divide-[var(--ci-border-subtle)] border border-[var(--ci-border-default)]  dark:border-[var(--ci-border-default)]">
              {rules.map((rule) => (
                <div key={rule.id} className="space-y-2 p-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="h-3 w-3 shrink-0 border border-[var(--ci-border-default)]" style={{ backgroundColor: safeColor(rule.color) }} />
                    <span className="min-w-0 flex-1 truncate text-xs font-medium">{rule.name}</span>
                    <span className={BADGE_CLASS}>{priorityLabel(locale, rule.priority)}</span>
                    <span className={BADGE_CLASS}>{displayModeLabel(locale, rule.display_mode)}</span>
                    <span className={BADGE_CLASS}>{uiT(locale, "rules.fieldsHeading")}: {rule.custom_fields.length}</span>
                    <span data-testid={`rule-hit-count-${rule.id}`} className={BADGE_CLASS}>{uiT(locale, "rules.hitCount", { count: metadataIndex.ruleHitCounts.get(rule.id) ?? 0 })}</span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1">
                    <button type="button" onClick={() => void mutate(`Toggle rule ${rule.name}`, [{ op: "toggle_rule", rule_id: rule.id, enabled: !rule.enabled }])} className={BUTTON_CLASS}>{rule.enabled ? uiT(locale, "rules.disabled") : uiT(locale, "rules.enabled")}</button>
                    <button type="button" onClick={() => setEditorRule(rule)} className={BUTTON_CLASS}>{uiT(locale, "rules.editRule")}</button>
                    <button type="button" data-testid={`rule-delete-btn-${rule.id}`} onClick={() => requestDeleteRule(rule)} className={BUTTON_CLASS}>{uiT(locale, "rules.deleteRule")}</button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className={SECTION_CLASS}>
        <div className="border-b border-[var(--ci-border-default)] px-3 py-2 text-xs font-semibold uppercase tracking-wide dark:border-[var(--ci-border-default)]">{uiT(locale, "rules.historyTitle")}</div>
        <ul className="divide-y divide-[var(--ci-border-subtle)]">
          {(snapshots ?? []).slice(0, 10).map((snapshot) => {
            const id = snapshot.id;
            return id === undefined ? null : (
              <li key={id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2">
                <div className="min-w-0"><p className="text-[11px] text-[var(--ci-text-muted)]">{formatDateTime(snapshot.createdAt, locale)}</p><p className="truncate text-xs">{snapshot.patchSummary}</p></div>
                <button type="button" onClick={() => void rollback(id)} className={BUTTON_CLASS}>{uiT(locale, "rules.rollback")}</button>
              </li>
            );
          })}
        </ul>
      </section>
      {deleteTarget !== null ? (
        <ConfirmDeleteModal
          locale={locale}
          title={uiT(locale, "rules.deleteConfirmTitle")}
          countLabel={uiT(locale, "rules.deleteConfirmBody", { name: deleteTarget.name })}
          items={[deleteTarget.name]}
          safetyNote={uiT(locale, "rules.deleteSafety")}
          confirmLabel={uiT(locale, "rules.deleteConfirmAction")}
          cancelLabel={uiT(locale, "rules.cancelEdit")}
          testId="rules-delete-confirm"
          confirmBtnTestId="rules-confirm-delete-btn"
          cancelBtnTestId="rules-cancel-delete-btn"
          onConfirm={() => { void confirmDeleteRule(); }}
          onCancel={() => setDeleteTarget(null)}
        />
      ) : null}
      {ruleUndo !== null ? (
        <ActionUndoToast
          locale={locale}
          message={uiT(locale, "rules.deletedToast", { name: ruleUndo.rule.name })}
          undoLabel={uiT(locale, "rules.undoDelete")}
          onUndo={() => { void undoDeleteRule(); }}
          onDismiss={() => setRuleUndo(null)}
          testId="rules-undo-toast"
          undoBtnTestId="rules-undo-delete-btn"
          dismissBtnTestId="rules-dismiss-toast-btn"
        />
      ) : null}
    </main>
  );
}
