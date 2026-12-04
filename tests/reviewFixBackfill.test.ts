import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computeEmailId, createDefaultConfig } from "../src/index";
import type {
  CoreEngineAPI, GenerateReportParams, MailAdapter, RawEmail, StoredEmail, StoredReport,
} from "../src/index";
import { CleverInboxStore } from "../src/core/store";
import {
  bodyStore, clearEmailBodyExts, getEmailBodyExt, needsLegacyBodyBackfill, type StoredEmailBodyExt,
} from "../src/ui/services/emailBodyStore";
import { backfillLegacyBodies, persistDualFormatFromRaw } from "../src/ui/services/bodyBackfillService";
import { buildDeterministicMicroSummary } from "../src/ui/services/microSummaryService";
import { createPipelineEngine } from "../src/ui/services/pipelineEngine";
import { WindowedAdapter } from "../src/ui/services/windowedAdapter";
import type { CleaningTelemetry } from "../src/ui/services/emailContentCleaner";

const DAY_MS = 86_400_000;

const TELEMETRY: CleaningTelemetry = {
  rawHtmlChars: 100, cleanedChars: 80, strippedMarkupRatio: 0.2, collapsedQuoteChars: 0,
  tableCount: 0, imageCount: 0, attachmentCount: 0, fragmentedLineRatio: 0,
  nonEmptyLineCount: 3, usedSource: "html",
};

let store: CleverInboxStore;
let dbCounter = 0;

beforeEach(async () => {
  dbCounter += 1;
  store = new CleverInboxStore(`ReviewFixBackfill-${dbCounter}`);
  await clearEmailBodyExts();
});

afterEach(async () => {
  vi.restoreAllMocks();
  await store.delete();
});

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acc", accountName: "Account", folderName: "Inbox", subject: "Subject",
    sender: "Sender <sender@test.local>", receivedAt: Date.now(), cleanMarkdown: "",
    rawPlainText: "", linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [],
    specialType: "normal", status: "tier2_done", syncBatchId: "batch", isIgnored: false,
    ...overrides,
  };
}

function makeExt(emailId: string, overrides: Partial<StoredEmailBodyExt> = {}): StoredEmailBodyExt {
  return {
    emailId, bodyHtml: "", bodyPlain: "", attachmentsMeta: [], calendarEvent: null,
    forwardedMessages: [], cidMap: {}, ingestionStatus: "ok", bodySchemaVersion: 2,
    cleanViewMarkdown: "", telemetry: TELEMETRY, updatedAt: Date.now(), ...overrides,
  };
}

function makeRaw(overrides: Partial<RawEmail> & { id: string }): RawEmail {
  return {
    accountId: "acc", accountName: "Account", folderName: "Inbox", subject: "Subject",
    sender: "Sender <sender@test.local>", receivedAt: Date.now(), htmlBody: "<p>Hello body</p>",
    textBody: "Hello body", inlineImageCount: 0, largeImages: [], attachments: [], ...overrides,
  };
}

