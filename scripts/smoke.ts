import "fake-indexeddb/auto";
import { strict as assert } from "node:assert";
import { JSDOM } from "jsdom";
import type { EmailCursor, EmailMeta, MailAdapter, RawEmail } from "../src/types/adapter";

const dom = new JSDOM("<!doctype html><html><body></body></html>");
Reflect.set(globalThis, "window", dom.window);
Reflect.set(globalThis, "document", dom.window.document);
Reflect.set(globalThis, "Node", dom.window.Node);
Reflect.set(globalThis, "Element", dom.window.Element);
Reflect.set(globalThis, "HTMLElement", dom.window.HTMLElement);

const apiKey = process.env["API_KEY"]?.trim() ?? "";
const baseUrl = process.env["BASE_URL"] ?? "https://api.openai.com/v1";
const model = process.env["MODEL"] ?? "gpt-4o-mini";
const live = apiKey.length > 0;
const primaryKey = live ? apiKey : "sk-smoke-mock-key";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
function isUnknownArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}
function must<T>(value: T | undefined): T {
  if (value === undefined) throw new Error("smoke: expected value");
  return value;
}
function messageText(message: unknown): string {
  if (!isRecord(message)) return "";
  const content = message["content"];
  if (typeof content === "string") return content;
  if (!isUnknownArray(content)) return "";
  return content.map((part) => (isRecord(part) && typeof part["text"] === "string" ? part["text"] : "")).join("\n");
}
interface WireCall { system: string; user: string; }
function readCall(init?: RequestInit): WireCall {
  const body = typeof init?.body === "string" ? init.body : "";
  let parsed: unknown;
  try { parsed = JSON.parse(body) as unknown; } catch { parsed = undefined; }
  const rawMessages = isRecord(parsed) ? parsed["messages"] : undefined;
  const messages = isUnknownArray(rawMessages) ? rawMessages : [];
  const pick = (role: string): string => messages.filter((m) => isRecord(m) && m["role"] === role).map(messageText).join("\n");
  return { system: pick("system"), user: pick("user") };
}

interface AtomicEvent { temp_title: string; excerpt: string; importance_score: number; matched_rule_id: string | null; link_keys: string[]; }
function event(title: string, excerpt: string, score: number, ruleId: string | null, links: string[] = []): AtomicEvent {
  return { temp_title: title, excerpt, importance_score: score, matched_rule_id: ruleId, link_keys: links };
}
function tier1(events: readonly AtomicEvent[], pureSpam = false): string {
  return JSON.stringify({ is_pure_spam: pureSpam, atomic_events: events });
}
function tier2(title: string, summary: string, fields: Record<string, unknown>, deadline: string | null = null, actionUrl: string | null = null): string {
  return JSON.stringify({ title, summary, reason: "Deterministic smoke extraction.", deadline, action_url: actionUrl, fields });
}
function excerptOf(user: string): string {
  const rest = user.slice(user.indexOf("Event excerpt:\n") + "Event excerpt:\n".length);
  const end = rest.indexOf("\n\nEmail:");
  return end < 0 ? rest : rest.slice(0, end);
}
function tier1For(user: string): string {
  if (user.includes("Subject: UNSW Weekly Digest")) return tier1([
    event("Career Fair 2026", "Career Fair: register early and skip the queue.", 7, "rule_internship", ["LINK_1"]),
    event("Library Maintenance", "Main Library closed Saturday 14 March for maintenance.", 5, null, ["LINK_2"]),
    event("Research Grant Workshop", "Research Grant Workshop for early-career researchers, 17 March at 2pm.", 6, "rule_internship", ["LINK_3"]),
  ]);
  if (user.includes("Subject: COMP9417 Homework 1")) return tier1([event("COMP9417 Homework 1", "Assignment code HW-2026-8841 due 2026-04-15 23:59 AEST.", 10, "rule_course_hw", ["LINK_1"])]);
  if (user.includes("Subject: Rental alert:")) return tier1([event("Kensington rental listing", "18 Anzac Parade at $780/week; book an inspection.", 8, "rule_rental", ["LINK_1"])], true);
  if (user.includes("Subject: 2026 智创黑客松 / Hackathon Poster")) return tier1([event("2026 智创黑客松", "Hackathon poster: 2026 智创黑客松, register by 20 March 2026 at UNSW Roundhouse.", 9, null)]);
  if (user.includes("Rückmeldung SoSe 2026")) return tier1([event("TUM Rückmeldung SoSe 2026", "Registration reference TUM-REG-2026-4410; fee due 15.05.2026.", 8, "rule_bills_otp", ["LINK_1"])]);
  return tier1([]);
}
function tier2For(system: string, user: string): string {
  if (system.includes("rule_course_hw")) return tier2("COMP9417 Homework 1 Released", "Assignment HW-2026-8841 is due 2026-04-15 23:59 AEST; submit via Moodle.", { course_code: "COMP9417", assignment_code: "HW-2026-8841", deadline: "2026-04-15 23:59 AEST", submission_url: "LINK_1" }, "2026-04-15 23:59 AEST", "LINK_1");
  if (system.includes("rule_rental")) return tier2("Rental: 18 Anzac Parade, Kensington", "Light-filled 2-bedroom apartment at $780/week moments from UNSW.", { address: "18 Anzac Parade, Kensington NSW 2033", weekly_rent: "$780/week", layout: "2 Bed | 2 Bath | 1 Car", inspection_url: "LINK_1" }, null, "LINK_1");
  if (system.includes("rule_bills_otp")) return tier2("TUM Rückmeldung SoSe 2026", "Re-register for the summer semester and pay the fee by 15.05.2026.", { otp_or_ref: "TUM-REG-2026-4410", due_date: "15.05.2026", action_url: "LINK_1" }, "15.05.2026", "LINK_1");
  if (system.includes("rule_internship")) {
    const research = excerptOf(user).includes("Research Grant Workshop");
    return research
      ? tier2("UNSW Research Grant Workshop", "Grant-writing workshop for early-career researchers on 17 March at 2pm.", { company: "UNSW", role: "Research Grant Workshop", deadline: "2026-03-17 14:00 AEST", apply_url: "LINK_3" }, "2026-03-17 14:00 AEST", "LINK_3")
      : tier2("UNSW Career Fair 2026", "Meet more than 80 employers at the Roundhouse; register early.", { company: "UNSW", role: "Career Fair", apply_url: "LINK_1" }, null, "LINK_1");
  }
  return tier2("2026 智创黑客松海报", "黑客松报名截止 2026-03-20，地点 UNSW Roundhouse。", { event: "2026 Hackathon", deadline: "2026-03-20" }, "2026-03-20", null);
}
function tier3Report(): string {
  return [
    "# 智件箱执行摘要 / Clever Inbox Executive Report",
    "",
    "## 紧急截止 / Urgent deadlines",
    "- HW-2026-8841：2026-04-15 23:59 AEST",
    "- TUM Rückmeldung：2026-05-15",
    "",
    "## 本周重点 / This week",
    "- 黑客松海报已通过 Vision 转录并提取。",
    "- 租房提醒由反垃圾覆盖规则保留。",
    "",
    "## 差异 / Deltas",
    "- 这是首份报告，暂无历史对比。",
  ].join("\n");
}

