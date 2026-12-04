import type { LocaleCode, StoredReport } from "../../index";
import { buildDemoEmails, buildDemoItems } from "./demoFixtures";
import { DEMO_BATCH_ID } from "./demoFixtureTypes";
import { store } from "./runtime";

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