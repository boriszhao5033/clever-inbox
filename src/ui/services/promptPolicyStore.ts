import {
  DEFAULT_STAGE_DIRECTIVES, FACTORY_PROMPT_VERSION, PROMPT_STAGE_IDS, getBootstrapPrompt, getFactoryStageDirective, isStockFactoryDirective, sanitizeEditableDirective,
  type LocaleCode, type PromptPolicyRecord, type PromptStageId, type PromptUpdateSource,
} from "../../index";
import { getUiSnapshot } from "../state/uiStore";
import { store } from "./runtime";

export interface DirectiveDiffLine {
  type: "same" | "add" | "remove";
  text: string;
}

function splitLines(text: string): string[] {
  return text.split(/\r?\n/);
}

export function computeDirectiveDiff(beforeText: string, afterText: string): DirectiveDiffLine[] {
  const before = splitLines(beforeText);
  const after = splitLines(afterText);
  const rows = before.length;
  const cols = after.length;
  const lcs: number[][] = Array.from({ length: rows + 1 }, () => new Array<number>(cols + 1).fill(0));
  for (let i = rows - 1; i >= 0; i -= 1) {
    for (let j = cols - 1; j >= 0; j -= 1) {
      const row = lcs[i];
      const next = lcs[i + 1];
      if (row === undefined || next === undefined) continue;
      row[j] = before[i] === after[j] ? (next[j + 1] ?? 0) + 1 : Math.max(next[j] ?? 0, row[j + 1] ?? 0);
    }
  }
  const result: DirectiveDiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < rows && j < cols) {
    if (before[i] === after[j]) {
      result.push({ type: "same", text: before[i] ?? "" });
      i += 1;
      j += 1;
      continue;
    }
    const here = lcs[i];
    const next = lcs[i + 1];
    const down = next?.[j] ?? 0;
    const right = here?.[j + 1] ?? 0;
    if (down >= right) {
      result.push({ type: "remove", text: before[i] ?? "" });
      i += 1;
    } else {
      result.push({ type: "add", text: after[j] ?? "" });
      j += 1;
    }
  }
  while (i < rows) {
    result.push({ type: "remove", text: before[i] ?? "" });
    i += 1;
  }
  while (j < cols) {
    result.push({ type: "add", text: after[j] ?? "" });
    j += 1;
  }
  return result;
}

export function hasDirectiveChangedFromDefault(record: PromptPolicyRecord, outputLanguage?: string): boolean {
  if (record.source === "default" && isStockFactoryDirective(record.stage, record.directive)) return false;
  const current = sanitizeEditableDirective(record.directive).trim();
  const fallback = sanitizeEditableDirective(getFactoryStageDirective(record.stage, outputLanguage)).trim();
  return current !== fallback;
}

export async function getActiveOutputLanguage(): Promise<string> {
  const config = await store.getConfig();
  return config.global.output_language;
}

export function listPromptPolicies(): Promise<Record<PromptStageId, PromptPolicyRecord>> {
  return store.listPromptPolicies();
}

export function isPromptPolicyOutdatedCustom(record: PromptPolicyRecord): boolean {
  return record.source !== "default" && record.factoryVersion !== FACTORY_PROMPT_VERSION;
}

export function listOutdatedCustomStages(policies: Record<PromptStageId, PromptPolicyRecord>): PromptStageId[] {
  const stages: PromptStageId[] = [];
  for (const stage of PROMPT_STAGE_IDS) {
    if (isPromptPolicyOutdatedCustom(policies[stage])) stages.push(stage);
  }
  return stages;
}

export async function syncOutdatedPromptPoliciesToDefault(stages?: readonly PromptStageId[]): Promise<Record<PromptStageId, PromptPolicyRecord>> {
  const current = await store.listPromptPolicies();
  const targets = stages === undefined ? listOutdatedCustomStages(current) : [...stages];
  for (const stage of targets) {
    await resetPromptPolicy(stage, "default");
  }
  return store.listPromptPolicies();
}

export function savePromptPolicy(
  stage: PromptStageId,
  directive: string,
  source: Exclude<PromptUpdateSource, "default"> = "manual",
  opts?: { preserveFactoryVersion?: boolean },
): Promise<PromptPolicyRecord> {
  return store.savePromptPolicy(stage, directive, source, opts);
}

export function resetPromptPolicy(
  stage: PromptStageId,
  source: PromptUpdateSource = "default",
): Promise<PromptPolicyRecord> {
  return store.resetPromptPolicy(stage, source);
}

export function resetAllPromptPolicies(): Promise<Record<PromptStageId, PromptPolicyRecord>> {
  return store.resetAllPromptPolicies();
}

function isStockBootstrapText(text: string): boolean {
  const trimmed = text.trim();
  return trimmed === getBootstrapPrompt("en-US").trim() || trimmed === getBootstrapPrompt("zh-CN").trim();
}

let explicitGuidance: string | null = null;

export function markBootstrapGuidanceCustomized(value: string): void {
  const cleaned = sanitizeEditableDirective(value).trim();
  explicitGuidance = cleaned.length === 0 || isStockBootstrapText(cleaned) ? null : cleaned;
}

export function applyBootstrapPromptToGuidance(text: string): string {
  markBootstrapGuidanceCustomized(text);
  return explicitGuidance ?? "";
}

export function getEffectiveBootstrapGuidance(locale?: LocaleCode): string {
  if (explicitGuidance !== null) return explicitGuidance;
  const snapshotText = getUiSnapshot().bootstrapPrompt;
  const trimmed = snapshotText.trim();
  if (trimmed.length === 0) return "";
  const localeStock = locale === undefined ? "" : getBootstrapPrompt(locale).trim();
  if (isStockBootstrapText(trimmed) || (localeStock.length > 0 && trimmed === localeStock)) return "";
  return sanitizeEditableDirective(snapshotText).trim();
}

export function mergeBootstrapIntoStage1Directive(bootstrapText: string): string {
  const base = DEFAULT_STAGE_DIRECTIVES.stage1_screening;
  const cleaned = sanitizeEditableDirective(bootstrapText).trim();
  return cleaned.length > 0 ? `${base}\n\nInitial user organization guidance:\n${cleaned}` : base;
}