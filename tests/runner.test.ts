import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_MOCK_EMAILS, MockAdapter } from "../src/adapters/mock";
import { callStructuredLLM } from "../src/core/llmClient";
import { Tier1OutputSchema } from "../src/core/prompts";
import { runRerunAI, runSyncNew } from "../src/core/runner";
import { CleverInboxStore } from "../src/core/store";
import { createDefaultConfig } from "../src/presets/defaultRules";
import type { EmailCursor, EmailMeta, MailAdapter, RawEmail } from "../src/types/adapter";
import type { ModelSlotConfig, Rule } from "../src/types/config";
import type { StoredEmail } from "../src/types/email";

interface CapturedCall { messages: readonly unknown[]; hasResponseFormat: boolean; }
interface EventSpec { temp_title: string; excerpt: string; importance_score: number; matched_rule_id: string | null; link_keys: string[]; }
type Responder = (call: CapturedCall) => Response;
const SLOT: ModelSlotConfig = { slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" };
const NORMAL_BODY = "This email contains routine project updates and meeting notes. ".repeat(12);
const stores: CleverInboxStore[] = [];
let dbCounter = 0;
function createStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`RunnerTest-${dbCounter}`);
  stores.push(store);
  return store;
}
afterEach(async () => { for (const store of stores.splice(0)) await store.delete(); });
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("expected value");
  return value;
}
function parseRequestBody(raw: string): { messages: readonly unknown[]; hasResponseFormat: boolean } {
  try {
    const value: unknown = JSON.parse(raw);
    if (isRecord(value)) {
      const rawMessages: unknown = value["messages"];
      return { messages: Array.isArray(rawMessages) ? rawMessages : [], hasResponseFormat: value["response_format"] !== undefined };
    }
  } catch {
    return { messages: [], hasResponseFormat: false };
  }
  return { messages: [], hasResponseFormat: false };
}
function messageText(message: unknown): string {
  if (!isRecord(message)) return "";
  const content = message["content"];
  if (typeof content === "string") return content;
  const parts: readonly unknown[] = Array.isArray(content) ? content : [];
  return parts.map((part) => (isRecord(part) && typeof part["text"] === "string" ? part["text"] : "")).join("");
}
function roleText(call: CapturedCall, role: string): string {
  return call.messages.filter((message) => isRecord(message) && message["role"] === role).map(messageText).join("\n");
}
const sys = (call: CapturedCall): string => roleText(call, "system");
const usr = (call: CapturedCall): string => roleText(call, "user");
function createFetch(responder: Responder): { fetchImpl: typeof fetch; calls: CapturedCall[] } {
  const calls: CapturedCall[] = [];
  const fetchImpl: typeof fetch = async (_input, init) => {
    const parsed = parseRequestBody(typeof init?.body === "string" ? init.body : "");
    const call: CapturedCall = { messages: parsed.messages, hasResponseFormat: parsed.hasResponseFormat };
    calls.push(call);
    return responder(call);
  };
  return { fetchImpl, calls };
}
const reply = (status: number, body: string): Response => ({ status, ok: status >= 200 && status < 300, text: async () => body } as Response);
const okContent = (content: string): Response => reply(200, JSON.stringify({ choices: [{ message: { content } }] }));
const event = (title: string, importance: number, ruleId: string | null): EventSpec =>
  ({ temp_title: title, excerpt: `${title} excerpt`, importance_score: importance, matched_rule_id: ruleId, link_keys: [] });
const tier1Json = (isPureSpam: boolean, events: readonly EventSpec[]): string => JSON.stringify({ is_pure_spam: isPureSpam, atomic_events: events });
const tier2Json = (summary: string, fields: Record<string, unknown> = {}): string =>
  JSON.stringify({ title: "Extracted", summary, reason: "reason", deadline: null, action_url: null, fields });
