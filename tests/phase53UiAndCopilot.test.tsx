import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  uiT,
  type ExtractedItem,
  type LocaleCode,
  type Rule,
  type StoredEmail,
} from "../src/index";
import App from "../src/ui/App";
import { ArchiveAndBackupSection } from "../src/ui/components/ArchiveAndBackupSection";
import { ToolConfirmCard } from "../src/ui/copilot/ToolConfirmCard";
import { applyToolProposal } from "../src/ui/copilot/copilotApply";
import {
  executeToolCall,
  sanitizeCleanupToolArgs,
} from "../src/ui/copilot/copilotToolRunner";
import { executeLocalCleanup } from "../src/ui/services/localCleanupEngine";
import {
  runSyncJob,
  setCleanupRunning,
  stopActiveJob,
  store,
} from "../src/ui/services/runtime";
import { bodyStore } from "../src/ui/services/emailBodyStore";
import { replaceAllOverrides } from "../src/ui/state/manualOverrideStore";
import {
  chatActions,
  findSession,
  useChatState,
  type ChatTurn,
  type ToolProposal,
} from "../src/ui/state/chatStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";
import { getTokenSnapshot, tokenActions } from "../src/ui/state/tokenStore";
import { HomePage } from "../src/ui/pages/HomePage";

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
const BASE_TS = Date.UTC(2026, 0, 1);
let idCounter = 0;

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_a", accountName: "Account A", folderName: "Inbox", folderType: "inbox",
    subject: overrides.id, sender: "sender@test.local", receivedAt: BASE_TS,
    cleanMarkdown: "Body", rawPlainText: "Body", linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false, ...overrides,
  };
}

function makeItem(emailId: string, overrides: Partial<ExtractedItem> & { id: string }): ExtractedItem {
  return {
    emailId, ruleId: null, syncBatchId: "batch", receivedAt: BASE_TS, title: "Item", summary: "Summary",
    reason: "", importanceScore: 5, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function makeRule(overrides: Partial<Rule> & { id: string }): Rule {
  return {
    name: overrides.id, enabled: true, override_spam: false, priority: "medium",
    match_hint: "", display_mode: "compact_list", custom_fields: [], ...overrides,
  };
}

async function resetRuntime(locale: LocaleCode = "zh-CN"): Promise<void> {
  stopActiveJob();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  setCleanupRunning(false);
  await Promise.all([
    store.emails.clear(), store.items.clear(), store.reports.clear(), store.config.clear(),
    store.config_history.clear(), store.named_keys.clear(), store.named_secrets.clear(),
    store.slot_bindings.clear(), store.secrets.clear(), store.tombstones.clear(), store.sync_rewinds.clear(),
    bodyStore.bodies.clear(),
  ]);
  replaceAllOverrides({});
  uiActions.dismissOnboarding();
  uiActions.setActivePage("home");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null });
  await store.config.put({ key: "active", config: createDefaultConfig({ uiLocale: locale }), updatedAt: Date.now() });
}

async function seedConfig(rules: readonly Rule[] = [], locale: LocaleCode = "zh-CN"): Promise<void> {
  await store.config.put({
    key: "active",
    config: { ...createDefaultConfig({ uiLocale: locale }), rules: [...rules] },
    updatedAt: Date.now(),
  });
}

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

async function flush(): Promise<void> {
  for (let index = 0; index < 7; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 20)); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view = { container, root };
  views.push(view);
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
}

function buttonByText(node: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(node.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.includes(text));
}

function buttonByExact(node: ParentNode, text: string): HTMLButtonElement | undefined {
  return Array.from(node.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === text);
}

function setInputValue(input: HTMLInputElement | HTMLSelectElement, value: string): void {
  const prototype = input instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototype, "value")?.set;
  setter?.call(input, value);
  const event = input instanceof HTMLSelectElement ? new Event("change", { bubbles: true }) : new Event("input", { bubbles: true });
  input.dispatchEvent(event);
}

function nextId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}

