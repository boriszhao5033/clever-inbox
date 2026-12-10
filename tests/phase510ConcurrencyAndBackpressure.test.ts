import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  LiveEventChainRegistry,
  MockAdapter,
  callTextLLM,
  createCoreEngine,
  createDefaultConfig,
  isStage2ChainNoise,
  stage2AffinityKey,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type MailAdapter,
  type RawEmail,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { createPipelineEngine } from "../src/ui/services/pipelineEngine";
import {
  configureRateGovernorForTests,
  createGovernedFetch,
  getRateGovernorSnapshot,
  resetRateGovernor,
} from "../src/ui/services/llmRateGovernor";
import {
  evictStructuredCache,
  getStructuredCacheSize,
  rememberStructured,
} from "../src/ui/services/bodyBackfillService";
import { cleanEmailStructured } from "../src/ui/services/emailContentCleaner";
import { resetDataRepairState, runDataRepairJob, stopDataRepairJob } from "../src/ui/services/dataRepairEngine";
import { reconcileEventChains } from "../src/ui/services/eventChainService";
import { stopActiveJob } from "../src/ui/services/runtime";

const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };
const DAY = 86_400_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox", subject: `Subject ${id}`,
    sender: "sender@example.test", receivedAt: Date.now() - 3_600_000,
    cleanMarkdown: `${id} routine project update body text`, rawPlainText: `${id} routine project update body text`,
    linkMap: {}, attachments: [], inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "fetched", syncBatchId: "batch-510b", isIgnored: false, ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-510b", receivedAt: Date.now() - 3_600_000,
    title: `T-${emailId}`, summary: `Routine summary for ${emailId}`, reason: "Routine update",
    importanceScore: 5, deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function completion(content: string, status = 200): Response {
  const ok = status >= 200 && status < 300;
  const body = ok
    ? JSON.stringify({ id: "cmp", object: "chat.completion", choices: [{ index: 0, message: { role: "assistant", content } }], usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 } })
    : JSON.stringify({ error: { message: `status ${status}` } });
  return new Response(body, { status, headers: { "content-type": "application/json" } });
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

const openStores: CleverInboxStore[] = [];

function makeStore(name: string): CleverInboxStore {
  const store = new CleverInboxStore(name);
  openStores.push(store);
  return store;
}

async function seedEngine(store: CleverInboxStore): Promise<RulesConfig> {
  const base = createDefaultConfig({ uiLocale: "en-US" });
  const config: RulesConfig = { ...base, global: { ...base.global, output_language: "en-US" } };
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  for (const slot of ["tier1", "tier2", "data_repair"] as const) {
    await store.saveSecret({ ...SLOT_BASE, slot, model: `${slot}-model` });
  }
  return config;
}

function rawFor(id: string, index: number): RawEmail {
  const receivedAt = Date.now() - index * 60_000;
  const subject = `Routine update ${index}`;
  const text = `Routine project update number ${index}. Everything is on track.`;
  return {
    id, platformMessageId: id, headerMessageId: `<${id}@test.local>`, accountId: "acc_sync", accountName: "Sync",
    folderName: "Inbox", folderType: "inbox", subject, sender: "updates@test.local", receivedAt,
    htmlBody: `<p>${text}</p>`, textBody: text, inlineImageCount: 0, largeImages: [], attachments: [],
  };
}

async function waitUntil(predicate: () => boolean, timeoutMs = 5_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitUntil timed out");
    await new Promise<void>((resolve) => setTimeout(resolve, 2));
  }
}

