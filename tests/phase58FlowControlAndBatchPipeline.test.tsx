import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  createCoreEngine,
  createDefaultConfig,
  MockAdapter,
  uiT,
  type CoreEngineAPI,
  type ExtractedItem,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import type { LLMClientOptions } from "../src/index";
import type { RawEmail } from "../src/types/adapter";
import {
  getDataRepairSnapshot,
  resetDataRepairState,
  resumeDataRepairJob,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import {
  configureRateGovernorForTests,
  getApiRateProfile,
  getRateGovernorSnapshot,
  resetRateGovernor,
  setApiRateProfile,
} from "../src/ui/services/llmRateGovernor";
import {
  runBackgroundAutoSyncIfIdle,
  stopActiveJob,
  store as runtimeStore,
} from "../src/ui/services/runtime";
import { createPipelineEngine } from "../src/ui/services/pipelineEngine";
import { bodyStore } from "../src/ui/services/emailBodyStore";
import { DataRepairSection } from "../src/ui/components/DataRepairSection";
import { UsageAndRerunSection } from "../src/ui/components/UsageAndRerunSection";
import { tokenActions } from "../src/ui/state/tokenStore";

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

const DAY = 24 * 60 * 60 * 1000;
const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox", subject: id,
    sender: "sender@example.test", receivedAt: Date.now() - 1_000,
    cleanMarkdown: `${id} routine project update body text`, rawPlainText: `${id} routine project update body text`,
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "fetched", syncBatchId: "batch-old", isIgnored: false, ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-old", receivedAt: Date.now() - 1_000,
    title: `T-${emailId}`, summary: `ORIGINAL-${emailId}`, reason: "Reason", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function completion(content: string, status = 200, headers: Record<string, string> = {}): Response {
  const ok = status >= 200 && status < 300;
  const body = ok
    ? JSON.stringify({ id: "cmp", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content } }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })
    : JSON.stringify({ error: { message: `status ${status}` } });
  return new Response(body, { status, headers: { "content-type": "application/json", ...headers } });
}

function parsePrompt(init?: RequestInit): { system: string; user: string } {
  const raw = typeof init?.body === "string" ? init.body : "";
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || !Array.isArray(parsed["messages"])) return { system: "", user: "" };
    let system = "";
    let user = "";
    for (const message of parsed["messages"]) {
      if (!isRecord(message)) continue;
      const role = message["role"];
      const content = typeof message["content"] === "string" ? message["content"] : "";
      if (role === "system") system += `${content}\n`;
      if (role === "user") user += `${content}\n`;
    }
    return { system, user };
  } catch {
    return { system: "", user: "" };
  }
}

function stage1Blocks(user: string): { id: string; receivedAt: number }[] {
  const out: { id: string; receivedAt: number }[] = [];
  const re = /=== \[EMAIL #\d+ \| email_id:\s*([^|\]\n]+) \| received_at:\s*([^|\]\n]+)/g;
  for (const match of user.matchAll(re)) {
    const id = match[1]?.trim() ?? "";
    const ts = Date.parse((match[2] ?? "").trim());
    if (id.length > 0 && Number.isFinite(ts)) out.push({ id, receivedAt: ts });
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

function repairingEngine(store: CleverInboxStore): CoreEngineAPI {
  return fakeEngine(async (ids) => {
    for (const id of ids) {
      await store.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { title: "Repaired", summary: `REPAIRED-${id}` })]);
      const email = await store.emails.get(id);
      if (email !== undefined) await store.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
    }
  });
}