beforeEach(async () => {
  localStorage.clear();
  tokenActions.setDailySoftCap(200_000);
  tokenActions.resetTodayUsage();
  chatActions.resetTransientState();
  chatActions.hydrate();
  await resetRuntime("zh-CN");
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopActiveJob();
  setCleanupRunning(false);
  tokenActions.resetTodayUsage();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 5.3 selected-email UI graceful degradation", () => {
  it("resets the selected email to null and shows the empty placeholder after cleanup", async () => {
    const target = makeEmail({ id: "selected-target", subject: "Selected cleanup target" });
    const other = makeEmail({ id: "selected-other", subject: "Other retained message" });
    await store.emails.bulkPut([target, other]);
    uiActions.dismissOnboarding();
    uiActions.setViewportContext({ selected_email_id: target.id });

    const view = await render(<HomePage locale="zh-CN" />);
    await flush();
    expect(view.container.textContent).toContain("Selected cleanup target");

    await executeLocalCleanup({
      mode: "hard_clear", source: "manual", filter: { emailIds: [target.id] },
    });
    await flush();

    expect(getUiSnapshot().viewportContext.selected_email_id).toBeNull();
    expect(await store.emails.get(target.id)).toBeUndefined();
    expect(view.container.textContent).toContain(uiT("zh-CN", "detail.emptySelect"));
    expect(view.container.textContent).toContain("Other retained message");
  });
});

