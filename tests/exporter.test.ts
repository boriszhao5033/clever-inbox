import { afterEach, describe, expect, it } from "vitest";
import { MockAdapter } from "../src/adapters/mock";
import {
  ThunderbirdAdapter,
  type TbMessageHeader,
  type TbMessagePage,
  type TbMimePart,
  type ThunderbirdMessenger,
} from "../src/adapters/thunderbird";
import { createCoreEngine, createCoreQueries } from "../src/core/engine";
import { CleverInboxStore } from "../src/core/store";
import { t } from "../src/i18n";
import type { Rule, SlotName } from "../src/types/config";
import { createDefaultConfig } from "../src/presets/defaultRules";
import type { ExtractedItem, StoredEmail, StoredReport } from "../src/types/email";

const DAY = 86_400_000;
const BASE = 1_700_000_000_000;
const ALL = { mode: "date_range", fromTs: 0, toTs: Number.MAX_SAFE_INTEGER } as const;
const SLOTS: readonly SlotName[] = ["tier1", "tier2", "tier3", "vision", "table_organize", "rule_plan", "config_optimize", "chat"];
const stores: CleverInboxStore[] = [];
let counter = 0;

function createStore(): CleverInboxStore {
  counter += 1;
  const store = new CleverInboxStore(`ExporterTest-${counter}`);
  stores.push(store);
  return store;
}
afterEach(async () => {
  for (const store of stores.splice(0)) await store.delete();
});

function slot(slotName: SlotName, baseUrl: string, apiKey: string): { slot: SlotName; baseUrl: string; apiKey: string; model: string } {
  return { slot: slotName, baseUrl, apiKey, model: "test-model" };
}

function email(id: string, receivedAt: number, batchId: string, sender: string): StoredEmail {
  return {
    id, accountId: "acc1", accountName: "Primary", folderName: "Inbox", folderType: "inbox",
    subject: `Subject ${id}`, sender, receivedAt, cleanMarkdown: `Body ${id} [LINK_1]`,
    rawPlainText: `Body ${id}`, linkMap: { LINK_1: "https://example.com/apply" },
    attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "tier2_done", syncBatchId: batchId, isIgnored: false,
  };
}

function item(id: string, emailId: string, ruleId: string | null, receivedAt: number, importanceScore: number, title: string, summary: string): ExtractedItem {
  return {
    id, emailId, ruleId, syncBatchId: "b1", receivedAt, title, summary, reason: "reason",
    importanceScore, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
  };
}

async function seedData(store: CleverInboxStore): Promise<void> {
  const rules: Rule[] = [
    { id: "rule_course_hw", name: "Course & Homework", enabled: true, override_spam: false, priority: "high", match_hint: "course", display_mode: "alert_card", custom_fields: [] },
    { id: "rule_rental", name: "Rental Listings", enabled: true, override_spam: true, priority: "medium", match_hint: "rental", display_mode: "table_row", custom_fields: [] },
    { id: "rule_internship", name: "Internships & Career", enabled: true, override_spam: true, priority: "medium", match_hint: "career", display_mode: "table_row", custom_fields: [] },
  ];
  await store.config.put({ key: "active", config: { ...createDefaultConfig({ uiLocale: "en-US" }), rules }, updatedAt: Date.now() });
  await store.emails.bulkPut([
    email("e1", BASE, "b1", "alice@corp.com"),
    email("e2", BASE + DAY, "b1", "bob@rental.com"),
    email("e3", BASE + 2 * DAY, "b2", "alice@corp.com"),
    email("e4", BASE + 3 * DAY, "b2", "carol@news.com"),
  ]);
  await store.items.bulkPut([
    item("i1", "e1", "rule_course_hw", BASE, 4, "Alpha lecture", "homework due soon"),
    item("i2", "e2", "rule_rental", BASE + DAY, 9, "Rental listing", "address street"),
    item("i3", "e3", "rule_course_hw", BASE + 2 * DAY, 7, "Beta assignment", "assignment due"),
    item("i4", "e4", "rule_internship", BASE + 3 * DAY, 8, "Career fair", "career internship"),
  ]);
}

function createFetch(content: string): { fetchImpl: typeof fetch; bodies: string[] } {
  const bodies: string[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    if (typeof init?.body === "string") bodies.push(init.body);
    return { status: 200, ok: true, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) } as Response;
  };
  return { fetchImpl, bodies };
}

