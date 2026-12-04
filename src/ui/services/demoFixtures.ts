import type { ExtractedItem, StoredEmail, VerifyStatus } from "../../index";
import type { DemoEmailSpec } from "./demoFixtureTypes";
import { ACCOUNT_NAMES, DEMO_BATCH_ID, emailIdOf } from "./demoFixtureTypes";
import { DEMO_FIXTURES_A } from "./demoFixturesA";
import { DEMO_FIXTURES_B } from "./demoFixturesB";
import { DEMO_FIXTURES_C } from "./demoFixturesC";
import { DEMO_FIXTURES_D } from "./demoFixturesD";

export const DEMO_EMAIL_SPECS: readonly DemoEmailSpec[] = [
  ...DEMO_FIXTURES_A,
  ...DEMO_FIXTURES_B,
  ...DEMO_FIXTURES_C,
  ...DEMO_FIXTURES_D,
];

function verifyFor(
  fields: Record<string, unknown>,
  overrides: Record<string, VerifyStatus> | undefined,
): Record<string, VerifyStatus> {
  const map: Record<string, VerifyStatus> = {};
  for (const [key, value] of Object.entries(fields)) {
    if (typeof value === "string") {
      if (value.trim().length > 0) map[key] = "verified";
    } else if (typeof value === "number" || typeof value === "boolean") {
      map[key] = "verified";
    }
  }
  return { ...map, ...(overrides ?? {}) };
}

export function buildDemoEmails(specs: readonly DemoEmailSpec[] = DEMO_EMAIL_SPECS): StoredEmail[] {
  return specs.map((spec) => {
    const email: StoredEmail = {
      id: emailIdOf(spec.accountId, spec.key),
      accountId: spec.accountId,
      accountName: ACCOUNT_NAMES[spec.accountId],
      folderName: "Inbox",
      folderType: "inbox",
      subject: spec.subject,
      sender: spec.sender,
      receivedAt: Date.parse(spec.receivedAt),
      cleanMarkdown: spec.body,
      rawPlainText: spec.body,
      linkMap: spec.linkMap ?? {},
      attachments: spec.attachments ?? [],
      inlineImageCount: 0,
      largeImages: [],
      specialType: spec.specialType ?? "normal",
      status: spec.status ?? "tier2_done",
      syncBatchId: DEMO_BATCH_ID,
      isIgnored: spec.isIgnored ?? false,
      ...(spec.otpCode === undefined ? {} : { otpCode: spec.otpCode }),
      ...(spec.otpSentence === undefined ? {} : { otpSentence: spec.otpSentence }),
      ...(spec.errorCode === undefined ? {} : { errorCode: spec.errorCode }),
      ...(spec.errorMsg === undefined ? {} : { errorMsg: spec.errorMsg }),
    };
    return email;
  });
}

export function buildDemoItems(specs: readonly DemoEmailSpec[] = DEMO_EMAIL_SPECS): ExtractedItem[] {
  return specs.map((spec) => {
    const emailId = emailIdOf(spec.accountId, spec.key);
    const ext: Record<string, unknown> = {};
    if (spec.item.extraTags !== undefined) ext["extra_tags"] = spec.item.extraTags;
    if (spec.item.userLocked === true) ext["user_locked"] = true;
    const item: ExtractedItem = {
      id: `${emailId}::item_0`,
      emailId,
      ruleId: spec.item.ruleId,
      syncBatchId: DEMO_BATCH_ID,
      receivedAt: Date.parse(spec.receivedAt),
      title: spec.item.title,
      summary: spec.item.summary,
      reason: spec.item.reason,
      importanceScore: spec.item.importanceScore,
      deadline: spec.item.deadline ?? null,
      actionUrl: spec.item.actionUrl ?? null,
      fields: spec.item.fields,
      verifyMap: verifyFor(spec.item.fields, spec.item.verifyMap),
      isIgnored: spec.item.isIgnored ?? spec.isIgnored ?? false,
      ext,
      ...(spec.item.noticeKey === undefined ? {} : { noticeKey: spec.item.noticeKey }),
      ...(spec.item.isParseFallback === true ? { isParseFallback: true } : {}),
    };
    return item;
  });
}