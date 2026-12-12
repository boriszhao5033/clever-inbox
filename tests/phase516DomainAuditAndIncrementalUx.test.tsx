import { act, useCallback, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  createDefaultConfig,
  normalizeTopicKey,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { applyToolProposal, estimateProposalAffectedCount, undoToolProposal } from "../src/ui/copilot/copilotApply";
import { resolveProjectAffiliation } from "../src/ui/copilot/copilotEntityResolver";
import { healWorkspaceOrphanReferences } from "../src/ui/services/orphanSelfHealService";
import { reconcileEventChains } from "../src/ui/services/eventChainService";
import { store as runtimeStore } from "../src/ui/services/runtime";
import {
  CHAT_STORAGE_KEY,
  chatActions,
  createTurn,
  findSession,
  getChatSnapshot,
  hydrateChatStoreFromDb,
  type ToolProposal,
} from "../src/ui/state/chatStore";
import {
  getProjectsSnapshot,
  hydrateProjectsFromDb,
  projectActions,
  type TrackedProject,
} from "../src/ui/state/projectStore";
import {
  getOverridesSnapshot,
  hydrateManualOverridesFromDb,
  replaceAllOverrides,
} from "../src/ui/state/manualOverrideStore";
import { getDismissedRadarIds, replaceDismissedRadarIds } from "../src/ui/state/radarStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { uiActions } from "../src/ui/state/uiStore";
import { selectActiveRadarCards } from "../src/ui/services/radarSelector";
import {
  CopilotWatchdogTimeoutError,
  classifyCopilotError,
  configureCopilotWatchdogForTests,
  withCopilotWatchdog,
} from "../src/ui/services/copilotRuntime";
import { ToolConfirmCard } from "../src/ui/copilot/ToolConfirmCard";
import { CopilotMessageList } from "../src/ui/copilot/CopilotMessageList";
import { EventChainListPanel } from "../src/ui/components/EventChainListPanel";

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
const CLEARED_FILTERS: Record<string, string | boolean | null> = {
  searchQuery: "", ruleIds: "", priorities: "", sender: "", dateFrom: "", dateTo: "",
  hasAttachments: false, onlyLocked: false, keyword: "", category: "", selectedTag: "",
  includeIgnored: false, account: "", priority: "",
};

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];
const standaloneStores: CleverInboxStore[] = [];
let dbSerial = 0;

function makeStandaloneStore(): CleverInboxStore {
  dbSerial += 1;
  const store = new CleverInboxStore(`Phase516-${dbSerial}`);
  standaloneStores.push(store);
  return store;
}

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

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: "acct-516",
    accountName: "Account 516",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.subject ?? `Subject ${id}`,
    sender: overrides.sender ?? "sender@example.test",
    receivedAt: overrides.receivedAt ?? Date.now() - 60_000,
    cleanMarkdown: `Body ${id}`,
    rawPlainText: `Body ${id}`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-516",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: overrides.ruleId ?? null,
    syncBatchId: "batch-516",
    receivedAt: overrides.receivedAt ?? Date.now() - 60_000,
    title: overrides.title ?? `Title ${emailId}`,
    summary: overrides.summary ?? `Summary ${emailId}`,
    reason: "",
    importanceScore: overrides.importanceScore ?? 5,
    deadline: overrides.deadline ?? null,
    actionUrl: null,
    fields: overrides.fields ?? {},
    verifyMap: overrides.verifyMap ?? {},
    isIgnored: overrides.isIgnored ?? false,
    ext: overrides.ext ?? {},
    ...overrides,
  };
}

function makeChain(id: string, overrides: Partial<EventChainRecord> = {}): EventChainRecord {
  return {
    id,
    topicKey: overrides.topicKey ?? normalizeTopicKey(id),
    title: overrides.title ?? id,
    projectId: overrides.projectId ?? null,
    canonicalStage: overrides.canonicalStage ?? "active",
    statusLabel: overrides.statusLabel ?? "In progress",
    manualRank: overrides.manualRank ?? 10,
    isManualChain: overrides.isManualChain ?? true,
    boundEmailIds: overrides.boundEmailIds ?? [],
    unboundEmailIds: overrides.unboundEmailIds ?? [],
    lastActivityAt: overrides.lastActivityAt ?? Date.now(),
    createdAt: overrides.createdAt ?? Date.now(),
    updatedAt: overrides.updatedAt ?? Date.now(),
    ...overrides,
  };
}

function makeNode(id: string, chainId: string, overrides: Partial<EventNodeRecord> = {}): EventNodeRecord {
  return {
    id,
    chainId,
    emailId: overrides.emailId ?? null,
    itemId: overrides.itemId ?? null,
    source: overrides.source ?? "manual",
    title: overrides.title ?? id,
    occurredAt: overrides.occurredAt ?? Date.now(),
    createdAt: overrides.createdAt ?? Date.now(),
    ...overrides,
  };
}

