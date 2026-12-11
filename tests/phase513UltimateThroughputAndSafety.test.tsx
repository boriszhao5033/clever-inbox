import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  HedgeBudgetTracker,
  LLMTimeoutError,
  MAX_DEHYDRATED_CACHE_ENTRIES,
  MockAdapter,
  WriteBehindFlusher,
  buildStage2NdjsonMessages,
  buildStandardTagDictionary,
  callStreamingNdjsonLLM,
  clearDehydratedEmailCache,
  clusterAndPackStage1Batches,
  createCoreEngine,
  createDefaultConfig,
  detectHighComplexityEmail,
  estimatePromptTokens,
  getCachedDehydratedEmail,
  getDehydratedEmailCacheSize,
  makeStage2ItemKey,
  packStage2DynamicBatches,
  parseStage1BatchOutput,
  uiT,
  verifyEmailFactAnchors,
  type CoreEngineAPI,
  type ExtractedItem,
  type ModelSlotConfig,
  type RulesConfig,
  type Stage2BatchTask,
  type StoredEmail,
} from "../src/index";
import {
  configureRateGovernorForTests,
  createGovernedFetch,
  estimateBilingualTokens,
  getRateGovernorSnapshot,
  isEndpointHttp11ProxyClamped,
  recordGovernorTokenUsage,
  resetRateGovernor,
  setApiRateProfile,
} from "../src/ui/services/llmRateGovernor";
import {
  resetDataRepairState,
  resumeDataRepairJob,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import { stopActiveJob, store as runtimeStore } from "../src/ui/services/runtime";
import { DataRepairSection } from "../src/ui/components/DataRepairSection";
import { StatusBar } from "../src/ui/components/StatusBar";
import { applyEmailLockedModification, getEmailOverride, replaceAllOverrides } from "../src/ui/state/manualOverrideStore";
import {
  getWorkspaceLiveQueryCount,
  refreshWorkspaceLiveStore,
  useWorkspaceLiveData,
} from "../src/ui/state/workspaceLiveStore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

const encoder = new TextEncoder();
const SLOT: ModelSlotConfig = { slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "tier1-model" };
const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };
const ZH_CIRCUIT = "接口连续限流或账户额度已耗尽，任务已自动安全暂停并保存进度";
const EN_CIRCUIT = "The service repeatedly limited requests or account quota is exhausted; the task was automatically paused with progress saved.";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function completion(content: string, status = 200): Response {
  const ok = status >= 200 && status < 300;
  const body = ok
    ? JSON.stringify({ id: "cmp", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content } }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })
    : JSON.stringify({ error: { message: `status ${status}` } });
  return new Response(body, { status, headers: { "content-type": "application/json" } });
}

