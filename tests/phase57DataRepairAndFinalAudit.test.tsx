import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  MAX_TAGS_PER_EMAIL,
  createDefaultConfig,
  type CoreEngineAPI,
  type DataRepairCheckpointRecord,
  type ExtractedItem,
  type RulesConfig,
  type StoredEmail,
  type StoredReport,
} from "../src/index";
import { buildTier3Messages, buildVisionMessages } from "../src/core/prompts";
import { DataRepairSection } from "../src/ui/components/DataRepairSection";
import {
  AUDIT_BATCH_SIZE,
  REPAIR_CONCURRENCY,
  captureUiDataRepairSnapshot,
  computeRepairPromptSignature,
  discardDataRepairCheckpoint,
  getDataRepairSnapshot,
  hydrateDataRepairCheckpoint,
  resetDataRepairState,
  resumeDataRepairJob,
  runDataRepairJob,
  stopDataRepairJob,
} from "../src/ui/services/dataRepairEngine";
import { getEffectiveBootstrapGuidance } from "../src/ui/services/promptPolicyStore";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { undoToolProposal } from "../src/ui/copilot/copilotApply";
import { buildDemoStep } from "../src/ui/copilot/copilotDemoResponder";
import type { DemoInput } from "../src/ui/copilot/copilotTools";
import { runLocalEmailSearchTool } from "../src/ui/services/emailSearch";
import { chatActions, getChatSnapshot } from "../src/ui/state/chatStore";
import { stopActiveJob, store as runtimeStore } from "../src/ui/services/runtime";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "../src/ui/services/runtimeSupport";
import { replaceAllOverrides } from "../src/ui/state/manualOverrideStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { projectActions } from "../src/ui/state/projectStore";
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

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];
let dbCounter = 0;
const openStores: CleverInboxStore[] = [];
const SLOT_BASE = { baseUrl: "https://llm.test/v1", apiKey: "sk-test" };

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase57-${dbCounter}`);
  openStores.push(store);
  return store;
}

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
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
  await flush();
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

function byTestId<T extends Element>(container: ParentNode, id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox", subject: id,
    sender: "sender@example.test", receivedAt: Date.now() - 1_000,
    cleanMarkdown: `${id}_BODY`, rawPlainText: `${id}_BODY`, linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false, ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch", receivedAt: Date.now() - 1_000,
    title: `T-${emailId}`, summary: `S-${emailId}`, reason: "Reason", importanceScore: 5,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...overrides,
  };
}

function makeReport(id: string): StoredReport {
  return {
    id, createdAt: Date.now() - 1_000, markdown: `# ${id}`, coveredFromTs: 0,
    coveredToTs: Date.now(), itemIds: [], outputLanguage: "en-US",
  };
}

function fakeEngine(rerun: (ids: readonly string[]) => Promise<void>): CoreEngineAPI {
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async (ids) => { await rerun(ids); return { batchId: "rerun", processedCount: ids.length, failedCount: 0 }; },
    setIgnored: async () => undefined,
    generateReport: async () => makeReport("generated"),
    exportData: async () => ({ filename: "x", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
}

function repairingEngine(store: CleverInboxStore, calls?: string[]): CoreEngineAPI {
  return fakeEngine(async (ids) => {
    for (const id of ids) {
      if (calls !== undefined) calls.push(id);
      await store.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { title: "Repaired", summary: "Repaired summary" })]);
      const email = await store.emails.get(id);
      if (email !== undefined) await store.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
    }
  });
}

async function seedStoreConfig(store: CleverInboxStore): Promise<RulesConfig> {
  const config = createDefaultConfig({ uiLocale: "en-US" });
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  return config;
}