function makeProject(id: string, name: string, overrides: Partial<TrackedProject> = {}): TrackedProject {
  return {
    id,
    name,
    description: "",
    setName: "",
    isIgnored: false,
    linkedRuleIds: [],
    keywordFilters: [],
    includedEmailIds: [],
    excludedEmailIds: [],
    columns: [],
    rows: [],
    sortBy: null,
    manualRank: 10,
    manualStage: null,
    manualStatusLabel: "",
    updatedAt: Date.now(),
    ...overrides,
  };
}

function makeRule(id: string, name: string, priority: "high" | "medium" | "low"): RulesConfig["rules"][number] {
  return {
    id,
    name,
    enabled: true,
    override_spam: false,
    priority,
    match_hint: "test rule",
    display_mode: "compact_list",
    custom_fields: [],
    color: "#2563EB",
  };
}

async function setConfig(config: RulesConfig): Promise<void> {
  await runtimeStore.config.put({ key: "active", config, updatedAt: Date.now() });
}

async function resetRuntimeStore(): Promise<void> {
  const s = runtimeStore;
  await Promise.all([
    s.emails.clear(), s.items.clear(), s.config.clear(), s.config_history.clear(),
    s.prompt_policies.clear(), s.checkpoints.clear(), s.chat_deltas.clear(),
    s.chat_delta_chunks.clear(), s.event_chains.clear(), s.event_nodes.clear(),
    s.event_chain_suppressions.clear(), s.tombstones.clear(), s.sync_rewinds.clear(),
    s.reports.clear(), s.named_keys.clear(), s.named_secrets.clear(), s.slot_bindings.clear(), s.secrets.clear(),
  ]);
  const config = createDefaultConfig({ uiLocale: "en-US" });
  await setConfig(config);
}

async function runTool(tool: Parameters<typeof executeToolCall>[0]["tool"], args: Record<string, unknown>) {
  return executeToolCall({ tool, args }, "en-US");
}

function parseJson(content: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(content);
    return asRecord(parsed);
  } catch {
    return {};
  }
}

function addProposal(proposal: ToolProposal): { sessionId: string; turnId: string } {
  const session = chatActions.createSession("Phase 5.16 session");
  const turn = createTurn("assistant", "", { createdAt: Date.now() });
  turn.proposals = [proposal];
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id };
}

