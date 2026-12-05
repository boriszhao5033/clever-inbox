import { useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode } from "../../index";
import { queries, useCleanupRunning, useJobState } from "../services/runtime";
import {
  clearAllTombstoneRecords,
  filterTombstoneRecords,
  removeTombstoneRecords,
} from "../services/localCleanupEngine";

export interface LocalCleanupTombstoneDrawerProps {
  locale: LocaleCode;
}

const INPUT_CLASS =
  "w-full rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-1.5 py-1 text-[11px] text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]";
const BUTTON_CLASS =
  "rounded-sm border border-[var(--ci-border-default)] px-2 py-1 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const DANGER_BUTTON =
  "rounded-sm border border-[var(--ci-danger-border)] px-2 py-1 text-[11px] text-[var(--ci-danger-text)] hover:bg-[var(--ci-danger-bg)] disabled:cursor-not-allowed disabled:opacity-50 text-[var(--ci-danger-text)] ";

export function LocalCleanupTombstoneDrawer({ locale }: LocalCleanupTombstoneDrawerProps) {
  const records = useLiveQuery(() => queries.listTombstones(), []);
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState("");
  const [keyword, setKeyword] = useState("");
  const [limit, setLimit] = useState(100);
  const [confirmClear, setConfirmClear] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const jobState = useJobState();
  const cleanupRunning = useCleanupRunning();
  const locked = jobState.running || cleanupRunning;

  const list = records ?? [];
  const accounts = useMemo(() => {
    const map = new Map<string, string>();
    for (const record of list) {
      if (record.accountId.length === 0 || map.has(record.accountId)) continue;
      map.set(record.accountId, record.accountName ?? record.accountId);
    }
    return [...map.entries()];
  }, [list]);
  const hasFilter = accountId.length > 0 || keyword.trim().length > 0;
  const matched = useMemo(
    () => filterTombstoneRecords(list, {
      accountId: accountId.length > 0 ? accountId : undefined,
      keyword: keyword.trim().length > 0 ? keyword.trim() : undefined,
    }),
    [list, accountId, keyword],
  );
  const shown = matched.slice(0, limit);
  const canShowMore = matched.length > shown.length;

  async function removeRecords(emailIds: readonly string[]): Promise<void> {
    if (busy || locked || emailIds.length === 0) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      const removed = await removeTombstoneRecords(emailIds);
      setMessage(uiT(locale, "data.blockedRemoved", { count: removed }));
    } catch {
      setError(uiT(locale, "status.error"));
    } finally {
      setBusy(false);
    }
  }

  async function clearAll(): Promise<void> {
    if (busy || locked) return;
    setBusy(true);
    setMessage(null);
    setError(null);
    try {
      await clearAllTombstoneRecords();
      setConfirmClear(false);
      setMessage(uiT(locale, "data.blockedCleared"));
    } catch {
      setError(uiT(locale, "status.error"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="mt-4 border border-[var(--ci-border-default)]">
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span className="text-xs font-semibold">{uiT(locale, "data.blockedPanelTitle", { count: list.length })}</span>
        <span className="text-[11px] text-[var(--ci-text-muted)]">
          {uiT(locale, open ? "data.blockedCollapse" : "data.blockedExpand")}
        </span>
      </button>
      {open ? (
        <div className="border-t border-[var(--ci-border-default)]">
          <div className="grid grid-cols-1 gap-2 p-3 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupAccountLabel")}</span>
              <select
                value={accountId}
                onChange={(event) => { setAccountId(event.target.value); setLimit(100); }}
                className={INPUT_CLASS}
              >
                <option value="">{uiT(locale, "inbox.allAccounts")}</option>
                {accounts.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label className="space-y-1">
              <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.cleanupKeywordLabel")}</span>
              <input
                value={keyword}
                onChange={(event) => { setKeyword(event.target.value); setLimit(100); }}
                placeholder={uiT(locale, "data.blockedKeywordPlaceholder")}
                className={INPUT_CLASS}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
            <span className="text-[11px] text-[var(--ci-text-muted)]">
              {uiT(locale, "data.blockedShowing", { shown: shown.length, total: matched.length })}
            </span>
            <div className="flex flex-wrap items-center gap-1">
              {hasFilter && matched.length > 0 ? (
                <button
                  type="button"
                  disabled={busy || locked}
                  onClick={() => void removeRecords(matched.map((record) => record.emailId))}
                  className={BUTTON_CLASS}
                >
                  {uiT(locale, "data.blockedRemoveMatched", { count: matched.length })}
                </button>
              ) : null}
              {list.length > 0 ? (
                confirmClear ? (
                  <>
                    <button type="button" disabled={busy || locked} onClick={() => void clearAll()} className={DANGER_BUTTON}>
                      {uiT(locale, "data.blockedClearConfirm")}
                    </button>
                    <button type="button" onClick={() => setConfirmClear(false)} className={BUTTON_CLASS}>
                      {uiT(locale, "data.blockedCancel")}
                    </button>
                  </>
                ) : (
                  <button type="button" onClick={() => setConfirmClear(true)} disabled={busy || locked} className={DANGER_BUTTON}>
                    {uiT(locale, "data.blockedClearAll")}
                  </button>
                )
              ) : null}
            </div>
          </div>
          {confirmClear ? (
            <p className="px-3 pb-2 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{uiT(locale, "data.blockedClearWarn")}</p>
          ) : null}
          {message !== null ? (
            <p className="px-3 pb-2 text-[11px] text-[var(--ci-success-text)] text-[var(--ci-success-text)]">{message}</p>
          ) : null}
          {error !== null ? (
            <p className="px-3 pb-2 text-[11px] text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{error}</p>
          ) : null}
          {list.length === 0 ? (
            <p className="px-3 pb-3 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.blockedEmpty")}</p>
          ) : matched.length === 0 ? (
            <p className="px-3 pb-3 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "data.blockedFilteredEmpty")}</p>
          ) : (
            <ul className="divide-y divide-[var(--ci-border-subtle)] border-t border-[var(--ci-border-default)]  dark:border-[var(--ci-border-default)]">
              {shown.map((record) => (
                <li key={record.emailId} className="flex items-start justify-between gap-2 px-3 py-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium">{record.subject || uiT(locale, "inbox.unmatched")}</p>
                    <p className="truncate text-[11px] text-[var(--ci-text-muted)]">
                      {record.sender} · {record.accountName ?? record.accountId} · {uiT(locale, "data.blockedClearedAt", { date: new Date(record.clearedAt).toLocaleString(locale) })}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={busy || locked}
                    onClick={() => void removeRecords([record.emailId])}
                    className={BUTTON_CLASS}
                  >
                    {uiT(locale, "data.blockedRemoveOne")}
                  </button>
                </li>
              ))}
            </ul>
          )}
          {canShowMore ? (
            <div className="border-t border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
              <button type="button" onClick={() => setLimit((current) => current + 100)} className={BUTTON_CLASS}>
                {uiT(locale, "data.blockedShowMore")}
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}