async function resetRuntime(): Promise<void> {
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    runtimeStore.emails.clear(), runtimeStore.items.clear(), runtimeStore.reports.clear(),
    runtimeStore.config.clear(), runtimeStore.config_history.clear(),
    runtimeStore.named_keys.clear(), runtimeStore.named_secrets.clear(),
    runtimeStore.slot_bindings.clear(), runtimeStore.secrets.clear(),
    runtimeStore.tombstones.clear(), runtimeStore.sync_rewinds.clear(),
    runtimeStore.prompt_policies.clear(), runtimeStore.checkpoints.clear(),
    runtimeStore.chat_deltas.clear(), runtimeStore.chat_delta_chunks.clear(),
    runtimeStore.event_chains.clear(), runtimeStore.event_nodes.clear(),
    runtimeStore.email_translations.clear(), runtimeStore.repair_checkpoints.clear(),
  ]);
  await runtimeStore.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
  replaceAllOverrides({});
  memoryActions.replaceAllNotes([]);
  projectActions.replaceAllProjects([]);
  replaceAccountAiMinDates({});
  uiActions.setBootstrapPrompt("");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null, active_project_id: null });
  for (const session of [...getChatSnapshot().sessions]) chatActions.deleteSession(session.id);
}

beforeEach(async () => {
  localStorage.clear();
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  for (const store of openStores.splice(0)) await store.delete();
});

describe("Phase 5.7 data repair UI progress, locking, models, and resume", () => {
  it("shows the active models, locks controls while running, and keeps progress aligned and full", async () => {
    await runtimeStore.saveSecret({ ...SLOT_BASE, slot: "tier1", model: "tier1-model" });
    await runtimeStore.saveSecret({ ...SLOT_BASE, slot: "tier2", model: "tier2-model" });
    await runtimeStore.saveSecret({ ...SLOT_BASE, slot: "data_repair", model: "audit-fast-v1" });
    await runtimeStore.emails.bulkPut([makeEmail("ui-run-a"), makeEmail("ui-run-b")]);
    await runtimeStore.items.bulkPut([makeItem("ui-a", "ui-run-a"), makeItem("ui-b", "ui-run-b")]);
    const config = await runtimeStore.getConfig("en-US");
    const emails = await runtimeStore.emails.toArray();
    const items = await runtimeStore.items.toArray();
    const view = await render(<DataRepairSection locale="en-US" emails={emails} items={items} rules={config.rules} />);
    await flush(10);
    expect(byTestId(view.container, "data-repair-active-models")?.textContent ?? "").toContain("audit-fast-v1");

    let release: () => void = () => undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const engine = fakeEngine(async (ids) => {
      await gate;
      for (const id of ids) {
        await runtimeStore.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { title: "Repaired", summary: "Repaired summary" })]);
        const email = await runtimeStore.emails.get(id);
        if (email !== undefined) await runtimeStore.emails.put({ ...email, status: "tier2_done", errorCode: undefined });
      }
    });
    const job = runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, engine, concurrency: 1, locale: "en-US" });
    await flush(8);
    expect(getDataRepairSnapshot().running).toBe(true);

    for (const id of ["repair-range-7d", "repair-range-30d", "repair-range-90d", "repair-range-all"]) {
      expect(byTestId<HTMLButtonElement>(view.container, id)?.disabled).toBe(true);
    }
    expect(byTestId<HTMLSelectElement>(view.container, "repair-account-select")?.disabled).toBe(true);
    expect(byTestId<HTMLButtonElement>(view.container, "repair-mode-smart")?.disabled).toBe(true);
    expect(byTestId<HTMLButtonElement>(view.container, "repair-mode-full")?.disabled).toBe(true);
    expect(byTestId<HTMLInputElement>(view.container, "repair-overwrite-locked-checkbox")?.disabled).toBe(true);

    release();
    await job;
    await flush(12);

    const bar = byTestId<HTMLElement>(view.container, "data-repair-progress");
    expect(bar?.getAttribute("aria-valuemax")).toBe("2");
    expect(bar?.getAttribute("aria-valuenow")).toBe("2");
    expect(byTestId(view.container, "data-repair-progress-fraction")?.textContent ?? "").toContain("2 / 2");
    const fill = bar?.firstElementChild as HTMLElement | null;
    expect(fill?.style.width).toBe("100%");
    expect(fill?.style.width).not.toBe("1%");
  }, 60_000);

  it("renders resume and discard actions plus a changed-prompt hint for a paused checkpoint", async () => {
    await runtimeStore.emails.bulkPut([makeEmail("paused-a"), makeEmail("paused-b")]);
    await runtimeStore.items.bulkPut([makeItem("paused-a-item", "paused-a"), makeItem("paused-b-item", "paused-b")]);
    const checkpoint: DataRepairCheckpointRecord = {
      id: "active", mode: "smart_layered_audit",
      scope: { range: "7d", accountId: null, overwriteManualLocks: false, isFilteredSelection: false },
      promptSignature: "sig_stale_different", totalCandidates: 10,
      pendingEmailIds: ["paused-a", "paused-b"], completedEmailIds: ["paused-done"], failedEmailIds: [],
      auditedCount: 3, repairedCount: 2, repairedStage1Count: 1, repairedStage2Count: 1,
      skippedCount: 1, failedCount: 0, cleanedDirtyTagCount: 0,
      pauseReason: "user_paused", createdAt: Date.now(), updatedAt: Date.now(),
    };
    await runtimeStore.putRepairCheckpoint(checkpoint);
    const config = await runtimeStore.getConfig("en-US");
    const emails = await runtimeStore.emails.toArray();
    const items = await runtimeStore.items.toArray();
    const view = await render(<DataRepairSection locale="en-US" emails={emails} items={items} rules={config.rules} />);
    await flush(14);

    expect(byTestId(view.container, "data-repair-resume-btn")).not.toBeNull();
    expect(byTestId(view.container, "data-repair-discard-btn")).not.toBeNull();
    expect(byTestId(view.container, "data-repair-checkpoint-changed")).not.toBeNull();

    const bar = byTestId<HTMLElement>(view.container, "data-repair-progress");
    expect(bar?.getAttribute("aria-valuemax")).toBe("10");
    expect(bar?.getAttribute("aria-valuenow")).toBe("3");
    const fraction = byTestId(view.container, "data-repair-progress-fraction")?.textContent ?? "";
    expect(fraction).toContain("3 / 10");
    expect(fraction).toContain("30%");
    const fill = bar?.firstElementChild as HTMLElement | null;
    expect(fill?.style.width).toBe("30%");
  }, 60_000);
});

