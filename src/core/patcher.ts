import { jsonrepair } from "jsonrepair";
import {
  ConfigPatchSchema,
  GlobalConfigSchema,
  RuleSchema,
  RulesConfigSchema,
  type ConfigPatch,
  type PatchDiffEntry,
  type PatchOperation,
  type Rule,
  type RulesConfig,
} from "../types/config";
import type { I18nKey, I18nParams, LocaleCode } from "../types/i18n";
import { t } from "../i18n";
import type { CleverInboxStore } from "./store";

export class PatchValidationError extends Error {
  public readonly errorKey: I18nKey;
  public readonly errorParams?: I18nParams;

  constructor(errorKey: I18nKey, errorParams?: I18nParams) {
    super(t("en-US", errorKey, errorParams));
    this.name = "PatchValidationError";
    this.errorKey = errorKey;
    this.errorParams = errorParams;
  }
}

const PATCH_SPEC_EXAMPLE = JSON.stringify(
  {
    patch_version: 1,
    summary: "Short human-readable summary",
    operations: [
      { op: "add_rule", rule: { id: "rule_new", name: "New rule", enabled: true, override_spam: false, priority: "medium", match_hint: "When this rule should match", display_mode: "table_row", custom_fields: [], color: "#F59E0B" } },
      { op: "update_rule", rule_id: "rule_new", changes: { priority: "high", color: "emerald" } },
      { op: "delete_rule", rule_id: "rule_new" },
      { op: "toggle_rule", rule_id: "rule_new", enabled: false },
      { op: "update_global", changes: { tier2_threshold: 8, blocked_senders: ["spam.example.com"] } },
    ],
  },
  null,
  2,
);

export function buildExternalAIPack(config: RulesConfig, locale?: LocaleCode): string {
  const sanitized = RulesConfigSchema.parse(config);
  const activeLocale = locale ?? sanitized.global.ui_locale;
  const sections = [
    `# ${t(activeLocale, "aipack.title")}`,
    t(activeLocale, "aipack.system_role"),
    `## ${t(activeLocale, "aipack.schema_rules")}`,
    "```json",
    PATCH_SPEC_EXAMPLE,
    "```",
    `## ${t(activeLocale, "aipack.current_config_heading")}`,
    "```json",
    JSON.stringify(sanitized, null, 2),
    "```",
    `## ${t(activeLocale, "aipack.user_intent_heading")}`,
    t(activeLocale, "aipack.user_intent_placeholder"),
  ];
  return sections.join("\n\n");
}

function extractJsonCandidate(raw: string): string | undefined {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)?.[1]?.trim();
  const body = fenced !== undefined && fenced.length > 0 ? fenced : raw;
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  return start >= 0 && end > start ? body.slice(start, end + 1) : undefined;
}

export function parsePatchInput(rawInput: unknown): unknown {
  if (typeof rawInput !== "string") {
    return rawInput;
  }
  const candidate = extractJsonCandidate(rawInput);
  if (candidate === undefined) {
    throw new PatchValidationError("patch.error.invalid_json");
  }
  try {
    const parsed: unknown = JSON.parse(candidate);
    return parsed;
  } catch {
    try {
      const parsed: unknown = JSON.parse(jsonrepair(candidate));
      return parsed;
    } catch {
      throw new PatchValidationError("patch.error.invalid_json");
    }
  }
}

export interface ValidatedPatchPlan {
  patch: ConfigPatch;
  diffs: PatchDiffEntry[];
  previewConfig: RulesConfig;
}

function locateRule(config: RulesConfig, ruleId: string): { index: number; rule: Rule } {
  const index = config.rules.findIndex((rule) => rule.id === ruleId);
  const rule = config.rules[index];
  if (index < 0 || rule === undefined) {
    throw new PatchValidationError("patch.error.rule_not_found", { id: ruleId });
  }
  return { index, rule };
}

