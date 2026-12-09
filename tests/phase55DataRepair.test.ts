import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  CoreEngineError,
  MAX_TAGS_PER_EMAIL,
  MockAdapter,
  createCoreEngine,
  createDefaultConfig,
  type CoreEngineAPI,
  type ExtractedItem,
  type StoredEmail,
  type StoredReport,
} from "../src/index";
import {
  getDataRepairSnapshot,
  planDataRepairCandidates,
  resetDataRepairState,
  resolveDataRepairSlot,
  resolveTier2ForRepair,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import { buildDemoCompletion } from "../src/ui/services/demoLogic";
import { getTokenSnapshot, tokenActions } from "../src/ui/state/tokenStore";

if (typeof localStorage === "undefined") {
  const data = new Map<string, string>();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string): string | null => data.get(key) ?? null,
      setItem: (key: string, value: string): void => { data.set(key, String(value)); },
      removeItem: (key: string): void => { data.delete(key); },
      clear: (): void => { data.clear(); },
      key: (index: number): string | null => Array.from(data.keys())[index] ?? null,
      get length(): number { return data.size; },
    },
  });
}

let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase55DataRepair-${dbCounter}`);
  openStores.push(store);
  return store;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function readTags(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((entry): entry is string => typeof entry === "string");
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: "acc",
    accountName: "Acc",
    folderName: "Inbox",
    subject: id,
    sender: "sender@example.test",
    receivedAt: Date.now() - 1_000,
    cleanMarkdown: `${id.toUpperCase()}_BODY body text`,
    rawPlainText: `${id.toUpperCase()}_BODY body text`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-old",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: null,
    syncBatchId: "batch-old",
    receivedAt: Date.now() - 1_000,
    title: "Old title",
    summary: "Old summary",
    reason: "Old reason",
    importanceScore: 8,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
    ...overrides,
  };
}

function makeReport(id: string): StoredReport {
  return {
    id,
    createdAt: Date.now() - 10_000,
    markdown: `# ${id}`,
    coveredFromTs: 0,
    coveredToTs: Date.now(),
    itemIds: ["some-item"],
    outputLanguage: "en-US",
  };
}

interface PromptRequest {
  system: string;
  user: string;
  model: string;
}

function readPrompt(init?: RequestInit): PromptRequest {
  let parsed: unknown;
  try {
    parsed = typeof init?.body === "string" ? JSON.parse(init.body) as unknown : undefined;
  } catch {
    parsed = undefined;
  }
  const record = isRecord(parsed) ? parsed : {};
  const messages = Array.isArray(record["messages"]) ? record["messages"] : [];
  let system = "";
  let user = "";
  for (const message of messages) {
    if (!isRecord(message)) continue;
    const role = message["role"];
    const content = typeof message["content"] === "string" ? message["content"] : "";
    if (role === "system") system += `${content}\n`;
    if (role === "user") user += `${content}\n`;
  }
  return { system, user, model: typeof record["model"] === "string" ? record["model"] : "" };
}

function completion(content: string): Response {
  return {
    ok: true,
    status: 200,
    text: async () => JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 3 } }),
  } as Response;
}

function parseDigestIds(user: string): string[] {
  const start = user.indexOf("{");
  const end = user.lastIndexOf("}");
  if (start >= 0 && end > start) {
    try {
      const parsed: unknown = JSON.parse(user.slice(start, end + 1));
      if (isRecord(parsed) && Array.isArray(parsed["emails"])) {
        const ids: string[] = [];
        for (const entry of parsed["emails"]) {
          if (isRecord(entry) && typeof entry["emailId"] === "string") ids.push(entry["emailId"]);
        }
        return ids;
      }
    } catch {
      return [];
    }
  }
  return [];
}

function makeEngine(overrides: Partial<CoreEngineAPI> = {}): CoreEngineAPI {
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async () => ({ batchId: "rerun", processedCount: 0, failedCount: 0 }),
    setIgnored: async () => undefined,
    generateReport: async () => makeReport("generated"),
    exportData: async () => ({ filename: "x.md", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
    ...overrides,
  };
}

const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };

