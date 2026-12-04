import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT } from "../../index";
import type { LocaleCode, UiKey } from "../../index";
import { queries } from "../services/runtime";
import { useManualOverrides } from "../state/manualOverrideStore";
import {
  analyzeRulePatch,
  buildRulePatchScopeOptions,
  type RulePatchRerunSelection,
  type RulePatchScope,
  type RulePatchScopeOption,
} from "./rulePatchImpact";

export interface RulePatchScopeSectionProps {
  locale: LocaleCode;
  patch: unknown;
  selectedOpIndices: readonly number[];
  radioName: string;
  onSelectionChange: (selection: RulePatchRerunSelection | null) => void;
}

const SCOPE_KEYS: Record<RulePatchScope, UiKey> = {
  future: "tool.rulePatchScopeFuture",
  matched: "tool.rulePatchScopeMatched",
  "7d": "tool.rulePatchScope7d",
  "30d": "tool.rulePatchScope30d",
};
const RADIO = "mt-0.5 accent-neutral-900 dark:accent-neutral-100";

function tokenText(option: RulePatchScopeOption): string {
  if (option.count === 0) return "0";
  return `${option.minTokens.toLocaleString()}–${option.maxTokens.toLocaleString()}`;
}

export function RulePatchScopeSection({ locale, patch, selectedOpIndices, radioName, onSelectionChange }: RulePatchScopeSectionProps) {
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []) ?? [];
  const items = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []) ?? [];
  const overrides = useManualOverrides();
  const [scope, setScope] = useState<RulePatchScope>("future");
  const analysis = useMemo(() => analyzeRulePatch(patch, selectedOpIndices), [patch, selectedOpIndices]);
  const options = useMemo(() => buildRulePatchScopeOptions({
    patch,
    selectedOpIndices,
    emails,
    items,
    lockedEmailIds: new Set(Object.keys(overrides)),
  }), [patch, selectedOpIndices, emails, items, overrides]);
  useEffect(() => {
    if (!analysis.requiresRerun || scope === "future") {
      onSelectionChange(null);
      return;
    }
    const option = options.find((entry) => entry.scope === scope);
    onSelectionChange(option === undefined
      ? null
      : { scope: option.scope, emailIds: option.emailIds });
  }, [analysis.requiresRerun, onSelectionChange, options, scope]);
  if (!analysis.requiresRerun) {
    return <p className="mt-2 text-[11px] leading-4 text-emerald-700 dark:text-emerald-300">{uiT(locale, "tool.rulePatchDisplayOnly")}</p>;
  }
  return (
    <fieldset className="mt-2 border border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
      <legend className="px-1 text-[10px] font-semibold uppercase tracking-wide text-neutral-500 dark:text-neutral-400">
        {uiT(locale, "tool.rulePatchRerunLegend")}
      </legend>
      <p className="text-[10px] leading-4 text-neutral-500 dark:text-neutral-400">{uiT(locale, "tool.rulePatchRerunHint")}</p>
      <div className="mt-1 flex flex-col gap-1">
        <label className="flex items-start gap-2 text-[11px] leading-4">
          <input type="radio" name={radioName} className={RADIO} checked={scope === "future"} onChange={() => setScope("future")} />
          <span>{uiT(locale, SCOPE_KEYS.future)}</span>
        </label>
        {options.map((option) => (
          <label key={option.scope} className={`flex items-start gap-2 text-[11px] leading-4 ${option.count === 0 ? "text-neutral-400 dark:text-neutral-600" : ""}`}>
            <input type="radio" name={radioName} className={RADIO} checked={scope === option.scope}
              disabled={option.count === 0} onChange={() => setScope(option.scope)} />
            <span>{uiT(locale, SCOPE_KEYS[option.scope], { count: option.count, tokens: tokenText(option) })}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
