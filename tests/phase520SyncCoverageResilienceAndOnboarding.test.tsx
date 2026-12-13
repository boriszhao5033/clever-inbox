import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  THUNDERBIRD_WEBEXT_TIMEOUTS,
  ThunderbirdAdapter,
  computeUncoveredSyncWindows,
  createCoreEngine,
  createDefaultConfig,
  raceWebExtCall,
  uiT,
  type ExtractedItem,
  type MailAccountInfo,
  type MailAdapter,
  type RawEmail,
  type StoredEmail,
  type TbMimePart,
  type TbMessageHeader,
  type ThunderbirdMessenger,
} from "../src/index";
import {
  FETCH_MICRO_BATCH_INTERVAL_MS,
  FETCH_MICRO_BATCH_SIZE,
  GLOBAL_PREFETCH_CONCURRENCY,
  PER_ACCOUNT_PREFETCH_CONCURRENCY,
  createPipelineEngine,
} from "../src/ui/services/pipelineEngine";
import { WindowedAdapter } from "../src/ui/services/windowedAdapter";
import {
  engine as runtimeEngine,
  forceReprocessEmails,
  store as runtimeStore,
  stopActiveJob,
  windowedAdapter,
} from "../src/ui/services/runtime";
import {
  resetDataRepairState,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import { executeLocalCleanup } from "../src/ui/services/localCleanupEngine";
import { clearEmailBodyExts } from "../src/ui/services/emailBodyStore";
import {
  configureRateGovernorForTests,
  resetRateGovernor,
} from "../src/ui/services/llmRateGovernor";
import { selectActiveRadarCards } from "../src/ui/services/radarSelector";
import {
  flushOverridePersistence,
  getEmailOverride,
  mergeEmailItemsWithOverride,
  replaceAllOverrides,
} from "../src/ui/state/manualOverrideStore";
import { refreshWorkspaceLiveStore } from "../src/ui/state/workspaceLiveStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";
import { OnboardingStepOrganize } from "../src/ui/components/OnboardingStepOrganize";
import { SyncScopeModal } from "../src/ui/components/SyncScopeModal";
import {
  HomePage,
  UNSYNCED_ACCOUNT_DISMISSED_KEY,
  getDismissedUnsyncedAccountIds,
} from "../src/ui/pages/HomePage";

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

const DAY = 86_400_000;
const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };
const openStores: CleverInboxStore[] = [];
let dbCounter = 0;

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

interface PromptParts { system: string; user: string; }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parsePrompt(init?: RequestInit): PromptParts {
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
      if (role === "system") system += content + "\n";
      if (role === "user") user += content + "\n";
    }
    return { system, user };
  } catch {
    return { system: "", user: "" };
  }
}

function completion(content: string): Response {
  const body = JSON.stringify({
    id: "cmp",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content } }],
    usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
  });
  return new Response(body, { status: 200, headers: { "content-type": "application/json" } });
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

function stage2Keys(user: string): Array<{ itemKey: string; emailId: string }> {
  const out: Array<{ itemKey: string; emailId: string }> = [];
  const re = /=== \[ITEM #\d+ \| item_key:\s*([^|\]\n]+) \| email_id:\s*([^|\]\n]+)/g;
  for (const match of user.matchAll(re)) {
    const itemKey = match[1]?.trim() ?? "";
    const emailId = match[2]?.trim() ?? "";
    if (itemKey.length > 0) out.push({ itemKey, emailId });
  }
  return out;
}

const genericStage1Event = {
  temp_title: "Routine update",
  excerpt: "Routine project update",
  importance_score: 9,
  matched_rule_id: null,
  link_keys: [] as string[],
  needs_deep_extraction: true,
};

function makeBatchLlm(summaryFor: (emailId: string) => string): typeof fetch {
  return async (_input, init) => {
    const { system, user } = parsePrompt(init);
    if (system.includes("[STAGE1_MICRO_BATCH]")) {
      const ids = stage1Ids(user);
      return completion(JSON.stringify({
        results: ids.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [genericStage1Event] })),
      }));
    }
    if (system.includes("[STAGE2_MICRO_BATCH]")) {
      const keys = stage2Keys(user);
      return completion(JSON.stringify({
        results: keys.map((entry) => ({
          item_key: entry.itemKey,
          title: "Routine update",
          summary: summaryFor(entry.emailId),
          reason: "Routine update",
          deadline: null,
          action_url: null,
          fields: {},
          tags: [] as string[],
          topic_key: null,
          chain_title: null,
          canonical_stage: null,
          status_label: null,
          residual_note: null,
        })),
      }));
    }
    if (system.includes("Tier 1 catalog router")) {
      return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [genericStage1Event] }));
    }
    return completion(JSON.stringify({
      title: "Routine update",
      summary: summaryFor(""),
      reason: "Routine update",
      deadline: null,
      action_url: null,
      fields: {},
      tags: [] as string[],
      topic_key: null,
      chain_title: null,
      canonical_stage: null,
      status_label: null,
      residual_note: null,
    }));
  };
}
function wrapCountingAdapter(inner: MailAdapter): { adapter: MailAdapter; peak: () => number } {
  let inFlight = 0;
  let peak = 0;
  const adapter: MailAdapter = {
    listNew: (cursors, limitPerAccount) => inner.listNew(cursors, limitPerAccount),
    getRaw: async (messageId) => {
      inFlight += 1;
      if (inFlight > peak) peak = inFlight;
      try {
        return await inner.getRaw(messageId);
      } finally {
        inFlight -= 1;
      }
    },
    openInClient: (messageId) => inner.openInClient(messageId),
    listAccounts: async () => (inner.listAccounts === undefined ? [] : inner.listAccounts()),
  };
  return { adapter, peak: () => peak };
}

