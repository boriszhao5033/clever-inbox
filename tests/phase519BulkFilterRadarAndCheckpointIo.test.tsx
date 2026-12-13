import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  PROMPT_STAGE_IDS,
  createDefaultConfig,
  uiT,
  type ExtractedItem,
  type Rule,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { ConfigCheckpointsSection } from "../src/ui/components/ConfigCheckpointsSection";
import { HighPriorityRadar } from "../src/ui/components/HighPriorityRadar";
import { applyToolProposal, undoToolProposal } from "../src/ui/copilot/copilotApply";
import { runCopilotTurn } from "../src/ui/copilot/copilotTools";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import {
  createGlobalCheckpoint,
  exportCheckpointToJson,
  exportCurrentConfigToJson,
  importCheckpointFromJson,
  restoreGlobalCheckpoint,
} from "../src/ui/services/checkpointService";
import { hasNarrowingUiFilter } from "../src/ui/services/currentFilterResolver";
import { configureRateGovernorForTests, resetRateGovernor } from "../src/ui/services/llmRateGovernor";
import { isStale6mRadarEntry, selectActiveRadarCards } from "../src/ui/services/radarSelector";
import { setJobState, store as runtimeStore } from "../src/ui/services/runtime";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "../src/ui/services/runtimeSupport";
import {
  RADAR_DISMISSED_KEY,
  flushRadarPersistence,
  hydrateRadarAcknowledgedFromDb,
  replaceDismissedRadarIds,
} from "../src/ui/state/radarStore";
import { chatActions, createTurn, findSession, type ToolProposal } from "../src/ui/state/chatStore";
import {
  flushOverridePersistence,
  getOverridesSnapshot,
  replaceAllOverrides,
} from "../src/ui/state/manualOverrideStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import {
  flushProjectPersistence,
  getProjectsSnapshot,
  projectActions,
  type TrackedProject,
} from "../src/ui/state/projectStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";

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
const LIVE_FIXTURE_DIR = join(process.cwd(), ".local-fixtures");
const LIVE_PRIMARY_PATH = join(LIVE_FIXTURE_DIR, "llm.local.json");
const LIVE_AVAILABLE = existsSync(LIVE_PRIMARY_PATH) || existsSync(LIVE_FIXTURE_DIR);
const CLEARED_FILTERS: Record<string, string | boolean | null> = {
  searchQuery: "", ruleIds: "", priorities: "", sender: "", dateFrom: "", dateTo: "",
  hasAttachments: false, onlyLocked: false, keyword: "", category: "", selectedTag: "",
  includeIgnored: false, account: "", priority: "",
};

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}
function asRecord(value: unknown): Record<string, unknown> {
  return isRecord(value) ? value : {};
}
function asArray(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function asNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}
function stringList(value: unknown): string[] {
  return asArray(value).filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0).map((entry) => entry.trim());
}
function parseJson(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    return asRecord(parsed);
  } catch {
    return {};
  }
}
function firstSummaryLine(content: string): Record<string, unknown> {
  const line = content.split(/\r?\n/).find((entry) => entry.startsWith("Summary: "));
  return line === undefined ? {} : parseJson(line.slice("Summary: ".length));
}
function sorted(values: readonly string[]): string[] {
  return [...values].sort();
}function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: overrides.accountId ?? "acct-519",
    accountName: overrides.accountName ?? "Account 519",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.subject ?? "Subject " + id,
    sender: overrides.sender ?? "sender@example.test",
    receivedAt: overrides.receivedAt ?? Date.now() - 60_000,
    cleanMarkdown: "Body " + id,
    rawPlainText: "Body " + id,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: overrides.specialType ?? "normal",
    status: overrides.status ?? "tier2_done",
    syncBatchId: overrides.syncBatchId ?? "batch-519",
    isIgnored: overrides.isIgnored ?? false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-519", receivedAt: Date.now() - 60_000,
    title: "Title " + emailId, summary: "Summary " + emailId, reason: "", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
    ...overrides,
  };
}

function makeRule(id: string, name: string, priority: Rule["priority"] = "high"): Rule {
  return {
    id, name, enabled: true, override_spam: false, priority,
    match_hint: "hint", display_mode: "alert_card", custom_fields: [],
  };
}

async function resetRuntime(): Promise<void> {
  const s = runtimeStore;
  await Promise.all([
    s.emails.clear(), s.items.clear(), s.config.clear(), s.config_history.clear(),
    s.prompt_policies.clear(), s.checkpoints.clear(), s.chat_deltas.clear(),
    s.chat_delta_chunks.clear(), s.event_chains.clear(), s.event_nodes.clear(),
    s.event_chain_suppressions.clear(), s.tombstones.clear(), s.sync_rewinds.clear(),
    s.reports.clear(), s.named_keys.clear(), s.named_secrets.clear(), s.slot_bindings.clear(),
    s.secrets.clear(), s.manual_overrides.clear(), s.chat_sessions.clear(), s.tracked_projects.clear(),
  ]);
  await s.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "zh-CN" }), updatedAt: Date.now() });
}

async function flush(): Promise<void> {
  for (let index = 0; index < 8; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 15)); });
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 6000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });
  }
}

