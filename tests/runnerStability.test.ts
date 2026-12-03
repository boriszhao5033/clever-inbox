import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MOCK_EMAILS, MockAdapter } from "../src/adapters/mock";
import { runRerunAI, runSyncNew } from "../src/core/runner";
import { CleverInboxStore } from "../src/core/store";
import type { RawEmail } from "../src/types/adapter";
import type { ModelSlotConfig } from "../src/types/config";

interface CapturedCall { system: string; user: string; }
type Responder = (call: CapturedCall) => Response;
const SLOT: ModelSlotConfig = { slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" };
const BODY = "This email contains routine project updates and meeting notes. ".repeat(12);
const stores: CleverInboxStore[] = [];
let dbCounter = 0;
function createStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`RunnerStability-${dbCounter}`);
  stores.push(store);
  return store;
}
afterEach(async () => { for (const store of stores.splice(0)) await store.delete(); });
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected value");
  return value;
}
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function textOf(message: unknown): string {
  if (!isRecord(message)) return "";
  return typeof message["content"] === "string" ? message["content"] : "";
}
function createFetch(responder: Responder): { fetchImpl: typeof fetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    let parsed: unknown;
    try { parsed = JSON.parse(typeof init?.body === "string" ? init.body : "") as unknown; } catch { parsed = undefined; }
    const messages = isRecord(parsed) && Array.isArray(parsed["messages"]) ? parsed["messages"] : [];
    const pick = (role: string): string => messages.filter((message) => isRecord(message) && message["role"] === role).map(textOf).join("\n");
    const call = { system: pick("system"), user: pick("user") };
    calls.push(call);
    return responder(call);
  };
  return { fetchImpl, calls };
}
const reply = (status: number, body: string): Response => ({ status, ok: status >= 200 && status < 300, text: async () => body } as Response);
const okContent = (content: string): Response => reply(200, JSON.stringify({ choices: [{ message: { content } }] }));
const tier1Json = (events: readonly unknown[]): string => JSON.stringify({ is_pure_spam: false, atomic_events: events });
const event = (title: string, importance: number): unknown => ({ temp_title: title, excerpt: `${title} excerpt`, importance_score: importance, matched_rule_id: null, link_keys: [] });
const tier2Json = (summary: string): string => JSON.stringify({ title: "Extracted", summary, reason: "reason", deadline: null, action_url: null, fields: {} });
function makeRaw(id: string, subject: string, body: string): RawEmail {
  return { id, platformMessageId: id, headerMessageId: `<${id}@test.local>`, accountId: "acc_test", accountName: "Test", folderName: "Inbox",
    folderType: "inbox", subject, sender: `${id}@test.local`, receivedAt: 1_000 + id.length, htmlBody: `<p>${body}</p>`, textBody: body,
    inlineImageCount: 0, largeImages: [], attachments: [] };
}
async function seedSlots(store: CleverInboxStore): Promise<void> {
  await store.saveSecret(SLOT);
  await store.saveSecret({ ...SLOT, slot: "tier2" });
}
function isTier1(call: CapturedCall): boolean { return call.system.includes("Tier 1 catalog router"); }
function isTier2(call: CapturedCall): boolean { return call.system.includes("Tier 2 field extractor"); }
function isVision(call: CapturedCall): boolean { return call.system.includes("vision transcription assistant"); }

