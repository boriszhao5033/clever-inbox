import type {
  CustomField,
  CustomFieldType,
  DisplayMode,
  Rule,
  RulePriority,
  RulesConfig,
} from "../types/config";
import type { LocaleCode } from "../types/i18n";

type PresetLocale = "en-US" | "zh-CN";

interface RuleText {
  name: string;
  match_hint: string;
}

type FieldTuple = readonly [
  key: string,
  type: CustomFieldType,
  required: boolean,
  exactVerify: boolean,
  enLabel: string,
  enHint: string,
  zhLabel: string,
  zhHint: string,
];

interface RuleSpec {
  id: string;
  enabled: boolean;
  overrideSpam: boolean;
  priority: RulePriority;
  displayMode: DisplayMode;
  color: string;
  en: RuleText;
  zh: RuleText;
  fields: readonly FieldTuple[];
}

const RULES: readonly RuleSpec[] = [
  {
    id: "rule_course_hw",
    enabled: true,
    overrideSpam: false,
    priority: "high",
    displayMode: "alert_card",
    color: "#2563EB",
    en: { name: "Course & Homework", match_hint: "Emails about coursework, assignments, and deadlines" },
    zh: { name: "课程与作业通知", match_hint: "与课程、作业和截止日期相关的邮件" },
    fields: [
      ["course_code", "string", false, true, "Course Code", "Course identifier, e.g. CS101", "课程代码", "课程标识，例如 CS101"],
      ["assignment_code", "string", false, true, "Assignment Code", "Assignment or task identifier", "作业代码", "作业或任务标识"],
      ["deadline", "datetime", false, false, "Deadline", "Due date and time", "截止时间", "作业截止日期与时间"],
      ["submission_url", "url", false, false, "Submission URL", "Link to submit the work", "提交链接", "作业提交链接"],
    ],
  },
  {
    id: "rule_rental",
    enabled: true,
    overrideSpam: true,
    priority: "medium",
    displayMode: "table_row",
    color: "#059669",
    en: { name: "Rental Listings", match_hint: "Property rental alerts and listing updates" },
    zh: { name: "租房房源动态", match_hint: "租房提醒与房源更新" },
    fields: [
      ["address", "string", true, true, "Address", "Full property address", "地址", "房源完整地址"],
      ["weekly_rent", "string", false, true, "Weekly Rent", "Weekly rental price", "周租金", "每周租金金额"],
      ["layout", "string", false, false, "Layout", "Bedrooms and bathrooms", "户型", "卧室与卫浴数量"],
      ["inspection_url", "url", false, false, "Inspection URL", "Link to book or view inspection", "看房链接", "预约或查看看房的链接"],
    ],
  },
  {
    id: "rule_internship",
    enabled: true,
    overrideSpam: true,
    priority: "medium",
    displayMode: "table_row",
    color: "#7C3AED",
    en: { name: "Internships & Career", match_hint: "Internship and job opportunity emails" },
    zh: { name: "实习与招聘机会", match_hint: "实习与招聘机会相关邮件" },
    fields: [
      ["company", "string", true, false, "Company", "Hiring organization", "公司", "招聘公司名称"],
      ["role", "string", true, false, "Role", "Position or job title", "职位", "岗位或职位名称"],
      ["deadline", "datetime", false, false, "Deadline", "Application closing date", "截止时间", "申请截止日期"],
      ["apply_url", "url", false, false, "Apply URL", "Link to apply", "申请链接", "职位申请链接"],
    ],
  },
  {
    id: "rule_bills_otp",
    enabled: true,
    overrideSpam: false,
    priority: "high",
    displayMode: "alert_card",
    color: "#DC2626",
    en: { name: "Bills & Security OTP", match_hint: "Bill statements, payment reminders, and one-time codes" },
    zh: { name: "账单与安全验证码", match_hint: "账单、缴费提醒与一次性验证码" },
    fields: [
      ["otp_or_ref", "string", false, true, "OTP / Reference", "One-time code or bill reference", "验证码/参考号", "一次性验证码或账单参考号"],
      ["amount", "string", false, true, "Amount", "Amount due or charged", "金额", "应缴或已扣金额"],
      ["due_date", "datetime", false, false, "Due Date", "Payment due date", "到期日", "缴费到期日期"],
      ["action_url", "url", false, false, "Action URL", "Link to pay or verify", "操作链接", "缴费或验证链接"],
    ],
  },
];

function resolvePresetLocale(locale: LocaleCode): PresetLocale {
  return locale.trim().toLowerCase().startsWith("zh") ? "zh-CN" : "en-US";
}

function localizeField(field: FieldTuple, locale: PresetLocale): CustomField {
  const [key, type, required, exactVerify, enLabel, enHint, zhLabel, zhHint] = field;
  const chinese = locale === "zh-CN";
  return {
    key,
    label: chinese ? zhLabel : enLabel,
    type,
    required,
    exact_verify: exactVerify,
    hint: chinese ? zhHint : enHint,
  };
}

function localizeRule(spec: RuleSpec, locale: PresetLocale): Rule {
  const text = locale === "zh-CN" ? spec.zh : spec.en;
  return {
    id: spec.id,
    name: text.name,
    enabled: spec.enabled,
    override_spam: spec.overrideSpam,
    priority: spec.priority,
    match_hint: text.match_hint,
    display_mode: spec.displayMode,
    custom_fields: spec.fields.map((field) => localizeField(field, locale)),
    color: spec.color,
  };
}

export function getPresetRules(locale: LocaleCode = "en-US"): Rule[] {
  const presetLocale = resolvePresetLocale(locale);
  return RULES.map((spec) => localizeRule(spec, presetLocale));
}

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
    },
    rules: getPresetRules(uiLocale),
  };
}