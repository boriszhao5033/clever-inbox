import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  LLMHttpError,
  ThunderbirdAdapter,
  callCopilotLLM,
  callTextLLM,
  createDefaultConfig,
  isModelNotFoundHttpError,
  normalizeTopicKey,
  uiT,
  type EventChainRecord,
  type ExtractedItem,
  type MailAccountInfo,
  type ModelSlotConfig,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { CopilotSidebar } from "../src/ui/copilot/CopilotSidebar";
import {
  LARGE_BATCH_WARNING_THRESHOLD,
  applyToolProposal,
  estimateProposalAffectedCount,
  undoToolProposal,
} from "../src/ui/copilot/copilotApply";
import { classifyCopilotError } from "../src/ui/services/copilotRuntime";
import { runCopilotTurn } from "../src/ui/copilot/copilotTools";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { COPILOT_TOOL_SPECS } from "../src/ui/copilot/copilotToolSpecs";
import { CopilotMessageList } from "../src/ui/copilot/CopilotMessageList";
import { ToolConfirmCard } from "../src/ui/copilot/ToolConfirmCard";
import { SyncScopeModal } from "../src/ui/components/SyncScopeModal";
import { createGlobalCheckpoint, restoreGlobalCheckpoint } from "../src/ui/services/checkpointService";
import { reconcileEventChains } from "../src/ui/services/eventChainService";
import { configureRateGovernorForTests, resetRateGovernor } from "../src/ui/services/llmRateGovernor";
import { healWorkspaceOrphanReferences } from "../src/ui/services/orphanSelfHealService";
import { listAvailableAccounts, store as runtimeStore, windowedAdapter } from "../src/ui/services/runtime";
import {
  chatActions,
  createTurn,
  findSession,
  type ChatTurnError,
  type ToolProposal,
} from "../src/ui/state/chatStore";
import {
  didProjectsHydrationFail,
  hydrateProjectsFromDb,
  projectActions,
  type TrackedProject,
} from "../src/ui/state/projectStore";
import {
  flushOverridePersistence,
  getOverridesSnapshot,
  replaceAllOverrides,
} from "../src/ui/state/manualOverrideStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { replaceDismissedRadarIds } from "../src/ui/state/radarStore";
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
const CHAIN_PREVIEW_WARNING = "WARNING: Preview truncated. For bulk update/delete, NEVER pass preview chainIds; pass filter parameters (onlyInactive14d, onlyFreeChains, excludeKeywords, query, etc.) directly!";
const LIVE_AVAILABLE = existsSync(join(process.cwd(), ".local-fixtures", "llm.local.json"));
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
function parseJson(content: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(content);
    return asRecord(parsed);
  } catch {
    return {};
  }
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: overrides.accountId ?? "acct-517",
    accountName: overrides.accountName ?? "Account 517",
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
    syncBatchId: "batch-517",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch-517", receivedAt: Date.now() - 60_000,
    title: "Title " + emailId, summary: "Summary " + emailId, reason: "", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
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

function makeProject(id: string, name: string, overrides: Partial<TrackedProject> = {}): TrackedProject {
  return {
    id, name, description: "", setName: "", isIgnored: false, linkedRuleIds: [], keywordFilters: [],
    includedEmailIds: [], excludedEmailIds: [], columns: [], rows: [], sortBy: null, manualRank: 10,
    manualStage: null, manualStatusLabel: "", updatedAt: Date.now(), ...overrides,
  };
}

function makeRule(id: string, name: string): RulesConfig["rules"][number] {
  return {
    id, name, enabled: true, override_spam: false, priority: "medium",
    match_hint: "phase 5.17 rule", display_mode: "compact_list", custom_fields: [], color: "#2563EB",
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
  for (let index = 0; index < 4; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 10)); });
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
  const session = chatActions.createSession("Phase 5.17 session");
  const turn = createTurn("assistant", "", { createdAt: Date.now() });
  turn.proposals = [proposal];
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id };
}

function storedProposal(sessionId: string, turnId: string, proposalId: string): ToolProposal | undefined {
  return findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.find((entry) => entry.id === proposalId);
}

async function runTool(tool: Parameters<typeof executeToolCall>[0]["tool"], args: Record<string, unknown>) {
  return executeToolCall({ tool, args }, "en-US");
}