const calls: string[] = [];
const mockFetch: typeof fetch = async (_input, init) => {
  const call = readCall(init);
  let kind = "unknown";
  let content = "{}";
  if (call.system.includes("vision transcription assistant")) {
    kind = "vision";
    content = "2026 智创黑客松 / Hackathon Poster\nDate: 20 March 2026\nVenue: UNSW Roundhouse\nRegister: https://hackathon.unsw.club/register";
  } else if (call.system.includes("Tier 1 catalog router")) { kind = "tier1"; content = tier1For(call.user); }
  else if (call.system.includes("Tier 2 field extractor")) { kind = "tier2"; content = tier2For(call.system, call.user); }
  else if (call.system.includes("Tier 3 executive report writer")) { kind = "tier3"; content = tier3Report(); }
  calls.push(kind);
  return new Response(JSON.stringify({ choices: [{ message: { content } }] }), { status: 200, headers: { "Content-Type": "application/json" } });
};
class CountingAdapter implements MailAdapter {
  public getRawCount = 0;
  public constructor(private readonly inner: MailAdapter) {}
  public listNew(cursors: EmailCursor[], limitPerAccount?: number): Promise<EmailMeta[]> { return this.inner.listNew(cursors, limitPerAccount); }
  public getRaw(messageId: string): Promise<RawEmail> { this.getRawCount += 1; return this.inner.getRaw(messageId); }
  public openInClient(messageId: string): Promise<void> { return this.inner.openInClient(messageId); }
}

const log = (step: string, detail: string): void => console.log(`[smoke] ${step}: ${detail}`);
const core = await import("../src/index");
const store = new core.CleverInboxStore("CleverInboxSmoke");
const adapter = new CountingAdapter(new core.MockAdapter());
const llmOptions = live ? undefined : { fetchImpl: mockFetch, baseBackoffMs: 1 };
const engine = core.createCoreEngine({ store, adapter, llmOptions });
const queries = core.createCoreQueries(store);