async function seedSlots(store: CleverInboxStore, includeDataRepair: boolean): Promise<void> {
  await store.saveSecret({ ...SLOT_BASE, slot: "tier1", model: "tier1-model" });
  await store.saveSecret({ ...SLOT_BASE, slot: "tier2", model: "tier2-model" });
  if (includeDataRepair) await store.saveSecret({ ...SLOT_BASE, slot: "data_repair", model: "audit-fast-v1" });
}

beforeEach(() => {
  localStorage.clear();
  resetDataRepairState();
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(200_000);
});

afterEach(async () => {
  stopDataRepairJob();
  for (const store of openStores.splice(0)) await store.delete();
  resetDataRepairState();
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(200_000);
});

describe("Phase 5.5 data repair candidate planning", () => {
  it("filters ignored, tombstoned, locked, account and range scope without writing", async () => {
    const store = makeStore();
    const now = Date.now();
    const recent = makeEmail("plan-recent", { receivedAt: now - 1_000 });
    const old = makeEmail("plan-old", { receivedAt: now - 40 * 24 * 60 * 60 * 1000 });
    const ignored = makeEmail("plan-ignored", { isIgnored: true, receivedAt: now - 2_000 });
    const tombstoned = makeEmail("plan-tomb", { receivedAt: now - 3_000 });
    const locked = makeEmail("plan-locked", { receivedAt: now - 4_000 });
    const otherAccount = makeEmail("plan-other", { accountId: "other", receivedAt: now - 5_000 });
    await store.emails.bulkPut([recent, old, ignored, tombstoned, locked, otherAccount]);
    await store.items.bulkPut([
      makeItem("plan-locked-item", "plan-locked", { ext: { user_locked: true } }),
      makeItem("plan-recent-item", "plan-recent"),
    ]);
    await store.putTombstones([{
      emailId: "plan-tomb", accountId: "acc", subject: "t", sender: "s",
      receivedAt: 1, clearedAt: 1, source: "manual",
    }]);
    const plan = await planDataRepairCandidates({ range: "30d", accountId: "acc" }, store);
    expect(plan.candidates.map((email) => email.id)).toEqual(["plan-recent"]);
    expect(plan.excludedIgnoredCount).toBe(1);
    expect(plan.excludedTombstoneCount).toBe(1);
    expect(plan.excludedLockedCount).toBe(1);
    expect(await store.emails.count()).toBe(6);
  });

  it("honors explicit ids even when older than the selected range", async () => {
    const store = makeStore();
    const old = makeEmail("explicit-old", { receivedAt: Date.now() - 400 * 24 * 60 * 60 * 1000 });
    await store.emails.put(old);
    const plan = await planDataRepairCandidates({ range: "7d", explicitEmailIds: ["explicit-old"] }, store);
    expect(plan.candidates.map((email) => email.id)).toEqual(["explicit-old"]);
  });
});

describe("Phase 5.5 data repair slot resolution", () => {
  it("prefers data_repair, then tier2, then tier1, and rejects when none are bound", async () => {
    const store = makeStore();
    await seedSlots(store, true);
    expect((await resolveDataRepairSlot(store)).model).toBe("audit-fast-v1");
    expect((await resolveTier2ForRepair(store)).model).toBe("tier2-model");
    await store.deleteSecret("data_repair");
    expect((await resolveDataRepairSlot(store)).model).toBe("tier2-model");
    await store.deleteSecret("tier2");
    expect((await resolveDataRepairSlot(store)).model).toBe("tier1-model");
    expect((await resolveTier2ForRepair(store)).model).toBe("tier1-model");
    await store.deleteSecret("tier1");
    await expect(resolveDataRepairSlot(store)).rejects.toBeInstanceOf(CoreEngineError);
    await expect(resolveDataRepairSlot(store)).rejects.toMatchObject({ errorKey: "engine.error.missing_slot" });
  });
});