async function applyAndMaybeUndo(proposal: ToolProposal, undo: boolean): Promise<{ sessionId: string; turnId: string }> {
  const ids = addProposal(proposal);
  await applyToolProposal(ids.sessionId, ids.turnId, proposal.id, [], undefined, "en-US");
  if (undo) await undoToolProposal(ids.sessionId, ids.turnId, proposal.id);
  return ids;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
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

beforeEach(async () => {
  localStorage.clear();
  configureCopilotWatchdogForTests();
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
  await resetRuntimeStore();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  for (const store of standaloneStores.splice(0)) {
    try { await store.delete(); } catch { /* already deleted */ }
  }
  configureCopilotWatchdogForTests();
  vi.restoreAllMocks();
});

describe("Pillar 1 foreign-key validation, orphan self-heal and no-op guard", () => {
  it("normalizes every free-chain alias and reports PROJECT_NOT_FOUND with candidates", () => {
    const projects = [makeProject("p-1", "Q3 supplier audit")];
    for (const alias of ["自由事件链", "free", "", "Free Event Chains", "无项目归属", "不属于任何项目", null, undefined]) {
      const result = resolveProjectAffiliation(alias, projects);
      expect(result.ok, `alias ${String(alias)} should be free`).toBe(true);
      if (result.ok) {
        expect(result.projectId).toBeNull();
        expect(result.isFreeAlias).toBe(true);
      }
    }
    const missing = resolveProjectAffiliation("Martian Base 2099", projects);
    expect(missing.ok).toBe(false);
    if (!missing.ok) {
      expect(missing.errorCode).toBe("PROJECT_NOT_FOUND");
      expect(missing.validCandidates?.map((entry) => entry.id)).toEqual(["p-1"]);
    }
  });

  it("blocks event chain writes with ghost project, chain, node and email references", async () => {
    const config = createDefaultConfig({ uiLocale: "en-US" });
    config.rules = [makeRule("r-1", "Bills", "medium")];
    await setConfig(config);
    await runtimeStore.emails.bulkPut([makeEmail("e-1")]);
    await runtimeStore.event_chains.bulkPut([makeChain("c-1", { title: "Audit chain" })]);
    await runtimeStore.event_nodes.bulkPut([makeNode("n-1", "c-1")]);
    projectActions.replaceAllProjects([makeProject("p-1", "Q3 supplier audit")]);

    const badProject = await runTool("propose_event_chain_update", {
      operations: [{ action: "create_chain", title: "Ghost chain", projectId: "Martian Base 2099" }],
    });
    expect(badProject.validationFailed).toBe(true);
    expect(asString(parseJson(badProject.content)["errorCode"])).toBe("PROJECT_NOT_FOUND");

    const badChain = await runTool("propose_event_chain_update", {
      operations: [{ action: "update_chain_status", chainId: "ghost-chain", canonicalStage: "completed" }],
    });
    expect(badChain.validationFailed).toBe(true);
    expect(asString(parseJson(badChain.content)["errorCode"])).toBe("CHAIN_NOT_FOUND");

    const badNode = await runTool("propose_event_chain_update", {
      operations: [{ action: "delete_event_node", nodeId: "ghost-node" }],
    });
    expect(badNode.validationFailed).toBe(true);
    expect(asString(parseJson(badNode.content)["errorCode"])).toBe("NODE_NOT_FOUND");

    const badBind = await runTool("propose_event_chain_update", {
      operations: [{ action: "bind_emails", chainId: "c-1", emailIds: ["ghost-mail"] }],
    });
    expect(badBind.validationFailed).toBe(true);
    expect(asString(parseJson(badBind.content)["errorCode"])).toBe("EMAIL_NOT_FOUND");
  });

  it("blocks project, memory, locked-edit and rule-patch writes with ghost references", async () => {
    const config = createDefaultConfig({ uiLocale: "en-US" });
    config.rules = [makeRule("r-1", "Bills", "medium"), makeRule("r-2", "Duplicate name", "medium"), makeRule("r-3", "Duplicate name", "low")];
    await setConfig(config);
    await runtimeStore.emails.bulkPut([makeEmail("e-1")]);
    await runtimeStore.items.bulkPut([makeItem("e-1::item", "e-1")]);
    projectActions.replaceAllProjects([makeProject("p-1", "Q3 supplier audit")]);

    const badLinkedRule = await runTool("propose_project_manage", {
      operations: [{ action: "create_project", name: "New project", linkedRuleIds: ["ghost-rule"] }],
    });
    expect(asString(parseJson(badLinkedRule.content)["errorCode"])).toBe("RULE_NOT_FOUND");

    const badBindProject = await runTool("propose_project_manage", {
      operations: [{ action: "bind_or_exclude_emails", projectId: "p-1", includeEmailIds: ["ghost-mail"] }],
    });
    expect(asString(parseJson(badBindProject.content)["errorCode"])).toBe("EMAIL_NOT_FOUND");

    const badMemoryScope = await runTool("write_memory", {
      scope: "project:Martian Base 2099", title: "note", content: "body",
    });
    expect(badMemoryScope.validationFailed).toBe(true);
    expect(asString(parseJson(badMemoryScope.content)["errorCode"])).toBe("PROJECT_NOT_FOUND");

    const badLockedEmail = await runTool("propose_locked_edits", {
      items: [{ targetType: "email", emailId: "ghost-mail", mode: "lock", summary: "x" }],
    });
    expect(asString(parseJson(badLockedEmail.content)["errorCode"])).toBe("EMAIL_NOT_FOUND");

    const badLockedRule = await runTool("propose_locked_edits", {
      items: [{ targetType: "email", emailId: "e-1", mode: "lock", ruleId: "ghost-rule" }],
    });
    expect(asString(parseJson(badLockedRule.content)["errorCode"])).toBe("RULE_NOT_FOUND");

    const missingRule = await runTool("propose_rule_patch", {
      patch: { operations: [{ op: "update_rule", rule_id: "ghost-rule", changes: {} }] },
    });
    expect(asString(parseJson(missingRule.content)["errorCode"])).toBe("RULE_NOT_FOUND");

    const duplicateRule = await runTool("propose_rule_patch", {
      patch: { operations: [{ op: "update_rule", rule_id: "Duplicate name", changes: {} }] },
    });
    expect(asString(parseJson(duplicateRule.content)["errorCode"])).toBe("RULE_AMBIGUOUS");
  });

  it("marks no-op table patches and same-status chain updates without writing", async () => {
    await runtimeStore.emails.bulkPut([makeEmail("e-1")]);
    projectActions.replaceAllProjects([
      makeProject("p-1", "Q3 supplier audit", {
        columns: [{ key: "status", label: "Status" }],
        rows: [{ id: "row-1", cells: { status: "In progress" } }],
      }),
    ]);
    const tableTool = await runTool("organize_project_table", {
      projectId: "p-1", mode: "patch_table", updateCells: [{ rowId: "row-1", colKey: "status", value: "In progress" }],
    });
    expect(tableTool.proposal).toBeDefined();
    if (tableTool.proposal !== undefined) {
      const ids = addProposal(tableTool.proposal);
      await applyToolProposal(ids.sessionId, ids.turnId, tableTool.proposal.id, [], undefined, "en-US");
      const stored = findSession(ids.sessionId)?.turns.find((turn) => turn.id === ids.turnId)?.proposals?.[0];
      expect(stored?.status).toBe("dismissed");
      expect(stored?.noOpWarning).toBe(true);
    }

    await runtimeStore.event_chains.bulkPut([makeChain("c-1", { title: "Audit chain", canonicalStage: "active" })]);
    const noMatch = await runTool("propose_event_chain_update", {
      operations: [{ action: "delete_chains", query: "zzz-no-such-chain" }],
    });
    expect(noMatch.proposal).toBeUndefined();
    expect(noMatch.content.length).toBeGreaterThan(0);
  });

  it("heals orphan chain project ids, project references, radar ids and overrides without deleting chains", async () => {
    await runtimeStore.emails.bulkPut([makeEmail("e-keep")]);
    await runtimeStore.event_chains.bulkPut([
      makeChain("c-free-alias", { projectId: "Free Event Chains" }),
      makeChain("c-dangling", { projectId: "p-gone" }),
      makeChain("c-valid", { projectId: "p-1" }),
    ]);
    projectActions.replaceAllProjects([
      makeProject("p-1", "Valid project", {
        linkedRuleIds: ["r-gone"],
        includedEmailIds: ["e-keep", "e-gone"],
        excludedEmailIds: ["e-gone"],
      }),
    ]);
    replaceDismissedRadarIds(["e-keep", "e-orphan"]);
    replaceAllOverrides({
      "e-keep": { emailId: "e-keep", user_locked: true, extraTags: [], fields: { summary: "x" }, updatedAt: 1 },
      "e-orphan-override": { emailId: "e-orphan-override", user_locked: true, extraTags: [], fields: {}, updatedAt: 1 },
    });

    await healWorkspaceOrphanReferences(runtimeStore);
    const chains = await runtimeStore.event_chains.toArray();
    expect(chains.find((chain) => chain.id === "c-free-alias")?.projectId).toBeNull();
    expect(chains.find((chain) => chain.id === "c-dangling")?.projectId).toBeNull();
    expect(chains.find((chain) => chain.id === "c-valid")?.projectId).toBe("p-1");
    expect(chains).toHaveLength(3);

    const project = getProjectsSnapshot().find((entry) => entry.id === "p-1");
    expect(project?.linkedRuleIds).toEqual([]);
    expect(project?.includedEmailIds).toEqual(["e-keep"]);
    expect(project?.excludedEmailIds).toEqual([]);
    expect([...getDismissedRadarIds()]).toEqual(["e-keep"]);
    expect(Object.keys(getOverridesSnapshot())).toEqual(["e-keep"]);
  });
});
describe("Pillar 2 Dexie v12 incremental storage and scoped inverse delta", () => {
  it("migrates legacy local storage sessions, projects and overrides into Dexie v12 tables", async () => {
    const store = makeStandaloneStore();
    const base = Date.now();

    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify({
      activeSessionId: "legacy-session",
      sessions: [{
        id: "legacy-session",
        title: "Legacy chat",
        compressedSummary: "",
        turns: [{ id: "t-1", role: "user", content: "hello", createdAt: base }],
        createdAt: base,
        updatedAt: base,
      }],
    }));
    localStorage.setItem("ci.projects", JSON.stringify([
      makeProject("legacy-project", "Legacy Project", { updatedAt: base }),
    ]));
    localStorage.setItem("ci.manualOverrides", JSON.stringify({
      "e-legacy": { emailId: "e-legacy", user_locked: true, extraTags: ["tag"], fields: { summary: "locked summary" }, updatedAt: base },
    }));

    await hydrateChatStoreFromDb(store);
    await hydrateProjectsFromDb(store);
    await hydrateManualOverridesFromDb(store);

    const sessions = await store.listChatSessionRows();
    expect(sessions.map((row) => row.id)).toContain("legacy-session");
    const projects = await store.listTrackedProjectRows();
    expect(projects.map((row) => row.id)).toContain("legacy-project");
    const overrides = await store.listManualOverrideRows();
    const override = overrides.find((row) => row.emailId === "e-legacy");
    expect(override?.lockedFields).toContain("summary");
    expect(localStorage.getItem(CHAT_STORAGE_KEY)).toBeNull();
    expect(localStorage.getItem("ci.projects")).toBeNull();
    expect(localStorage.getItem("ci.manualOverrides")).toBeNull();
  });

  it("applies and undoes event chain deletion through a scoped inverse delta with zero table clear calls", async () => {
    await runtimeStore.emails.bulkPut([makeEmail("e-1"), makeEmail("e-2"), makeEmail("e-keep")]);
    await runtimeStore.event_chains.bulkPut([
      makeChain("c-1", { title: "Chain one", boundEmailIds: ["e-1"] }),
      makeChain("c-2", { title: "Chain two", boundEmailIds: ["e-2"] }),
      makeChain("c-keep", { title: "Keep chain", boundEmailIds: ["e-keep"] }),
    ]);
    await runtimeStore.event_nodes.bulkPut([
      makeNode("n-1", "c-1", { emailId: "e-1", itemId: "e-1::item", source: "email" }),
      makeNode("n-2", "c-2", { emailId: "e-2", itemId: "e-2::item", source: "email" }),
      makeNode("n-keep", "c-keep", { emailId: "e-keep", itemId: "e-keep::item", source: "email" }),
    ]);

    const chainsClear = vi.spyOn(runtimeStore.event_chains, "clear");
    const nodesClear = vi.spyOn(runtimeStore.event_nodes, "clear");

    const result = await runTool("propose_event_chain_update", {
      operations: [{ action: "delete_chains", chainIds: ["c-1", "c-2"] }],
    });
    expect(result.proposal).toBeDefined();
    const proposal = result.proposal as ToolProposal;
    const ids = addProposal(proposal);
    await applyToolProposal(ids.sessionId, ids.turnId, proposal.id, [], undefined, "en-US");

    expect(await runtimeStore.event_chains.get("c-1")).toBeUndefined();
    expect(await runtimeStore.event_chains.get("c-2")).toBeUndefined();
    expect(await runtimeStore.event_chains.get("c-keep")).toBeDefined();

    await reconcileEventChains(runtimeStore, { projects: getProjectsSnapshot(), outputLanguage: "en-US", nowMs: Date.now() });
    expect(await runtimeStore.event_chains.get("c-1")).toBeUndefined();
    expect(await runtimeStore.event_chains.get("c-keep")).toBeDefined();

    await undoToolProposal(ids.sessionId, ids.turnId, proposal.id);
    expect(await runtimeStore.event_chains.get("c-1")).toBeDefined();
    expect(await runtimeStore.event_chains.get("c-2")).toBeDefined();
    expect(await runtimeStore.event_nodes.get("n-1")).toBeDefined();
    expect(await runtimeStore.event_nodes.get("n-2")).toBeDefined();

    expect(chainsClear).not.toHaveBeenCalled();
    expect(nodesClear).not.toHaveBeenCalled();
  });

  it("patches a project table incrementally while preserving locked cells and restoring on undo", async () => {
    projectActions.replaceAllProjects([
      makeProject("p-1", "Q3 supplier audit", {
        columns: [{ key: "status", label: "Status" }, { key: "amount", label: "Amount" }],
        rows: [
          { id: "row-1", cells: { status: "In progress", amount: "100" }, manuallyEditedCells: ["status"] },
          { id: "row-2", cells: { status: "Todo", amount: "50" } },
        ],
      }),
    ]);
    const before = JSON.stringify(getProjectsSnapshot().find((entry) => entry.id === "p-1"));

    const result = await runTool("organize_project_table", {
      projectId: "p-1",
      mode: "patch_table",
      updateCells: [
        { rowId: "row-1", colKey: "status", value: "Done" },
        { rowId: "row-1", colKey: "amount", value: "120" },
      ],
      upsertRows: [{ id: "row-3", cells: { status: "New", amount: "10" } }],
      deleteRowIds: ["row-2"],
    });
    expect(result.proposal).toBeDefined();
    const proposal = result.proposal as ToolProposal;
    expect(asString(proposal.payload["mode"])).toBe("patch_table");
    expect(asNumber(proposal.payload["skippedLockedCells"])).toBeGreaterThanOrEqual(1);

    const ids = addProposal(proposal);
    await applyToolProposal(ids.sessionId, ids.turnId, proposal.id, [], undefined, "en-US");

    const patched = getProjectsSnapshot().find((entry) => entry.id === "p-1");
    const row1 = patched?.rows.find((row) => row.id === "row-1");
    expect(row1?.cells["status"]).toBe("In progress");
    expect(row1?.cells["amount"]).toBe("120");
    expect(patched?.rows.some((row) => row.id === "row-2")).toBe(false);
    expect(patched?.rows.some((row) => row.id === "row-3")).toBe(true);

    await undoToolProposal(ids.sessionId, ids.turnId, proposal.id);
    expect(JSON.stringify(getProjectsSnapshot().find((entry) => entry.id === "p-1"))).toBe(before);
  });
});

