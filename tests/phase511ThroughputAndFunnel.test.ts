import { afterEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  MockAdapter,
  MAX_EVENT_CHAIN_NODES,
  buildStandardTagDictionary,
  callStreamingNdjsonLLM,
  callTextLLM,
  computeDualRepairSignatures,
  createCoreEngine,
  createDefaultConfig,
  decodeCompactTags,
  getEndpointZeroThinkingSupport,
  inspectAndCleanStoreTags,
  parseStage1BatchOutput,
  reduceCandidateEventChains,
  resetEndpointCapabilityCache,
  verifyEmailFactAnchors,
  type CandidateEventChain,
  type ChatMessage,
  type CoreEngineAPI,
  type ExtractedItem,
  type ModelSlotConfig,
  type Rule,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { resetDataRepairState, runDataRepairJob } from "../src/ui/services/dataRepairEngine";
import { getEffectiveBootstrapGuidance } from "../src/ui/services/promptPolicyStore";
import {
  ACCELERATOR_POOL_STORAGE_KEY,
  listMaskedAcceleratorEndpoints,
  saveAcceleratorEndpoint,
} from "../src/ui/services/batchAcceleratorPool";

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

const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };
const DAY = 86_400_000;
const encoder = new TextEncoder();
const openStores: CleverInboxStore[] = [];
let dbCounter = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function makeStore(prefix: string): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`${prefix}-${dbCounter}`);
  openStores.push(store);
  return store;
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: "acc",
    accountName: "Acc",
    folderName: "Inbox",
    subject: `Subject ${id}`,
    sender: "sender@example.test",
    receivedAt: Date.now() - 60_000,
    cleanMarkdown: `Body text for ${id} without numeric anchors`,
    rawPlainText: `Body text for ${id} without numeric anchors`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "fetched",
    syncBatchId: "batch-511",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: null,
    syncBatchId: "batch-511",
    receivedAt: Date.now() - 60_000,
    title: `Title ${emailId}`,
    summary: `Summary ${emailId}`,
    reason: "Routine",
    importanceScore: 5,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
    ...overrides,
  };
}

function completion(content: string, status = 200): Response {
  const ok = status >= 200 && status < 300;
  const body = ok
    ? JSON.stringify({ id: "cmp", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content } }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })
    : JSON.stringify({ error: { message: `status ${status}` } });
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

