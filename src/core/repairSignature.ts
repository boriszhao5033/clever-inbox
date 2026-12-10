import type { PromptStageId, RulesConfig } from "../types/config";
import { MAX_TAGS_PER_EMAIL } from "./tagHygiene";

export type RepairPromptDirectives = Record<PromptStageId, string>;

function stableHash(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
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