afterEach(async () => {
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  resetRateGovernor();
  vi.unstubAllGlobals();
  evictStructuredCache();
  for (const store of openStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
});

describe("Phase 5.10 event-chain single-writer convergence and noise gate", () => {
  it("collapses concurrent same-org stage-2 workers onto one topic_key and one chain while dropping OTP/receipt/promo noise", async () => {
    const store = makeStore("Phase510BRegistryDB");
    await seedEngine(store);
    const registry = new LiveEventChainRegistry();
    const now = Date.now();
    const sender = "Certification <verify@cbdcollege.edu.au>";
    const topics = [
      "cbdcollege-certification",
      "cbdcollege-certification-2026",
      "cbdcollege-certification-level",
      "cbdcollege-certification-2026-intake",
      "cbdcollege-certification-level-2026",
    ];
    const emails = topics.map((_topic, index) => makeEmail(`cert-${index}`, {
      sender, subject: `CBD College certification enrolment ${index}`, receivedAt: now - index * 60_000,
    }));
    const decisions = await Promise.all(topics.map((topic, index) => {
      const email = emails[index];
      if (email === undefined) throw new Error("missing email");
      return registry.withAffinityLock([`org:cbdcollege`], () => registry.withWriteLock(() => registry.resolveAndRegisterStage2Output({
        email,
        title: `Certification ${index}`,
        summary: `Course certification step ${index} pending review`,
        tags: ["CBD College"],
        topicKey: topic,
        chainTitle: "CBD College Certification",
        canonicalStage: "active",
        statusLabel: "In progress",
        residualNote: null,
        occurredAt: email.receivedAt,
      })));
    }));

    const resolved = new Set(decisions.map((decision) => decision.topicKey));
    expect(resolved.size).toBe(1);
    const standardTopic = decisions[0]?.topicKey ?? null;
    expect(standardTopic).not.toBeNull();
    expect(registry.listRegisteredChains()).toHaveLength(1);

    const noiseEmail = (id: string, subject: string, specialType: StoredEmail["specialType"] = "normal"): StoredEmail =>
      makeEmail(id, { subject, sender: "alerts@shop.example", specialType, cleanMarkdown: subject });
    const noiseOutputs = [
      { email: noiseEmail("noise-otp", "Your verification code is 123456", "otp_fasttrack"), title: "Code", summary: "Your verification code", topicKey: "otp-code" },
      { email: noiseEmail("noise-receipt", "Your receipt - payment received"), title: "Receipt", summary: "Payment received, thank you", topicKey: "receipt-paid" },
      { email: noiseEmail("noise-promo", "Limited time 50% discount sale"), title: "Sale", summary: "Big discount coupon inside", topicKey: "promo-sale" },
    ];
    for (const output of noiseOutputs) {
      expect(isStage2ChainNoise({ email: output.email, title: output.title, summary: output.summary })).toBe(true);
      const decision = await registry.withWriteLock(() => registry.resolveAndRegisterStage2Output({
        email: output.email,
        title: output.title,
        summary: output.summary,
        tags: [],
        topicKey: output.topicKey,
        chainTitle: output.title,
        canonicalStage: "active",
        statusLabel: "Active",
        residualNote: null,
        occurredAt: output.email.receivedAt,
      }));
      expect(decision.topicKey).toBeNull();
      expect(decision.chainId).toBeNull();
    }
    expect(registry.listRegisteredChains()).toHaveLength(1);

    await store.emails.bulkPut(emails.map((email) => ({ ...email, status: "tier2_done" })));
    await store.items.bulkPut(emails.map((email) => makeItem(`${email.id}::i`, email.id, {
      ext: { topic_key: standardTopic, chain_title: "CBD College Certification", canonical_stage: "active" },
    })));
    await reconcileEventChains(store, { outputLanguage: "en-US", nowMs: now });
    const chains = await store.listEventChains({ includeArchived: false });
    const certChains = chains.filter((chain) => chain.topicKey === standardTopic);
    expect(certChains).toHaveLength(1);
    expect(chains).toHaveLength(1);
  }, 60_000);
});

describe("Phase 5.10 generation epoch cancellation fence", () => {
  it("drops all Dexie writes when a job is stopped while a slow LLM response is still in flight", async () => {
    const store = makeStore("Phase510BEpochDB");
    await seedEngine(store);
    const ids = ["fence-0", "fence-1", "fence-2"];
    await store.emails.bulkPut(ids.map((id) => makeEmail(id, { status: "fetched" })));

    let entered = false;
    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const fetchImpl: typeof fetch = async (_input, init) => {
      const { system, user } = parsePrompt(init);
      if (!entered) { entered = true; await gate; }
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        return completion(JSON.stringify({ results: batchIds.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: `Body ${id}`, importance_score: 9, matched_rule_id: null, link_keys: [], needs_deep_extraction: true }] })) }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        return completion(JSON.stringify({ results: keys.map((entry) => ({ item_key: entry.itemKey, title: "T", summary: `GHOST-${entry.emailId}`, reason: "R", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null })) }));
      }
      return completion(JSON.stringify({ title: "T", summary: "GHOST", reason: "R", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null }));
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    const job = engine.rerunAI(ids);
    await waitUntil(() => entered);
    stopActiveJob();
    release();
    await job;

    for (const id of ids) {
      const email = await store.emails.get(id);
      expect(email?.status).not.toBe("tier2_done");
      const saved = await store.items.where("emailId").equals(id).toArray();
      expect(saved).toHaveLength(0);
    }
    const anyGhost = (await store.items.toArray()).some((item) => item.summary.startsWith("GHOST-"));
    expect(anyGhost).toBe(false);
  }, 60_000);
});

