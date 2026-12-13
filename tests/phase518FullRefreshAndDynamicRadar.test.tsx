import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  normalizeTopicKey,
  uiT,
  type EventChainRecord,
  type ExtractedItem,
  type StoredEmail,
} from "../src/index";
import { HomePage } from "../src/ui/pages/HomePage";
import { ProjectsPage } from "../src/ui/pages/ProjectsPage";
import {
  computeRadarVisibleRows,
  HighPriorityRadar,
  resolveRadarColumns,
} from "../src/ui/components/HighPriorityRadar";
import { TopSyncControls } from "../src/ui/components/TopSyncControls";
import { ConfigCheckpointsSection } from "../src/ui/components/ConfigCheckpointsSection";
import { CopilotSidebar } from "../src/ui/copilot/CopilotSidebar";
import { ToolConfirmCard } from "../src/ui/copilot/ToolConfirmCard";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { applyToolProposal, undoToolProposal } from "../src/ui/copilot/copilotApply";
import { setJobState, store as runtimeStore } from "../src/ui/services/runtime";
import { createGlobalCheckpoint } from "../src/ui/services/checkpointService";
import {
  clearCurrentlyDisplayedRadarIds,
  getCurrentlyDisplayedRadarIds,
  replaceDismissedRadarIds,
} from "../src/ui/state/radarStore";
import {
  forceRefreshWorkspace,
  getWorkspaceRefreshEpoch,
} from "../src/ui/state/workspaceLiveStore";
import { chatActions, createTurn, findSession, type ToolProposal } from "../src/ui/state/chatStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { projectActions } from "../src/ui/state/projectStore";
import { replaceAllOverrides } from "../src/ui/state/manualOverrideStore";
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

const DAY = 86_400_000;
const URGENT_TITLE = "\u7d27\u6025\u5408\u540c\u5ba1\u6279";
const NORMAL_TITLE = "\u5e38\u89c4\u9ad8\u4f18\u63d0\u9192";
const CORE_TITLE = "\u6838\u5fc3\u4fdd\u7559\u4e13\u9879";
const STALE_TITLE = "\u5386\u53f2\u9648\u65e7\u94fe";
const DEFAULT_INNER_WIDTH = window.innerWidth > 0 ? window.innerWidth : 1024;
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
function stringList(value: unknown): string[] {
  return asArray(value).map((entry) => (typeof entry === "string" ? entry : ""));
}
function proposalOperations(proposal: ToolProposal | undefined): Record<string, unknown>[] {
  if (proposal === undefined) return [];
  return asArray(asRecord(proposal.payload)["operations"]).map(asRecord);
}

function setWindowWidth(width: number): void {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: overrides.accountId ?? "acct-518",
    accountName: overrides.accountName ?? "Account 518",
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
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-518",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-518", receivedAt: Date.now() - 60_000,
    title: "Title " + emailId, summary: "Summary " + emailId, reason: "", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
    ...overrides,
  };
}

function makeChain(id: string, overrides: Partial<EventChainRecord> = {}): EventChainRecord {
  return {
    id,
    topicKey: overrides.topicKey ?? normalizeTopicKey(id),
    title: overrides.title ?? id,
    projectId: overrides.projectId ?? null,
    canonicalStage: "active",
    statusLabel: "In progress",
    manualRank: 10,
    isManualChain: true,
    boundEmailIds: [],
    unboundEmailIds: [],
    lastActivityAt: overrides.lastActivityAt ?? Date.now(),
    createdAt: Date.now(),
    updatedAt: Date.now(),
    ...overrides,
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
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 15)); });
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 4000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return;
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
  const session = chatActions.createSession("Phase 5.18 session");
  const turn = createTurn("assistant", "", { createdAt: Date.now() });
  turn.proposals = [proposal];
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id };
}

function storedProposal(sessionId: string, turnId: string, proposalId: string): ToolProposal | undefined {
  return findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.find((entry) => entry.id === proposalId);
}