async function waitForAsync(predicate: () => Promise<boolean>, timeoutMs = 6000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (await predicate()) return;
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 20)); });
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

function addProposal(proposal: ToolProposal): { sessionId: string; turnId: string } {
  const session = chatActions.createSession("Phase 5.19 session");
  const turn = createTurn("assistant", "", { createdAt: Date.now() });
  turn.proposals = [proposal];
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id };
}

function storedProposal(sessionId: string, turnId: string, proposalId: string): ToolProposal | undefined {
  return findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.find((entry) => entry.id === proposalId);
}

function proposalOperations(proposal: ToolProposal | undefined): Record<string, unknown>[] {
  if (proposal === undefined) return [];
  return asArray(asRecord(proposal.payload)["operations"]).map(asRecord);
}

async function governanceProposal(args: Record<string, unknown>): Promise<ToolProposal> {
  const result = await executeToolCall({ tool: "propose_email_governance", args }, "zh-CN");
  expect(result.proposal).toBeDefined();
  if (result.proposal === undefined) throw new Error("missing governance proposal");
  return result.proposal;
}

interface LlmLocalConfig { baseUrl: string; apiKey: string; model: string; }
function resolveLiveFixturePath(): string | null {
  if (existsSync(LIVE_PRIMARY_PATH)) return LIVE_PRIMARY_PATH;
  if (!existsSync(LIVE_FIXTURE_DIR)) return null;
  const candidate = readdirSync(LIVE_FIXTURE_DIR).find((name) => name.endsWith(".local.json"));
  return candidate === undefined ? null : join(LIVE_FIXTURE_DIR, candidate);
}
function parseLlmConfig(raw: unknown): LlmLocalConfig {
  const record = asRecord(raw);
  const baseUrl = asString(record["baseUrl"]).trim();
  const apiKey = asString(record["apiKey"]).trim();
  const model = asString(record["model"]).trim();
  if (baseUrl.length === 0 || apiKey.length === 0 || model.length === 0) {
    throw new Error("Local LLM fixture is incomplete");
  }
  return { baseUrl, apiKey, model };
}