function parseBody(init?: RequestInit): Record<string, unknown> | undefined {
  const raw = typeof init?.body === "string" ? init.body : "";
  try {
    const parsed: unknown = JSON.parse(raw);
    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

function messagesOf(body: Record<string, unknown> | undefined): readonly ChatMessage[] {
  if (body === undefined) return [];
  const messages = body["messages"];
  if (!Array.isArray(messages)) return [];
  const out: ChatMessage[] = [];
  for (const entry of messages) {
    if (!isRecord(entry)) continue;
    const role = entry["role"];
    const content = entry["content"];
    if ((role === "system" || role === "user" || role === "assistant") && typeof content === "string") {
      out.push({ role, content });
    }
  }
  return out;
}

function systemOf(body: Record<string, unknown> | undefined): string {
  return messagesOf(body).filter((message) => message.role === "system").map((message) => typeof message.content === "string" ? message.content : "").join("\n");
}

function userOf(body: Record<string, unknown> | undefined): string {
  return messagesOf(body).filter((message) => message.role === "user").map((message) => typeof message.content === "string" ? message.content : "").join("\n");
}

function sseFrame(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

function sseResponse(content: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(sseFrame(content)));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

function stage1Ids(user: string): string[] {
  const out: string[] = [];
  const re = /=== \[EMAIL #\d+ \| email_id:\s*([^|\]\n]+)/g;
  for (const match of user.matchAll(re)) {
    const id = match[1]?.trim() ?? "";
    if (id.length > 0) out.push(id);
  }
  return out;
}

function stage2Keys(user: string): { itemKey: string; emailId: string }[] {
  const out: { itemKey: string; emailId: string }[] = [];
  const re = /=== \[ITEM #\d+ \| item_key:\s*([^|\]\n]+) \| email_id:\s*([^|\]\n]+)/g;
  for (const match of user.matchAll(re)) {
    const itemKey = match[1]?.trim() ?? "";
    const emailId = match[2]?.trim() ?? "";
    if (itemKey.length > 0) out.push({ itemKey, emailId });
  }
  return out;
}

function fakeEngine(rerun: (ids: readonly string[]) => Promise<void>): CoreEngineAPI {
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async (ids) => { await rerun(ids); return { batchId: "rerun", processedCount: ids.length, failedCount: 0 }; },
    setIgnored: async () => undefined,
    generateReport: async () => ({ id: "r", createdAt: Date.now(), markdown: "# r", coveredFromTs: 0, coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US" }),
    exportData: async () => ({ filename: "x", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
}

async function seedSlots(store: CleverInboxStore): Promise<void> {
  for (const slot of ["tier1", "tier2", "data_repair"] as const) {
    await store.saveSecret({ ...SLOT_BASE, slot, model: `${slot}-model` });
  }
}

async function seedConfig(store: CleverInboxStore): Promise<RulesConfig> {
  const config = createDefaultConfig({ uiLocale: "en-US" });
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  return config;
}

afterEach(async () => {
  resetEndpointCapabilityCache();
  resetDataRepairState();
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
});

describe("Phase 5.11 zero-CoT parameter injection and adaptive 400/422 stripping", () => {
  it("injects thinking disabled for DeepSeek, thinkingConfig 0 for Gemini, and reasoning_effort none for OpenAI-compatible endpoints", async () => {
    resetEndpointCapabilityCache();
    const captured: Record<string, unknown>[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      if (body !== undefined) captured.push(body);
      return completion("pong");
    };
    const deepseek: ModelSlotConfig = { slot: "tier1", baseUrl: "https://api.deepseek.test/v1", apiKey: "sk-a", model: "deepseek-chat" };
    const gemini: ModelSlotConfig = { slot: "tier1", baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai", apiKey: "sk-b", model: "gemini-2.5-flash" };
    const openai: ModelSlotConfig = { slot: "tier1", baseUrl: "https://api.openai-compatible.test/v1", apiKey: "sk-c", model: "gpt-4o-mini" };

    await callTextLLM(deepseek, [{ role: "user", content: "ping" }], { fetchImpl, thinkingMode: "disabled", maxRetries: 0, baseBackoffMs: 0 });
    await callTextLLM(gemini, [{ role: "user", content: "ping" }], { fetchImpl, thinkingMode: "disabled", maxRetries: 0, baseBackoffMs: 0 });
    await callTextLLM(openai, [{ role: "user", content: "ping" }], { fetchImpl, thinkingMode: "disabled", maxRetries: 0, baseBackoffMs: 0 });

    const [ds, gm, oa] = captured;
    expect(ds?.["thinking"]).toEqual({ type: "disabled" });
    expect(ds?.["temperature"]).toBe(0.1);
    expect(gm?.["thinkingConfig"]).toEqual({ thinkingBudget: 0 });
    expect(gm?.["temperature"]).toBe(0.1);
    expect(oa?.["reasoning_effort"]).toBe("none");
    expect(oa?.["temperature"]).toBe(0.1);
  });

  it.each([400, 422])("strips the thinking field on HTTP %i once, remembers the endpoint, and never retries the rejected field again", async (status) => {
    resetEndpointCapabilityCache();
    const baseUrl = `https://adaptive-${status}.test/v1`;
    const slot: ModelSlotConfig = { slot: "tier1", baseUrl, apiKey: "sk-x", model: "deepseek-reasoner" };
    const bodies: Record<string, unknown>[] = [];
    let rejected = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      if (body !== undefined) bodies.push(body);
      if (body?.["thinking"] !== undefined) {
        rejected += 1;
        return completion("bad", status);
      }
      return completion("ok");
    };
    const first = await callTextLLM(slot, [{ role: "user", content: "ping" }], { fetchImpl, thinkingMode: "disabled", maxRetries: 0, baseBackoffMs: 0 });
    expect(first).toBe("ok");
    expect(rejected).toBe(1);
    expect(bodies).toHaveLength(2);
    expect(bodies[0]?.["thinking"]).toEqual({ type: "disabled" });
    expect(bodies[1]?.["thinking"]).toBeUndefined();
    expect(getEndpointZeroThinkingSupport(baseUrl, slot.model)).toBe(false);

    const second = await callTextLLM(slot, [{ role: "user", content: "ping" }], { fetchImpl, thinkingMode: "disabled", maxRetries: 0, baseBackoffMs: 0 });
    expect(second).toBe("ok");
    expect(rejected).toBe(1);
    expect(bodies).toHaveLength(3);
    expect(bodies[2]?.["thinking"]).toBeUndefined();
    expect(bodies[2]?.["temperature"]).toBe(0.1);
  });
});

describe("Phase 5.11 streaming NDJSON line-by-line parsing and tag decoding", () => {
  it("emits each object immediately after its terminating newline and decodes integer tag codes", async () => {
    const tagDict = buildStandardTagDictionary(["\u8bfe\u7a0b\u901a\u77e5", "\u91cd\u8981"]);
    const emails = [makeEmail("stream-0"), makeEmail("stream-1")];
    const lines = [
      '{"i":0,"s":"\u6458\u8981A","t":[1,"\u65b0\u6807\u7b7e"],"p":2,"d":0,"u":0}',
      '{"i":1,"s":"\u6458\u8981B","t":[2],"p":3,"d":1,"u":1}',
    ];
    const frames = lines.map((line) => sseFrame(`${line}\n`));
    const seen: unknown[] = [];
    const progress: number[] = [];
    let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controllerRef = controller;
        controller.enqueue(encoder.encode(frames[0] ?? ""));
      },
    });
    const onObject = (obj: unknown, lineIndex: number): void => {
      seen.push(obj);
      progress.push(lineIndex);
      if (seen.length < lines.length) {
        controllerRef?.enqueue(encoder.encode(frames[seen.length] ?? ""));
      } else {
        controllerRef?.close();
      }
    };
    const slot: ModelSlotConfig = { slot: "tier1", baseUrl: "https://stream.test/v1", apiKey: "sk-s", model: "gpt-4o-mini" };
    const result = await callStreamingNdjsonLLM(slot, [{ role: "user", content: "stream" }], {
      fetchImpl: async () => new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }),
      onObject,
      thinkingMode: "disabled",
    });
    expect(seen).toHaveLength(2);
    expect(progress).toEqual([0, 1]);
    expect(result.objects).toHaveLength(2);
    expect(result.partialDisconnect).toBe(false);
    expect(result.rawText).toContain("\u6458\u8981A");
    expect(result.rawText).toContain("\u6458\u8981B");

    const parsed = parseStage1BatchOutput(result.objects, emails, tagDict);
    expect(parsed).toHaveLength(2);
    const first = parsed.find((entry) => entry.emailId === "stream-0");
    const second = parsed.find((entry) => entry.emailId === "stream-1");
    expect(first?.summary).toBe("\u6458\u8981A");
    expect(first?.tags).toEqual(["\u8bfe\u7a0b\u901a\u77e5", "\u65b0\u6807\u7b7e"]);
    expect(first?.priority).toBe(2);
    expect(first?.deepExtraction).toBe(false);
    expect(first?.uncertain).toBe(false);
    expect(second?.tags).toEqual(["\u91cd\u8981"]);
    expect(second?.priority).toBe(3);
    expect(second?.deepExtraction).toBe(true);
    expect(second?.uncertain).toBe(true);
  });

  it("keeps the two fully parsed lines when the connection breaks halfway through the third line", async () => {
    const emails = [makeEmail("cut-0"), makeEmail("cut-1"), makeEmail("cut-2")];
    const dict = buildStandardTagDictionary([]);
    const full = [
      '{"i":0,"s":"KEEP_A","t":[],"p":2,"d":0,"u":0}',
      '{"i":1,"s":"KEEP_B","t":[],"p":2,"d":0,"u":0}',
    ];
    const partial = '{"i":2,"s":"BROKEN';
    let index = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (index < full.length) {
          controller.enqueue(encoder.encode(sseFrame(`${full[index] ?? ""}\n`)));
          index += 1;
          return;
        }
        if (index === full.length) {
          controller.enqueue(encoder.encode(sseFrame(partial)));
          index += 1;
          return;
        }
        controller.error(new Error("network down"));
      },
    }, { highWaterMark: 0 });
    const slot: ModelSlotConfig = { slot: "tier1", baseUrl: "https://cut.test/v1", apiKey: "sk-c", model: "gpt-4o-mini" };
    const result = await callStreamingNdjsonLLM(slot, [{ role: "user", content: "cut" }], {
      fetchImpl: async () => new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }),
      thinkingMode: "disabled",
    });
    expect(result.objects).toHaveLength(2);
    expect(result.partialDisconnect).toBe(true);
    const parsed = parseStage1BatchOutput(result.objects, emails, dict);
    expect(parsed.map((entry) => entry.summary).sort()).toEqual(["KEEP_A", "KEEP_B"]);
  });
});
describe("Phase 5.11 local supplementary rerun after a mid-stream disconnect", () => {
  it("keeps the first two parsed emails and reruns only the single missing email", async () => {
    const store = makeStore("Phase511PartialRerun");
    const config = await seedConfig(store);
    await seedSlots(store);
    const ids = ["partial-0", "partial-1", "partial-2"];
    await store.emails.bulkPut(ids.map((id) => makeEmail(id, { subject: `Subject ${id}`, cleanMarkdown: `Benign body ${id}` })));

    const batchPrompts: string[][] = [];
    const legacyPrompts: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        batchPrompts.push(batchIds);
        const served = batchIds.slice(0, 2);
        const lines = served.map((id, index) => `{"i":${index},"s":"S1_${id}","t":[],"p":2,"d":0,"u":0}\n`);
        let cursor = 0;
        const stream = new ReadableStream<Uint8Array>({
          pull(controller) {
            if (cursor < lines.length) {
              controller.enqueue(encoder.encode(sseFrame(lines[cursor] ?? "")));
              cursor += 1;
              return;
            }
            if (cursor === lines.length) {
              controller.enqueue(encoder.encode(sseFrame('{"i":2,"s":"HALF')));
              cursor += 1;
              return;
            }
            controller.error(new Error("network down"));
          },
        }, { highWaterMark: 0 });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      if (system.includes("Tier 1 catalog router")) {
        legacyPrompts.push(user);
        return completion(JSON.stringify({
          is_pure_spam: false,
          atomic_events: [{ temp_title: "Missing", excerpt: "S1_MISSING", importance_score: 2, matched_rule_id: null, link_keys: [], tags: [], needs_deep_extraction: false }],
        }));
      }
      return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [] }));
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    const result = await engine.rerunAI(ids);

    expect(result.failedCount).toBe(0);
    expect(batchPrompts).toHaveLength(1);
    expect(batchPrompts[0]).toHaveLength(3);
    expect(legacyPrompts).toHaveLength(1);
    const missingId = batchPrompts[0]?.[2] ?? ids[2] ?? "partial-2";
    expect(legacyPrompts[0]).toContain(`Subject ${missingId}`);
    for (const id of ids) {
      const email = await store.emails.get(id);
      expect(email?.status).toBe("tier2_done");
      const items = await store.items.where("emailId").equals(id).toArray();
      expect(items[0]?.summary).toBe(id === missingId ? "S1_MISSING" : `S1_${id}`);
    }
  }, 60_000);
});