describe("Phase 5.7 data repair performance and Dexie v9 persistence", () => {
  it("skips repair_sig-compliant mail with zero requests while directly rerunning missing mail", async () => {
    const store = makeStore();
    const config = await seedStoreConfig(store);
    const directives = await store.getPromptDirectives();
    const signature = computeRepairPromptSignature(config, directives, getEffectiveBootstrapGuidance("en-US"));
    await store.emails.bulkPut([makeEmail("det-ok-1"), makeEmail("det-ok-2"), makeEmail("det-missing", { status: "fetched" })]);
    await store.items.bulkPut([
      makeItem("det-ok-1::i", "det-ok-1", { summary: "Order shipped to the customer today", ext: { repair_sig: signature } }),
      makeItem("det-ok-2::i", "det-ok-2", { summary: "Weekly report attached for your review", ext: { repair_sig: signature } }),
    ]);
    let fetchCalls = 0;
    const fetchImpl: typeof fetch = async () => { fetchCalls += 1; return { ok: true, status: 200, text: async () => "{}" } as Response; };
    const progress = await runDataRepairJob({
      mode: "smart_layered_audit", scope: { range: "all" }, store,
      engine: repairingEngine(store), fetchImpl, locale: "en-US",
    });
    expect(progress.skippedCount).toBe(2);
    expect(progress.repairedCount).toBe(1);
    expect(progress.auditedCount).toBe(3);
    expect(fetchCalls).toBe(0);
    expect(MAX_TAGS_PER_EMAIL).toBe(25);
  }, 60_000);

  it("uses AUDIT_BATCH_SIZE 10 and a three-worker repair pool", async () => {
    expect(AUDIT_BATCH_SIZE).toBe(10);
    expect(REPAIR_CONCURRENCY).toBe(3);
    const store = makeStore();
    await seedStoreConfig(store);
    const ids = ["conc-1", "conc-2", "conc-3", "conc-4"];
    await store.emails.bulkPut(ids.map((id) => makeEmail(id, { status: "fetched" })));
    let inFlight = 0;
    let maxInFlight = 0;
    const engine = fakeEngine(async (batch) => {
      inFlight += 1;
      maxInFlight = Math.max(maxInFlight, inFlight);
      await new Promise<void>((resolve) => setTimeout(() => resolve(), 40));
      for (const id of batch) {
        await store.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { title: "Repaired", summary: "Repaired summary" })]);
        const email = await store.emails.get(id);
        if (email !== undefined) await store.emails.put({ ...email, status: "tier2_done" });
      }
      inFlight -= 1;
    });
    const progress = await runDataRepairJob({ mode: "full_reclean", scope: { range: "all" }, store, engine, concurrency: 3, locale: "en-US" });
    expect(progress.repairedCount).toBe(4);
    expect(maxInFlight).toBeGreaterThanOrEqual(2);
    expect(maxInFlight).toBeLessThanOrEqual(3);
  }, 60_000);

  it("persists remaining ids on abort, hydrates interrupted, resumes the rest, and clears or discards", async () => {
    const store = makeStore();
    await seedStoreConfig(store);
    const ids = ["res-1", "res-2", "res-3"];
    await store.emails.bulkPut(ids.map((id) => makeEmail(id, { status: "fetched" })));
    const calls: string[] = [];
    const engine = repairingEngine(store, calls);
    const controller = new AbortController();
    const progress = await runDataRepairJob({
      mode: "full_reclean", scope: { range: "all" }, store, engine, concurrency: 1,
      signal: controller.signal, locale: "en-US",
      onProgress: (snapshot) => { if (snapshot.auditedCount === 1 && !controller.signal.aborted) controller.abort(); },
    });
    expect(progress.cancelled).toBe(true);
    expect(progress.paused).toBe(true);
    const checkpoint = await store.getRepairCheckpoint();
    expect(checkpoint).toBeDefined();
    if (checkpoint === undefined) return;
    expect(checkpoint.pendingEmailIds.length).toBe(2);
    expect(checkpoint.completedEmailIds.length).toBe(1);
    expect(checkpoint.auditedCount).toBe(1);
    expect(checkpoint.pauseReason).toBe("user_paused");

    await store.putRepairCheckpoint({ ...checkpoint, pauseReason: "running" });
    const hydrated = await hydrateDataRepairCheckpoint(store);
    expect(hydrated?.pauseReason).toBe("interrupted");

    const resumed = await resumeDataRepairJob({ store, engine, concurrency: 1, locale: "en-US" });
    expect(resumed.auditedCount).toBe(3);
    expect(resumed.repairedCount).toBe(3);
    expect(calls.length).toBe(3);
    expect(await store.getRepairCheckpoint()).toBeUndefined();

    await store.putRepairCheckpoint({ ...checkpoint, pauseReason: "user_paused" });
    await discardDataRepairCheckpoint(store);
    expect(await store.getRepairCheckpoint()).toBeUndefined();
  }, 90_000);
});

