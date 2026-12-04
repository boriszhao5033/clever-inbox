import type { LocaleCode, PatchOperation, StoredReport } from "../../index";
import type { TrackedProject, NewProjectInput } from "../state/projectStore";
import { getProjectsSnapshot, projectActions } from "../state/projectStore";
import { getMemorySnapshot, memoryActions } from "../state/memoryStore";
import { getEmailOverride, saveEmailOverride } from "../state/manualOverrideStore";
import type { DemoAccountId } from "./demoFixtures";
import { ACCOUNT_PERSONAL, ACCOUNT_UNI, DEMO_BATCH_ID, buildDemoEmails, buildDemoItems, emailIdOf } from "./demoFixtures";
import { DEMO_ENDPOINT_URL, DEMO_STARTER_RULES } from "./demoResponder";
import { engine, isMailClientEnv, queries, store } from "./runtime";
async function ensureDemoRules(): Promise<void> {
  const config = await queries.getConfig();
  const existingIds = new Set(config.rules.map((rule) => rule.id));
  const operations: PatchOperation[] = [];
  for (const rule of DEMO_STARTER_RULES) {
    if (!existingIds.has(rule.id)) operations.push({ op: "add_rule", rule });
  }
  if (operations.length === 0) return;
  const patch = { patch_version: 1, summary: "Load offline demo categories", operations };
  await queries.previewPatch(patch);
  await engine.applyPatch(patch);
}

async function ensureDemoKey(locale: LocaleCode): Promise<void> {
  const masked = await queries.listMaskedSlots();
  const tier1 = masked.find((row) => row.slot === "tier1");
  if (tier1?.hasApiKey === true) return;
  const name = locale.startsWith("zh") ? "离线演示" : "Offline Demo";
  const key = await store.saveNamedKey({ name, baseUrl: DEMO_ENDPOINT_URL, apiKey: "offline-demo-key" });
  await store.saveSlotBinding({ slot: "tier1", keyId: key.id, model: "clever-demo" });
}


export const GOLDEN_REPORT_ID = "report_demo_golden_today";

const LEGACY_ACCOUNT_IDS = ["acc_uni", "acc_personal"] as const;

export async function cleanupLegacyDemoData(): Promise<void> {
  const legacy = await store.emails.where("accountId").anyOf([...LEGACY_ACCOUNT_IDS]).toArray();
  if (legacy.length === 0) return;
  const emailIds = legacy.map((email) => email.id);
  await store.items.where("emailId").anyOf(emailIds).delete();
  await store.emails.bulkDelete(emailIds);
}

export async function seedGoldenEmails(): Promise<void> {
  await store.emails.bulkPut(buildDemoEmails());
  await store.items.bulkPut(buildDemoItems());
}

function englishBrief(): string {
  return [
    "# Today's Briefing",
    "",
    "## High Priority",
    "- NovaBank login verification code 839204 is verified and expires in 5 minutes; use it now.",
    "- COMP9417 final assessment: verified query code EXAM-2027-5591 with deadline 2026-12-18 23:59 AEDT.",
    "- Electricity bill BILL-2026-1188: extracted AUD 248.60 does not match the invoice AUD 284.60 and is flagged in red; due 2026-12-10.",
    "",
    "## Internship Pipeline",
    "- The 2027 Summer Internship spans both mailboxes: Applied, Online Assessment, Interview, Final Interview, Offer, Onboarding.",
    "- Offer: AUD 62,400 pro-rata + 12% super; accept by 2026-11-24 and finish onboarding by 2026-12-08.",
    "",
    "## Rental Highlights",
    "- 12 Barker St at $720/week (900 m to UNSW) is chosen; viewing confirmed 2026-11-27 17:30 AEDT.",
    "- 45 Anzac Parade at $810/week and 8/21 Duke St at $680/week remain on the shortlist.",
    "",
    "## Custom Summary",
    "- 24 golden emails across 2 accounts, with 4 ignored promotions quarantined.",
    "- One Aurora Energy extraction failure (LLMTimeoutError) is waiting for retry.",
    "",
    "## Next Actions",
    "- Use OTP 839204 before it expires.",
    "- Accept the internship offer and complete onboarding.",
    "- Pay the AUD 3,120 bond by 2026-12-05.",
  ].join("\n");
}