describe("Pillar 3 large batch reads, scoped deletion, radar scope, watchdog and diagnostics", () => {
  it("emits accurate read metadata and never renders a misleading free-chain project string", async () => {
    await runtimeStore.event_chains.bulkPut([
      makeChain("c-free-1", { title: "Free alpha", projectId: null }),
      makeChain("c-free-2", { title: "Free beta", projectId: null }),
    ]);
    projectActions.replaceAllProjects([makeProject("p-1", "Q3 supplier audit")]);
    await runtimeStore.event_chains.bulkPut([makeChain("c-proj", { title: "Project chain", projectId: "p-1" })]);
    await runtimeStore.event_nodes.bulkPut([makeNode("n-free-1", "c-free-1", { title: "node one" })]);

    const read = await runTool("read_event_chains", { onlyFreeChains: true, limit: 5 });
    const firstLine = read.content.split("\n")[0] ?? "";
    expect(firstLine.startsWith("Summary: ")).toBe(true);
    const summary = parseJson(firstLine.slice("Summary: ".length));
    expect(asNumber(summary["totalMatched"])).toBe(2);
    expect(asNumber(summary["previewCount"])).toBe(2);
    expect(summary["hasMore"]).toBe(false);
    expect(isRecord(summary["filterEcho"])).toBe(true);
    expect(read.content).toContain("isFreeChain=true");
    expect(read.content).not.toContain("project=Free Event Chains");
  });

  it("emits accurate search summary metadata for local message search", async () => {
    await runtimeStore.emails.bulkPut([makeEmail("e-1", { subject: "Invoice alpha" }), makeEmail("e-2", { subject: "Invoice beta" })]);
    await runtimeStore.items.bulkPut([makeItem("e-1::item", "e-1"), makeItem("e-2::item", "e-2")]);
    const result = await executeToolCall({ tool: "search_local_emails", args: { query: "Invoice", limit: 1 } }, "en-US");
    const firstLine = result.content.split("\n")[0] ?? "";
    expect(firstLine.startsWith("Summary: ")).toBe(true);
    const summary = parseJson(firstLine.slice("Summary: ".length));
    expect(asNumber(summary["totalMatched"])).toBe(2);
    expect(asNumber(summary["previewCount"])).toBe(1);
    expect(summary["hasMore"]).toBe(true);
  });

  it("deletes 120 stale free chains beyond the old limit, keeps others, prevents revival and restores on undo", async () => {
    const now = Date.now();
    const stale: EventChainRecord[] = [];
    for (let index = 0; index < 120; index += 1) {
      stale.push(makeChain(`stale-${index}`, {
        title: `Stale free ${index}`,
        projectId: null,
        canonicalStage: "active",
        lastActivityAt: now - 20 * DAY,
      }));
    }
    const recent: EventChainRecord[] = [];
    for (let index = 0; index < 10; index += 1) {
      recent.push(makeChain(`recent-${index}`, { title: `Recent free ${index}`, projectId: null, lastActivityAt: now - 1_000 }));
    }
    const projectChains: EventChainRecord[] = [];
    for (let index = 0; index < 5; index += 1) {
      projectChains.push(makeChain(`proj-${index}`, {
        title: `Project chain ${index}`,
        projectId: "p-1",
        lastActivityAt: now - 20 * DAY,
      }));
    }
    projectActions.replaceAllProjects([makeProject("p-1", "Q3 supplier audit")]);
    await runtimeStore.event_chains.bulkPut([...stale, ...recent, ...projectChains]);

    const chainsClear = vi.spyOn(runtimeStore.event_chains, "clear");
    const nodesClear = vi.spyOn(runtimeStore.event_nodes, "clear");

    const result = await runTool("propose_event_chain_update", {
      operations: [{ action: "delete_chains", onlyFreeChains: true, onlyInactive14d: true }],
    });
    expect(result.proposal).toBeDefined();
    const proposal = result.proposal as ToolProposal;
    const op = asRecord(asArray(proposal.payload["operations"])[0]);
    expect(asArray(op["resolvedChainIds"])).toHaveLength(120);
    expect(estimateProposalAffectedCount(proposal)).toBeGreaterThan(50);

    const ids = addProposal(proposal);
    await applyToolProposal(ids.sessionId, ids.turnId, proposal.id, [], undefined, "en-US");
    expect((await runtimeStore.listEventChains({ includeArchived: true }))).toHaveLength(15);

    await reconcileEventChains(runtimeStore, { projects: getProjectsSnapshot(), outputLanguage: "en-US", nowMs: Date.now() });
    expect((await runtimeStore.listEventChains({ includeArchived: true }))).toHaveLength(15);

    await undoToolProposal(ids.sessionId, ids.turnId, proposal.id);
    expect((await runtimeStore.listEventChains({ includeArchived: true }))).toHaveLength(135);
    expect(chainsClear).not.toHaveBeenCalled();
    expect(nodesClear).not.toHaveBeenCalled();
  });

  it("acknowledges the full radar backlog by exclusion without double counting email and item ids", async () => {
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < 310; index += 1) {
      const keep = index < 10;
      const subject = keep ? `Urgent contract renewal ${index}` : `Routine high priority alert ${index}`;
      emails.push(makeEmail(`radar-${index}`, { subject }));
      items.push(makeItem(`radar-${index}::item`, `radar-${index}`, { title: subject, importanceScore: 9 }));
    }
    await runtimeStore.emails.bulkPut(emails);
    await runtimeStore.items.bulkPut(items);

    const result = await runTool("propose_email_governance", {
      action: "acknowledge_radar",
      acknowledgeAllVisible: true,
      excludeKeywords: ["紧急合同", "Urgent contract"],
      radarScope: "all_unacknowledged",
    });
    expect(result.proposal).toBeDefined();
    const proposal = result.proposal as ToolProposal;
    const operation = asRecord(asArray(proposal.payload["operations"])[0]);
    expect(asNumber(operation["radarReminderCount"])).toBe(300);
    expect(asArray(operation["targetRadarKeys"])).toHaveLength(600);
    expect(asString(proposal.payload["radarScope"])).toBe("all_unacknowledged");

    const ids = addProposal(proposal);
    await applyToolProposal(ids.sessionId, ids.turnId, proposal.id, [], undefined, "en-US");
    const config = await runtimeStore.getConfig();
    const activeAfter = selectActiveRadarCards({
      emails: await runtimeStore.emails.toArray(),
      effectiveItems: await runtimeStore.items.toArray(),
      rules: config.rules,
      dismissedIds: getDismissedRadarIds(),
    });
    expect(activeAfter).toHaveLength(10);
    expect(activeAfter.every((entry) => entry.title.includes("Urgent contract"))).toBe(true);

    await undoToolProposal(ids.sessionId, ids.turnId, proposal.id);
    const activeRestored = selectActiveRadarCards({
      emails: await runtimeStore.emails.toArray(),
      effectiveItems: await runtimeStore.items.toArray(),
      rules: config.rules,
      dismissedIds: getDismissedRadarIds(),
    });
    expect(activeRestored).toHaveLength(310);
  });

  it("times out the watchdog cleanly, resets busy state and classifies errors bilingually without jargon", async () => {
    await expect(withCopilotWatchdog(() => new Promise<never>(() => undefined), 15)).rejects.toBeInstanceOf(CopilotWatchdogTimeoutError);

    chatActions.setSending(true);
    expect(getChatSnapshot().isSending).toBe(true);
    chatActions.resetTransientState();
    expect(getChatSnapshot().isSending).toBe(false);

    const timeout = new Error("timed out");
    timeout.name = "LLMTimeoutError";
    const cases: Array<[unknown, string]> = [
      [timeout, "TIMEOUT"],
      [new Error("HTTP 401 Unauthorized"), "HTTP_AUTH"],
      [new Error("HTTP 402 payment required"), "HTTP_QUOTA"],
      [new Error("HTTP 404 not found"), "HTTP_NOT_FOUND"],
      [new Error("HTTP 429 rate limit"), "HTTP_RATE_LIMIT"],
      [new Error("HTTP 503 upstream busy"), "HTTP_SERVER"],
      [new TypeError("Failed to fetch"), "NETWORK"],
    ];
    const jargon = /\b(JSON|Schema|IndexedDB|Patch|Cron|Adapter|Tombstone|MIME)\b|Tier\s*[123]/i;
    for (const [error, code] of cases) {
      for (const locale of ["zh-CN", "en-US"] as const) {
        const classified = classifyCopilotError(error, locale);
        expect(classified.code).toBe(code);
        expect(classified.title.length).toBeGreaterThan(0);
        expect(classified.summary.length).toBeGreaterThan(0);
        expect(classified.suggestion.length).toBeGreaterThan(0);
        expect(jargon.test(`${classified.title} ${classified.summary} ${classified.suggestion}`)).toBe(false);
      }
    }

    const session = chatActions.createSession("Diagnostic");
    const turn = createTurn("assistant", "", {
      createdAt: Date.now(),
      error: { summary: "处理失败", retryPrompt: "重试", code: "TIMEOUT", title: "响应超时", suggestion: "稍后重试" },
    });
    chatActions.appendTurn(session.id, turn);
    const live = findSession(session.id);
    expect(live).not.toBeNull();
    if (live !== null) {
      const view = await render(<CopilotMessageList locale="zh-CN" session={live} busy={false} onRetry={() => undefined} />);
      expect(view.container.querySelector('[data-testid="copilot-error-diagnostic-card"]')).not.toBeNull();
    }
  });
});
function ChainsHarness({ initial }: { initial: EventChainRecord[] }): JSX.Element {
  const [chains, setChains] = useState<EventChainRecord[]>(initial);
  const reload = useCallback((): void => {
    void runtimeStore.listEventChains({ includeArchived: true }).then((rows) => {
      setChains(rows.filter((chain) => chain.isArchived !== true));
    });
  }, []);
  return (
    <EventChainListPanel
      locale="en-US"
      chains={chains}
      nodesByChain={new Map<string, readonly EventNodeRecord[]>()}
      projects={[]}
      allChains={chains}
      emailsById={new Map<string, StoredEmail>()}
      sortMode="manual"
      viewProjectId={null}
      onChanged={reload}
    />
  );
}