describe("runner stability", () => {
  it("preserves the tier1 checkpoint on tier2 failure and waits for explicit rerun", async () => {
    const store = createStore(); await seedSlots(store);
    const adapter = new MockAdapter([makeRaw("checkpoint", "Checkpoint Email", BODY)]);
    const failing = createFetch((call) => {
      if (isTier1(call)) return okContent(tier1Json([event("Important event", 8)]));
      if (isTier2(call)) return reply(500, "{}");
      return reply(500, "{}");
    });
    const first = await runSyncNew({ store, adapter, llmOptions: { fetchImpl: failing.fetchImpl, baseBackoffMs: 1, maxRetries: 0 } });
    expect(first).toMatchObject({ processedCount: 0, failedCount: 1 });
    const email = must((await store.emails.toArray())[0]);
    expect(email.status).toBe("tier1_done");
    expect(email.errorCode).toBe("LLMHttpError");
    const pending = await store.items.where("emailId").equals(email.id).toArray();
    expect(pending.map((item) => item.ext["tier1Pending"])).toEqual([true]);
    const callsBefore = failing.calls.length;
    const second = await runSyncNew({ store, adapter, llmOptions: { fetchImpl: failing.fetchImpl, baseBackoffMs: 1, maxRetries: 0 } });
    expect(second).toMatchObject({ processedCount: 0, failedCount: 0 });
    expect(failing.calls.length).toBe(callsBefore);
    const success = createFetch((call) => isTier2(call) ? okContent(tier2Json("Retried successfully")) : reply(500, "{}"));
    const rerun = await runRerunAI({ store, adapter, llmOptions: { fetchImpl: success.fetchImpl, baseBackoffMs: 1 } }, [email.id]);
    expect(rerun).toMatchObject({ processedCount: 1, failedCount: 0 });
    expect(success.calls.every((call) => isTier2(call))).toBe(true);
    expect((await store.emails.get(email.id))?.status).toBe("tier2_done");
  });

  it("reruns non-destructively, deduplicates ids, and keeps manual ignore state", async () => {
    const store = createStore(); await seedSlots(store);
    const adapter = new MockAdapter([makeRaw("rerun-safe", "Rerun Safe", BODY)]);
    const ok = createFetch((call) => {
      if (isTier1(call)) return okContent(tier1Json([event("Original event", 8)]));
      if (isTier2(call)) return okContent(tier2Json("Original summary"));
      return reply(500, "{}");
    });
    await runSyncNew({ store, adapter, llmOptions: { fetchImpl: ok.fetchImpl, baseBackoffMs: 1 } });
    const email = must((await store.emails.toArray())[0]);
    const originalItems = await store.items.where("emailId").equals(email.id).toArray();
    expect(originalItems).toHaveLength(1);
    await store.setIgnored({ emailIds: [email.id] }, true);
    const failing = createFetch((call) => {
      if (isTier1(call)) return okContent(tier1Json([event("Replacement event", 8)]));
      if (isTier2(call)) return reply(500, "{}");
      return reply(500, "{}");
    });
    const rerun = await runRerunAI({ store, adapter, llmOptions: { fetchImpl: failing.fetchImpl, baseBackoffMs: 1, maxRetries: 0 } }, [email.id, email.id]);
    expect(rerun).toMatchObject({ processedCount: 0, failedCount: 1 });
    expect(failing.calls.filter(isTier1)).toHaveLength(1);
    const afterFailure = await store.items.where("emailId").equals(email.id).toArray();
    expect(afterFailure.map((item) => item.id)).toEqual(originalItems.map((item) => item.id));
    const restored = must(await store.emails.get(email.id));
    expect(restored.status).toBe("tier2_done");
    expect(restored.isIgnored).toBe(true);
    expect(restored.errorCode).toBe("LLMHttpError");
    const unparseable = createFetch((call) => isTier1(call) ? okContent(tier1Json([event("Broken event", 8)])) : okContent("not json at all"));
    const parseRerun = await runRerunAI({ store, adapter, llmOptions: { fetchImpl: unparseable.fetchImpl, baseBackoffMs: 1 } }, [email.id]);
    expect(parseRerun).toMatchObject({ processedCount: 0, failedCount: 1 });
    const afterParseFailure = await store.items.where("emailId").equals(email.id).toArray();
    expect(afterParseFailure.map((item) => item.id)).toEqual(originalItems.map((item) => item.id));
    expect((await store.emails.get(email.id))?.status).toBe("tier2_done");
  });

  it("isolates throwing onProgress callbacks from email processing", async () => {
    const store = createStore(); await seedSlots(store);
    const adapter = new MockAdapter([makeRaw("progress", "Progress Email", BODY)]);
    const llm = createFetch((call) => {
      if (isTier1(call)) return okContent(tier1Json([event("Progress event", 8)]));
      if (isTier2(call)) return okContent(tier2Json("Progress summary"));
      return reply(500, "{}");
    });
    const result = await runSyncNew({ store, adapter, llmOptions: { fetchImpl: llm.fetchImpl, baseBackoffMs: 1 } },
      { onProgress: () => { throw new Error("UI callback failed"); } });
    expect(result).toMatchObject({ processedCount: 1, failedCount: 0 });
    expect((await store.emails.toArray())[0]?.status).toBe("tier2_done");
  });

  it("uses the cleaner OTP code instead of re-running a different heuristic", async () => {
    const store = createStore(); await seedSlots(store);
    const raw = makeRaw("otp-consistency", "Account notice", "Reference AB12CD. Some unrelated words here. Your verification code is 778899.");
    const unused = createFetch(() => reply(500, "{}"));
    await runSyncNew({ store, adapter: new MockAdapter([raw]), llmOptions: { fetchImpl: unused.fetchImpl, baseBackoffMs: 1 } });
    expect(unused.calls).toHaveLength(0);
    const items = await store.items.toArray();
    expect(items.map((item) => item.fields["otp_or_ref"])).toEqual(["778899"]);
    expect(items[0]?.summary).toContain("778899");
  });

  it("stores vision transcription independently and overwrites it on rerun", async () => {
    const store = createStore(); await seedSlots(store);
    const base = await store.getConfig();
    await store.config.put({ key: "active", config: { ...base, global: { ...base.global, auto_vision_for_image_only: true } }, updatedAt: Date.now() });
    const raw = must(DEFAULT_MOCK_EMAILS[4]);
    const adapter = new MockAdapter([raw]);
    const llm = createFetch((call) => {
      if (isVision(call)) return okContent("VISION_TRANSCRIPTION");
      if (isTier1(call)) return okContent(tier1Json([event("Poster", 8)]));
      if (isTier2(call)) return okContent(tier2Json("Poster summary"));
      return reply(500, "{}");
    });
    const options = { fetchImpl: llm.fetchImpl, baseBackoffMs: 1 };
    await runSyncNew({ store, adapter, llmOptions: options });
    const first = must((await store.emails.toArray())[0]);
    expect(first.visionTranscription).toBe("VISION_TRANSCRIPTION");
    expect(first.cleanMarkdown).not.toContain("VISION_TRANSCRIPTION");
    expect(first.rawPlainText).not.toContain("VISION_TRANSCRIPTION");
    const rerun = await runRerunAI({ store, adapter, llmOptions: options }, [first.id]);
    expect(rerun).toMatchObject({ processedCount: 1, failedCount: 0 });
    const second = must(await store.emails.get(first.id));
    expect(second.visionTranscription).toBe("VISION_TRANSCRIPTION");
    expect(second.cleanMarkdown).not.toContain("VISION_TRANSCRIPTION");
    expect(second.rawPlainText).not.toContain("VISION_TRANSCRIPTION");
    expect(llm.calls.filter(isVision)).toHaveLength(2);
  });
});
