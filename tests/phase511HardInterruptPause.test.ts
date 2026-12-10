import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  resetEndpointCapabilityCache,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import {
  getDataRepairSnapshot,
  resetDataRepairState,
  resumeDataRepairJob,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import { configureRateGovernorForTests, resetRateGovernor } from "../src/ui/services/llmRateGovernor";
import { stopActiveJob, store as runtimeStore } from "../src/ui/services/runtime";

const encoder = new TextEncoder();
const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-hard-interrupt" };
const BODY_CHUNK = "project update details ";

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

function makeEmail(id: string, index: number): StoredEmail {
  const body = `${id} ${BODY_CHUNK.repeat(400)}`;
  return {
    id,
    accountId: "acc",
    accountName: "Acc",
    folderName: "Inbox",
    subject: `Interrupt case ${index}`,
    sender: "sender@example.test",
    receivedAt: Date.now() - index * 60_000,
    cleanMarkdown: body,
    rawPlainText: body,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "hard-interrupt-batch",
    isIgnored: false,
  };
}

function originalItem(emailId: string): { id: string; emailId: string; ruleId: null; syncBatchId: string; receivedAt: number; title: string; summary: string; reason: string; importanceScore: number; deadline: null; actionUrl: null; fields: Record<string, never>; verifyMap: Record<string, never>; isIgnored: boolean; ext: Record<string, never> } {
  return {
    id: `${emailId}::0`,
    emailId,
    ruleId: null,
    syncBatchId: "hard-interrupt-batch",
    receivedAt: Date.now(),
    title: `Original ${emailId}`,
    summary: `ORIGINAL_SUMMARY_${emailId}`,
    reason: "Original",
    importanceScore: 5,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
  };
}

function sseFrame(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

function streamResponse(frames: readonly string[], stall: boolean, onCancel?: () => void): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const frame of frames) controller.enqueue(encoder.encode(frame));
      if (!stall) controller.close();
    },
    cancel() {
      onCancel?.();
    },
  });
  const response = new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
  Object.defineProperty(response, "clone", {
    configurable: true,
    value: (): Response => new Response("", { status: 200, headers: { "content-type": "application/json" } }),
  });
  return response;
}

function systemOf(body: Record<string, unknown> | undefined): string {
  if (body === undefined) return "";
  const messages = body["messages"];
  if (!Array.isArray(messages)) return "";
  return messages
    .filter((message): message is Record<string, unknown> => typeof message === "object" && message !== null)
    .filter((message) => message["role"] === "system" && typeof message["content"] === "string")
    .map((message) => message["content"] as string)
    .join("\n");
}

function userOf(body: Record<string, unknown> | undefined): string {
  if (body === undefined) return "";
  const messages = body["messages"];
  if (!Array.isArray(messages)) return "";
  return messages
    .filter((message): message is Record<string, unknown> => typeof message === "object" && message !== null)
    .filter((message) => message["role"] === "user" && typeof message["content"] === "string")
    .map((message) => message["content"] as string)
    .join("\n");
}