let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase58-${dbCounter}`);
  openStores.push(store);
  return store;
}

async function seedStoreConfig(store: CleverInboxStore): Promise<RulesConfig> {
  const config = createDefaultConfig({ uiLocale: "en-US" });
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
  await runtimeStore.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
}

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 15)); });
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

function byTestId<T extends Element>(container: ParentNode, id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

async function waitUntil(predicate: () => boolean, timeoutMs = 4_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitUntil timed out");
    await new Promise<void>((resolve) => setTimeout(() => resolve(), 2));
  }
}

beforeEach(async () => {
  localStorage.clear();
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  resetRateGovernor();
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(2_000_000);
  await resetRuntimeStore();
  await bodyStore.bodies.clear();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  resetRateGovernor();
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(2_000_000);
  vi.unstubAllGlobals();
  for (const store of openStores.splice(0)) await store.delete();
});

describe("Phase 5.8 continuous marathon data repair and dual-stage micro-batching", () => {
  it("repairs 480 emails in one uninterrupted run across two passes (>160 calls, <120 per pass)", async () => {
    await seedSlots(runtimeStore);
    const now = Date.now();
    const total = 480;
    const highIds = new Set<string>();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < total; index += 1) {
      const id = `mar-${String(index).padStart(3, "0")}`;
      if (index % 10 < 7) highIds.add(id);
      const locked = index % 44 === 7;
      emails.push(makeEmail(id, { receivedAt: now - index * 60_000, status: locked ? "tier2_done" : "fetched" }));
      if (locked) items.push(makeItem(`${id}::old`, id, { ext: { user_locked: true } }));
    }
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);

    let requestCount = 0;
    const stage1Sizes: number[] = [];
    const stage2Sizes: number[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      requestCount += 1;
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const ids = stage1Blocks(user).map((block) => block.id);
        stage1Sizes.push(ids.length);
        const results = ids.map((id) => ({
          email_id: id, is_pure_spam: false,
          atomic_events: [{ temp_title: `T-${id}`, excerpt: `Excerpt ${id}`, importance_score: highIds.has(id) ? 9 : 2, matched_rule_id: null, link_keys: [] }],
        }));
        return completion(JSON.stringify({ results }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        stage2Sizes.push(keys.length);
        const results = keys.map((entry) => ({
          item_key: entry.itemKey, title: `Title ${entry.emailId}`, summary: `Summary for ${entry.emailId} routine update.`,
          reason: "Routine update", deadline: null, action_url: null, fields: {}, tags: [],
          topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null,
        }));
        return completion(JSON.stringify({ results }));
      }
      if (system.includes("Tier 1 catalog router")) {
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "T", excerpt: "E", importance_score: 2, matched_rule_id: null, link_keys: [] }] }));
      }
      if (system.includes("Tier 2 field extractor")) {
        return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [] }));
      }
      return completion("OK");
    }));

    const options = { mode: "full_reclean" as const, scope: { range: "all" as const, overwriteManualLocks: true }, bypassSoftCap: true, locale: "en-US" as const };
    const first = await runDataRepairJob(options);
    const firstPassRequests = requestCount;
    expect(first.auditedCount).toBe(total);
    expect(first.repairedCount).toBe(total);
    expect(first.failedCount).toBe(0);
    expect(first.paused).toBe(false);
    expect(first.cancelled).toBe(false);
    expect(first.running).toBe(false);

    const second = await runDataRepairJob(options);
    const totalRequests = requestCount;
    expect(second.auditedCount).toBe(total);
    expect(second.repairedCount).toBe(total);
    expect(second.failedCount).toBe(0);
    expect(second.paused).toBe(false);

    expect(firstPassRequests).toBeLessThan(120);
    expect(totalRequests).toBeGreaterThan(160);
    expect((total * 2 - firstPassRequests) / (total * 2)).toBeGreaterThan(0.75);
    expect(stage1Sizes.length).toBeGreaterThan(0);
    expect(stage2Sizes.length).toBeGreaterThan(0);
    const done = await runtimeStore.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(done.length).toBe(total);
  }, 240_000);
});

describe("Phase 5.8 newest-first decoupled initial sync with mid-run resume", () => {
  it("streams newest windows first, keeps the 24-email hot window done, and resumes without duplicate calls", async () => {
    const store = makeStore();
    await seedStoreConfig(store);
    await seedSlots(store);
    const total = 210;
    const now = Date.now();
    const raws: RawEmail[] = [];
    for (let index = 0; index < total; index += 1) {
      const id = `sync-${String(index).padStart(3, "0")}`;
      const receivedAt = now - Math.round(DAY * (1 + (179 * index) / (total - 1)));
      const body = `Routine project update number ${index}. Everything is on track and no action is needed today.`;
      raws.push({
        id, platformMessageId: id, headerMessageId: `<${id}@test.local>`, accountId: "acc_sync", accountName: "Sync",
        folderName: "Inbox", folderType: "inbox", subject: `Update ${index}`, sender: "updates@test.local", receivedAt,
        htmlBody: `<p>${body}</p>`, textBody: body, inlineImageCount: 0, largeImages: [], attachments: [],
      });
    }
    const shuffled = [...raws].sort((left, right) => (left.receivedAt % 7) - (right.receivedAt % 7));
    const adapter = new MockAdapter(shuffled);
    const expectedNewest = raws.map((raw) => raw.receivedAt).sort((a, b) => b - a);

    let controller = new AbortController();
    const llmOptions: LLMClientOptions = { baseBackoffMs: 0, maxRetries: 0 };
    Object.defineProperty(llmOptions, "signal", { enumerable: true, configurable: true, get: () => controller.signal });
    let requestCount = 0;
    const stage1Calls: string[][] = [];
    let firstCallTimestamps: number[] = [];
    llmOptions.fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      requestCount += 1;
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const blocks = stage1Blocks(user);
        if (firstCallTimestamps.length === 0) firstCallTimestamps = blocks.map((block) => block.receivedAt);
        const ids = blocks.map((block) => block.id);
        stage1Calls.push(ids);
        const results = ids.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: `E-${id}`, importance_score: 3, matched_rule_id: null, link_keys: [] }] }));
        return completion(JSON.stringify({ results }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        return completion(JSON.stringify({ results: keys.map((entry) => ({ item_key: entry.itemKey, title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [] })) }));
      }
      if (system.includes("Tier 1 catalog router")) return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "T", excerpt: "E", importance_score: 3, matched_rule_id: null, link_keys: [] }] }));
      return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [] }));
    };
    const rawEngine = createCoreEngine({ store, adapter, llmOptions, initialLocale: "en-US" });
    const pipeline = createPipelineEngine({ rawEngine, store, adapter, locale: "en-US" });

    let hotWindowChecked = false;
    let hotWindowDoneRequests = 0;
    let abortRequested = false;
    const tier2AfterAbort = new Set<string>();

    try {
      await pipeline.syncNew({
        onProgress: (event) => {
          if (!abortRequested && event.phase === "done" && event.completed >= 50) {
            abortRequested = true;
            controller.abort();
          }
        },
        onWindowCompleted: async (ids) => {
          if (hotWindowChecked) return;
          hotWindowChecked = true;
          hotWindowDoneRequests = requestCount;
          expect(ids.length).toBe(24);
          for (const id of ids) {
            const email = await store.emails.get(id);
            expect(email?.status).toBe("tier2_done");
            const saved = await store.items.where("emailId").equals(id).toArray();
            expect(saved.length).toBeGreaterThan(0);
          }
          const doneAll = await store.emails.filter((email) => email.status === "tier2_done").toArray();
          expect(doneAll.length).toBe(24);
        },
      });
    } catch {
      /* abort surfaces as a rejected sync */
    }

    expect(hotWindowChecked).toBe(true);
    expect(abortRequested).toBe(true);
    const requestsAfterAbort = requestCount;
    expect(hotWindowDoneRequests).toBeLessThan(requestsAfterAbort);
    expect(firstCallTimestamps.length).toBeGreaterThan(0);
    expect(firstCallTimestamps).toEqual(expectedNewest.slice(0, firstCallTimestamps.length));
    for (let index = 1; index < firstCallTimestamps.length; index += 1) {
      expect(firstCallTimestamps[index]).toBeLessThan(firstCallTimestamps[index - 1] ?? 0);
    }

    const doneAfterAbort = await store.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(doneAfterAbort.length).toBeGreaterThanOrEqual(50);
    for (const email of doneAfterAbort) tier2AfterAbort.add(email.id);

    controller = new AbortController();
    const resumeStartIndex = stage1Calls.length;
    try {
      await pipeline.syncNew({});
    } catch {
      /* resume should normally succeed */
    }
    const resumeCalls = stage1Calls.slice(resumeStartIndex);
    const resent = new Set<string>();
    for (const ids of resumeCalls) for (const id of ids) resent.add(id);
    for (const id of tier2AfterAbort) expect(resent.has(id)).toBe(false);

    const finalDone = await store.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(finalDone.length).toBe(210);
    expect(requestsAfterAbort).toBeGreaterThan(0);
  }, 180_000);
});

describe("Phase 5.8 HTTP 429 wave, AIMD concurrency and zero-loss completion", () => {
  it("absorbs 8 consecutive 429s, cools down, halves then recovers concurrency, and finishes 205/205", async () => {
    configureRateGovernorForTests({ pacingMsOverride: 1, defaultBackoffScheduleMs: [15, 25, 40], circuitBreakerEpochs: 50 });
    await seedSlots(runtimeStore);
    const total = 205;
    const now = Date.now();
    const emails: StoredEmail[] = [];
    for (let index = 0; index < total; index += 1) {
      emails.push(makeEmail(`run-${String(index).padStart(3, "0")}`, { receivedAt: now - index * 30_000, status: "fetched" }));
    }
    await runtimeStore.emails.bulkPut(emails);

    let served = 0;
    let injected = 0;
    const samples: { coolingDown: boolean; concurrency: number }[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const { system, user } = parsePrompt(init);
      const wants429 = served >= 10 && injected < 8;
      if (wants429) {
        injected += 1;
        const withHeader = injected % 2 === 0;
        setTimeout(() => {
          const snapshot = getRateGovernorSnapshot();
          samples.push({ coolingDown: snapshot.coolingDown, concurrency: snapshot.currentConcurrency });
        }, 0);
        return completion("{}", 429, withHeader ? { "Retry-After": "0.03" } : {});
      }
      served += 1;
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const ids = stage1Blocks(user).map((block) => block.id);
        return completion(JSON.stringify({ results: ids.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: `E-${id}`, importance_score: 3, matched_rule_id: null, link_keys: [] }] })) }));
      }
      return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [] }));
    }));

    const progress = await runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, bypassSoftCap: true, locale: "en-US" });
    await new Promise<void>((resolve) => setTimeout(() => resolve(), 40));

    expect(injected).toBe(8);
    expect(progress.auditedCount).toBe(205);
    expect(progress.repairedCount).toBe(205);
    expect(progress.failedCount).toBe(0);
    expect(progress.paused).toBe(false);
    expect(progress.cancelled).toBe(false);
    const cooled = samples.filter((sample) => sample.coolingDown);
    expect(cooled.length).toBeGreaterThan(0);
    expect(Math.min(...samples.map((sample) => sample.concurrency))).toBeGreaterThanOrEqual(4);
    expect(Math.min(...samples.map((sample) => sample.concurrency))).toBeLessThan(12);
    const finalSnapshot = getRateGovernorSnapshot();
    expect(finalSnapshot.currentConcurrency).toBeGreaterThanOrEqual(2);
    expect(await runtimeStore.getRepairCheckpoint()).toBeUndefined();
    const done = await runtimeStore.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(done.length).toBe(205);
  }, 180_000);
});

describe("Phase 5.8 in-flight user pause retention and paused UI", () => {
  it("pauses with exactly 3 in-flight workers, retains 36 emails losslessly, and resumes to 36/36", async () => {
    const store = makeStore();
    await seedStoreConfig(store);
    const total = 36;
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < total; index += 1) {
      const id = `pause-${String(index).padStart(2, "0")}`;
      emails.push(makeEmail(id, { receivedAt: now - index * 60_000, status: "tier2_done" }));
      items.push(makeItem(`${id}::orig`, id, { summary: `ORIGINAL-${id}` }));
    }
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    let started = 0;
    let blocked = 0;
    let stopTriggered = false;
    const inFlightIds: string[] = [];
    let releaseGate: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { releaseGate = resolve; });

    const engine = fakeEngine(async (ids) => {
      for (const id of ids) {
        started += 1;
        const ordinal = started;
        if (ordinal <= 12) {
          await store.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { summary: `REPAIRED-${id}` })]);
          const email = await store.emails.get(id);
          if (email !== undefined) await store.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
          continue;
        }
        blocked += 1;
        inFlightIds.push(id);
        if (blocked === 3 && !stopTriggered) {
          stopTriggered = true;
          queueMicrotask(() => { stopDataRepairJob(); releaseGate(); });
        }
        await gate;
        await store.saveEmailItems(id, [makeItem(`${id}::degraded`, id, { summary: `DEGRADED-${id}` })]);
        const degradedEmail = await store.emails.get(id);
        if (degradedEmail !== undefined) await store.emails.put({ ...degradedEmail, status: "fetched" });
      }
    });

    const progress = await runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, store, engine, concurrency: 3, locale: "en-US" });
    expect(progress.paused).toBe(true);
    expect(progress.pauseReason).toBe("user_paused");
    expect(progress.failedCount).toBe(0);
    expect(progress.auditedCount).toBe(12);
    expect(progress.repairedCount).toBe(12);
    expect(inFlightIds.length).toBe(3);
    for (const id of inFlightIds) {
      const saved = await store.items.where("emailId").equals(id).toArray();
      expect(saved[0]?.summary).toBe(`ORIGINAL-${id}`);
    }
    const checkpoint = await store.getRepairCheckpoint();
    expect(checkpoint).toBeDefined();
    if (checkpoint === undefined) return;
    expect(checkpoint.completedEmailIds.length).toBe(12);
    expect(checkpoint.pendingEmailIds.length).toBe(24);
    expect(checkpoint.completedEmailIds.length + checkpoint.pendingEmailIds.length).toBe(36);
    expect(checkpoint.failedEmailIds.length).toBe(0);

    await runtimeStore.putRepairCheckpoint({ ...checkpoint });
    const view = await render(<DataRepairSection locale="zh-CN" emails={[]} items={[]} rules={[]} />);
    await flush(12);
    const rangeAll = byTestId<HTMLButtonElement>(view.container, "repair-range-all");
    expect(rangeAll).not.toBeNull();
    expect(rangeAll?.getAttribute("aria-pressed")).toBe("true");
    expect(rangeAll?.className.includes("ci-seg-btn-active")).toBe(true);
    expect(view.container.textContent ?? "").not.toContain("此范围内没有候选邮件。");
    await unmount(view);

    const resumed = await resumeDataRepairJob({ store, engine: repairingEngine(store), concurrency: 3, locale: "en-US" });
    expect(resumed.repairedCount).toBe(36);
    expect(resumed.auditedCount).toBe(36);
    expect(await store.getRepairCheckpoint()).toBeUndefined();
    const allDone = await store.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(allDone.length).toBe(36);
  }, 90_000);
});

describe("Phase 5.8 anti-collateral split fallback, fatal auth pause, background yield and rate UI", () => {
  it("splits a stage 2 micro-batch and retries only the missing item", async () => {
    const store = makeStore();
    await seedStoreConfig(store);
    await store.saveSecret({ ...SLOT_BASE, slot: "tier1", model: "tier1-model" });
    await store.saveSecret({ ...SLOT_BASE, slot: "tier2", model: "tier2-model" });
    const now = Date.now();
    const ids = ["split-0", "split-1", "split-2", "split-3", "split-4"];
    await store.emails.bulkPut(ids.map((id, index) => makeEmail(id, { receivedAt: now - index * 60_000, status: "fetched" })));

    const missingEmailId = "split-2";
    const batchRequests: string[][] = [];
    let singleRetries = 0;
    const fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Blocks(user).map((block) => block.id);
        return completion(JSON.stringify({ results: batchIds.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: `E-${id}`, importance_score: 9, matched_rule_id: null, link_keys: [] }] })) }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        batchRequests.push(keys.map((entry) => entry.itemKey));
        const results = keys.filter((entry) => entry.emailId !== missingEmailId).map((entry) => ({
          item_key: entry.itemKey, title: "T", summary: `BATCH-${entry.emailId}`, reason: "R", deadline: null, action_url: null, fields: {}, tags: [],
        }));
        return completion(JSON.stringify({ results }));
      }
      if (system.includes("Tier 2 field extractor")) {
        singleRetries += 1;
        return completion(JSON.stringify({ title: "T", summary: "SINGLE", reason: "R", deadline: null, action_url: null, fields: {}, tags: [] }));
      }
      return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [] }));
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI(ids);

    expect(batchRequests.length).toBe(1);
    expect(batchRequests[0]?.length).toBe(5);
    expect(singleRetries).toBe(1);
    for (const id of ids) {
      const email = await store.emails.get(id);
      expect(email?.status).toBe("tier2_done");
      const saved = await store.items.where("emailId").equals(id).toArray();
      expect(saved[0]?.summary).toBe(id === missingEmailId ? "SINGLE" : `BATCH-${id}`);
    }
  }, 60_000);

  it("pauses immediately on HTTP 401 without retries and shows an auth error", async () => {
    await seedSlots(runtimeStore);
    const total = 24;
    const now = Date.now();
    await runtimeStore.emails.bulkPut(Array.from({ length: total }, (_value, index) => makeEmail(`auth-${String(index).padStart(2, "0")}`, { receivedAt: now - index * 60_000, status: "fetched" })));
    let requests = 0;
    vi.stubGlobal("fetch", vi.fn(async (): Promise<Response> => {
      requests += 1;
      return completion("{}", 401);
    }));

    const progress = await runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, bypassSoftCap: true, locale: "zh-CN" });
    expect(requests).toBe(1);
    expect(progress.paused).toBe(true);
    expect(progress.pauseReason).toBe("fatal_error");
    expect(progress.failedCount).toBe(0);
    expect(progress.errorMessage).not.toBeNull();
    const checkpoint = await runtimeStore.getRepairCheckpoint();
    expect(checkpoint?.pendingEmailIds.length).toBe(total);
    expect(checkpoint?.pauseReason).toBe("fatal_error");

    const emails = await runtimeStore.emails.toArray();
    const items = await runtimeStore.items.toArray();
    const config = await runtimeStore.getConfig("zh-CN");
    const view = await render(<DataRepairSection locale="zh-CN" emails={emails} items={items} rules={config.rules} />);
    await flush(12);
    const error = byTestId(view.container, "data-repair-error");
    expect(error?.textContent ?? "").toContain(uiT("zh-CN", "data.repairFatalAuth"));
    expect(view.container.textContent ?? "").not.toContain("已提前停止");
    expect(view.container.textContent ?? "").not.toContain("Stopped early");
  }, 60_000);

  it("yields background auto-sync while a data repair job is active", async () => {
    await seedSlots(runtimeStore);
    const now = Date.now();
    await runtimeStore.emails.bulkPut([0, 1, 2, 3, 4].map((index) => makeEmail(`bg-${index}`, { receivedAt: now - index * 60_000, status: "fetched" })));
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    let entered = false;
    const engine = fakeEngine(async (ids) => {
      if (!entered) { entered = true; await gate; }
      for (const id of ids) {
        await runtimeStore.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { summary: `REPAIRED-${id}` })]);
        const email = await runtimeStore.emails.get(id);
        if (email !== undefined) await runtimeStore.emails.put({ ...email, status: "tier2_done" });
      }
    });
    const job = runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, engine, bypassSoftCap: true, locale: "en-US" });
    await waitUntil(() => entered && getDataRepairSnapshot().running);
    const blocked = await runBackgroundAutoSyncIfIdle();
    expect(blocked).toBe(false);
    release();
    const progress = await job;
    expect(progress.repairedCount).toBe(5);
    expect(progress.cancelled).toBe(false);
  }, 60_000);

  it("switches API rate profiles and shows the default-checked bypass plus soft-cap pause copy", async () => {
    const usageView = await render(<UsageAndRerunSection locale="en-US" mode="usage" />);
    await flush(6);
    const balanced = byTestId<HTMLButtonElement>(usageView.container, "rate-profile-balanced");
    await act(async () => { balanced?.click(); });
    await flush(4);
    expect(getApiRateProfile()).toBe("balanced");
    expect(byTestId(usageView.container, "rate-profile-balanced")?.getAttribute("aria-pressed")).toBe("true");
    const turbo = byTestId<HTMLButtonElement>(usageView.container, "rate-profile-turbo");
    await act(async () => { turbo?.click(); });
    await flush(4);
    expect(getApiRateProfile()).toBe("turbo");
    const steady = byTestId<HTMLButtonElement>(usageView.container, "rate-profile-steady");
    await act(async () => { steady?.click(); });
    await flush(4);
    expect(getApiRateProfile()).toBe("steady");
    await unmount(usageView);
    setApiRateProfile("steady");

    const config = await runtimeStore.getConfig("en-US");
    const emptyView = await render(<DataRepairSection locale="zh-CN" emails={[]} items={[]} rules={config.rules} />);
    await flush(8);
    const checkbox = byTestId<HTMLInputElement>(emptyView.container, "repair-bypass-soft-cap-checkbox");
    expect(checkbox?.checked).toBe(true);
    await unmount(emptyView);

    tokenActions.setDailySoftCap(1000);
    tokenActions.recordTokens(5000);
    await runtimeStore.emails.bulkPut([makeEmail("cap-0"), makeEmail("cap-1")]);
    const paused = await runDataRepairJob({ mode: "smart_layered_audit", scope: { range: "all" }, bypassSoftCap: false, locale: "zh-CN" });
    expect(paused.paused).toBe(true);
    expect(paused.pauseReason).toBe("soft_cap");
    expect(paused.stoppedBySoftCap).toBe(true);

    const emails = await runtimeStore.emails.toArray();
    const items = await runtimeStore.items.toArray();
    const view = await render(<DataRepairSection locale="zh-CN" emails={emails} items={items} rules={config.rules} />);
    await flush(12);
    expect(view.container.textContent ?? "").toContain("已达今日用量提醒上限而暂停");
    expect(byTestId(view.container, "data-repair-error")).toBeNull();
  }, 60_000);
});
