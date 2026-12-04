import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  MockAdapter,
  ThunderbirdAdapter,
  computeEmailId,
  createCoreEngine,
  createDefaultConfig,
  type CoreEngineAPI,
  type EmailMeta,
  type ExtractedItem,
  type MailAdapter,
  type RawEmail,
  type Rule,
  type RulePriority,
  type StoredEmail,
  type StoredReport,
} from "../src/index";
import type { CleaningTelemetry } from "../src/ui/services/emailContentCleaner";
import {
  CleverInboxBodyDB,
  bodyStore as globalBodyStore,
  type StoredEmailBodyExt,
} from "../src/ui/services/emailBodyStore";
import {
  ALL_CLEANUP_STAGES,
  classifyEmailCleanupStage,
  clearAllTombstoneRecords,
  countEmailsByStage,
  executeLocalCleanup,
  filterTombstoneRecords,
  planLocalCleanup,
  removeTombstoneRecords,
  type CleanupStage,
  type LocalCleanupFilter,
} from "../src/ui/services/localCleanupEngine";
import {
  backfillLegacyBodies,
  backfillSingleEmailBody,
  persistDualFormatFromRaw,
} from "../src/ui/services/bodyBackfillService";
import { createPipelineEngine } from "../src/ui/services/pipelineEngine";
import { WindowedAdapter } from "../src/ui/services/windowedAdapter";
import { forceReprocessEmails } from "../src/ui/services/reprocessService";
import { setCleanupRunning, stopActiveJob, store as runtimeStore } from "../src/ui/services/runtime";
import {
  getOverridesSnapshot,
  replaceAllOverrides,
  saveEmailOverride,
} from "../src/ui/state/manualOverrideStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";
import type { ThunderbirdMessenger, TbMimePart } from "../src/adapters/thunderbird";

const DAY = 86_400_000;
const BASE_TS = Date.UTC(2026, 0, 1);
let dbCounter = 0;
const openStores: CleverInboxStore[] = [];
const openBodyDbs: CleverInboxBodyDB[] = [];

function createStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase53CleanupStore-${dbCounter}`);
  openStores.push(store);
  return store;
}

function createBodyDb(): CleverInboxBodyDB {
  dbCounter += 1;
  const db = new CleverInboxBodyDB(`Phase53CleanupBody-${dbCounter}`);
  openBodyDbs.push(db);
  return db;
}

function makeTelemetry(): CleaningTelemetry {
  return {
    rawHtmlChars: 0, cleanedChars: 0, strippedMarkupRatio: 0, collapsedQuoteChars: 0,
    tableCount: 0, imageCount: 0, attachmentCount: 0, fragmentedLineRatio: 0,
    nonEmptyLineCount: 0, usedSource: "html",
  };
}

function makeBody(emailId: string): StoredEmailBodyExt {
  return {
    emailId, bodyHtml: "<p>body</p>", bodyPlain: "body", attachmentsMeta: [], calendarEvent: null,
    forwardedMessages: [], cidMap: {}, ingestionStatus: "ok", bodySchemaVersion: 2,
    cleanViewMarkdown: "body", telemetry: makeTelemetry(), updatedAt: Date.now(),
  };
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_a", accountName: "Account A", folderName: "Inbox", folderType: "inbox",
    subject: overrides.id, sender: "sender@test.local", receivedAt: BASE_TS,
    cleanMarkdown: "Body", rawPlainText: "Body", linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false, ...overrides,
  };
}

function makeItem(emailId: string, overrides: Partial<ExtractedItem> & { id: string }): ExtractedItem {
  return {
    emailId, ruleId: null, syncBatchId: "batch", receivedAt: BASE_TS, title: "Item", summary: "Summary",
    reason: "", importanceScore: 5, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function makeRule(overrides: Partial<Rule> & { id: string }): Rule {
  return {
    name: overrides.id, enabled: true, override_spam: false, priority: "medium",
    match_hint: "", display_mode: "compact_list", custom_fields: [], ...overrides,
  };
}

function makeReport(overrides: Partial<StoredReport> & { id: string }): StoredReport {
  return {
    createdAt: Date.now(), markdown: "", coveredFromTs: 0, coveredToTs: BASE_TS,
    itemIds: [], outputLanguage: "en-US", ...overrides,
  };
}

async function seedConfig(store: CleverInboxStore, rules: readonly Rule[] = []): Promise<void> {
  await store.config.put({
    key: "active",
    config: { ...createDefaultConfig({ uiLocale: "en-US" }), rules: [...rules] },
    updatedAt: Date.now(),
  });
}

function makeRawEmail(overrides: Partial<RawEmail> & { id: string }): RawEmail {
  return {
    platformMessageId: overrides.platformMessageId ?? overrides.id,
    headerMessageId: overrides.headerMessageId ?? `<${overrides.id}@test.local>`,
    accountId: overrides.accountId ?? "acct_a", accountName: overrides.accountName ?? "Account A",
    folderName: overrides.folderName ?? "Inbox", folderType: overrides.folderType ?? "inbox",
    subject: overrides.subject ?? overrides.id, sender: overrides.sender ?? "sender@test.local",
    receivedAt: overrides.receivedAt ?? BASE_TS, htmlBody: overrides.htmlBody ?? "<p>Hello body content for cleanup tests</p>",
    textBody: overrides.textBody ?? "Hello body content for cleanup tests",
    inlineImageCount: 0, largeImages: [], attachments: [], ...overrides,
  };
}

function stubRawEngine(): CoreEngineAPI {
  return {
    syncNew: vi.fn(async () => ({ batchId: "stub", processedCount: 0, failedCount: 0 })),
    rerunAI: vi.fn(async (ids: readonly string[]) => ({ batchId: "stub", processedCount: ids.length, failedCount: 0 })),
    generateReport: vi.fn(async () => { throw new Error("not used in cleanup tests"); }),
    setIgnored: vi.fn(async () => undefined),
    exportData: vi.fn(async () => ({ filename: "x.md", mimeType: "text/markdown" as const, content: "", recordCount: 0 })),
    applyPatch: vi.fn(async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() })),
  };
}

async function resetGlobalRuntime(): Promise<void> {
  stopActiveJob();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    runtimeStore.emails.clear(), runtimeStore.items.clear(), runtimeStore.reports.clear(),
    runtimeStore.config.clear(), runtimeStore.config_history.clear(), runtimeStore.named_keys.clear(),
    runtimeStore.named_secrets.clear(), runtimeStore.slot_bindings.clear(), runtimeStore.secrets.clear(),
    runtimeStore.tombstones.clear(), runtimeStore.sync_rewinds.clear(), globalBodyStore.bodies.clear(),
  ]);
  replaceAllOverrides({});
  setCleanupRunning(false);
  uiActions.setViewportContext({ selected_email_id: null, active_account: null });
  await runtimeStore.config.put({
    key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now(),
  });
}

beforeEach(async () => {
  await resetGlobalRuntime();
});

afterEach(async () => {
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already closed */ }
  }
  for (const db of openBodyDbs.splice(0)) {
    try { await db.delete(); } catch { /* already closed */ }
  }
  await resetGlobalRuntime();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

interface FakeThunderbird {
  messenger: ThunderbirdMessenger;
  getFullSpy: ReturnType<typeof vi.fn>;
  deleteSpy: ReturnType<typeof vi.fn>;
  moveSpy: ReturnType<typeof vi.fn>;
}

interface FakeMessage {
  numericId: number;
  headerMessageId: string;
  subject: string;
  author: string;
  date: number;
}

function makeFakeThunderbird(messages: readonly FakeMessage[], accountId = "acct_a"): FakeThunderbird {
  const folder = { id: "folder-1", name: "Inbox", type: "inbox" };
  const page = {
    messages: messages.map((message) => ({
      id: message.numericId, headerMessageId: message.headerMessageId,
      author: message.author, subject: message.subject, date: message.date,
    })),
  };
  const getFullSpy = vi.fn(async (): Promise<TbMimePart> => ({
    contentType: "text/plain", body: "Hello original body from Thunderbird", parts: [],
  }));
  const deleteSpy = vi.fn(async () => { throw new Error("forbidden: messages.delete must never be called"); });
  const moveSpy = vi.fn(async () => { throw new Error("forbidden: messages.move must never be called"); });
  const messenger = {
    accounts: { list: async () => [{ id: accountId, name: "Account A", folders: [folder] }] },
    folders: { query: async () => [folder] },
    messages: {
      list: async () => page,
      query: async () => page,
      continueList: async () => null,
      get: async (numericId: number) => {
        const found = messages.find((message) => message.numericId === numericId);
        if (found === undefined) return null;
        return {
          id: numericId, headerMessageId: found.headerMessageId, author: found.author,
          subject: found.subject, date: found.date,
          folder: { id: folder.id, name: folder.name, type: folder.type, accountId },
        };
      },
      getFull: getFullSpy,
      listAttachments: async () => [],
      listInlineTextParts: async () => [],
      delete: deleteSpy,
      move: moveSpy,
    },
    messageDisplay: { open: async () => undefined },
  };
  return {
    messenger: messenger as unknown as ThunderbirdMessenger,
    getFullSpy, deleteSpy, moveSpy,
  };
}

function metaFor(message: FakeMessage, accountId = "acct_a"): EmailMeta {
  return {
    id: `${accountId}::${message.headerMessageId}`,
    platformMessageId: String(message.numericId),
    headerMessageId: message.headerMessageId,
    accountId, accountName: "Account A", folderName: "Inbox", folderType: "inbox",
    subject: message.subject, sender: message.author, receivedAt: message.date,
  };
}

function tombstoneFor(meta: EmailMeta) {
  return {
    emailId: meta.id, accountId: meta.accountId, accountName: meta.accountName,
    subject: meta.subject, sender: meta.sender, receivedAt: meta.receivedAt,
    clearedAt: Date.now(), source: "manual" as const,
  };
}

function jsonResponse(content: string): Response {
  const body = JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { total_tokens: 1 } });
  return { status: 200, ok: true, text: async () => body, clone: (): Response => jsonResponse(content) } as unknown as Response;
}

function tier1Json(title: string): string {
  return JSON.stringify({
    is_pure_spam: false,
    atomic_events: [{ temp_title: title, excerpt: title, importance_score: 8, matched_rule_id: null, link_keys: [] }],
  });
}

function tier2Json(summary: string): string {
  return JSON.stringify({ title: "Extracted", summary, reason: "reason", deadline: null, action_url: null, fields: {} });
}

function systemOf(init?: RequestInit): string {
  try {
    const parsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "");
    if (typeof parsed !== "object" || parsed === null) return "";
    const messages = (parsed as { messages?: unknown }).messages;
    if (!Array.isArray(messages)) return "";
    return messages
      .filter((entry): entry is { role: string; content: string } =>
        typeof entry === "object" && entry !== null &&
        (entry as { role?: unknown }).role === "system" &&
        typeof (entry as { content?: unknown }).content === "string")
      .map((entry) => entry.content)
      .join("\n");
  } catch {
    return "";
  }
}

function goodResponse(system: string): Response {
  if (system.includes("Tier 1 catalog router")) return jsonResponse(tier1Json("Fresh event"));
  if (system.includes("Tier 2 field extractor")) return jsonResponse(tier2Json("Fresh summary"));
  return jsonResponse("OK");
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((settle) => { resolve = settle; });
  return { promise, resolve };
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (!predicate()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise<void>((resolve) => setTimeout(resolve, 5));
  }
}

interface MixedLibrary {
  emails: StoredEmail[];
  items: ExtractedItem[];
  rules: Rule[];
  overrides: Record<string, { emailId: string; user_locked: true; priority?: RulePriority; extraTags?: string[]; updatedAt: number }>;
}

function buildMixedLibrary(): MixedLibrary {
  const rules: Rule[] = [
    makeRule({ id: "rule_hw", name: "Homework", priority: "high" }),
    makeRule({ id: "rule_bill", name: "Bills", priority: "medium" }),
    makeRule({ id: "rule_news", name: "Newsletter", priority: "low" }),
  ];
  const emails: StoredEmail[] = [
    makeEmail({ id: "u1", status: "fetched", subject: "Alpha pending" }),
    makeEmail({ id: "u2", status: "fetched", subject: "Beta pending" }),
    makeEmail({ id: "t1", status: "tier1_done", subject: "Beta screened" }),
    makeEmail({ id: "f1", status: "failed", subject: "Gamma failed" }),
    makeEmail({ id: "f2", status: "tier2_done", errorCode: "LLMTimeoutError", isIgnored: true, subject: "Delta error" }),
    makeEmail({ id: "r1", status: "tier2_done", subject: "Homework deadline" }),
    makeEmail({ id: "r2", status: "tier2_done", subject: "Zeta news" }),
    makeEmail({ id: "r3", status: "tier2_done", subject: "Eta bill" }),
    makeEmail({ id: "r4", status: "tier2_done", accountId: "acct_b", accountName: "Account B", subject: "Theta low" }),
  ];
  const items: ExtractedItem[] = [
    makeItem("t1", { id: "t1::t1_0", ext: { tier1Pending: true } }),
    makeItem("f1", { id: "f1::fallback", isParseFallback: true }),
    makeItem("r1", { id: "r1::hw", ruleId: "rule_hw", ext: { extra_tags: ["urgent", "finance"] }, importanceScore: 9 }),
    makeItem("r1", { id: "r1::bill", ruleId: "rule_bill" }),
    makeItem("r2", { id: "r2::news", ruleId: "rule_news" }),
    makeItem("r3", { id: "r3::bill", ruleId: "rule_bill" }),
    makeItem("r4", { id: "r4::news", ruleId: "rule_news" }),
  ];
  const overrides: MixedLibrary["overrides"] = {
    r2: { emailId: "r2", user_locked: true, priority: "high", extraTags: ["vip"], updatedAt: 1 },
  };
  return { emails, items, rules, overrides };
}

function planWith(library: MixedLibrary, filter?: LocalCleanupFilter) {
  return planLocalCleanup({
    emails: library.emails,
    items: library.items,
    config: { rules: library.rules },
    overrides: library.overrides,
    filter,
  });
}

describe("Phase 5.3 four-stage partitioning and default select-all regression", () => {
  it("partitions a mixed library into four mutually exclusive stages whose counts sum to the total", () => {
    const library = buildMixedLibrary();
    const counts = countEmailsByStage(library.emails);
    expect(counts.total).toBe(library.emails.length);
    expect(counts.unprocessed).toBe(2);
    expect(counts.tier1_only).toBe(1);
    expect(counts.failed).toBe(2);
    expect(counts.tier2_done).toBe(4);
    expect(counts.unprocessed + counts.tier1_only + counts.failed + counts.tier2_done).toBe(library.emails.length);
    const stages = new Map<string, CleanupStage>();
    for (const email of library.emails) stages.set(email.id, classifyEmailCleanupStage(email));
    expect(stages.get("f2")).toBe("failed");
    expect(stages.get("r4")).toBe("tier2_done");
  });

  it("matches 100% of the library under default all-stage selection for account sentinels", () => {
    const library = buildMixedLibrary();
    const allIds = library.emails.map((email) => email.id).sort();
    for (const accountId of ["全部账户", "all", ""]) {
      const plan = planWith(library, {
        stages: [...ALL_CLEANUP_STAGES],
        tags: [],
        priorities: [],
        accountId,
      });
      expect(plan.matchedEmails).toHaveLength(library.emails.length);
      expect([...plan.matchedEmailIds].sort()).toEqual(allIds);
      expect(plan.totalLibraryStageCounts.total).toBe(library.emails.length);
      expect(Object.values(plan.stageCounts).reduce((sum, value) => sum + value, 0)).toBe(library.emails.length);
    }
  });
});

describe("Phase 5.3 fine-grained filters and boundaries", () => {
  it("selects each stage in isolation", () => {
    const library = buildMixedLibrary();
    const expectations: Record<CleanupStage, string[]> = {
      unprocessed: ["u1", "u2"],
      tier1_only: ["t1"],
      failed: ["f1", "f2"],
      tier2_done: ["r1", "r2", "r3", "r4"],
    };
    for (const stage of ALL_CLEANUP_STAGES) {
      const plan = planWith(library, { stages: [stage] });
      expect([...plan.matchedEmailIds].sort()).toEqual([...expectations[stage]].sort());
    }
  });

  it("refines by rule id, rule name, extra tags, override tags and the untagged sentinel", () => {
    const library = buildMixedLibrary();
    expect(planWith(library, { tags: ["rule_hw"] }).matchedEmailIds).toEqual(["r1"]);
    expect(planWith(library, { tags: ["Homework"] }).matchedEmailIds).toEqual(["r1"]);
    expect(planWith(library, { tags: ["finance"] }).matchedEmailIds).toEqual(["r1"]);
    expect(planWith(library, { tags: ["vip"] }).matchedEmailIds).toEqual(["r2"]);
    expect([...planWith(library, { tags: ["__untagged__"] }).matchedEmailIds].sort())
      .toEqual(["f1", "f2", "t1", "u1", "u2"].sort());
  });

  it("treats no priorities as unlimited and matches specific priorities case-insensitively with overrides", () => {
    const library = buildMixedLibrary();
    expect(planWith(library, { priorities: [] }).matchedEmails).toHaveLength(9);
    expect([...planWith(library, { priorities: ["high"] }).matchedEmailIds].sort()).toEqual(["r1", "r2"]);
    expect(planWith(library, { priorities: ["medium"] }).matchedEmailIds).toEqual(["r3"]);
    expect(planWith(library, { priorities: ["low"] }).matchedEmailIds).toEqual(["r4"]);
    expect([...planWith(library, { priorities: ["HIGH"] as unknown as RulePriority[] }).matchedEmailIds].sort())
      .toEqual(["r1", "r2"]);
    expect(planWith(library, { priorities: ["low"] }).matchedEmailIds).not.toContain("r2");
    expect([...planWith(library, { priorities: ["high", "low"] }).matchedEmailIds].sort())
      .toEqual(["r1", "r2", "r4"]);
  });

  it("applies only-ignored, keyword, explicit ids, account and boundaries", () => {
    const library = buildMixedLibrary();
    expect(planWith(library, { onlyIgnored: true }).matchedEmailIds).toEqual(["f2"]);
    expect(planWith(library, { keyword: "homework" }).matchedEmailIds).toEqual(["r1"]);
    expect(planWith(library, { emailIds: ["r3"] }).matchedEmailIds).toEqual(["r3"]);
    expect(planWith(library, { accountId: "acct_b" }).matchedEmailIds).toEqual(["r4"]);
    expect(planWith(library, { fromTs: BASE_TS + DAY }).matchedEmails).toHaveLength(0);
    expect(planWith(library, { beforeTs: BASE_TS - 1 }).matchedEmails).toHaveLength(0);
    expect(planWith(library, { fromTs: BASE_TS + DAY, beforeTs: BASE_TS }).matchedEmails).toHaveLength(0);
  });

  it("returns zero matches for an empty library and still reports zero totals", () => {
    const plan = planLocalCleanup({ emails: [], items: [], config: { rules: [] }, filter: {} });
    expect(plan.matchedEmails).toHaveLength(0);
    expect(plan.matchedEmailIds).toHaveLength(0);
    expect(plan.totalLibraryStageCounts.total).toBe(0);
  });
});

describe("Phase 5.3 multi-database atomic cleanup and trace modes", () => {
  it("clears emails, items, body snapshots (including alias keys), overrides and dangling report ids together", async () => {
    const rules = [makeRule({ id: "rule_hw", name: "Homework", priority: "high" })];
    await seedConfig(runtimeStore, rules);
    const emailA = makeEmail({ id: "m1", headerMessageId: "<m1@test.local>", status: "tier2_done" });
    const emailB = makeEmail({ id: "m2", headerMessageId: "<m2@test.local>", status: "tier2_done" });
    await runtimeStore.emails.bulkPut([emailA, emailB]);
    const itemA = makeItem(emailA.id, { id: `${emailA.id}::item`, ruleId: "rule_hw" });
    const itemB = makeItem(emailB.id, { id: `${emailB.id}::item`, ruleId: "rule_hw" });
    await runtimeStore.items.bulkPut([itemA, itemB]);
    const aliasA = await computeEmailId(emailA);
    const aliasB = await computeEmailId(emailB);
    await globalBodyStore.bodies.bulkPut([makeBody(emailA.id), makeBody(aliasA), makeBody(emailB.id), makeBody(aliasB)]);
    await globalBodyStore.bodies.put(makeBody("unrelated-body"));
    await runtimeStore.reports.put(makeReport({ id: "report-1", itemIds: [itemA.id, itemB.id, "dangling-item"] }));
    saveEmailOverride({ emailId: emailA.id, user_locked: true, updatedAt: 1 });
    saveEmailOverride({ emailId: emailB.id, user_locked: true, updatedAt: 1 });

    const result = await executeLocalCleanup({
      mode: "tombstone_clear", source: "manual", filter: { emailIds: [emailA.id, emailB.id] },
    });

    expect(result.deletedEmails).toBe(2);
    expect(result.deletedItems).toBe(2);
    expect(result.tombstonesWritten).toBe(2);
    expect(await runtimeStore.emails.count()).toBe(0);
    expect(await runtimeStore.items.count()).toBe(0);
    for (const key of [emailA.id, aliasA, emailB.id, aliasB]) {
      expect(await globalBodyStore.bodies.get(key)).toBeUndefined();
    }
    expect(await globalBodyStore.bodies.get("unrelated-body")).toBeDefined();
    const report = await runtimeStore.reports.get("report-1");
    expect(report?.itemIds).toEqual(["dangling-item"]);
    expect(getOverridesSnapshot()[emailA.id]).toBeUndefined();
    expect(getOverridesSnapshot()[emailB.id]).toBeUndefined();
    expect(await runtimeStore.tombstones.count()).toBe(2);
  });

  it("hard_clear without traces rewinds account cursors and re-imports older mail through both engines", async () => {
    const olderRaw = makeRawEmail({ id: "acct_a::<older@test.local>", headerMessageId: "<older@test.local>", receivedAt: BASE_TS, subject: "Older" });
    const newerRaw = makeRawEmail({ id: "acct_a::<newer@test.local>", headerMessageId: "<newer@test.local>", receivedAt: BASE_TS + DAY, subject: "Newer" });

    const store = createStore();
    const bodyDb = createBodyDb();
    await seedConfig(store, []);
    await store.emails.bulkPut([
      makeEmail({ id: olderRaw.id, headerMessageId: olderRaw.headerMessageId, receivedAt: olderRaw.receivedAt, subject: "Older" }),
      makeEmail({ id: newerRaw.id, headerMessageId: newerRaw.headerMessageId, receivedAt: newerRaw.receivedAt, subject: "Newer" }),
    ]);
    const cleanup = await executeLocalCleanup({
      store, bodyDb, mode: "hard_clear", source: "manual", filter: { emailIds: [olderRaw.id] }, stopRunningJobs: false,
    });
    expect(cleanup.deletedEmails).toBe(1);
    expect(await store.emails.get(olderRaw.id)).toBeUndefined();
    expect(await store.emails.get(newerRaw.id)).toBeDefined();
    expect(await store.tombstones.count()).toBe(0);
    const effective = await store.getEffectiveSyncCursors();
    expect(effective.rewoundAccounts).toContain("acct_a");
    expect(effective.cursors.every((cursor) => cursor.lastTimestamp <= newerRaw.receivedAt)).toBe(true);
    expect(effective.cursors.some((cursor) => cursor.lastTimestamp === olderRaw.receivedAt - 1)).toBe(true);

    const core = createCoreEngine({ store, adapter: new MockAdapter([olderRaw, newerRaw]), initialLocale: "en-US" });
    await core.syncNew();
    expect(await store.emails.get(olderRaw.id)).toBeDefined();

    const pipelineStore = createStore();
    const pipelineBody = createBodyDb();
    await seedConfig(pipelineStore, []);
    await pipelineStore.emails.bulkPut([
      makeEmail({ id: olderRaw.id, headerMessageId: olderRaw.headerMessageId, receivedAt: olderRaw.receivedAt, subject: "Older" }),
      makeEmail({ id: newerRaw.id, headerMessageId: newerRaw.headerMessageId, receivedAt: newerRaw.receivedAt, subject: "Newer" }),
    ]);
    await executeLocalCleanup({
      store: pipelineStore, bodyDb: pipelineBody, mode: "hard_clear", source: "manual",
      filter: { emailIds: [olderRaw.id] }, stopRunningJobs: false,
    });
    const pipeline = createPipelineEngine({
      rawEngine: stubRawEngine(), store: pipelineStore, adapter: new MockAdapter([olderRaw, newerRaw]), locale: "en-US",
    });
    await pipeline.syncNew();
    expect(await pipelineStore.emails.get(olderRaw.id)).toBeDefined();
  });

  it("tombstone_clear is idempotent and blocks re-import in ThunderbirdAdapter, WindowedAdapter, both engines and backfill", async () => {
    const olderMessage: FakeMessage = { numericId: 11, headerMessageId: "<tb-older@test.local>", subject: "TB older", author: "a@test.local", date: BASE_TS };
    const newerMessage: FakeMessage = { numericId: 12, headerMessageId: "<tb-newer@test.local>", subject: "TB newer", author: "b@test.local", date: BASE_TS + DAY };
    const olderMeta = metaFor(olderMessage);
    const newerMeta = metaFor(newerMessage);

    const store = createStore();
    const bodyDb = createBodyDb();
    await seedConfig(store, []);
    await store.emails.bulkPut([
      makeEmail({ id: olderMeta.id, headerMessageId: olderMeta.headerMessageId, receivedAt: olderMeta.receivedAt, subject: olderMeta.subject }),
      makeEmail({ id: newerMeta.id, headerMessageId: newerMeta.headerMessageId, receivedAt: newerMeta.receivedAt, subject: newerMeta.subject }),
    ]);
    const first = await executeLocalCleanup({
      store, bodyDb, mode: "tombstone_clear", source: "manual",
      filter: { emailIds: [olderMeta.id, newerMeta.id] }, stopRunningJobs: false,
    });
    expect(first.tombstonesWritten).toBe(2);
    expect(await store.tombstones.count()).toBe(2);

    await store.emails.bulkPut([
      makeEmail({ id: olderMeta.id, headerMessageId: olderMeta.headerMessageId, receivedAt: olderMeta.receivedAt }),
      makeEmail({ id: newerMeta.id, headerMessageId: newerMeta.headerMessageId, receivedAt: newerMeta.receivedAt }),
    ]);
    const second = await executeLocalCleanup({
      store, bodyDb, mode: "tombstone_clear", source: "manual",
      filter: { emailIds: [olderMeta.id, newerMeta.id] }, stopRunningJobs: false,
    });
    expect(second.tombstonesWritten).toBe(2);
    expect(await store.tombstones.count()).toBe(2);

    const fake = makeFakeThunderbird([olderMessage, newerMessage]);
    const thunderbird = new ThunderbirdAdapter({
      messenger: fake.messenger,
      getBlockedEmailIds: () => store.getTombstoneIdSet(),
    });
    expect(await thunderbird.listNew([])).toEqual([]);
    expect(fake.getFullSpy).not.toHaveBeenCalled();

    const inner: MailAdapter = {
      listNew: async () => [olderMeta, newerMeta],
      getRaw: async () => { throw new Error("blocked adapters must not fetch raw mail"); },
      openInClient: async () => undefined,
    };
    const windowed = new WindowedAdapter(inner);
    windowed.setBlockedEmailIdsProvider(() => store.getTombstoneIdSet());
    expect(await windowed.listNew([])).toEqual([]);

    const core = createCoreEngine({ store, adapter: new MockAdapter([
      makeRawEmail({ id: olderMeta.id, headerMessageId: olderMeta.headerMessageId, receivedAt: olderMeta.receivedAt }),
      makeRawEmail({ id: newerMeta.id, headerMessageId: newerMeta.headerMessageId, receivedAt: newerMeta.receivedAt }),
    ]), initialLocale: "en-US" });
    await core.syncNew();
    expect(await store.emails.count()).toBe(0);

    const pipeline = createPipelineEngine({
      rawEngine: stubRawEngine(), store,
      adapter: new MockAdapter([
        makeRawEmail({ id: olderMeta.id, headerMessageId: olderMeta.headerMessageId, receivedAt: olderMeta.receivedAt }),
        makeRawEmail({ id: newerMeta.id, headerMessageId: newerMeta.headerMessageId, receivedAt: newerMeta.receivedAt }),
      ]),
      locale: "en-US",
    });
    await pipeline.syncNew();
    expect(await store.emails.count()).toBe(0);

    const backfillStore = createStore();
    await seedConfig(backfillStore, []);
    await backfillStore.emails.put(makeEmail({
      id: olderMeta.id, headerMessageId: olderMeta.headerMessageId, receivedAt: olderMeta.receivedAt,
      status: "tier2_done", cleanMarkdown: "", rawPlainText: "",
    }));
    await backfillStore.putTombstones([tombstoneFor(olderMeta)]);
    const refetchSpy = vi.fn(async () => null);
    const backfillAdapter: MailAdapter = {
      listNew: async () => [],
      getRaw: async () => { throw new Error("blocked backfill must not read raw mail"); },
      refetchRawEmail: refetchSpy,
      openInClient: async () => undefined,
    };
    const backfill = await backfillLegacyBodies({ store: backfillStore, adapter: backfillAdapter });
    expect(backfill.scanned).toBe(0);
    expect(backfill.updated).toBe(0);
    expect(refetchSpy).not.toHaveBeenCalled();
    expect(await backfillSingleEmailBody({ store: backfillStore, adapter: backfillAdapter }, olderMeta.id)).toBe(false);
    expect(refetchSpy).not.toHaveBeenCalled();
  });

  it("re-imports mail again after removing a single trace or clearing all traces", async () => {
    const olderRaw = makeRawEmail({ id: "acct_a::<trace-old@test.local>", headerMessageId: "<trace-old@test.local>", receivedAt: BASE_TS });
    const newerRaw = makeRawEmail({ id: "acct_a::<trace-new@test.local>", headerMessageId: "<trace-new@test.local>", receivedAt: BASE_TS + DAY });
    const store = createStore();
    await seedConfig(store, []);
    await store.emails.bulkPut([
      makeEmail({ id: olderRaw.id, headerMessageId: olderRaw.headerMessageId, receivedAt: olderRaw.receivedAt }),
      makeEmail({ id: newerRaw.id, headerMessageId: newerRaw.headerMessageId, receivedAt: newerRaw.receivedAt }),
    ]);
    await executeLocalCleanup({
      store, mode: "tombstone_clear", source: "manual", filter: { emailIds: [olderRaw.id, newerRaw.id] }, stopRunningJobs: false,
    });
    expect(await store.tombstones.count()).toBe(2);

    const removed = await removeTombstoneRecords([olderRaw.id], store);
    expect(removed).toBe(1);
    expect(await store.hasTombstone(olderRaw.id)).toBe(false);
    const pipeline = createPipelineEngine({
      rawEngine: stubRawEngine(), store, adapter: new MockAdapter([olderRaw, newerRaw]), locale: "en-US",
    });
    await pipeline.syncNew();
    expect(await store.emails.get(olderRaw.id)).toBeDefined();
    expect(await store.emails.get(newerRaw.id)).toBeUndefined();

    await clearAllTombstoneRecords(store);
    expect(await store.tombstones.count()).toBe(0);
    const pipelineAgain = createPipelineEngine({
      rawEngine: stubRawEngine(), store, adapter: new MockAdapter([olderRaw, newerRaw]), locale: "en-US",
    });
    await pipelineAgain.syncNew();
    expect(await store.emails.get(newerRaw.id)).toBeDefined();
  });

  it("filters tombstone records by account and keyword", async () => {
    const records = [
      { emailId: "a1", accountId: "acct_a", accountName: "A", subject: "Invoice", sender: "billing@test.local", receivedAt: BASE_TS, clearedAt: 3, source: "manual" as const },
      { emailId: "b1", accountId: "acct_b", accountName: "B", subject: "Newsletter", sender: "news@test.local", receivedAt: BASE_TS, clearedAt: 2, source: "ai" as const },
    ];
    expect(filterTombstoneRecords(records, { keyword: "invoice" }).map((record) => record.emailId)).toEqual(["a1"]);
    expect(filterTombstoneRecords(records, { accountId: "acct_b" }).map((record) => record.emailId)).toEqual(["b1"]);
    expect(filterTombstoneRecords(records, { accountId: "all", keyword: "test.local" })).toHaveLength(2);
  });
});

describe("Phase 5.3 absolute original-mail safety red line", () => {
  it("never touches messenger.messages.delete or move across sync, rerun, backfill and both cleanup modes", async () => {
    const message: FakeMessage = { numericId: 21, headerMessageId: "<safe@test.local>", subject: "Safe", author: "safe@test.local", date: BASE_TS };
    const fake = makeFakeThunderbird([message]);
    const store = createStore();
    const bodyDb = createBodyDb();
    await seedConfig(store, []);
    const adapter = new ThunderbirdAdapter({ messenger: fake.messenger });
    const core = createCoreEngine({ store, adapter, initialLocale: "en-US" });

    await core.syncNew();
    const ids = (await store.emails.toCollection().primaryKeys()).map(String);
    expect(ids.length).toBe(1);
    await core.rerunAI(ids);
    await backfillLegacyBodies({ store, adapter });
    await executeLocalCleanup({ store, bodyDb, mode: "tombstone_clear", source: "manual", filter: {}, stopRunningJobs: false });
    await executeLocalCleanup({ store, bodyDb, mode: "hard_clear", source: "manual", filter: {}, stopRunningJobs: false });

    expect(fake.getFullSpy).toHaveBeenCalled();
    expect(fake.deleteSpy).not.toHaveBeenCalled();
    expect(fake.moveSpy).not.toHaveBeenCalled();
  });
});

describe("Phase 5.3 cleanup concurrency never resurrects deleted mail", () => {
  it("does not let an in-flight tier model call rewrite an email or items deleted mid-run", async () => {
    const store = createStore();
    const bodyDb = createBodyDb();
    await seedConfig(store, []);
    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" });
    const email = makeEmail({ id: "race-core", status: "fetched", syncBatchId: "old" });
    await store.emails.put(email);
    await bodyDb.bodies.put(makeBody(email.id));

    const first = deferred<Response>();
    let calls = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      calls += 1;
      if (calls === 1) return first.promise;
      return goodResponse(systemOf(init));
    });
    const core = createCoreEngine({
      store, adapter: new MockAdapter([]),
      llmOptions: { fetchImpl: fetchMock as unknown as typeof fetch, maxRetries: 0, timeoutMs: 20_000 },
      initialLocale: "en-US",
    });
    const run = core.rerunAI([email.id]);
    await waitFor(() => calls >= 1);
    await executeLocalCleanup({
      store, bodyDb, mode: "tombstone_clear", source: "manual",
      filter: { emailIds: [email.id] }, stopRunningJobs: false,
    });
    expect(await store.emails.get(email.id)).toBeUndefined();
    first.resolve(jsonResponse(tier1Json("Fresh event")));
    await run;

    expect(await store.emails.get(email.id)).toBeUndefined();
    expect(await store.items.where("emailId").equals(email.id).count()).toBe(0);
    expect(await bodyDb.bodies.get(email.id)).toBeUndefined();
    expect(await store.tombstones.count()).toBe(1);
  });

  it("does not let a concurrent body persistence write the deleted snapshot back into any store", async () => {
    const email = makeEmail({ id: "race-body", status: "tier2_done", headerMessageId: "<race-body@test.local>" });
    await runtimeStore.emails.put(email);
    await globalBodyStore.bodies.put(makeBody(email.id));
    await runtimeStore.items.put(makeItem(email.id, { id: `${email.id}::item` }));
    const raw = makeRawEmail({ id: email.id, headerMessageId: email.headerMessageId, receivedAt: email.receivedAt });

    const persist = persistDualFormatFromRaw(runtimeStore, raw, [], email);
    const cleanup = executeLocalCleanup({
      mode: "tombstone_clear", source: "manual", filter: { emailIds: [email.id] },
    });
    await Promise.all([persist, cleanup]);

    const alias = await computeEmailId(email);
    expect(await runtimeStore.emails.get(email.id)).toBeUndefined();
    expect(await runtimeStore.items.where("emailId").equals(email.id).count()).toBe(0);
    expect(await globalBodyStore.bodies.get(email.id)).toBeUndefined();
    expect(await globalBodyStore.bodies.get(alias)).toBeUndefined();
    expect(await runtimeStore.tombstones.count()).toBe(1);
  });

  it("does not let an in-flight forced reprocess restore its backup snapshot after cleanup", async () => {
    await seedConfig(runtimeStore, []);
    await runtimeStore.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" });
    await runtimeStore.saveSecret({ slot: "tier2", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" });
    const body = "Routine project update body that should be reprocessed. ".repeat(10);
    const email = makeEmail({ id: "race-reproc", status: "tier2_done", cleanMarkdown: body, rawPlainText: body });
    await runtimeStore.emails.put(email);
    await runtimeStore.items.put(makeItem(email.id, {
      id: `${email.id}::item`, summary: "Old summary", ext: { tier1Pending: false },
    }));
    await globalBodyStore.bodies.put(makeBody(email.id));

    const first = deferred<Response>();
    let calls = 0;
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      calls += 1;
      if (calls === 1) return first.promise;
      return goodResponse(systemOf(init));
    });
    vi.stubGlobal("fetch", fetchMock);

    const task = forceReprocessEmails([email.id], "en-US", { singleManual: true });
    await waitFor(() => calls >= 1);
    await executeLocalCleanup({
      mode: "tombstone_clear", source: "ai", filter: { emailIds: [email.id] },
    });
    first.resolve(jsonResponse(tier1Json("Fresh event")));
    await task;

    expect(await runtimeStore.emails.get(email.id)).toBeUndefined();
    expect(await runtimeStore.items.where("emailId").equals(email.id).count()).toBe(0);
    expect(await globalBodyStore.bodies.get(email.id)).toBeUndefined();
    expect(await runtimeStore.tombstones.count()).toBe(1);
  });
});