function parseBody(init?: RequestInit): Record<string, unknown> | undefined {
  const raw = typeof init?.body === "string" ? init.body : "";
  try {
    const parsed: unknown = JSON.parse(raw);
    return typeof parsed === "object" && parsed !== null ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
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

function stage2Keys(user: string): string[] {
  const out: string[] = [];
  const re = /=== \[ITEM #\d+ \| item_key:\s*([^|\]\n]+)/g;
  for (const match of user.matchAll(re)) {
    const key = match[1]?.trim() ?? "";
    if (key.length > 0) out.push(key);
  }
  return out;
}

interface StalledRequest {
  tag: string;
  signal: AbortSignal | undefined;
  cancelled: boolean;
  close: () => void;
}

let dbReady = false;

async function resetRuntimeStore(): Promise<void> {
  stopDataRepairJob();
  await stopActiveJob();
  resetDataRepairState();
  resetEndpointCapabilityCache();
  await runtimeStore.emails.clear();
  await runtimeStore.items.clear();
  await runtimeStore.named_keys.clear();
  await runtimeStore.named_secrets.clear();
  await runtimeStore.slot_bindings.clear();
  await runtimeStore.event_chains.clear();
  await runtimeStore.event_nodes.clear();
  await runtimeStore.config.clear();
  await runtimeStore.clearRepairCheckpoint();
}

beforeAll(async () => {
  configureRateGovernorForTests({ pacingMsOverride: 0, maxRateLimitRetries: 2 });
  await resetRuntimeStore();
  const config: RulesConfig = createDefaultConfig({ uiLocale: "en-US" });
  await runtimeStore.config.put({ key: "active", config, updatedAt: Date.now() });
  for (const slot of ["tier1", "tier2"] as const) {
    await runtimeStore.saveSecret({ ...SLOT_BASE, slot, model: `${slot}-model` });
  }
  dbReady = true;
});

afterEach(async () => {
  vi.unstubAllGlobals();
  stopDataRepairJob();
  await stopActiveJob();
  resetDataRepairState();
  resetEndpointCapabilityRegistry();
  resetRateGovernor();
  if (dbReady) await resetRuntimeStore();
});

afterAll(async () => {
  vi.unstubAllGlobals();
  resetRateGovernor();
});

function resetEndpointCapabilityRegistry(): void {
  resetEndpointCapabilityCache();
}

function waitUntil(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  return new Promise<void>((resolve, reject) => {
    const tick = (): void => {
      if (predicate()) { resolve(); return; }
      if (Date.now() - started > timeoutMs) { reject(new Error("waitUntil timed out")); return; }
      setTimeout(tick, 2);
    };
    tick();
  });
}

describe("Phase 5.11 millisecond hard interrupt and 10ms resume handoff", () => {
  it("stops in under 30ms, aborts every in-flight stream, preserves originals and pending ids, then resumes cleanly", async () => {
    const total = 40;
    const ids = Array.from({ length: total }, (_unused, index) => `hard-${String(index).padStart(2, "0")}`);
    const emails = ids.map((id, index) => makeEmail(id, index));
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(ids.map((id) => originalItem(id)));

    const stalled: StalledRequest[] = [];
    let stage1Calls = 0;
    let stage2Calls = 0;
    let stage1Stalled = 0;
    let stage2Stalled = 0;

    const slowFetch: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      const signal = init?.signal ?? undefined;
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        stage1Calls += 1;
        const batchIds = stage1Ids(user);
        const lines = batchIds.map((id, index) => `{"i":${index},"s":"S1_${id}","t":[],"p":2,"d":1,"u":0}\n`);
        if (stage1Calls <= 3) {
          return streamResponse(lines.map(sseFrame), false);
        }
        stage1Stalled += 1;
        let close = (): void => undefined;
        const frames = lines.slice(0, 3).map(sseFrame);
        const response = streamResponse(frames, true, () => { record.cancelled = true; });
        close = (): void => undefined;
        const record: StalledRequest = { tag: "stage1", signal, cancelled: false, close };
        stalled.push(record);
        return response;
      }
      if (system.includes("Tier 2 field extractor") || system.includes("[STAGE2_MICRO_BATCH]")) {
        stage2Calls += 1;
        stage2Stalled += 1;
        const keys = stage2Keys(user);
        const key = keys[0] ?? "";
        const lines = [
          `${JSON.stringify({ i: 0, item_key: key, title: "Slow", summary: "SLOW_STAGE2", reason: "Routine", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null })}\n`,
          `${JSON.stringify({ i: 99, item_key: key, title: "Slow", summary: "SLOW_STAGE2" })}\n`,
          `${JSON.stringify({ i: 98, item_key: key, title: "Slow", summary: "SLOW_STAGE2" })}\n`,
        ];
        let close = (): void => undefined;
        const response = streamResponse(lines.map(sseFrame), true, () => { record.cancelled = true; });
        close = (): void => undefined;
        const record: StalledRequest = { tag: "stage2", signal, cancelled: false, close };
        stalled.push(record);
        return response;
      }
      return streamResponse(["data: [DONE]\n\n"], false);
    };

    vi.stubGlobal("fetch", slowFetch);
    const job = runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all" },
      bypassSoftCap: true,
      locale: "en-US",
    });
    await waitUntil(() => stalled.length >= 10 && stage1Stalled >= 3 && stage2Stalled >= 6);

    const stopStarted = performance.now();
    stopDataRepairJob();
    const stopElapsed = performance.now() - stopStarted;
    expect(stopElapsed).toBeLessThan(30);
    const snapshot = getDataRepairSnapshot();
    expect(snapshot.running).toBe(false);
    expect(snapshot.paused).toBe(true);
    expect(snapshot.remainingCount).toBe(total);

    const checkpointPromise = runtimeStore.getRepairCheckpoint();
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    const checkpoint = await checkpointPromise;
    expect(checkpoint?.pendingEmailIds.sort()).toEqual([...ids].sort());
    expect(checkpoint?.completedEmailIds).toEqual([]);

    await waitUntil(() => stalled.every((entry) => entry.cancelled));
    expect(stalled.length).toBeGreaterThanOrEqual(10);
    expect(stalled.every((entry) => entry.signal !== undefined && entry.signal.aborted)).toBe(true);
    expect(stalled.every((entry) => entry.cancelled)).toBe(true);

    for (const id of ids) {
      const items = await runtimeStore.items.where("emailId").equals(id).toArray();
      expect(items[0]?.summary).toBe(`ORIGINAL_SUMMARY_${id}`);
      expect((await runtimeStore.emails.get(id))?.status).toBe("tier2_done");
    }

    let fastStage2Calls = 0;
    const fastFetch: typeof fetch = async (_input, init) => {
      const body = parseBody(init);
      const system = systemOf(body);
      const user = userOf(body);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        const lines = batchIds.map((_id, index) => `{"i":${index},"s":"FIXED_SUMMARY","t":[],"p":1,"d":0,"u":0}\n`);
        return streamResponse(lines.map(sseFrame), false);
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        fastStage2Calls += 1;
        return streamResponse(["data: [DONE]\n\n"], false);
      }
      return new Response(JSON.stringify({ choices: [{ message: { role: "assistant", content: "{}" } }] }), { status: 200, headers: { "content-type": "application/json" } });
    };
    vi.stubGlobal("fetch", fastFetch);
    const resumed = await resumeDataRepairJob({ bypassSoftCap: true, locale: "en-US" });
    expect(resumed.running).toBe(false);
    expect(resumed.paused).toBe(false);
    expect(resumed.remainingCount).toBe(0);
    expect(resumed.failedCount).toBe(0);
    expect(resumed.auditedCount).toBe(total);
    expect(resumed.repairedCount).toBe(total);
    expect(fastStage2Calls).toBe(0);
    expect(await runtimeStore.getRepairCheckpoint()).toBeUndefined();

    for (const id of ids) {
      const items = await runtimeStore.items.where("emailId").equals(id).toArray();
      expect(items[0]?.summary).toBe("FIXED_SUMMARY");
      expect((await runtimeStore.emails.get(id))?.status).toBe("tier2_done");
    }

    for (const entry of stalled) {
      try { entry.close(); } catch { /* old stream already cancelled */ }
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 20));
    const summaries = (await runtimeStore.items.toArray()).map((item) => item.summary);
    expect(summaries.every((summary) => summary === "FIXED_SUMMARY")).toBe(true);

    const oldResult = await job;
    expect(oldResult.running).toBe(false);
  }, 120_000);
});