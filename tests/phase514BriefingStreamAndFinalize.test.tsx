import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  LLMTimeoutError,
  MockAdapter,
  callStreamingTextLLM,
  createCoreEngine,
  createDefaultConfig,
  estimatePromptTokens,
  getEndpointZeroThinkingSupport,
  resetEndpointCapabilityCache,
  resolveThreeTierTimeouts,
  uiT,
  type ChatMessage,
  type CoreEngineAPI,
  type ExtractedItem,
  type LocaleCode,
  type ModelSlotConfig,
  type RulesConfig,
  type StoredEmail,
  type StoredReport,
} from "../src/index";
import { configureRateGovernorForTests, resetRateGovernor } from "../src/ui/services/llmRateGovernor";
import {
  getDataRepairSnapshot,
  resetDataRepairState,
  runDataRepairJob,
  stopDataRepairJob,
  type DataRepairProgress,
} from "../src/ui/services/dataRepairEngine";
import {
  getJobState,
  runReportJob,
  setJobState,
  stopActiveJob,
  store as runtimeStore,
} from "../src/ui/services/runtime";
import { getSavedReportCheckpointTs } from "../src/ui/services/runtimeSupport";
import { DataRepairSection } from "../src/ui/components/DataRepairSection";
import { StatusBar } from "../src/ui/components/StatusBar";
import { TopSyncControls } from "../src/ui/components/TopSyncControls";
import { TodayBriefingPanel } from "../src/ui/components/TodayBriefingPanel";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";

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
const BASE_URL = "https://llm.test/v1";
const DEEPSEEK_SLOT: ModelSlotConfig = { slot: "tier3", baseUrl: BASE_URL, apiKey: "sk-test", model: "deepseek-chat" };
const GEMINI_SLOT: ModelSlotConfig = { slot: "tier3", baseUrl: BASE_URL, apiKey: "sk-test", model: "gemini-2.0-flash" };
const OPENAI_SLOT: ModelSlotConfig = { slot: "tier3", baseUrl: BASE_URL, apiKey: "sk-test", model: "gpt-4o-mini" };
const DONE_FRAME = "data: [DONE]\n\n";
const KEEPALIVE_FRAME = ": keep-alive\n\n";
const STREAM_BULLET = "- [\u8bfe\u7a0b\u4f5c\u4e1a] COMP2521 \u4f5c\u4e1a\u660e\u665a\u622a\u6b62\u3002";
const STREAM_BULLET_2 = "- [\u5b66\u4e60] \u8bfe\u7a0b\u590d\u4e60\u8ba1\u5212\u5df2\u540c\u6b65\u3002";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function delay(ms: number): Promise<void> {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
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

function deltaFrame(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox", subject: `Subject ${id}`,
    sender: "sender@example.test", receivedAt: Date.now() - 1_000,
    cleanMarkdown: `Body text for ${id}`, rawPlainText: `Body text for ${id}`,
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "fetched", syncBatchId: "batch-514", isIgnored: false, ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-514", receivedAt: Date.now() - 1_000,
    title: `Title ${emailId}`, summary: `Summary ${emailId}`, reason: "Routine", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function makeReport(overrides: Partial<StoredReport> = {}): StoredReport {
  return {
    id: `report_${Math.random().toString(16).slice(2)}`,
    createdAt: Date.now(),
    markdown: "# Briefing",
    coveredFromTs: 0,
    coveredToTs: Date.now() - 1_000,
    itemIds: [],
    outputLanguage: "en-US",
    checkpointEligible: true,
    ...overrides,
  };
}

let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase514-${dbCounter}`);
  openStores.push(store);
  return store;
}

async function seedConfig(store: CleverInboxStore, locale: LocaleCode = "en-US"): Promise<RulesConfig> {
  const outputLanguage = locale === "zh-CN" ? "zh-CN" : "en-US";
  const config = createDefaultConfig({ uiLocale: locale, outputLanguage });
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  return config;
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

type View = { container: HTMLDivElement; root: Root };
const views: View[] = [];

async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await delay(6); });
  }
}

async function pumpUntil(predicate: () => boolean, timeoutMs = 8_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("pumpUntil timed out");
    await act(async () => { await delay(6); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view: View = { container, root };
  views.push(view);
  await flush(2);
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

function findButton(container: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((button) => (button.textContent ?? "").includes(text));
}

function findDisabledButton(container: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((button) => (button.textContent ?? "").includes(text) && button.disabled);
}

interface ManualSseStream {
  response: Response;
  pushDelta: (delta: string) => void;
  pushRaw: (raw: string) => void;
  close: () => void;
  cancelled: Promise<void>;
}

function createManualSseStream(): ManualSseStream {
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  let resolveCancelled: () => void = () => undefined;
  const cancelled = new Promise<void>((resolve) => { resolveCancelled = resolve; });
  const stream = new ReadableStream<Uint8Array>({
    start(controller) { controllerRef = controller; },
    cancel() { closed = true; resolveCancelled(); },
  });
  const enqueue = (text: string): void => {
    if (closed || controllerRef === null) return;
    try { controllerRef.enqueue(encoder.encode(text)); } catch { closed = true; }
  };
  return {
    response: new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }),
    pushDelta: (delta) => enqueue(deltaFrame(delta)),
    pushRaw: (raw) => enqueue(raw),
    close: () => {
      if (closed) return;
      closed = true;
      try { controllerRef?.close(); } catch { /* already closed */ }
    },
    cancelled,
  };
}

function createKeepAliveStream(intervalMs: number): { response: Response; stop: () => void } {
  let timer: ReturnType<typeof setInterval> | null = null;
  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controllerRef = controller;
      timer = setInterval(() => {
        if (closed || controllerRef === null) return;
        try { controllerRef.enqueue(encoder.encode(KEEPALIVE_FRAME)); } catch {
          closed = true;
          if (timer !== null) { clearInterval(timer); timer = null; }
        }
      }, intervalMs);
    },
    cancel() {
      closed = true;
      if (timer !== null) { clearInterval(timer); timer = null; }
    },
  });
  const stop = (): void => {
    closed = true;
    if (timer !== null) { clearInterval(timer); timer = null; }
    try { controllerRef?.close(); } catch { /* already closed */ }
  };
  return { response: new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } }), stop };
}

function makeRepairEngine(): CoreEngineAPI {
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async (ids) => {
      for (const id of ids) {
        const email = await runtimeStore.emails.get(id);
        if (email === undefined) continue;
        await runtimeStore.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { summary: `Repaired ${id}`, ext: { repair_sig: "sig", stage1_sig: "s1", stage2_sig: "s2" } })]);
        await runtimeStore.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
      }
      return { batchId: "rerun", processedCount: ids.length, failedCount: 0 };
    },
    setIgnored: async () => undefined,
    generateReport: async () => ({ id: "r", createdAt: Date.now(), markdown: "# r", coveredFromTs: 0, coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US" }),
    exportData: async () => ({ filename: "x", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
}

const originalFetch = globalThis.fetch;
type FetchHandler = typeof fetch;
let fetchHandler: FetchHandler = async () => new Response("", { status: 500 });
const dispatchFetch: FetchHandler = (input, init) => fetchHandler(input, init);

beforeEach(async () => {
  localStorage.clear();
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  vi.restoreAllMocks();
  stopActiveJob({ force: true });
  stopDataRepairJob();
  resetDataRepairState();
  resetRateGovernor();
  resetEndpointCapabilityCache();
  configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [1, 1] });
  setJobState({
    running: false, jobKind: null, phaseKey: "status.ready", completed: 0, total: 0,
    cancelled: false, errorMessage: null, streamingBriefingMarkdown: null, finalizingStage: null,
  });
  await resetRuntimeStore();
  globalThis.fetch = dispatchFetch;
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopActiveJob({ force: true });
  stopDataRepairJob();
  resetDataRepairState();
  resetRateGovernor();
  resetEndpointCapabilityCache();
  vi.restoreAllMocks();
  globalThis.fetch = originalFetch;
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
});
const MESSAGES: ChatMessage[] = [{ role: "user", content: "ping" }];

describe("Phase 5.14 zero-thinking streaming LLM", () => {
  it("injects explicit zero-thinking fields per provider and memory-degrades after a 400/422", async () => {
    resetEndpointCapabilityCache();

    async function captureBody(slot: ModelSlotConfig): Promise<Record<string, unknown>> {
      let captured: Record<string, unknown> = {};
      await callStreamingTextLLM(slot, MESSAGES, {
        fetchImpl: async (_input, init) => { captured = parsePrompt(init).body; return completion("ok"); },
        thinkingMode: "disabled",
        maxRetries: 0,
        baseBackoffMs: 0,
      });
      return captured;
    }

    const deepseek = await captureBody(DEEPSEEK_SLOT);
    expect(deepseek["thinking"]).toEqual({ type: "disabled" });
    expect(deepseek["temperature"]).toBe(0.1);

    const gemini = await captureBody(GEMINI_SLOT);
    expect(gemini["thinkingConfig"]).toEqual({ thinkingBudget: 0 });

    const openai = await captureBody(OPENAI_SLOT);
    expect(openai["reasoning_effort"]).toBe("none");

    for (const status of [400, 422]) {
      resetEndpointCapabilityCache();
      const slot: ModelSlotConfig = { ...OPENAI_SLOT, model: `gpt-fallback-${status}` };
      const bodies: Record<string, unknown>[] = [];
      let calls = 0;
      const text = await callStreamingTextLLM(slot, MESSAGES, {
        fetchImpl: async (_input, init) => {
          bodies.push(parsePrompt(init).body);
          calls += 1;
          if (calls === 1) return new Response("", { status });
          return completion("Recovered");
        },
        thinkingMode: "disabled",
        maxRetries: 0,
        baseBackoffMs: 0,
      });
      expect(text).toBe("Recovered");
      expect(calls).toBe(2);
      expect(bodies[0]?.["reasoning_effort"]).toBe("none");
      expect(bodies[1]?.["reasoning_effort"]).toBeUndefined();
      expect(getEndpointZeroThinkingSupport(slot.baseUrl, slot.model)).toBe(false);
    }
  }, 30_000);

  it("ignores keep-alive for the TTFT watchdog, streams token chunks, and falls back to plain JSON", async () => {
    const keepAlive = createKeepAliveStream(8);
    let chunks = 0;
    const started = Date.now();
    await expect(callStreamingTextLLM(OPENAI_SLOT, MESSAGES, {
      fetchImpl: async () => keepAlive.response,
      thinkingMode: "disabled",
      ttftContentTimeoutMs: 50,
      interChunkTimeoutMs: 50,
      hardTimeoutMs: 600,
      maxRetries: 0,
      onTokenChunk: () => { chunks += 1; },
    })).rejects.toBeInstanceOf(LLMTimeoutError);
    const elapsed = Date.now() - started;
    keepAlive.stop();
    expect(chunks).toBe(0);
    expect(elapsed).toBeGreaterThanOrEqual(35);
    expect(elapsed).toBeLessThan(600);

    const frames = [deltaFrame("Hello "), KEEPALIVE_FRAME, deltaFrame("world"), DONE_FRAME].join("");
    const streamed: Array<{ delta: string; accumulated: string }> = [];
    const text = await callStreamingTextLLM(OPENAI_SLOT, MESSAGES, {
      fetchImpl: async () => new Response(frames, { status: 200, headers: { "content-type": "text/event-stream" } }),
      thinkingMode: "disabled",
      ttftContentTimeoutMs: 1_000,
      interChunkTimeoutMs: 1_000,
      hardTimeoutMs: 5_000,
      maxRetries: 0,
      onTokenChunk: (delta, accumulated) => { streamed.push({ delta, accumulated }); },
    });
    expect(text).toBe("Hello world");
    expect(streamed).toEqual([
      { delta: "Hello ", accumulated: "Hello " },
      { delta: "world", accumulated: "Hello world" },
    ]);

    const fallback: Array<{ delta: string; accumulated: string }> = [];
    const jsonText = await callStreamingTextLLM(OPENAI_SLOT, MESSAGES, {
      fetchImpl: async () => new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "Fallback text" } }] }), { status: 200, headers: { "content-type": "application/json" } }),
      thinkingMode: "disabled",
      maxRetries: 0,
      onTokenChunk: (delta, accumulated) => { fallback.push({ delta, accumulated }); },
    });
    expect(jsonText).toBe("Fallback text");
    expect(fallback).toEqual([{ delta: "Fallback text", accumulated: "Fallback text" }]);
  }, 30_000);

  it("keeps thinking-mode timeouts on the long tier", () => {
    expect(resolveThreeTierTimeouts({ thinkingMode: "enabled" })).toEqual({ hardMs: 95_000, ttftMs: 38_000, idleMs: 25_000 });
    expect(resolveThreeTierTimeouts({ thinkingMode: "disabled" })).toEqual({ hardMs: 65_000, ttftMs: 18_000, idleMs: 14_000 });
  });

  it("sends explicit disabled-thinking fields for briefing generation through the engine", async () => {
    const store = makeStore();
    await seedConfig(store);
    await store.saveSecret(DEEPSEEK_SLOT);
    const now = Date.now();
    await store.emails.put(makeEmail("think-0", { receivedAt: now - 1_000 }));
    await store.items.put(makeItem("think-0::i", "think-0", { receivedAt: now - 1_000, importanceScore: 7, summary: "Important update" }));
    const bodies: Record<string, unknown>[] = [];
    const engine = createCoreEngine({
      store, adapter: new MockAdapter([]), initialLocale: "en-US",
      llmOptions: {
        fetchImpl: async (_input, init) => { bodies.push(parsePrompt(init).body); return completion("# Briefing"); },
        maxRetries: 0, baseBackoffMs: 0,
      },
    });
    const report = await engine.generateReport({ timeScope: { mode: "date_range", fromTs: 0, toTs: Number.MAX_SAFE_INTEGER } });
    expect(report.markdown).toBe("# Briefing");
    expect(bodies).toHaveLength(1);
    expect(bodies[0]?.["thinking"]).toEqual({ type: "disabled" });
    expect(bodies[0]?.["temperature"]).toBe(0.1);
  }, 30_000);
});

describe("Phase 5.14 home briefing streaming panel", () => {
  it("streams a briefing progressively, colors tags, then commits the report and daily checkpoint", async () => {
    await seedConfig(runtimeStore);
    await runtimeStore.saveSecret({ ...OPENAI_SLOT });
    const now = Date.now();
    await runtimeStore.emails.put(makeEmail("stream-0", { receivedAt: now - 1_000 }));
    await runtimeStore.items.put(makeItem("stream-0::i", "stream-0", { receivedAt: now - 1_000, importanceScore: 8, title: "COMP2521 assignment", summary: "Due tomorrow" }));

    const holder: { stream: ManualSseStream | null } = { stream: null };
    fetchHandler = async () => {
      holder.stream = createManualSseStream();
      return holder.stream.response;
    };

    const view = await render(<TodayBriefingPanel reports={[]} hasEmails={true} locale="en-US" autoReportOnStartup={false} />);
    await flush(3);
    const trigger = findButton(view.container, uiT("en-US", "briefing.generateFirst")) ?? findButton(view.container, uiT("en-US", "briefing.refresh"));
    expect(trigger).toBeDefined();
    await act(async () => { trigger?.click(); });
    await pumpUntil(() => holder.stream !== null, 10_000);
    const stream = holder.stream;
    if (stream === null) throw new Error("stream not created");

    stream.pushDelta(STREAM_BULLET);
    await flush(4);
    expect(view.container.querySelector('[data-testid="briefing-streaming-content"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="briefing-tag-pill"]')).not.toBeNull();
    expect(view.container.textContent ?? "").toContain(uiT("en-US", "briefing.generating"));
    expect(findButton(view.container, uiT("en-US", "top.stop"))).toBeDefined();

    stream.pushDelta("\n\n" + STREAM_BULLET_2);
    stream.pushRaw(DONE_FRAME);
    stream.close();
    await pumpUntil(() => !getJobState().running, 10_000);

    const reports = await runtimeStore.reports.toArray();
    expect(reports).toHaveLength(1);
    const report = reports[0];
    if (report === undefined) throw new Error("report missing");
    expect(getSavedReportCheckpointTs()).toBeGreaterThan(0);
    expect(getSavedReportCheckpointTs()).toBe(report.coveredToTs);
    expect(report.markdown).toContain("COMP2521");
  }, 30_000);

  it("aborts a mid-stream briefing atomically without persisting a partial report or advancing the checkpoint", async () => {
    await seedConfig(runtimeStore);
    await runtimeStore.saveSecret({ ...OPENAI_SLOT });
    const now = Date.now();
    await runtimeStore.emails.put(makeEmail("abort-0", { receivedAt: now - 1_000 }));
    await runtimeStore.items.put(makeItem("abort-0::i", "abort-0", { receivedAt: now - 1_000, importanceScore: 8, title: "Abort candidate", summary: "Details" }));
    const prevReport = makeReport({ id: "prev-report", markdown: "# Previous Briefing\n\nPREVIOUS_BRIEFING_MARKER", coveredFromTs: 0, coveredToTs: now - 2_000 });

    const holder: { stream: ManualSseStream | null } = { stream: null };
    fetchHandler = async () => {
      holder.stream = createManualSseStream();
      return holder.stream.response;
    };

    const view = await render(<TodayBriefingPanel reports={[prevReport]} hasEmails={true} locale="en-US" autoReportOnStartup={false} />);
    await flush(3);

    let jobPromise: Promise<StoredReport | null> = Promise.resolve(null);
    await act(async () => {
      jobPromise = runReportJob({ timeScope: { mode: "date_range", fromTs: 0, toTs: now + 100_000 } });
    });
    await pumpUntil(() => holder.stream !== null, 10_000);
    const stream = holder.stream;
    if (stream === null) throw new Error("stream not created");

    stream.pushDelta(STREAM_BULLET);
    await flush(4);
    expect(view.container.querySelector('[data-testid="briefing-streaming-content"]')).not.toBeNull();
    const stopButton = findButton(view.container, uiT("en-US", "top.stop"));
    expect(stopButton).toBeDefined();
    await act(async () => { stopButton?.click(); });
    await act(async () => { await jobPromise; });
    await flush(3);

    expect(getJobState().running).toBe(false);
    expect(await runtimeStore.reports.toArray()).toHaveLength(0);
    expect(getSavedReportCheckpointTs()).toBe(0);
    expect(view.container.querySelector('[data-testid="briefing-streaming-content"]')).toBeNull();
    expect(view.container.textContent ?? "").toContain("PREVIOUS_BRIEFING_MARKER");
  }, 30_000);

  it("does not advance the daily checkpoint for a narrowly filtered briefing", async () => {
    await seedConfig(runtimeStore);
    await runtimeStore.saveSecret({ ...OPENAI_SLOT });
    const now = Date.now();
    await runtimeStore.emails.put(makeEmail("narrow-0", { receivedAt: now - 1_000, sender: "sender@example.test" }));
    await runtimeStore.items.put(makeItem("narrow-0::i", "narrow-0", { receivedAt: now - 1_000, importanceScore: 8 }));
    fetchHandler = async () => completion("# Narrow Briefing");
    expect(getSavedReportCheckpointTs()).toBe(0);
    const report = await runReportJob({
      timeScope: { mode: "since_last_report" },
      filters: { senderQueries: ["sender@example.test"] },
    });
    expect(report).not.toBeNull();
    expect(await runtimeStore.reports.toArray()).toHaveLength(1);
    expect(getSavedReportCheckpointTs()).toBe(0);
  }, 30_000);
});
describe("Phase 5.14 indexed briefing payload", () => {
  it("only touches the receivedAt index, prunes expired OTPs, and sends a lean injection-safe payload", async () => {
    const DAY = 86_400_000;
    const MINUTE = 60_000;
    const store = makeStore();
    await seedConfig(store);
    await store.saveSecret({ slot: "tier3", baseUrl: BASE_URL, apiKey: "sk-test", model: "compact-model" });
    const now = Date.now();

    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    const add = (id: string, itemOverrides: Partial<ExtractedItem>, emailOverrides: Partial<StoredEmail> = {}): void => {
      emails.push(makeEmail(id, { receivedAt: now - 5_000, ...emailOverrides }));
      items.push(makeItem(`${id}::i`, id, { receivedAt: now - 5_000, importanceScore: 6, ...itemOverrides }));
    };

    add("otp-expired", { title: "EXPIRED_OTP_MARKER code", summary: "verification code 111111", receivedAt: now - 45 * MINUTE, fields: { otp_or_ref: "111111" } }, { specialType: "otp_fasttrack" });
    add("otp-fresh", { title: "FRESH_OTP_MARKER code", summary: "verification code 222222", receivedAt: now - 5 * MINUTE, fields: { otp_or_ref: "222222" } }, { specialType: "otp_fasttrack" });
    add("security", { title: "SECURITY_ALERT_MARKER", summary: "Suspicious activity and account locked security alert", receivedAt: now - 90 * MINUTE, importanceScore: 8 });
    add("deadline", { title: "DEADLINE_MARKER", summary: "Submit before the deadline", deadline: "2026-12-20", importanceScore: 9 });
    add("normal", { title: "NORMAL_MARKER", summary: "Routine update", importanceScore: 6 });
    add("html", { title: "HTML_MARKER <p>bold</p>", summary: "Body <div>block</div> <html>root</html> tail", importanceScore: 6 });
    for (let index = 0; index < 3; index += 1) {
      add(`chain-${index}`, {
        title: `CHAIN_MARKER_${index}`, summary: `Chain item ${index}`, importanceScore: 6,
        ext: { topic_key: "chain-x", chain_title: "CHAIN_TITLE_MARKER", status_label: "CHAIN_STATUS_MARKER", residual_note: "CHAIN_RESIDUAL_MARKER" },
      });
    }
    for (let index = 0; index < 12; index += 1) {
      add(`promo-${index}`, { title: `PROMO_MARKER_${index}`, summary: "Big discount coupon limited sale", importanceScore: 3 });
    }
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    await store.reports.put(makeReport({
      id: "prev-long",
      createdAt: now - 10_000,
      coveredFromTs: 0,
      coveredToTs: now - 10_000,
      markdown: `PREV_HEAD_MARKER\n${"A".repeat(4_000)}\nPREV_TAIL_MARKER`,
    }));

    const emailSpy = vi.spyOn(store.emails, "toArray");
    const itemSpy = vi.spyOn(store.items, "toArray");
    const captured: Array<{ system: string; user: string; body: Record<string, unknown> }> = [];
    const engine = createCoreEngine({
      store, adapter: new MockAdapter([]), initialLocale: "en-US",
      llmOptions: {
        fetchImpl: async (_input, init) => { captured.push(parsePrompt(init)); return completion("# Lean"); },
        maxRetries: 0, baseBackoffMs: 0,
      },
    });

    const report = await engine.generateReport({ timeScope: { mode: "date_range", fromTs: now - 7 * DAY, toTs: now + 1_000 } });
    expect(report.markdown).toBe("# Lean");
    expect(emailSpy).toHaveBeenCalledTimes(0);
    expect(itemSpy).toHaveBeenCalledTimes(0);
    expect(captured).toHaveLength(1);
    const request = captured[0];
    if (request === undefined) throw new Error("missing request");
    const user = request.user;
    expect(user).toContain("<<<UNTRUSTED_EMAIL_");
    expect(user.includes("EXPIRED_OTP_MARKER")).toBe(false);
    expect(user).toContain("FRESH_OTP_MARKER");
    expect(user).toContain("SECURITY_ALERT_MARKER");
    expect(user).toContain("DEADLINE_MARKER");
    expect(user.includes("verifyMap")).toBe(false);
    expect(user.includes("ruleId")).toBe(false);
    expect(user.includes("<html")).toBe(false);
    expect(user.includes("<p>")).toBe(false);
    expect(user.includes("<div")).toBe(false);
    expect(user).toContain("PREV_HEAD_MARKER");
    expect(user.includes("PREV_TAIL_MARKER")).toBe(false);
    expect((user.match(/CHAIN_TITLE_MARKER/g) ?? []).length).toBeLessThanOrEqual(1);
    expect((user.match(/CHAIN_STATUS_MARKER/g) ?? []).length).toBeLessThanOrEqual(1);
    expect((user.match(/CHAIN_RESIDUAL_MARKER/g) ?? []).length).toBeLessThanOrEqual(1);
    const promoCount = (user.match(/PROMO_MARKER_/g) ?? []).length;
    expect(promoCount).toBeGreaterThanOrEqual(1);
    expect(promoCount).toBeLessThanOrEqual(2);
    expect(emailSpy).toHaveBeenCalledTimes(0);
    expect(itemSpy).toHaveBeenCalledTimes(0);
  }, 30_000);

  it("splits an oversized briefing into concurrent disabled-thinking shards then streams a final digest", async () => {
    const store = makeStore();
    await seedConfig(store);
    await store.saveSecret({ slot: "tier3", baseUrl: BASE_URL, apiKey: "sk-test", model: "shard-model" });
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < 40; index += 1) {
      const id = `big-${index}`;
      emails.push(makeEmail(id, { receivedAt: now - index * 1_000, cleanMarkdown: `body ${index}` }));
      items.push(makeItem(`${id}::i`, id, { receivedAt: now - index * 1_000, importanceScore: 6, title: `Item ${index}`, summary: "x".repeat(1_000) }));
    }
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    let shardInFlight = 0;
    let maxShardInFlight = 0;
    const tier3Bodies: Record<string, unknown>[] = [];
    const shardRequests: string[] = [];
    const finalRequests: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      const parsed = parsePrompt(init);
      if (parsed.system.includes("briefing pre-reduction analyst")) {
        shardRequests.push(parsed.user);
        tier3Bodies.push(parsed.body);
        shardInFlight += 1;
        maxShardInFlight = Math.max(maxShardInFlight, shardInFlight);
        await delay(40);
        shardInFlight -= 1;
        return completion(`digest ${shardRequests.length}`);
      }
      if (parsed.system.includes("Tier 3 executive report writer")) {
        finalRequests.push(parsed.user);
        tier3Bodies.push(parsed.body);
        return completion("# Final Briefing");
      }
      return completion("ignored");
    };
    const engine = createCoreEngine({
      store, adapter: new MockAdapter([]), initialLocale: "en-US",
      llmOptions: { fetchImpl, maxRetries: 0, baseBackoffMs: 0 },
    });

    const report = await engine.generateReport({ timeScope: { mode: "date_range", fromTs: now - 7 * 86_400_000, toTs: now + 1_000 } });
    expect(report.markdown).toBe("# Final Briefing");
    expect(shardRequests).toHaveLength(2);
    expect(finalRequests).toHaveLength(1);
    expect(tier3Bodies).toHaveLength(3);
    expect(maxShardInFlight).toBeGreaterThanOrEqual(2);
    for (const body of tier3Bodies) {
      expect(body["reasoning_effort"]).toBe("none");
    }
    expect(JSON.stringify(shardRequests)).toContain("x".repeat(100));
  }, 30_000);

  it("estimates a custom briefing from the compact item payload instead of the raw email body", async () => {
    await seedConfig(runtimeStore);
    const now = Date.now();
    const hugeBody = "z".repeat(60_000);
    await runtimeStore.emails.put(makeEmail("copilot-big", { receivedAt: now - 1_000, cleanMarkdown: hugeBody, rawPlainText: hugeBody }));
    await runtimeStore.items.put(makeItem("copilot-big::i", "copilot-big", { receivedAt: now - 1_000, importanceScore: 6, title: "Compact", summary: "Short compact summary" }));

    const result = await executeToolCall({
      tool: "generate_custom_report",
      args: { timeScope: { mode: "date_range", fromTs: 0, toTs: now + 1_000 } },
    }, "en-US");
    const proposal = result.proposal;
    expect(proposal).toBeDefined();
    if (proposal === undefined) return;
    const maxRaw = proposal.payload["estimatedTokensMax"];
    const minRaw = proposal.payload["estimatedTokensMin"];
    expect(typeof maxRaw).toBe("number");
    expect(typeof minRaw).toBe("number");
    const maxTokens = typeof maxRaw === "number" ? maxRaw : Number.POSITIVE_INFINITY;
    const rawBaseline = estimatePromptTokens(hugeBody);
    expect(rawBaseline).toBeGreaterThan(10_000);
    expect(maxTokens).toBeLessThan(rawBaseline);
    expect(maxTokens).toBeLessThan(4_000);
  }, 30_000);
});
describe("Phase 5.14 repair finalization seal", () => {
  it("finalizes a 100% repair through three stages with a shared snapshot and locked stop controls", async () => {
    await seedConfig(runtimeStore);
    await runtimeStore.saveSecret({ slot: "tier1", baseUrl: BASE_URL, apiKey: "sk-test", model: "repair-tier1" });
    await runtimeStore.saveSecret({ slot: "tier2", baseUrl: BASE_URL, apiKey: "sk-test", model: "repair-tier2" });
    await runtimeStore.saveSecret({ slot: "data_repair", baseUrl: BASE_URL, apiKey: "sk-test", model: "repair-audit" });

    const now = Date.now();
    const ids = ["repair-0", "repair-1", "repair-2"];
    await runtimeStore.emails.bulkPut(ids.map((id) => makeEmail(id, { receivedAt: now - 1_000, status: "fetched" })));
    await runtimeStore.items.bulkPut(ids.map((id) => makeItem(`${id}::old`, id, { receivedAt: now - 1_000, summary: `Old ${id}` })));

    const emailRows = await runtimeStore.emails.toArray();
    const itemRows = await runtimeStore.items.toArray();
    const config = await runtimeStore.getConfig("en-US");

    const stages: Array<string | null> = [];
    let lastStage: string | null = null;
    const gate: { hold: boolean; promise: Promise<void>; release: () => void } = { hold: false, promise: Promise.resolve(), release: () => undefined };
    gate.promise = new Promise<void>((resolve) => { gate.release = resolve; });

    const originalEmailsToArray = runtimeStore.emails.toArray.bind(runtimeStore.emails);
    const originalItemsToArray = runtimeStore.items.toArray.bind(runtimeStore.items);
    let baseEmailCalls = 0;
    let baseItemCalls = 0;
    let viewsEmailCalls = 0;
    let viewsItemCalls = 0;
    let sawViews = false;

    const emailSpy = vi.spyOn(runtimeStore.emails, "toArray").mockImplementation(() => {
      const pending = originalEmailsToArray();
      if (!gate.hold) return pending;
      return pending.then((rows) => gate.promise.then(() => rows));
    });
    const itemSpy = vi.spyOn(runtimeStore.items, "toArray").mockImplementation(() => {
      const pending = originalItemsToArray();
      if (!gate.hold) return pending;
      return pending.then((rows) => gate.promise.then(() => rows));
    });

    const engine = makeRepairEngine();
    const zhView = await render(<DataRepairSection locale="zh-CN" emails={emailRows} items={itemRows} rules={config.rules} />);
    const enBar = await render(<StatusBar locale="en-US" />);
    const zhTop = await render(<TopSyncControls locale="zh-CN" onOpenScope={() => undefined} />);
    await flush(3);

    let jobPromise: Promise<DataRepairProgress> = Promise.resolve(getDataRepairSnapshot());
    await act(async () => {
      jobPromise = runDataRepairJob({
        mode: "full_reclean",
        scope: { range: "all" },
        engine,
        concurrency: 2,
        bypassSoftCap: true,
        locale: "en-US",
        onProgress: (progress) => {
          const stage = progress.finalizingStage;
          if (stage === lastStage) return;
          lastStage = stage;
          stages.push(stage);
          if (stage === "reconciling_chains") {
            gate.hold = true;
            baseEmailCalls = emailSpy.mock.calls.length;
            baseItemCalls = itemSpy.mock.calls.length;
          }
          if (stage === "refreshing_views" && !sawViews) {
            sawViews = true;
            viewsEmailCalls = emailSpy.mock.calls.length;
            viewsItemCalls = itemSpy.mock.calls.length;
          }
        },
      });
    });

    await pumpUntil(() => getDataRepairSnapshot().finalizingStage === "reconciling_chains", 12_000);
    await flush(4);

    expect(zhView.container.textContent ?? "").toContain(uiT("zh-CN", "status.finalizingChains"));
    const repairStop = zhView.container.querySelector('[data-testid="data-repair-stop-btn"]');
    expect(repairStop).not.toBeNull();
    expect(repairStop instanceof HTMLButtonElement).toBe(true);
    if (repairStop instanceof HTMLButtonElement) expect(repairStop.disabled).toBe(true);
    expect(zhView.container.textContent ?? "").toContain(uiT("zh-CN", "status.finalizingButton"));

    expect(enBar.container.textContent ?? "").toContain(uiT("en-US", "status.finalizingChains"));
    expect(findDisabledButton(enBar.container, uiT("en-US", "status.finalizingButton"))).toBeDefined();

    expect(zhTop.container.textContent ?? "").toContain(uiT("zh-CN", "status.finalizingButton"));
    expect(findDisabledButton(zhTop.container, uiT("zh-CN", "status.finalizingButton"))).toBeDefined();

    stopDataRepairJob();
    expect(getDataRepairSnapshot().running).toBe(true);
    expect(getDataRepairSnapshot().finalizingStage).toBe("reconciling_chains");

    gate.hold = false;
    gate.release();
    const progress = await jobPromise;
    await flush(4);

    expect(progress.running).toBe(false);
    expect(progress.finalizingStage).toBeNull();
    expect(progress.repairedCount).toBe(ids.length);
    expect(stages).toEqual(["reconciling_chains", "cleaning_tags", "refreshing_views", null]);
    expect(viewsEmailCalls - baseEmailCalls).toBeLessThanOrEqual(1);
    expect(viewsItemCalls - baseItemCalls).toBeLessThanOrEqual(1);
    expect(getJobState().finalizingStage ?? null).toBeNull();
    expect(zhView.container.textContent ?? "").not.toContain(uiT("zh-CN", "status.finalizingChains"));
    expect(zhView.container.querySelector('[data-testid="data-repair-stop-btn"]')).toBeNull();

    expect(uiT("zh-CN", "status.finalizingTags")).toContain("(2/3)");
    expect(uiT("zh-CN", "status.finalizingViews")).toContain("(3/3)");
    expect(uiT("en-US", "status.finalizingTags")).toContain("(2/3)");
    expect(uiT("en-US", "status.finalizingViews")).toContain("(3/3)");
  }, 60_000);
});