function parsePrompt(init?: RequestInit): { system: string; user: string; body: Record<string, unknown> } {
  const raw = typeof init?.body === "string" ? init.body : "";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed["messages"])) return { system: "", user: "", body: {} };
    let system = "";
    let user = "";
    for (const message of parsed["messages"]) {
      if (!isRecord(message)) continue;
      const role = message["role"];
      const content = typeof message["content"] === "string" ? message["content"] : "";
      if (role === "system") system += `${content}\n`;
      if (role === "user") user += `${content}\n`;
    }
    return { system, user, body: parsed };
  } catch {
    return { system: "", user: "", body: {} };
  }
}
function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox", subject: `Subject ${id}`,
    sender: "sender@example.test", receivedAt: Date.now() - 1_000,
    cleanMarkdown: `Body text for ${id}`, rawPlainText: `Body text for ${id}`,
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "fetched", syncBatchId: "batch-513", isIgnored: false, ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-513", receivedAt: Date.now() - 1_000,
    title: `Title ${emailId}`, summary: `Summary ${emailId}`, reason: "Routine", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase513-${dbCounter}`);
  openStores.push(store);
  return store;
}

async function seedConfig(store: CleverInboxStore, outputLanguage = "en-US"): Promise<RulesConfig> {
  const config = createDefaultConfig({ uiLocale: "en-US", outputLanguage });
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  return config;
}

async function seedSlots(store: CleverInboxStore): Promise<void> {
  await store.saveSecret({ ...SLOT_BASE, slot: "tier1", model: "tier1-model" });
  await store.saveSecret({ ...SLOT_BASE, slot: "tier2", model: "tier2-model" });
  await store.saveSecret({ ...SLOT_BASE, slot: "data_repair", model: "audit-model" });
}

async function resetRuntimeStore(): Promise<void> {
  await Promise.all([
    runtimeStore.emails.clear(), runtimeStore.items.clear(), runtimeStore.reports.clear(),
    runtimeStore.config.clear(), runtimeStore.config_history.clear(),
    runtimeStore.named_keys.clear(), runtimeStore.named_secrets.clear(),
    runtimeStore.slot_bindings.clear(), runtimeStore.secrets.clear(),
    runtimeStore.tombstones.clear(), runtimeStore.sync_rewinds.clear(),
    runtimeStore.prompt_policies.clear(), runtimeStore.checkpoints.clear(),
    runtimeStore.chat_deltas.clear(), runtimeStore.chat_delta_chunks.clear(),
    runtimeStore.event_chains.clear(), runtimeStore.event_nodes.clear(),
    runtimeStore.email_translations.clear(), runtimeStore.repair_checkpoints.clear(),
  ]);
  await runtimeStore.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US", outputLanguage: "en-US" }), updatedAt: Date.now() });
}

type RerunOpts = NonNullable<Parameters<CoreEngineAPI["rerunAI"]>[1]>;
type RerunHandler = (ids: readonly string[], opts: RerunOpts | undefined) => Promise<void>;

function makeFakeEngine(rerun: RerunHandler): CoreEngineAPI {
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async (ids, opts) => { await rerun(ids, opts); return { batchId: "rerun", processedCount: ids.length, failedCount: 0 }; },
    setIgnored: async () => undefined,
    generateReport: async () => ({ id: "r", createdAt: Date.now(), markdown: "# r", coveredFromTs: 0, coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US" }),
    exportData: async () => ({ filename: "x", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitUntil timed out");
    await delay(2);
  }
}

function jsonLinesResponse(objects: readonly unknown[]): Response {
  const body = objects.map((object) => JSON.stringify(object)).join("\n") + "\n";
  return new Response(body, { status: 200, headers: { "content-type": "application/x-ndjson" } });
}

interface ControlledStream { response: Response; stop: () => void; }

function sseStream(frames: readonly unknown[], keepAliveMs?: number): ControlledStream {
  let timer: ReturnType<typeof setInterval> | null = null;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      if (frames.length > 0) {
        controller.enqueue(encoder.encode(frames.map((frame) => `data: ${JSON.stringify(frame)}\n\n`).join("")));
      }
      if (keepAliveMs !== undefined) {
        timer = setInterval(() => {
          try { controller.enqueue(encoder.encode(": keep-alive\n\n")); } catch { timer = null; }
        }, keepAliveMs);
      }
    },
    cancel() {
      if (timer !== null) { clearInterval(timer); timer = null; }
    },
  });
  const stop = (): void => { if (timer !== null) { clearInterval(timer); timer = null; } };
  return { response: new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }), stop };
}

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await delay(10); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view = { container, root };
  views.push(view);
  await flush();
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

function WorkspaceProbe(): null {
  useWorkspaceLiveData();
  return null;
}

beforeEach(async () => {
  localStorage.clear();
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  resetRateGovernor();
  clearDehydratedEmailCache();
  replaceAllOverrides({});
  await resetRuntimeStore();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  resetRateGovernor();
  clearDehydratedEmailCache();
  replaceAllOverrides({});
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
});
describe("Phase 5.13 ultra throughput and data-safety red team", () => {
  it("deduplicates a same-generation 429 storm into one window shrink and recovers via one half-open probe", async () => {
    setApiRateProfile("turbo");
    configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [20, 35, 50] });
    let fetchCalls = 0;
    let releaseProbe: () => void = () => undefined;
    const probeGate = new Promise<void>((resolve) => { releaseProbe = resolve; });
    const baseFetch: typeof fetch = async () => {
      fetchCalls += 1;
      const call = fetchCalls;
      if (call <= 12) return completion("{}", 429);
      if (call === 13) { await probeGate; return completion("{}", 200); }
      return completion("{}", 200);
    };
    const governed = createGovernedFetch(baseFetch);
    const requests = Array.from({ length: 12 }, () => governed("https://llm.test/v1/chat/completions", { method: "POST", body: "{}" }));
    await waitUntil(() => fetchCalls >= 13, 5_000);
    expect(getRateGovernorSnapshot().currentConcurrency).toBe(8);
    expect(fetchCalls).toBe(13);
    releaseProbe();
    const responses = await Promise.all(requests);
    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(getRateGovernorSnapshot().currentConcurrency).toBeGreaterThanOrEqual(4);
  }, 30_000);

  it("never lets the concurrency window fall below the turbo >= 4 and steady/balanced >= 2 floor across generations", async () => {
    const profiles = [
      { profile: "turbo" as const, floor: 4 },
      { profile: "balanced" as const, floor: 2 },
      { profile: "steady" as const, floor: 2 },
    ];
    for (const entry of profiles) {
      setApiRateProfile(entry.profile);
      configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [4, 4], circuitBreakerEpochs: 50, maxRateLimitRetries: 20 });
      const observed: number[] = [];
      let calls = 0;
      const baseFetch: typeof fetch = async () => {
        calls += 1;
        observed.push(getRateGovernorSnapshot().currentConcurrency);
        if (calls <= 5) return completion("{}", 429);
        return completion("{}", 200);
      };
      const governed = createGovernedFetch(baseFetch);
      const response = await governed("https://llm.test/v1/chat/completions", { method: "POST", body: "{}" });
      expect(response.status).toBe(200);
      expect(observed.length).toBe(6);
      expect(Math.min(...observed)).toBeGreaterThanOrEqual(entry.floor);
      expect(observed[observed.length - 1]).toBe(entry.floor);
    }
  }, 30_000);

  it("trips a safe paused circuit after six zero-progress congestion epochs, keeps the checkpoint, and renders bilingual banners", async () => {
    await seedSlots(runtimeStore);
    const ids = ["cb-0", "cb-1", "cb-2"];
    await runtimeStore.emails.bulkPut(ids.map((id) => makeEmail(id, { status: "tier2_done" })));
    await runtimeStore.items.bulkPut(ids.map((id) => makeItem(`${id}::i`, id, { title: `T-${id}`, summary: `Routine update ${id}`, reason: "Routine", importanceScore: 5 })));
    const before = await runtimeStore.items.where("emailId").anyOf(ids).toArray();
    configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [10, 15], circuitBreakerEpochs: 6, maxRateLimitRetries: 20 });

    const progress = await runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all" },
      fetchImpl: async () => completion("{}", 429),
      bypassSoftCap: true,
      locale: "en-US",
    });
    expect(progress.paused).toBe(true);
    expect(progress.pauseReason).toBe("rate_limit_circuit");
    const checkpoint = await runtimeStore.getRepairCheckpoint();
    expect(checkpoint?.pauseReason).toBe("rate_limit_circuit");
    expect(checkpoint?.pendingEmailIds.length).toBe(ids.length);
    const after = await runtimeStore.items.where("emailId").anyOf(ids).toArray();
    expect(after.map((item) => item.summary).sort()).toEqual(before.map((item) => item.summary).sort());

    const config = await runtimeStore.getConfig("en-US");
    const emails = await runtimeStore.emails.toArray();
    const items = await runtimeStore.items.toArray();
    const zhView = await render(<DataRepairSection locale="zh-CN" emails={emails} items={items} rules={config.rules} />);
    await flush(8);
    expect(zhView.container.textContent ?? "").toContain(ZH_CIRCUIT);
    const enView = await render(<DataRepairSection locale="en-US" emails={emails} items={items} rules={config.rules} />);
    await flush(8);
    expect(enView.container.textContent ?? "").toContain(EN_CIRCUIT);
    const zhBar = await render(<StatusBar locale="zh-CN" />);
    await flush(8);
    expect(zhBar.container.textContent ?? "").toContain(uiT("zh-CN", "status.rateCircuitPaused"));
    expect(zhBar.container.textContent ?? "").toContain(ZH_CIRCUIT);
    const enBar = await render(<StatusBar locale="en-US" />);
    await flush(8);
    expect(enBar.container.textContent ?? "").toContain(EN_CIRCUIT);
  }, 60_000);

  it("recovers two transient 403 half-open probes but treats a third 403 or any 401/402 as fatal", async () => {
    configureRateGovernorForTests({ pacingMsOverride: 0, auth403CooldownMs: 15, maxRateLimitRetries: 20 });
    let calls = 0;
    const transient: typeof fetch = async () => {
      calls += 1;
      if (calls <= 2) return completion("{}", 403);
      return completion("OK");
    };
    const recovered = await createGovernedFetch(transient)("https://llm.test/v1/chat/completions", { method: "POST", body: "{}" });
    expect(recovered.status).toBe(200);
    expect(calls).toBe(3);

    resetRateGovernor();
    configureRateGovernorForTests({ pacingMsOverride: 0, auth403CooldownMs: 15, maxRateLimitRetries: 20 });
    let thirdCalls = 0;
    const persistent: typeof fetch = async () => { thirdCalls += 1; return completion("{}", 403); };
    const blocked = await createGovernedFetch(persistent)("https://llm.test/v1/chat/completions", { method: "POST", body: "{}" });
    expect(blocked.status).toBe(403);
    expect(thirdCalls).toBe(3);

    for (const status of [401, 402]) {
      resetRateGovernor();
      configureRateGovernorForTests({ pacingMsOverride: 0 });
      let fatalCalls = 0;
      const fatal: typeof fetch = async () => { fatalCalls += 1; return completion("{}", status); };
      const response = await createGovernedFetch(fatal)("https://llm.test/v1/chat/completions", { method: "POST", body: "{}" });
      expect(response.status).toBe(status);
      expect(fatalCalls).toBe(1);
    }
  }, 30_000);
  it("ignores SSE keep-alive heartbeats for TTFT/idle timers and preserves parsed objects on a partial disconnect", async () => {
    const keepAlive = sseStream([], 8);
    let heartbeats = 0;
    const started = Date.now();
    await expect(callStreamingNdjsonLLM(SLOT, [{ role: "user", content: "ping" }], {
      fetchImpl: async () => keepAlive.response,
      ttftTimeoutMs: 45,
      streamIdleTimeoutMs: 45,
      hardTimeoutMs: 150,
      onHeartbeat: () => { heartbeats += 1; },
    })).rejects.toBeInstanceOf(LLMTimeoutError);
    const elapsed = Date.now() - started;
    keepAlive.stop();
    expect(heartbeats).toBe(0);
    expect(elapsed).toBeGreaterThanOrEqual(35);
    expect(elapsed).toBeLessThan(150);

    const partial = sseStream([{ i: 0, s: "A" }, { i: 1, s: "B" }], 8);
    const result = await callStreamingNdjsonLLM(SLOT, [{ role: "user", content: "ping" }], {
      fetchImpl: async () => partial.response,
      ttftTimeoutMs: 200,
      streamIdleTimeoutMs: 45,
      hardTimeoutMs: 400,
    });
    partial.stop();
    expect(result.partialDisconnect).toBe(true);
    expect(result.objects).toEqual([{ i: 0, s: "A" }, { i: 1, s: "B" }]);
  }, 30_000);

  it("caps hedges at 4% of primaries and aborts the losing lane with HEDGE_SETTLED", async () => {
    const budget = new HedgeBudgetTracker({ maxHedgeRatio: 0.04 });
    for (let index = 0; index < 100; index += 1) budget.recordPrimary();
    let approved = 0;
    for (let index = 0; index < 10; index += 1) if (budget.tryAcquireHedge()) approved += 1;
    expect(approved).toBe(4);
    expect(budget.snapshot.ratio).toBeLessThanOrEqual(0.04);

    const warmBudget = new HedgeBudgetTracker({ maxHedgeRatio: 0.04 });
    for (let index = 0; index < 25; index += 1) warmBudget.recordPrimary();
    const signals: AbortSignal[] = [];
    let callIndex = 0;
    let stopPrimary: () => void = () => undefined;
    const fetchImpl: typeof fetch = async (_input, init) => {
      callIndex += 1;
      const signal = init?.signal;
      if (signal !== undefined && signal !== null) signals.push(signal);
      if (callIndex === 1) {
        const primary = sseStream([], 8);
        stopPrimary = primary.stop;
        return primary.response;
      }
      return jsonLinesResponse([{ i: 0, s: "hedge" }]);
    };
    const result = await callStreamingNdjsonLLM(SLOT, [{ role: "user", content: "ping" }], {
      fetchImpl,
      hedgeBudget: warmBudget,
      hedgeTriggerMs: 15,
      ttftTimeoutMs: 5_000,
      hardTimeoutMs: 10_000,
    });
    stopPrimary();
    expect(result.objects).toEqual([{ i: 0, s: "hedge" }]);
    const primarySignal = signals[0];
    expect(primarySignal).toBeDefined();
    expect(primarySignal?.reason).toBe("HEDGE_SETTLED");
  }, 30_000);
  it("estimates bilingual tokens, smooths usage calibration, and clamps HTTP/1.1 proxies to <= 6 with 15-16 email light batches", async () => {
    expect(estimateBilingualTokens("")).toBe(0);
    expect(estimateBilingualTokens("中a")).toBe(2);
    expect(estimateBilingualTokens("中文测试abc")).toBe(6);

    setApiRateProfile("turbo");
    configureRateGovernorForTests({ simulatedNextHopProtocol: "http/1.1", pacingMsOverride: 0 });
    const governed = createGovernedFetch(async () => completion("OK"));
    const response = await governed("https://llm.test/v1/chat/completions", { method: "POST", body: "hello 中文" });
    expect(response.status).toBe(200);
    expect(isEndpointHttp11ProxyClamped("https://llm.test/v1/chat/completions")).toBe(true);
    expect(getRateGovernorSnapshot().currentConcurrency).toBeLessThanOrEqual(6);
    recordGovernorTokenUsage("https://llm.test/v1/chat/completions", 4_000);
    recordGovernorTokenUsage("https://llm.test/v1/chat/completions", 0);
    expect(getRateGovernorSnapshot().currentConcurrency).toBeLessThanOrEqual(6);

    const now = Date.now();
    const emails = Array.from({ length: 20 }, (_unused, index) => makeEmail(`h11-${index}`, {
      sender: "bulk@example.test", subject: "Monthly statement", receivedAt: now - index * 1_000, cleanMarkdown: "short body text",
    }));
    const batches = clusterAndPackStage1Batches(emails, { http11ProxyClamped: true });
    const first = batches[0];
    expect(first).toBeDefined();
    expect(first?.length).toBeGreaterThanOrEqual(15);
    expect(first?.length).toBeLessThanOrEqual(16);
  }, 30_000);

  it("box-packs Stage 1 under 6500 tokens with 14/6 caps, 3:1 WRR interleave, and preserves summary plus needsDeep flags", () => {
    const now = Date.now();
    const lightEmails = Array.from({ length: 126 }, (_unused, index) => makeEmail(`light-${index}`, {
      sender: "light@example.test", subject: "Statement", receivedAt: now - index * 1_000, cleanMarkdown: "routine short body",
    }));
    const heavyBody = "x".repeat(3_000);
    const heavySubject = "H".repeat(500);
    const heavyEmails = Array.from({ length: 18 }, (_unused, index) => makeEmail(`heavy-${index}`, {
      sender: "heavy@example.test", subject: heavySubject, receivedAt: now - index * 1_000, cleanMarkdown: heavyBody,
    }));
    const batches = clusterAndPackStage1Batches([...lightEmails, ...heavyEmails]);
    const isHeavyBatch = (batch: readonly StoredEmail[]): boolean => batch.every((email) => email.id.startsWith("heavy-"));
    const itemTokens = (email: StoredEmail): number => estimatePromptTokens(email.cleanMarkdown.slice(0, 2_800))
      + estimatePromptTokens(email.subject) + estimatePromptTokens(email.sender) + 45;
    let lightBatchCount = 0;
    batches.forEach((batch) => {
      const heavy = isHeavyBatch(batch);
      if (!heavy) lightBatchCount += 1;
      expect(batch.length).toBeLessThanOrEqual(heavy ? 6 : 14);
      const totalTokens = batch.reduce((sum, email) => sum + itemTokens(email), 0) + 1_100;
      expect(totalTokens).toBeLessThanOrEqual(6_500);
    });
    expect(lightBatchCount).toBe(9);
    for (let index = 1; index < batches.length; index += 1) {
      const current = batches[index];
      const previous = batches[index - 1];
      if (current === undefined || previous === undefined) continue;
      if (isHeavyBatch(current) && isHeavyBatch(previous)) {
        for (let tail = index; tail < batches.length; tail += 1) {
          const batch = batches[tail];
          expect(batch !== undefined && isHeavyBatch(batch)).toBe(true);
        }
      }
    }

    const dict = buildStandardTagDictionary([]);
    const parseEmails = [makeEmail("p0"), makeEmail("p1"), makeEmail("p2")];
    const parsed = parseStage1BatchOutput([
      { i: 0, s: "直述摘要保留", t: [], p: 2, d: 1, u: 0 },
      { i: 1, s: "不确定项", t: [], p: 1, d: 0, u: 1 },
      { i: 2, s: "普通项", t: [], p: 1, d: 0, u: 0 },
    ], parseEmails, dict);
    expect(parsed[0]?.summary).toBe("直述摘要保留");
    expect(parsed[0]?.events[0]?.needs_deep_extraction).toBe(true);
    expect(parsed[1]?.events[0]?.needs_deep_extraction).toBe(true);
    expect(parsed[2]?.events[0]?.needs_deep_extraction).toBe(false);
  }, 30_000);
  it("aggregates Stage 2 by email id, dedupes repeated bodies, and auto-dispatches a two-email buffer near 350ms", async () => {
    const email = makeEmail("agg-0", { cleanMarkdown: "Full body content for agg-0", sender: "agg@example.test" });
    const tasks: Stage2BatchTask[] = [0, 1, 2].map((eventIndex) => ({
      email,
      event: { temp_title: `T${eventIndex}`, excerpt: `E${eventIndex}`, importance_score: 8, matched_rule_id: null, link_keys: [] },
      rule: undefined,
      eventIndex,
      itemKey: makeStage2ItemKey("agg-0", eventIndex),
    }));
    const otherTasks: Stage2BatchTask[] = [1, 2, 3].map((index) => {
      const other = makeEmail(`agg-${index}`, { cleanMarkdown: `body ${index}`, sender: "other@example.test" });
      return { email: other, event: { temp_title: `O${index}`, excerpt: `OE${index}`, importance_score: 8, matched_rule_id: null, link_keys: [] }, rule: undefined, eventIndex: 0, itemKey: makeStage2ItemKey(other.id, 0) };
    });
    const batches = packStage2DynamicBatches([...tasks, ...otherTasks]);
    const host = batches.find((batch) => batch.some((task) => task.itemKey === "agg-0::0"));
    expect(host).toBeDefined();
    const hostKeys = new Set((host ?? []).map((task) => task.itemKey));
    expect(hostKeys.has("agg-0::1")).toBe(true);
    expect(hostKeys.has("agg-0::2")).toBe(true);

    const config = await seedConfig(makeStore());
    const messages = buildStage2NdjsonMessages(tasks, config);
    const userMessage = messages.find((message) => message.role === "user");
    const userText = typeof userMessage?.content === "string" ? userMessage.content : "";
    const referCount = (userText.match(/Refer to full email body in ITEM #/g) ?? []).length;
    expect(referCount).toBe(2);

    const store = makeStore();
    await seedConfig(store);
    await seedSlots(store);
    const now = Date.now();
    const lightEmails = [
      makeEmail("tgr-a", { sender: "tgr@example.test", subject: "Monthly statement", receivedAt: now - 1_000, cleanMarkdown: "light body alpha" }),
      makeEmail("tgr-b", { sender: "tgr@example.test", subject: "Monthly statement", receivedAt: now - 2_000, cleanMarkdown: "light body beta" }),
    ];
    const heavyEmail = makeEmail("tgr-heavy", { sender: "heavy@example.test", subject: "Heavy notice", receivedAt: now - 3_000, cleanMarkdown: "x".repeat(3_300) });
    await store.emails.bulkPut([...lightEmails, heavyEmail]);
    let lightResponseAt = 0;
    let heavyResolvedAt = 0;
    let firstStage2At = 0;
    let stage2Calls = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const ids = [...user.matchAll(/email_id:\s*([^|\]\n]+)/g)].map((match) => (match[1] ?? "").trim());
        if (ids.some((id) => id.startsWith("tgr-heavy"))) {
          await delay(2_000);
          heavyResolvedAt = Date.now();
          return jsonLinesResponse([{ i: 0, s: "Heavy summary", t: [], p: 1, d: 0, u: 0, r: null, l: [], x: 0 }]);
        }
        lightResponseAt = Date.now();
        return jsonLinesResponse(ids.map((_id, index) => ({ i: index, s: `Deep summary ${index}`, t: [], p: 2, d: 1, u: 0, r: null, l: [], x: 0 })));
      }
      if (system.includes("Tier 1 catalog router")) {
        await delay(2_000);
        heavyResolvedAt = Date.now();
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "Heavy summary", excerpt: "Heavy summary", importance_score: 3, matched_rule_id: null, link_keys: [], needs_deep_extraction: false }] }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]") || system.includes("Tier 2 field extractor")) {
        stage2Calls += 1;
        if (firstStage2At === 0) firstStage2At = Date.now();
        const keys = [...user.matchAll(/item_key:\s*([^|\]\n]+)/g)].map((match) => (match[1] ?? "").trim());
        return jsonLinesResponse(keys.map((itemKey) => ({ item_key: itemKey, title: "T", summary: "Routine summary", reason: "Routine", fields: {}, tags: [] })));
      }
      return completion("{}");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI(["tgr-a", "tgr-b", "tgr-heavy"]);
    expect(stage2Calls).toBeGreaterThanOrEqual(1);
    expect(firstStage2At).toBeGreaterThan(0);
    expect(heavyResolvedAt).toBeGreaterThan(0);
    expect(firstStage2At - lightResponseAt).toBeGreaterThanOrEqual(250);
    expect(firstStage2At - lightResponseAt).toBeLessThan(1_500);
    expect(firstStage2At).toBeLessThan(heavyResolvedAt);
  }, 60_000);

  it("rejects routine and marketing-footer mail as low complexity and degrades thinking mode after a timeout", async () => {
    const routine = makeEmail("lc-0", { subject: "信用卡电子对账单", cleanMarkdown: "本月账单金额 49.90 元，到期日 2026-01-20。", listUnsubscribe: false });
    expect(detectHighComplexityEmail(routine)).toBe(false);
    const marketing = makeEmail("lc-1", { subject: "Service newsletter", cleanMarkdown: "Read our contract terms and privacy policy updates.", listUnsubscribe: true });
    expect(detectHighComplexityEmail(marketing)).toBe(false);

    const efforts: string[] = [];
    let calls = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      calls += 1;
      const { body } = parsePrompt(init);
      efforts.push(typeof body["reasoning_effort"] === "string" ? body["reasoning_effort"] : "unknown");
      if (calls === 1) {
        const signal = init?.signal;
        return await new Promise<Response>((_resolve, reject) => {
          const fail = (): void => { const error = new Error("aborted"); error.name = "AbortError"; reject(error); };
          if (signal === undefined || signal === null) { delay(120).then(fail).catch(() => undefined); return; }
          if (signal.aborted) { fail(); return; }
          signal.addEventListener("abort", fail, { once: true });
        });
      }
      return jsonLinesResponse([{ i: 0, s: "ok" }]);
    };
    const result = await callStreamingNdjsonLLM(SLOT, [{ role: "user", content: "ping" }], {
      fetchImpl,
      thinkingMode: "enabled",
      degradeThinkingAfterMs: 35,
      ttftTimeoutMs: 5_000,
      hardTimeoutMs: 10_000,
    });
    expect(calls).toBe(2);
    expect(efforts[0]).toBe("medium");
    expect(efforts[1]).toBe("none");
    expect(result.objects).toEqual([{ i: 0, s: "ok" }]);
  }, 30_000);
  it("caps the slow thinking lane at 2.5% of the run while keeping concurrency <= 2", async () => {
    const store = makeStore();
    await seedConfig(store);
    await seedSlots(store);
    const total = 80;
    const now = Date.now();
    const emails = Array.from({ length: total }, (_unused, index) => makeEmail(`slow-${index}`, {
      sender: "legal@example.test", subject: "Legal notice",
      receivedAt: now - index * 1_000,
      cleanMarkdown: `We are writing regarding a breach of contract dispute and potential liability. Reference ${index}. `.repeat(6),
    }));
    await store.emails.bulkPut(emails);
    let mediumRequests = 0;
    let mediumInFlight = 0;
    let maxMediumInFlight = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const { system, user, body } = parsePrompt(init);
      const effort = typeof body["reasoning_effort"] === "string" ? body["reasoning_effort"] : "none";
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const ids = [...user.matchAll(/email_id:\s*([^|\]\n]+)/g)].map((match) => (match[1] ?? "").trim());
        return jsonLinesResponse(ids.map((_id, index) => ({ i: index, s: `Legal summary ${index}`, t: [], p: 2, d: 1, u: 0, r: null, l: [], x: 0 })));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]") || system.includes("Tier 2 field extractor")) {
        const keys = [...user.matchAll(/item_key:\s*([^|\]\n]+)/g)].map((match) => (match[1] ?? "").trim());
        if (effort === "medium") {
          mediumRequests += 1;
          mediumInFlight += 1;
          maxMediumInFlight = Math.max(maxMediumInFlight, mediumInFlight);
          await delay(25);
          mediumInFlight -= 1;
        }
        return jsonLinesResponse(keys.map((itemKey) => ({ item_key: itemKey, title: "Legal", summary: "Routine legal summary", reason: "Routine", fields: {}, tags: [] })));
      }
      return completion("{}");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    const ids = emails.map((email) => email.id);
    await engine.rerunAI(ids);
    const allowed = Math.max(1, Math.floor(total * 0.025));
    expect(mediumRequests).toBe(allowed);
    expect(mediumRequests).toBeLessThanOrEqual(allowed);
    expect(maxMediumInFlight).toBeLessThanOrEqual(2);
  }, 120_000);

  it("verifies multilingual and quantifier fact anchors without false positives", () => {
    const usd = makeEmail("fa-0", { subject: "Bonus", cleanMarkdown: "Your bonus is $15,000 this year.", rawPlainText: "Your bonus is $15,000 this year." });
    expect(verifyEmailFactAnchors(usd, "奖金 1.5万元 已发放", {}, "zh-CN").ok).toBe(true);

    const fullwidth = makeEmail("fa-1", { subject: "Price", cleanMarkdown: "价格 １２８．５０ 元 已确认", rawPlainText: "价格 １２８．５０ 元 已确认" });
    expect(verifyEmailFactAnchors(fullwidth, "价格 128.50 元 已确认", {}, "zh-CN").ok).toBe(true);

    const euro = makeEmail("fa-2", { subject: "Invoice", cleanMarkdown: "Total 49,90 € due today", rawPlainText: "Total 49,90 € due today" });
    expect(verifyEmailFactAnchors(euro, "合计 49,90 € 今日到期", {}, "zh-CN").ok).toBe(true);

    const named = makeEmail("fa-3", {
      subject: "Contract review",
      cleanMarkdown: "Please review the attached invoice_2026.pdf for the \"Project Atlas\" contract worth $15,000.",
      rawPlainText: "Please review the attached invoice_2026.pdf for the \"Project Atlas\" contract worth $15,000.",
    });
    expect(verifyEmailFactAnchors(named, "请查看附件 invoice_2026.pdf 中的《Project Atlas》合同，金额 $15,000。", {}, "zh-CN").ok).toBe(true);
  }, 30_000);

  it("issues exactly one fact-anchor correction retry for a Stage 2 hallucinated amount", async () => {
    const store = makeStore();
    await seedConfig(store, "en-US");
    await seedSlots(store);
    await store.emails.put(makeEmail("fa-fix", {
      status: "fetched",
      subject: "Invoice",
      cleanMarkdown: "Your invoice total is $1,250.00 due on 2026-01-15.",
      rawPlainText: "Your invoice total is $1,250.00 due on 2026-01-15.",
    }));
    let stage2Calls = 0;
    let correctionSeen = false;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        return jsonLinesResponse([{ i: 0, s: "Invoice due", t: [], p: 2, d: 1, u: 0, r: null, l: [], x: 0 }]);
      }
      if (system.includes("Tier 1 catalog router")) {
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "Invoice due", excerpt: "Invoice due", importance_score: 6, matched_rule_id: null, link_keys: [], needs_deep_extraction: true }] }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]") || system.includes("Tier 2 field extractor")) {
        stage2Calls += 1;
        if (system.includes("Fact-anchor check failed") || user.includes("Fact-anchor check failed")) correctionSeen = true;
        const keys = [...user.matchAll(/item_key:\s*([^|\]\n]+)/g)].map((match) => (match[1] ?? "").trim());
        const itemKey = keys[0] ?? "fa-fix::0";
        const summary = stage2Calls === 1
          ? "Invoice total $8,888.88 paid via wire."
          : "Invoice total $1,250.00 paid via wire.";
        return jsonLinesResponse([{ item_key: itemKey, title: "Invoice", summary, reason: "Routine", fields: {}, tags: [] }]);
      }
      return completion("{}");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI(["fa-fix"]);
    expect(stage2Calls).toBe(2);
    expect(correctionSeen).toBe(true);
    const items = await store.items.where("emailId").equals("fa-fix").toArray();
    expect(items.length).toBeGreaterThan(0);
    const summary = items[0]?.summary ?? "";
    expect(summary.includes("8,888.88")).toBe(false);
    expect(summary.includes("1,250.00") || summary.includes("1250")).toBe(true);
  }, 60_000);
  it("commits write-behind micro-batches atomically, retries a transient lock error, and protects an in-flight manual lock", async () => {
    const store = makeStore();
    await seedConfig(store);
    let injected = false;
    const flusher = new WriteBehindFlusher(store, {
      buildCheckpointForTx: () => {
        if (!injected) {
          injected = true;
          const error = new Error("transaction inactive");
          error.name = "TransactionInactiveError";
          throw error;
        }
        return null;
      },
    });
    for (let index = 0; index < 96; index += 1) {
      const id = `wb-${index}`;
      flusher.enqueue({ email: makeEmail(id, { status: "tier2_done" }), items: [makeItem(`${id}::i`, id)] });
    }
    await flusher.flush();
    await flusher.flush();
    expect(injected).toBe(true);
    expect(flusher.transactionCount).toBeLessThanOrEqual(4);
    expect((await store.emails.toArray()).length).toBe(96);
    expect((await store.items.toArray()).length).toBe(96);
    flusher.dispose();

    const lockStore = makeStore();
    await seedConfig(lockStore);
    const runStartedAt = Date.now();
    const target = "toctou-0";
    await lockStore.emails.put(makeEmail(target, { status: "tier2_done" }));
    await lockStore.items.put(makeItem(`${target}::orig`, target, { title: "Original", summary: "Original summary" }));
    const lockFlusher = new WriteBehindFlusher(lockStore, {
      overwriteExistingLocks: true,
      isConcurrentlyLocked: (emailId) => {
        const loaded = getEmailOverride(emailId);
        return loaded !== undefined && loaded.user_locked === true && loaded.updatedAt >= runStartedAt;
      },
    });
    lockFlusher.enqueue({ email: makeEmail(target, { status: "tier2_done" }), items: [makeItem(`${target}::repaired`, target, { title: "REPAIRED", summary: "REPAIRED summary" })] });
    await applyEmailLockedModification(lockStore, target, { title: "USER-LOCKED", summary: "USER-SUMMARY" });
    await lockFlusher.flush();
    const lockedItems = await lockStore.items.where("emailId").equals(target).toArray();
    expect(lockedItems.length).toBe(1);
    expect(lockedItems[0]?.title).toBe("USER-LOCKED");
    expect(lockedItems[0]?.summary).toBe("USER-SUMMARY");
    expect(lockedItems[0]?.ext["user_locked"]).toBe(true);
    lockFlusher.dispose();
  }, 60_000);

  it("bounds the run-scoped dehydration cache at a 256-entry LRU", () => {
    clearDehydratedEmailCache();
    for (let index = 0; index < 380; index += 1) {
      getCachedDehydratedEmail(`dh-${index}`, `unique body ${index}`, `Subject ${index}`, "sender@example.test");
    }
    expect(getDehydratedEmailCacheSize()).toBeLessThanOrEqual(MAX_DEHYDRATED_CACHE_ENTRIES);
    expect(getDehydratedEmailCacheSize()).toBe(MAX_DEHYDRATED_CACHE_ENTRIES);
    clearDehydratedEmailCache();
    expect(getDehydratedEmailCacheSize()).toBe(0);
  }, 30_000);

  it("performs zero workspace full-table scans while a batch run is active and refreshes once idle", async () => {
    const total = 80;
    const now = Date.now();
    const emails = Array.from({ length: total }, (_unused, index) => makeEmail(`ws-${index}`, { status: "fetched", receivedAt: now - index * 1_000 }));
    await runtimeStore.emails.bulkPut(emails);
    let entered = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const engine = makeFakeEngine(async (ids) => {
      for (const id of ids) {
        const email = await runtimeStore.emails.get(id);
        if (email === undefined) continue;
        await runtimeStore.saveEmailItems(id, [makeItem(`${id}::r`, id, { summary: `Repaired ${id}` })]);
        await runtimeStore.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
      }
      if (!entered) { entered = true; await gate; }
    });
    const probe = await render(<WorkspaceProbe />);
    await flush();
    await refreshWorkspaceLiveStore();
    await delay(120);
    const q0 = getWorkspaceLiveQueryCount();
    const samples: number[] = [];
    const job = runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all" },
      store: runtimeStore,
      engine,
      concurrency: 4,
      bypassSoftCap: true,
      locale: "en-US",
      onProgress: (progress) => { if (progress.running) samples.push(getWorkspaceLiveQueryCount()); },
    });
    await waitUntil(() => entered, 8_000);
    await runtimeStore.emails.put(makeEmail("ws-live-probe", { status: "fetched", subject: "Live change while running", receivedAt: now + 5_000 }));
    await delay(200);
    expect(getWorkspaceLiveQueryCount()).toBe(q0);
    expect(samples.every((count) => count === q0)).toBe(true);
    release();
    const progress = await job;
    expect(progress.repairedCount).toBe(total);
    await waitUntil(() => getWorkspaceLiveQueryCount() > q0, 8_000);
    await unmount(probe);
  }, 60_000);

  it("keeps a 380-email re-sweep lossless across a mid-run pause and resume with dual signatures and zero orphans", async () => {
    const store = makeStore();
    await seedConfig(store, "en-US");
    const total = 380;
    const now = Date.now();
    const emails = Array.from({ length: total }, (_unused, index) => makeEmail(`rr-${index}`, { status: "fetched", receivedAt: now - index * 1_000, cleanMarkdown: `routine body ${index}` }));
    await store.emails.bulkPut(emails);
    let processed = 0;
    let pausedOnce = false;
    const stampingRerun = (triggerPause: boolean): RerunHandler => async (ids, opts) => {
      for (const id of ids) {
        const email = await store.emails.get(id);
        if (email === undefined) continue;
        const dual = opts?.dualSignatures;
        const ext: Record<string, unknown> = {};
        if (dual !== undefined) {
          ext["repair_sig"] = dual.combined;
          ext["stage1_sig"] = dual.stage1Sig;
          ext["stage2_sig"] = dual.stage2Sig;
        } else if (opts?.repairSignature !== undefined) {
          ext["repair_sig"] = opts.repairSignature;
        }
        await store.saveEmailItems(id, [makeItem(`${id}::r`, id, { summary: `Repaired ${id}`, ext })]);
        await store.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
        processed += 1;
        if (triggerPause && !pausedOnce && processed >= 120) {
          pausedOnce = true;
          stopDataRepairJob();
        }
      }
    };
    const first = await runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all" },
      store,
      engine: makeFakeEngine(stampingRerun(true)),
      concurrency: 3,
      bypassSoftCap: true,
      locale: "en-US",
    });
    expect(first.paused).toBe(true);
    expect(first.pauseReason).toBe("user_paused");
    expect(first.repairedCount).toBeGreaterThan(0);
    expect(first.repairedCount).toBeLessThan(total);
    const checkpoint = await store.getRepairCheckpoint();
    expect(checkpoint).toBeDefined();
    expect(checkpoint?.pendingEmailIds.length ?? 0).toBeGreaterThan(0);
    expect((checkpoint?.pendingEmailIds.length ?? 0) + (checkpoint?.completedEmailIds.length ?? 0)).toBeLessThanOrEqual(total);

    const resumed = await resumeDataRepairJob({
      store,
      engine: makeFakeEngine(stampingRerun(false)),
      concurrency: 3,
      bypassSoftCap: true,
      locale: "en-US",
    });
    expect(resumed.paused).toBe(false);
    expect(resumed.repairedCount).toBe(total);
    expect(await store.getRepairCheckpoint()).toBeUndefined();
    const done = await store.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(done.length).toBe(total);
    const items = await store.items.toArray();
    expect(items.length).toBe(total);
    const emailIds = new Set(done.map((email) => email.id));
    for (const item of items) {
      expect(emailIds.has(item.emailId)).toBe(true);
      expect(typeof item.ext["stage1_sig"]).toBe("string");
      expect(typeof item.ext["stage2_sig"]).toBe("string");
    }
    for (const email of done) {
      expect(items.some((item) => item.emailId === email.id)).toBe(true);
      expect(email.errorCode).toBeUndefined();
    }
  }, 120_000);
});