function makeRaw(id: string, subject: string, sender: string, body: string): RawEmail {
  return { id, platformMessageId: id, headerMessageId: `<${id}@test.local>`, accountId: "acc_test", accountName: "Test", folderName: "Inbox",
    folderType: "inbox", subject, sender, receivedAt: 1_000 + id.length, htmlBody: `<p>${body}</p>`, textBody: body,
    inlineImageCount: 0, largeImages: [], attachments: [] };
}
function fixture(index: number): RawEmail {
  const raw = DEFAULT_MOCK_EMAILS[index];
  if (!raw) throw new Error(`missing mock fixture ${index}`);
  return raw;
}
const RENTAL_FIELDS: Rule["custom_fields"] = [
  { key: "address", label: "Address", type: "string", required: true, exact_verify: true, hint: "Full address" },
  { key: "weekly_rent", label: "Weekly Rent", type: "string", required: false, exact_verify: true, hint: "Weekly rent" },
];

function sampleRule(id: string, name: string, overrideSpam: boolean, customFields: Rule["custom_fields"] = []): Rule {
  return { id, name, enabled: true, override_spam: overrideSpam, priority: "medium", match_hint: name, display_mode: "table_row", custom_fields: customFields };
}

async function seedSlots(store: CleverInboxStore): Promise<void> {
  await store.saveSecret(SLOT);
  await store.saveSecret({ ...SLOT, slot: "tier2" });
  const rules = [
    sampleRule("rule_rental", "Rental Listings", true, RENTAL_FIELDS),
    sampleRule("rule_bills_otp", "Bills & Security OTP", false),
  ];
  await store.config.put({ key: "active", config: { ...createDefaultConfig({ uiLocale: "en-US" }), rules }, updatedAt: Date.now() });
}
class CountingAdapter implements MailAdapter {
  public getRawCount = 0;
  private readonly inner: MockAdapter;
  constructor(inner: MockAdapter) { this.inner = inner; }
  listNew(cursors: EmailCursor[], limit?: number): Promise<EmailMeta[]> { return this.inner.listNew(cursors, limit); }
  getRaw(id: string): Promise<RawEmail> { this.getRawCount += 1; return this.inner.getRaw(id); }
  openInClient(id: string): Promise<void> { return this.inner.openInClient(id); }
}
describe("runner", () => {
  it("heals dirty JSON, falls back from response_format 400, retries validation, and stores a parse fallback", async () => {
    let fb = 0;
    const fallback = createFetch(() => (fb++ === 0 ? reply(400, "{}") : okContent(tier1Json(false, []))));
    expect((await callStructuredLLM(SLOT, [{ role: "user", content: "route" }], Tier1OutputSchema, { fetchImpl: fallback.fetchImpl, baseBackoffMs: 1 })).is_pure_spam).toBe(false);
    expect(fallback.calls.map((call) => call.hasResponseFormat)).toEqual([true, false]);
    const fenced = createFetch(() => okContent("```json\n{\"is_pure_spam\": false, \"atomic_events\": [],}\n```"));
    expect((await callStructuredLLM(SLOT, [{ role: "user", content: "route" }], Tier1OutputSchema, { fetchImpl: fenced.fetchImpl, baseBackoffMs: 1 })).is_pure_spam).toBe(false);
    expect(fenced.calls).toHaveLength(1);
    let sc = 0;
    const schema = createFetch(() => okContent(sc++ === 0 ? JSON.stringify({ is_pure_spam: "yes", atomic_events: [] }) : tier1Json(false, [])));
    expect((await callStructuredLLM(SLOT, [{ role: "user", content: "route" }], Tier1OutputSchema, { fetchImpl: schema.fetchImpl, baseBackoffMs: 1 })).is_pure_spam).toBe(false);
    expect(schema.calls).toHaveLength(2);
    expect(usr(must(schema.calls[1]))).toMatch(/failed validation: is_pure_spam/);
    const store = createStore(); await seedSlots(store);
    const broken = createFetch(() => okContent("not json at all"));
    const sync = await runSyncNew({ store, adapter: new MockAdapter([makeRaw("parse", "Parse", "parse@test.local", NORMAL_BODY)]), llmOptions: { fetchImpl: broken.fetchImpl, baseBackoffMs: 1 } });
    expect(sync).toMatchObject({ processedCount: 1, failedCount: 0 });
    const email = must((await store.emails.toArray())[0]);
    const items = await store.items.where("emailId").equals(email.id).toArray();
    expect(email.status).toBe("tier2_done");
    expect(items.map((item) => [item.isParseFallback, item.noticeKey])).toEqual([[true, "email.parse_fallback"]]);
    expect(broken.calls).toHaveLength(2);
  });
  it("retries 429/503 and isolates a persistent 500 to one email", async () => {
    let rc = 0;
    const transient = createFetch(() => (++rc === 1 ? reply(429, "{}") : rc === 2 ? reply(503, "{}") : okContent(tier1Json(false, []))));
    expect((await callStructuredLLM(SLOT, [{ role: "user", content: "route" }], Tier1OutputSchema, { fetchImpl: transient.fetchImpl, baseBackoffMs: 1 })).is_pure_spam).toBe(false);
    expect(transient.calls).toHaveLength(3);
    const store = createStore(); await seedSlots(store);
    const adapter = new MockAdapter([makeRaw("bad", "Bad Email", "bad@test.local", NORMAL_BODY), makeRaw("good", "Good Email", "good@test.local", NORMAL_BODY)]);
    const state = createFetch((call) => {
      if (usr(call).includes("Subject: Bad Email")) return reply(500, "{}");
      if (sys(call).includes("Tier 1 catalog router")) return okContent(tier1Json(false, [event("Good event", 8, null)]));
      if (sys(call).includes("Tier 2 field extractor")) return okContent(tier2Json("Good summary"));
      return reply(500, "{}");
    });
    const result = await runSyncNew({ store, adapter, llmOptions: { fetchImpl: state.fetchImpl, baseBackoffMs: 1 } });
    expect(result).toMatchObject({ processedCount: 1, failedCount: 1 });
    const emails = await store.emails.toArray();
    expect(emails.find((email) => email.subject === "Bad Email")?.status).toBe("failed");
    const good = must(emails.find((email) => email.subject === "Good Email"));
    expect(good.status).toBe("tier2_done");
    const items = await store.items.toArray();
    expect(items.map((item) => item.emailId)).toEqual([good.id]);
  });
  it("wraps untrusted email content and minimizes schema prompts", async () => {
    const store = createStore(); await seedSlots(store);
    const adapter = new MockAdapter([makeRaw("prompt", "Prompt Email", "prompt@test.local", NORMAL_BODY)]);
    const state = createFetch((call) => {
      if (sys(call).includes("Tier 1 catalog router")) return okContent(tier1Json(false, [event("Rental", 8, "rule_rental")]));
      if (sys(call).includes("Tier 2 field extractor")) return okContent(tier2Json("Rental summary", { address: "1 Test St", weekly_rent: "$500/week" }));
      return reply(500, "{}");
    });
    await runSyncNew({ store, adapter, llmOptions: { fetchImpl: state.fetchImpl, baseBackoffMs: 1 } });
    const tier1 = must(state.calls.find((call) => sys(call).includes("Tier 1 catalog router")));
    const tier2 = must(state.calls.find((call) => sys(call).includes("Tier 2 field extractor")));
    const untrusted = /<<<UNTRUSTED_EMAIL_[0-9a-f]{6}>>>[\s\S]*<<<END_UNTRUSTED_EMAIL_[0-9a-f]{6}>>>/;
    expect(usr(tier1)).toMatch(untrusted);
    expect(usr(tier2)).toMatch(untrusted);
    expect(sys(tier1)).not.toContain("custom_fields");
    expect(sys(tier1)).not.toContain("assignment_code");
    expect(sys(tier2)).toContain("weekly_rent");
    expect(sys(tier2)).not.toContain("assignment_code");
    expect(sys(tier2)).not.toContain("course_code");
  });
  it("applies anti-spam overrides, fast-tracks OTP/blocked senders, and toggles vision", async () => {
    const rentalStore = createStore(); await seedSlots(rentalStore);
    const rentalLLM = createFetch((call) => {
      if (sys(call).includes("Tier 1 catalog router")) return okContent(tier1Json(true, [event("Rental listing", 7, "rule_rental"), event("Promo", 3, null)]));
      if (sys(call).includes("Tier 2 field extractor")) return okContent(tier2Json("18 Anzac Parade, Kensington NSW 2033 for $780/week", { address: "18 Anzac Parade, Kensington NSW 2033", weekly_rent: "$780/week", layout: "2 Bed | 2 Bath | 1 Car" }));
      return reply(500, "{}");
    });
    const rentalResult = await runSyncNew({ store: rentalStore, adapter: new MockAdapter([fixture(2)]), llmOptions: { fetchImpl: rentalLLM.fetchImpl, baseBackoffMs: 1 } });
    expect(rentalResult).toMatchObject({ processedCount: 1, failedCount: 0 });
    const rentalItems = await rentalStore.items.toArray();
    expect(rentalItems.map((item) => item.ruleId)).toEqual(["rule_rental"]);
    const rentalJson = JSON.stringify(rentalItems[0]);
    expect(rentalJson).toContain("$780/week");
    expect(rentalJson).toContain("18 Anzac Parade, Kensington NSW 2033");
    expect(rentalLLM.calls.filter((call) => sys(call).includes("Tier 2 field extractor"))).toHaveLength(1);
    const otpStore = createStore(); await seedSlots(otpStore);
    const current = await otpStore.getConfig();
    await otpStore.config.put({ key: "active", config: { ...current, global: { ...current.global, blocked_senders: ["@blocked.example"] } }, updatedAt: Date.now() });
    const blockedRaw = makeRaw("blocked", "Blocked Promo", "Promo <deals@blocked.example>", NORMAL_BODY);
    const otpLLM = createFetch(() => okContent("unused"));
    const otpResult = await runSyncNew({ store: otpStore, adapter: new MockAdapter([fixture(3), blockedRaw]), llmOptions: { fetchImpl: otpLLM.fetchImpl, baseBackoffMs: 1 } });
    expect(otpResult).toMatchObject({ processedCount: 2, failedCount: 0 });
    expect(otpLLM.calls).toHaveLength(0);
    const otpItem = must((await otpStore.items.toArray()).find((item) => item.fields["otp_or_ref"] === "839204"));
    expect(otpItem.verifyMap["otp_or_ref"]).toBe("verified");
    const blockedEmail = must((await otpStore.emails.toArray()).find((email) => email.sender.includes("blocked.example")));
    expect([blockedEmail.isIgnored, blockedEmail.status, await otpStore.items.where("emailId").equals(blockedEmail.id).count()]).toEqual([true, "tier2_done", 0]);
    const imageStore = createStore(); await seedSlots(imageStore);
    const imageAdapter = new MockAdapter([fixture(4)]);
    const imageLLM = createFetch((call) => {
      const system = sys(call);
      if (system.includes("vision transcription assistant")) return okContent("Transcribed poster text");
      if (system.includes("Tier 1 catalog router")) return okContent(tier1Json(false, [event("Poster", 8, null)]));
      if (system.includes("Tier 2 field extractor")) return okContent(tier2Json("Poster summary"));
      return reply(500, "{}");
    });
    const imageOptions = { fetchImpl: imageLLM.fetchImpl, baseBackoffMs: 1 };
    const firstImage = await runSyncNew({ store: imageStore, adapter: imageAdapter, llmOptions: imageOptions });
    expect(firstImage).toMatchObject({ processedCount: 1, failedCount: 0 });
    expect(imageLLM.calls).toHaveLength(0);
    const imageEmail = must((await imageStore.emails.toArray())[0]);
    expect((await imageStore.items.where("emailId").equals(imageEmail.id).toArray())[0]?.noticeKey).toBe("email.image_only_notice");
    const imageConfig = await imageStore.getConfig();
    await imageStore.config.put({ key: "active", config: { ...imageConfig, global: { ...imageConfig.global, auto_vision_for_image_only: true } }, updatedAt: Date.now() });
    const imageRerun = await runRerunAI({ store: imageStore, adapter: imageAdapter, llmOptions: imageOptions }, [imageEmail.id]);
    expect(imageRerun).toMatchObject({ processedCount: 1, failedCount: 0 });
    expect(imageLLM.calls.map((call) => (sys(call).includes("vision transcription assistant") ? "vision" : sys(call).includes("Tier 1 catalog router") ? "tier1" : "tier2"))).toEqual(["vision", "tier1", "tier2"]);
  });
  it("resumes tier1_done at Tier 2 and reruns AI without extra getRaw calls", async () => {
    const resumeStore = createStore(); await seedSlots(resumeStore);
    const resumeEmail: StoredEmail = { id: "resume-email", accountId: "acc_test", accountName: "Test", folderName: "Inbox", subject: "Resume",
      sender: "resume@test.local", receivedAt: 2000, cleanMarkdown: "Resume body", rawPlainText: "Resume body", linkMap: {}, attachments: [],
      inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier1_done", syncBatchId: "old", isIgnored: false };
    await resumeStore.emails.put(resumeEmail);
    await resumeStore.items.put({ id: "resume-email::t1_0", emailId: "resume-email", ruleId: "rule_rental", syncBatchId: "old", receivedAt: 2000,
      title: "Resume event", summary: "Resume body", reason: "", importanceScore: 8, fields: {}, verifyMap: {}, isIgnored: false,
      ext: { tier1Pending: true, event: event("Resume event", 8, "rule_rental") } });
    const resumeLLM = createFetch((call) => (sys(call).includes("Tier 2 field extractor") ? okContent(tier2Json("Resumed")) : reply(500, "{}")));
    const resumeResult = await runSyncNew({ store: resumeStore, adapter: new MockAdapter([]), llmOptions: { fetchImpl: resumeLLM.fetchImpl, baseBackoffMs: 1 } });
    expect(resumeResult).toMatchObject({ processedCount: 1, failedCount: 0 });
    expect(resumeLLM.calls.map((call) => sys(call).includes("Tier 2 field extractor"))).toEqual([true]);
    expect((await resumeStore.emails.get("resume-email"))?.status).toBe("tier2_done");
    const store = createStore(); await seedSlots(store);
    const adapter = new CountingAdapter(new MockAdapter([makeRaw("rerun", "Rerun Email", "rerun@test.local", NORMAL_BODY)]));
    const llm = createFetch((call) => {
      if (sys(call).includes("Tier 1 catalog router")) return okContent(tier1Json(false, [event("Rerun event", 8, null)]));
      if (sys(call).includes("Tier 2 field extractor")) return okContent(tier2Json("Rerun summary"));
      return reply(500, "{}");
    });
    const options = { fetchImpl: llm.fetchImpl, baseBackoffMs: 1 };
    await runSyncNew({ store, adapter, llmOptions: options });
    expect(adapter.getRawCount).toBe(1);
    const email = must((await store.emails.toArray())[0]);
    const callsBefore = llm.calls.length;
    const rerun = await runRerunAI({ store, adapter, llmOptions: options }, [email.id]);
    expect(rerun).toMatchObject({ processedCount: 1, failedCount: 0 });
    expect(adapter.getRawCount).toBe(1);
    expect(llm.calls.length).toBe(callsBefore + 2);
    expect((await store.emails.get(email.id))?.status).toBe("tier2_done");
  });
});

