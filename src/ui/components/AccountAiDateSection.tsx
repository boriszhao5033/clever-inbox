import { useEffect, useState } from "react";
import { uiT, type LocaleCode, type MailAccountInfo } from "../../index";
import { setAccountAiMinDate, useAccountAiMinDates } from "../services/briefingCheckpoint";
import { listAvailableAccounts } from "../services/runtime";

export interface AccountAiDateSectionProps {
  locale: LocaleCode;
}

const FIELD = "rounded-sm border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-100";
const BUTTON = "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const LABEL = "text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400";

export function AccountAiDateSection({ locale }: AccountAiDateSectionProps) {
  const dates = useAccountAiMinDates();
  const [accounts, setAccounts] = useState<readonly MailAccountInfo[]>([]);

  useEffect(() => {
    let active = true;
    void listAvailableAccounts()
      .then((list) => { if (active) setAccounts(list); })
      .catch(() => { if (active) setAccounts([]); });
    return () => { active = false; };
  }, []);

  return (
    <section className="border border-neutral-200 dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.aiDates")}</h2>
      </div>
      <div className="space-y-2 px-3 py-3">
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "settings.aiDates.desc")}</p>
        {accounts.length === 0 ? (
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "settings.aiDates.empty")}</p>
        ) : accounts.map((account) => (
          <div key={account.id} className="flex flex-wrap items-end gap-2">
            <label className="flex min-w-0 flex-1 flex-col gap-1">
              <span className={LABEL}>{account.name || account.id}</span>
              <input
                type="date"
                value={dates[account.id] ?? ""}
                aria-label={`${uiT(locale, "settings.aiDates.label")}: ${account.name || account.id}`}
                onChange={(event) => setAccountAiMinDate(account.id, event.target.value.length > 0 ? event.target.value : null)}
                className={FIELD}
              />
            </label>
            <button type="button" onClick={() => setAccountAiMinDate(account.id, null)} className={BUTTON}>{uiT(locale, "settings.aiDates.clear")}</button>
          </div>
        ))}
      </div>
    </section>
  );
}