describe("Phase 5.11 byte-aligned prefix cache and single-flight canary warmup", () => {
  it("keeps every stage-1 system prompt byte-identical, puts dynamic context at the end of the user message, and starts the canary first", async () => {
    const store = makeStore("Phase511Canary");
    await seedConfig(store);
    await seedSlots(store);
    const total = 25;
    const ids = Array.from({ length: total }, (_unused, index) => `canary-${String(index).padStart(2, "0")}`);
    await store.emails.bulkPut(ids.map((id, index) => makeEmail(id, {
      subject: `Routine update ${index}`,
      receivedAt: Date.now() - index * 60_000,
      cleanMarkdown: `Routine update number ${index}. Everything is on track.`,
      rawPlainText: `Routine update number ${index}. Everything is on track.`,
    })));

    const systems: string[] = [];
    const users: string[] = [];
    const calls: string[][] = [];
    const startsAfterCanary: boolean[] = [];
    let canaryResolved = false;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (!system.includes("[STAGE1_MICRO_BATCH]")) {
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [] }));
      }
      const batchIds = stage1Ids(user);
      const callIndex = calls.length;
      calls.push(batchIds);
      systems.push(system);
      users.push(user);
      if (callIndex > 0) startsAfterCanary.push(canaryResolved);
      if (callIndex === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
        canaryResolved = true;
      }
      const content = JSON.stringify({
        results: batchIds.map((id) => ({
          email_id: id,
          is_pure_spam: false,
          atomic_events: [{ temp_title: "Routine", excerpt: `FAST_${id}`, importance_score: 2, matched_rule_id: null, link_keys: [], tags: [], needs_deep_extraction: false }],
        })),
      });
      return completion(content);
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI(ids);

    expect(calls.length).toBeGreaterThanOrEqual(3);
    expect(calls[0]?.length).toBeLessThanOrEqual(3);
    expect(calls[0]?.length).toBe(3);
    expect(startsAfterCanary.length).toBe(calls.length - 1);
    expect(startsAfterCanary.every((value) => value === true)).toBe(true);
    expect(calls.slice(1).reduce((sum, batch) => sum + batch.length, 0)).toBe(total - 3);
    expect(new Set(calls.flat()).size).toBe(total);
    const firstSystem = systems[0] ?? "";
    expect(systems.length).toBe(calls.length);
    expect(systems.every((system) => system === firstSystem)).toBe(true);
    expect(firstSystem.includes("current_time:")).toBe(false);
    for (const user of users) {
      const dynamicIndex = user.lastIndexOf("[DYNAMIC_BATCH_CONTEXT]");
      const fenceIndex = user.lastIndexOf("<<<END_UNTRUSTED_EMAIL_");
      expect(dynamicIndex).toBeGreaterThan(fenceIndex);
      expect(user.slice(dynamicIndex)).toContain("active_event_chains:");
    }
    for (const id of ids) {
      expect((await store.emails.get(id))?.status).toBe("tier2_done");
    }
  }, 60_000);
});
describe("Phase 5.11 local fact anchors and single-email isolation rerun", () => {
  it("rejects cross-email amount bleed and untranslated English while accepting source-backed amounts", () => {
    const bill = makeEmail("anchor-direct", {
      subject: "Bill notice",
      cleanMarkdown: "Amount due is 128.50 AUD",
      rawPlainText: "Amount due is 128.50 AUD",
    });
    expect(verifyEmailFactAnchors(bill, "Total due $9,876.54", {}, "en-US")).toMatchObject({ ok: false, reason: "numeric_hallucination" });
    expect(verifyEmailFactAnchors(bill, "Total due $128.50", {}, "en-US").ok).toBe(true);
    expect(verifyEmailFactAnchors(bill, "This sentence is entirely untranslated English text that should be blocked", {}, "zh-CN"))
      .toMatchObject({ ok: false, reason: "untranslated_english" });
  });

  it("reruns only the single contaminated email through a batch-size-one channel while siblings pass untouched", async () => {
    const store = makeStore("Phase511FactIsolation");
    await seedConfig(store);
    await seedSlots(store);
    const ids = ["fa-zero", "fa-one", "fa-two", "fa-three"];
    const badId = "fa-two";
    await store.emails.bulkPut(ids.map((id, index) => makeEmail(id, {
      receivedAt: Date.now() - (ids.length - index) * 60_000,
      cleanMarkdown: `Plain body for ${id} with no amounts`,
      rawPlainText: `Plain body for ${id} with no amounts`,
    })));

    const stage2BatchCalls: { itemKey: string; emailId: string }[][] = [];
    const stage2SingleCalls: { itemKey: string; emailId: string; items: number }[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        const content = JSON.stringify({
          results: batchIds.map((id) => ({
            email_id: id,
            is_pure_spam: false,
            atomic_events: [{ temp_title: `T-${id}`, excerpt: `S1_${id}`, importance_score: 9, matched_rule_id: null, link_keys: [], tags: [], needs_deep_extraction: true }],
          })),
        });
        return completion(content);
      }
      if (system.includes("Tier 1 catalog router")) {
        return completion(JSON.stringify({
          is_pure_spam: false,
          atomic_events: [{ temp_title: "T-single", excerpt: "S1_SINGLE", importance_score: 9, matched_rule_id: null, link_keys: [], tags: [], needs_deep_extraction: true }],
        }));
      }
      if (system.includes("You are the Tier 2 field extractor for a single item.")) {
        const keys = stage2Keys(user);
        const first = keys[0];
        stage2SingleCalls.push({ itemKey: first?.itemKey ?? "", emailId: first?.emailId ?? "", items: keys.length });
        const results = keys.map((entry) => ({
          item_key: entry.itemKey,
          title: `Single ${entry.emailId}`,
          summary: `SINGLE_FIXED_${entry.emailId}`,
          reason: "Routine",
          deadline: null,
          action_url: null,
          fields: {},
          tags: [],
          topic_key: null,
          chain_title: null,
          canonical_stage: null,
          status_label: null,
          residual_note: null,
        }));
        return completion(JSON.stringify({ results }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        stage2BatchCalls.push(keys);
        const results = keys.map((entry) => ({
          item_key: entry.itemKey,
          title: `Batch ${entry.emailId}`,
          summary: entry.emailId === badId ? "Total due $9,876.54" : `BATCH_OK_${entry.emailId}`,
          reason: "Routine",
          deadline: null,
          action_url: null,
          fields: {},
          tags: [],
          topic_key: null,
          chain_title: null,
          canonical_stage: null,
          status_label: null,
          residual_note: null,
        }));
        return completion(JSON.stringify({ results }));
      }
      return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [] }));
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI(ids);

    expect(stage2BatchCalls).toHaveLength(1);
    expect(stage2BatchCalls[0]).toHaveLength(4);
    expect(stage2SingleCalls).toHaveLength(1);
    expect(stage2SingleCalls[0]?.emailId).toBe(badId);
    expect(stage2SingleCalls[0]?.items).toBe(1);
    for (const id of ids) {
      const items = await store.items.where("emailId").equals(id).toArray();
      expect(items[0]?.summary).toBe(id === badId ? `SINGLE_FIXED_${badId}` : `BATCH_OK_${id}`);
    }
  }, 60_000);

  it("washes one broadcast copy and clones the identical result to sibling emails without extra model calls", async () => {
    const store = makeStore("Phase511BroadcastClone");
    await seedConfig(store);
    await seedSlots(store);
    const trio = ["copy-a", "copy-b", "copy-c"];
    const now = Date.now();
    const trioEmails = trio.map((id, index) => makeEmail(id, {
      sender: "digest@example.test",
      subject: "Weekly digest",
      receivedAt: now - (3 - index) * 60_000,
      cleanMarkdown: "Identical broadcast body text for every recipient.",
      rawPlainText: "Identical broadcast body text for every recipient.",
    }));
    const other = makeEmail("copy-other", {
      sender: "note@example.test",
      subject: "Different note",
      receivedAt: now - 10 * 60_000,
      cleanMarkdown: "Other body text.",
      rawPlainText: "Other body text.",
    });
    await store.emails.bulkPut([...trioEmails, other]);

    const prompts: string[][] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (!system.includes("[STAGE1_MICRO_BATCH]")) {
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [] }));
      }
      const batchIds = stage1Ids(user);
      prompts.push(batchIds);
      const content = JSON.stringify({
        results: batchIds.map((id) => ({
          email_id: id,
          is_pure_spam: false,
          atomic_events: [{ temp_title: "Copied", excerpt: `COPY_${id}`, importance_score: 2, matched_rule_id: null, link_keys: [], tags: [], needs_deep_extraction: false }],
        })),
      });
      return completion(content);
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI([...trio, other.id]);

    expect(prompts).toHaveLength(1);
    expect(prompts[0]).toHaveLength(2);
    const shownTrio = trio.filter((id) => prompts[0]?.includes(id));
    expect(shownTrio).toHaveLength(1);
    expect(prompts[0]?.includes(other.id)).toBe(true);
    const primary = shownTrio[0] ?? "";
    const summaries: string[] = [];
    for (const id of trio) {
      const email = await store.emails.get(id);
      expect(email?.status).toBe("tier2_done");
      const items = await store.items.where("emailId").equals(id).toArray();
      expect(items).toHaveLength(1);
      summaries.push(items[0]?.summary ?? "");
    }
    expect(new Set(summaries).size).toBe(1);
    expect(summaries[0]).toBe(`COPY_${primary}`);
    const otherItems = await store.items.where("emailId").equals(other.id).toArray();
    expect(otherItems[0]?.summary).toBe(`COPY_${other.id}`);
  }, 60_000);
});
async function waitUntil(predicate: () => boolean, timeoutMs = 8_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitUntil timed out");
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

describe("Phase 5.11 dual signature fast lane and 28-email audit consumers", () => {
  it("skips untouched fast-track mail and reruns only stage 2 for deep-rule mail after a stage-2-only change", async () => {
    const store = makeStore("Phase511DualSig");
    await seedSlots(store);
    const base = createDefaultConfig({ uiLocale: "en-US" });
    const rule: Rule = {
      id: "deep-rule",
      name: "Deep rule",
      enabled: true,
      override_spam: false,
      priority: "medium",
      match_hint: "",
      display_mode: "table_row",
      custom_fields: [{ key: "ref", label: "Ref", type: "string", required: false, exact_verify: false, hint: "" }],
      fixed_briefing_prefix: false,
    };
    const config: RulesConfig = { ...base, global: { ...base.global, output_language: "en-US" }, rules: [...base.rules, rule] };
    await store.config.put({ key: "active", config, updatedAt: Date.now() });
    const directives = await store.getPromptDirectives();
    const bootstrap = getEffectiveBootstrapGuidance("en-US");
    const oldDual = computeDualRepairSignatures(config, directives, bootstrap);

    const fast = makeEmail("sig-fast", { status: "tier2_done" });
    const deep = makeEmail("sig-deep", { status: "tier2_done" });
    await store.emails.bulkPut([fast, deep]);
    await store.items.bulkPut([
      makeItem("sig-fast::0", fast.id, { summary: "Fast summary", ext: { stage1_sig: oldDual.stage1Sig, stage2_sig: oldDual.stage2Sig, repair_sig: oldDual.combined } }),
      makeItem("sig-deep::0", deep.id, { ruleId: rule.id, summary: "Deep summary", ext: { stage1_sig: oldDual.stage1Sig, stage2_sig: oldDual.stage2Sig, repair_sig: oldDual.combined } }),
    ]);

    const changedRule: Rule = { ...rule, custom_fields: [...rule.custom_fields, { key: "note", label: "Note", type: "string", required: false, exact_verify: false, hint: "" }] };
    const changedConfig: RulesConfig = { ...config, rules: [...base.rules, changedRule] };
    await store.config.put({ key: "active", config: changedConfig, updatedAt: Date.now() + 10 });

    let auditCalls = 0;
    let stage2Calls = 0;
    let engineCalls = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (system.includes("[DATA_REPAIR_COMPACT_AUDIT]")) {
        auditCalls += 1;
        return completion(JSON.stringify({ results: [] }));
      }
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        return completion(JSON.stringify({ results: [] }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        stage2Calls += 1;
        const keys = stage2Keys(user);
        return completion(JSON.stringify({
          results: keys.map((entry) => ({
            item_key: entry.itemKey, title: "Deep title", summary: "STAGE2_ONLY", reason: "Routine",
            deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null,
            canonical_stage: null, status_label: null, residual_note: null,
          })),
        }));
      }
      return completion("{}");
    };
    const engine = fakeEngine(async () => { engineCalls += 1; });
    const progress = await runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all" },
      store,
      engine,
      fetchImpl,
      bypassSoftCap: true,
      locale: "en-US",
    });

    expect(auditCalls).toBe(0);
    expect(engineCalls).toBe(0);
    expect(stage2Calls).toBe(1);
    expect(progress.skippedCount).toBe(1);
    expect(progress.repairedStage2Count).toBe(1);
    expect(progress.failedCount).toBe(0);
    const fastItems = await store.items.where("emailId").equals(fast.id).toArray();
    const deepItems = await store.items.where("emailId").equals(deep.id).toArray();
    expect(fastItems[0]?.summary).toBe("Fast summary");
    expect(deepItems[0]?.summary).toBe("STAGE2_ONLY");
  }, 60_000);

  it("packs 28 audit candidates into one streaming request and lets stage-1 and stage-2 consumers rewrite concurrently", async () => {
    const store = makeStore("Phase511Audit28");
    await seedConfig(store);
    await seedSlots(store);
    const total = 28;
    const ids = Array.from({ length: total }, (_unused, index) => `audit28-${String(index).padStart(2, "0")}`);
    const now = Date.now();
    await store.emails.bulkPut(ids.map((id, index) => makeEmail(id, { status: "tier2_done", receivedAt: now - index * 60_000 })));
    await store.items.bulkPut(ids.map((id, index) => makeItem(`${id}::0`, id, {
      summary: `CAND_${id}`,
      receivedAt: now - index * 60_000,
      ext: { stage1_sig: "stale-stage1", stage2_sig: "stale-stage2", repair_sig: "stale-combined" },
    })));

    let stage1EngineEntered = false;
    let stage2FetchStarted = false;
    let auditDigestCount = 0;
    let stage2RepairCount = 0;
    let releaseStage1: () => void = () => undefined;
    const stage1Gate = new Promise<void>((resolve) => { releaseStage1 = resolve; });

    const fetchImpl: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (system.includes("[DATA_REPAIR_COMPACT_AUDIT]")) {
        auditDigestCount = (user.match(/"i":\d+/g) ?? []).length;
        const lines = Array.from({ length: auditDigestCount }, (_unused, index) => {
          const verdict = index < 10 ? 1 : index < 20 ? 2 : 0;
          return `${JSON.stringify({ i: index, v: verdict })}\n`;
        });
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const line of lines) controller.enqueue(encoder.encode(sseFrame(line)));
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        stage2FetchStarted = true;
        const keys = stage2Keys(user);
        stage2RepairCount += keys.length;
        const lines = keys.map((entry, index) => `${JSON.stringify({
          i: index, item_key: entry.itemKey, title: "Stage2", summary: "REPAIRED_STAGE2", reason: "Routine",
          deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null,
          canonical_stage: null, status_label: null, residual_note: null,
        })}\n`);
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            for (const line of lines) controller.enqueue(encoder.encode(sseFrame(line)));
            controller.close();
          },
        });
        return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
      }
      return completion("{}");
    };
    const engine = fakeEngine(async (batch) => {
      stage1EngineEntered = true;
      await stage1Gate;
      for (const id of batch) {
        await store.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { summary: "REPAIRED_STAGE1" })]);
        const email = await store.emails.get(id);
        if (email !== undefined) await store.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
      }
    });
    const job = runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all" },
      store,
      engine,
      fetchImpl,
      bypassSoftCap: true,
      locale: "en-US",
      concurrency: 2,
    });
    await waitUntil(() => stage1EngineEntered && stage2FetchStarted);
    releaseStage1();
    const progress = await job;

    expect(auditDigestCount).toBe(28);
    expect(stage2RepairCount).toBe(10);
    expect(progress.auditedCount).toBe(28);
    expect(progress.skippedCount).toBe(8);
    expect(progress.repairedCount).toBe(20);
    expect(progress.failedCount).toBe(0);
    expect(progress.paused).toBe(false);
    const summaries = (await store.items.toArray()).map((item) => item.summary);
    expect(summaries.filter((summary) => summary === "REPAIRED_STAGE1")).toHaveLength(10);
    expect(summaries.filter((summary) => summary === "REPAIRED_STAGE2")).toHaveLength(10);
    expect(summaries.filter((summary) => summary.startsWith("CAND_"))).toHaveLength(8);
  }, 60_000);
});