function chineseBrief(): string {
  return [
    "# 今日简报",
    "",
    "## 高优先级",
    "- NovaBank 登录验证码 839204 已验证，5 分钟内有效，请立即使用。",
    "- COMP9417 期末评估：查询码 EXAM-2027-5591 已验证，截止时间 2026-12-18 23:59 AEDT。",
    "- 电费账单 BILL-2026-1188：提取金额 AUD 248.60 与发票金额 AUD 284.60 不一致，已用红色标出；截止 2026-12-10。",
    "",
    "## 实习进度",
    "- 2027 暑期实习横跨两个邮箱：已申请、在线测评、面试、终面、Offer、入职准备。",
    "- Offer：AUD 62,400 按比例折算 + 12% 养老金；请在 2026-11-24 前接受，并在 2026-12-08 前完成入职清单。",
    "",
    "## 租房要点",
    "- 已选定 12 Barker St，周租 $720（距 UNSW 900 米）；看房确认时间为 2026-11-27 17:30 AEDT。",
    "- 45 Anzac Parade 周租 $810 与 8/21 Duke St 周租 $680 仍在候选名单中。",
    "",
    "## 自定义摘要",
    "- 两个账户共 24 封黄金测试邮件，另有 4 封广告推广已被隔离。",
    "- 一封 Aurora Energy 邮件提取失败（LLMTimeoutError），等待重试。",
    "",
    "## 后续行动",
    "- 在过期前使用验证码 839204。",
    "- 接受实习 Offer 并完成入职准备。",
    "- 在 2026-12-05 前支付 AUD 3,120 押金。",
  ].join("\n");
}

export async function seedGoldenReport(locale: LocaleCode): Promise<void> {
  const items = buildDemoItems();
  const itemIds = items.map((item) => item.id);
  const timestamps = items.map((item) => item.receivedAt);
  const coveredFromTs = timestamps.length === 0 ? Date.now() : Math.min(...timestamps);
  const coveredToTs = timestamps.length === 0 ? Date.now() : Math.max(...timestamps);
  const chinese = locale.toLowerCase().startsWith("zh");
  const report: StoredReport = {
    id: GOLDEN_REPORT_ID,
    createdAt: Date.now(),
    batchId: DEMO_BATCH_ID,
    markdown: chinese ? chineseBrief() : englishBrief(),
    coveredFromTs,
    coveredToTs,
    itemIds,
    outputLanguage: locale,
  };
  await store.reports.put(report);
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  return String(value);
}

function ensureProject(name: string, input: Omit<NewProjectInput, "name">): TrackedProject {
  const existing = getProjectsSnapshot().find((project) => project.name === name);
  if (existing === undefined) return projectActions.createProject({ ...input, name });
  if (existing.rows.length === 0) {
    projectActions.updateProject(existing.id, {
      description: input.description,
      linkedRuleIds: input.linkedRuleIds,
      columns: input.columns,
      rows: input.rows,
    });
    return getProjectsSnapshot().find((project) => project.id === existing.id) ?? existing;
  }
  return existing;
}

interface InternRowSpec {
  key: string;
  account: DemoAccountId;
  highlight?: "emerald" | "amber";
}

const INTERN_ROWS: readonly InternRowSpec[] = [
  { key: "intern_apply", account: ACCOUNT_UNI },
  { key: "intern_oa", account: ACCOUNT_UNI },
  { key: "intern_interview", account: ACCOUNT_UNI },
  { key: "intern_final", account: ACCOUNT_PERSONAL },
  { key: "intern_offer", account: ACCOUNT_PERSONAL, highlight: "emerald" },
  { key: "intern_onboarding", account: ACCOUNT_PERSONAL, highlight: "amber" },
];