async function clickTestId(container: HTMLElement, testId: string): Promise<void> {
  const element = container.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
  expect(element, `missing ${testId}`).not.toBeNull();
  await act(async () => {
    element?.click();
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  });
  await flush();
}

describe("Pillar 4 confirm-card fidelity and chain batch safety UI", () => {
  it("renders the large batch warning, radar scope toggle and before/after values", async () => {
    const chainIds = Array.from({ length: 60 }, (_, index) => `c-${index}`);
    const bigProposal: ToolProposal = {
      id: "p-big",
      tool: "propose_event_chain_update",
      status: "pending",
      summary: "Delete many chains",
      kind: "event_chain_update",
      payload: {
        operations: [{
          action: "delete_chains",
          resolvedChainIds: chainIds,
          chainIds,
          targetChainsPreview: chainIds.map((id, index) => ({ id, title: `Real chain ${index}`, nodeCount: 1 })),
        }],
      },
    };
    expect(estimateProposalAffectedCount(bigProposal)).toBe(60);
    const bigView = await render(<ToolConfirmCard locale="en-US" proposal={bigProposal} />);
    expect(bigView.container.querySelector('[data-testid="large-batch-warning-banner"]')).not.toBeNull();
    expect(bigView.container.querySelector('[data-testid="large-batch-details-toggle"]')).not.toBeNull();
    await clickTestId(bigView.container, "large-batch-details-toggle");
    expect(bigView.container.textContent ?? "").toContain("Real chain 0");

    const radarProposal: ToolProposal = {
      id: "p-radar",
      tool: "propose_email_governance",
      status: "pending",
      summary: "Acknowledge radar",
      kind: "email_governance",
      payload: {
        operations: [{ action: "acknowledge_radar", emailIds: ["e-1"], itemIds: ["e-1::item"], radarReminderCount: 1 }],
        emailCount: 1,
        itemCount: 1,
        accountCount: 1,
        radarScope: "displayed",
        displayedScopePlan: { acknowledgeCount: 6, keepCount: 0, total: 6, acknowledge: [], keep: [] },
        allUnacknowledgedScopePlan: { acknowledgeCount: 300, keepCount: 10, total: 310, acknowledge: [], keep: [] },
      },
    };
    const radarView = await render(<ToolConfirmCard locale="en-US" proposal={radarProposal} />);
    expect(radarView.container.querySelector('[data-testid="radar-scope-toggle-btn"]')).not.toBeNull();

    const lockedProposal: ToolProposal = {
      id: "p-locked",
      tool: "propose_locked_edits",
      status: "pending",
      summary: "Locked edit",
      kind: "locked_edits",
      payload: {
        operations: [{ targetType: "email", emailId: "e-1", mode: "lock", summary: "new summary" }],
        reviewRows: [{
          id: "locked_edit_0",
          targetType: "email",
          mode: "lock",
          targetTitle: "Billing message",
          fieldLabel: "Summary",
          beforeValue: "旧摘要",
          afterValue: "新摘要",
          preserveCurrent: false,
        }],
        matchedEmailCount: 1,
      },
    };
    const lockedView = await render(<ToolConfirmCard locale="en-US" proposal={lockedProposal} />);
    expect(lockedView.container.textContent ?? "").toContain("Billing message");
    expect(lockedView.container.textContent ?? "").toContain("旧摘要 ➔ 新摘要");
  });

  it("batch deletes chains through the centered confirm and dismisses the undo toast", async () => {
    await runtimeStore.event_chains.bulkPut([
      makeChain("c-a", { title: "Chain A" }),
      makeChain("c-b", { title: "Chain B" }),
    ]);
    const initial = await runtimeStore.listEventChains({ includeArchived: true });
    const view = await render(<ChainsHarness initial={initial} />);
    expect(view.container.querySelector('[data-testid="chains-sticky-toolbar"]')).not.toBeNull();

    await clickTestId(view.container, "chains-batch-select-btn");
    await clickTestId(view.container, "chain-select-checkbox-c-a");
    await clickTestId(view.container, "chains-batch-delete-btn");
    expect(view.container.querySelector('[data-testid="chains-delete-confirm"]')).not.toBeNull();
    await clickTestId(view.container, "chains-confirm-delete-btn");
    expect(view.container.querySelector('[data-testid="chains-undo-banner"]')).not.toBeNull();
    expect(await runtimeStore.event_chains.get("c-a")).toBeUndefined();

    await clickTestId(view.container, "chains-dismiss-toast-btn");
    expect(view.container.querySelector('[data-testid="chains-undo-banner"]')).toBeNull();
  });

  it("undoes a chain batch delete and restores the deleted chain", async () => {
    await runtimeStore.event_chains.bulkPut([
      makeChain("c-a", { title: "Chain A" }),
      makeChain("c-b", { title: "Chain B" }),
    ]);
    const initial = await runtimeStore.listEventChains({ includeArchived: true });
    const view = await render(<ChainsHarness initial={initial} />);

    await clickTestId(view.container, "chains-batch-select-btn");
    await clickTestId(view.container, "chain-select-checkbox-c-a");
    await clickTestId(view.container, "chains-batch-delete-btn");
    await clickTestId(view.container, "chains-confirm-delete-btn");
    expect(view.container.querySelector('[data-testid="chains-undo-banner"]')).not.toBeNull();
    await clickTestId(view.container, "chains-undo-delete-btn");
    expect(await runtimeStore.event_chains.get("c-a")).toBeDefined();
    expect(view.container.querySelector('[data-testid="chains-undo-banner"]')).toBeNull();
  });

  it("replaces the undo toast instead of stacking it across consecutive deletions", async () => {
    await runtimeStore.event_chains.bulkPut([
      makeChain("c-a", { title: "Chain A" }),
      makeChain("c-b", { title: "Chain B" }),
      makeChain("c-c", { title: "Chain C" }),
    ]);
    const initial = await runtimeStore.listEventChains({ includeArchived: true });
    const view = await render(<ChainsHarness initial={initial} />);

    await clickTestId(view.container, "chains-batch-select-btn");
    await clickTestId(view.container, "chain-select-checkbox-c-a");
    await clickTestId(view.container, "chains-batch-delete-btn");
    await clickTestId(view.container, "chains-confirm-delete-btn");
    expect(view.container.querySelectorAll('[data-testid="chains-undo-banner"]').length).toBe(1);

    await clickTestId(view.container, "chains-batch-select-btn");
    await clickTestId(view.container, "chain-select-checkbox-c-b");
    await clickTestId(view.container, "chains-batch-delete-btn");
    await clickTestId(view.container, "chains-confirm-delete-btn");
    expect(view.container.querySelectorAll('[data-testid="chains-undo-banner"]').length).toBe(1);
    expect(await runtimeStore.event_chains.get("c-b")).toBeUndefined();
    expect(await runtimeStore.event_chains.get("c-c")).toBeDefined();
  });
});