function applyOperation(
  target: RulesConfig,
  op: PatchOperation,
  diffIndex: number,
): PatchDiffEntry {
  switch (op.op) {
    case "add_rule": {
      if (target.rules.some((rule) => rule.id === op.rule.id)) {
        throw new PatchValidationError("patch.error.duplicate_rule_id", { id: op.rule.id });
      }
      const added = RuleSchema.parse(op.rule);
      target.rules.push(added);
      return {
        index: diffIndex,
        kind: "added",
        targetId: added.id,
        labelKey: "patch.diff.added",
        labelParams: { name: added.name, id: added.id },
        after: structuredClone(added),
      };
    }
    case "update_rule": {
      const { index, rule } = locateRule(target, op.rule_id);
      const before = structuredClone(rule);
      const merged = RuleSchema.parse({ ...rule, ...op.changes, id: op.rule_id });
      target.rules[index] = merged;
      return {
        index: diffIndex,
        kind: "modified",
        targetId: op.rule_id,
        labelKey: "patch.diff.modified",
        labelParams: { id: op.rule_id },
        before,
        after: structuredClone(merged),
      };
    }
    case "delete_rule": {
      const { index, rule } = locateRule(target, op.rule_id);
      const before = structuredClone(rule);
      target.rules.splice(index, 1);
      return {
        index: diffIndex,
        kind: "deleted",
        targetId: op.rule_id,
        labelKey: "patch.diff.deleted",
        labelParams: { id: op.rule_id },
        before,
      };
    }
    case "toggle_rule": {
      const { index, rule } = locateRule(target, op.rule_id);
      const before = structuredClone(rule);
      const toggled: Rule = { ...rule, enabled: op.enabled };
      target.rules[index] = toggled;
      return {
        index: diffIndex,
        kind: "toggled",
        targetId: op.rule_id,
        labelKey: "patch.diff.toggled",
        labelParams: { id: op.rule_id, enabled: String(op.enabled) },
        before,
        after: structuredClone(toggled),
      };
    }
    case "update_global": {
      const before = structuredClone(target.global);
      const definedChanges = Object.fromEntries(
        Object.entries(op.changes).filter(([, value]) => value !== undefined),
      );
      const merged = GlobalConfigSchema.parse({ ...target.global, ...definedChanges });
      target.global = merged;
      return {
        index: diffIndex,
        kind: "global_changed",
        labelKey: "patch.diff.global_changed",
        labelParams: { fields: Object.keys(op.changes).join(", ") },
        before,
        after: structuredClone(merged),
      };
    }
  }
}

export function validateAndDiffPatch(
  current: RulesConfig,
  rawInput: unknown,
  selectedOpIndices?: readonly number[],
): ValidatedPatchPlan {
  const parsedInput = parsePatchInput(rawInput);
  const result = ConfigPatchSchema.safeParse(parsedInput);
  if (!result.success) {
    throw new PatchValidationError("patch.error.schema_invalid", {
      detail: result.error.message,
    });
  }
  const patch = result.data;

  let selection: Set<number> | undefined;
  if (selectedOpIndices !== undefined) {
    for (const index of selectedOpIndices) {
      if (!Number.isInteger(index) || index < 0 || index >= patch.operations.length) {
        throw new PatchValidationError("patch.error.schema_invalid", {
          detail: "Invalid operation index",
        });
      }
    }
    selection = new Set(selectedOpIndices);
  }

  const working = RulesConfigSchema.parse(current);
  const diffs: PatchDiffEntry[] = [];
  for (let index = 0; index < patch.operations.length; index += 1) {
    if (selection !== undefined && !selection.has(index)) continue;
    const op = patch.operations[index];
    if (op === undefined) continue;
    diffs.push(applyOperation(working, op, index));
  }

  const previewConfig = RulesConfigSchema.parse(working);
  return { patch, diffs, previewConfig };
}

export async function applyPatch(
  store: CleverInboxStore,
  patchJson: unknown,
  selectedOpIndices?: readonly number[],
  initialLocale?: LocaleCode,
): Promise<{ appliedCount: number; snapshotId: number; newConfig: RulesConfig }> {
  const current = await store.getConfig(initialLocale);
  const plan = validateAndDiffPatch(current, patchJson, selectedOpIndices);
  const saved = await store.saveConfigWithSnapshot(plan.previewConfig, plan.patch.summary);
  return {
    appliedCount: plan.diffs.length,
    snapshotId: saved.snapshotId,
    newConfig: saved.newConfig,
  };
}