function makeRawEngine(): CoreEngineAPI {
  const report: StoredReport = {
    id: "report", createdAt: Date.now(), markdown: "", coveredFromTs: 0,
    coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US",
  };
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async () => ({ batchId: "rerun", processedCount: 0, failedCount: 0 }),
    generateReport: async (_params: GenerateReportParams) => report,
    setIgnored: async () => undefined,
    exportData: async () => ({ filename: "x.md", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
}

describe("needsLegacyBodyBackfill", () => {
  it("accepts a valid v2 record whose stored body text is populated", () => {
    const email = makeEmail({ id: "v2-populated", rawPlainText: "short" });
    const ext = makeExt(email.id, {
      bodyHtml: "", bodyPlain: "stored plain body", cleanViewMarkdown: "stored clean view",
    });
    expect(needsLegacyBodyBackfill(email, ext)).toBe(false);
  });

  it("still flags a record whose stored body is genuinely empty", () => {
    const email = makeEmail({ id: "v2-empty", rawPlainText: "short" });
    const ext = makeExt(email.id, { bodyHtml: " ", bodyPlain: "", cleanViewMarkdown: "" });
    expect(needsLegacyBodyBackfill(email, ext)).toBe(true);
  });
});

describe("backfillLegacyBodies window and cap", () => {
  it("fetches only in-window candidates up to the cap", async () => {
    const now = Date.now();
    const emails = [
      makeEmail({ id: "a-now", receivedAt: now - DAY_MS }),
      makeEmail({ id: "b-now", receivedAt: now - 10 * DAY_MS }),
      makeEmail({ id: "c-old", receivedAt: now - 100 * DAY_MS }),
      makeEmail({ id: "d-now", receivedAt: now - 2 * DAY_MS }),
    ];
    await store.emails.bulkPut(emails);
    const raws = new Map<string, RawEmail>();
    for (const email of emails) {
      raws.set(email.id, makeRaw({ id: email.id, subject: email.subject, receivedAt: email.receivedAt }));
    }
    const calls: string[] = [];
    const adapter: MailAdapter = {
      listNew: async () => [],
      getRaw: async (messageId) => {
        calls.push(messageId);
        const raw = raws.get(messageId);
        if (raw === undefined) throw new Error(`missing raw ${messageId}`);
        return raw;
      },
      refetchRawEmail: async (target) => {
        calls.push(target.id);
        return raws.get(target.id) ?? null;
      },
      openInClient: async () => undefined,
    };
    const result = await backfillLegacyBodies(
      { store, adapter },
      { minReceivedAt: now - 30 * DAY_MS, limit: 2 },
    );
    expect(calls).toEqual(["a-now", "b-now"]);
    expect(result.scanned).toBe(2);
    expect(result.updated).toBe(2);
    expect(await getEmailBodyExt("c-old")).toBeUndefined();
  });
});

describe("single persistence owner", () => {
  it("writes the body extension exactly once during a pipeline pre-ingest", async () => {
    const draft = makeRaw({
      id: "", headerMessageId: "<single-owner@test.local>", platformMessageId: "tb-1",
    });
    const emailId = await computeEmailId(draft);
    const raw: RawEmail = { ...draft, id: emailId };
    const meta = {
      id: emailId, platformMessageId: "tb-1", headerMessageId: raw.headerMessageId,
      accountId: raw.accountId, accountName: raw.accountName, folderName: raw.folderName,
      subject: raw.subject, sender: raw.sender, receivedAt: raw.receivedAt,
    };
    const inner: MailAdapter = {
      listNew: async () => [meta],
      getRaw: async () => raw,
      openInClient: async () => undefined,
    };
    const wrapped = new WindowedAdapter(inner);
    wrapped.setOnRawFetched(async (fetched, context) => {
      const id = context?.emailId ?? fetched.id;
      const existing = await store.emails.get(id);
      await persistDualFormatFromRaw(store, { ...fetched, id }, [], existing);
    });
    const put = vi.spyOn(bodyStore.bodies, "put");
    const pipeline = createPipelineEngine({
      rawEngine: makeRawEngine(), store, adapter: wrapped, locale: "en-US",
    });
    await pipeline.syncNew({});
    const writtenForEmail = put.mock.calls
      .map((call) => call[0] as StoredEmailBodyExt)
      .filter((record) => record.emailId === emailId);
    expect(writtenForEmail).toHaveLength(1);
    expect(await getEmailBodyExt(emailId)).toBeDefined();
    expect(await store.emails.get(emailId)).toBeDefined();
  });

  it("skips the body write when identical raw data is persisted twice", async () => {
    const draft = makeRaw({ id: "", headerMessageId: "<idempotent@test.local>" });
    const raw: RawEmail = { ...draft, id: await computeEmailId(draft) };
    const put = vi.spyOn(bodyStore.bodies, "put");
    await persistDualFormatFromRaw(store, raw, []);
    await persistDualFormatFromRaw(store, raw, []);
    expect(put).toHaveBeenCalledTimes(1);
  });
});

describe("deterministic micro summary fallback", () => {
  it("leads with the subject instead of meta narration", () => {
    const email = makeEmail({ id: "micro", subject: "Weekly Update", cleanMarkdown: "", rawPlainText: "" });
    const zh = buildDeterministicMicroSummary(email, undefined, "zh-CN");
    expect(zh.summary.startsWith("Weekly Update")).toBe(true);
    expect(zh.summary.startsWith("来自")).toBe(false);
    const en = buildDeterministicMicroSummary(email, undefined, "en-US");
    expect(en.summary.startsWith("Weekly Update")).toBe(true);
    expect(en.summary.startsWith("A message from")).toBe(false);
  });
});