describe("Phase 5.10 bounded sliding-window prefetch and structured cache backpressure", () => {
  it("keeps concurrent getRaw bounded and the structured cache within 64 while syncing 300+ mails", async () => {
    const store = makeStore("Phase510BBackpressureDB");
    await seedEngine(store);
    const total = 312;
    const raws = Array.from({ length: total }, (_unused, index) => rawFor(`bp-${String(index).padStart(3, "0")}`, index));
    let inFlight = 0;
    let maxInFlight = 0;
    let maxCache = 0;
    const adapter: MailAdapter = {
      listNew: async () => raws.map((raw) => ({
        id: raw.id, platformMessageId: raw.platformMessageId, headerMessageId: raw.headerMessageId,
        accountId: raw.accountId, accountName: raw.accountName, folderId: raw.folderId, folderName: raw.folderName,
        folderType: raw.folderType, subject: raw.subject, sender: raw.sender, receivedAt: raw.receivedAt,
      })),
      getRaw: async (messageId: string) => {
        inFlight += 1;
        maxInFlight = Math.max(maxInFlight, inFlight);
        const raw = raws.find((entry) => entry.platformMessageId === messageId) ?? raws[0];
        if (raw === undefined) throw new Error("missing raw");
        await new Promise<void>((resolve) => setTimeout(resolve, 1));
        rememberStructured(String(messageId), cleanEmailStructured(raw));
        maxCache = Math.max(maxCache, getStructuredCacheSize());
        inFlight -= 1;
        return raw;
      },
      openInClient: async () => undefined,
      listAccounts: async () => [{ id: "acc_sync", name: "Sync" }],
    };
    const fetchImpl: typeof fetch = async (_input, init) => {
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        return completion(JSON.stringify({ results: batchIds.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: `E-${id}`, importance_score: 9, matched_rule_id: null, link_keys: [], needs_deep_extraction: true }] })) }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        return completion(JSON.stringify({ results: keys.map((entry) => ({ item_key: entry.itemKey, title: "T", summary: `Summary ${entry.emailId} routine update`, reason: "R", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null })) }));
      }
      if (system.includes("Tier 1 catalog router")) {
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "T", excerpt: "E", importance_score: 9, matched_rule_id: null, link_keys: [], needs_deep_extraction: true }] }));
      }
      return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null }));
    };
    const rawEngine = createCoreEngine({ store, adapter, initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    const pipeline = createPipelineEngine({ rawEngine, store, adapter, locale: "en-US" });
    const result = await pipeline.syncNew({});

    expect(result.aborted).not.toBe(true);
    expect(maxInFlight).toBeLessThanOrEqual(20);
    expect(maxCache).toBeLessThanOrEqual(64);
    expect(getStructuredCacheSize()).toBeLessThanOrEqual(64);
    const done = await store.emails.filter((email) => email.status === "tier2_done").toArray();
    expect(done.length).toBe(total);
  }, 180_000);
});

describe("Phase 5.10 rate-governor cooldown decoupled from per-request timeout", () => {
  it("does not raise LLMTimeoutError when an HTTP 429 cooldown exceeds timeoutMs", async () => {
    configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [120, 200], maxRateLimitRetries: 6 });
    const timestamps: number[] = [];
    const baseFetch: typeof fetch = async () => {
      timestamps.push(Date.now());
      if (timestamps.length === 1) return completion("{}", 429);
      return completion("OK");
    };
    const governed = createGovernedFetch(baseFetch);
    const slot = { ...SLOT_BASE, slot: "tier1" as const, model: "tier1-model" };
    const text = await callTextLLM(slot, [{ role: "user", content: "ping" }], {
      fetchImpl: governed, timeoutMs: 40, maxRetries: 0, baseBackoffMs: 0,
    });
    expect(text).toBe("OK");
    expect(timestamps).toHaveLength(2);
    const gap = (timestamps[1] ?? 0) - (timestamps[0] ?? 0);
    expect(gap).toBeGreaterThanOrEqual(90);
    expect(getRateGovernorSnapshot().currentConcurrency).toBeGreaterThanOrEqual(1);
  }, 30_000);
});

