import type { PromptStageId, RulesConfig } from "../types/config";
import { MAX_TAGS_PER_EMAIL } from "./tagHygiene";

export type RepairPromptDirectives = Record<PromptStageId, string>;

export interface DualRepairSignatures {
  combined: string;
  stage1Sig: string;
  stage2Sig: string;
}

function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

function sign(payload: unknown): string {
  const serialized = JSON.stringify(payload);
  return `sig_${stableHash(serialized)}_${serialized.length}`;
}

function enabledStage1Catalog(config: RulesConfig): readonly unknown[] {
  return config.rules
    .filter((rule) => rule.enabled)
    .map((rule) => ({
      id: rule.id,
      name: rule.name,
      override_spam: rule.override_spam,
      match_hint: rule.match_hint,
    }));
}

function enabledStage2Catalog(config: RulesConfig): readonly unknown[] {
  return config.rules
    .filter((rule) => rule.enabled)
    .map((rule) => ({ id: rule.id, custom_fields: rule.custom_fields }));
}

/**
 * Pure signature over the active rules, prompt directives and bootstrap guidance.
 * Persisted as `item.ext["repair_sig"]` so a follow-up smart audit can prove an
 * email was processed under the exact same instructions and skip it with zero
 * LLM calls.
 */
export function computeRepairPromptSignature(
  config: RulesConfig,
  directives: RepairPromptDirectives,
  bootstrapPrompt: string,
): string {
  const rules = config.rules
    .filter((rule) => rule.enabled)
    .map((rule) => ({
      id: rule.id,
      name: rule.name,
      override_spam: rule.override_spam,
      match_hint: rule.match_hint,
      custom_fields: rule.custom_fields,
    }));
  const payload = JSON.stringify({
    stage1: directives.stage1_screening,
    stage2: directives.stage2_extraction,
    bootstrap: bootstrapPrompt,
    outputLanguage: config.global.output_language,
    tier2Threshold: config.global.tier2_threshold,
    maxTags: config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL,
    rules,
  });
  return `sig_${stableHash(payload)}_${payload.length}`;
}

/**
 * Stage-1 (screening / fast-track) signature. Only the inputs that can change a
 * stage-1 decision are covered, so editing a stage-2 custom field no longer
 * invalidates the fast-track cache for the whole mailbox.
 */
export function computeStage1Signature(
  config: RulesConfig,
  directives: RepairPromptDirectives,
  bootstrapPrompt: string,
): string {
  return sign({
    directive: directives.stage1_screening,
    bootstrap: bootstrapPrompt,
    outputLanguage: config.global.output_language,
    maxTags: config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL,
    rules: enabledStage1Catalog(config),
  });
}

/**
 * Stage-2 (deep extraction) signature. Covers extraction directive, tier-2
 * threshold, enabled custom-field definitions, event-chain mode and an optional
 * project-matching summary so a project change can invalidate stage 2 alone.
 */
export function computeStage2Signature(
  config: RulesConfig,
  directives: RepairPromptDirectives,
  extraStage2Context?: string,
): string {
  return sign({
    directive: directives.stage2_extraction,
    tier2Threshold: config.global.tier2_threshold,
    eventChainMode: config.global.event_chain_mode,
    extraContext: extraStage2Context ?? "",
    rules: enabledStage2Catalog(config),
  });
}

export function computeDualRepairSignatures(
  config: RulesConfig,
  directives: RepairPromptDirectives,
  bootstrapPrompt: string,
  extraStage2Context?: string,
): DualRepairSignatures {
  return {
    combined: computeRepairPromptSignature(config, directives, bootstrapPrompt),
    stage1Sig: computeStage1Signature(config, directives, bootstrapPrompt),
    stage2Sig: computeStage2Signature(config, directives, extraStage2Context),
  };
}