function RefreshShell({ locale }: { locale: "zh-CN" | "en-US" }) {
  return (
    <div>
      <TopSyncControls locale={locale} onOpenScope={() => undefined} />
      <ConfigCheckpointsSection locale={locale} />
      <CopilotSidebar locale={locale} />
    </div>
  );
}

async function radarGovernanceProposal(args: Record<string, unknown>): Promise<ToolProposal> {
  const result = await executeToolCall({ tool: "propose_email_governance", args }, "zh-CN");
  expect(result.proposal).toBeDefined();
  if (result.proposal === undefined) throw new Error("missing radar governance proposal");
  return result.proposal;
}

beforeEach(async () => {
  localStorage.clear();
  setWindowWidth(1024);
  chatActions.resetTransientState();
  uiActions.setActivePage("home");
  uiActions.setTheme("light");
  uiActions.setViewportContext({
    selected_email_id: null,
    active_account: null,
    active_project_id: null,
    active_filters: { ...CLEARED_FILTERS },
  });
  projectActions.replaceAllProjects([]);
  replaceAllOverrides({});
  replaceDismissedRadarIds([]);
  clearCurrentlyDisplayedRadarIds();
  memoryActions.replaceAllNotes([]);
  setJobState({ running: false, jobKind: null, phaseKey: "status.ready", completed: 0, total: 0, cancelled: false, errorMessage: null });
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  chatActions.resetTransientState();
  setWindowWidth(DEFAULT_INNER_WIDTH);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 5.18 radar acknowledgement live sync and >60 scope integrity", () => {
  it("keeps the radar count in sync after an all_unacknowledged scope with 90 ids, preserves every id through scope toggles, and restores on undo", async () => {
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < 120; index += 1) {
      const emailId = "radar-mail-" + index;
      const itemId = "radar-item-" + index;
      const isUrgent = index < 30;
      const title = isUrgent ? URGENT_TITLE + " " + index : NORMAL_TITLE + " " + index;
      const receivedAt = isUrgent ? now - 300_000 - index : now - 1_000 - index;
      emails.push(makeEmail(emailId, { subject: title, receivedAt }));
      items.push(makeItem(itemId, emailId, { title, receivedAt, importanceScore: 9 }));
    }
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);
    await forceRefreshWorkspace({ broadcast: false });

    const view = await render(<HomePage locale="zh-CN" />);
    const cardCount = (): string => view.container.querySelector('[data-testid="radar-total-count"]')?.textContent ?? "";
    expect(cardCount()).toBe(uiT("zh-CN", "radar.count", { count: 120 }));
    expect(cardCount()).toContain("120");
    expect(view.container.querySelector('[data-testid="radar-showing-hint"]')).not.toBeNull();

    const proposal = await radarGovernanceProposal({
      operations: [{
        action: "acknowledge_radar",
        acknowledgeAllVisible: true,
        excludeKeywords: [URGENT_TITLE],
        radarScope: "all_unacknowledged",
      }],
    });
    const { sessionId, turnId } = addProposal(proposal);

    const firstCard = await render(<ToolConfirmCard locale="zh-CN" proposal={proposal} sessionId={sessionId} turnId={turnId} />);
    const firstToggle = firstCard.container.querySelector('[data-testid="radar-scope-toggle-btn"]');
    expect(firstToggle).not.toBeNull();
    await act(async () => { (firstToggle as HTMLButtonElement).click(); });
    await flush();
    const displayedProposal = storedProposal(sessionId, turnId, proposal.id) ?? proposal;
    const displayedOperation = proposalOperations(displayedProposal)[0] ?? {};
    expect(displayedProposal.payload["radarScope"]).toBe("displayed");
    expect(stringList(displayedOperation["itemIds"]).length).toBe(6);

    await unmount(firstCard);
    const secondCard = await render(<ToolConfirmCard locale="zh-CN" proposal={displayedProposal} sessionId={sessionId} turnId={turnId} />);
    const secondToggle = secondCard.container.querySelector('[data-testid="radar-scope-toggle-btn"]');
    expect(secondToggle).not.toBeNull();
    await act(async () => { (secondToggle as HTMLButtonElement).click(); });
    await flush();
    const finalProposal = storedProposal(sessionId, turnId, proposal.id) ?? proposal;
    const finalOperation = proposalOperations(finalProposal)[0] ?? {};
    expect(finalProposal.payload["radarScope"]).toBe("all_unacknowledged");
    expect(stringList(finalOperation["itemIds"]).length).toBe(90);
    expect(stringList(finalOperation["itemIds"]).length).not.toBe(60);

    await act(async () => { await applyToolProposal(sessionId, turnId, proposal.id, [], undefined, "zh-CN"); });
    await waitFor(() => cardCount() === uiT("zh-CN", "radar.count", { count: 30 }));
    expect(cardCount()).toBe(uiT("zh-CN", "radar.count", { count: 30 }));

    await act(async () => { await undoToolProposal(sessionId, turnId, proposal.id, { locale: "zh-CN" }); });
    await waitFor(() => cardCount() === uiT("zh-CN", "radar.count", { count: 120 }));
    expect(cardCount()).toBe(uiT("zh-CN", "radar.count", { count: 120 }));
  });
});

