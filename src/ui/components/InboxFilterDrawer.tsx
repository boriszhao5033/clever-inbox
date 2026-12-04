import { uiT, type LocaleCode, type Rule, type RulePriority } from "../../index";
import type { InboxFilterState } from "../services/emailSearch";

export interface InboxFilterDrawerProps {
  rules: readonly Rule[];
  filters: InboxFilterState;
  onChange: (next: InboxFilterState) => void;
  locale: LocaleCode;
}

const UNMATCHED = "__unmatched__";
const PRIORITIES: readonly RulePriority[] = ["high", "medium", "low"];
const FIELD = "w-full rounded-sm border border-neutral-200 bg-white px-1.5 py-1 text-xs text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100";
const CHECK = "flex items-center gap-1 text-[11px] text-neutral-700 dark:text-neutral-300";
const LABEL = "text-[11px] text-neutral-500 dark:text-neutral-400";

function toggleValue<T>(values: readonly T[], value: T): T[] {
  return values.includes(value) ? values.filter((entry) => entry !== value) : [...values, value];
}
function priorityLabel(priority: RulePriority): "override.priorityHigh" | "override.priorityMedium" | "override.priorityLow" {
  if (priority === "high") return "override.priorityHigh";
  if (priority === "medium") return "override.priorityMedium";
  return "override.priorityLow";
}

export function InboxFilterDrawer({ rules, filters, onChange, locale }: InboxFilterDrawerProps) {
  function patch(changes: Partial<InboxFilterState>): void {
    onChange({ ...filters, ...changes });
  }
  return (
    <div className="border-t border-neutral-200 p-1.5 dark:border-neutral-800">
      <div className="grid grid-cols-1 gap-2">
        <div>
          <p className={LABEL}>{uiT(locale, "filter.rules")}</p>
          <div className="mt-0.5 max-h-24 overflow-y-auto">
            <label className={CHECK}>
              <input type="checkbox" checked={filters.ruleIds.includes(UNMATCHED)} onChange={() => patch({ ruleIds: toggleValue(filters.ruleIds, UNMATCHED) })} />
              <span>{uiT(locale, "filter.unmatched")}</span>
            </label>
            {rules.map((rule) => (
              <label key={rule.id} className={CHECK}>
                <input type="checkbox" checked={filters.ruleIds.includes(rule.id)} onChange={() => patch({ ruleIds: toggleValue(filters.ruleIds, rule.id) })} />
                <span className="truncate">{rule.name}</span>
              </label>
            ))}
          </div>
        </div>
        <div>
          <p className={LABEL}>{uiT(locale, "filter.priorities")}</p>
          <div className="mt-0.5 flex flex-wrap gap-2">
            {PRIORITIES.map((priority) => (
              <label key={priority} className={CHECK}>
                <input type="checkbox" checked={filters.priorities.includes(priority)} onChange={() => patch({ priorities: toggleValue(filters.priorities, priority) })} />
                <span>{uiT(locale, priorityLabel(priority))}</span>
              </label>
            ))}
          </div>
        </div>
        <label className="flex flex-col gap-0.5">
          <span className={LABEL}>{uiT(locale, "filter.sender")}</span>
          <input value={filters.senderQuery} onChange={(event) => patch({ senderQuery: event.target.value })} placeholder={uiT(locale, "filter.senderPlaceholder")} className={FIELD} />
        </label>
        <div className="grid grid-cols-2 gap-1">
          <label className="flex flex-col gap-0.5">
            <span className={LABEL}>{uiT(locale, "filter.dateFrom")}</span>
            <input type="date" value={filters.dateFrom} onChange={(event) => patch({ dateFrom: event.target.value })} className={FIELD} />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className={LABEL}>{uiT(locale, "filter.dateTo")}</span>
            <input type="date" value={filters.dateTo} onChange={(event) => patch({ dateTo: event.target.value })} className={FIELD} />
          </label>
        </div>
        <div className="flex flex-wrap gap-3">
          <label className={CHECK}>
            <input type="checkbox" checked={filters.hasAttachments} onChange={(event) => patch({ hasAttachments: event.target.checked })} />
            <span>{uiT(locale, "filter.hasAttachments")}</span>
          </label>
          <label className={CHECK}>
            <input type="checkbox" checked={filters.onlyLocked} onChange={(event) => patch({ onlyLocked: event.target.checked })} />
            <span>{uiT(locale, "filter.onlyLocked")}</span>
          </label>
        </div>
      </div>
    </div>
  );
}