await store.saveSecret({ slot: "tier1", baseUrl, apiKey: primaryKey, model });
for (const slot of ["tier2", "tier3", "vision"] as const) {
  await store.saveSecret({ slot, baseUrl, apiKey: "", model, usePrimarySlot: true });
}
log("secrets", live ? "tier1 + shared tier2/tier3/vision (live BYOK)" : "tier1 + shared tier2/tier3/vision (offline mock responder)");

const baseConfig = core.createDefaultConfig({ uiLocale: "en-US" });
await store.config.put({ key: "active", config: { ...baseConfig, rules: [
  { id: "rule_course_hw", name: "Course & Homework", enabled: true, override_spam: false, priority: "high", match_hint: "course", display_mode: "alert_card", custom_fields: [] },
  { id: "rule_rental", name: "Rental Listings", enabled: true, override_spam: true, priority: "medium", match_hint: "rental", display_mode: "table_row", custom_fields: [] },
  { id: "rule_internship", name: "Internships & Career", enabled: true, override_spam: true, priority: "medium", match_hint: "career", display_mode: "table_row", custom_fields: [] },
  { id: "rule_bills_otp", name: "Bills & Security OTP", enabled: true, override_spam: false, priority: "high", match_hint: "bills", display_mode: "alert_card", custom_fields: [] },
] }, updatedAt: Date.now() });
log("rules", "seeded course/rental/internship/bills for the mock responder");

const sync = await engine.syncNew();
assert.equal(sync.processedCount, 6);
assert.equal(sync.failedCount, 0);
log("syncNew", `batch=${sync.batchId} processed=${sync.processedCount} failed=${sync.failedCount}`);

const initialItems = await queries.listItems();
assert.ok(initialItems.length >= 6, "expected extracted items");
const ignoredTarget = must(initialItems[0]);
await engine.setIgnored({ itemIds: [ignoredTarget.id] }, true);
assert.equal((await queries.listItems()).some((item) => item.id === ignoredTarget.id), false);
await engine.setIgnored({ itemIds: [ignoredTarget.id] }, false);
assert.equal((await queries.listItems()).some((item) => item.id === ignoredTarget.id), true);
log("setIgnored", `toggled item ${ignoredTarget.id}; listItems excludes it while ignored`);

const applied = await engine.applyPatch({
  patch_version: 1,
  summary: "Enable vision fallback and localize reports",
  operations: [{ op: "update_global", changes: { auto_vision_for_image_only: true, output_language: "zh-CN" } }],
});
assert.equal(applied.appliedCount, 1);
assert.equal(applied.newConfig.global.auto_vision_for_image_only, true);
assert.equal(applied.newConfig.global.output_language, "zh-CN");
log("applyPatch", `snapshot=${applied.snapshotId} auto_vision=true output_language=zh-CN`);

const posterId = "acc_uni::<poster-spring-2026@club.unsw.edu.au>";
const rawCallsBefore = adapter.getRawCount;
const callsBefore = calls.length;
const rerun = await engine.rerunAI([posterId]);
assert.equal(rerun.processedCount, 1);
assert.equal(rerun.failedCount, 0);
assert.equal(adapter.getRawCount, rawCallsBefore);
assert.ok(calls.slice(callsBefore).includes("vision"));
const posterItems = await store.items.where("emailId").equals(posterId).toArray();
assert.ok(posterItems.length > 0);
assert.ok(posterItems.every((item) => item.noticeKey !== "email.image_only_notice"));
log("rerunAI", `poster reprocessed via vision without getRaw (items=${posterItems.length})`);

const report = await engine.generateReport({ timeScope: { mode: "since_last_report" } });
assert.ok(report.itemIds.length > 0);
assert.equal(report.outputLanguage, "zh-CN");
assert.ok(report.markdown.trim().length > 0);
if (!live) assert.ok(report.markdown.includes("智件箱"));
log("generateReport", `items=${report.itemIds.length} language=${report.outputLanguage}`);

const bundle = await engine.exportData({ kind: "llm_knowledge_bundle" });
assert.ok(bundle.recordCount > 0);
const reportMd = await engine.exportData({ kind: "report_md", reportId: report.id });
assert.ok(reportMd.recordCount > 0);
for (const result of [bundle, reportMd]) {
  assert.equal(result.content.includes(primaryKey), false, "secret leaked into export");
  assert.equal(result.content.includes(baseUrl), false, "base URL leaked into export");
  assert.equal(result.content.includes("Bearer"), false);
}
log("exportData", `bundle=${bundle.recordCount} records, report_md=${reportMd.recordCount} record, zero secret leakage`);

await store.delete();
log("delete", "temporary IndexedDB removed");
console.log("[smoke] PASS: all 6 CoreEngineAPI commands exercised end-to-end");
process.exitCode = 0;
