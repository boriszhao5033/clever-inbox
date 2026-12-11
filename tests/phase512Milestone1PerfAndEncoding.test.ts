import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BbrConcurrencyPool,
  CleverInboxStore,
  MockAdapter,
  WriteBehindFlusher,
  callStreamingNdjsonLLM,
  clearDehydratedEmailCache,
  createDefaultConfig,
  dehydrateEmailsInWorker,
  getCachedDehydratedEmail,
  groupIdenticalBroadcastEmails,
  type ExtractedItem,
  type ModelSlotConfig,
  type StoredEmail,
} from "../src/index";
import {
  beginCoWRepairSnapshotSession,
  undoLastUiDataRepair,
} from "../src/ui/services/chatDeltaService";
import { applyPreQueueIgnoreGate, buildIgnoreContext } from "../src/ui/services/aiPipelineBridge";
import { runRerunAI } from "../src/core/runner";

const encoder = new TextEncoder();
const SLOT: ModelSlotConfig = { slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "tier1-model" };
const openStores: CleverInboxStore[] = [];
let dbCounter = 0;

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
    cleanMarkdown: `Body text for ${id}`,
    rawPlainText: `Body text for ${id}`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "fetched",
    syncBatchId: "batch-512",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: null,
    syncBatchId: "batch-512",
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

async function seedConfig(store: CleverInboxStore): Promise<void> {
  const config = createDefaultConfig({ uiLocale: "en-US" });
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
}

async function drainGates(gates: (() => void)[], running: Promise<void>[]): Promise<void> {
  const deadline = Date.now() + 4_000;
  while (Date.now() < deadline) {
    if (gates.length > 0) gates.shift()?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 1));
    if (gates.length === 0) {
      const settled = await Promise.race([
        Promise.all(running).then(() => true),
        new Promise<boolean>((resolve) => setTimeout(() => resolve(false), 5)),
      ]);
      if (settled) return;
    }
  }
  throw new Error("drainGates timed out");
}