beforeEach(async () => {
  localStorage.clear();
  configureRateGovernorForTests(null);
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
  memoryActions.replaceAllNotes([]);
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
describe("Phase 5.17 Bug 1 account read, fallback and SyncScopeModal states", () => {
  it("calls messenger.accounts.list(false) first", async () => {
    const calls: Array<boolean | undefined> = [];
    const adapter = new ThunderbirdAdapter({
      messenger: {
        accounts: {
          list: async (includeSubFolders?: boolean) => {
            calls.push(includeSubFolders);
            return [{ id: "acct-a", name: "Account A" }];
          },
        },
      } as never,
    });
    const accounts = await adapter.listAccounts();
    expect(calls[0]).toBe(false);
    expect(accounts).toEqual([{ id: "acct-a", name: "Account A" }]);
  });

  it("falls back to accounts.list() when list(false) throws", async () => {
    const calls: Array<boolean | undefined> = [];
    const adapter = new ThunderbirdAdapter({
      messenger: {
        accounts: {
          list: async (includeSubFolders?: boolean) => {
            calls.push(includeSubFolders);
            if (includeSubFolders === false) throw new Error("nested read rejected");
            return [{ id: "acct-b", name: "Account B" }];
          },
        },
      } as never,
    });
    const accounts = await adapter.listAccounts();
    expect(calls).toEqual([false, undefined]);
    expect(accounts).toEqual([{ id: "acct-b", name: "Account B" }]);
  });

  it("records the last account read error and returns an empty list without crashing", async () => {
    const adapter = new ThunderbirdAdapter({
      messenger: {
        accounts: {
          list: async () => { throw new Error("accounts backend unavailable"); },
        },
      } as never,
    });
    const accounts = await adapter.listAccounts();
    expect(accounts).toEqual([]);
    expect(adapter.getLastAccountReadError()).toContain("accounts backend unavailable");
  });

  it("falls back to account.folders and folders.getSubFolders when rootFolder.subFolders is empty", async () => {
    const directScanned: string[] = [];
    const directAdapter = new ThunderbirdAdapter({
      messenger: {
        accounts: { list: async () => [{ id: "acct-c", name: "C", rootFolder: { id: "root-c", subFolders: [] }, folders: [{ id: "direct-folder", name: "Direct", type: "inbox" }] }] },
        folders: { query: async () => [] },
        messages: {
          list: async (folder: string | { id?: string }) => {
            directScanned.push(typeof folder === "string" ? folder : (folder.id ?? ""));
            return { messages: [] };
          },
          continueList: async () => ({ messages: [] }),
        },
      } as never,
    });
    await directAdapter.listNew([]);
    expect(directScanned).toContain("direct-folder");

    const fetchedScanned: string[] = [];
    const fetchedRoots: string[] = [];
    const fetchedAdapter = new ThunderbirdAdapter({
      messenger: {
        accounts: { list: async () => [{ id: "acct-d", name: "D", rootFolder: { id: "root-d", subFolders: [] }, folders: [] }] },
        folders: {
          query: async () => [],
          getSubFolders: async (rootId: string) => {
            fetchedRoots.push(rootId);
            return [{ id: "fetched-folder", name: "Fetched", type: "inbox" }];
          },
        },
        messages: {
          list: async (folder: string | { id?: string }) => {
            fetchedScanned.push(typeof folder === "string" ? folder : (folder.id ?? ""));
            return { messages: [] };
          },
          continueList: async () => ({ messages: [] }),
        },
      } as never,
    });
    await fetchedAdapter.listNew([]);
    expect(fetchedRoots).toContain("root-d");
    expect(fetchedScanned).toContain("fetched-folder");
  });

  it("never short-circuits the local fallback and never calls emails.toArray", async () => {
    await runtimeStore.emails.bulkPut([
      makeEmail("e-a", { accountId: "acct-one", accountName: "One" }),
      makeEmail("e-b", { accountId: "acct-two", accountName: "Two" }),
    ]);
    vi.spyOn(windowedAdapter, "listAccounts").mockRejectedValue(new Error("accounts api down"));
    const toArraySpy = vi.spyOn(runtimeStore.emails, "toArray");
    const accounts = await listAvailableAccounts();
    expect(accounts.map((entry) => entry.id).sort()).toEqual(["acct-one", "acct-two"]);
    expect(accounts.map((entry) => entry.name).sort()).toEqual(["One", "Two"]);
    expect(toArraySpy).not.toHaveBeenCalled();
  });

  it("shows a loading state before the first frame and resolves into fallback account checkboxes", async () => {
    await runtimeStore.emails.bulkPut([
      makeEmail("e-a", { accountId: "acct-one", accountName: "One" }),
      makeEmail("e-b", { accountId: "acct-two", accountName: "Two" }),
    ]);
    let resolveAccounts: ((accounts: MailAccountInfo[]) => void) | undefined;
    const pending = new Promise<MailAccountInfo[]>((resolve) => { resolveAccounts = resolve; });
    vi.spyOn(windowedAdapter, "listAccounts").mockReturnValue(pending);
    const view = await render(<SyncScopeModal open={true} locale="zh-CN" onClose={() => undefined} />);
    const loading = view.container.querySelector('[data-testid="sync-scope-loading"]');
    expect(loading).not.toBeNull();
    expect(loading?.textContent ?? "").toContain(uiT("zh-CN", "sync.scope.loadingAccounts"));
    expect(loading?.textContent ?? "").not.toContain(uiT("zh-CN", "sync.scope.noAccountsAvailable"));
    resolveAccounts?.([]);
    await flush();
    expect(view.container.querySelector('[data-testid="sync-scope-loading"]')).toBeNull();
    const accountCheckboxes = Array.from(view.container.querySelectorAll('input[type="checkbox"]')).filter((element) => {
      const label = element.closest("label");
      const text = label?.textContent ?? "";
      return text.includes("One") || text.includes("Two");
    });
    expect(accountCheckboxes).toHaveLength(2);
    expect(view.container.textContent ?? "").toContain("One");
    expect(view.container.textContent ?? "").toContain("Two");
  });

  it("renders a concrete diagnostic instead of silently swallowing account errors", async () => {
    vi.spyOn(windowedAdapter, "listAccounts").mockRejectedValue(new Error("accounts backend unavailable"));
    const view = await render(<SyncScopeModal open={true} locale="zh-CN" onClose={() => undefined} />);
    const error = view.container.querySelector('[data-testid="sync-scope-error"]');
    expect(error).not.toBeNull();
    expect(error?.textContent ?? "").toContain(uiT("zh-CN", "sync.scope.noAccountsAvailable"));
    expect(error?.textContent ?? "").toContain("accounts backend unavailable");
  });
});
describe("Phase 5.17 Bug 2 physical gesture scroll pinning", () => {
  it("keeps pinned through a short shrink, follows new proposals, and unpins only on a real upward wheel", async () => {
    const session = chatActions.createSession("Scroll session");
    chatActions.appendTurn(session.id, createTurn("assistant", "Hello from the assistant", { createdAt: Date.now() }));
    const view = await render(<CopilotSidebar locale="zh-CN" />);
    const scroller = view.container.querySelector<HTMLDivElement>('[data-testid="copilot-message-scroll"]');
    expect(scroller).not.toBeNull();
    if (scroller === null) return;

    let scrollHeight = 900;
    let scrollTop = 500;
    Object.defineProperty(scroller, "clientHeight", { configurable: true, get: () => 400 });
    Object.defineProperty(scroller, "scrollHeight", { configurable: true, get: () => scrollHeight });
    Object.defineProperty(scroller, "scrollTop", {
      configurable: true,
      get: () => scrollTop,
      set: (value: number) => { scrollTop = value; },
    });

    await act(async () => {
      scrollTop = 500;
      scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await flush();
    expect(scroller.getAttribute("data-pinned")).toBe("true");

    scrollHeight = 890;
    scrollTop = 490;
    await act(async () => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await flush();
    expect(scroller.getAttribute("data-pinned")).toBe("true");
    expect(view.container.querySelector('[data-testid="copilot-scroll-to-bottom"]')).toBeNull();

    scrollHeight = 1240;
    const proposalTurn = createTurn("assistant", "", { createdAt: Date.now() });
    proposalTurn.proposals = [{
      id: "p-scroll",
      tool: "write_memory",
      status: "pending",
      summary: "Remember a note",
      payload: { title: "Scroll note", content: "A long proposal card", scope: "global" },
    }];
    await act(async () => {
      chatActions.appendTurn(session.id, proposalTurn);
    });
    await flush();
    expect(scrollTop).toBe(1240);

    await act(async () => {
      scroller.dispatchEvent(new WheelEvent("wheel", { deltaY: -40, bubbles: true }));
    });
    await flush();
    expect(scroller.getAttribute("data-pinned")).toBe("false");
    expect(view.container.querySelector('[data-testid="copilot-scroll-to-bottom"]')).not.toBeNull();

    scrollTop = 1200;
    await act(async () => {
      scroller.dispatchEvent(new Event("scroll", { bubbles: true }));
    });
    await flush();
    expect(scroller.getAttribute("data-pinned")).toBe("true");
    expect(view.container.querySelector('[data-testid="copilot-scroll-to-bottom"]')).toBeNull();
  });
});

describe("Phase 5.17 Bug 3 tool schema parity and truncation-safe chain deletion", () => {
  function specByName(name: string) {
    const spec = COPILOT_TOOL_SPECS.find((entry) => entry.name === name);
    if (spec === undefined) throw new Error("Missing tool spec: " + name);
    return spec;
  }
  function propertiesOf(schema: Record<string, unknown>): Record<string, unknown> {
    return asRecord(schema["properties"]);
  }

  it("keeps all 20 tool schemas non-empty and fully aligned", () => {
    expect(COPILOT_TOOL_SPECS).toHaveLength(20);
    for (const spec of COPILOT_TOOL_SPECS) {
      expect(Object.keys(propertiesOf(spec.parameters)).length, spec.name).toBeGreaterThan(0);
    }

    const chainParams = propertiesOf(specByName("propose_event_chain_update").parameters);
    const chainOperation = asRecord(asRecord(asRecord(chainParams["operations"])["items"])["properties"]);
    const actions = asArray(asRecord(chainOperation["action"])["enum"]).map((entry) => String(entry));
    expect(new Set(actions)).toEqual(new Set([
      "add_standalone_event", "update_chain_status", "update_project_status", "create_chain", "rename_chain",
      "archive_chain", "merge_chains", "split_chain", "bind_emails", "unbind_emails", "move_and_reorder",
      "set_chain_mode", "update_event_node", "delete_event_node", "clean_junk_chains", "delete_chains",
      "batch_remove_nodes",
    ]));
    for (const field of [
      "onlyInactive14d", "inactiveDays", "olderThanDays", "staleOnly", "excludeKeywords", "excludeChainIds",
      "onlyFreeChains", "projectId", "stages", "query", "chainIds", "includeArchived", "title", "newTitle",
      "stage", "statusLabel", "color", "residualNote", "seedEmailId", "autoBackfillRelated", "emailIds",
      "nodeId", "nodeIds", "manualRank", "mode",
    ]) {
      expect(chainOperation, "propose_event_chain_update missing " + field).toHaveProperty(field);
    }

    const projectParams = propertiesOf(specByName("propose_project_manage").parameters);
    const projectOperation = asRecord(asRecord(asRecord(projectParams["operations"])["items"])["properties"]);
    for (const field of [
      "projectId", "name", "description", "keywordFilters", "linkedRuleIds", "color", "manualStage",
      "manualStatusLabel", "isIgnored", "includeEmailIds", "excludeEmailIds", "removeIncludedEmailIds",
      "removeExcludedEmailIds",
    ]) {
      expect(projectOperation, "propose_project_manage missing " + field).toHaveProperty(field);
    }

    const reportFilters = propertiesOf(asRecord(propertiesOf(specByName("generate_custom_report").parameters)["filters"]));
    for (const field of ["ruleIds", "accountIds", "senderQueries", "eventKeyword", "excludeEmailIds", "excludeIgnored"]) {
      expect(reportFilters, "generate_custom_report filters missing " + field).toHaveProperty(field);
    }

    const lockedItem = propertiesOf(asRecord(asRecord(propertiesOf(specByName("propose_locked_edits").parameters)["items"])["items"]));
    for (const field of ["targetType", "emailId", "projectId", "rowId", "colKey", "value", "mode"]) {
      expect(lockedItem, "propose_locked_edits item missing " + field).toHaveProperty(field);
    }

    const governanceOperation = propertiesOf(asRecord(asRecord(propertiesOf(specByName("propose_email_governance").parameters)["operations"])["items"]));
    for (const field of ["action", "emailIds", "itemIds", "radarScope", "excludeIds", "excludeKeywords"]) {
      expect(governanceOperation, "propose_email_governance operation missing " + field).toHaveProperty(field);
    }

    const rulePatch = propertiesOf(asRecord(propertiesOf(specByName("propose_rule_patch").parameters)["patch"]));
    expect(rulePatch).toHaveProperty("operations");
    const ruleOperation = propertiesOf(asRecord(asRecord(rulePatch["operations"])["items"]));
    for (const field of ["op", "rule_id", "rule", "changes"]) {
      expect(ruleOperation, "propose_rule_patch operation missing " + field).toHaveProperty(field);
    }

    const repair = propertiesOf(specByName("propose_data_repair").parameters);
    for (const field of ["mode", "range", "useCurrentFilter", "emailIds", "accountMinDates"]) {
      expect(repair, "propose_data_repair missing " + field).toHaveProperty(field);
    }

    const table = propertiesOf(specByName("organize_project_table").parameters);
    for (const field of ["columns", "rows", "updateCells", "deleteRowIds", "mode"]) {
      expect(table, "organize_project_table missing " + field).toHaveProperty(field);
    }

    const chainLimit = asRecord(propertiesOf(specByName("read_event_chains").parameters)["limit"]);
    expect(chainLimit["maximum"]).toBe(200);
  });

  it("emits the truncation warning on the Summary line when the preview is capped", async () => {
    const chains: EventChainRecord[] = [];
    for (let index = 0; index < 25; index += 1) {
      chains.push(makeChain("read-" + index, { title: "Read chain " + index, projectId: null }));
    }
    await runtimeStore.event_chains.bulkPut(chains);

    const wide = await runTool("read_event_chains", { onlyFreeChains: true, limit: 200 });
    const wideSummary = parseJson((wide.content.split("\n")[0] ?? "").replace("Summary: ", ""));
    expect(Number(wideSummary["previewCount"])).toBe(25);
    expect(wideSummary["hasMore"]).toBe(false);

    const capped = await runTool("read_event_chains", { onlyFreeChains: true, limit: 20 });
    const firstLine = capped.content.split("\n")[0] ?? "";
    expect(firstLine.startsWith("Summary: ")).toBe(true);
    expect(firstLine).toContain(CHAIN_PREVIEW_WARNING);
    const cappedSummary = parseJson(firstLine.replace("Summary: ", ""));
    expect(cappedSummary["hasMore"]).toBe(true);
    expect(Number(cappedSummary["totalMatched"])).toBe(25);
  });

  it("auto-expands a truncated 20 or 50 chain id list to the full filtered set", async () => {
    const now = Date.now();
    const normal: EventChainRecord[] = [];
    for (let index = 0; index < 105; index += 1) {
      normal.push(makeChain("normal-" + index, { title: "Stale free chain " + index, projectId: null, lastActivityAt: now - 20 * DAY }));
    }
    const school: EventChainRecord[] = [];
    for (let index = 0; index < 15; index += 1) {
      school.push(makeChain("school-" + index, {
        title: "UNSW \u5b66\u6821\u901a\u77e5 " + index,
        projectId: null,
        lastActivityAt: now - 20 * DAY,
      }));
    }
    await runtimeStore.event_chains.bulkPut([...normal, ...school]);
    const previewIds = normal.slice(0, 20).map((chain) => chain.id);
    const previewIds50 = normal.slice(0, 50).map((chain) => chain.id);

    for (const chainIds of [previewIds, previewIds50]) {
      const result = await runTool("propose_event_chain_update", {
        operations: [{
          action: "delete_chains",
          chainIds,
          onlyInactive14d: true,
          excludeKeywords: ["UNSW", "\u5b66\u6821"],
        }],
      });
      expect(result.proposal).toBeDefined();
      const proposal = result.proposal as ToolProposal;
      const operation = asRecord(asArray(proposal.payload["operations"])[0]);
      const resolved = asArray(operation["resolvedChainIds"]).map((entry) => String(entry));
      expect(resolved).toHaveLength(105);
      expect(resolved.some((id) => id.startsWith("school-"))).toBe(false);
    }
  });

  it("honors the large-batch threshold at exactly 50", async () => {
    expect(LARGE_BATCH_WARNING_THRESHOLD).toBe(50);
    const chainIds = Array.from({ length: 50 }, (_, index) => "batch-" + index);
    const proposal: ToolProposal = {
      id: "p-50",
      tool: "propose_event_chain_update",
      status: "pending",
      summary: "Delete exactly fifty chains",
      kind: "event_chain_update",
      payload: { operations: [{ action: "delete_chains", resolvedChainIds: chainIds, chainIds }] },
    };
    expect(estimateProposalAffectedCount(proposal)).toBe(50);
    const view = await render(<ToolConfirmCard locale="zh-CN" proposal={proposal} />);
    expect(view.container.querySelector('[data-testid="large-batch-warning-banner"]')).not.toBeNull();
  });
});
describe("Phase 5.17 Bug 4 fast model-not-found diagnostics and failed confirm cards", () => {
  function classificationTurnError(locale: "zh-CN" | "en-US", error: unknown): ChatTurnError {
    const classified = classifyCopilotError(error, locale, { slotName: "chat" });
    return {
      summary: classified.summary,
      retryPrompt: "retry",
      code: classified.code,
      title: classified.title,
      suggestion: classified.suggestion,
      ...(classified.canOpenSettings === undefined ? {} : { canOpenSettings: classified.canOpenSettings }),
      ...(classified.slotName === undefined ? {} : { slotName: classified.slotName }),
      ...(classified.slotLabel === undefined ? {} : { slotLabel: classified.slotLabel }),
      ...(classified.modelName === undefined ? {} : { modelName: classified.modelName }),
      ...(classified.status === undefined ? {} : { status: classified.status }),
    };
  }

  it("throws on the first HTTP 400 model-not-found response with zero retries", async () => {
    const slot: ModelSlotConfig = {
      slot: "chat",
      baseUrl: "https://deepseek.invalid/v1",
      apiKey: "sk-test-517",
      model: "deepseek-flasha",
    };
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return {
        ok: false,
        status: 400,
        text: async () => '{"error":{"message":"Model Not Exist"}}',
      } as unknown as Response;
    };
    const startedAt = Date.now();
    let caught: unknown;
    try {
      await callCopilotLLM(slot, [{ role: "user", content: "hello" }], { fetchImpl, maxRetries: 5, baseBackoffMs: 1 });
    } catch (error) {
      caught = error;
    }
    const elapsed = Date.now() - startedAt;
    expect(calls).toBe(1);
    expect(elapsed).toBeLessThan(1000);
    expect(caught).toBeInstanceOf(LLMHttpError);
    if (caught instanceof LLMHttpError) {
      expect(caught.status).toBe(400);
      expect(isModelNotFoundHttpError(caught.status, caught.message)).toBe(true);
      expect(caught.slotName).toBe("chat");
      expect(caught.modelName).toBe("deepseek-flasha");
    }
  });

  it("renders slot, model, open-settings and retry in both locales", async () => {
    const raised = new LLMHttpError(400, '{"error":{"message":"Model Not Exist"}}', {
      slotName: "chat",
      modelName: "deepseek-flasha",
    });
    for (const locale of ["zh-CN", "en-US"] as const) {
      const session = chatActions.createSession("Diagnostic " + locale);
      chatActions.appendTurn(session.id, createTurn("assistant", "", {
        createdAt: Date.now(),
        error: classificationTurnError(locale, raised),
      }));
      const live = findSession(session.id);
      expect(live).not.toBeNull();
      if (live === null) continue;
      const view = await render(<CopilotMessageList locale={locale} session={live} busy={false} onRetry={() => undefined} />);
      const card = view.container.querySelector('[data-testid="copilot-error-diagnostic-card"]');
      expect(card, locale).not.toBeNull();
      const text = card?.textContent ?? "";
      expect(text).toContain(uiT(locale, "slot.chat.label"));
      expect(text).toContain("deepseek-flasha");
      expect(view.container.querySelector('[data-testid="copilot-error-open-settings"]')).not.toBeNull();
      expect(view.container.querySelector('[data-testid="copilot-error-retry"]')).not.toBeNull();
      await unmount(view);
    }
  });

  it("marks apply and undo failures on the proposal and renders the retry card", async () => {
    await runtimeStore.event_chains.bulkPut([makeChain("c-fail", { title: "Failure chain" })]);

    const applyResult = await runTool("propose_event_chain_update", {
      operations: [{ action: "delete_chains", chainIds: ["c-fail"] }],
    });
    expect(applyResult.proposal).toBeDefined();
    const applyProposal = applyResult.proposal as ToolProposal;
    const applyIds = addProposal(applyProposal);
    const suppressionsSpy = vi.spyOn(runtimeStore, "listEventChainSuppressions").mockRejectedValueOnce(new Error("suppression read boom"));
    await applyToolProposal(applyIds.sessionId, applyIds.turnId, applyProposal.id, [], undefined, "zh-CN");
    suppressionsSpy.mockRestore();
    const failedApply = storedProposal(applyIds.sessionId, applyIds.turnId, applyProposal.id);
    expect(failedApply?.status).toBe("failed");
    expect(failedApply?.failedPhase).toBe("apply");
    expect((failedApply?.errorDiagnostic?.summary ?? "").length).toBeGreaterThan(0);
    if (failedApply !== undefined) {
      const failedView = await render(
        <ToolConfirmCard locale="zh-CN" proposal={failedApply} sessionId={applyIds.sessionId} turnId={applyIds.turnId} />,
      );
      expect(failedView.container.querySelector('[data-testid="tool-proposal-error-card"]')).not.toBeNull();
      expect(failedView.container.querySelector('[data-testid="tool-proposal-retry-btn"]')).not.toBeNull();
      await unmount(failedView);
    }

    await runtimeStore.event_chains.bulkPut([makeChain("c-undo", { title: "Undo chain" })]);
    const undoResult = await runTool("propose_event_chain_update", {
      operations: [{ action: "delete_chains", chainIds: ["c-undo"] }],
    });
    expect(undoResult.proposal).toBeDefined();
    const undoProposal = undoResult.proposal as ToolProposal;
    const undoIds = addProposal(undoProposal);
    await applyToolProposal(undoIds.sessionId, undoIds.turnId, undoProposal.id, [], undefined, "zh-CN");
    expect(storedProposal(undoIds.sessionId, undoIds.turnId, undoProposal.id)?.status).toBe("applied");
    const deltaSpy = vi.spyOn(runtimeStore, "applyScopedEventChainDelta").mockRejectedValueOnce(new Error("undo boom"));
    await undoToolProposal(undoIds.sessionId, undoIds.turnId, undoProposal.id, { locale: "zh-CN" });
    deltaSpy.mockRestore();
    const failedUndo = storedProposal(undoIds.sessionId, undoIds.turnId, undoProposal.id);
    expect(failedUndo?.status).toBe("failed");
    expect(failedUndo?.failedPhase).toBe("undo");
    expect((failedUndo?.errorDiagnostic?.summary ?? "").length).toBeGreaterThan(0);
    if (failedUndo !== undefined) {
      const undoView = await render(
        <ToolConfirmCard locale="zh-CN" proposal={failedUndo} sessionId={undoIds.sessionId} turnId={undoIds.turnId} />,
      );
      expect(undoView.container.querySelector('[data-testid="tool-proposal-error-card"]')).not.toBeNull();
      expect(undoView.container.querySelector('[data-testid="tool-proposal-retry-btn"]')).not.toBeNull();
    }
  });
});

describe("Phase 5.17 Bug 5 safety loops and detail regressions", () => {
  it("fuses orphan-project healing and reconciliation when project hydration failed", async () => {
    await runtimeStore.event_chains.bulkPut([makeChain("c-keep", { title: "Keep chain", projectId: "proj-keep" })]);
    const hydrateSpy = vi.spyOn(runtimeStore, "listTrackedProjectRows").mockRejectedValueOnce(new Error("projects db down"));
    const result = await hydrateProjectsFromDb(runtimeStore);
    hydrateSpy.mockRestore();
    expect(result.ok).toBe(false);
    expect(didProjectsHydrationFail()).toBe(true);
    await healWorkspaceOrphanReferences(runtimeStore);
    await reconcileEventChains(runtimeStore, { projects: [], outputLanguage: "en-US", nowMs: Date.now() });
    expect((await runtimeStore.event_chains.get("c-keep"))?.projectId).toBe("proj-keep");
  });

  it("restores manual overrides from a global checkpoint into memory and the persisted table", async () => {
    replaceAllOverrides({
      "e-lock": { emailId: "e-lock", user_locked: true, extraTags: [], fields: { summary: "locked summary" }, updatedAt: Date.now() },
    });
    await flushOverridePersistence();
    const checkpoint = await createGlobalCheckpoint("v103-cp");
    replaceAllOverrides({});
    await flushOverridePersistence();
    expect(Object.keys(getOverridesSnapshot())).toHaveLength(0);
    await restoreGlobalCheckpoint(checkpoint.id);
    expect(getOverridesSnapshot()["e-lock"]).toBeDefined();
    const rows = await runtimeStore.manual_overrides.toArray();
    expect(rows.some((row) => row.emailId === "e-lock")).toBe(true);
  });

  it("injects disabled thinking by default when thinkingMode is undefined", async () => {
    let requestBody: Record<string, unknown> = {};
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (typeof init?.body === "string") requestBody = asRecord(JSON.parse(init.body));
      return {
        ok: true,
        status: 200,
        text: async () => JSON.stringify({ choices: [{ message: { content: "ok" } }] }),
      } as unknown as Response;
    };
    const slot: ModelSlotConfig = {
      slot: "tier1",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-test-517",
      model: "deepseek-flash",
    };
    const content = await callTextLLM(slot, [{ role: "user", content: "hello" }], { fetchImpl, maxRetries: 0 });
    expect(content).toBe("ok");
    expect(requestBody["thinking"]).toEqual({ type: "disabled" });
  });

  it("returns validation failures with candidates for ghost references", async () => {
    const config = createDefaultConfig({ uiLocale: "en-US" });
    config.rules = [makeRule("r-keep", "Keep rule")];
    await runtimeStore.config.put({ key: "active", config, updatedAt: Date.now() });
    await runtimeStore.emails.bulkPut([
      makeEmail("e-1", { accountId: "acct-one", accountName: "One" }),
      makeEmail("e-2", { accountId: "acct-two", accountName: "Two" }),
    ]);
    await runtimeStore.items.bulkPut([makeItem("e-1::item", "e-1"), makeItem("e-2::item", "e-2")]);
    await runtimeStore.event_chains.bulkPut([makeChain("c-keep", { title: "Keep chain" })]);

    const rename = await runTool("propose_event_chain_update", {
      operations: [{ action: "rename_chain", chainId: "ghost-chain", newTitle: "New title" }],
    });
    expect(rename.validationFailed).toBe(true);
    expect(asArray(parseJson(rename.content)["validCandidates"]).length).toBeGreaterThan(0);

    const cleanup = await runTool("propose_local_cleanup", { accountId: "ghost-account" });
    expect(cleanup.validationFailed).toBe(true);
    expect(asArray(parseJson(cleanup.content)["validCandidates"]).length).toBeGreaterThan(0);

    const rulePatch = await runTool("propose_rule_patch", {
      patch: { operations: [{ op: "update_rule", changes: { name: "Renamed" } }] },
    });
    expect(rulePatch.validationFailed).toBe(true);
    expect(asArray(parseJson(rulePatch.content)["validCandidates"]).length).toBeGreaterThan(0);
  });
});
interface LlmLocalConfig { baseUrl: string; apiKey: string; model: string; }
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

describe("Phase 5.17 live deepseek-flash 105 of 120 chain deletion", () => {
  it.runIf(LIVE_AVAILABLE)("deletes exactly 105 unrelated stale chains, keeps 15 school chains, streams progress and undoes", async () => {
    configureRateGovernorForTests({ pacingMsOverride: 0, defaultBackoffScheduleMs: [1, 1] });
    const realFetch = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      if (init === undefined) return realFetch(input);
      const { signal: _signal, ...rest } = init;
      return realFetch(input, rest);
    });
    const llm = parseLlmConfig(JSON.parse(readFileSync(join(process.cwd(), ".local-fixtures", "llm.local.json"), "utf8")));
    const summary = await runtimeStore.saveNamedKey({ name: "live-deepseek-517", baseUrl: llm.baseUrl, apiKey: llm.apiKey });
    for (const slot of ["tier1", "tier2", "tier3", "chat"] as const) {
      await runtimeStore.saveSlotBinding({ slot, keyId: summary.id, model: llm.model });
    }

    const now = Date.now();
    const chains: EventChainRecord[] = [];
    for (let index = 0; index < 105; index += 1) {
      chains.push(makeChain("stale-" + index, {
        title: "Stale free chain " + index,
        projectId: null,
        lastActivityAt: now - 20 * DAY,
      }));
    }
    for (let index = 0; index < 15; index += 1) {
      chains.push(makeChain("school-" + index, {
        title: "UNSW \u8bfe\u7a0b\u9009\u8bfe\u4e0e\u5b66\u6821\u901a\u77e5 " + index,
        projectId: null,
        lastActivityAt: now - 20 * DAY,
      }));
    }
    await runtimeStore.event_chains.bulkPut(chains);

    const session = chatActions.createSession("Live 517 deletion");
    const controller = new AbortController();
    await runCopilotTurn({
      sessionId: session.id,
      userPrompt: "\u628a\u6240\u6709 14 \u5929\u65e0\u52a8\u6001\u7684\u548c\u5b66\u6821\u65e0\u5173\u7684\u94fe\u5168\u90e8\u5220\u6389",
      locale: "zh-CN",
      signal: controller.signal,
      watchdogMs: 180_000,
    });
    const live = findSession(session.id);
    expect(live).not.toBeNull();
    if (live === null) return;
    const assistant = [...live.turns].reverse().find((turn) => (turn.proposals?.length ?? 0) > 0);
    expect(assistant).toBeDefined();
    if (assistant === undefined) return;
    const proposal = (assistant.proposals ?? []).find((entry) => entry.tool === "propose_event_chain_update");
    expect(proposal).toBeDefined();
    if (proposal === undefined) return;
    const deleteOperation = asRecord(asArray(proposal.payload["operations"]).find((entry) => asString(asRecord(entry)["action"]) === "delete_chains"));
    const resolved = asArray(deleteOperation["resolvedChainIds"]).map((entry) => String(entry));
    expect(resolved).toHaveLength(105);
    expect(resolved.some((id) => id.startsWith("school-"))).toBe(false);

    const confirmView = await render(<ToolConfirmCard locale="zh-CN" proposal={proposal} sessionId={session.id} turnId={assistant.id} />);
    const banner = confirmView.container.querySelector('[data-testid="large-batch-warning-banner"]');
    expect(banner).not.toBeNull();
    expect(banner?.textContent ?? "").toContain("105");
    await unmount(confirmView);

    const progress: Array<{ done: number; total: number }> = [];
    await applyToolProposal(session.id, assistant.id, proposal.id, [], undefined, "zh-CN", {
      onProgress: (done, total) => progress.push({ done, total }),
    });
    expect(progress.some((entry) => entry.done === 80 && entry.total === 105)).toBe(true);
    expect(progress.some((entry) => entry.done === 105 && entry.total === 105)).toBe(true);

    const remaining = await runtimeStore.listEventChains({ includeArchived: true });
    expect(remaining).toHaveLength(15);
    expect(remaining.every((chain) => chain.id.startsWith("school-"))).toBe(true);

    await undoToolProposal(session.id, assistant.id, proposal.id, { locale: "zh-CN" });
    expect((await runtimeStore.listEventChains({ includeArchived: true }))).toHaveLength(120);
  }, 180_000);
});