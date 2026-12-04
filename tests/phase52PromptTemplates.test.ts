import { describe, expect, it } from "vitest";
import { buildTier1Messages, buildTier2Messages } from "../src/core/prompts";
import { createDefaultConfig } from "../src/index";
import type { ChatMessage, RulesConfig, StoredEmail } from "../src/index";
import { buildAiPreprocessHeader } from "../src/ui/services/compactHtmlDistiller";
import type { CleaningTelemetry } from "../src/ui/services/emailContentCleaner";

function makeEmail(): StoredEmail {
  return {
    id: "email-1", accountId: "acc", accountName: "Acc", folderName: "Inbox",
    subject: "Elevator notice", sender: "manager@building.local",
    receivedAt: Date.parse("2026-03-01T00:00:00Z"),
    cleanMarkdown: "Elevator A is down.", rawPlainText: "Elevator A is down.",
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [],
    specialType: "normal", status: "fetched", syncBatchId: "b", isIgnored: false,
  };
}

function systemOf(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role === "system")
    .map((message) => (typeof message.content === "string" ? message.content : ""))
    .join("\n");
}

const baseConfig = createDefaultConfig({ uiLocale: "zh-CN" });
const config: RulesConfig = {
  ...baseConfig,
  global: { ...baseConfig.global, output_language: "zh-CN" },
};

describe("Phase 5.2 AI prompt templates", () => {
  const email = makeEmail();
  const tier1 = systemOf(buildTier1Messages(email, config));
  const tier2 = systemOf(buildTier2Messages(
    email,
    { temp_title: "title", excerpt: "excerpt", importance_score: 8, matched_rule_id: null, link_keys: [] },
    undefined,
    config,
    "2026-03-01T00:00:00Z",
  ));

  it("preserves the pipeline routing markers", () => {
    expect(tier1).toContain("Tier 1 catalog router");
    expect(tier2).toContain("Tier 2 field extractor");
  });

  it("documents the preprocessing headers and forbids copying them", () => {
    for (const system of [tier1, tier2]) {
      expect(system).toContain("[邮件预处理摘要]");
      expect(system).toContain("[⚠️ 预处理预警]");
      expect(system.toLowerCase()).toContain("never copy");
      expect(system).toContain("[附件列表]");
      expect(system).toContain("[日历邀请]");
      expect(system).toContain("[精简语义HTML骨架]");
    }
  });

  it("bans meta-narrative openings and embeds BLUF few-shot pairs", () => {
    for (const system of [tier1, tier2]) {
      expect(system).toContain("BLUF");
      expect(system).toContain("这是一封");
      expect(system).toContain("本邮件");
      expect(system).toContain("This email is about");
      expect(system).toContain("这是一封由物业经理发来的关于 A 栋电梯出现故障的通知邮件");
      expect(system).toContain("A栋电梯故障停运，预计明天修好。");
      expect(system).toContain("ACTL2131 论坛学生发帖感谢 Patrick，无待办。");
      expect(system).toContain("下周二 10:00 物业入户检查，需确认是否在家。");
      expect(system).toContain("UNSW 社团招新活动宣传（正文为海报图片，详情需看原图）。");
    }
  });

  it("marks the poster warning with the documented header token", () => {
    const telemetry: CleaningTelemetry = {
      rawHtmlChars: 3200, cleanedChars: 24, strippedMarkupRatio: 0.99, collapsedQuoteChars: 0,
      tableCount: 0, imageCount: 3, attachmentCount: 0, fragmentedLineRatio: 0,
      nonEmptyLineCount: 1, usedSource: "html",
    };
    const { header, hasPosterWarning } = buildAiPreprocessHeader(telemetry);
    expect(hasPosterWarning).toBe(true);
    expect(header).toContain("[邮件预处理摘要]");
    expect(header).toContain("[⚠️ 预处理预警]");
  });
});