describe("Phase 5.7 four-dimension safety and interaction closure", () => {
  it("rejects selected-range repair without a selection and supports paused resume", async () => {
    const rejected = await executeToolCall({ tool: "propose_data_repair", args: { mode: "smart_layered_audit", range: "selected" } }, "en-US");
    expect(rejected.proposal).toBeUndefined();
    expect(rejected.content).toContain("rejected");

    await runtimeStore.putRepairCheckpoint({
      id: "active", mode: "smart_layered_audit",
      scope: { range: "7d", accountId: null, overwriteManualLocks: false, isFilteredSelection: false },
      promptSignature: "sig_x", totalCandidates: 5, pendingEmailIds: ["p1", "p2"],
      completedEmailIds: ["p0"], failedEmailIds: [], auditedCount: 1, repairedCount: 1,
      repairedStage1Count: 1, repairedStage2Count: 0, skippedCount: 0, failedCount: 0,
      cleanedDirtyTagCount: 0, pauseReason: "user_paused", createdAt: Date.now(), updatedAt: Date.now(),
    });
    const prompts = await executeToolCall({ tool: "read_pipeline_prompts", args: {} }, "en-US");
    expect(prompts.content).toContain("Paused data repair checkpoint:");
    expect(prompts.content).toContain("mode=smart_layered_audit");

    const resume = await executeToolCall({ tool: "propose_data_repair", args: { mode: "resume_paused" } }, "en-US");
    expect(resume.proposal).toBeDefined();
    expect(resume.proposal?.mode).toBe("resume_paused");
  }, 60_000);

  it("undoes a generated briefing, a data-repair checkpoint, and cleaned tags", async () => {
    await runtimeStore.reports.put(makeReport("rep-undo"));
    const reportSession = chatActions.createSession("undo-reports");
    chatActions.appendTurn(reportSession.id, {
      id: "turn-rep", role: "assistant", content: "x", createdAt: Date.now(),
      proposals: [{ id: "p-report", tool: "generate_custom_report", status: "applied", summary: "r", payload: {}, undoData: { reportId: "rep-undo" } }],
    });
    await undoToolProposal(reportSession.id, "turn-rep", "p-report");
    expect(await runtimeStore.reports.get("rep-undo")).toBeUndefined();

    const prompts = await runtimeStore.listPromptPolicies();
    const rulesConfig = await runtimeStore.getConfig("en-US");
    await runtimeStore.putCheckpoint({
      id: "ckpt-undo", createdAt: Date.now(), note: "undo", prompts, bootstrapPrompt: "",
      rulesConfig, memoriesJson: "[]", projectsJson: "[]", accountAiMinDates: {},
    });
    replaceAccountAiMinDates({ acc: "2024-01-01" });
    replaceAccountAiMinDates({ acc: "2025-05-05" });
    const dataSession = chatActions.createSession("undo-data");
    chatActions.appendTurn(dataSession.id, {
      id: "turn-data", role: "assistant", content: "x", createdAt: Date.now(),
      proposals: [{ id: "p-data", tool: "propose_data_repair", status: "applied", summary: "d", payload: {}, kind: "data_repair", undoData: { createdCheckpointId: "ckpt-undo", previousAccountDates: { acc: "2024-01-01" } } }],
    });
    await undoToolProposal(dataSession.id, "turn-data", "p-data");
    expect(await runtimeStore.getCheckpoint("ckpt-undo")).toBeUndefined();
    expect(getAccountAiMinDates()["acc"]).toBe("2024-01-01");

    await runtimeStore.emails.put(makeEmail("tag-undo"));
    await runtimeStore.items.put(makeItem("tag-undo-item", "tag-undo", { ext: { extra_tags: ["Alpha", "Beta"] } }));
    await captureUiDataRepairSnapshot(["tag-undo"]);
    await runtimeStore.saveEmailItems("tag-undo", [makeItem("tag-undo-item", "tag-undo", { ext: {} })]);
    const tagSession = chatActions.createSession("undo-tags");
    chatActions.appendTurn(tagSession.id, {
      id: "turn-tags", role: "assistant", content: "x", createdAt: Date.now(),
      proposals: [{ id: "p-tags", tool: "propose_data_repair", status: "applied", summary: "t", payload: {}, kind: "data_repair", undoData: { usedUiRepairSnapshot: true } }],
    });
    await undoToolProposal(tagSession.id, "turn-tags", "p-tags");
    const restored = await runtimeStore.items.where("emailId").equals("tag-undo").toArray();
    expect(restored[0]?.ext["extra_tags"]).toEqual(["Alpha", "Beta"]);
  }, 60_000);

  it("guards tool inputs against invalid actions and scopes", async () => {
    const badChain = await executeToolCall({ tool: "propose_event_chain_update", args: { operations: [{ action: "bogus_action" }] } }, "en-US");
    expect(badChain.content).toContain("unsupported action");
    const memory = await executeToolCall({ tool: "write_memory", args: { title: "Note", content: "Body", scope: "bogus_scope" } }, "en-US");
    expect(memory.proposal?.payload["scope"]).toBe("global");
    const table = await executeToolCall({ tool: "organize_project_table", args: { columns: [] } }, "en-US");
    expect(table.content).toContain("rejected");
  }, 60_000);

  it("fences untrusted text across search, event chains, vision, and briefings, and strips demo fences", async () => {
    await runtimeStore.emails.put(makeEmail("fence-mail", { cleanMarkdown: "Fence body text", rawPlainText: "Fence body text" }));
    await runtimeStore.items.put(makeItem("fence-item", "fence-mail", { summary: "Fence summary text" }));
    const search = await runLocalEmailSearchTool({ query: "" }, "en-US");
    const searchMatch = /<<<UNTRUSTED_EMAIL_([0-9a-f]+)>>>/.exec(search.content);
    expect(searchMatch).not.toBeNull();
    if (searchMatch === null) return;
    expect(search.content).toContain(`<<<END_UNTRUSTED_EMAIL_${searchMatch[1]}>>>`);

    await runtimeStore.event_chains.put({
      id: "chain-fence", topicKey: "fence-topic", title: "Fence chain", projectId: null,
      canonicalStage: "active", statusLabel: "Active", manualRank: 0,
      boundEmailIds: [], unboundEmailIds: [], lastActivityAt: Date.now(), createdAt: Date.now(), updatedAt: Date.now(),
    });
    await runtimeStore.event_nodes.put({ id: "node-fence", chainId: "chain-fence", emailId: null, source: "manual", title: "Offline progress", occurredAt: Date.now(), createdAt: Date.now() });
    const chains = await executeToolCall({ tool: "read_event_chains", args: {} }, "en-US");
    expect(chains.content).toContain("<<<UNTRUSTED_EMAIL_");
    expect(chains.content).toContain("<<<END_UNTRUSTED_EMAIL_");

    const visionEmail = makeEmail("vision-mail", {
      largeImages: [{ contentType: "image/png", base64DataUrl: "data:image/png;base64,AAAA", estimatedBytes: 16 }],
    });
    const vision = JSON.stringify(buildVisionMessages(visionEmail));
    expect(vision).toContain("<<<UNTRUSTED_EMAIL_");
    expect(vision).toContain("<<<END_UNTRUSTED_EMAIL_");

    const briefing = JSON.stringify(buildTier3Messages("[]", createDefaultConfig({ uiLocale: "en-US" }), { truncatedCount: 0 }));
    expect(briefing).toContain("<<<UNTRUSTED_EMAIL_");
    expect(briefing).toContain("<<<END_UNTRUSTED_EMAIL_");

    const demoContent = "Header line\n<<<UNTRUSTED_EMAIL_ab12cd>>>\nvisible result\n<<<END_UNTRUSTED_EMAIL_ab12cd>>>";
    const demo = buildDemoStep({
      userPrompt: "search mail", locale: "en-US", viewport: {}, context: {},
      config: createDefaultConfig({ uiLocale: "en-US" }), emails: [], items: [], projects: [],
      memory: [], priorTraces: [], proposalCount: 0, lastResult: { tool: "search_local_emails", content: demoContent },
    } as unknown as DemoInput);
    const reply = demo.reply ?? "";
    expect(reply).not.toContain("UNTRUSTED_EMAIL");
    expect(reply).toContain("visible result");
  }, 60_000);
});