describe("Phase 5.3 data-center cleanup panel and collapsible trace drawer", () => {
  it("renders the no-delete safety banner, live four-stage counts, one primary button and a confirmation dialog", async () => {
    const rule = makeRule({ id: "rule_hw", name: "Homework", priority: "high" });
    await seedConfig([rule]);
    const unprocessed = makeEmail({ id: "ui-unprocessed", status: "fetched", subject: "Pending mail" });
    const screened = makeEmail({ id: "ui-screened", status: "tier1_done", subject: "Screened mail" });
    const failed = makeEmail({ id: "ui-failed", status: "failed", subject: "Failed mail" });
    const extracted = makeEmail({ id: "ui-extracted", status: "tier2_done", subject: "Extracted mail" });
    const emails = [unprocessed, screened, failed, extracted];
    const items = [
      makeItem(screened.id, { id: `${screened.id}::t1`, ext: { tier1Pending: true } }),
      makeItem(extracted.id, { id: `${extracted.id}::hw`, ruleId: rule.id }),
    ];
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    const view = await render(
      <ArchiveAndBackupSection locale="zh-CN" emails={emails} items={items} rules={[rule]} />,
    );
    await flush();

    expect(view.container.textContent).toContain(uiT("zh-CN", "data.cleanupSafetyBanner"));
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.cleanupLibraryTotal", { count: 4 }));
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.cleanupStageCount", { count: 1 }));
    const mainLabel = uiT("zh-CN", "data.cleanupMainButton", { count: 4 });
    const primaryButtons = Array.from(view.container.querySelectorAll("button"))
      .filter((button) => button.textContent?.includes("清理选中的"));
    expect(primaryButtons).toHaveLength(1);
    expect(primaryButtons[0]?.textContent?.trim()).toBe(mainLabel);

    const main = buttonByExact(view.container, mainLabel);
    expect(main).toBeDefined();
    expect(main?.disabled).toBe(false);
    await act(async () => { main?.click(); });
    await flush();
    const dialog = view.container.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(uiT("zh-CN", "data.cleanupConfirmCounts", { emails: 4, items: 2 }));
    expect(dialog?.textContent).toContain(uiT("zh-CN", "data.cleanupConfirmSafety"));
    const confirm = dialog === null ? undefined : buttonByExact(dialog, uiT("zh-CN", "data.cleanupConfirmExecute"));
    expect(confirm).toBeDefined();
    await act(async () => { confirm?.click(); });
    await flush();

    expect(await store.emails.count()).toBe(0);
    expect(await store.items.count()).toBe(0);
    expect(view.container.querySelector('[role="dialog"]')).toBeNull();
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.cleanupDone", { emails: 4, items: 2 }));
  });

  it("keeps the trace drawer collapsed by default and supports account/keyword filters, single removal and clearing", async () => {
    const records = [
      { emailId: "trace-a1", accountId: "acct_a", accountName: "Account A", subject: "Invoice", sender: "billing@test.local", receivedAt: BASE_TS, clearedAt: 3, source: "manual" as const },
      { emailId: "trace-a2", accountId: "acct_a", accountName: "Account A", subject: "Receipt", sender: "receipt@test.local", receivedAt: BASE_TS + DAY, clearedAt: 2, source: "ai" as const },
      { emailId: "trace-b1", accountId: "acct_b", accountName: "Account B", subject: "Newsletter", sender: "news@test.local", receivedAt: BASE_TS + 2 * DAY, clearedAt: 1, source: "manual" as const },
    ];
    await store.putTombstones(records);

    const view = await render(<ArchiveAndBackupSection locale="zh-CN" emails={[]} items={[]} rules={[]} />);
    await flush();
    const panelTitle = uiT("zh-CN", "data.blockedPanelTitle", { count: 3 });
    expect(view.container.textContent).toContain(panelTitle);
    expect(view.container.querySelector(`input[placeholder="${uiT("zh-CN", "data.blockedKeywordPlaceholder")}"]`)).toBeNull();

    const toggle = buttonByText(view.container, "已屏蔽重导记录");
    expect(toggle).toBeDefined();
    await act(async () => { toggle?.click(); });
    await flush();
    const drawerSection = toggle?.closest("section");
    const keywordInput = view.container.querySelector<HTMLInputElement>(
      `input[placeholder="${uiT("zh-CN", "data.blockedKeywordPlaceholder")}"]`,
    );
    const accountSelect = drawerSection?.querySelector<HTMLSelectElement>("select") ?? null;
    expect(keywordInput).not.toBeNull();
    expect(accountSelect).not.toBeNull();

    if (accountSelect !== null) {
      await act(async () => { setInputValue(accountSelect, "acct_a"); });
      await flush();
    }
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.blockedShowing", { shown: 2, total: 2 }));

    if (keywordInput !== null) {
      await act(async () => { setInputValue(keywordInput, "invoice"); });
      await flush();
    }
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.blockedShowing", { shown: 1, total: 1 }));

    const removeOne = viewedRemoveButton(view.container);
    expect(removeOne).toBeDefined();
    await act(async () => { removeOne?.click(); });
    await flush();
    expect(await store.tombstones.count()).toBe(2);

    const clearAll = buttonByExact(view.container, uiT("zh-CN", "data.blockedClearAll"));
    expect(clearAll).toBeDefined();
    await act(async () => { clearAll?.click(); });
    await flush();
    const confirmClear = buttonByExact(view.container, uiT("zh-CN", "data.blockedClearConfirm"));
    expect(confirmClear).toBeDefined();
    await act(async () => { confirmClear?.click(); });
    await flush();
    expect(await store.tombstones.count()).toBe(0);
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.blockedPanelTitle", { count: 0 }));
    expect(view.container.textContent).toContain(uiT("zh-CN", "data.blockedCleared"));
  });
});

function viewedRemoveButton(node: ParentNode): HTMLButtonElement | undefined {
  return buttonByText(node, uiT("zh-CN", "data.blockedRemoveOne"));
}

function addProposal(proposal: ToolProposal): { sessionId: string; turnId: string } {
  const session = chatActions.createSession("Cleanup session");
  const turn: ChatTurn = {
    id: nextId("turn"), role: "assistant", content: "", createdAt: Date.now(), proposals: [proposal],
  };
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id };
}

function ProposalHarness({ sessionId, turnId, proposalId, locale }: {
  sessionId: string; turnId: string; proposalId: string; locale: LocaleCode;
}) {
  const snapshot = useChatState();
  const proposal = snapshot.sessions
    .find((session) => session.id === sessionId)
    ?.turns.find((turn) => turn.id === turnId)
    ?.proposals?.find((entry) => entry.id === proposalId);
  if (proposal === undefined) return <div>proposal-missing</div>;
  return <ToolConfirmCard locale={locale} proposal={proposal} sessionId={sessionId} turnId={turnId} />;
}

