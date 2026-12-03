export type BuiltinLocale = "en-US" | "zh-CN";

export type LocaleCode = BuiltinLocale | (string & {});

export interface I18nDictionary {
  "app.name": string;
  "app.description": string;

  "email.image_only_notice": string;
  "email.parse_fallback": string;
  "email.otp_fasttrack_reason": string;
  "email.blocked_sender_notice": string;

  "verify.verified": string;
  "verify.mismatch": string;
  "verify.skipped": string;

  "patch.diff.added": string;
  "patch.diff.modified": string;
  "patch.diff.deleted": string;
  "patch.diff.toggled": string;
  "patch.diff.global_changed": string;

  "patch.error.invalid_json": string;
  "patch.error.schema_invalid": string;
  "patch.error.rule_not_found": string;
  "patch.error.duplicate_rule_id": string;

  "aipack.title": string;
  "aipack.system_role": string;
  "aipack.schema_rules": string;
  "aipack.current_config_heading": string;
  "aipack.user_intent_heading": string;
  "aipack.user_intent_placeholder": string;

  "export.guide_title": string;
  "export.guide_intro": string;
  "export.stats_line": string;
  "export.unmatched_rule_group": string;

  "engine.error.missing_slot": string;
  "engine.error.report_empty": string;
}

export type I18nKey = keyof I18nDictionary;

export type I18nParams = Record<string, string | number>;

export type LocalizedText = { key: I18nKey; params?: I18nParams };