describe("Phase 5.5 full re-clean mode", () => {
  it("re-cleans eligible mail with current prompts, caps tags, skips protected mail, and never touches reports", async () => {
    const store = makeStore();
    await seedSlots(store, false);
    const now = Date.now();
    const normal = makeEmail("full-normal", { subject: "Normal", cleanMarkdown: "FULL_NORMAL_BODY", receivedAt: now - 1_000 });
    const ignored = makeEmail("full-ignored", { isIgnored: true, cleanMarkdown: "FULL_IGNORED_BODY", receivedAt: now - 2_000 });
    const tombstoned = makeEmail("full-tomb", { cleanMarkdown: "FULL_TOMB_BODY", receivedAt: now - 3_000 });
    const locked = makeEmail("full-locked", { cleanMarkdown: "FULL_LOCKED_BODY", receivedAt: now - 4_000 });
    await store.emails.bulkPut([normal, ignored, tombstoned, locked]);
    await store.items.bulkPut([
      makeItem("full-ignored::old", "full-ignored", { summary: "ignored old" }),
      makeItem("full-tomb::old", "full-tomb", { summary: "tomb old" }),
      makeItem("full-locked::old", "full-locked", { summary: "locked old", ext: { user_locked: true } }),
    ]);
    await store.putTombstones([{
      emailId: "full-tomb", accountId: "acc", subject: "t", sender: "s",
      receivedAt: 1, clearedAt: 1, source: "manual",
    }]);
    await store.reports.put(makeReport("report-keep"));
    await store.savePromptPolicy("stage1_screening", "CUSTOM_FULL_STAGE1", "manual");
    await store.savePromptPolicy("stage2_extraction", "CUSTOM_FULL_STAGE2", "manual");
    const beforeReports = await store.reports.toArray();
    const requests: PromptRequest[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const prompt = readPrompt(init);
      requests.push(prompt);
      if (prompt.system.includes("Tier 1 catalog router")) {
        return completion(JSON.stringify({
          is_pure_spam: false,
          atomic_events: [{ temp_title: "Repaired", excerpt: "Repaired summary", importance_score: 9, matched_rule_id: null, link_keys: [] }],
        }));
      }
      if (prompt.system.includes("Tier 2 field extractor")) {
        return completion(JSON.stringify({
          title: "Repaired title",
          summary: "Repaired summary text",
          reason: "Repaired reason",
          deadline: null,
          action_url: null,
          fields: {},
          tags: Array.from({ length: 130 }, (_unused, index) => `Tag ${index}`),
        }));
      }
      return completion("OK");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl } });
    const progress = await runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all" },
      store,
      engine,
      fetchImpl,
      locale: "en-US",
    });
    expect(progress.auditedCount).toBe(1);
    expect(progress.repairedCount).toBe(1);
    expect(progress.repairedStage1Count).toBe(1);
    expect(progress.failedCount).toBe(0);
    const repaired = await store.items.where("emailId").equals("full-normal").toArray();
    expect(repaired).toHaveLength(1);
    expect(repaired[0]?.title).toBe("Repaired title");
    expect(readTags(repaired[0]?.ext["extra_tags"]).length).toBeLessThanOrEqual(MAX_TAGS_PER_EMAIL);
    expect(requests.some((request) => request.system.includes("Tier 1 catalog router") && request.system.includes("CUSTOM_FULL_STAGE1"))).toBe(true);
    expect(requests.some((request) => request.system.includes("Tier 2 field extractor") && request.system.includes("CUSTOM_FULL_STAGE2"))).toBe(true);
    for (const marker of ["FULL_IGNORED_BODY", "FULL_TOMB_BODY", "FULL_LOCKED_BODY"]) {
      expect(requests.some((request) => request.user.includes(marker))).toBe(false);
    }
    expect((await store.items.where("emailId").equals("full-ignored").toArray())[0]?.summary).toBe("ignored old");
    expect((await store.items.where("emailId").equals("full-tomb").toArray())[0]?.summary).toBe("tomb old");
    const lockedItems = await store.items.where("emailId").equals("full-locked").toArray();
    expect(lockedItems[0]?.ext["user_locked"]).toBe(true);
    expect(await store.reports.toArray()).toEqual(beforeReports);
  });
});