beforeEach(async () => {
  localStorage.clear();
  chatActions.resetTransientState();
  uiActions.setActivePage("home");
  uiActions.setTheme("light");
  uiActions.setBootstrapPrompt("");
  uiActions.setViewportContext({
    selected_email_id: null,
    active_account: null,
    active_project_id: null,
    active_filters: { ...CLEARED_FILTERS },
  });
  projectActions.replaceAllProjects([]);
  replaceAllOverrides({});
  replaceDismissedRadarIds([]);
  memoryActions.replaceAllNotes([]);
  replaceAccountAiMinDates({});
  setJobState({ running: false, jobKind: null, phaseKey: "status.ready", completed: 0, total: 0, cancelled: false, errorMessage: null });
  await flushRadarPersistence();
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  chatActions.resetTransientState();
  resetRateGovernor();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("Phase 5.19 empty-filter circuit breaker and full-library server filtering", () => {
  it("blocks useCurrentFilter on an unfiltered library and matches exact type and keyword cohorts beyond the old 20-item preview limit", async () => {
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    const otpEmailIds: string[] = [];
    const promoEmailIds: string[] = [];
    const normalEmailIds: string[] = [];
    for (let index = 0; index < 500; index += 1) {
      const emailId = "lib-mail-" + index;
      const itemId = "lib-item-" + index;
      const receivedAt = now - (index % 360) * DAY - 30_000;
      if (index < 40) {
        const chinese = index % 2 === 0;
        const code = String(700000 + index);
        const subject = chinese ? `您的登录验证码为 ${code}` : `Your verification code is ${code}`;
        emails.push(makeEmail(emailId, {
          subject,
          receivedAt,
          specialType: "otp_fasttrack",
          otpCode: code,
          sender: "security@otp.test",
          syncBatchId: "otp-batch",
        }));
        items.push(makeItem(itemId, emailId, { title: "Verification code", summary: "One-time sign-in code", receivedAt }));
        otpEmailIds.push(emailId);
      } else if (index < 100) {
        const variants = [
          "限时优惠活动大促 满300减50",
          "会员营销推广专享折扣券",
          "Flash Sale: 50% OFF Promotional Deal",
        ];
        const subject = variants[index % variants.length] ?? variants[0] ?? "";
        emails.push(makeEmail(emailId, { subject, receivedAt, sender: "promo@shop.test", syncBatchId: "promo-batch" }));
        items.push(makeItem(itemId, emailId, { title: "Promotion", summary: "Promotional campaign", receivedAt }));
        promoEmailIds.push(emailId);
      } else {
        const subject = index % 2 === 0 ? "UNSW COMP2521 Assignment Specification" : "Sydney Water Quarterly Utility Bill";
        emails.push(makeEmail(emailId, { subject, receivedAt, sender: "school@example.test", syncBatchId: "normal-batch" }));
        items.push(makeItem(itemId, emailId, { title: "School and bills", summary: "Assignment or utility statement", receivedAt }));
        normalEmailIds.push(emailId);
      }
    }
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);

    expect(hasNarrowingUiFilter(CLEARED_FILTERS)).toBe(false);
    expect(hasNarrowingUiFilter({})).toBe(false);
    expect(hasNarrowingUiFilter({ account: "all" })).toBe(false);
    expect(hasNarrowingUiFilter({ account: "全部账户" })).toBe(false);
    expect(hasNarrowingUiFilter({ selectedTag: "全部邮件" })).toBe(false);
    expect(hasNarrowingUiFilter({ priorities: "all" })).toBe(false);
    expect(hasNarrowingUiFilter({ searchQuery: "期末" })).toBe(true);
    expect(hasNarrowingUiFilter({ ruleIds: "rule-a,rule-b" })).toBe(true);
    expect(hasNarrowingUiFilter({ selectedTag: "重要" })).toBe(true);
    expect(hasNarrowingUiFilter({ sender: "@school" })).toBe(true);
    expect(hasNarrowingUiFilter({ onlyLocked: true })).toBe(true);

    const blockedCalls = [
      executeToolCall({ tool: "propose_email_governance", args: { action: "set_ignored", useCurrentFilter: true } }, "zh-CN"),
      executeToolCall({ tool: "propose_local_cleanup", args: { useCurrentFilter: true } }, "zh-CN"),
      executeToolCall({ tool: "propose_data_repair", args: { mode: "smart_layered_audit", range: "filtered" } }, "zh-CN"),
      executeToolCall({ tool: "propose_locked_edits", args: { mode: "lock", useCurrentFilter: true } }, "zh-CN"),
    ] as const;
    for (const call of blockedCalls) {
      const result = await call;
      expect(result.validationFailed).toBe(true);
      expect(result.proposal).toBeUndefined();
      expect(asString(parseJson(result.content)["errorCode"])).toBe("NO_ACTIVE_UI_FILTER");
    }
    expect((await runtimeStore.emails.toArray()).filter((email) => email.isIgnored)).toHaveLength(0);

    const otpSpecial = await governanceProposal({ action: "set_ignored", ignored: true, specialTypes: ["otp"] });
    const otpKeyword = await governanceProposal({ action: "set_ignored", ignored: true, includeKeywords: ["验证码", "verification code"] });
    const otpAntiTruncation = await governanceProposal({
      action: "set_ignored",
      ignored: true,
      specialTypes: ["otp"],
      emailIds: otpEmailIds.slice(0, 20),
    });
    for (const proposal of [otpSpecial, otpKeyword, otpAntiTruncation]) {
      const operation = proposalOperations(proposal)[0] ?? {};
      const ids = stringList(operation["emailIds"]);
      expect(sorted(ids)).toEqual(sorted(otpEmailIds));
      expect(ids).toHaveLength(40);
      expect(ids.some((id) => promoEmailIds.includes(id) || normalEmailIds.includes(id))).toBe(false);
    }

    const promoSpecial = await governanceProposal({ action: "set_ignored", ignored: true, specialTypes: ["promo"] });
    const promoKeyword = await governanceProposal({ action: "set_ignored", ignored: true, includeKeywords: ["优惠", "营销", "Promotional"] });
    for (const proposal of [promoSpecial, promoKeyword]) {
      const ids = stringList((proposalOperations(proposal)[0] ?? {})["emailIds"]);
      expect(sorted(ids)).toEqual(sorted(promoEmailIds));
      expect(ids).toHaveLength(60);
      expect(ids.some((id) => otpEmailIds.includes(id) || normalEmailIds.includes(id))).toBe(false);
    }

    const promoSession = addProposal(promoSpecial);
    await act(async () => {
      await applyToolProposal(promoSession.sessionId, promoSession.turnId, promoSpecial.id, [], undefined, "zh-CN");
    });
    const afterIgnore = await runtimeStore.emails.toArray();
    expect(afterIgnore.filter((email) => email.isIgnored)).toHaveLength(60);
    expect(afterIgnore.filter((email) => !email.isIgnored)).toHaveLength(440);

    const restoreProposal = await governanceProposal({ action: "set_ignored", ignored: false, restoreAllIgnored: true });
    expect(stringList((proposalOperations(restoreProposal)[0] ?? {})["emailIds"])).toHaveLength(60);
    const restoreSession = addProposal(restoreProposal);
    await act(async () => {
      await applyToolProposal(restoreSession.sessionId, restoreSession.turnId, restoreProposal.id, [], undefined, "zh-CN");
    });
    expect((await runtimeStore.emails.toArray()).filter((email) => email.isIgnored)).toHaveLength(0);

    const firstPage = await executeToolCall({ tool: "search_local_emails", args: { limit: 120, offset: 0 } }, "zh-CN");
    const firstSummary = firstSummaryLine(firstPage.content);
    expect(asNumber(firstSummary["previewCount"])).toBe(120);
    expect(asNumber(firstSummary["totalMatched"])).toBe(500);
    const facets = asRecord(firstSummary["facets"]);
    const byType = asRecord(facets["byType"]);
    expect(asNumber(byType["otp"])).toBe(40);
    expect(asNumber(byType["promo"])).toBe(60);
    expect(isRecord(facets["byAge"])).toBe(true);
    expect(isRecord(facets["byRule"])).toBe(true);
    const compactRows = firstPage.content.split(/\r?\n/).filter((line) => /^\d+\. \[/.test(line));
    expect(compactRows.length).toBe(120);

    const secondPage = await executeToolCall({ tool: "search_local_emails", args: { limit: 20, offset: 100 } }, "zh-CN");
    const secondSummary = firstSummaryLine(secondPage.content);
    const secondEcho = asRecord(secondSummary["filterEcho"]);
    expect(asNumber(secondEcho["offset"])).toBe(100);
    expect(asNumber(secondSummary["previewCount"])).toBe(20);
    expect(secondPage.content).toContain("101.");
  }, 120_000);
});
describe("Phase 5.19 radar zero-accumulation storage and scoped bulk acknowledge", () => {
  it("migrates legacy localStorage ids into rows, deletes stale ids, and clears the legacy key", async () => {
    const now = Date.now();
    await runtimeStore.emails.bulkPut([
      makeEmail("valid-1", { subject: "Acknowledge me", receivedAt: now - DAY }),
      makeEmail("valid-2", { subject: "Keep active", receivedAt: now - DAY }),
      makeEmail("active-3", { subject: "Still active", receivedAt: now - DAY }),
    ]);
    await runtimeStore.items.bulkPut([
      makeItem("valid-1", "valid-1", { title: "Acknowledge me", importanceScore: 9, receivedAt: now - DAY }),
      makeItem("valid-2", "valid-2", { title: "Keep active", importanceScore: 9, receivedAt: now - DAY }),
      makeItem("active-3", "active-3", { title: "Still active", importanceScore: 9, receivedAt: now - DAY }),
    ]);
    localStorage.setItem(RADAR_DISMISSED_KEY, JSON.stringify(["valid-1", "dead-stale-id-999", "dead-stale-id-888"]));

    const result = await hydrateRadarAcknowledgedFromDb(runtimeStore);
    expect(result.ok).toBe(true);
    expect((await runtimeStore.items.get("valid-1"))?.radarAcknowledged).toBe(true);
    expect((await runtimeStore.items.get("active-3"))?.radarAcknowledged).toBeFalsy();
    expect(await runtimeStore.items.get("dead-stale-id-999")).toBeUndefined();
    expect(await runtimeStore.items.get("dead-stale-id-888")).toBeUndefined();
    expect(await runtimeStore.emails.get("dead-stale-id-999")).toBeUndefined();
    expect(localStorage.getItem(RADAR_DISMISSED_KEY)).toBeNull();
  });

  it("keeps 220 radar reminders in place, acknowledges 90 stale ones with undo, and bulk-acknowledges all 75 promo reminders", async () => {
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    const oldItemIds: string[] = [];
    const promoItemIds: string[] = [];
    const normalItemIds: string[] = [];
    for (let index = 0; index < 90; index += 1) {
      const emailId = "old-mail-" + index;
      const itemId = "old-item-" + index;
      emails.push(makeEmail(emailId, { subject: "陈年历史归档 " + index, receivedAt: now - 210 * DAY }));
      items.push(makeItem(itemId, emailId, { title: "陈年历史归档 " + index, importanceScore: 8, receivedAt: now - 210 * DAY }));
      oldItemIds.push(itemId);
    }
    for (let index = 0; index < 75; index += 1) {
      const emailId = "promo-radar-mail-" + index;
      const itemId = "promo-radar-item-" + index;
      emails.push(makeEmail(emailId, { subject: "广告促销提醒 " + index, receivedAt: now - (index % 10) * DAY - 1000 }));
      items.push(makeItem(itemId, emailId, { title: "广告促销提醒 " + index, importanceScore: 8, receivedAt: now - (index % 10) * DAY - 1000 }));
      promoItemIds.push(itemId);
    }
    for (let index = 0; index < 55; index += 1) {
      const emailId = "todo-radar-mail-" + index;
      const itemId = "todo-radar-item-" + index;
      emails.push(makeEmail(emailId, { subject: "Final Tuition Payment Deadline " + index, receivedAt: now - (index % 10) * DAY - 500 }));
      items.push(makeItem(itemId, emailId, { title: "Final Tuition Payment Deadline " + index, importanceScore: 9, receivedAt: now - (index % 10) * DAY - 500 }));
      normalItemIds.push(itemId);
    }
    const futureEmail = makeEmail("future-deadline-mail", { subject: "Future deadline", receivedAt: now - 210 * DAY });
    const futureItem = makeItem("future-deadline-item", "future-deadline-mail", {
      title: "Future deadline", importanceScore: 9, receivedAt: now - 210 * DAY, deadline: "2028-05-01",
    });
    const futureEntries = selectActiveRadarCards({ emails: [futureEmail], effectiveItems: [futureItem], rules: [], nowMs: now });
    expect(futureEntries).toHaveLength(1);
    const futureEntry = futureEntries[0];
    expect(futureEntry).toBeDefined();
    if (futureEntry !== undefined) expect(isStale6mRadarEntry(futureEntry, now)).toBe(false);

    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);

    const radarRead = await executeToolCall({ tool: "read_radar", args: { limit: 300, radarScope: "all_unacknowledged" } }, "zh-CN");
    const radarSummary = firstSummaryLine(radarRead.content);
    expect(asNumber(radarSummary["previewCount"])).toBe(220);
    const radarFacets = asRecord(radarSummary["facets"]);
    expect(asNumber(asRecord(radarFacets["byAge"])["olderThan6Months"])).toBe(90);
    expect(asNumber(asRecord(radarFacets["byType"])["promo"])).toBe(75);

    const view = await render(
      <HighPriorityRadar
        emails={emails}
        effectiveItems={items}
        rules={[]}
        locale="zh-CN"
        onSelectEmail={() => undefined}
        onOpenClient={() => undefined}
      />,
    );
    const countText = (): string => view.container.querySelector('[data-testid="radar-total-count"]')?.textContent ?? "";
    expect(countText()).toContain("220");
    const staleButton = view.container.querySelector('[data-testid="radar-ack-older-6m-btn"]');
    expect(staleButton).not.toBeNull();
    expect(staleButton?.textContent ?? "").toContain("90");
    expect(staleButton?.textContent ?? "").toContain("6 个月前");

    await act(async () => { (staleButton as HTMLButtonElement).click(); });
    await waitFor(() => countText().includes("130"));
    expect(countText()).toContain("130");
    expect(localStorage.getItem(RADAR_DISMISSED_KEY)).toBeNull();
    await waitForAsync(async () => {
      for (const itemId of oldItemIds) {
        if ((await runtimeStore.items.get(itemId))?.radarAcknowledged !== true) return false;
      }
      return true;
    });
    for (const itemId of oldItemIds) {
      expect((await runtimeStore.items.get(itemId))?.radarAcknowledged).toBe(true);
    }
    await waitFor(() => view.container.querySelector('[data-testid="radar-ack-older-6m-undo-toast"]') !== null);
    const toast = view.container.querySelector('[data-testid="radar-ack-older-6m-undo-toast"]');
    expect(toast).not.toBeNull();
    expect(toast?.textContent ?? "").toContain(uiT("zh-CN", "radar.ackOlder6mToast", { count: 90 }));
    const undoBtn = view.container.querySelector('[data-testid="radar-ack-older-6m-undo-btn"]');
    expect(undoBtn).not.toBeNull();

    await act(async () => { (undoBtn as HTMLButtonElement).click(); });
    await waitFor(() => countText().includes("220"));
    expect(countText()).toContain("220");
    await waitForAsync(async () => {
      for (const itemId of oldItemIds) {
        if ((await runtimeStore.items.get(itemId))?.radarAcknowledged === true) return false;
      }
      return true;
    });
    for (const itemId of oldItemIds) {
      expect((await runtimeStore.items.get(itemId))?.radarAcknowledged).toBeFalsy();
    }

    const promoProposal = await governanceProposal({ action: "acknowledge_radar", includeKeywords: ["广告", "促销"] });
    const promoOperation = proposalOperations(promoProposal)[0] ?? {};
    expect(asNumber(promoOperation["radarReminderCount"])).toBe(75);
    expect(sorted(stringList(promoOperation["itemIds"]))).toEqual(sorted(promoItemIds));
    expect(stringList(promoOperation["emailIds"])).toHaveLength(75);
    expect(stringList(promoOperation["itemIds"]).some((id) => oldItemIds.includes(id) || normalItemIds.includes(id))).toBe(false);

    const truncated = await governanceProposal({
      action: "acknowledge_radar",
      includeKeywords: ["广告", "促销"],
      itemIds: promoItemIds.slice(0, 50),
    });
    const truncatedOperation = proposalOperations(truncated)[0] ?? {};
    expect(asNumber(truncatedOperation["radarReminderCount"])).toBe(75);
    expect(sorted(stringList(truncatedOperation["itemIds"]))).toEqual(sorted(promoItemIds));

    const promoSession = addProposal(promoProposal);
    await act(async () => {
      await applyToolProposal(promoSession.sessionId, promoSession.turnId, promoProposal.id, [], undefined, "zh-CN");
    });

    const remainingRead = await executeToolCall({ tool: "read_radar", args: { limit: 300, radarScope: "all_unacknowledged", includeAcknowledged: false } }, "zh-CN");
    expect(asNumber(firstSummaryLine(remainingRead.content)["previewCount"])).toBe(145);
    const appliedProposal = storedProposal(promoSession.sessionId, promoSession.turnId, promoProposal.id);
    const radarAckDelta = asRecord(appliedProposal?.undoData?.["radarAckDelta"]);
    expect(stringList(radarAckDelta["acknowledgedItemIds"])).toHaveLength(75);
    expect(Object.prototype.hasOwnProperty.call(appliedProposal?.undoData ?? {}, "prevRadarDismissedJson")).toBe(false);

    await act(async () => {
      await undoToolProposal(promoSession.sessionId, promoSession.turnId, promoProposal.id, { locale: "zh-CN" });
    });
    const restoredRead = await executeToolCall({ tool: "read_radar", args: { limit: 300, radarScope: "all_unacknowledged", includeAcknowledged: false } }, "zh-CN");
    expect(asNumber(firstSummaryLine(restoredRead.content)["previewCount"])).toBe(220);
  }, 120_000);
});
describe("Phase 5.19 config checkpoint file export and import", () => {
  it("exports no secrets, rejects malformed or partial files, strips injected fields, and fully restores into a fresh environment", async () => {
    const base = createDefaultConfig({ uiLocale: "zh-CN" });
    const termConfig: RulesConfig = {
      ...base,
      global: {
        ...base.global,
        user_context: "Term configuration context",
        output_language: "en-US",
        timezone: "Australia/Sydney",
        tier2_threshold: 6,
      },
      rules: [makeRule("term-course", "Term Course", "high"), makeRule("utility-bill", "Utility Bill", "medium")],
    };
    await runtimeStore.saveConfigWithSnapshot(termConfig, "term config");
    await runtimeStore.savePromptPolicy("stage1_screening", "STAGE1_TERM_DIRECTIVE", "manual");
    await runtimeStore.savePromptPolicy("stage2_extraction", "STAGE2_TERM_DIRECTIVE", "manual");
    await runtimeStore.savePromptPolicy("stage3_briefing", "STAGE3_TERM_DIRECTIVE", "manual");
    uiActions.setBootstrapPrompt("BOOTSTRAP_TERM");
    replaceAccountAiMinDates({ "acct-term": "2026-02-01" });
    const project: TrackedProject = {
      id: "proj-term", name: "Term Project", description: "", linkedRuleIds: ["term-course"], keywordFilters: ["term"],
      includedEmailIds: [], excludedEmailIds: [], columns: [], rows: [], sortBy: null, updatedAt: Date.now(),
    };
    projectActions.replaceAllProjects([project]);
    replaceAllOverrides({
      "e-lock": { emailId: "e-lock", user_locked: true, extraTags: ["locked"], fields: { summary: "locked summary" }, updatedAt: Date.now() },
    });
    await runtimeStore.saveNamedKey({ name: "live-named-key", baseUrl: "https://api.test/v1", apiKey: "sk-live-top-secret-never-export-123456" });
    await runtimeStore.saveSecret({ slot: "chat", baseUrl: "https://api.test/v1", apiKey: "sk-legacy-secret-789012", model: "m" });
    await Promise.all([flushProjectPersistence(), flushOverridePersistence()]);

    const checkpoint = await createGlobalCheckpoint("学期末主力配置 / Term Config");
    const checkpointExport = await exportCheckpointToJson(checkpoint.id, runtimeStore);
    const currentExport = await exportCurrentConfigToJson("当前直接导出", runtimeStore);
    const forbidden = [
      "sk-live-top-secret-never-export-123456",
      "sk-legacy-secret-789012",
      "apiKey",
      "namedSecrets",
      "named_secrets",
      "secrets",
    ];
    for (const exported of [checkpointExport, currentExport]) {
      expect(exported.filename).toMatch(/^clever-inbox-checkpoint-.+-\d{8}-\d{4}\.json$/);
      for (const needle of forbidden) {
        expect(exported.json.includes(needle)).toBe(false);
      }
      const parsed = parseJson(exported.json);
      const prompts = asRecord(parsed["prompts"]);
      expect(asString(asRecord(prompts["stage1_screening"])["directive"])).toBe("STAGE1_TERM_DIRECTIVE");
      expect(asString(asRecord(prompts["stage2_extraction"])["directive"])).toBe("STAGE2_TERM_DIRECTIVE");
      expect(asString(asRecord(prompts["stage3_briefing"])["directive"])).toBe("STAGE3_TERM_DIRECTIVE");
      expect(asString(parsed["bootstrapPrompt"])).toBe("BOOTSTRAP_TERM");
      const exportedConfig = asRecord(parsed["rulesConfig"]);
      expect(asArray(exportedConfig["rules"])).toHaveLength(2);
      expect(asString(asRecord(exportedConfig["global"])["user_context"])).toBe("Term configuration context");
      expect(asString(asRecord(parsed["accountAiMinDates"])["acct-term"])).toBe("2026-02-01");
      expect(asArray(parsed["projects"])).toHaveLength(1);
      const overrides = asRecord(parsed["manualOverrides"]);
      expect(asRecord(overrides["e-lock"])["user_locked"]).toBe(true);
    }

    await expect(importCheckpointFromJson("{ not valid json", runtimeStore)).rejects.toMatchObject({ code: "INVALID_FORMAT" });
    const missingPrompt = parseJson(checkpointExport.json);
    const promptsWithoutStage2 = asRecord(missingPrompt["prompts"]);
    delete promptsWithoutStage2["stage2_extraction"];
    missingPrompt["prompts"] = promptsWithoutStage2;
    await expect(importCheckpointFromJson(JSON.stringify(missingPrompt), runtimeStore)).rejects.toMatchObject({ code: "INVALID_PROMPTS" });

    const injected = parseJson(checkpointExport.json);
    injected["apiKey"] = "evil";
    injected["namedSecrets"] = [{ name: "evil", apiKey: "evil-secret" }];
    injected["unknownDangerField"] = 123;
    const injectedRecord = await importCheckpointFromJson(JSON.stringify(injected), runtimeStore);
    expect(JSON.stringify(injectedRecord).includes("evil")).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(injectedRecord, "unknownDangerField")).toBe(false);
    expect(JSON.stringify(injectedRecord).includes("namedSecrets")).toBe(false);

    for (const stage of PROMPT_STAGE_IDS) {
      await runtimeStore.savePromptPolicy(stage, "RESET_DIRECTIVE", "manual");
    }
    await runtimeStore.saveConfigWithSnapshot({ ...createDefaultConfig({ uiLocale: "en-US" }), rules: [] }, "reset config");
    uiActions.setBootstrapPrompt("");
    replaceAccountAiMinDates({});
    projectActions.replaceAllProjects([]);
    replaceAllOverrides({});
    await Promise.all([flushProjectPersistence(), flushOverridePersistence()]);
    expect(getUiSnapshot().bootstrapPrompt).toBe("");
    expect(getProjectsSnapshot()).toHaveLength(0);
    expect(Object.keys(getOverridesSnapshot())).toHaveLength(0);

    const imported = await importCheckpointFromJson(checkpointExport.json, runtimeStore);
    expect(imported.note.startsWith("[导入]")).toBe(true);
    await restoreGlobalCheckpoint(imported.id, runtimeStore);

    const restoredPrompts = await runtimeStore.listPromptPolicies();
    expect(restoredPrompts.stage1_screening.directive).toBe("STAGE1_TERM_DIRECTIVE");
    expect(restoredPrompts.stage2_extraction.directive).toBe("STAGE2_TERM_DIRECTIVE");
    expect(restoredPrompts.stage3_briefing.directive).toBe("STAGE3_TERM_DIRECTIVE");
    expect(getUiSnapshot().bootstrapPrompt).toBe("BOOTSTRAP_TERM");
    const restoredConfig = await runtimeStore.getConfig();
    expect(restoredConfig.rules.map((rule) => rule.id)).toEqual(["term-course", "utility-bill"]);
    expect(restoredConfig.global.user_context).toBe("Term configuration context");
    expect(restoredConfig.global.output_language).toBe("en-US");
    expect(restoredConfig.global.timezone).toBe("Australia/Sydney");
    expect(getAccountAiMinDates()).toEqual({ "acct-term": "2026-02-01" });
    expect(getProjectsSnapshot().map((entry) => entry.id)).toEqual(["proj-term"]);
    expect(getOverridesSnapshot()["e-lock"]?.user_locked).toBe(true);

    const view = await render(<ConfigCheckpointsSection locale="zh-CN" />);
    expect(view.container.querySelector('[data-testid="export-current-config-btn"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="import-checkpoint-file-btn"]')).not.toBeNull();
    await waitFor(() => view.container.querySelector('[data-testid="export-checkpoint-file-btn"]') !== null);
    expect(view.container.querySelector('[data-testid="export-checkpoint-file-btn"]')).not.toBeNull();
    const exportCurrent = view.container.querySelector('[data-testid="export-current-config-btn"]');
    await act(async () => { (exportCurrent as HTMLButtonElement).click(); });
    await waitFor(() => view.container.querySelector('[data-testid="checkpoint-notice-msg"]') !== null);
    expect(view.container.querySelector('[data-testid="checkpoint-notice-msg"]')?.textContent ?? "").toContain(uiT("zh-CN", "checkpoint.exportedNotice"));
    expect(view.container.querySelector('[data-testid="checkpoint-error-msg"]')).toBeNull();
  }, 120_000);
});
describe("Phase 5.19 live deepseek-flash bulk filtering and radar acknowledgement", () => {
  it.runIf(LIVE_AVAILABLE)("ignores all 65 promo and all 35 OTP messages and acknowledges all 65 promo radar reminders", async () => {
    configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [1, 1] });
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init === undefined) return realFetch(input);
      const { signal: _signal, ...rest } = init;
      return realFetch(input, rest);
    });
    const fixturePath = resolveLiveFixturePath();
    if (fixturePath === null) throw new Error("Live fixture disappeared");
    const llm = parseLlmConfig(JSON.parse(readFileSync(fixturePath, "utf8")));
    expect(llm.model).toBe("deepseek-flash");
    const summary = await runtimeStore.saveNamedKey({ name: "live-deepseek-519", baseUrl: llm.baseUrl, apiKey: llm.apiKey });
    for (const slot of ["tier1", "tier2", "tier3", "chat"] as const) {
      await runtimeStore.saveSlotBinding({ slot, keyId: summary.id, model: llm.model });
    }

    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    const otpEmailIds: string[] = [];
    const promoEmailIds: string[] = [];
    const normalEmailIds: string[] = [];
    const promoRadarItemIds: string[] = [];
    const normalRadarItemIds: string[] = [];

    for (let index = 0; index < 35; index += 1) {
      const emailId = "live-otp-" + index;
      const code = String(381920 + index);
      emails.push(makeEmail(emailId, {
        subject: `【智件测试】您的登录验证码是 ${code}`,
        receivedAt: now - 2 * DAY - index * 1000,
        specialType: "otp_fasttrack",
        otpCode: code,
        sender: "security@otp.test",
      }));
      items.push(makeItem("live-otp-item-" + index, emailId, { title: "Verification code", summary: "Login verification code", receivedAt: now - 2 * DAY - index * 1000 }));
      otpEmailIds.push(emailId);
    }
    for (let index = 0; index < 65; index += 1) {
      const emailId = "live-promo-" + index;
      emails.push(makeEmail(emailId, {
        subject: `【双十二活动促销】限时优惠券与品牌广告营销专场 ${index}`,
        receivedAt: now - (index % 10) * DAY - 1000,
        sender: "promo@shop.test",
      }));
      items.push(makeItem("live-promo-item-" + index, emailId, { title: "Promotion", summary: "Promotional campaign", importanceScore: 3, receivedAt: now - (index % 10) * DAY - 1000 }));
      const radarItemId = "live-radar-promo-" + index;
      items.push(makeItem(radarItemId, emailId, {
        title: `品牌活动促销限时抢购提醒 ${index}`,
        summary: "广告 促销 限时优惠",
        importanceScore: 8,
        receivedAt: now - (index % 5) * DAY - 1000,
      }));
      promoEmailIds.push(emailId);
      promoRadarItemIds.push(radarItemId);
    }
    for (let index = 0; index < 80; index += 1) {
      const emailId = "live-normal-" + index;
      const subject = index % 2 === 0 ? `UNSW Term 3 Final Exam Schedule ${index}` : `Electricity Monthly Statement ${index}`;
      emails.push(makeEmail(emailId, { subject, receivedAt: now - (index % 20) * DAY - 500, sender: "school@example.test" }));
      items.push(makeItem("live-normal-item-" + index, emailId, { title: "School and bills", summary: "Term exam schedule or utility bill", importanceScore: 3, receivedAt: now - (index % 20) * DAY - 500 }));
      normalEmailIds.push(emailId);
    }
    for (let index = 0; index < 25; index += 1) {
      const emailId = normalEmailIds[index];
      if (emailId === undefined) continue;
      const radarItemId = "live-radar-normal-" + index;
      items.push(makeItem(radarItemId, emailId, {
        title: `Final Tuition Payment Deadline ${index}`,
        summary: "Tuition payment due",
        importanceScore: 9,
        receivedAt: now - (index % 5) * DAY - 500,
      }));
      normalRadarItemIds.push(radarItemId);
    }
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);

    const runTurn = async (prompt: string): Promise<ToolProposal[]> => {
      const session = chatActions.createSession("Live 519");
      const controller = new AbortController();
      await runCopilotTurn({ sessionId: session.id, userPrompt: prompt, locale: "zh-CN", signal: controller.signal, watchdogMs: 200_000 });
      const live = findSession(session.id);
      if (live === null) return [];
      return live.turns.flatMap((turn) => turn.proposals ?? []).filter((proposal) => proposal.tool === "propose_email_governance");
    };
    const setIgnoredIds = (proposals: ToolProposal[]): string[] => {
      const ids = new Set<string>();
      for (const proposal of proposals) {
        for (const operation of proposalOperations(proposal)) {
          if (asString(operation["action"]) !== "set_ignored") continue;
          if (operation["ignored"] === false) continue;
          for (const id of stringList(operation["emailIds"])) ids.add(id);
        }
      }
      return [...ids];
    };

    const promoProposals = await runTurn("帮我把邮件列表中所有广告营销和活动促销类的邮件全部忽略");
    const promoIds = setIgnoredIds(promoProposals);
    expect(sorted(promoIds)).toEqual(sorted(promoEmailIds));
    expect(promoIds).toHaveLength(65);
    expect(promoIds.some((id) => otpEmailIds.includes(id) || normalEmailIds.includes(id))).toBe(false);

    const otpProposals = await runTurn("把邮件列表中所有验证码信息全忽略");
    const otpIds = setIgnoredIds(otpProposals);
    expect(sorted(otpIds)).toEqual(sorted(otpEmailIds));
    expect(otpIds).toHaveLength(35);
    expect(otpIds.some((id) => promoEmailIds.includes(id) || normalEmailIds.includes(id))).toBe(false);

    const radarProposals = await runTurn("把高优雷达里所有广告促销类的提醒标为已知晓");
    const radarItemIds = new Set<string>();
    let radarReminderCount = 0;
    for (const proposal of radarProposals) {
      for (const operation of proposalOperations(proposal)) {
        if (asString(operation["action"]) !== "acknowledge_radar") continue;
        for (const id of stringList(operation["itemIds"])) radarItemIds.add(id);
        radarReminderCount += asNumber(operation["radarReminderCount"]) ?? 0;
      }
    }
    expect(sorted([...radarItemIds])).toEqual(sorted(promoRadarItemIds));
    expect(radarItemIds.size).toBe(65);
    expect(radarReminderCount).toBe(65);
    expect([...radarItemIds].some((id) => normalRadarItemIds.includes(id))).toBe(false);
  }, 300_000);
});