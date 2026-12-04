import type { ExtractedItem, StoredEmail } from "../../index";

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