describe("Phase 5.5 smart layered audit mode", () => {
  const EMAIL_A = "audit-a";
  const EMAIL_B = "audit-b";
  const EMAIL_C = "audit-c";

  async function seedAuditScenario(store: CleverInboxStore, includeDataRepair: boolean): Promise<void> {
    await seedSlots(store, includeDataRepair);
    const badSummary = "\u8FD9\u662F\u4E00\u5C01\u5173\u4E8E\u7535\u68AF\u7684\u901A\u77E5\uFF0C\u63D0\u9192\u4F4F\u6237\u6CE8\u610F\u5B89\u5168\u3002";
    await store.emails.bulkPut([
      makeEmail(EMAIL_A, { subject: "Elevator notice", cleanMarkdown: "EMAIL_A_BODY elevator is down" }),
      makeEmail(EMAIL_B, { subject: "Invoice notice", cleanMarkdown: "EMAIL_B_BODY invoice amount" }),
      makeEmail(EMAIL_C, { subject: "Routine note", cleanMarkdown: "EMAIL_C_BODY routine note" }),
    ]);
    await store.items.bulkPut([
      makeItem(`${EMAIL_A}::old`, EMAIL_A, { title: "Elevator", summary: badSummary }),
      makeItem(`${EMAIL_B}::old`, EMAIL_B, { title: "Invoice", summary: "B summary is compliant" }),
      makeItem(`${EMAIL_C}::old`, EMAIL_C, { title: "Note", summary: "C summary is compliant" }),
    ]);
    await store.reports.put(makeReport("audit-report-keep"));
  }

  it("repairs failed layer 1 with full rerun, repairs failed layer 2 with stage 2 only, and skips compliant mail", async () => {
    const store = makeStore();
    await seedAuditScenario(store, false);
    const beforeReports = await store.reports.toArray();
    const layer1AuditIds: string[] = [];
    const layer2AuditIds: string[] = [];
    const tier1Users: string[] = [];
    const tier2Users: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const prompt = readPrompt(init);
      if (prompt.system.includes("[DATA_REPAIR_LAYER1_AUDIT]")) {
        const ids = parseDigestIds(prompt.user);
        layer1AuditIds.push(...ids);
        return completion(JSON.stringify({
          verdicts: ids.map((id) => ({ email_id: id, pass_stage1: id !== EMAIL_A })),
        }));
      }
      if (prompt.system.includes("[DATA_REPAIR_LAYER2_AUDIT]")) {
        const ids = parseDigestIds(prompt.user);
        layer2AuditIds.push(...ids);
        return completion(JSON.stringify({
          verdicts: ids.map((id) => ({ email_id: id, pass_stage2: id !== EMAIL_B })),
        }));
      }
      if (prompt.system.includes("Tier 1 catalog router")) {
        tier1Users.push(prompt.user);
        return completion(JSON.stringify({
          is_pure_spam: false,
          atomic_events: [{ temp_title: "A repaired", excerpt: "A repaired summary", importance_score: 9, matched_rule_id: null, link_keys: [] }],
        }));
      }
      if (prompt.system.includes("Tier 2 field extractor")) {
        tier2Users.push(prompt.user);
        const isB = prompt.user.includes("EMAIL_B_BODY");
        return completion(JSON.stringify({
          title: isB ? "B repaired" : "A repaired",
          summary: isB ? "B repaired summary" : "A repaired summary",
          reason: "Repaired reason",
          deadline: null,
          action_url: null,
          fields: isB ? { detail: "B detail" } : { detail: "A detail" },
          tags: isB ? ["B-tag"] : ["A-tag"],
        }));
      }
      return completion("OK");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl } });
    const progress = await runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all" },
      store,
      engine,
      fetchImpl,
      locale: "en-US",
    });

    expect(progress.totalCandidates).toBe(3);
    expect(progress.auditedCount).toBe(3);
    expect(progress.repairedStage1Count).toBe(1);
    expect(progress.repairedStage2Count).toBe(1);
    expect(progress.repairedCount).toBe(2);
    expect(progress.skippedCount).toBe(1);
    expect(progress.failedCount).toBe(0);

    expect(layer1AuditIds).not.toContain(EMAIL_A);
    expect(layer1AuditIds).toContain(EMAIL_B);
    expect(layer1AuditIds).toContain(EMAIL_C);
    expect(layer2AuditIds).toContain(EMAIL_B);
    expect(layer2AuditIds).toContain(EMAIL_C);
    expect(layer2AuditIds).not.toContain(EMAIL_A);

    expect(tier1Users.some((user) => user.includes("EMAIL_A_BODY"))).toBe(true);
    expect(tier1Users.some((user) => user.includes("EMAIL_B_BODY"))).toBe(false);
    expect(tier1Users.some((user) => user.includes("EMAIL_C_BODY"))).toBe(false);
    expect(tier2Users.some((user) => user.includes("EMAIL_A_BODY"))).toBe(true);
    expect(tier2Users.some((user) => user.includes("EMAIL_B_BODY"))).toBe(true);
    expect(tier2Users.some((user) => user.includes("EMAIL_C_BODY"))).toBe(false);

    const repairedA = await store.items.where("emailId").equals(EMAIL_A).toArray();
    expect(repairedA).toHaveLength(1);
    expect(repairedA[0]?.title).toBe("A repaired");
    expect(readTags(repairedA[0]?.ext["extra_tags"])).toEqual(["A-tag"]);

    const repairedB = await store.items.where("emailId").equals(EMAIL_B).toArray();
    expect(repairedB).toHaveLength(1);
    expect(repairedB[0]?.title).toBe("B repaired");
    expect(repairedB[0]?.fields["detail"]).toBe("B detail");
    expect(readTags(repairedB[0]?.ext["extra_tags"])).toEqual(["B-tag"]);

    const untouchedC = await store.items.where("emailId").equals(EMAIL_C).toArray();
    expect(untouchedC).toHaveLength(1);
    expect(untouchedC[0]?.title).toBe("Note");
    expect(untouchedC[0]?.summary).toBe("C summary is compliant");

    expect(await store.reports.toArray()).toEqual(beforeReports);
  });

  it("routes audit calls to data_repair and repairs to tier slots, then falls back", async () => {
    const store = makeStore();
    await seedAuditScenario(store, true);
    const auditModels: string[] = [];
    const tier1Models: string[] = [];
    const tier2Models: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const prompt = readPrompt(init);
      if (prompt.system.includes("[DATA_REPAIR_LAYER1_AUDIT]")) {
        auditModels.push(prompt.model);
        const ids = parseDigestIds(prompt.user);
        return completion(JSON.stringify({
          verdicts: ids.map((id) => ({ email_id: id, pass_stage1: id !== EMAIL_A })),
        }));
      }
      if (prompt.system.includes("[DATA_REPAIR_LAYER2_AUDIT]")) {
        auditModels.push(prompt.model);
        const ids = parseDigestIds(prompt.user);
        return completion(JSON.stringify({
          verdicts: ids.map((id) => ({ email_id: id, pass_stage2: true })),
        }));
      }
      if (prompt.system.includes("Tier 1 catalog router")) {
        tier1Models.push(prompt.model);
        return completion(JSON.stringify({
          is_pure_spam: false,
          atomic_events: [{ temp_title: "A", excerpt: "A", importance_score: 9, matched_rule_id: null, link_keys: [] }],
        }));
      }
      if (prompt.system.includes("Tier 2 field extractor")) {
        tier2Models.push(prompt.model);
        return completion(JSON.stringify({
          title: "Repaired", summary: "Repaired", reason: "Repaired", deadline: null,
          action_url: null, fields: {}, tags: ["repaired-tag"],
        }));
      }
      return completion("OK");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl } });
    await runDataRepairJob({ mode: "smart_layered_audit", scope: { range: "all" }, store, engine, fetchImpl, locale: "en-US" });

    expect(auditModels.length).toBeGreaterThan(0);
    expect(auditModels.every((model) => model === "audit-fast-v1")).toBe(true);
    expect(tier1Models).toContain("tier1-model");
    expect(tier2Models).toContain("tier2-model");

    auditModels.length = 0;
    tier1Models.length = 0;
    tier2Models.length = 0;
    await store.deleteSecret("data_repair");
    await runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all", explicitEmailIds: [EMAIL_C] },
      store,
      engine,
      fetchImpl,
      locale: "en-US",
    });
    expect(auditModels.length).toBeGreaterThan(0);
    expect(auditModels.every((model) => model === "tier2-model")).toBe(true);

    auditModels.length = 0;
    await store.deleteSecret("tier2");
    await runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all", explicitEmailIds: [EMAIL_C] },
      store,
      engine,
      fetchImpl,
      locale: "en-US",
    });
    expect(auditModels.length).toBeGreaterThan(0);
    expect(auditModels.every((model) => model === "tier1-model")).toBe(true);
  });
});