export function seedGoldenProjects(): string {
  const emails = buildDemoEmails();
  const items = buildDemoItems();
  const emailById = new Map(emails.map((email) => [email.id, email] as const));
  const itemByEmail = new Map(items.map((item) => [item.emailId, item] as const));

  const internRows = INTERN_ROWS.map((spec) => {
    const emailId = emailIdOf(spec.account, spec.key);
    const email = emailById.get(emailId);
    const fields = itemByEmail.get(emailId)?.fields ?? {};
    return {
      id: `row_demo_${spec.key}`,
      emailId,
      cells: {
        company: textOf(fields["company"]),
        stage: textOf(fields["stage"]),
        received: email === undefined ? "" : new Date(email.receivedAt).toISOString().slice(0, 10),
        deadline: textOf(fields["deadline"]),
        salary: textOf(fields["salary"]),
        location: textOf(fields["location"]),
        next_action: textOf(fields["next_action"]),
        account: email?.accountName ?? "",
      },
      ...(spec.highlight === undefined ? {} : { highlight: spec.highlight }),
    };
  });
  const intern = ensureProject("2027 Summer Internship", {
    description: "Cross-account 2027 internship pipeline from application through onboarding.",
    linkedRuleIds: ["rule_internship"],
    keywordFilters: ["2027 Summer Internship", "NovaTech"],
    columns: [
      { key: "company", label: "Company" },
      { key: "stage", label: "Stage" },
      { key: "received", label: "Received" },
      { key: "deadline", label: "Deadline" },
      { key: "salary", label: "Salary" },
      { key: "location", label: "Location" },
      { key: "next_action", label: "Next Action" },
      { key: "account", label: "Account" },
    ],
    rows: internRows,
  });
  for (const spec of INTERN_ROWS) projectActions.includeEmail(intern.id, emailIdOf(spec.account, spec.key));
  projectActions.excludeEmail(intern.id, emailIdOf(ACCOUNT_UNI, "five_tags"));
  projectActions.excludeEmail(intern.id, emailIdOf(ACCOUNT_UNI, "mentor_followup"));

  interface RentalRowSpec {
    id: string;
    key: string;
    highlight?: "emerald" | "amber";
    cells: Record<string, string>;
  }
  const rentalRows: readonly RentalRowSpec[] = [
    { id: "row_demo_rent_barker", key: "rent_barker", highlight: "emerald" as const, cells: { address: "12 Barker St, Kensington NSW 2033", rent: "$720/week", distance: "900 m to UNSW", utilities: "Water included; electricity extra", status: "Chosen" } },
    { id: "row_demo_rent_anzac", key: "rent_anzac", cells: { address: "45 Anzac Parade, Kensington NSW 2033", rent: "$810/week", distance: "350 m to UNSW", utilities: "All utilities included", status: "Shortlist" } },
    { id: "row_demo_rent_duke", key: "rent_duke", cells: { address: "8/21 Duke St, Kensington NSW 2033", rent: "$680/week", distance: "1.4 km to UNSW", utilities: "No utilities included", status: "Shortlist" } },
    { id: "row_demo_rent_viewing", key: "rent_viewing", cells: { address: "12 Barker St, Kensington NSW 2033", rent: "", distance: "", utilities: "", status: "Confirmed" } },
    { id: "row_demo_rent_bond", key: "rent_bond", highlight: "amber" as const, cells: { address: "12 Barker St, Kensington NSW 2033", rent: "AUD 3,120 (4 weeks)", distance: "", utilities: "", status: "Deposit due" } },
  ];
  const rental = ensureProject("Rental & Moving", {
    description: "Kensington rental shortlist, inspection, and bond tracking for the move.",
    linkedRuleIds: ["rule_rental"],
    keywordFilters: ["Barker St", "Anzac Parade", "Duke St"],
    columns: [
      { key: "address", label: "Address" },
      { key: "rent", label: "Rent" },
      { key: "distance", label: "Distance" },
      { key: "utilities", label: "Utilities" },
      { key: "status", label: "Status" },
    ],
    rows: rentalRows.map((row) => ({
      id: row.id,
      emailId: emailIdOf(ACCOUNT_PERSONAL, row.key),
      cells: row.cells,
      ...(row.highlight === undefined ? {} : { highlight: row.highlight }),
    })),
  });
  for (const row of rentalRows) projectActions.includeEmail(rental.id, emailIdOf(ACCOUNT_PERSONAL, row.key));
  projectActions.excludeEmail(rental.id, emailIdOf(ACCOUNT_UNI, "five_tags"));

  return intern.id;
}

export function seedGoldenMemories(internshipProjectId: string): void {
  const existingIds = new Set(getMemorySnapshot().map((note) => note.id));
  if (!existingIds.has("mem_demo_global_verify")) {
    memoryActions.upsertNote({
      id: "mem_demo_global_verify",
      title: "Global: verification first",
      content: "Always surface verified codes and flag mismatch fields in red before anything else.",
      scope: "global",
      pinned: true,
    });
  }
  if (!existingIds.has("mem_demo_project_internship")) {
    memoryActions.upsertNote({
      id: "mem_demo_project_internship",
      title: "2027 Summer Internship: offer focus",
      content: "Track the 2027 Summer Internship across both mailboxes. The offer is AUD 62,400 pro-rata + 12% super, acceptance is due 2026-11-24, and onboarding finishes 2026-12-08.",
      scope: `project:${internshipProjectId}`,
    });
  }
  if (!existingIds.has("mem_demo_rule_exam")) {
    memoryActions.upsertNote({
      id: "mem_demo_rule_exam",
      title: "Exam DDL rule",
      content: "Surface exam query codes with exact verification and always show the AEDT deadline next to the course code.",
      scope: "rule:rule_exam_ddl",
    });
  }
  if (!existingIds.has("mem_demo_chat_scratch")) {
    memoryActions.upsertNote({
      id: "mem_demo_chat_scratch",
      title: "Chat scratchpad",
      content: "Chat-only scratchpad: temporary notes that are never injected into report background memory.",
      scope: "chat_only",
    });
  }
}

export function seedGoldenLockedOverride(): void {
  const emailId = emailIdOf(ACCOUNT_UNI, "locked_project");
  if (getEmailOverride(emailId) !== undefined) return;
  saveEmailOverride({
    emailId,
    user_locked: true,
    ruleId: "rule_course_hw",
    extraTags: ["manual-lock"],
    priority: "high",
    importanceScore: 10,
    title: "Manually locked: COMP9517 group brief",
    fields: { course_code: "COMP9517", assignment_code: "COMP9517-GROUP", deadline_text: "2026-12-10 23:59 AEDT" },
    updatedAt: Date.now(),
  });
}

export async function loadOfflineDemoWorkspace(locale: LocaleCode): Promise<boolean> {
  if (isMailClientEnv) return false;
  await ensureDemoRules();
  await ensureDemoKey(locale);
  await cleanupLegacyDemoData();
  await seedGoldenEmails();
  await seedGoldenReport(locale);
  const internshipProjectId = seedGoldenProjects();
  seedGoldenMemories(internshipProjectId);
  seedGoldenLockedOverride();
  return true;
}
