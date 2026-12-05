import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT } from "../../index";
import type { ExtractedItem, LocaleCode, StoredEmail, UiKey } from "../../index";
import { queries } from "../services/runtime";
import { useManualOverrides } from "../state/manualOverrideStore";


export type RulePatchScope = "future" | "matched" | "7d" | "30d";
export type RulePatchRangeScope = Exclude<RulePatchScope, "future">;

export interface RulePatchAnalysis {
  requiresRerun: boolean;
  affectedRuleIds: readonly string[];
}

export interface RulePatchScopeOption {
  scope: RulePatchRangeScope;
  emailIds: readonly string[];
  count: number;
  minTokens: number;
  maxTokens: number;
}

export interface RulePatchRerunSelection {
  scope: RulePatchRangeScope;
  emailIds: readonly string[];
}

const DAY_MS = 24 * 60 * 60 * 1000;
const TRIAGE_MIN_TOKENS = 120;
const TRIAGE_MAX_TOKENS = 320;
const VISION_MIN_TOKENS = 400;
const VISION_MAX_TOKENS = 1_200;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function operationsOf(patch: unknown, selectedOpIndices?: readonly number[]): readonly Record<string, unknown>[] {
  if (!isRecord(patch) || !Array.isArray(patch["operations"])) return [];
  const selected = selectedOpIndices === undefined ? null : new Set(selectedOpIndices);
  const output: Record<string, unknown>[] = [];
  patch["operations"].forEach((operation, index) => {
    if (isRecord(operation) && (selected === null || selected.has(index))) output.push(operation);
  });
  return output;
}

function displayOnlyOperation(operation: Record<string, unknown>): boolean {
  if (operation["op"] !== "update_rule" || !isRecord(operation["changes"])) return false;
  const keys = Object.keys(operation["changes"]);
  return keys.length > 0 && keys.every((key) => key === "name" || key === "color");
}

function operationRuleId(operation: Record<string, unknown>): string | null {
  if (typeof operation["rule_id"] === "string") return operation["rule_id"];
  const rule = operation["rule"];
  if (isRecord(rule) && typeof rule["id"] === "string") return rule["id"];
  return null;
}

export function analyzeRulePatch(patch: unknown, selectedOpIndices?: readonly number[]): RulePatchAnalysis {
  const operations = operationsOf(patch, selectedOpIndices);
  const affected = new Set<string>();
  let requiresRerun = false;
  for (const operation of operations) {
    if (!displayOnlyOperation(operation)) requiresRerun = true;
    const ruleId = operationRuleId(operation);
    if (ruleId !== null) affected.add(ruleId);
  }
  return { requiresRerun, affectedRuleIds: [...affected] };
}

function tokenRangeFor(email: StoredEmail): { min: number; max: number } {
  if (email.specialType === "otp_fasttrack") return { min: 20, max: 80 };
  if (email.specialType === "image_only") return { min: VISION_MIN_TOKENS, max: VISION_MAX_TOKENS };
  const chars = email.cleanMarkdown.trim().length;
  return {
    min: TRIAGE_MIN_TOKENS + Math.floor(chars / 6),
    max: TRIAGE_MAX_TOKENS + Math.ceil(chars / 2),
  };
}

function emailIdsFor(
  emails: readonly StoredEmail[],
  items: readonly ExtractedItem[],
  scope: RulePatchRangeScope,
  affectedRuleIds: readonly string[],
  lockedEmailIds: ReadonlySet<string>,
  nowMs: number,
): { emailIds: readonly string[]; minTokens: number; maxTokens: number } {
  const ruleIds = new Set(affectedRuleIds);
  const candidates = new Set<string>();
  if (scope === "matched") {
    for (const item of items) {
      if (item.ruleId !== null && ruleIds.has(item.ruleId)) candidates.add(item.emailId);
    }
  } else {
    const cutoff = nowMs - (scope === "7d" ? 7 : 30) * DAY_MS;
    for (const email of emails) {
      if (email.receivedAt >= cutoff) candidates.add(email.id);
    }
  }
  const selected = emails.filter((email) => candidates.has(email.id) && !lockedEmailIds.has(email.id));
  let minTokens = 0;
  let maxTokens = 0;
  for (const email of selected) {
    const estimate = tokenRangeFor(email);
    minTokens += estimate.min;
    maxTokens += estimate.max;
  }
  return { emailIds: selected.map((email) => email.id), minTokens, maxTokens };
}

export function buildRulePatchScopeOptions(params: {
  patch: unknown;
  selectedOpIndices?: readonly number[];
  emails: readonly StoredEmail[];
  items: readonly ExtractedItem[];
  lockedEmailIds?: ReadonlySet<string>;
  nowMs?: number;
}): readonly RulePatchScopeOption[] {
  const analysis = analyzeRulePatch(params.patch, params.selectedOpIndices);
  const locked = params.lockedEmailIds ?? new Set<string>();
  const nowMs = params.nowMs ?? Date.now();
  return (["matched", "7d", "30d"] as const).map((scope) => {
    const result = emailIdsFor(
      params.emails,
      params.items,
      scope,
      analysis.affectedRuleIds,
      locked,
      nowMs,
    );
    return {
      scope,
      emailIds: result.emailIds,
      count: result.emailIds.length,
      minTokens: result.minTokens,
      maxTokens: result.maxTokens,
    };
  });
}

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
    return <p className="mt-2 text-[11px] leading-4 text-[var(--ci-success-text)] ">{uiT(locale, "tool.rulePatchDisplayOnly")}</p>;
  }
  return (
    <fieldset className="mt-2 border border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
      <legend className="px-1 text-[10px] font-semibold uppercase tracking-wide text-[var(--ci-text-muted)]">
        {uiT(locale, "tool.rulePatchRerunLegend")}
      </legend>
      <p className="text-[10px] leading-4 text-[var(--ci-text-muted)]">{uiT(locale, "tool.rulePatchRerunHint")}</p>
      <div className="mt-1 flex flex-col gap-1">
        <label className="flex items-start gap-2 text-[11px] leading-4">
          <input type="radio" name={radioName} className={RADIO} checked={scope === "future"} onChange={() => setScope("future")} />
          <span>{uiT(locale, SCOPE_KEYS.future)}</span>
        </label>
        {options.map((option) => (
          <label key={option.scope} className={`flex items-start gap-2 text-[11px] leading-4 ${option.count === 0 ? "text-[var(--ci-text-muted)] dark:text-[var(--ci-text-secondary)]" : ""}`}>
            <input type="radio" name={radioName} className={RADIO} checked={scope === option.scope}
              disabled={option.count === 0} onChange={() => setScope(option.scope)} />
            <span>{uiT(locale, SCOPE_KEYS[option.scope], { count: option.count, tokens: tokenText(option) })}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
