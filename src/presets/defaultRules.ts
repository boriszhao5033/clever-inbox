import type { RulesConfig } from "../types/config";
import type { LocaleCode } from "../types/i18n";

export interface CreateDefaultConfigOptions {
  uiLocale?: LocaleCode;
  outputLanguage?: string;
  timezone?: string;
  userContext?: string;
}

export function createDefaultConfig(opts?: CreateDefaultConfigOptions): RulesConfig {
  const uiLocale = opts?.uiLocale ?? "en-US";
  const outputLanguage = opts?.outputLanguage ?? uiLocale;
  const timezone = opts?.timezone ?? (Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC");

  return {
    schema_version: 1,
    global: {
      ui_locale: uiLocale,
      output_language: outputLanguage,
      timezone,
      user_context: opts?.userContext ?? "",
      negative_feedback: [],
      positive_feedback: [],
      tier2_threshold: 6,
      auto_vision_for_image_only: false,
      included_folder_types: ["inbox"],
      blocked_senders: [],
      max_tags_per_email: 25,
      event_chain_mode: "auto",
    },
    rules: [],
  };
}

const BOOTSTRAP_PROMPT_EN = [
  "Please look through the emails I have received and suggest the first set of categories I should track.",
  "Name each category in plain language and describe what kind of email belongs to it.",
  "List the key details worth pulling from each category, such as dates, amounts, addresses, or reference codes.",
  "Keep the list short and practical, based only on emails you can actually see.",
  "Ask me to confirm or edit the list before anything is saved.",
  "Write the result as a short, editable outline I can adjust.",
].join("\n");

const BOOTSTRAP_PROMPT_ZH = [
  "请查看我收到的邮件，帮我建议第一批需要跟踪的分类。",
  "用通俗的语言为每个分类命名，并说明哪些邮件属于它。",
  "列出每个分类值得提取的关键信息，例如日期、金额、地址或参考编号。",
  "只根据你实际能看到的邮件来整理，保持分类简短实用。",
  "在保存之前，请让我确认或修改这份清单。",
  "用一份方便我直接编辑的大纲来呈现结果。",
].join("\n");

export function getBootstrapPrompt(locale: LocaleCode): string {
  return locale.trim().toLowerCase().startsWith("zh") ? BOOTSTRAP_PROMPT_ZH : BOOTSTRAP_PROMPT_EN;
}