describe("Phase 5.3 copilot local cleanup proposal safety loop", () => {
  it("prepares a pending proposal without deleting anything and applies it only after confirmation", async () => {
    const rule = makeRule({ id: "rule_hw", name: "Homework", priority: "high" });
    await seedConfig([rule]);
    const pending = makeEmail({ id: "ai-pending", status: "fetched", subject: "Pending AI mail" });
    const extracted = makeEmail({ id: "ai-extracted", status: "tier2_done", subject: "Extracted AI mail" });
    await store.emails.bulkPut([pending, extracted]);
    await store.items.put(makeItem(extracted.id, { id: `${extracted.id}::hw`, ruleId: rule.id }));

    const result = await executeToolCall({
      tool: "propose_local_cleanup",
      args: {
        stages: ["unprocessed", "tier2_done"], mode: "tombstone_clear",
        criteriaSummary: "清理未处理与已提取邮件",
      },
    }, "zh-CN");
    expect(result.proposal).toBeDefined();
    const proposal = result.proposal;
    if (proposal === undefined) return;
    expect(proposal.status).toBe("pending");
    expect(proposal.payload["emailCount"]).toBe(2);
    expect(proposal.payload["mode"]).toBe("tombstone_clear");
    expect(proposal.payload["criteriaLabel"]).toBe("清理未处理与已提取邮件");
    const stageCounts = proposal.payload["stageCounts"] as Record<string, number>;
    expect(stageCounts["unprocessed"]).toBe(1);
    expect(stageCounts["failed"]).toBe(0);
    expect(stageCounts["tier2_done"]).toBe(1);
    const samples = proposal.payload["sampleSubjects"] as readonly unknown[];
    expect(samples.length).toBe(2);
    expect(samples.length).toBeLessThanOrEqual(5);
    expect(await store.emails.count()).toBe(2);

    const { sessionId, turnId } = addProposal(proposal);
    const view = await render(
      <ProposalHarness sessionId={sessionId} turnId={turnId} proposalId={proposal.id} locale="zh-CN" />,
    );
    await flush();
    expect(view.container.textContent).toContain(uiT("zh-CN", "tool.cleanupSafety"));
    const confirm = buttonByExact(view.container, uiT("zh-CN", "tool.cleanupConfirm"));
    expect(confirm).toBeDefined();
    await act(async () => { confirm?.click(); });
    await flush();

    const stored = findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.[0];
    expect(stored?.status).toBe("applied");
    expect(view.container.textContent).toContain(uiT("zh-CN", "tool.badgeApplied"));
    expect(await store.emails.count()).toBe(0);
    expect(await store.tombstones.count()).toBe(2);
  });

  it("rejects invalid cleanup arguments through the Zod schema before any plan is built", async () => {
    await seedConfig([]);
    expect(sanitizeCleanupToolArgs({ mode: "obliterate" })).toBeNull();
    expect(sanitizeCleanupToolArgs({ stages: ["bogus"] })).toBeNull();
    expect(sanitizeCleanupToolArgs({ priorities: ["critical"] })).toBeNull();
    const override = await executeToolCall({
      tool: "propose_local_cleanup", args: { mode: "obliterate" },
    }, "zh-CN");
    expect(override.proposal).toBeUndefined();
    const stages = await executeToolCall({
      tool: "propose_local_cleanup", args: { stages: ["bogus"] },
    }, "zh-CN");
    expect(stages.proposal).toBeUndefined();
    expect(await store.emails.count()).toBe(0);
  });

  it("snapshots the proposal so concurrent double-apply deletes only the original mail once", async () => {
    await seedConfig([]);
    const first = makeEmail({ id: "stale-1", status: "tier2_done", subject: "Original one", receivedAt: BASE_TS });
    const second = makeEmail({ id: "stale-2", status: "tier2_done", subject: "Original two", receivedAt: BASE_TS + 1 });
    await store.emails.bulkPut([first, second]);
    const result = await executeToolCall({ tool: "propose_local_cleanup", args: { stages: ["unprocessed", "tier1_only", "failed", "tier2_done"] } }, "zh-CN");
    const proposal = result.proposal;
    expect(proposal).toBeDefined();
    if (proposal === undefined) return;
    const newcomer = makeEmail({ id: "stale-new", status: "tier2_done", subject: "Arrived after proposal", receivedAt: BASE_TS + 5000 });
    await store.emails.put(newcomer);
    const { sessionId, turnId } = addProposal(proposal);

    await Promise.all([
      applyToolProposal(sessionId, turnId, proposal.id, [], undefined, "zh-CN"),
      applyToolProposal(sessionId, turnId, proposal.id, [], undefined, "zh-CN"),
    ]);

    const stored = findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.[0];
    expect(stored?.status).toBe("applied");
    expect(stored?.undoData?.["deletedEmails"]).toBe(2);
    expect(await store.emails.get(newcomer.id)).toBeDefined();
    expect(await store.emails.get(first.id)).toBeUndefined();
    expect(await store.emails.get(second.id)).toBeUndefined();
    expect(await store.emails.count()).toBe(1);
  });

  it("does not inline more than 500 email ids into the persisted proposal while still executing accurately", async () => {
    await seedConfig([]);
    const emails: StoredEmail[] = [];
    for (let index = 0; index < 501; index += 1) {
      emails.push(makeEmail({ id: `bulk-${index}`, status: "tier2_done", receivedAt: BASE_TS + index }));
    }
    await store.emails.bulkPut(emails);
    const result = await executeToolCall({ tool: "propose_local_cleanup", args: { stages: ["unprocessed", "tier1_only", "failed", "tier2_done"] } }, "zh-CN");
    const proposal = result.proposal;
    expect(proposal).toBeDefined();
    if (proposal === undefined) return;
    expect(proposal.payload["snapshotComplete"]).toBe(false);
    expect(proposal.payload["snapshotEmailIds"]).toBeUndefined();
    expect(typeof proposal.payload["snapshotMaxReceivedAt"]).toBe("number");
    expect(JSON.stringify(proposal.payload).length).toBeLessThan(5000);

    const { sessionId, turnId } = addProposal(proposal);
    await applyToolProposal(sessionId, turnId, proposal.id, [], undefined, "zh-CN");
    const stored = findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.[0];
    expect(stored?.status).toBe("applied");
    expect(stored?.undoData?.["deletedEmails"]).toBe(501);
    expect(await store.emails.count()).toBe(0);
  });
});