describe("Phase 5.18 project chain live query and batch deletion", () => {
  it("recovers the live query after a sync job, deletes 120 stale chains from 150, clears residual selection, and restores on undo", async () => {
    const now = Date.now();
    setJobState({ running: true, jobKind: "sync", phaseKey: "status.fetching", completed: 0, total: 150, cancelled: false, errorMessage: null });
    const chains: EventChainRecord[] = [];
    for (let index = 0; index < 30; index += 1) {
      chains.push(makeChain("core-" + index, { title: CORE_TITLE + " " + index, projectId: null, manualRank: 100, lastActivityAt: now - 1_000 }));
    }
    for (let index = 0; index < 120; index += 1) {
      chains.push(makeChain("stale-" + index, { title: STALE_TITLE + " " + index, projectId: null, manualRank: 10, lastActivityAt: now - 20 * DAY }));
    }
    await runtimeStore.event_chains.bulkPut(chains);
    setJobState({ running: false, jobKind: null, phaseKey: "status.syncDone", completed: 150, total: 150, cancelled: false, errorMessage: null });
    await forceRefreshWorkspace({ broadcast: false });

    const view = await render(<ProjectsPage locale="zh-CN" />);
    await waitFor(() => (view.container.textContent ?? "").includes(uiT("zh-CN", "chains.totalCount", { count: 150 })));
    expect(view.container.textContent ?? "").toContain(uiT("zh-CN", "chains.totalCount", { count: 150 }));

    const batchButton = view.container.querySelector('[data-testid="chains-batch-select-btn"]');
    expect(batchButton).not.toBeNull();
    await act(async () => { (batchButton as HTMLButtonElement).click(); });
    await flush();
    const checkbox = view.container.querySelector('[data-testid="chain-select-checkbox-stale-0"]');
    expect(checkbox).not.toBeNull();
    await act(async () => { (checkbox as HTMLInputElement).click(); });
    await flush();
    expect(view.container.textContent ?? "").toContain(uiT("zh-CN", "chains.selectedCount", { count: 1 }));

    const result = await executeToolCall({
      tool: "propose_event_chain_update",
      args: { operations: [{ action: "delete_chains", onlyInactive14d: true, excludeKeywords: [CORE_TITLE] }] },
    }, "zh-CN");
    expect(result.proposal).toBeDefined();
    if (result.proposal === undefined) throw new Error("missing chain deletion proposal");
    const proposal = result.proposal;
    const { sessionId, turnId } = addProposal(proposal);

    await act(async () => { await applyToolProposal(sessionId, turnId, proposal.id, [], undefined, "zh-CN"); });
    await waitFor(() => (view.container.textContent ?? "").includes(uiT("zh-CN", "chains.totalCount", { count: 30 })));
    expect(view.container.textContent ?? "").toContain(uiT("zh-CN", "chains.totalCount", { count: 30 }));
    expect(view.container.querySelector('[data-testid="event-chain-card-stale-0"]')).toBeNull();
    expect(view.container.textContent ?? "").toContain(uiT("zh-CN", "chains.selectedCount", { count: 0 }));

    await act(async () => { await undoToolProposal(sessionId, turnId, proposal.id, { locale: "zh-CN" }); });
    await waitFor(() => (view.container.textContent ?? "").includes(uiT("zh-CN", "chains.totalCount", { count: 150 })));
    expect(view.container.textContent ?? "").toContain(uiT("zh-CN", "chains.totalCount", { count: 150 }));
  });
});