function makeStore(name: string): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(name + "-" + dbCounter);
  openStores.push(store);
  return store;
}

async function seedEngine(store: CleverInboxStore): Promise<void> {
  const base = createDefaultConfig({ uiLocale: "en-US" });
  await store.config.put({ key: "active", config: base, updatedAt: Date.now() });
  await store.saveSecret({ ...SLOT_BASE, slot: "tier1", model: "tier1-model" });
  await store.saveSecret({ ...SLOT_BASE, slot: "tier2", model: "tier2-model" });
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((resolve) => { setTimeout(() => resolve(), ms); });
}

function inboxFolder(): { id: string; name: string; type: string } {
  return { id: "folder-acc", name: "Inbox", type: "inbox" };
}

function makeHeader(numericId: number, accountId: string, receivedAt: number, subject: string): TbMessageHeader {
  return {
    id: numericId,
    headerMessageId: "<m" + numericId + "@test.local>",
    author: "sender" + numericId + "@test.local",
    subject,
    date: receivedAt,
    folder: { id: "folder-acc", name: "Inbox", type: "inbox", accountId },
  };
}

interface Scenario1Harness {
  messenger: ThunderbirdMessenger;
  recovered: Set<number>;
  getFullCalls: number[];
}

function makeScenario1Messenger(total: number, hung: ReadonlySet<number>): Scenario1Harness {
  const recovered = new Set<number>();
  const getFullCalls: number[] = [];
  const baseReceived = Date.now() - 10 * 60_000;
  const headers = new Map<number, TbMessageHeader>();
  for (let numericId = 1; numericId <= total; numericId += 1) {
    headers.set(numericId, makeHeader(numericId, "acc80", baseReceived - numericId * 60_000, "Message " + numericId));
  }
  const messenger: ThunderbirdMessenger = {
    accounts: { list: async () => [{ id: "acc80", name: "Account 80", folders: [inboxFolder()] }] },
    messages: {
      list: async () => ({ messages: Array.from(headers.values()) }),
      continueList: async () => null,
      get: async (messageId) => headers.get(messageId) ?? null,
      getFull: async (messageId) => {
        getFullCalls.push(messageId);
        if (hung.has(messageId) && !recovered.has(messageId)) {
          return new Promise<TbMimePart | null>(() => undefined);
        }
        const text = recovered.has(messageId)
          ? "RECOVERED BODY for message " + messageId + ". Restored full content."
          : "Full body for message " + messageId + ". Routine project update.";
        await sleep(4);
        return { contentType: "text/plain", body: text };
      },
    },
    messageDisplay: { open: async () => true },
  };
  return { messenger, recovered, getFullCalls };
}

function emailByPlatform(emails: readonly StoredEmail[], numericId: number): StoredEmail | undefined {
  return emails.find((email) => email.platformMessageId === String(numericId));
}

function firstButton(view: View, text: string): HTMLButtonElement | undefined {
  return Array.from(view.container.querySelectorAll<HTMLButtonElement>("button"))
    .find((button) => button.textContent?.includes(text) === true);
}

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await sleep(20); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view: View = { container, root };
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

async function resetRuntime(): Promise<void> {
  await Promise.all([
    runtimeStore.emails.clear(),
    runtimeStore.items.clear(),
    runtimeStore.reports.clear(),
    runtimeStore.config.clear(),
    runtimeStore.config_history.clear(),
    runtimeStore.secrets.clear(),
    runtimeStore.named_keys.clear(),
    runtimeStore.named_secrets.clear(),
    runtimeStore.slot_bindings.clear(),
    runtimeStore.tombstones.clear(),
    runtimeStore.sync_rewinds.clear(),
    runtimeStore.prompt_policies.clear(),
    runtimeStore.checkpoints.clear(),
    runtimeStore.chat_deltas.clear(),
    runtimeStore.chat_delta_chunks.clear(),
    runtimeStore.event_chains.clear(),
    runtimeStore.event_nodes.clear(),
    runtimeStore.event_chain_suppressions.clear(),
    runtimeStore.email_translations.clear(),
    runtimeStore.repair_checkpoints.clear(),
    runtimeStore.cleanup_recycle_snapshots.clear(),
    runtimeStore.cleanup_recycle_chunks.clear(),
    runtimeStore.chat_sessions.clear(),
    runtimeStore.tracked_projects.clear(),
    runtimeStore.manual_overrides.clear(),
    runtimeStore.sync_coverage.clear(),
  ]);
  await clearEmailBodyExts();
  await runtimeStore.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
}