describe("frozen CoreEngineAPI and CoreReadQueries", () => {
  it("freezes six commands and exposes masked, sorted read queries", async () => {
    const store = createStore();
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]) });
    expect(Object.keys(engine).sort()).toEqual(["applyPatch", "exportData", "generateReport", "rerunAI", "setIgnored", "syncNew"]);
    expect(Object.isFrozen(engine)).toBe(true);
    const canary = "sk-READ-QUERY-CANARY";
    for (const name of SLOTS) await store.saveSecret(slot(name, "https://secret-gateway.internal.local/v1", canary));
    await seedData(store);
    const reports: StoredReport[] = [
      { id: "r1", createdAt: 10, markdown: "old", coveredFromTs: BASE, coveredToTs: BASE, itemIds: [], outputLanguage: "en-US", truncatedCount: 0 },
      { id: "r2", createdAt: 20, markdown: "new", coveredFromTs: BASE, coveredToTs: BASE + DAY, itemIds: [], outputLanguage: "en-US", truncatedCount: 0 },
    ];
    await store.reports.bulkPut(reports);
    const queries = createCoreQueries(store);
    const masked = await queries.listMaskedSlots();
    expect(masked).toHaveLength(8);
    for (const row of masked) {
      expect(row.hasApiKey).toBe(true);
      expect("apiKey" in row).toBe(false);
    }
    expect(JSON.stringify(masked)).not.toContain(canary);
    expect((await queries.listEmails()).map((entry) => entry.id)).toEqual(["e4", "e3", "e2", "e1"]);
    expect((await queries.listItems()).map((entry) => entry.id)).toEqual(["i2", "i4", "i3", "i1"]);
    expect((await queries.listReports()).map((entry) => entry.id)).toEqual(["r2", "r1"]);
    const preview = await queries.previewPatch({ patch_version: 1, summary: "bump", operations: [{ op: "update_global", changes: { tier2_threshold: 8 } }] });
    expect(preview.previewConfig.global.tier2_threshold).toBe(8);
    const pack = await queries.buildAIPack("zh-CN");
    expect(pack).toContain(t("zh-CN", "aipack.title"));
    expect(pack).not.toContain(canary);
    expect(pack).not.toContain("secret-gateway.internal.local");
  });
});

describe("Tier 3 generateReport", () => {
  it("honors batch, date_range, since_last_report, and field filters", async () => {
    const store = createStore();
    await store.saveSecret(slot("tier1", "https://llm.test/v1", "sk-test"));
    await seedData(store);
    await store.reports.put({ id: "seed", createdAt: 1, markdown: "seed", coveredFromTs: BASE, coveredToTs: BASE + DAY, itemIds: [], outputLanguage: "en-US", truncatedCount: 0 });
    const llm = createFetch("report body");
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), llmOptions: { fetchImpl: llm.fetchImpl, baseBackoffMs: 1 } });
    const since = await engine.generateReport({ timeScope: { mode: "since_last_report" } });
    expect(since.itemIds).toEqual(["i4", "i3"]);
    const batch = await engine.generateReport({ timeScope: { mode: "batch", batchId: "b1" } });
    expect(batch.itemIds).toEqual(["i2", "i1"]);
    const range = await engine.generateReport({ timeScope: { mode: "date_range", fromTs: BASE + DAY, toTs: BASE + 2 * DAY } });
    expect(range.itemIds).toEqual(["i2", "i3"]);
    const sender = await engine.generateReport({ timeScope: ALL, filters: { senderQueries: ["alice"] } });
    expect(sender.itemIds).toEqual(["i3", "i1"]);
    const rules = await engine.generateReport({ timeScope: ALL, filters: { ruleIds: ["rule_course_hw"] } });
    expect(rules.itemIds).toEqual(["i3", "i1"]);
    const keyword = await engine.generateReport({ timeScope: ALL, filters: { eventKeyword: "career" } });
    expect(keyword.itemIds).toEqual(["i4"]);
  });
  it("truncates to maxInputChars keeping top importance without raw HTML", async () => {
    const store = createStore();
    await store.saveSecret(slot("tier1", "https://llm.test/v1", "sk-test"));
    await seedData(store);
    const llm = createFetch("report body");
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), llmOptions: { fetchImpl: llm.fetchImpl, baseBackoffMs: 1 } });
    const report = await engine.generateReport({ timeScope: ALL, maxInputChars: 350 });
    expect(report.truncatedCount ?? 0).toBeGreaterThan(0);
    expect(report.itemIds[0]).toBe("i2");
    expect(report.itemIds.length).toBeLessThan(4);
    expect(report.truncatedCount).toBe(4 - report.itemIds.length);
    const passed = llm.bodies.join("\n");
    expect(passed).not.toContain("<html");
    expect(passed).not.toContain("<p>");
    expect(passed).not.toContain("<div");
  });
});

