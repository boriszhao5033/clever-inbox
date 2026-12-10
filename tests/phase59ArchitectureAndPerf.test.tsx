import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  FACTORY_PROMPT_VERSION,
  createCoreEngine,
  createDefaultConfig,
  getFactoryStageDirective,
  MockAdapter,
  Stage2BatchResultSchema,
  Tier2OutputSchema,
  uiT,
  type CoreEngineAPI,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type PromptPolicyRecord,
  type Rule,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import type { LLMClientOptions } from "../src/index";
import { buildActiveEventChainsCatalog } from "../src/core/eventChains";
import {
  hydrateDataRepairCheckpoint,
  isDataRepairRunning,
  resetDataRepairState,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import {
  createGovernedFetch,
  getApiRateProfile,
  getRateGovernorSnapshot,
  resetRateGovernor,
  type RateGovernorSnapshot,
} from "../src/ui/services/llmRateGovernor";
import { store as runtimeStore } from "../src/ui/services/runtime";
import {
  cleanJunkEventChains,
  createChainFromEmail,
  createEventChain,
  findRelatedEmailsForChainSeed,
  mergeMultipleEventChains,
  reconcileEventChains,
  sortEventNodesChronologically,
  splitEventChain,
} from "../src/ui/services/eventChainService";
import { EMPTY_INBOX_FILTERS, filterAndRankEmails } from "../src/ui/services/emailSearch";
import { DataRepairSection } from "../src/ui/components/DataRepairSection";
import { EventChainListPanel } from "../src/ui/components/EventChainListPanel";
import { PromptPolicySection } from "../src/ui/components/PromptPolicySection";
import { InboxListPane } from "../src/ui/components/InboxListPane";
import { HomePage } from "../src/ui/pages/HomePage";
import { applyProposal, undoToolProposal } from "../src/ui/copilot/copilotApply";
import { chatActions, type ToolProposal } from "../src/ui/state/chatStore";
import { uiActions } from "../src/ui/state/uiStore";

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
const views: { container: HTMLDivElement; root: Root }[] = [];
const openStores: CleverInboxStore[] = [];
let dbCounter = 0;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox", subject: id,
    sender: "sender@example.test", receivedAt: Date.now() - 1_000,
    cleanMarkdown: `${id} body text`, rawPlainText: `${id} body text`,
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "fetched", syncBatchId: "batch-59", isIgnored: false, ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-59", receivedAt: Date.now() - 1_000,
    title: `T-${emailId}`, summary: `S-${emailId}`, reason: "R", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function makeRule(id: string, overrides: Partial<Rule> = {}): Rule {
  return {
    id, name: id, enabled: true, override_spam: false, priority: "medium", match_hint: "",
    display_mode: "alert_card", custom_fields: [], ...overrides,
  };
}

function makeChain(overrides: Partial<EventChainRecord> & { id: string }): EventChainRecord {
  const now = Date.now();
  return {
    topicKey: overrides.id, title: overrides.id, projectId: null, canonicalStage: "active",
    statusLabel: "In Progress", manualRank: 10, boundEmailIds: [], unboundEmailIds: [],
    lastActivityAt: now, createdAt: now, updatedAt: now, ...overrides,
  };
}

function makeNode(overrides: Partial<EventNodeRecord> & { id: string; chainId: string }): EventNodeRecord {
  return {
    emailId: null, itemId: null, source: "email", title: overrides.id, occurredAt: Date.now(),
    createdAt: Date.now(), ...overrides,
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

function stage1Ids(user: string): string[] {
  const out: string[] = [];
  const re = /=== \[EMAIL #\d+ \| email_id:\s*([^|\]\n]+)/g;
  for (const match of user.matchAll(re)) {
    const id = match[1]?.trim() ?? "";
    if (id.length > 0) out.push(id);
  }
  return out;
}

function estimateTokens(text: string): number {
  let cjk = 0;
  let other = 0;
  for (const char of text) {
    if (/[\u4e00-\u9fff]/.test(char)) cjk += 1;
    else other += 1;
  }
  return Math.ceil(cjk * 0.8 + other / 3.5);
}

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase59-${dbCounter}`);
  openStores.push(store);
  return store;
}

async function seedConfig(store: CleverInboxStore, mutate?: (config: RulesConfig) => void): Promise<RulesConfig> {
  const config = createDefaultConfig({ uiLocale: "en-US" });
  if (mutate !== undefined) mutate(config);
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

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 15)); });
  }
}

async function render(element: ReactElement): Promise<{ container: HTMLDivElement; root: Root }> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view = { container, root };
  views.push(view);
  await flush();
  return view;
}

async function unmount(view: { container: HTMLDivElement; root: Root }): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

function byTestId<T extends Element>(container: ParentNode, id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

async function waitUntil(predicate: () => boolean, timeoutMs = 6_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitUntil timed out");
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 5)); });
  }
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

beforeEach(async () => {
  localStorage.clear();
  stopDataRepairJob();
  resetDataRepairState();
  resetRateGovernor();
  await resetRuntimeStore();
  uiActions.dismissOnboarding();
  uiActions.setViewportContext({ selected_email_id: null, active_account: null, active_project_id: null });
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopDataRepairJob();
  resetDataRepairState();
  resetRateGovernor();
  vi.unstubAllGlobals();
  for (const store of openStores.splice(0)) await store.delete();
});
describe("Phase 5.9 default prompt migration and Stage 2 envelope unbinding", () => {
  it("upgrades outdated default rows, preserves manual rows, and syncs them from the factory banner", async () => {
    const store = makeStore();
    await seedConfig(store);
    const now = Date.now();
    const outdatedDefault: PromptPolicyRecord = {
      stage: "stage1_screening", directive: "stale default screening directive", version: 3,
      updatedAt: now - DAY, source: "default", factoryVersion: "2026.06.v1",
    };
    const customStage2: PromptPolicyRecord = {
      stage: "stage2_extraction", directive: "CUSTOM RENTAL POLICY TEXT that must survive migration", version: 7,
      updatedAt: now - DAY, source: "manual", factoryVersion: "2026.06.v1",
    };
    await store.prompt_policies.bulkPut([outdatedDefault, customStage2]);

    const migration = await store.migratePromptPolicies();
    expect(migration.upgradedStages).toContain("stage1_screening");
    expect(migration.upgradedStages).not.toContain("stage2_extraction");
    expect(migration.outdatedCustomStages).toContain("stage2_extraction");

    const upgraded = await store.getPromptPolicy("stage1_screening");
    expect(upgraded.source).toBe("default");
    expect(upgraded.factoryVersion).toBe(FACTORY_PROMPT_VERSION);
    expect(upgraded.directive).toBe(getFactoryStageDirective("stage1_screening", "en-US"));

    const preserved = await store.getPromptPolicy("stage2_extraction");
    expect(preserved.source).toBe("manual");
    expect(preserved.directive).toBe(customStage2.directive);
    expect(preserved.version).toBe(7);

    await runtimeStore.prompt_policies.bulkPut([{ ...customStage2 }]);
    const view = await render(<PromptPolicySection locale="zh-CN" />);
    await waitUntil(() => byTestId(view.container, "prompt-factory-update-banner") !== null);
    expect(byTestId(view.container, "prompt-factory-update-banner")).not.toBeNull();

    const syncButton = byTestId<HTMLButtonElement>(view.container, "prompt-factory-sync-all-btn");
    expect(syncButton).not.toBeNull();
    await act(async () => { syncButton?.click(); });
    await flush(10);
    expect(byTestId(view.container, "prompt-factory-update-banner")).toBeNull();

    const synced = await runtimeStore.getPromptPolicy("stage2_extraction");
    expect(synced.source).toBe("default");
    expect(synced.factoryVersion).toBe(FACTORY_PROMPT_VERSION);
    expect(synced.directive).toBe(getFactoryStageDirective("stage2_extraction", "en-US"));
  });

  it("accepts null event-chain fields through the Stage 2 envelope without defaulting a stage", () => {
    const nullable = {
      title: "Rental inspection", summary: "Inspection booked.", reason: "Track the booking.",
      fields: {}, tags: [],
      topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null,
    };
    const parsed = Tier2OutputSchema.parse(nullable);
    expect(parsed.canonical_stage).toBeNull();
    expect(parsed.topic_key).toBeNull();
    expect(parsed.chain_title).toBeNull();
    expect(parsed.status_label).toBeNull();
    expect(parsed.residual_note).toBeNull();

    const batch = Stage2BatchResultSchema.parse({ item_key: "mail::0", ...nullable });
    expect(batch.canonical_stage).toBeNull();
    expect(batch.topic_key).toBeNull();
  });
});

describe("Phase 5.9 high-throughput pipeline, contextual chain recall, and turbo rate governor", () => {
  it("commits four fast-track emails with zero Stage 2 calls and deep-extracts only the custom-field rental", async () => {
    const store = makeStore();
    await seedConfig(store, (config) => {
      config.rules.push(makeRule("rule_rental", {
        name: "Rental inspection",
        custom_fields: [{ key: "inspection_date", label: "Inspection date", type: "string", required: true, exact_verify: false, hint: "" }],
      }));
    });
    await seedSlots(store);
    const now = Date.now();
    const ids = ["promo", "receipt", "otp", "fyi", "rental"];
    await store.emails.bulkPut([
      makeEmail("promo", { subject: "Limited time 50% off sale", sender: "deals@shop.test", receivedAt: now - 5 * 60_000, status: "fetched" }),
      makeEmail("receipt", { subject: "Your Burberry receipt", sender: "service@burberry.com", receivedAt: now - 8 * 60_000, status: "fetched" }),
      makeEmail("otp", { subject: "Your verification code", sender: "security@bank.test", receivedAt: now - 45 * 60_000, status: "fetched" }),
      makeEmail("fyi", { subject: "Community forum weekly digest", sender: "digest@forum.test", receivedAt: now - 10 * 60_000, status: "fetched" }),
      makeEmail("rental", { subject: "Rental inspection booking", sender: "agent@realty.test", receivedAt: now - 12 * 60_000, status: "fetched" }),
    ]);

    let stage2Calls = 0;
    let stage2SawRentalRule = false;
    const seenSystems: string[] = [];
    const fetchImpl = async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const { system, user } = parsePrompt(init);
      seenSystems.push(system);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        const results = batchIds.map((id) => {
          if (id === "promo") {
            return { email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: "Retail sale", excerpt: "Shop sale ends Friday.", importance_score: 2, matched_rule_id: null, link_keys: [], tags: ["Retail", "Sale"], needs_deep_extraction: false }] };
          }
          if (id === "receipt") {
            return { email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: "Burberry receipt", excerpt: "Burberry purchase settled.", importance_score: 3, matched_rule_id: null, link_keys: [], tags: ["Burberry", "Receipt"], needs_deep_extraction: false }] };
          }
          if (id === "otp") {
            return { email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: "Verification code", excerpt: "Bank verification code 123456.", importance_score: 9, matched_rule_id: null, link_keys: [], tags: ["Bank", "Code"], needs_deep_extraction: true }] };
          }
          if (id === "fyi") {
            return { email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: "Forum digest", excerpt: "Weekly forum digest, no action.", importance_score: 2, matched_rule_id: null, link_keys: [], tags: ["Forum"], needs_deep_extraction: false }] };
          }
          return { email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: "Rental inspection", excerpt: "Inspection needs confirmation.", importance_score: 8, matched_rule_id: "rule_rental", link_keys: [], tags: ["Rental"], needs_deep_extraction: true }] };
        });
        return completion(JSON.stringify({ results }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        stage2Calls += 1;
        return completion(JSON.stringify({ results: [] }));
      }
      if (system.includes("Tier 2 field extractor")) {
        stage2Calls += 1;
        if (system.includes("rule_rental")) stage2SawRentalRule = true;
        return completion(JSON.stringify({
          title: "Rental inspection booking", summary: "Inspection on 2026-12-20 at 10:00.", reason: "Confirm attendance.",
          deadline: "2026-12-20T10:00:00Z", action_url: null, fields: { inspection_date: "2026-12-20" }, tags: ["Rental", "Inspection"],
          topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null,
        }));
      }
      return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", fields: {}, tags: [] }));
    };
    const llmOptions: LLMClientOptions = { fetchImpl, baseBackoffMs: 0, maxRetries: 0 };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), llmOptions, initialLocale: "en-US" });
    const result = await engine.rerunAI(ids);

    expect(result.processedCount).toBe(5);
    expect(result.failedCount).toBe(0);
    expect(stage2Calls).toBe(1);
    expect(stage2SawRentalRule).toBe(true);
    expect(seenSystems.some((body) => body.includes("[STAGE2_MICRO_BATCH]"))).toBe(false);

    for (const id of ["promo", "receipt", "otp", "fyi"]) {
      const email = await store.emails.get(id);
      expect(email?.status).toBe("tier2_done");
      const saved = await store.items.where("emailId").equals(id).toArray();
      expect(saved).toHaveLength(1);
      const item = saved[0];
      expect(item?.ext["fast_tracked"]).toBe(true);
      expect(typeof item?.summary).toBe("string");
      expect((item?.summary ?? "").length).toBeGreaterThan(0);
      const tags = item?.ext["extra_tags"];
      expect(Array.isArray(tags)).toBe(true);
      if (Array.isArray(tags)) {
        expect(tags.every((tag) => typeof tag === "string" && tag.length > 0 && tag.length <= 40)).toBe(true);
      }
    }
    const otpItem = (await store.items.where("emailId").equals("otp").toArray())[0];
    expect(otpItem?.importanceScore).toBeLessThanOrEqual(2);

    const rentalItems = await store.items.where("emailId").equals("rental").toArray();
    expect(rentalItems).toHaveLength(1);
    expect(rentalItems[0]?.ext["fast_tracked"]).not.toBe(true);
    expect(rentalItems[0]?.title).toBe("Rental inspection booking");
    expect(rentalItems[0]?.fields["inspection_date"]).toBe("2026-12-20");
    expect((await store.emails.get("rental"))?.status).toBe("tier2_done");
  });

  it("recalls at most 25 chains inside the token budget and ranks the batch sender ahead", async () => {
    const store = makeStore();
    await seedConfig(store);
    const now = Date.now();
    const chains: EventChainRecord[] = [];
    const nodes: EventNodeRecord[] = [];
    for (let index = 0; index < 80; index += 1) {
      const id = `chain_${String(index).padStart(3, "0")}`;
      const isTarget = index === 0;
      chains.push(makeChain({
        id,
        topicKey: isTarget ? "burberry-order" : `routine-matter-${index}`,
        title: isTarget ? "Burberry order receipt claim" : `Routine matter ${index} long descriptive title`,
        canonicalStage: index % 3 === 0 ? "active" : "completed",
        statusLabel: index % 3 === 0 ? "In Progress" : "Completed",
        manualRank: (index + 1) * 10,
        lastActivityAt: now - index * DAY,
      }));
      for (let nodeIndex = 0; nodeIndex < 3; nodeIndex += 1) {
        nodes.push(makeNode({
          id: `${id}_node_${nodeIndex}`, chainId: id,
          title: `Progress note ${nodeIndex} for routine matter ${index} with a deliberately long descriptive title`,
          occurredAt: now - index * DAY - nodeIndex * 60_000,
        }));
      }
    }
    await store.event_chains.bulkPut(chains);
    await store.event_nodes.bulkPut(nodes);

    const catalog = await buildActiveEventChainsCatalog(store, {
      batchEmails: [{ id: "batch", sender: "service@burberry.com", subject: "Burberry receipt" }],
    });
    const chainLines = catalog.split("\n").filter((line) => line.startsWith("- "));
    const tokens = estimateTokens(catalog);
    console.info(`[phase59] chain catalog: ${chainLines.length} chains, ${catalog.length} chars, ~${tokens} tokens`);
    expect(chainLines.length).toBeLessThanOrEqual(25);
    expect(catalog.length).toBeLessThan(2_800);
    expect(tokens).toBeLessThan(800);
    const burberryIndex = catalog.indexOf("Burberry order receipt claim");
    const unrelatedIndex = catalog.indexOf("Routine matter 79");
    expect(burberryIndex).toBeGreaterThanOrEqual(0);
    if (unrelatedIndex >= 0) expect(burberryIndex).toBeLessThan(unrelatedIndex);
  });

  it("defaults to turbo, runs concurrent calls without 45 RPM pacing, and absorbs a 429 then recovers", async () => {
    expect(getApiRateProfile()).toBe("turbo");
    const initial = getRateGovernorSnapshot();
    expect(initial.currentConcurrency).toBe(12);
    expect(initial.coolingDown).toBe(false);

    let active = 0;
    let maxActive = 0;
    const baseFetch: typeof fetch = async () => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      await new Promise<void>((resolve) => setTimeout(() => resolve(), 5));
      active -= 1;
      return completion(JSON.stringify({ ok: true }));
    };
    const governed = createGovernedFetch(baseFetch);
    const started = performance.now();
    const responses = await Promise.all(Array.from({ length: 24 }, (_value, index) => governed("https://api.turbo.test/v1/chat/completions", {
      method: "POST", body: JSON.stringify({ index, text: "x".repeat(80) }),
    })));
    const elapsed = performance.now() - started;
    console.info(`[phase59] turbo burst: 24 requests in ${elapsed.toFixed(1)}ms, max concurrency ${maxActive}`);
    expect(responses.every((response) => response.status === 200)).toBe(true);
    expect(maxActive).toBeGreaterThanOrEqual(2);
    expect(maxActive).toBeLessThanOrEqual(36);
    expect(elapsed).toBeLessThan(1_500);

    resetRateGovernor();
    let firstAttempt = true;
    let resolveCapture: (snapshot: RateGovernorSnapshot) => void = () => undefined;
    const captured = new Promise<RateGovernorSnapshot>((resolve) => { resolveCapture = resolve; });
    const limitedFetch: typeof fetch = async () => {
      if (firstAttempt) {
        firstAttempt = false;
        setTimeout(() => resolveCapture(getRateGovernorSnapshot()), 0);
        return completion("{}", 429, { "retry-after-ms": "30" });
      }
      return completion(JSON.stringify({ ok: true }));
    };
    const limited = createGovernedFetch(limitedFetch);
    const firstResponse = await limited("https://api.turbo.test/v1/chat/completions", { method: "POST", body: "{}" });
    expect(firstResponse.status).toBe(200);
    const duringCooldown = await captured;
    console.info(`[phase59] 429 cooldown: coolingDown=${duringCooldown.coolingDown}, concurrency=${duringCooldown.currentConcurrency}`);
    expect(duringCooldown.coolingDown).toBe(true);
    expect(duringCooldown.currentConcurrency).toBe(6);

    for (let index = 0; index < 12; index += 1) {
      const response = await limited("https://api.turbo.test/v1/chat/completions", { method: "POST", body: "{}" });
      expect(response.status).toBe(200);
    }
    const recovered = getRateGovernorSnapshot();
    console.info(`[phase59] recovered concurrency=${recovered.currentConcurrency}, coolingDown=${recovered.coolingDown}`);
    expect(recovered.coolingDown).toBe(false);
    expect(recovered.currentConcurrency).toBeGreaterThanOrEqual(6);
    expect(recovered.currentConcurrency).toBeLessThanOrEqual(36);
  });
});
describe("Phase 5.9 data repair page-switch remount keeps the live single source of truth", () => {
  it("stays running through unmount, hydrate, and repeated remounts without ever marking interrupted", async () => {
    const total = 12;
    const now = Date.now();
    await runtimeStore.emails.bulkPut(Array.from({ length: total }, (_value, index) => {
      const id = `repair-${String(index).padStart(2, "0")}`;
      return makeEmail(id, { receivedAt: now - index * 60_000, status: "tier2_done" });
    }));
    await runtimeStore.items.bulkPut(Array.from({ length: total }, (_value, index) => {
      const id = `repair-${String(index).padStart(2, "0")}`;
      return makeItem(`${id}::orig`, id, { summary: `ORIGINAL-${id}` });
    }));

    let entered = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const engine: CoreEngineAPI = {
      syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
      rerunAI: async (ids) => {
        if (!entered) { entered = true; await gate; }
        for (const id of ids) {
          await runtimeStore.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { summary: `REPAIRED-${id}` })]);
          const email = await runtimeStore.emails.get(id);
          if (email !== undefined) await runtimeStore.emails.put({ ...email, status: "tier2_done" });
        }
        return { batchId: "rerun", processedCount: ids.length, failedCount: 0 };
      },
      setIgnored: async () => undefined,
      generateReport: async () => ({ id: "r", createdAt: Date.now(), markdown: "# r", coveredFromTs: 0, coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US" }),
      exportData: async () => ({ filename: "x", mimeType: "text/markdown", content: "", recordCount: 0 }),
      applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
    };

    const job = runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, store: runtimeStore, engine, concurrency: 1, locale: "zh-CN" });
    try {
      await waitUntil(() => entered && isDataRepairRunning());
      const checkpoint = await runtimeStore.getRepairCheckpoint();
      expect(checkpoint?.pauseReason).toBe("running");

      const first = await render(<DataRepairSection locale="zh-CN" emails={await runtimeStore.emails.toArray()} items={await runtimeStore.items.toArray()} rules={[]} />);
      await flush(10);
      expect(byTestId(first.container, "data-repair-stop-btn")).not.toBeNull();
      expect(byTestId(first.container, "data-repair-resume-btn")).toBeNull();
      expect(byTestId(first.container, "data-repair-paused")).toBeNull();
      expect(isDataRepairRunning()).toBe(true);
      await unmount(first);

      await hydrateDataRepairCheckpoint(runtimeStore);
      expect((await runtimeStore.getRepairCheckpoint())?.pauseReason).toBe("running");

      for (let round = 0; round < 2; round += 1) {
        const remount = await render(<DataRepairSection locale="zh-CN" emails={await runtimeStore.emails.toArray()} items={await runtimeStore.items.toArray()} rules={[]} />);
        await flush(10);
        expect(isDataRepairRunning()).toBe(true);
        expect(byTestId(remount.container, "data-repair-stop-btn")).not.toBeNull();
        expect(byTestId(remount.container, "data-repair-resume-btn")).toBeNull();
        expect(byTestId(remount.container, "data-repair-paused")).toBeNull();
        await unmount(remount);
        await hydrateDataRepairCheckpoint(runtimeStore);
        expect((await runtimeStore.getRepairCheckpoint())?.pauseReason).toBe("running");
      }
    } finally {
      release();
      await job.catch(() => undefined);
    }
    expect(isDataRepairRunning()).toBe(false);
    expect(await runtimeStore.getRepairCheckpoint()).toBeUndefined();
  });
});

describe("Phase 5.9 event chains: dual mode, anti-noise, chronology, split/merge, and Copilot rollback", () => {
  it("blocks noise and ghosts while manual blank chains persist and update-only appends inside existing chains", async () => {
    const store = makeStore();
    await seedConfig(store);
    const now = Date.now();
    await store.emails.bulkPut([
      makeEmail("noise-receipt", { subject: "Your Burberry receipt", sender: "service@burberry.com", receivedAt: now - DAY }),
      makeEmail("noise-otp", { subject: "Verification code 123456", sender: "security@bank.test", receivedAt: now - 2 * DAY, specialType: "otp_fasttrack", otpCode: "123456" }),
      makeEmail("noise-promo", { subject: "Limited time sale unsubscribe", sender: "deals@shop.test", receivedAt: now - 3 * DAY }),
    ]);
    await store.items.bulkPut([
      makeItem("i-receipt", "noise-receipt", { title: "Burberry receipt", summary: "Settled receipt", receivedAt: now - DAY }),
      makeItem("i-otp", "noise-otp", { title: "Verification code", summary: "Code", receivedAt: now - 2 * DAY }),
      makeItem("i-promo", "noise-promo", { title: "Sale", summary: "Discount", receivedAt: now - 3 * DAY }),
    ]);
    await store.putEventChain(makeChain({ id: "ghost_chain", topicKey: "ghost", title: "Ghost shell" }));

    const reconciled = await reconcileEventChains(store, { nowMs: now, outputLanguage: "en-US" });
    expect(reconciled.chainCount).toBe(0);
    expect(await store.event_chains.count()).toBe(0);

    const manual = await createEventChain(store, { title: "Manual blank planning chain", canonicalStage: "planning" });
    expect(manual.chain.isManualChain).toBe(true);
    expect(await store.listEventNodes(manual.chain.id)).toHaveLength(0);
    await reconcileEventChains(store, { nowMs: now, outputLanguage: "en-US" });
    expect(await store.event_chains.get(manual.chain.id)).toBeDefined();

    await store.event_chains.clear();
    await store.event_nodes.clear();
    const followChain = makeChain({
      id: "chain_follow", topicKey: "elevator-b-repair", title: "Elevator B repair",
      canonicalStage: "active", statusLabel: "In Progress", boundEmailIds: ["follow-1"], manualRank: 10, lastActivityAt: now - DAY,
    });
    await store.putEventChain(followChain);
    await store.putEventNode(makeNode({ id: "n-follow-1", chainId: "chain_follow", emailId: "follow-1", title: "Fault reported", occurredAt: now - 2 * DAY }));
    await store.emails.bulkPut([
      makeEmail("follow-1", { subject: "Elevator fault", receivedAt: now - 2 * DAY }),
      makeEmail("follow-2", { subject: "Elevator repair update", receivedAt: now - DAY }),
      makeEmail("unrelated-1", { subject: "Book club reading list", receivedAt: now - DAY }),
    ]);
    await store.items.bulkPut([
      makeItem("i-follow-1", "follow-1", { title: "Fault", summary: "Elevator stuck", receivedAt: now - 2 * DAY, importanceScore: 7, ext: { topic_key: "elevator-b-repair", canonical_stage: "active" } }),
      makeItem("i-follow-2", "follow-2", { title: "Repair", summary: "Technician on site", receivedAt: now - DAY, importanceScore: 7, ext: { topic_key: "elevator-b-repair", canonical_stage: "active" } }),
      makeItem("i-unrelated", "unrelated-1", { title: "Reading list", summary: "Books", receivedAt: now - DAY, importanceScore: 5, ext: { topic_key: "book-club", canonical_stage: "active" } }),
    ]);
    const config = await store.getConfig();
    await store.config.put({ key: "active", config: { ...config, global: { ...config.global, event_chain_mode: "update_only" } }, updatedAt: Date.now() });
    await reconcileEventChains(store, { nowMs: now, outputLanguage: "en-US" });
    const chains = await store.listEventChains({});
    expect(chains).toHaveLength(1);
    expect(chains[0]?.topicKey).toBe("elevator-b-repair");
    const followNodes = await store.listEventNodes("chain_follow");
    expect(followNodes.some((node) => node.emailId === "follow-1")).toBe(true);
    expect(followNodes.some((node) => node.emailId === "follow-2")).toBe(true);
    expect(chains.some((chain) => chain.topicKey === "book-club")).toBe(false);
  });

  it("clusters CBD College into one chain but splits a completed affair that recurs after 60 days", async () => {
    const store = makeStore();
    await seedConfig(store);
    const now = Date.now();
    await store.emails.bulkPut([
      makeEmail("cbd-1", { subject: "CBD College enrollment", sender: "admin@cbdcollege.edu.au", receivedAt: now - 25 * DAY }),
      makeEmail("cbd-2", { subject: "CBD College USI submission", sender: "admin@cbdcollege.edu.au", receivedAt: now - 15 * DAY }),
      makeEmail("cbd-3", { subject: "CBD College course reminder", sender: "admin@cbdcollege.edu.au", receivedAt: now - 5 * DAY }),
    ]);
    await store.items.bulkPut([
      makeItem("i-cbd-1", "cbd-1", { receivedAt: now - 25 * DAY, importanceScore: 7, ext: { topic_key: "cbd-college-enrollment", chain_title: "CBD College enrollment", canonical_stage: "active", status_label: "In Progress" } }),
      makeItem("i-cbd-2", "cbd-2", { receivedAt: now - 15 * DAY, importanceScore: 7, ext: { topic_key: "cbd-college-usi", chain_title: "CBD College USI", canonical_stage: "active", status_label: "In Progress" } }),
      makeItem("i-cbd-3", "cbd-3", { receivedAt: now - 5 * DAY, importanceScore: 7, ext: { topic_key: "cbd-college-course-reminder", chain_title: "CBD College course", canonical_stage: "active", status_label: "In Progress" } }),
    ]);
    await reconcileEventChains(store, { nowMs: now, outputLanguage: "en-US" });
    const cbdChains = (await store.listEventChains({})).filter((chain) => chain.title.toLowerCase().includes("cbd"));
    expect(cbdChains).toHaveLength(1);
    expect(await store.listEventNodes(cbdChains[0]?.id ?? "")).toHaveLength(3);

    await store.event_chains.clear();
    await store.event_nodes.clear();
    await store.emails.clear();
    await store.items.clear();
    await store.putEventChain(makeChain({
      id: "council_old", topicKey: "city-council-rates", title: "City council rates", canonicalStage: "completed",
      statusLabel: "Completed", manualRank: 10, boundEmailIds: [], lastActivityAt: now - 90 * DAY,
    }));
    await store.putEventNode(makeNode({ id: "council_old_node", chainId: "council_old", emailId: null, source: "manual", title: "Rates paid", occurredAt: now - 90 * DAY }));
    await store.emails.put(makeEmail("council-new", { subject: "City council rates new notice", sender: "rates@citycouncil.gov.au", receivedAt: now - 5 * DAY }));
    await store.items.put(makeItem("i-council-new", "council-new", { receivedAt: now - 5 * DAY, importanceScore: 7, ext: { topic_key: "city-council-rates-2026-12", chain_title: "City council rates new notice", canonical_stage: "active", status_label: "In Progress" } }));
    await reconcileEventChains(store, { nowMs: now, outputLanguage: "en-US" });
    const councilChains = (await store.listEventChains({})).filter((chain) => chain.topicKey.includes("council"));
    expect(councilChains.length).toBe(2);
  });
  it("sorts nodes strictly by time, renders distinct titles, and survives split then reconcile", async () => {
    const store = makeStore();
    await seedConfig(store);
    const at = (month: number, day: number): number => Date.UTC(2026, month - 1, day, 9, 0, 0);
    const chain = makeChain({ id: "chain_elevator", topicKey: "elevator-incidents", title: "Elevator incident", canonicalStage: "active" });
    await store.putEventChain(chain);
    const specs: { id: string; emailId: string; subject: string; at: number }[] = [
      { id: "n0727", emailId: "e0727", subject: "Elevator 7/27 fault reported", at: at(7, 27) },
      { id: "n1204", emailId: "e1204", subject: "Elevator 12/4 final fix", at: at(12, 4) },
      { id: "n0829", emailId: "e0829", subject: "Elevator 8/29 parts arrived", at: at(8, 29) },
      { id: "n0730", emailId: "e0730", subject: "Elevator 7/30 technician visit", at: at(7, 30) },
      { id: "n0815", emailId: "e0815", subject: "Elevator 8/15 repaired", at: at(8, 15) },
      { id: "n1205", emailId: "e1205", subject: "Elevator 12/5 inspection", at: at(12, 5) },
    ];
    const emails: StoredEmail[] = [];
    const nodes: EventNodeRecord[] = [];
    for (const spec of specs) {
      emails.push(makeEmail(spec.emailId, { subject: spec.subject, receivedAt: spec.at }));
      nodes.push(makeNode({ id: spec.id, chainId: chain.id, emailId: spec.emailId, title: spec.subject, occurredAt: spec.at }));
    }
    emails.push(makeEmail("e0810", { subject: "Elevator 8/10 manual note", receivedAt: at(8, 10) }));
    nodes.push(makeNode({ id: "n0810", chainId: chain.id, emailId: null, source: "manual", title: "Elevator 8/10 manual note", occurredAt: at(8, 10) }));
    await store.emails.bulkPut(emails);
    await store.event_nodes.bulkPut(nodes);

    const asc = sortEventNodesChronologically(nodes, "asc").map((node) => node.id);
    const desc = sortEventNodesChronologically(nodes, "desc").map((node) => node.id);
    expect(asc).toEqual(["n0727", "n0730", "n0810", "n0815", "n0829", "n1204", "n1205"]);
    expect(desc).toEqual([...asc].reverse());

    const emailsById = new Map(emails.map((email) => [email.id, email]));
    const view = await render(
      <EventChainListPanel
        locale="en-US"
        chains={[chain]}
        nodesByChain={new Map([[chain.id, nodes]])}
        projects={[]}
        allChains={[chain]}
        emailsById={emailsById}
        sortMode="manual"
        viewProjectId={null}
        onChanged={() => undefined}
      />,
    );
    const card = byTestId(view.container, `event-chain-card-${chain.id}`);
    expect(card).not.toBeNull();
    const expandButton = card === null ? null : Array.from(card.querySelectorAll("button")).find((button) => (button.textContent ?? "").trim() === "+");
    await act(async () => { expandButton?.click(); });
    await flush(6);
    const readTitles = (): string[] => Array.from(view.container.querySelectorAll(".ci-chain-node")).map((element) => element.querySelector("p")?.textContent ?? "");
    const titlesAsc = readTitles();
    expect(titlesAsc).toHaveLength(7);
    expect(titlesAsc).toEqual([
      "Elevator 7/27 fault reported", "Elevator 7/30 technician visit", "Elevator 8/10 manual note",
      "Elevator 8/15 repaired", "Elevator 8/29 parts arrived", "Elevator 12/4 final fix", "Elevator 12/5 inspection",
    ]);
    expect(new Set(titlesAsc).size).toBe(7);
    expect(titlesAsc.every((title) => title !== "Elevator incident")).toBe(true);

    const orderButton = byTestId<HTMLButtonElement>(view.container, "chain-node-time-order-btn");
    await act(async () => { orderButton?.click(); });
    await flush(4);
    expect(readTitles()).toEqual([...titlesAsc].reverse());

    const split = await splitEventChain(store, {
      sourceChainId: chain.id,
      nodeIds: ["n1204", "n1205"],
      newTitle: "Elevator December follow-up",
      newTopicKey: "elevator-december-followup",
    });
    expect(split).not.toBeNull();
    expect(split?.newChain.boundEmailIds.sort()).toEqual(["e1204", "e1205"]);
    await reconcileEventChains(store, { nowMs: at(12, 20), outputLanguage: "en-US" });
    const after = await store.listEventChains({});
    expect(after).toHaveLength(2);
    const december = after.find((entry) => entry.id === split?.newChain.id);
    expect(await store.listEventNodes(december?.id ?? "")).toHaveLength(2);
    expect(await store.listEventNodes(chain.id)).toHaveLength(5);
  });

  it("merges multiple chains, seeds a chain from one email with related backfill, and cleans junk without touching mail", async () => {
    const store = makeStore();
    await seedConfig(store);
    const now = Date.now();
    const cbdEmails = [
      makeEmail("seed-1", { subject: "CBD College enrollment", sender: "admin@cbdcollege.edu.au", receivedAt: now - 4 * DAY }),
      makeEmail("seed-2", { subject: "CBD College USI", sender: "admin@cbdcollege.edu.au", receivedAt: now - 3 * DAY }),
      makeEmail("seed-3", { subject: "CBD College timetable", sender: "admin@cbdcollege.edu.au", receivedAt: now - 2 * DAY }),
      makeEmail("seed-4", { subject: "CBD College fees", sender: "admin@cbdcollege.edu.au", receivedAt: now - 1 * DAY }),
    ];
    await store.emails.bulkPut(cbdEmails);
    await store.items.bulkPut(cbdEmails.map((email) => makeItem(`i-${email.id}`, email.id, { title: email.subject, receivedAt: email.receivedAt })));

    const related = await findRelatedEmailsForChainSeed(store, "seed-1");
    expect(related.map((email) => email.id).sort()).toEqual(["seed-2", "seed-3", "seed-4"]);
    const created = await createChainFromEmail(store, {
      seedEmailId: "seed-1",
      relatedEmailIds: related.map((email) => email.id),
      title: "CBD College enrollment",
    });
    expect(created.boundCount).toBe(4);
    expect(created.chain.boundEmailIds.sort()).toEqual(["seed-1", "seed-2", "seed-3", "seed-4"]);
    const createdNodes = await store.listEventNodes(created.chain.id);
    expect(createdNodes).toHaveLength(4);
    expect(new Set(createdNodes.map((node) => node.title))).toEqual(new Set([
      "CBD College enrollment", "CBD College fees", "CBD College timetable", "CBD College USI",
    ]));

    const extraA = await createEventChain(store, { title: "A chain", canonicalStage: "planning", initialNote: "A" });
    const extraB = await createEventChain(store, { title: "B chain", canonicalStage: "planning", initialNote: "B" });
    const merged = await mergeMultipleEventChains(store, [extraA.chain.id, extraB.chain.id], created.chain.id, "CBD College merged");
    expect(merged?.title).toBe("CBD College merged");
    expect(await store.event_chains.get(extraA.chain.id)).toBeUndefined();
    expect(await store.event_chains.get(extraB.chain.id)).toBeUndefined();
    expect(await store.listEventNodes(created.chain.id)).toHaveLength(6);

    await store.emails.put(makeEmail("junk-receipt", { subject: "Your settled receipt", sender: "shop@example.test", receivedAt: now - 5 * DAY }));
    await store.items.put(makeItem("i-junk-receipt", "junk-receipt", { title: "Settled receipt", summary: "Receipt paid", receivedAt: now - 5 * DAY }));
    await store.putEventNode(makeNode({ id: "junk-receipt-node", chainId: "junk_receipt_chain", emailId: "junk-receipt", title: "Settled receipt", occurredAt: now - 5 * DAY }));
    await store.putEventChain(makeChain({ id: "junk_receipt_chain", topicKey: "junk-receipt", title: "Settled receipt", canonicalStage: "completed", boundEmailIds: [], lastActivityAt: now - 5 * DAY }));
    await store.putEventChain(makeChain({ id: "junk_ghost", topicKey: "junk-ghost", title: "Ghost", canonicalStage: "active", boundEmailIds: [], lastActivityAt: now }));
    const mailBefore = await store.emails.count();
    const cleaned = await cleanJunkEventChains(store);
    console.info(`[phase59] junk cleanup removed ${cleaned.removedChainCount} chains and ${cleaned.removedNodeCount} nodes`);
    expect(cleaned.removedChainCount).toBeGreaterThanOrEqual(2);
    expect(await store.event_chains.get("junk_receipt_chain")).toBeUndefined();
    expect(await store.event_chains.get("junk_ghost")).toBeUndefined();
    expect(await store.event_chains.get(created.chain.id)).toBeDefined();
    expect(await store.emails.count()).toBe(mailBefore);
  });
  it("applies Copilot event chain operations and restores every chain, node, and the chain mode on undo", async () => {
    await seedConfig(runtimeStore);
    const now = Date.now();
    const chain = makeChain({
      id: "copilot_chain", topicKey: "copilot-elevator", title: "Copilot elevator", canonicalStage: "active",
      statusLabel: "In Progress", manualRank: 10, boundEmailIds: ["copilot-mail"], lastActivityAt: now - DAY,
    });
    await runtimeStore.putEventChain(chain);
    const node = makeNode({ id: "copilot_node", chainId: chain.id, emailId: "copilot-mail", title: "Original progress", occurredAt: now - DAY });
    await runtimeStore.putEventNode(node);
    await runtimeStore.putEventChain(makeChain({ id: "copilot_ghost", topicKey: "copilot-ghost", title: "Ghost", canonicalStage: "active", boundEmailIds: [], lastActivityAt: now }));

    const beforeChains = await runtimeStore.event_chains.toArray();
    const beforeNodes = await runtimeStore.event_nodes.toArray();
    const session = chatActions.createSession("Phase 5.9 chain ops");
    const turnId = "turn_chain_ops";
    const proposal: ToolProposal = {
      id: "proposal_chain_ops",
      tool: "propose_event_chain_update",
      kind: "event_chain_update",
      status: "pending",
      summary: "Phase 5.9 event chain operations",
      payload: {
        operations: [
          { action: "set_chain_mode", mode: "update_only" },
          { action: "create_chain", title: "Copilot planning chain", topicKey: "copilot-planning", canonicalStage: "planning" },
          { action: "update_event_node", nodeId: "copilot_node", title: "Renamed progress" },
          { action: "split_chain", sourceChainId: chain.id, nodeIds: ["copilot_node"], newTitle: "Copilot split branch" },
          { action: "clean_junk_chains" },
        ],
      },
    };
    chatActions.appendTurn(session.id, { id: turnId, role: "assistant", content: "", createdAt: Date.now(), proposals: [proposal] });

    await applyProposal(proposal, "en-US", { sessionId: session.id, turnId, recordDelta: false });
    const appliedConfig = await runtimeStore.getConfig();
    expect(appliedConfig.global.event_chain_mode).toBe("update_only");
    expect((await runtimeStore.listEventChains({})).some((entry) => entry.title === "Copilot planning chain")).toBe(true);
    expect(await runtimeStore.event_chains.get("copilot_ghost")).toBeUndefined();
    const splitChains = (await runtimeStore.listEventChains({})).filter((entry) => entry.title === "Copilot split branch");
    expect(splitChains).toHaveLength(1);
    const movedNode = (await runtimeStore.event_nodes.toArray()).find((entry) => entry.id === "copilot_node");
    expect(movedNode?.title).toBe("Renamed progress");

    await undoToolProposal(session.id, turnId, proposal.id);
    const restoredConfig = await runtimeStore.getConfig();
    expect(restoredConfig.global.event_chain_mode).toBe("auto");
    const restoredChains = await runtimeStore.event_chains.toArray();
    const restoredNodes = await runtimeStore.event_nodes.toArray();
    expect(restoredChains.map((entry) => entry.id).sort()).toEqual(beforeChains.map((entry) => entry.id).sort());
    expect(restoredNodes.map((entry) => entry.id).sort()).toEqual(beforeNodes.map((entry) => entry.id).sort());
    expect((await runtimeStore.event_nodes.get("copilot_node"))?.title).toBe("Original progress");
    expect(await runtimeStore.event_chains.get("copilot_ghost")).toBeDefined();
  });
});

describe("Phase 5.9 four-thousand-email HomePage incremental rendering benchmark", () => {
  it("mounts 50 cards for 4,200 emails, appends to 100 on scroll, and filters under budget", async () => {
    const total = 4_200;
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    const itemsByEmail = new Map<string, ExtractedItem[]>();
    for (let index = 0; index < total; index += 1) {
      const id = `bench-${String(index).padStart(4, "0")}`;
      const email = makeEmail(id, {
        subject: `Benchmark message ${index}`,
        sender: `sender${index % 37}@bench.test`,
        receivedAt: now - index * 60_000,
        status: "tier2_done",
      });
      const item = makeItem(`${id}::item`, id, {
        title: `Benchmark item ${index}`,
        summary: `Benchmark summary ${index}`,
        reason: `Benchmark reason ${index}`,
        receivedAt: email.receivedAt,
      });
      emails.push(email);
      items.push(item);
      itemsByEmail.set(id, [item]);
    }

    const renderStart = performance.now();
    const view = await render(
      <InboxListPane
        emails={emails}
        itemsByEmail={itemsByEmail}
        rules={[]}
        selectedEmailId={null}
        activeAccount={null}
        onSelectAccount={() => undefined}
        onSelectEmail={() => undefined}
        onOpenClient={() => undefined}
        locale="en-US"
      />,
    );
    const renderElapsed = performance.now() - renderStart;
    const cardCount = (): number => view.container.querySelectorAll('[data-testid="inbox-email-card"]').length;
    expect(cardCount()).toBe(50);
    expect(cardCount()).toBeLessThanOrEqual(60);
    const sentinel = byTestId<HTMLButtonElement>(view.container, "inbox-load-more");
    expect(sentinel?.textContent ?? "").toMatch(/4[,\s]?200/);

    const scroll = byTestId<HTMLDivElement>(view.container, "inbox-scroll-container");
    expect(scroll).not.toBeNull();
    if (scroll !== null) {
      Object.defineProperty(scroll, "scrollHeight", { configurable: true, value: 1_000 });
      Object.defineProperty(scroll, "clientHeight", { configurable: true, value: 500 });
      Object.defineProperty(scroll, "scrollTop", { configurable: true, writable: true, value: 500 });
      await act(async () => { scroll.dispatchEvent(new Event("scroll", { bubbles: true })); });
      await flush(3);
    }
    if (cardCount() === 50) {
      const loadMore = byTestId<HTMLButtonElement>(view.container, "inbox-load-more");
      await act(async () => { loadMore?.click(); });
      await flush(3);
    }
    expect(cardCount()).toBe(100);

    const search = view.container.querySelector<HTMLInputElement>("input");
    expect(search).not.toBeNull();
    const filterStart = performance.now();
    await act(async () => { if (search !== null) setInputValue(search, "benchmark item 4199"); });
    const filteredCount = cardCount();
    const filterElapsed = performance.now() - filterStart;
    expect(filteredCount).toBeLessThanOrEqual(50);

    const ranked = filterAndRankEmails(emails, itemsByEmail, [], { activeAccount: null, searchQuery: "benchmark item 4199", filters: EMPTY_INBOX_FILTERS });
    expect(ranked.length).toBeLessThanOrEqual(50);
    const pureStart = performance.now();
    const fastRanked = filterAndRankEmails(emails, itemsByEmail, [], { activeAccount: "acc", searchQuery: "", filters: EMPTY_INBOX_FILTERS });
    const pureSlice = fastRanked.slice(0, 50);
    const pureElapsed = performance.now() - pureStart;
    expect(pureSlice.length).toBe(50);
    expect(filterElapsed).toBeLessThan(250);
    expect(pureElapsed).toBeLessThan(50);

    await runtimeStore.emails.bulkPut(emails.map((email) => ({ ...email })));
    await runtimeStore.items.bulkPut(items.map((item) => ({ ...item })));
    uiActions.setViewportContext({ selected_email_id: null, active_account: null });
    const homeStart = performance.now();
    const home = await render(<HomePage locale="en-US" />);
    await waitUntil(() => home.container.querySelectorAll('[data-testid="inbox-email-card"]').length === 50, 15_000);
    const homeElapsed = performance.now() - homeStart;
    expect(home.container.querySelectorAll('[data-testid="inbox-email-card"]').length).toBe(50);
    expect(home.container.textContent ?? "").toMatch(/4[,\s]?200/);

    console.info("[phase59] benchmark summary", {
      emails: total,
      inboxListMountMs: Number(renderElapsed.toFixed(1)),
      initialCards: 50,
      cardsAfterScroll: 100,
      filterMs: Number(filterElapsed.toFixed(1)),
      pureFilterSliceMs: Number(pureElapsed.toFixed(2)),
      homePageMountMs: Number(homeElapsed.toFixed(1)),
      homeCards: 50,
    });
  }, 90_000);
});