describe("Phase 5.5 graceful stop, soft cap, and zero ghost writes", () => {
  function makeWritingEngine(
    store: CleverInboxStore,
    calls: string[],
    afterCall?: (id: string) => void,
  ): CoreEngineAPI {
    return makeEngine({
      rerunAI: async (ids) => {
        const id = ids[0];
        if (id !== undefined) {
          calls.push(id);
          await store.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { title: "Repaired", summary: "Repaired summary" })]);
          const latest = await store.emails.get(id);
          if (latest !== undefined) await store.emails.put({ ...latest, status: "tier2_done" });
          afterCall?.(id);
        }
        return { batchId: "rerun", processedCount: ids.length, failedCount: 0 };
      },
    });
  }

  async function seedThree(store: CleverInboxStore): Promise<string[]> {
    const ids = ["stop-1", "stop-2", "stop-3"];
    await store.emails.bulkPut(ids.map((id) => makeEmail(id, { cleanMarkdown: `${id.toUpperCase()}_BODY` })));
    await store.items.bulkPut(ids.map((id) => makeItem(`${id}::old`, id, { summary: `${id} old summary` })));
    await store.reports.put(makeReport("stop-report"));
    return ids;
  }

  it("aborting after the first repair keeps email 1 and writes nothing for later emails", async () => {
    const store = makeStore();
    const ids = await seedThree(store);
    const calls: string[] = [];
    const beforeReports = await store.reports.toArray();
    const beforeSecond = await store.items.where("emailId").equals("stop-2").toArray();
    const beforeThird = await store.items.where("emailId").equals("stop-3").toArray();
    const controller = new AbortController();
    const engine = makeWritingEngine(store, calls);
    const progress = await runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all" },
      store,
      engine,
      signal: controller.signal,
      locale: "en-US",
      onProgress: (snapshot) => {
        if (snapshot.auditedCount === 1 && !controller.signal.aborted) controller.abort();
      },
    });
    expect(calls).toEqual([ids[0]]);
    expect(progress.cancelled).toBe(true);
    expect(progress.auditedCount).toBe(1);
    expect((await store.items.where("emailId").equals(ids[0] ?? "").toArray())[0]?.title).toBe("Repaired");
    expect(await store.items.where("emailId").equals("stop-2").toArray()).toEqual(beforeSecond);
    expect(await store.items.where("emailId").equals("stop-3").toArray()).toEqual(beforeThird);
    expect(await store.reports.toArray()).toEqual(beforeReports);
  });

  it("halts cleanly at the daily soft cap while retaining completed repairs", async () => {
    const store = makeStore();
    const ids = await seedThree(store);
    const calls: string[] = [];
    tokenActions.resetTodayUsage();
    tokenActions.setDailySoftCap(1_000);
    const engine = makeWritingEngine(store, calls, () => { tokenActions.recordTokens(1_000); });
    const progress = await runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all" },
      store,
      engine,
      locale: "en-US",
    });
    expect(getTokenSnapshot().isSoftCapReached).toBe(true);
    expect(progress.stoppedBySoftCap).toBe(true);
    expect(progress.cancelled).toBe(false);
    expect(calls).toEqual([ids[0]]);
    expect(progress.auditedCount).toBe(1);
    expect(progress.repairedCount).toBe(1);
    expect((await store.items.where("emailId").equals(ids[0] ?? "").toArray())[0]?.title).toBe("Repaired");
    expect((await store.items.where("emailId").equals("stop-2").toArray())[0]?.summary).toBe("stop-2 old summary");
  });
});