describe("Phase 5.18 dynamic radar rows and displayed scope", () => {
  it("auto-grows from 2 to 4 rows when dragged, locks the displayed proposal to 12 visible cards, and resets to 148px", async () => {
    setWindowWidth(1100);
    localStorage.setItem("ci.radar.height", "210");
    const now = Date.now();
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < 20; index += 1) {
      const emailId = "rows-mail-" + index;
      const itemId = "rows-item-" + index;
      emails.push(makeEmail(emailId, { subject: NORMAL_TITLE + " " + index, receivedAt: now - index }));
      items.push(makeItem(itemId, emailId, { title: NORMAL_TITLE + " " + index, receivedAt: now - index, importanceScore: 9 }));
    }
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);
    await forceRefreshWorkspace({ broadcast: false });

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
    const grid = (): Element | null => view.container.querySelector('[data-testid="radar-card-grid"]');
    const cardCount = (): number => view.container.querySelectorAll('li[data-testid^="radar-card-"]').length;

    expect(grid()?.getAttribute("data-cols")).toBe("3");
    expect(grid()?.getAttribute("data-visible-rows")).toBe("2");
    expect(cardCount()).toBe(6);
    expect(getCurrentlyDisplayedRadarIds()).toHaveLength(6);

    const handle = view.container.querySelector('[data-testid="radar-resize-handle"]');
    expect(handle).not.toBeNull();
    await act(async () => {
      handle?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, clientY: 200 }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent("mousemove", { bubbles: true, clientY: 420 }));
    });
    await act(async () => {
      window.dispatchEvent(new MouseEvent("mouseup", { bubbles: true, clientY: 420 }));
    });
    await flush();

    expect(grid()?.getAttribute("data-visible-rows")).toBe("4");
    expect(cardCount()).toBe(12);
    expect(getCurrentlyDisplayedRadarIds()).toHaveLength(12);

    const proposal = await radarGovernanceProposal({
      operations: [{ action: "acknowledge_radar", acknowledgeAllVisible: true, radarScope: "displayed" }],
    });
    const operation = proposalOperations(proposal)[0] ?? {};
    expect(operation["radarReminderCount"]).toBe(12);
    expect(stringList(operation["itemIds"]).length).toBe(12);

    const reset = view.container.querySelector('[data-testid="radar-reset-height-btn"]');
    expect(reset).not.toBeNull();
    await act(async () => { (reset as HTMLButtonElement).click(); });
    await flush();
    expect(grid()?.getAttribute("data-visible-rows")).toBe("2");
    expect(cardCount()).toBe(6);
    expect(getCurrentlyDisplayedRadarIds()).toHaveLength(6);
  });
});

describe("Phase 5.18 responsive radar breakpoints", () => {
  it("maps container width to 1..4 columns and grows rows with panel height including a narrow single column", () => {
    expect(resolveRadarColumns(599)).toBe(1);
    expect(resolveRadarColumns(600)).toBe(2);
    expect(resolveRadarColumns(959)).toBe(2);
    expect(resolveRadarColumns(960)).toBe(3);
    expect(resolveRadarColumns(1399)).toBe(3);
    expect(resolveRadarColumns(1400)).toBe(4);

    expect(computeRadarVisibleRows(0)).toBe(2);
    expect(computeRadarVisibleRows(198)).toBe(2);
    expect(computeRadarVisibleRows(418)).toBe(4);
    expect(computeRadarVisibleRows(210 + 220)).toBe(4);

    const narrowDefault = resolveRadarColumns(480) * computeRadarVisibleRows(198);
    const narrowTall = resolveRadarColumns(480) * computeRadarVisibleRows(418);
    expect(narrowDefault).toBe(2);
    expect(narrowTall).toBe(4);
    expect(narrowTall).toBeGreaterThan(narrowDefault);

    expect(resolveRadarColumns(1100) * computeRadarVisibleRows(198)).toBe(6);
    expect(resolveRadarColumns(1100) * computeRadarVisibleRows(418)).toBe(12);
  });
});