beforeEach(async () => {
  localStorage.clear();
  uiActions.setActivePage("home");
  uiActions.closeSyncScopeModal();
  uiActions.setViewportContext({ selected_email_id: null, active_account: null });
  replaceAllOverrides({});
  await flushOverridePersistence();
  resetDataRepairState();
  configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [0, 0], maxRateLimitRetries: 3 });
  await resetRuntime();
  await refreshWorkspaceLiveStore();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already gone */ }
  }
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  stopDataRepairJob();
  resetDataRepairState();
  stopActiveJob();
  resetRateGovernor();
  replaceAllOverrides({});
  await flushOverridePersistence();
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
  localStorage.clear();
});
describe("Phase 5.20 sync constants and streaming micro-batch resilience", () => {
  it("exposes the frozen production timeout and concurrency constants", () => {
    expect(THUNDERBIRD_WEBEXT_TIMEOUTS).toEqual({ queryListMs: 10_000, getHeaderMs: 5_000, listPartsMs: 4_000, getFullMs: 10_000 });
    expect(PER_ACCOUNT_PREFETCH_CONCURRENCY).toBe(5);
    expect(GLOBAL_PREFETCH_CONCURRENCY).toBe(8);
    expect(FETCH_MICRO_BATCH_SIZE).toBe(12);
    expect(FETCH_MICRO_BATCH_INTERVAL_MS).toBe(350);
  });

  it("never deadlocks at 24, keeps getFull concurrency under 5, flushes incrementally and upgrades hung mail on the next sync", async () => {
    const total = 80;
    const hung = new Set<number>([25, 47]);
    const store = makeStore("Phase520Resilience");
    await seedEngine(store);
    const harness = makeScenario1Messenger(total, hung);
    const adapter = new ThunderbirdAdapter({
      messenger: harness.messenger,
      timeouts: { getFullMs: 80, queryListMs: 500, getHeaderMs: 500, listPartsMs: 500 },
    });
    const counted = wrapCountingAdapter(adapter);
    const fetchImpl = makeBatchLlm((emailId) => "Routine update summary for " + emailId);
    const rawEngine = createCoreEngine({ store, adapter: counted.adapter, initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    const pipeline = createPipelineEngine({ rawEngine, store, adapter: counted.adapter, locale: "en-US" });

    const samples: number[] = [];
    let finished = false;
    const run = pipeline.syncNew({}).finally(() => { finished = true; });
    const deadline = Date.now() + 30_000;
    while (!finished && Date.now() < deadline) {
      samples.push(await store.emails.count());
      await sleep(2);
    }
    const firstResult = await run;
    samples.push(await store.emails.count());

    expect(firstResult.aborted).not.toBe(true);
    expect(counted.peak()).toBeLessThanOrEqual(5);
    expect(samples.some((count) => count > 0 && count < total)).toBe(true);

    const afterFirst = await store.emails.toArray();
    expect(afterFirst).toHaveLength(total);
    const degraded = afterFirst.filter((email) => email.needsBodyRefetch === true);
    expect(degraded).toHaveLength(2);
    const done = afterFirst.filter((email) => email.status === "tier2_done");
    expect(done).toHaveLength(total - 2);
    for (const numericId of [25, 47]) {
      const email = emailByPlatform(afterFirst, numericId);
      expect(email).toBeDefined();
      expect(email?.needsBodyRefetch).toBe(true);
    }
    expect(await store.items.where("emailId").anyOf(degraded.map((email) => email.id)).count()).toBeGreaterThanOrEqual(2);

    harness.recovered.add(25);
    harness.recovered.add(47);
    const secondResult = await pipeline.syncNew({});
    expect(secondResult.aborted).not.toBe(true);

    const afterSecond = await store.emails.toArray();
    for (const numericId of [25, 47]) {
      const email = emailByPlatform(afterSecond, numericId);
      expect(email).toBeDefined();
      expect(email?.needsBodyRefetch).toBeFalsy();
      expect(email?.status).toBe("tier2_done");
      const body = (email?.rawPlainText ?? "") + "\n" + (email?.cleanMarkdown ?? "");
      expect(body).toContain("RECOVERED");
      const items = await store.items.where("emailId").equals(email?.id ?? "").toArray();
      expect(items.length).toBeGreaterThan(0);
    }
  }, 90_000);

  it("aborts a permanently hung getFull in under 100ms via AbortController", async () => {
    const rawAbort = new AbortController();
    let rawStarted = false;
    const rawPending = raceWebExtCall<never>(
      () => { rawStarted = true; return new Promise<never>(() => undefined); },
      60_000,
      rawAbort.signal,
      "messages.getFull",
    );
    const rawSpinner = Date.now() + 2_000;
    while (!rawStarted && Date.now() < rawSpinner) await sleep(2);
    const rawStart = performance.now();
    rawAbort.abort();
    await expect(rawPending).rejects.toMatchObject({ name: "AbortError" });
    expect(performance.now() - rawStart).toBeLessThan(100);

    const controller = new AbortController();
    let getFullStarted = false;
    const messenger: ThunderbirdMessenger = {
      accounts: { list: async () => [{ id: "acc-hang", name: "Hang", folders: [inboxFolder()] }] },
      messages: {
        list: async () => ({ messages: [makeHeader(1, "acc-hang", Date.now() - 60_000, "Hang")] }),
        continueList: async () => null,
        get: async () => makeHeader(1, "acc-hang", Date.now() - 60_000, "Hang"),
        getFull: async () => {
          getFullStarted = true;
          return new Promise<TbMimePart | null>(() => undefined);
        },
      },
      messageDisplay: { open: async () => true },
    };
    const adapter = new ThunderbirdAdapter({
      messenger,
      getAbortSignal: () => controller.signal,
      timeouts: { getFullMs: 60_000, queryListMs: 500, getHeaderMs: 500, listPartsMs: 500 },
    });
    const pending = adapter.getRaw("1");
    const spinner = Date.now() + 2_000;
    while (!getFullStarted && Date.now() < spinner) await sleep(2);
    expect(getFullStarted).toBe(true);
    const start = performance.now();
    controller.abort();
    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(performance.now() - start).toBeLessThan(100);
  }, 20_000);
});
interface CoverageHarness {
  messenger: ThunderbirdMessenger;
  queryCalls: Array<{ from: number; to: number }>;
  getFullCalls: number[];
}

function makeCoverageMessenger(entries: ReadonlyArray<{ numericId: number; receivedAt: number }>): CoverageHarness {
  const queryCalls: Array<{ from: number; to: number }> = [];
  const getFullCalls: number[] = [];
  const headers = new Map<number, TbMessageHeader>();
  for (const entry of entries) {
    headers.set(entry.numericId, makeHeader(entry.numericId, "acc2", entry.receivedAt, "Coverage " + entry.numericId));
  }
  const messenger: ThunderbirdMessenger = {
    accounts: { list: async () => [{ id: "acc2", name: "Coverage", folders: [inboxFolder()] }] },
    messages: {
      query: async (queryInfo) => {
        const from = queryInfo.fromDate?.getTime() ?? 0;
        const to = queryInfo.toDate?.getTime() ?? Number.MAX_SAFE_INTEGER;
        queryCalls.push({ from, to });
        const messages = Array.from(headers.values()).filter((header) => {
          const date = header.date instanceof Date ? header.date.getTime() : typeof header.date === "number" ? header.date : 0;
          return date >= from && date <= to;
        });
        return { messages };
      },
      list: async () => ({ messages: [] }),
      continueList: async () => null,
      get: async (messageId) => headers.get(messageId) ?? null,
      getFull: async (messageId) => {
        getFullCalls.push(messageId);
        return { contentType: "text/plain", body: "Coverage body " + messageId };
      },
    },
    messageDisplay: { open: async () => true },
  };
  return { messenger, queryCalls, getFullCalls };
}

describe("Phase 5.20 sync_coverage interval memory", () => {
  it("tracks covered windows, queries only the 2 minute overlap, reads zero emails.toArray, and backfills history gaps", async () => {
    const T = Date.now();
    const near = [
      { numericId: 1, receivedAt: T - 2 * DAY },
      { numericId: 2, receivedAt: T - 5 * DAY },
    ];
    const history = [
      { numericId: 3, receivedAt: T - 30 * DAY },
      { numericId: 4, receivedAt: T - 100 * DAY },
      { numericId: 5, receivedAt: T - 300 * DAY },
    ];
    const store = makeStore("Phase520Coverage");
    await seedEngine(store);
    const harness = makeCoverageMessenger([...near, ...history]);
    let windowed: WindowedAdapter | undefined;
    const adapter = new ThunderbirdAdapter({
      messenger: harness.messenger,
      getUncoveredWindows: (accountId, fromTs, nowTs) => {
        const windows = windowed?.getUncoveredWindowsForAccount(accountId);
        return windows === undefined || windows.length === 0 ? [{ fromTs, toTs: nowTs }] : windows;
      },
    });
    const wrapper = new WindowedAdapter(adapter);
    windowed = wrapper;
    const fetchImpl = makeBatchLlm((emailId) => "Routine update summary for " + emailId);
    const rawEngine = createCoreEngine({ store, adapter: wrapper, initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    const pipeline = createPipelineEngine({ rawEngine, store, adapter: wrapper, locale: "en-US" });

    wrapper.setMinTimestampFloor(T - 7 * DAY);
    const firstResult = await pipeline.syncNew({});
    expect(firstResult.aborted).not.toBe(true);
    const coverage = await store.getSyncCoverage("acc2");
    expect(coverage).toBeDefined();
    expect(coverage?.intervals.some((interval) => interval.fromTs === T - 7 * DAY && interval.toTs >= T)).toBe(true);
    expect([...harness.getFullCalls].sort((a, b) => a - b)).toEqual([1, 2]);

    const coverageToFirst = (await store.getSyncCoverage("acc2"))?.intervals.reduce((max, interval) => Math.max(max, interval.toTs), 0) ?? T;

    const toArraySpy = vi.spyOn(store.emails, "toArray");
    wrapper.setMinTimestampFloor(T - 7 * DAY);
    const secondResult = await pipeline.syncNew({});
    expect(secondResult.aborted).not.toBe(true);
    expect(toArraySpy).toHaveBeenCalledTimes(0);
    toArraySpy.mockRestore();

    const secondQueries = harness.queryCalls.slice(1);
    expect(secondQueries).toHaveLength(1);
    const tailQuery = secondQueries[0];
    expect(tailQuery).toBeDefined();
    expect(tailQuery?.from).toBe(coverageToFirst - 120_000);
    expect((tailQuery?.to ?? 0) - (tailQuery?.from ?? 0)).toBeGreaterThanOrEqual(120_000);
    expect((tailQuery?.to ?? 0) - (tailQuery?.from ?? 0)).toBeLessThan(126_000);
    expect(harness.getFullCalls).toEqual([1, 2]);

    const coverageToSecond = (await store.getSyncCoverage("acc2"))?.intervals.reduce((max, interval) => Math.max(max, interval.toTs), 0) ?? T;
    const queryCountBeforeBackfill = harness.queryCalls.length;
    const fullCallsBeforeBackfill = harness.getFullCalls.length;
    wrapper.setMinTimestampFloor(T - 365 * DAY);
    const thirdResult = await pipeline.syncNew({});
    expect(thirdResult.aborted).not.toBe(true);

    const backfillQueries = harness.queryCalls.slice(queryCountBeforeBackfill);
    const hasGapWindow = backfillQueries.some((query) => query.from === T - 365 * DAY && query.to === T - 7 * DAY + 120_000);
    const hasTailWindow = backfillQueries.some((query) => query.from === coverageToSecond - 120_000);
    expect(hasGapWindow).toBe(true);
    expect(hasTailWindow).toBe(true);
    const backfillFullCalls = harness.getFullCalls.slice(fullCallsBeforeBackfill);
    const historyFetches = backfillFullCalls.filter((numericId) => numericId === 3 || numericId === 4 || numericId === 5).sort((a, b) => a - b);
    expect(historyFetches).toEqual([3, 4, 5]);
    expect(backfillFullCalls).not.toContain(1);
    expect(backfillFullCalls).not.toContain(2);

    const stored = await store.emails.toArray();
    for (const entry of history) {
      const email = emailByPlatform(stored, entry.numericId);
      expect(email).toBeDefined();
      expect(email?.status).toBe("tier2_done");
    }
  }, 90_000);

  it("initializes legacy coverage from the compound index with zero emails.toArray and re-opens carved ranges after hard clear", async () => {
    const T = Date.now();
    const store = makeStore("Phase520LegacyCoverage");
    await seedEngine(store);
    const oldest = T - 100 * DAY;
    const middle = T - 50 * DAY;
    const newest = T - 10 * DAY;
    const seed = (numericId: number, receivedAt: number, id: string): StoredEmail => ({
      id,
      platformMessageId: String(numericId),
      accountId: "accL",
      accountName: "Legacy",
      folderName: "Inbox",
      folderType: "inbox",
      subject: "Legacy " + id,
      sender: "legacy@test.local",
      receivedAt,
      cleanMarkdown: "legacy body",
      rawPlainText: "legacy body",
      linkMap: {},
      attachments: [],
      inlineImageCount: 0,
      largeImages: [],
      specialType: "normal",
      status: "tier2_done",
      syncBatchId: "batch-legacy",
      isIgnored: false,
    });
    await store.emails.bulkPut([
      seed(1, oldest, "accL::legacy-1"),
      seed(2, middle, "accL::legacy-2"),
      seed(3, newest, "accL::legacy-3"),
    ]);

    const toArraySpy = vi.spyOn(store.emails, "toArray");
    await store.initializeLegacySyncCoverageIfNeeded();
    expect(toArraySpy).toHaveBeenCalledTimes(0);
    toArraySpy.mockRestore();

    const coverage = await store.getSyncCoverage("accL");
    expect(coverage?.intervals).toEqual([{ fromTs: oldest, toTs: newest }]);

    const result = await executeLocalCleanup({
      store,
      mode: "hard_clear",
      source: "manual",
      filter: { beforeTs: T - 40 * DAY },
    });
    expect(result.deletedEmails).toBe(2);

    const remainingCoverage = await store.getSyncCoverage("accL");
    expect(remainingCoverage).toBeDefined();
    const uncovered = computeUncoveredSyncWindows(oldest, newest, remainingCoverage?.intervals ?? []);
    const coversDeletedRange = uncovered.some((window) => window.fromTs <= oldest && window.toTs >= middle);
    expect(coversDeletedRange).toBe(true);
    expect(uncovered.length).toBeGreaterThan(0);
  }, 30_000);
});
interface AccountsHarness {
  accounts: MailAccountInfo[];
}

function stubAccounts(harness: AccountsHarness): void {
  vi.spyOn(windowedAdapter, "listAccounts").mockResolvedValue(harness.accounts);
}

describe("Phase 5.20 onboarding, empty workspace and unsynced account detection", () => {
  it("renders the static sync hint with no estimate calls and no estimate button", async () => {
    const getRawSpy = vi.spyOn(windowedAdapter, "getRaw").mockImplementation(async () => {
      throw new Error("getRaw must not be called during onboarding");
    });
    stubAccounts({ accounts: [{ id: "acc_onb", name: "Onboard Mail", type: "imap" }] });
    const view = await render(<OnboardingStepOrganize locale="en-US" config={createDefaultConfig()} />);

    const hint = view.container.querySelector('[data-testid="onboarding-static-sync-hint"]');
    expect(hint).not.toBeNull();
    expect(hint?.textContent ?? "").toContain(uiT("en-US", "onboarding.step3.staticHint"));

    const estimateKey = uiT("en-US", "onboarding.step3.estimate");
    const buttons = Array.from(view.container.querySelectorAll("button"));
    expect(buttons.some((button) => button.textContent?.includes(estimateKey) === true)).toBe(false);
    expect(view.container.textContent ?? "").not.toContain("预估邮件规模");

    const start = view.container.querySelector<HTMLButtonElement>('[data-testid="onboarding-start-sync-btn"]');
    expect(start).not.toBeNull();
    expect(start?.disabled).toBe(true);

    const selectAll = firstButton(view, uiT("en-US", "sync.scope.selectAll"));
    expect(selectAll).toBeDefined();
    await act(async () => { selectAll?.click(); });
    await flush(3);

    const startAfter = view.container.querySelector<HTMLButtonElement>('[data-testid="onboarding-start-sync-btn"]');
    expect(startAfter?.disabled).toBe(false);
    expect(getRawSpy).toHaveBeenCalledTimes(0);
    expect(view.container.querySelector('[data-testid="onboarding-skip-to-workspace-btn"]')).not.toBeNull();
  }, 20_000);

  it("shows the empty workspace sync guide, offers key setup and opens the sync scope modal", async () => {
    stubAccounts({ accounts: [] });
    uiActions.dismissOnboarding();
    await refreshWorkspaceLiveStore();
    const view = await render(<HomePage locale="en-US" />);

    const guide = view.container.querySelector('[data-testid="home-empty-sync-guide"]');
    expect(guide).not.toBeNull();
    const syncNow = view.container.querySelector<HTMLButtonElement>('[data-testid="home-empty-sync-now-btn"]');
    expect(syncNow).not.toBeNull();
    expect(syncNow?.textContent ?? "").toContain(uiT("en-US", "home.empty.syncNow"));
    expect(view.container.querySelector('[data-testid="home-empty-setup-key-btn"]')).not.toBeNull();

    expect(getUiSnapshot().syncModalOpen).toBe(false);
    await act(async () => { syncNow?.click(); });
    await flush(2);
    expect(getUiSnapshot().syncModalOpen).toBe(true);
    uiActions.closeSyncScopeModal();
  }, 20_000);

  it("flags only the real unsynced mailbox, preselects it, shows coverage and remembers dismissal", async () => {
    const T = Date.now();
    stubAccounts({
      accounts: [
        { id: "acc_new_imap", name: "New Gmail", type: "imap" },
        { id: "acc_synced", name: "Synced Mail", type: "imap" },
        { id: "acc_local_none", name: "本地文件夹", type: "none" },
        { id: "acc_local_en", name: "Local Folders", type: "none" },
      ],
    });
    await runtimeStore.mergeAccountSyncCoverage("acc_synced", [{ fromTs: T - 10 * DAY, toTs: T }], Date.now());
    await refreshWorkspaceLiveStore();
    const view = await render(<HomePage locale="en-US" />);

    const banner = view.container.querySelector('[data-testid="home-unsynced-account-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent ?? "").toContain("New Gmail");
    expect(banner?.textContent ?? "").not.toContain("Local Folders");
    expect(banner?.textContent ?? "").not.toContain("本地文件夹");
    expect(view.container.querySelector('[data-testid="unsynced-account-item-acc_new_imap"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="unsynced-account-item-acc_synced"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="unsynced-account-item-acc_local_none"]')).toBeNull();
    expect(view.container.querySelector('[data-testid="unsynced-account-item-acc_local_en"]')).toBeNull();

    const syncThis = view.container.querySelector<HTMLButtonElement>('[data-testid="unsynced-account-sync-acc_new_imap"]');
    expect(syncThis).not.toBeNull();
    await act(async () => { syncThis?.click(); });
    await flush(2);
    expect(getUiSnapshot().syncModalOpen).toBe(true);
    expect(getUiSnapshot().syncModalPreselectedAccountIds).toEqual(["acc_new_imap"]);
    uiActions.closeSyncScopeModal();

    const dismiss = view.container.querySelector<HTMLButtonElement>('[data-testid="unsynced-account-dismiss-acc_new_imap"]');
    expect(dismiss).not.toBeNull();
    await act(async () => { dismiss?.click(); });
    await flush(3);
    expect(view.container.querySelector('[data-testid="home-unsynced-account-banner"]')).toBeNull();
    expect(getDismissedUnsyncedAccountIds().has("acc_new_imap")).toBe(true);
    expect(localStorage.getItem(UNSYNCED_ACCOUNT_DISMISSED_KEY) ?? "").toContain("acc_new_imap");
    await unmount(view);

    const remount = await render(<HomePage locale="en-US" />);
    expect(remount.container.querySelector('[data-testid="home-unsynced-account-banner"]')).toBeNull();
  }, 30_000);

  it("preselects the unsynced mailbox and shows synced coverage in the sync scope dialog", async () => {
    const T = Date.now();
    stubAccounts({
      accounts: [
        { id: "acc_new_imap", name: "New Gmail", type: "imap" },
        { id: "acc_synced", name: "Synced Mail", type: "imap" },
        { id: "acc_local_none", name: "本地文件夹", type: "none" },
      ],
    });
    await runtimeStore.mergeAccountSyncCoverage("acc_synced", [{ fromTs: T - 10 * DAY, toTs: T }], Date.now());
    const view = await render(<SyncScopeModal open={true} locale="en-US" onClose={() => undefined} preselectedAccountIds={["acc_new_imap"]} />);

    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    const checkboxes = Array.from(view.container.querySelectorAll<HTMLInputElement>('li input[type="checkbox"]'));
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]?.checked).toBe(true);
    expect(checkboxes[1]?.checked).toBe(false);

    const syncedCoverage = view.container.querySelector('[data-testid="sync-account-coverage-acc_synced"]');
    expect(syncedCoverage).not.toBeNull();
    expect(syncedCoverage?.textContent ?? "").toContain("Synced:");
    const newCoverage = view.container.querySelector('[data-testid="sync-account-coverage-acc_new_imap"]');
    expect(newCoverage?.textContent ?? "").toContain(uiT("en-US", "sync.scope.coverageNone"));
  }, 20_000);
});
function makeRuntimeEmail(id: string, receivedAt: number): StoredEmail {
  return {
    id,
    platformMessageId: "900",
    headerMessageId: "<upgrade@test.local>",
    accountId: "acc4",
    accountName: "Account 4",
    folderName: "Inbox",
    folderType: "inbox",
    subject: "Deadline for scholarship application",
    sender: "office@university.example",
    receivedAt,
    cleanMarkdown: "Please submit the scholarship application before the deadline.",
    rawPlainText: "Please submit the scholarship application before the deadline.",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-520",
    isIgnored: false,
    radarAcknowledged: true,
  };
}

function makeRuntimeItem(emailId: string, receivedAt: number): ExtractedItem {
  return {
    id: emailId + "::item",
    emailId,
    ruleId: null,
    syncBatchId: "batch-520",
    receivedAt,
    title: "Scholarship deadline",
    summary: "Submit the scholarship application before the deadline",
    reason: "Deadline approaching",
    importanceScore: 9,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    radarAcknowledged: true,
    ext: {},
  };
}

describe("Phase 5.20 radar ack and manual override preservation across rerun, upgrade and repair", () => {
  it("keeps radar acknowledgement and the locked summary through reprocess, body upgrade and data repair", async () => {
    const receivedAt = Date.now() - 3_600_000;
    const emailId = "acc4::deadline-mail";
    await runtimeStore.saveSecret({ ...SLOT_BASE, slot: "tier1", model: "tier1-model" });
    await runtimeStore.saveSecret({ ...SLOT_BASE, slot: "tier2", model: "tier2-model" });
    await runtimeStore.emails.put(makeRuntimeEmail(emailId, receivedAt));
    await runtimeStore.items.put(makeRuntimeItem(emailId, receivedAt));
    replaceAllOverrides({
      [emailId]: { emailId, user_locked: true, summary: "LOCKED SUMMARY", updatedAt: 1 },
    });
    await flushOverridePersistence();
    expect(getEmailOverride(emailId)?.summary).toBe("LOCKED SUMMARY");

    const scenarioFetch = makeBatchLlm((id) => "Routine update summary for " + id);
    vi.stubGlobal("fetch", scenarioFetch);

    const reprocessRaw: RawEmail = {
      id: emailId,
      platformMessageId: "900",
      headerMessageId: "<upgrade@test.local>",
      accountId: "acc4",
      accountName: "Account 4",
      folderName: "Inbox",
      subject: "Deadline for scholarship application",
      sender: "office@university.example",
      receivedAt,
      htmlBody: "",
      textBody: "REPROCESSED BODY. Submit the application before the deadline.",
      inlineImageCount: 0,
      largeImages: [],
      attachments: [],
    };
    vi.spyOn(windowedAdapter, "refetchRawEmail").mockResolvedValue(reprocessRaw);

    const reprocessResult = await forceReprocessEmails([emailId], "en-US", { singleManual: true });
    expect(reprocessResult.ok).toBe(true);
    const afterReprocess = await runtimeStore.emails.get(emailId);
    expect(afterReprocess?.radarAcknowledged).toBe(true);
    const reprocessItems = await runtimeStore.items.where("emailId").equals(emailId).toArray();
    expect(reprocessItems.length).toBeGreaterThan(0);
    expect(reprocessItems.every((item) => item.radarAcknowledged === true)).toBe(true);
    expect(getEmailOverride(emailId)?.summary).toBe("LOCKED SUMMARY");
    const mergedAfterReprocess = mergeEmailItemsWithOverride(
      afterReprocess ?? makeRuntimeEmail(emailId, receivedAt),
      reprocessItems,
      getEmailOverride(emailId),
    );
    expect(mergedAfterReprocess[0]?.summary).toBe("LOCKED SUMMARY");

    vi.spyOn(windowedAdapter, "listNew").mockResolvedValue([]);
    vi.spyOn(windowedAdapter, "listAccounts").mockResolvedValue([]);
    const upgradeRaw: RawEmail = { ...reprocessRaw, textBody: "RECOVERED BODY with the full scholarship details." };
    vi.spyOn(windowedAdapter, "getRaw").mockResolvedValue(upgradeRaw);
    await runtimeStore.emails.put({
      ...(afterReprocess ?? makeRuntimeEmail(emailId, receivedAt)),
      status: "tier1_done",
      needsBodyRefetch: true,
      radarAcknowledged: true,
    });
    await runtimeStore.items.where("emailId").equals(emailId).delete();

    await runtimeEngine.syncNew({});
    const afterUpgrade = await runtimeStore.emails.get(emailId);
    expect(afterUpgrade?.status).toBe("tier2_done");
    expect(afterUpgrade?.needsBodyRefetch).toBeFalsy();
    expect(afterUpgrade?.radarAcknowledged).toBe(true);
    expect((afterUpgrade?.rawPlainText ?? "") + (afterUpgrade?.cleanMarkdown ?? "")).toContain("RECOVERED");
    const upgradeItems = await runtimeStore.items.where("emailId").equals(emailId).toArray();
    expect(upgradeItems.length).toBeGreaterThan(0);
    expect(upgradeItems.every((item) => item.radarAcknowledged === true)).toBe(true);
    expect(getEmailOverride(emailId)?.summary).toBe("LOCKED SUMMARY");

    vi.restoreAllMocks();
    vi.stubGlobal("fetch", scenarioFetch);
    resetDataRepairState();
    const repairResult = await runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all", overwriteManualLocks: false },
      bypassSoftCap: true,
      locale: "en-US",
      fetchImpl: scenarioFetch,
    });
    expect(repairResult.running).toBe(false);

    const afterRepair = await runtimeStore.emails.get(emailId);
    expect(afterRepair?.radarAcknowledged).toBe(true);
    const repairItems = await runtimeStore.items.where("emailId").equals(emailId).toArray();
    expect(repairItems.length).toBeGreaterThan(0);
    expect(repairItems.every((item) => item.radarAcknowledged === true)).toBe(true);
    expect(getEmailOverride(emailId)?.summary).toBe("LOCKED SUMMARY");

    const activeCards = selectActiveRadarCards({
      emails: afterRepair === undefined ? [] : [afterRepair],
      effectiveItems: mergeEmailItemsWithOverride(afterRepair ?? makeRuntimeEmail(emailId, receivedAt), repairItems, getEmailOverride(emailId)),
      rules: createDefaultConfig().rules,
    });
    expect(activeCards).toHaveLength(0);
  }, 90_000);
});

interface ManifestShape {
  name: string;
  short_name: string;
  version: string;
  description: string;
  action: { default_title: string };
}

describe("Phase 5.20 pure English ASCII manifest", () => {
  it("keeps the public manifest English ASCII branded and versioned 1.1.0", () => {
    const manifestPath = join(process.cwd(), "public", "manifest.json");
    expect(existsSync(manifestPath)).toBe(true);
    const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as ManifestShape;
    expect(manifest.name).toBe("Clever Inbox");
    expect(manifest.short_name).toBe("Clever Inbox");
    expect(manifest.action.default_title).toBe("Clever Inbox");
    expect(manifest.version).toBe("1.1.0");
    for (const value of [manifest.name, manifest.short_name, manifest.description, manifest.action.default_title]) {
      expect(value).toMatch(/^[\x20-\x7E]+$/);
    }
  });
});