describe("Phase 5.5 offline demo data repair responses", () => {
  function auditPrompt(marker: string, digest: unknown): { system: string; user: string } {
    return {
      system: `${marker}\nOutput language: en-US.`,
      user: `<<<UNTRUSTED_EMAIL_deadbeef>>>\n${JSON.stringify(digest)}\n<<<END_UNTRUSTED_EMAIL_deadbeef>>>`,
    };
  }

  it("marks banned summaries and incomplete fields as failed while passing clean mail", () => {
    const badSummary = "\u8FD9\u662F\u4E00\u5C01\u5173\u4E8E\u7535\u68AF\u7684\u901A\u77E5\u3002";
    const l1 = auditPrompt("[DATA_REPAIR_LAYER1_AUDIT]", {
      emails: [
        { emailId: "bad", items: [{ summary: badSummary }] },
        { emailId: "good", items: [{ summary: "Lift is down until Tuesday." }] },
      ],
    });
    const l1Output = JSON.parse(buildDemoCompletion(l1.system, l1.user)) as {
      verdicts: { email_id: string; pass_stage1: boolean }[];
    };
    expect(l1Output.verdicts.find((verdict) => verdict.email_id === "bad")?.pass_stage1).toBe(false);
    expect(l1Output.verdicts.find((verdict) => verdict.email_id === "good")?.pass_stage1).toBe(true);

    const l2 = auditPrompt("[DATA_REPAIR_LAYER2_AUDIT]", {
      emails: [
        {
          emailId: "missing-field",
          matchedRule: { custom_fields: [{ key: "amount", required: true }] },
          items: [{ fields: {}, tags: [] }],
        },
        {
          emailId: "too-many-tags",
          matchedRule: { custom_fields: [] },
          items: [{ fields: {}, tags: Array.from({ length: MAX_TAGS_PER_EMAIL + 1 }, (_unused, index) => `t${index}`) }],
        },
        {
          emailId: "clean",
          matchedRule: { custom_fields: [{ key: "amount", required: true }] },
          items: [{ fields: { amount: "12.00" }, tags: ["bill"] }],
        },
      ],
    });
    const l2Output = JSON.parse(buildDemoCompletion(l2.system, l2.user)) as {
      verdicts: { email_id: string; pass_stage2: boolean }[];
    };
    expect(l2Output.verdicts.find((verdict) => verdict.email_id === "missing-field")?.pass_stage2).toBe(false);
    expect(l2Output.verdicts.find((verdict) => verdict.email_id === "too-many-tags")?.pass_stage2).toBe(false);
    expect(l2Output.verdicts.find((verdict) => verdict.email_id === "clean")?.pass_stage2).toBe(true);
  });
});