describe("Phase 5.18 global refresh and cross-tab mutation bus", () => {
  it("places the global refresh button before Sync Now, refreshes on demand, and syncs checkpoints and memory badge", async () => {
    memoryActions.replaceAllNotes([]);
    const view = await render(<RefreshShell locale="zh-CN" />);
    await flush();

    const allButtons = Array.from(view.container.querySelectorAll("button"));
    const refreshIndex = allButtons.findIndex((button) => button.getAttribute("data-testid") === "global-refresh-view-btn");
    const syncIndex = allButtons.findIndex((button) => (button.textContent ?? "").includes(uiT("zh-CN", "top.syncNow")));
    expect(refreshIndex).toBeGreaterThanOrEqual(0);
    expect(syncIndex).toBeGreaterThanOrEqual(0);
    expect(refreshIndex).toBeLessThan(syncIndex);
    for (const locale of ["zh-CN", "en-US"] as const) {
      const hint = uiT(locale, "top.refreshViewHint");
      expect(hint.length).toBeGreaterThan(0);
      expect(/JSON|Schema|Tier\s*[123]|IndexedDB|Patch|Cron|Adapter|Tombstone|tombstone|MIME/.test(hint)).toBe(false);
    }

    const beforeEpoch = getWorkspaceRefreshEpoch();
    await createGlobalCheckpoint("v104-refresh-checkpoint");
    const notes = [{ id: "mem_refresh_518", title: "Refresh note", content: "note", scope: "global", pinned: false, updatedAt: Date.now() }];
    localStorage.setItem("ci.memories", JSON.stringify(notes));

    const refreshButton = view.container.querySelector('[data-testid="global-refresh-view-btn"]');
    expect(refreshButton).not.toBeNull();
    await act(async () => { (refreshButton as HTMLButtonElement).click(); });

    await waitFor(() => (view.container.textContent ?? "").includes(uiT("zh-CN", "top.refreshViewDone")));
    expect(getWorkspaceRefreshEpoch()).toBeGreaterThan(beforeEpoch);
    expect(view.container.textContent ?? "").toContain(uiT("zh-CN", "top.refreshViewDone"));
    await waitFor(() => (view.container.textContent ?? "").includes("v104-refresh-checkpoint"));
    expect(view.container.textContent ?? "").toContain("v104-refresh-checkpoint");
    await waitFor(() => view.container.querySelector('[data-testid="copilot-memory-count-badge"]')?.textContent === "1");
    expect(view.container.querySelector('[data-testid="copilot-memory-count-badge"]')?.textContent).toBe("1");
  });

  it("refreshes from an external BroadcastChannel message once, updates view data, and never loops", async () => {
    const view = await render(<RefreshShell locale="zh-CN" />);
    await flush();
    const beforeEpoch = getWorkspaceRefreshEpoch();
    await createGlobalCheckpoint("external-tab-checkpoint");

    const channel = new BroadcastChannel("ci_workspace_mutation_bus");
    try {
      await act(async () => {
        channel.postMessage({ type: "ci_workspace_mutated", senderTabId: "external-tab-test", timestamp: Date.now() });
        await new Promise<void>((resolve) => setTimeout(resolve, 20));
      });
      await waitFor(() => getWorkspaceRefreshEpoch() > beforeEpoch);
      const afterEpoch = getWorkspaceRefreshEpoch();
      expect(afterEpoch).toBeGreaterThan(beforeEpoch);
      await waitFor(() => (view.container.textContent ?? "").includes("external-tab-checkpoint"));
      expect(view.container.textContent ?? "").toContain("external-tab-checkpoint");
      await flush();
      expect(getWorkspaceRefreshEpoch()).toBe(afterEpoch);
    } finally {
      channel.close();
    }
  });
});