describe("Phase 5.3 top usage banner reset", () => {
  it("blocks sync at the soft cap, then resets usage and restores sync from the banner button", async () => {
    await seedConfig([], "zh-CN");
    const view = await render(<App />);
    await flush();
    expect(buttonByExact(view.container, uiT("zh-CN", "usage.resetTodayContinue"))).toBeUndefined();

    const cap = getTokenSnapshot().dailySoftCap;
    tokenActions.recordTokens(cap + 1);
    await flush();
    expect(view.container.textContent).toContain(uiT("zh-CN", "usage.capTitle"));
    const reset = buttonByExact(view.container, uiT("zh-CN", "usage.resetTodayContinue"));
    expect(reset).toBeDefined();

    await expect(runSyncJob()).resolves.toBe(false);

    await act(async () => { reset?.click(); });
    await flush();
    const snapshot = getTokenSnapshot();
    expect(snapshot.todayUsed).toBe(0);
    expect(snapshot.isSoftCapReached).toBe(false);
    expect(buttonByExact(view.container, uiT("zh-CN", "usage.resetTodayContinue"))).toBeUndefined();
    expect(view.container.textContent).not.toContain(uiT("zh-CN", "usage.capTitle"));

    let restored = false;
    await act(async () => { restored = await runSyncJob(); });
    expect(restored).toBe(true);
    stopActiveJob();
  });
});
