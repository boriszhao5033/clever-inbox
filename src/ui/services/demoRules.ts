import type { CustomField, Rule } from "../../index";
import { DEMO_RULE_NAMES } from "./demoFixtureTypes";

function field(
  key: string,
  label: string,
  type: CustomField["type"],
  required: boolean,
  exact: boolean,
  hint: string,
): CustomField {
  return { key, label, type, required, exact_verify: exact, hint };
}

export const DEMO_STARTER_RULES: readonly Rule[] = [
  {
    id: "rule_course_hw",
    name: DEMO_RULE_NAMES.course_hw,
    enabled: true,
    override_spam: false,
    priority: "high",
    match_hint: "课程通知、作业发布与提交截止日期。/ Course announcements, assignments, and submission deadlines.",
    display_mode: "alert_card",
    color: "#2563EB",
    custom_fields: [
      field("course_code", "课程代码 / Course Code", "string", true, true, "例如 COMP9417"),
      field("assignment_code", "作业编号 / Assignment Code", "string", true, true, "作业或评估编号"),
      field("deadline_text", "截止时间 / Deadline", "string", true, true, "原文中的截止时间"),
      field("submit_url", "提交链接 / Submit Link", "url", false, false, "提交入口"),
    ],
  },
  {
    id: "rule_rental",
    name: DEMO_RULE_NAMES.rental,
    enabled: true,
    override_spam: true,
    priority: "medium",
    match_hint: "租房信息、看房邀请与租金报价。/ Rental listings, inspections, and weekly rent offers.",
    display_mode: "table_row",
    color: "#059669",
    custom_fields: [
      field("address", "地址 / Address", "string", true, true, "房源地址"),
      field("rent", "租金 / Rent", "string", true, true, "周租或月租金额"),
      field("distance", "距离 / Distance", "string", false, true, "到学校的距离"),
      field("utilities", "水电 / Utilities", "string", false, true, "是否包含水电"),
      field("available", "可入住 / Available", "string", false, true, "可入住日期"),
      field("inspection_url", "看房链接 / Inspection Link", "url", false, false, "预约看房入口"),
    ],
  },
  {
    id: "rule_internship",
    name: DEMO_RULE_NAMES.internship,
    enabled: true,
    override_spam: true,
    priority: "medium",
    match_hint: "实习、招聘与职业活动等信息。/ Internships, recruiting, and career events.",
    display_mode: "compact_list",
    color: "#D97706",
    custom_fields: [
      field("company", "公司 / Company", "string", true, true, "招聘公司"),
      field("role", "职位 / Role", "string", true, true, "实习职位"),
      field("stage", "阶段 / Stage", "string", false, true, "招聘阶段"),
      field("deadline", "截止时间 / Deadline", "string", false, true, "申请或接受截止时间"),
      field("salary", "薪资 / Salary", "string", false, true, "薪资与福利"),
      field("location", "地点 / Location", "string", false, true, "工作地点"),
      field("next_action", "下一步 / Next Action", "string", false, false, "建议的下一步"),
      field("application_url", "申请链接 / Application Link", "url", false, false, "申请或详情入口"),
    ],
  },
  {
    id: "rule_bills_otp",
    name: DEMO_RULE_NAMES.bills_otp,
    enabled: true,
    override_spam: false,
    priority: "high",
    match_hint: "账单、缴费与验证码通知。/ Bills, payments, and verification codes.",
    display_mode: "alert_card",
    color: "#DC2626",
    custom_fields: [
      field("reference", "参考编号 / Reference", "string", true, true, "账单或办理参考号"),
      field("due_date", "截止日期 / Due Date", "string", true, true, "缴费截止日期"),
      field("amount", "金额 / Amount", "string", false, true, "应付金额"),
      field("otp_or_ref", "验证码 / OTP or Code", "string", false, true, "一次性验证码"),
      field("portal_url", "办理链接 / Portal Link", "url", false, false, "官方办理入口"),
    ],
  },
  {
    id: "rule_exam_ddl",
    name: DEMO_RULE_NAMES.exam_ddl,
    enabled: true,
    override_spam: false,
    priority: "high",
    match_hint: "考试安排、查询码与最终评估截止时间。/ Exam schedules, query codes, and final assessment deadlines.",
    display_mode: "alert_card",
    color: "#7C3AED",
    custom_fields: [
      field("course_code", "课程代码 / Course Code", "string", true, true, "例如 COMP9417"),
      field("query_code", "查询码 / Query Code", "string", true, true, "考试查询码"),
      field("deadline_text", "截止时间 / Deadline", "string", true, true, "AEDT 截止时间"),
      field("exam_url", "考试链接 / Exam Link", "url", false, false, "考试或查询入口"),
    ],
  },
];