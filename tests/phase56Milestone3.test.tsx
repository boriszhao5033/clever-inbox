import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  INACTIVE_CHAIN_THRESHOLD_MS,
  MockAdapter,
  computeProjectEffectiveStatus,
  createCoreEngine,
  defaultStageLabel,
  isChainInactive14Days,
  reorderChainsInPartition,
  sanitizeStatusLabel,
  sortPartitionedChains,
  uiT,
  type CanonicalEventStage,
  type EventChainRecord,
  type ExtractedItem,
  type StoredEmail,
} from "../src/index";
import { buildActiveEventChainsCatalog } from "../src/core/eventChains";
import { EventChainListPanel } from "../src/ui/components/EventChainListPanel";
import { ProjectSetSidebar } from "../src/ui/components/ProjectSetSidebar";
import { ToolConfirmCard } from "../src/ui/copilot/ToolConfirmCard";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { applyProposal } from "../src/ui/copilot/copilotApply";
import {
  addStandaloneEventNode,
  archiveEventChain,
  bindEmailsToChain,
  createEventChain,
  mergeEventChains,
  moveChainToProject,
  reconcileEventChains,
  solidifyChainSort,
  unbindEmailFromChain,
  updateChainStatus,
  updateProjectStatus,
} from "../src/ui/services/eventChainService";
import { rollbackChatToBeforeTurn } from "../src/ui/services/chatDeltaService";
import { store as runtimeStore } from "../src/ui/services/runtime";
import { chatActions, createTurn, nextId, type ToolProposal } from "../src/ui/state/chatStore";
import { getProjectsSnapshot, projectActions, type TrackedProject } from "../src/ui/state/projectStore";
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
const NOW = Date.UTC(2026, 5, 1);
const stores: CleverInboxStore[] = [];
let dbCounter = 0;

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase56Milestone3-${dbCounter}`);
  stores.push(store);
  return store;
}

afterEach(async () => {
  for (const store of stores.splice(0)) await store.delete();
  await runtimeStore.event_chains.clear();
  await runtimeStore.event_nodes.clear();
  await runtimeStore.emails.clear();
  await runtimeStore.items.clear();
  await runtimeStore.chat_deltas.clear();
  await runtimeStore.chat_delta_chunks.clear();
  projectActions.replaceAllProjects([]);
});

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acc", accountName: "Account", folderName: "Inbox", folderType: "inbox",
    subject: "Subject", sender: "sender@test.local", receivedAt: NOW,
    cleanMarkdown: "Body", rawPlainText: "Body", linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false,
    ...overrides,
  };
}

function makeItem(overrides: Partial<ExtractedItem> & { id: string; emailId: string }): ExtractedItem {
  return {
    ruleId: null, syncBatchId: "batch", receivedAt: NOW, title: overrides.id, summary: "summary",
    reason: "reason", importanceScore: 5, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
    ...overrides,
  };
}

function projectWith(includedEmailIds: readonly string[], extras: Partial<TrackedProject> = {}): TrackedProject {
  return {
    id: "project_m3", name: "Milestone Project", description: "", setName: "", isIgnored: false,
    linkedRuleIds: [], keywordFilters: [], includedEmailIds: [...includedEmailIds], excludedEmailIds: [],
    columns: [], rows: [], sortBy: null, manualRank: 0, manualStage: null, manualStatusLabel: "",
    updatedAt: NOW, ...extras,
  };
}

async function seedEmail(store: CleverInboxStore, email: StoredEmail, item: ExtractedItem): Promise<void> {
  await store.emails.put(email);
  await store.items.put(item);
}

interface View { container: HTMLDivElement; root: Root; }
async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 15)); });
  }
}
async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  await flush();
  return { container, root };
}
async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
}

describe("Phase 5.6 Milestone 3 anti-spam chain threshold", () => {
  it("does not create a free chain for a single completed promo or receipt", async () => {
    const store = makeStore();
    await seedEmail(store, makeEmail({ id: "promo", subject: "Weekend sale" }),
      makeItem({ id: "promo_item", emailId: "promo", importanceScore: 3, ext: { topic_key: "weekend-sale", canonical_stage: "completed" } }));
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    expect(await store.event_chains.count()).toBe(0);
  });

  it("creates one free chain for two emails with the same topic key", async () => {
    const store = makeStore();
    await seedEmail(store, makeEmail({ id: "e1", subject: "Lease renewal" }),
      makeItem({ id: "i1", emailId: "e1", receivedAt: NOW - DAY, ext: { topic_key: "lease", canonical_stage: "completed" } }));
    await seedEmail(store, makeEmail({ id: "e2", subject: "Re: Lease renewal", receivedAt: NOW }),
      makeItem({ id: "i2", emailId: "e2", receivedAt: NOW, ext: { topic_key: "lease", canonical_stage: "completed" } }));
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    const chains = await store.listEventChains({});
    expect(chains).toHaveLength(1);
    expect(chains[0]?.topicKey).toBe("lease");
    expect(chains[0]?.projectId).toBeNull();
    expect(await store.listEventNodes(chains[0]?.id)).toHaveLength(2);
  });

  it("creates a free chain for a single active-stage email", async () => {
    const store = makeStore();
    await seedEmail(store, makeEmail({ id: "urgent", subject: "Water leak", receivedAt: NOW }),
      makeItem({ id: "urgent_item", emailId: "urgent", importanceScore: 9, ext: { topic_key: "water-leak", canonical_stage: "urgent" } }));
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    const chains = await store.listEventChains({});
    expect(chains).toHaveLength(1);
    expect(chains[0]?.canonicalStage).toBe("urgent");
  });

  it("advances an existing chain from a newer inferred email and respects a manual status override", async () => {
    const store = makeStore();
    const created = await createEventChain(store, { title: "Lease affair", topicKey: "lease", canonicalStage: "planning", outputLanguage: "en-US" });
    await seedEmail(store, makeEmail({ id: "lease-mail", subject: "Lease emergency" }),
      makeItem({ id: "lease-item", emailId: "lease-mail", importanceScore: 9, ext: { topic_key: "lease" } }));
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    expect((await store.event_chains.get(created.chain.id))?.canonicalStage).toBe("urgent");
    await updateChainStatus(store, created.chain.id, { stage: "planning", statusLabel: "规划筹备中", outputLanguage: "en-US" });
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    expect((await store.event_chains.get(created.chain.id))?.canonicalStage).toBe("planning");
  });

  it("groups a single completed email inside a matching project", async () => {
    const store = makeStore();
    const project = projectWith(["receipt"]);
    await seedEmail(store, makeEmail({ id: "receipt", subject: "Monthly receipt" }),
      makeItem({ id: "receipt_item", emailId: "receipt", importanceScore: 3, ext: { topic_key: "bills", canonical_stage: "completed" } }));
    await reconcileEventChains(store, { projects: [project], outputLanguage: "en-US", nowMs: NOW });
    const chains = await store.listEventChains({});
    expect(chains).toHaveLength(1);
    expect(chains[0]?.projectId).toBe(project.id);
  });
});

describe("Phase 5.6 Milestone 3 standalone non-email events", () => {
  it("creates a standalone chain, appends offline progress, and feeds the catalog and Stage 3", async () => {
    const store = makeStore();
    const created = await addStandaloneEventNode(store, {
      title: "Visited the rental", note: "Paid deposit offline", source: "manual",
      occurredAt: NOW, stageAfter: "active", outputLanguage: "en-US",
    });
    expect(created.node.emailId).toBeNull();
    expect(created.node.source).toBe("manual");
    const catalog = await buildActiveEventChainsCatalog(store, { nowMs: NOW + DAY });
    expect(catalog).toContain("Visited the rental");
    expect(catalog).toContain("offline");
    expect(catalog).toContain("Paid deposit offline");

    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" });
    const bodies: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (typeof init?.body === "string") bodies.push(init.body);
      return { status: 200, ok: true, text: async () => JSON.stringify({ choices: [{ message: { content: "report" } }] }) } as Response;
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), llmOptions: { fetchImpl, baseBackoffMs: 1 } });
    const report = await engine.generateReport({ timeScope: { mode: "date_range", fromTs: NOW - DAY, toTs: NOW + DAY } });
    expect(report.itemIds).toEqual([created.node.id]);
    expect(bodies.join("\n")).toContain("Visited the rental");
    expect(bodies.join("\n")).toContain("Paid deposit offline");
  });

  it("inserts offline progress into an existing email chain and clears the inactive badge", async () => {
    const store = makeStore();
    await seedEmail(store, makeEmail({ id: "e1", subject: "Lease" }),
      makeItem({ id: "i1", emailId: "e1", importanceScore: 7, ext: { topic_key: "lease", canonical_stage: "active" } }));
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    const chain = (await store.listEventChains({}))[0];
    if (chain === undefined) throw new Error("chain missing");
    chain.lastActivityAt = NOW - INACTIVE_CHAIN_THRESHOLD_MS - DAY;
    await store.putEventChain(chain);
    expect(isChainInactive14Days(await store.event_chains.get(chain.id) as EventChainRecord, NOW)).toBe(true);
    await addStandaloneEventNode(store, { chainId: chain.id, title: "Called the agent", occurredAt: NOW, outputLanguage: "en-US" });
    const refreshed = await store.event_chains.get(chain.id);
    expect(refreshed).toBeDefined();
    expect(isChainInactive14Days(refreshed as EventChainRecord, NOW)).toBe(false);
  });
});

describe("Phase 5.6 Milestone 3 status badges, aggregation, partition sinking, and reorder guard", () => {
  function chain(id: string, stage: CanonicalEventStage, manualRank: number, activity = NOW): EventChainRecord {
    return {
      id, topicKey: id, title: id, projectId: null, canonicalStage: stage,
      statusLabel: defaultStageLabel(stage, "en-US"), manualRank,
      boundEmailIds: [], unboundEmailIds: [], lastActivityAt: activity, createdAt: NOW, updatedAt: NOW,
    };
  }

  it("keeps status labels within 3-7 Chinese characters and 1-3 English words", () => {
    expect(sanitizeStatusLabel("自定义进度", "active", "zh-CN")).toBe("自定义进度");
    expect(sanitizeStatusLabel("x", "active", "zh-CN")).toBe(defaultStageLabel("active", "zh-CN"));
    expect(sanitizeStatusLabel("Waiting", "active", "en-US")).toBe("Waiting");
  });

  it("aggregates project status and respects a manual override", () => {
    const project = { id: "p", manualStage: null, manualStatusLabel: "" };
    const urgent = computeProjectEffectiveStatus(project, [chain("u", "urgent", 10), chain("a", "active", 20)], "zh-CN");
    expect(urgent.stage).toBe("urgent");
    expect(urgent.label).toBe("1项待处理");
    const mostly = computeProjectEffectiveStatus(project, [chain("m", "mostly_done", 10)], "en-US");
    expect(mostly.stage).toBe("mostly_done");
    expect(mostly.label).toBe("Mostly Done");
    const manual = computeProjectEffectiveStatus({ id: "p", manualStage: "planning", manualStatusLabel: "自定义进度" }, [chain("u", "urgent", 10)], "zh-CN");
    expect(manual).toMatchObject({ stage: "planning", label: "自定义进度", isManual: true });
  });

  it("always sinks mostly_done and completed below active stages in all sort modes", () => {
    const active = chain("active", "active", 90, NOW - 10 * DAY);
    const urgent = chain("urgent", "urgent", 80, NOW - 20 * DAY);
    const mostly = chain("mostly", "mostly_done", 10, NOW);
    const completed = chain("completed", "completed", 1, NOW);
    for (const mode of ["manual", "urgency", "recent"] as const) {
      const ids = sortPartitionedChains([completed, mostly, active, urgent], mode).map((entry) => entry.id);
      expect(ids.slice(0, 2).sort()).toEqual(["active", "urgent"]);
      expect(ids.slice(2)).toEqual(["mostly", "completed"]);
    }
  });

  it("rejects cross-partition drag reordering and reassigns ranks inside a partition", () => {
    const first = chain("first", "active", 10);
    const second = chain("second", "active", 20);
    const done = chain("done", "mostly_done", 30);
    const guarded = reorderChainsInPartition([first, second, done], second.id, 1);
    expect(guarded.find((entry) => entry.id === "done")?.manualRank).toBe(30);
    expect(guarded.find((entry) => entry.id === "second")?.manualRank).toBe(20);
    const reordered = reorderChainsInPartition([first, second, done], second.id, -1);
    expect(reordered.find((entry) => entry.id === "second")?.manualRank).toBe(10);
    expect(reordered.find((entry) => entry.id === "first")?.manualRank).toBe(20);
  });

  it("solidifies the active sort while leaving mostly_done and completed sunk", async () => {
    const store = makeStore();
    const olderUrgent = chain("older-urgent", "urgent", 10, NOW - 3 * DAY);
    const newerActive = chain("newer-active", "active", 20, NOW);
    const done = chain("done", "completed", 1, NOW + DAY);
    await store.event_chains.bulkPut([olderUrgent, newerActive, done]);
    await solidifyChainSort(store, "urgency");
    const rows = await store.listEventChains({});
    expect(rows.find((entry) => entry.id === "older-urgent")?.manualRank).toBe(10);
    expect(rows.find((entry) => entry.id === "newer-active")?.manualRank).toBe(20);
    expect(rows.find((entry) => entry.id === "done")?.manualRank).toBe(1);
  });

  it("shows the 14-day inactive badge without mutating the stage and hides it for settled chains", async () => {
    const stale: EventChainRecord = {
      id: "stale", topicKey: "stale", title: "Stale chain", projectId: null, canonicalStage: "active",
      statusLabel: "In Progress", manualRank: 10, boundEmailIds: [], unboundEmailIds: [],
      lastActivityAt: NOW - INACTIVE_CHAIN_THRESHOLD_MS - DAY, createdAt: NOW, updatedAt: NOW,
    };
    expect(isChainInactive14Days(stale, NOW)).toBe(true);
    expect(stale.canonicalStage).toBe("active");
    expect(isChainInactive14Days({ ...stale, canonicalStage: "completed" }, NOW)).toBe(false);
    expect(isChainInactive14Days({ ...stale, canonicalStage: "mostly_done" }, NOW)).toBe(false);
    const view = await render(
      <EventChainListPanel
        locale="en-US"
        chains={[stale]}
        nodesByChain={new Map()}
        projects={[]}
        allChains={[stale]}
        emailsById={new Map()}
        sortMode="manual"
        viewProjectId={null}
        onChanged={() => undefined}
      />,
    );
    expect(view.container.querySelector('[data-testid="chain-stale-14d-badge"]')).not.toBeNull();
    expect(view.container.textContent).toContain(uiT("en-US", "chains.staleBadge"));
    await unmount(view);
  });

  it("renders the free event chain navigation in the sidebar", async () => {
    const view = await render(
      <ProjectSetSidebar
        projects={[]}
        activeId={null}
        rules={[]}
        locale="en-US"
        onSelect={() => undefined}
        onSelectFree={() => undefined}
        freeChainCount={3}
        projectStatuses={new Map()}
        sortMode="manual"
      />,
    );
    expect(view.container.querySelector('[data-testid="nav-free-event-chains"]')).not.toBeNull();
    expect(view.container.textContent).toContain(uiT("en-US", "chains.freeEventChains"));
    await unmount(view);
  });
});

describe("Phase 5.6 Milestone 3 chain operations", () => {
  it("moves a free chain into a project and merges two chains", async () => {
    const store = makeStore();
    const first = await createEventChain(store, { title: "Chain A", outputLanguage: "en-US" });
    const second = await createEventChain(store, { title: "Chain B", outputLanguage: "en-US" });
    const moved = await moveChainToProject(store, first.chain.id, "project_m3");
    expect(moved?.projectId).toBe("project_m3");
    await mergeEventChains(store, second.chain.id, first.chain.id, "Merged chain");
    expect(await store.event_chains.get(second.chain.id)).toBeUndefined();
    const target = await store.event_chains.get(first.chain.id);
    expect(target?.title).toBe("Merged chain");
  });

  it("unbinds a mis-threaded email, keeps original mail, and never re-attaches on re-reconcile", async () => {
    const store = makeStore();
    await seedEmail(store, makeEmail({ id: "a1", subject: "Lease A" }),
      makeItem({ id: "ia1", emailId: "a1", receivedAt: NOW - DAY, ext: { topic_key: "lease", canonical_stage: "active" } }));
    await seedEmail(store, makeEmail({ id: "b2", subject: "Lease B" }),
      makeItem({ id: "ib2", emailId: "b2", receivedAt: NOW, ext: { topic_key: "lease", canonical_stage: "active" } }));
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    const chain = (await store.listEventChains({}))[0];
    if (chain === undefined) throw new Error("chain missing");
    await unbindEmailFromChain(store, chain.id, ["a1"]);
    const nodesAfterUnbind = await store.listEventNodes(chain.id);
    expect(nodesAfterUnbind.every((node) => node.emailId !== "a1")).toBe(true);
    expect(await store.emails.get("a1")).toBeDefined();
    await reconcileEventChains(store, { projects: [], outputLanguage: "en-US", nowMs: NOW });
    const nodesAfterReconcile = await store.listEventNodes(chain.id);
    expect(nodesAfterReconcile.every((node) => node.emailId !== "a1")).toBe(true);
    expect(nodesAfterReconcile.some((node) => node.emailId === "b2")).toBe(true);
    const refreshed = await store.event_chains.get(chain.id);
    expect(refreshed?.unboundEmailIds).toContain("a1");
  });
});

describe("Phase 5.6 Milestone 3 Copilot event chain tools", () => {
  it("reads event chains and normalizes flat or array proposals", async () => {
    await runtimeStore.event_chains.clear();
    await runtimeStore.event_nodes.clear();
    await addStandaloneEventNode(runtimeStore, { title: "Offline milestone", note: "noted offline", occurredAt: NOW, outputLanguage: "en-US" });
    const readChain = await createEventChain(runtimeStore, { title: "Readable chain", outputLanguage: "en-US" });
    const read = await executeToolCall({ tool: "read_event_chains", args: { query: "Readable", includeNodes: true } }, "en-US");
    expect(read.trace?.tool).toBe("read_event_chains");
    expect(read.content).toContain("Readable chain");
    const flat = await executeToolCall({ tool: "propose_event_chain_update", args: { action: "archive_chain", chainId: readChain.chain.id } }, "en-US");
    expect(flat.proposal?.tool).toBe("propose_event_chain_update");
    expect(flat.proposal?.kind).toBe("event_chain_update");
    expect((flat.proposal?.payload["operations"] as unknown[]).length).toBe(1);
    const array = await executeToolCall({
      tool: "propose_event_chain_update",
      args: { operations: [{ action: "create_chain", title: "New" }, { action: "rename_chain", chainId: readChain.chain.id, title: "Y" }] },
    }, "en-US");
    expect((array.proposal?.payload["operations"] as unknown[]).length).toBe(2);
  });

  it("applies all five action families and rolls the full state back before the turn", async () => {
    await runtimeStore.event_chains.clear();
    await runtimeStore.event_nodes.clear();
    await runtimeStore.emails.clear();
    await runtimeStore.items.clear();
    await runtimeStore.chat_deltas.clear();
    projectActions.replaceAllProjects([]);
    const project = projectActions.createProject({ name: "Rollback Project" });
    const base = await createEventChain(runtimeStore, { title: "Base chain", projectId: null, outputLanguage: "en-US" });
    const mergeSource = await createEventChain(runtimeStore, { title: "Merge source", outputLanguage: "en-US" });
    await runtimeStore.emails.put(makeEmail({ id: "bind-me" }));
    const beforeChains = await runtimeStore.event_chains.toArray();
    const beforeNodes = await runtimeStore.event_nodes.toArray();
    const beforeProjects = getProjectsSnapshot();

    const session = chatActions.createSession("Milestone 3 rollback");
    const userTurn = createTurn("user", "Please update the event chains", { createdAt: Date.now() });
    const assistantTurn = createTurn("assistant", "Prepared", { createdAt: Date.now() + 1 });
    chatActions.appendTurn(session.id, userTurn);
    chatActions.appendTurn(session.id, assistantTurn);
    const proposal: ToolProposal = {
      id: nextId("proposal"),
      tool: "propose_event_chain_update",
      status: "pending",
      summary: "Milestone 3 operations",
      kind: "event_chain_update",
      payload: {
        operations: [
          { action: "add_standalone_event", chainId: base.chain.id, title: "Offline call", note: "Called", source: "copilot" },
          { action: "update_chain_status", chainId: base.chain.id, canonicalStage: "mostly_done", statusLabel: "基本办结", residualNote: "Waiting on landlord" },
          { action: "update_project_status", projectId: project.id, canonicalStage: "urgent", statusLabel: "紧急待处理" },
          { action: "create_chain", title: "Brand new chain", canonicalStage: "planning" },
          { action: "rename_chain", chainId: base.chain.id, title: "Renamed base" },
          { action: "bind_emails", chainId: base.chain.id, emailIds: ["bind-me"] },
          { action: "unbind_emails", chainId: base.chain.id, emailIds: ["bind-me"] },
          { action: "merge_chains", sourceChainId: mergeSource.chain.id, targetChainId: base.chain.id, mergedTitle: "Merged base" },
          { action: "move_and_reorder", chainId: base.chain.id, projectId: project.id, manualRank: 42 },
          { action: "archive_chain", chainId: base.chain.id, archived: true },
        ],
      },
    };
    await applyProposal(proposal, "en-US", { sessionId: session.id, turnId: assistantTurn.id });
    const appliedChain = await runtimeStore.event_chains.get(base.chain.id);
    expect(appliedChain?.isArchived).toBe(true);
    expect(appliedChain?.title).toBe("Merged base");
    expect(appliedChain?.projectId).toBe(project.id);
    expect(await runtimeStore.event_chains.get(mergeSource.chain.id)).toBeUndefined();
    expect(getProjectsSnapshot().find((entry) => entry.id === project.id)?.manualStage).toBe("urgent");
    expect(await runtimeStore.event_nodes.where("chainId").equals(base.chain.id).filter((node) => node.emailId === null).count()).toBeGreaterThan(0);

    await rollbackChatToBeforeTurn(session.id, userTurn.id, runtimeStore);
    expect(await runtimeStore.event_chains.toArray()).toEqual(beforeChains);
    expect(await runtimeStore.event_nodes.toArray()).toEqual(beforeNodes);
    expect(getProjectsSnapshot().map((entry) => [entry.id, entry.manualStage ?? null, entry.name])).toEqual(beforeProjects.map((entry) => [entry.id, entry.manualStage ?? null, entry.name]));
  });

  it("confirms an event chain proposal from the confirmation card", async () => {
    await runtimeStore.event_chains.clear();
    await runtimeStore.event_nodes.clear();
    const chain = await createEventChain(runtimeStore, { title: "Confirmable chain", outputLanguage: "en-US" });
    const proposal: ToolProposal = {
      id: nextId("proposal"),
      tool: "propose_event_chain_update",
      status: "pending",
      summary: "Add progress",
      kind: "event_chain_update",
      payload: { operations: [{ action: "add_standalone_event", chainId: chain.chain.id, title: "Card progress", note: "From card" }] },
    };
    const view = await render(<ToolConfirmCard locale="en-US" proposal={proposal} />);
    expect(view.container.textContent).toContain(uiT("en-US", "tool.eventChainTitle"));
    expect(view.container.textContent).toContain(uiT("en-US", "tool.eventChainAction.add_standalone_event"));
    const confirm = Array.from(view.container.querySelectorAll("button")).find((button) => button.textContent === uiT("en-US", "tool.confirmApply"));
    expect(confirm).toBeDefined();
    await act(async () => { confirm?.click(); });
    await flush();
    const nodes = await runtimeStore.listEventNodes(chain.chain.id);
    expect(nodes.some((node) => node.title === "Card progress")).toBe(true);
    await unmount(view);
  });
});