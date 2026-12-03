import type { CustomField, Rule } from "../../index";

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
    name: "课程作业 / Homework & Course",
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
    name: "租房 / Rental",
    enabled: true,
    override_spam: true,
    priority: "medium",
    match_hint: "租房信息、看房邀请与租金报价。/ Rental listings, inspections, and weekly rent offers.",
    display_mode: "table_row",
    color: "#059669",
    custom_fields: [
      field("address", "地址 / Address", "string", true, true, "房源地址"),
      field("rent", "租金 / Rent", "string", true, true, "周租或月租金额"),
      field("inspection_url", "看房链接 / Inspection Link", "url", false, false, "预约看房入口"),
    ],
  },
  {
    id: "rule_internship",
    name: "实习与活动 / Career & Events",
    enabled: true,
    override_spam: true,
    priority: "medium",
    match_hint: "招聘会、实习、讲座与工作坊等信息。/ Career fairs, internships, talks, and workshops.",
    display_mode: "compact_list",
    color: "#D97706",
    custom_fields: [
      field("event_name", "活动名称 / Event Name", "string", true, true, "活动标题"),
      field("venue", "地点 / Venue", "string", false, true, "活动地点"),
      field("event_time", "时间 / Time", "string", false, true, "活动时间"),
      field("event_url", "活动链接 / Event Link", "url", false, false, "报名或详情链接"),
    ],
  },
  {
    id: "rule_bills_otp",
    name: "账单与验证码 / Bills & Codes",
    enabled: true,
    override_spam: false,
    priority: "high",
    match_hint: "学费、注册缴费、账单与验证码通知。/ Tuition, registration fees, bills, and verification codes.",
    display_mode: "alert_card",
    color: "#DC2626",
    custom_fields: [
      field("reference", "参考编号 / Reference", "string", true, true, "注册或账单参考号"),
      field("due_date", "截止日期 / Due Date", "string", true, true, "缴费截止日期"),
      field("portal_url", "办理链接 / Portal Link", "url", false, false, "官方办理入口"),
    ],
  },
];