describe("Phase 5.11 map-reduce chains, bulk tag cleanup, and masked accelerator pool", () => {
  it("merges synonymous candidates, keeps time order, caps nodes at 100, drops receipt/OTP noise, and preserves manual chains", () => {
    const now = Date.now();
    const base: CandidateEventChain = {
      topicKey: "cbdcollege-certification",
      chainTitle: "CBD College certification",
      canonicalStage: "active",
      statusLabel: "In progress",
      residualNote: null,
      senderDomain: "cbdcollege.edu.au",
      occurredAt: now - 3 * DAY,
      emailId: "chain-a",
    };
    const continuation: CandidateEventChain = {
      ...base,
      topicKey: "cbdcollege-certification-2026",
      chainTitle: "CBD College certification 2026",
      occurredAt: now - 2 * DAY,
      emailId: "chain-b",
      threadRootKey: "thread-abc",
    };
    const manualReceipt: CandidateEventChain = {
      topicKey: "acme-receipt",
      chainTitle: "Receipt payment received",
      canonicalStage: "active",
      statusLabel: "Active",
      occurredAt: now - DAY,
      emailId: "manual-receipt",
      isManualChain: true,
    };
    const noiseReceipt: CandidateEventChain = {
      topicKey: "shop-receipt",
      chainTitle: "Receipt payment received",
      canonicalStage: "active",
      statusLabel: "Active",
      occurredAt: now - DAY,
      emailId: "noise-receipt",
    };
    const noiseOtp: CandidateEventChain = {
      topicKey: "login-otp",
      chainTitle: "Your verification code",
      canonicalStage: "active",
      statusLabel: "Active",
      occurredAt: now - DAY,
      emailId: "noise-otp",
    };
    const reduced = reduceCandidateEventChains([continuation, base, manualReceipt, noiseReceipt, noiseOtp], { nowMs: now });
    expect(reduced).toHaveLength(2);
    const merged = reduced.find((chain) => chain.topicKey.includes("cbdcollege"));
    expect(merged?.boundEmailIds).toEqual(["chain-a", "chain-b"]);
    expect(merged?.isManualChain).toBeUndefined();
    const manual = reduced.find((chain) => chain.topicKey === "acme-receipt");
    expect(manual?.isManualChain).toBe(true);

    const capCandidates: CandidateEventChain[] = Array.from({ length: 150 }, (_unused, index) => ({
      topicKey: "cap-topic",
      chainTitle: "Capacity chain",
      canonicalStage: "active",
      statusLabel: "Active",
      occurredAt: now + index,
      emailId: `cap-${String(index).padStart(3, "0")}`,
    }));
    const capped = reduceCandidateEventChains(capCandidates, { nowMs: now });
    expect(MAX_EVENT_CHAIN_NODES).toBe(100);
    expect(capped).toHaveLength(1);
    expect(capped[0]?.boundEmailIds).toHaveLength(100);
    expect(capped[0]?.boundEmailIds[0]).toBe("cap-000");
    expect(capped[0]?.boundEmailIds[99]).toBe("cap-099");
  });

  it("cleans 1,000+ historical tags and deleted-mail orphans quickly in one transaction", async () => {
    const store = makeStore("Phase511TagClean");
    const mailCount = 105;
    const perMail = 10;
    const emails = Array.from({ length: mailCount }, (_unused, index) => makeEmail(`tag-mail-${index}`, { status: "tier2_done" }));
    await store.emails.bulkPut(emails);
    const items: ExtractedItem[] = [];
    for (let index = 0; index < mailCount * perMail; index += 1) {
      const email = emails[Math.floor(index / perMail)];
      if (email === undefined) continue;
      items.push(makeItem(`tag-item-${index}`, email.id, {
        ext: { extra_tags: [`Tag-${String(index).padStart(4, "0")}`, "2025-11-12", "$88.00"] },
      }));
    }
    items.push(makeItem("orphan-item", "deleted-email", { ext: { extra_tags: ["OrphanTag"] } }));
    await store.items.bulkPut(items);

    const startedAt = performance.now();
    const report = await inspectAndCleanStoreTags(store);
    const elapsed = performance.now() - startedAt;
    expect(elapsed).toBeLessThan(2_000);
    expect(report.scannedItems).toBe(items.length);
    expect(report.orphanOverrideEmailIds).toEqual([]);
    expect(await store.items.get("orphan-item")).toBeUndefined();
    const sample = await store.items.get("tag-item-0");
    expect(sample?.ext["extra_tags"]).toEqual(["Tag-0000"]);
    expect(report.activeTags).toContain("Tag-0000");
    expect(report.activeTags).not.toContain("2025-11-12");
    expect(report.activeTags).not.toContain("$88.00");
    expect(report.activeTags).not.toContain("OrphanTag");
    expect(report.activeTags.length).toBeGreaterThanOrEqual(1_000);
  }, 60_000);

  it("lists only masked accelerator endpoints and never leaks an API key", async () => {
    const store = makeStore("Phase511Accelerator");
    localStorage.removeItem(ACCELERATOR_POOL_STORAGE_KEY);
    const secret = "sk-ACCEL-SECRET-511";
    const saved = await saveAcceleratorEndpoint(store, {
      name: "Fast endpoint",
      baseUrl: "https://accelerator.test/v1",
      model: "fast-model",
      apiKey: secret,
      enabled: true,
    });
    expect(saved.hasApiKey).toBe(true);
    const rows = await listMaskedAcceleratorEndpoints(store);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.hasApiKey).toBe(true);
    expect(Object.prototype.hasOwnProperty.call(rows[0] ?? {}, "apiKey")).toBe(false);
    expect(JSON.stringify(rows)).not.toContain(secret);
    const rawStorage = localStorage.getItem(ACCELERATOR_POOL_STORAGE_KEY) ?? "";
    expect(rawStorage).not.toContain(secret);
    localStorage.removeItem(ACCELERATOR_POOL_STORAGE_KEY);
  });
});