describe("exportData modes", () => {
  it("exports all five modes without canary secrets, gateway URLs, or link tokens", async () => {
    const store = createStore();
    const canary = "sk-EXPORT-CANARY-SECRET-7788";
    const gateway = "https://secret-llm.internal.local/v1";
    for (const name of SLOTS) await store.saveSecret(slot(name, gateway, canary));
    await seedData(store);
    await store.reports.put({ id: "rep1", createdAt: 5, batchId: "b1", markdown: "Executive summary", coveredFromTs: BASE, coveredToTs: BASE + DAY, itemIds: ["i1", "i2"], outputLanguage: "en-US", truncatedCount: 1 });
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]) });
    const cleaned = await engine.exportData({ kind: "cleaned_md" });
    const itemMd = await engine.exportData({ kind: "ai_processed_md" });
    const itemJson = await engine.exportData({ kind: "ai_processed_json" });
    const report = await engine.exportData({ kind: "report_md", reportId: "rep1" });
    const bundle = await engine.exportData({ kind: "llm_knowledge_bundle" });
    expect(cleaned.content).toContain("Subject e1");
    expect(itemMd.content).toContain("Rule: Course & Homework (rule_course_hw)");
    const parsed: unknown = JSON.parse(itemJson.content);
    expect(parsed).toMatchObject({ record_count: 4 });
    for (const field of ['report_id: "rep1"', 'batch_id: "b1"', "item_count: 2", "truncated_count: 1", 'output_language: "en-US"']) {
      expect(report.content).toContain(field);
    }
    expect(bundle.content).toContain(t("en-US", "export.guide_title"));
    expect(bundle.content).toContain("Rule counts:");
    expect(bundle.content.indexOf("Alpha lecture")).toBeLessThan(bundle.content.indexOf("Beta assignment"));
    for (const payload of [cleaned.content, itemMd.content, itemJson.content, report.content, bundle.content]) {
      expect(payload).not.toContain(canary);
      expect(payload).not.toContain(gateway);
      expect(payload).not.toMatch(/LINK_\d+/);
    }
  });
});

describe("ThunderbirdAdapter", () => {
  it("scans only Inbox, extracts MIME parts, and opens deterministic ids", async () => {
    const opens: Array<{ messageId: number; active?: boolean }> = [];
    const listCalls: string[] = [];
    const header = (id: number, hmid: string): TbMessageHeader => ({
      id, headerMessageId: hmid, author: "sender@test.local", subject: `S${id}`,
      date: "2024-01-02T03:04:05.000Z", folder: { id: "f-inbox", name: "Inbox", accountId: "acc1" },
    });
    const pages = new Map<string, TbMessagePage>([
      ["f-inbox", { id: "page2", messages: [header(101, "m1@test.local")] }],
      ["page2", { messages: [header(102, "m2@test.local")] }],
      ["f-sent", { messages: [header(201, "s1@test.local")] }],
      ["f-junk", { messages: [header(301, "j1@test.local")] }],
      ["f-trash", { messages: [header(401, "t1@test.local")] }],
    ]);
    const bigBody = "A".repeat(30_000);
    const full: TbMimePart = { contentType: "multipart/mixed", parts: [
      { contentType: "multipart/alternative", parts: [
        { contentType: "text/html", body: "<p>Hello</p>" },
        { contentType: "text/plain", body: "Hello plain" },
      ] },
      { contentType: "image/png", size: 20_000, body: bigBody, headers: { "content-disposition": ["inline"] } },
      { contentType: "image/gif", size: 100, body: "R0lGOD", headers: { "content-disposition": ["inline"] } },
      { contentType: "application/pdf", name: "invoice.pdf", size: 2048, headers: { "content-disposition": ["attachment"] } },
      { contentType: "multipart/related", parts: [
        { contentType: "image/jpeg", size: 18_000, body: bigBody, name: "photo.jpg", headers: { "content-disposition": ["inline"] } },
      ] },
    ] };
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc1", name: "Primary", folders: [
        { id: "f-inbox", name: "Inbox", type: "inbox" },
        { id: "f-sent", name: "Sent", type: "sent" },
        { id: "f-junk", name: "Junk", type: "junk" },
        { id: "f-trash", name: "Trash", type: "trash" },
      ] }] },
      messages: {
        list: async (folder) => { const id = typeof folder === "string" ? folder : folder.id ?? ""; listCalls.push(id); return pages.get(id) ?? { messages: [] }; },
        continueList: async (pageId) => pages.get(pageId) ?? { messages: [] },
        get: async () => header(101, "m1@test.local"),
        getFull: async () => full,
      },
      messageDisplay: { open: async (options) => { opens.push(options); return true; } },
    };
    const adapter = new ThunderbirdAdapter({ messenger });
    const metas = await adapter.listNew([]);
    expect(listCalls).toEqual(["f-inbox"]);
    expect(metas.map((meta) => meta.id)).toEqual(["acc1::m1@test.local", "acc1::m2@test.local"]);
    const raw = await adapter.getRaw("acc1::m1@test.local");
    expect(raw.htmlBody).toContain("Hello");
    expect(raw.textBody).toContain("Hello plain");
    expect(raw.inlineImageCount).toBe(3);
    expect(raw.largeImages.map((image) => image.estimatedBytes)).toEqual([20_000, 18_000]);
    expect(raw.attachments.map((attachment) => attachment.name)).toEqual(["invoice.pdf"]);
    expect(raw.accountName).toBe("Primary");
    expect(raw.folderName).toBe("Inbox");
    expect(raw.receivedAt).toBe(Date.parse("2024-01-02T03:04:05.000Z"));
    await adapter.openInClient("acc1::m1@test.local");
    expect(opens).toEqual([{ messageId: 101, active: true }]);
  });
});