import { useEffect, useState } from "react";
import { uiT, type LocaleCode, type MailAccountInfo } from "../../index";
import { setAccountAiMinDate, useAccountAiMinDates } from "../services/runtimeSupport";
import { listAvailableAccounts } from "../services/runtime";
import { forceRefreshWorkspace, useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface AccountAiDateSectionProps {
  locale: LocaleCode;
}

const FIELD = "ci-input px-2 py-1 text-xs";
const BUTTON = "ci-btn ci-btn-xs";
const LABEL = "text-[11px] font-medium uppercase tracking-wide text-[var(--ci-text-muted)]";

export function AccountAiDateSection({ locale }: AccountAiDateSectionProps) {
  const dates = useAccountAiMinDates();
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const [accounts, setAccounts] = useState<readonly MailAccountInfo[]>([]);

  useEffect(() => {
    let active = true;
    void listAvailableAccounts()
      .then((list) => { if (active) setAccounts(list); })
      .catch(() => { if (active) setAccounts([]); });
    return () => { active = false; };
  }, [refreshEpoch]);

  return (
    <section className="ci-card overflow-hidden">
      <div className="border-b border-[var(--ci-border-default)] px-3 py-2 dark:border-[var(--ci-border-default)]">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.aiDates")}</h2>
      </div>
      <div className="space-y-2 px-3 py-3">
        <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "settings.aiDates.desc")}</p>
        {accounts.length === 0 ? (
          <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "settings.aiDates.empty")}</p>
        ) : accounts.map((account) => (
          <div key={account.id} className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className={LABEL}>{account.name || account.id}</span>
              <input
                type="date"
                value={dates[account.id] ?? ""}
                aria-label={`${uiT(locale, "settings.aiDates.label")}: ${account.name || account.id}`}
                onChange={(event) => { setAccountAiMinDate(account.id, event.target.value.length > 0 ? event.target.value : null); void forceRefreshWorkspace(); }}
                className={FIELD}
              />
            </label>
            <button type="button" onClick={() => { setAccountAiMinDate(account.id, null); void forceRefreshWorkspace(); }} className={BUTTON}>{uiT(locale, "settings.aiDates.clear")}</button>
          </div>
        ))}
      </div>
    </section>
  );
}