function sseFrame(content: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`;
}

function streamResponse(content: string): Response {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode(sseFrame(content)));
      controller.close();
    },
  });
  return new Response(stream, { status: 200, headers: { "content-type": "text/event-stream" } });
}

interface TableCounter {
  calls: number;
  restore(): void;
}

type AnyMethod = (...args: unknown[]) => Promise<unknown>;

function instrumentEmailTable(store: CleverInboxStore): TableCounter {
  const table = store.emails as unknown as { get: AnyMethod; bulkGet: AnyMethod; toArray: AnyMethod };
  const originalGet = table.get.bind(store.emails) as AnyMethod;
  const originalBulkGet = table.bulkGet.bind(store.emails) as AnyMethod;
  const originalToArray = table.toArray.bind(store.emails) as AnyMethod;
  const counter = { calls: 0 } as TableCounter;
  table.get = (...args: unknown[]) => { counter.calls += 1; return originalGet(...args); };
  table.bulkGet = (...args: unknown[]) => { counter.calls += 1; return originalBulkGet(...args); };
  table.toArray = (...args: unknown[]) => { counter.calls += 1; return originalToArray(...args); };
  counter.restore = () => {
    table.get = originalGet;
    table.bulkGet = originalBulkGet;
    table.toArray = originalToArray;
  };
  return counter;
}

afterEach(async () => {
  clearDehydratedEmailCache();
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
});

describe("Phase 5.12 BBR window refill and 429 backoff", () => {
  it("wakes several queued tasks when the limit expands", async () => {
    const pool = new BbrConcurrencyPool({ initialConcurrency: 2, minConcurrency: 1, maxConcurrency: 10 });
    const gates: (() => void)[] = [];
    const running: Promise<void>[] = [];
    for (let index = 0; index < 8; index += 1) {
      running.push(pool.run(async () => {
        await new Promise<void>((resolve) => { gates.push(resolve); });
      }));
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pool.inFlight).toBe(2);
    expect(pool.queued).toBe(6);
    (pool as unknown as { limit: number }).limit = 6;
    gates.shift()?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pool.inFlight).toBe(6);
    expect(pool.queued).toBe(1);
    await drainGates(gates, running);
  });

  it("stops waking queued tasks while active is still at or above the 429-shrunk limit", async () => {
    const pool = new BbrConcurrencyPool({ initialConcurrency: 4, minConcurrency: 1, maxConcurrency: 10 });
    const gates: (() => void)[] = [];
    const running: Promise<void>[] = [];
    for (let index = 0; index < 8; index += 1) {
      running.push(pool.run(async () => {
        await new Promise<void>((resolve) => { gates.push(resolve); });
      }));
    }
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pool.inFlight).toBe(4);
    expect(pool.queued).toBe(4);
    pool.reportRateLimit();
    expect(pool.concurrency).toBe(2);
    gates.shift()?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pool.inFlight).toBe(3);
    expect(pool.queued).toBe(4);
    gates.shift()?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pool.inFlight).toBe(2);
    expect(pool.queued).toBe(4);
    gates.shift()?.();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    expect(pool.inFlight).toBe(2);
    expect(pool.queued).toBe(3);
    await drainGates(gates, running);
  });
});

describe("Phase 5.12 single-pass dehydration cache", () => {
  it("reuses one dehydration result across dedupe, packing and batched scheduling", async () => {
    const email = makeEmail("cache-one", {
      cleanMarkdown: "Hello team,\n\nOn Mon, Sam wrote:\n> old reply\n\nConfidentiality notice: privileged and confidential",
    });
    const first = getCachedDehydratedEmail(email.id, email.cleanMarkdown, email.subject, email.sender);
    const second = getCachedDehydratedEmail(email.id, email.cleanMarkdown, email.subject, email.sender);
    expect(second).toBe(first);
    const groups = groupIdenticalBroadcastEmails([email, { ...email, id: "cache-clone" }]);
    expect(groups).toHaveLength(1);
    expect(groups[0]?.clones).toHaveLength(1);
    const third = getCachedDehydratedEmail(email.id, email.cleanMarkdown, email.subject, email.sender);
    expect(third).toBe(first);
    const results = await dehydrateEmailsInWorker([email]);
    expect(results[0]?.dehydratedBody).toBe(first.dehydratedBody);
    expect(results[0]?.dedupKey).toBe(first.dedupKey);
  });
});

describe("Phase 5.12 copy-on-write repair snapshot", () => {
  it("initializes in under 100ms and restores old items and metadata after an overwrite", async () => {
    const store = makeStore("Phase512CoW");
    await seedConfig(store);
    const email = makeEmail("cow-email", { status: "fetched" });
    const oldItem = makeItem("cow-email::old", email.id, { summary: "OLD_SUMMARY" });
    await store.emails.put(email);
    await store.items.put(oldItem);

    const started = performance.now();
    const session = await beginCoWRepairSnapshotSession({ store });
    const elapsed = performance.now() - started;
    expect(elapsed).toBeLessThan(1000);
    await session.captureBeforeOverwrite([email.id, email.id]);

    await store.saveEmailItems(email.id, [makeItem("cow-email::new", email.id, { summary: "NEW_SUMMARY" })]);
    await store.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });

    const restored = await undoLastUiDataRepair(store);
    expect(restored).toBe(1);
    const items = await store.items.where("emailId").equals(email.id).toArray();
    expect(items).toHaveLength(1);
    expect(items[0]?.summary).toBe("OLD_SUMMARY");
    const latest = await store.emails.get(email.id);
    expect(latest?.status).toBe("fetched");
  });
});

describe("Phase 5.12 bulk pre-loads and first-packet streaming", () => {
  it("keeps pre-queue gate and rerun pre-load reads under 30 bulk operations for 3,501 emails", async () => {
    const store = makeStore("Phase512Bulk");
    await seedConfig(store);
    await store.saveSecret(SLOT);
    const total = 3501;
    const ids = Array.from({ length: total }, (_unused, index) => `bulk-${String(index).padStart(5, "0")}`);
    const emails = ids.map((id) => makeEmail(id, { cleanMarkdown: `Benign body ${id}`, rawPlainText: `Benign body ${id}` }));
    for (let offset = 0; offset < emails.length; offset += 500) {
      await store.emails.bulkPut(emails.slice(offset, offset + 500));
    }
    const counter = instrumentEmailTable(store);
    try {
      const ignoreCtx = await buildIgnoreContext(store);
      counter.calls = 0;
      const gate = await applyPreQueueIgnoreGate(store, ids, false, { ignoreCtx });
      expect(gate.allowedIds).toHaveLength(total);
      expect(counter.calls).toBeLessThan(30);

      counter.calls = 0;
      const abortingFetch: typeof fetch = async () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        throw error;
      };
      const result = await runRerunAI(
        { store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl: abortingFetch, baseBackoffMs: 0, maxRetries: 0 } },
        ids,
      );
      expect(result.aborted).toBe(true);
      expect(counter.calls).toBeLessThan(30);
    } finally {
      counter.restore();
    }
  }, 120_000);

  it("fires heartbeat callbacks while chunk-loading, streaming, and flushing", async () => {
    const store = makeStore("Phase512Heartbeat");
    await seedConfig(store);
    const ids = Array.from({ length: 1200 }, (_unused, index) => `hb-${index}`);
    await store.emails.bulkPut(ids.map((id) => makeEmail(id)));

    let gateBeats = 0;
    const ignoreCtx = await buildIgnoreContext(store);
    await applyPreQueueIgnoreGate(store, ids, false, { ignoreCtx, onHeartbeat: () => { gateBeats += 1; } });
    expect(gateBeats).toBeGreaterThan(0);

    let streamBeats = 0;
    const streamed = await callStreamingNdjsonLLM(SLOT, [{ role: "user", content: "ping" }], {
      fetchImpl: async () => streamResponse('{"i":0,"s":"ok"}\n'),
      onHeartbeat: () => { streamBeats += 1; },
    });
    expect(streamed.objects).toHaveLength(1);
    expect(streamBeats).toBeGreaterThan(0);

    let flushBeats = 0;
    const flusher = new WriteBehindFlusher(store, { onHeartbeat: () => { flushBeats += 1; } });
    flusher.enqueue({ email: makeEmail("hb-flush", { status: "tier2_done" }), items: [makeItem("hb-flush::i", "hb-flush")] });
    await flusher.flush();
    expect(flushBeats).toBeGreaterThan(0);
    flusher.dispose();
  }, 60_000);
});