describe("Phase 5.10 zero-LLM smart audit after first sync", () => {
  it("skips 100% of freshly synced mail with no audit LLM requests when repair_sig matches", async () => {
    const store = makeStore("Phase510BZeroAuditDB");
    await seedEngine(store);
    const total = 6;
    const raws = Array.from({ length: total }, (_unused, index) => rawFor(`audit-${index}`, index));
    const adapter = new MockAdapter(raws);
    const syncFetch: typeof fetch = async (_input, init) => {
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        return completion(JSON.stringify({ results: batchIds.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: `Routine update ${id}`, importance_score: 9, matched_rule_id: null, link_keys: [], needs_deep_extraction: true }] })) }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        return completion(JSON.stringify({ results: keys.map((entry) => ({ item_key: entry.itemKey, title: "Routine update", summary: `Routine update summary for ${entry.emailId}`, reason: "Routine update", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null })) }));
      }
      if (system.includes("Tier 1 catalog router")) {
        return completion(JSON.stringify({ is_pure_spam: false, atomic_events: [{ temp_title: "T", excerpt: "E", importance_score: 9, matched_rule_id: null, link_keys: [], needs_deep_extraction: true }] }));
      }
      return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [], topic_key: null, chain_title: null, canonical_stage: null, status_label: null, residual_note: null }));
    };
    const rawEngine = createCoreEngine({ store, adapter, initialLocale: "en-US", llmOptions: { fetchImpl: syncFetch, baseBackoffMs: 0, maxRetries: 0 } });
    const pipeline = createPipelineEngine({ rawEngine, store, adapter, locale: "en-US" });
    await pipeline.syncNew({});

    const synced = await store.items.toArray();
    expect(synced.length).toBeGreaterThan(0);
    expect(synced.every((item) => typeof item.ext["repair_sig"] === "string")).toBe(true);

    let auditCalls = 0;
    const auditFetch: typeof fetch = async () => {
      auditCalls += 1;
      return completion("{}");
    };
    const progress = await runDataRepairJob({
      mode: "smart_layered_audit",
      scope: { range: "all" },
      store,
      engine: pipeline,
      fetchImpl: auditFetch,
      bypassSoftCap: true,
      locale: "en-US",
    });
    expect(auditCalls).toBe(0);
    expect(progress.auditedCount).toBe(total);
    expect(progress.skippedCount).toBe(total);
    expect(progress.repairedCount).toBe(0);
    expect(progress.failedCount).toBe(0);
    expect(progress.paused).toBe(false);
  }, 120_000);
});
describe("Phase 5.10 wide-portal affinity keys and prefix-merge guards", () => {
  it("separates same-org different-course stage-2 affinity keys while keeping repeats stable", () => {
    const base = makeEmail("aff-0", { sender: "UNSW <noreply@unsw.edu.au>" });
    const courseA = stage2AffinityKey({ email: { ...base, subject: "COMP2521 assessment schedule" }, title: "COMP2521 assessment" });
    const courseB = stage2AffinityKey({ email: { ...base, subject: "FINS1613 exam timetable" }, title: "FINS1613 exam" });
    expect(courseA.startsWith("org:unsw:")).toBe(true);
    expect(courseB.startsWith("org:unsw:")).toBe(true);
    expect(courseA).not.toBe(courseB);
    expect(stage2AffinityKey({ email: { ...base, subject: "COMP2521 assessment schedule" }, title: "COMP2521 assessment" })).toBe(courseA);
    const freemail = stage2AffinityKey({ email: { ...base, sender: "Someone <someone@gmail.com>", subject: "Elevator repair notice" }, title: "Elevator repair" });
    expect(freemail.startsWith("subj:")).toBe(true);
  });

  it("only prefix-merges hyphenated continuations that carry at least one distinctive token", async () => {
    const seed = (id: string): StoredEmail => makeEmail(id, { sender: "alerts@gmail.com", receivedAt: Date.now() - 60_000 });
    const register = async (registry: LiveEventChainRegistry, email: StoredEmail, topicKey: string, chainTitle: string) =>
      registry.withWriteLock(() => registry.resolveAndRegisterStage2Output({
        email, title: chainTitle, summary: "Routine project step", tags: [], topicKey, chainTitle,
        canonicalStage: "active", statusLabel: "In progress", residualNote: null, occurredAt: email.receivedAt,
      }));

    const genuine = new LiveEventChainRegistry();
    const opened = await register(genuine, seed("pref-genuine-0"), "cbdcollege", "Alpha");
    const continuation = await register(genuine, seed("pref-genuine-1"), "cbdcollege-2026", "Beta");
    expect(opened.chainId).not.toBeNull();
    expect(continuation.chainId).toBe(opened.chainId);
    expect(genuine.listRegisteredChains()).toHaveLength(1);

    const generic = new LiveEventChainRegistry();
    await register(generic, seed("pref-generic-0"), "notice", "Alpha");
    await register(generic, seed("pref-generic-1"), "notice-2026-fees", "Beta");
    expect(generic.listRegisteredChains()).toHaveLength(2);

    const glued = new LiveEventChainRegistry();
    await register(glued, seed("pref-glued-0"), "cbdcollege", "Alpha");
    await register(glued, seed("pref-glued-1"), "cbdcollegex-fees", "Beta");
    expect(glued.listRegisteredChains()).toHaveLength(2);
  });

  it("never snowballs unrelated wide-portal mail into stage 2 when an active unsw chain exists", async () => {
    const store = makeStore("Phase510BSnowballDB");
    await seedEngine(store);
    const now = Date.now();
    const bound = makeEmail("snow-bound", {
      sender: "UNSW <noreply@unsw.edu.au>", subject: "UNSW COMP2521 enrolment confirmation",
      receivedAt: now - 3 * 3_600_000, status: "tier2_done",
    });
    await store.emails.put(bound);
    const chain: EventChainRecord = {
      id: "snow-chain", topicKey: "unsw-comp2521-enrolment", title: "UNSW COMP2521 enrolment confirmation",
      projectId: null, canonicalStage: "active", statusLabel: "In progress", manualRank: 0,
      boundEmailIds: [bound.id], unboundEmailIds: [], lastActivityAt: bound.receivedAt,
      createdAt: bound.receivedAt - 5 * DAY, updatedAt: bound.receivedAt,
    };
    await store.event_chains.put(chain);
    const node: EventNodeRecord = {
      id: "snow-node", chainId: chain.id, emailId: bound.id, source: "email",
      title: "Enrolment confirmation", occurredAt: bound.receivedAt, createdAt: bound.receivedAt,
    };
    await store.event_nodes.put(node);

    const cases: ReadonlyArray<readonly [string, string, number]> = [
      ["snow-generic", "UNSW campus parking notice update", 30],
      ["snow-one-token", "UNSW confirmation reminders for new students", 50],
      ["snow-promo", "UNSW merchandise sale 50% discount", 70],
      ["snow-receipt", "UNSW receipt payment received for COMP2521 enrolment", 90],
      ["snow-otp", "UNSW COMP2521 enrolment verification code", 180],
      ["snow-related", "UNSW COMP2521 confirmation update", 110],
      ["snow-related-b", "UNSW COMP2521 confirmation reminder", 130],
    ];
    await store.emails.bulkPut(cases.map(([id, subject, minutes]) => makeEmail(id, {
      sender: "UNSW <noreply@unsw.edu.au>", subject, receivedAt: now - minutes * 60_000, status: "fetched",
    })));

    const stage2Seen = new Set<string>();
    const fetchImpl: typeof fetch = async (_input, init) => {
      const { system, user } = parsePrompt(init);
      if (system.includes("[STAGE1_MICRO_BATCH]")) {
        const batchIds = stage1Ids(user);
        return completion(JSON.stringify({ results: batchIds.map((id) => ({ email_id: id, is_pure_spam: false, atomic_events: [{ temp_title: `T-${id}`, excerpt: "Campus update body", importance_score: 2, matched_rule_id: null, link_keys: [], needs_deep_extraction: false }] })) }));
      }
      if (system.includes("[STAGE2_MICRO_BATCH]")) {
        const keys = stage2Keys(user);
        for (const entry of keys) stage2Seen.add(entry.emailId);
        return completion(JSON.stringify({ results: keys.map((entry) => ({ item_key: entry.itemKey, title: "T", summary: `DEEP-${entry.emailId}`, reason: "R", deadline: null, action_url: null, fields: {}, tags: [] })) }));
      }
      return completion(JSON.stringify({ title: "T", summary: "S", reason: "R", deadline: null, action_url: null, fields: {}, tags: [] }));
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), initialLocale: "en-US", llmOptions: { fetchImpl, baseBackoffMs: 0, maxRetries: 0 } });
    await engine.rerunAI(cases.map(([id]) => id));

    expect([...stage2Seen].sort()).toEqual(["snow-related", "snow-related-b"]);
    for (const [id] of cases) {
      const items = await store.items.where("emailId").equals(id).toArray();
      if (id === "snow-related" || id === "snow-related-b") {
        expect(items[0]?.summary).toBe(`DEEP-${id}`);
        expect(items[0]?.ext["fast_tracked"]).not.toBe(true);
      } else {
        expect(items[0]?.ext["fast_tracked"]).toBe(true);
      }
      expect((await store.emails.get(id))?.status).toBe("tier2_done");
    }
  }, 60_000);
});
