import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  type EventChainRecord,
  type ExtractedItem,
  type StoredEmail,
} from "../src/index";
import { HighPriorityRadar } from "../src/ui/components/HighPriorityRadar";
import { applyToolProposal, undoToolProposal } from "../src/ui/copilot/copilotApply";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import {
  chatActions,
  findSession,
  type ChatTurn,
  type ToolProposal,
} from "../src/ui/state/chatStore";
import { getMemorySnapshot, memoryActions } from "../src/ui/state/memoryStore";
import { getProjectsSnapshot, projectActions } from "../src/ui/state/projectStore";
import {
  clearDismissedRadarItems,
  getDismissedRadarIds,
} from "../src/ui/state/radarStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";
import { DEFAULT_ACCENT_HEX } from "../src/ui/theme/accentPalette";
import {
  createGlobalCheckpoint,
  setGlobalCheckpointPinned,
} from "../src/ui/services/checkpointService";
import {
  previewChatRollback,
  rollbackChatToBeforeTurn,
} from "../src/ui/services/chatDeltaService";
import { stopActiveJob, store as runtimeStore } from "../src/ui/services/runtime";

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
let idCounter = 0;
function nextTestId(prefix: string): string {
  idCounter += 1;
  return `${prefix}-${idCounter}`;
}
async function flush(rounds = 6): Promise<void> {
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

const BASE_TS = Date.UTC(2026, 1, 3);

function makeEmail(id: string, overrides: Partial<StoredEmail> = {}): StoredEmail {
  return {
    id,
    accountId: "acct-m3",
    accountName: "M3 Account",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.subject ?? `Subject ${id}`,
    sender: "sender@example.test",
    receivedAt: BASE_TS,
    cleanMarkdown: `BODY ${id}`,
    rawPlainText: `BODY ${id}`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-m3",
    isIgnored: false,
    ...overrides,
  };
}
function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: null,
    syncBatchId: "batch-m3",
    receivedAt: BASE_TS,
    title: overrides.title ?? `Title ${emailId}`,
    summary: overrides.summary ?? `Summary ${emailId}`,
    reason: "",
    importanceScore: 7,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
    ...overrides,
  };
}
function makeChain(id: string, projectId: string | null = null): EventChainRecord {
  const now = Date.now();
  return {
    id,
    topicKey: id,
    title: id,
    projectId,
    canonicalStage: "active",
    statusLabel: "Active",
    manualRank: 0,
    boundEmailIds: [],
    unboundEmailIds: [],
    lastActivityAt: BASE_TS,
    createdAt: now,
    updatedAt: now,
  };
}
function makeTombstone(emailId: string, accountId: string, subject: string): {
  emailId: string; accountId: string; subject: string; sender: string;
  receivedAt: number; clearedAt: number; source: "manual" | "ai";
} {
  return {
    emailId,
    accountId,
    subject,
    sender: "sender@example.test",
    receivedAt: BASE_TS,
    clearedAt: Date.now(),
    source: "ai",
  };
}
async function resetRuntime(): Promise<void> {
  stopActiveJob();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    runtimeStore.emails.clear(),
    runtimeStore.items.clear(),
    runtimeStore.config.clear(),
    runtimeStore.config_history.clear(),
    runtimeStore.prompt_policies.clear(),
    runtimeStore.checkpoints.clear(),
    runtimeStore.chat_deltas.clear(),
    runtimeStore.chat_delta_chunks.clear(),
    runtimeStore.event_chains.clear(),
    runtimeStore.event_nodes.clear(),
    runtimeStore.tombstones.clear(),
    runtimeStore.sync_rewinds.clear(),
  ]);
  projectActions.replaceAllProjects([]);
  memoryActions.replaceAllNotes([]);
  clearDismissedRadarItems();
  uiActions.setTheme("light");
  uiActions.resetAccentColor();
  uiActions.setAutoReportOnStartup(false);
  uiActions.setIgnoredDisplayMode("collapsed");
  uiActions.setAutoApproveLockedEdits(false);
  uiActions.dismissOnboarding();
  uiActions.setBootstrapPrompt("");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null, active_project_id: null });
  await runtimeStore.config.put({
    key: "active",
    config: createDefaultConfig({ uiLocale: "en-US" }),
    updatedAt: Date.now(),
  });
}
function addProposal(proposal: ToolProposal): { sessionId: string; turnId: string } {
  const session = chatActions.createSession("Phase 5.12.3 session");
  const turn: ChatTurn = {
    id: nextTestId("turn"),
    role: "assistant",
    content: "",
    createdAt: Date.now(),
    proposals: [proposal],
  };
  chatActions.appendTurn(session.id, turn);
  return { sessionId: session.id, turnId: turn.id };
}
async function applyAndTrack(proposal: ToolProposal): Promise<{ sessionId: string; turnId: string }> {
  const ids = addProposal(proposal);
  await applyToolProposal(ids.sessionId, ids.turnId, proposal.id, [], undefined, "en-US");
  return ids;
}
function storedProposal(sessionId: string, turnId: string): ToolProposal | undefined {
  return findSession(sessionId)?.turns.find((turn) => turn.id === turnId)?.proposals?.[0];
}

beforeEach(async () => {
  localStorage.clear();
  chatActions.resetTransientState();
  await resetRuntime();
});
afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopActiveJob();
  vi.restoreAllMocks();
});

describe("Phase 5.12 Milestone 3 mail governance", () => {
  it("ignores and restores messages with a one-click undo", async () => {
    await runtimeStore.emails.put(makeEmail("gov-mail", { subject: "Govern me" }));
    await runtimeStore.items.put(makeItem("gov-mail::item", "gov-mail"));

    const prepared = await executeToolCall({
      tool: "propose_email_governance",
      args: { action: "set_ignored", emailIds: ["gov-mail"], ignored: true },
    }, "en-US");
    const proposal = prepared.proposal;
    expect(proposal?.tool).toBe("propose_email_governance");
    expect(proposal?.kind).toBe("email_governance");
    if (proposal === undefined) return;
    expect(proposal.payload["emailCount"]).toBe(1);
    const sample = (proposal.payload["sampleSubjects"] as Array<Record<string, unknown>>)[0];
    expect(sample?.["subject"]).toBe("Govern me");

    const { sessionId, turnId } = await applyAndTrack(proposal);
    const stored = storedProposal(sessionId, turnId);
    expect(stored?.status).toBe("applied");
    expect(stored?.undoData?.["deltaId"]).toBeTypeOf("string");
    expect((await runtimeStore.emails.get("gov-mail"))?.isIgnored).toBe(true);
    expect((await runtimeStore.items.get("gov-mail::item"))?.isIgnored).toBe(true);

    await undoToolProposal(sessionId, turnId, proposal.id);
    expect((await runtimeStore.emails.get("gov-mail"))?.isIgnored).toBe(false);
    expect((await runtimeStore.items.get("gov-mail::item"))?.isIgnored).toBe(false);
  });

  it("acknowledges radar alerts and updates the mounted radar without a refresh", async () => {
    await runtimeStore.emails.put(makeEmail("radar-mail", { subject: "Radar subject" }));
    await runtimeStore.items.put(makeItem("radar-mail::item", "radar-mail", { title: "Radar alert", importanceScore: 9 }));

    const view = await render(
      <HighPriorityRadar
        emails={[makeEmail("radar-mail", { subject: "Radar subject" })]}
        effectiveItems={[makeItem("radar-mail::item", "radar-mail", { title: "Radar alert", importanceScore: 9 })]}
        rules={[]}
        locale="en-US"
        onSelectEmail={() => undefined}
        onOpenClient={() => undefined}
      />,
    );
    expect(view.container.textContent).toContain("Radar alert");

    const prepared = await executeToolCall({
      tool: "propose_email_governance",
      args: { action: "acknowledge_radar", emailIds: ["radar-mail"] },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    let ids = { sessionId: "", turnId: "" };
    await act(async () => { ids = await applyAndTrack(proposal); });
    expect(getDismissedRadarIds()).toContain("radar-mail");
    await flush();
    expect(view.container.textContent).not.toContain("Radar alert");

    await act(async () => { await undoToolProposal(ids.sessionId, ids.turnId, proposal.id); });
    expect(getDismissedRadarIds()).not.toContain("radar-mail");
    await flush();
    expect(view.container.textContent).toContain("Radar alert");
  });

  it("restores radar acknowledgements through conversation rollback", async () => {
    await runtimeStore.emails.put(makeEmail("rollback-mail"));
    await runtimeStore.items.put(makeItem("rollback-mail::item", "rollback-mail", { importanceScore: 9 }));
    const prepared = await executeToolCall({
      tool: "propose_email_governance",
      args: { action: "acknowledge_radar", emailIds: ["rollback-mail"] },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect(getDismissedRadarIds().length).toBeGreaterThan(0);

    const preview = await previewChatRollback(sessionId, turnId);
    expect(preview.canRollback).toBe(true);
    expect(preview.deltaCount).toBeGreaterThan(0);
    await rollbackChatToBeforeTurn(sessionId, turnId);
    expect(getDismissedRadarIds()).toHaveLength(0);
  });
});

describe("Phase 5.12 Milestone 3 project lifecycle", () => {
  it("updates metadata, bindings, and ignores while undoing as a whole", async () => {
    const seededConfig = createDefaultConfig({ uiLocale: "en-US" });
    seededConfig.rules = [
      ...seededConfig.rules,
      { id: "rule-a", name: "Rule A", enabled: true, override_spam: false, priority: "high", match_hint: "a", display_mode: "alert_card", custom_fields: [] },
      { id: "rule-b", name: "Rule B", enabled: true, override_spam: false, priority: "medium", match_hint: "b", display_mode: "compact_list", custom_fields: [] },
    ];
    await runtimeStore.config.put({ key: "active", config: seededConfig, updatedAt: Date.now() });
    await runtimeStore.emails.bulkPut([
      makeEmail("mail-in", { subject: "Mail In" }),
      makeEmail("mail-out", { subject: "Mail Out" }),
    ]);
    const created = projectActions.createProject({ name: "Housing", description: "before" });
    const prepared = await executeToolCall({
      tool: "propose_project_manage",
      args: {
        operations: [
          {
            action: "update_project",
            projectId: created.id,
            description: "after",
            keywordFilters: ["invoice", "rent"],
            linkedRuleIds: ["rule-a", "rule-b"],
          },
          {
            action: "bind_or_exclude_emails",
            projectId: created.id,
            includeEmailIds: ["mail-in"],
            excludeEmailIds: ["mail-out"],
          },
        ],
      },
    }, "en-US");
    const proposal = prepared.proposal;
    expect(proposal?.tool).toBe("propose_project_manage");
    expect(proposal?.kind).toBe("project_manage");
    if (proposal === undefined) return;
    const { sessionId, turnId } = await applyAndTrack(proposal);

    let project = getProjectsSnapshot().find((entry) => entry.id === created.id);
    expect(project?.description).toBe("after");
    expect(project?.keywordFilters).toEqual(["invoice", "rent"]);
    expect(project?.linkedRuleIds).toEqual(["rule-a", "rule-b"]);
    expect(project?.includedEmailIds).toContain("mail-in");
    expect(project?.excludedEmailIds).toContain("mail-out");

    await undoToolProposal(sessionId, turnId, proposal.id);
    project = getProjectsSnapshot().find((entry) => entry.id === created.id);
    expect(project?.description).toBe("before");
    expect(project?.keywordFilters).toEqual([]);
    expect(project?.includedEmailIds).toEqual([]);
    expect(project?.excludedEmailIds).toEqual([]);
  });

  it("ignores and restores a project", async () => {
    const created = projectActions.createProject({ name: "Ignorable" });
    const prepared = await executeToolCall({
      tool: "propose_project_manage",
      args: { action: "set_project_ignored", projectId: created.id, ignored: true },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect(getProjectsSnapshot().find((entry) => entry.id === created.id)?.isIgnored).toBe(true);
    await undoToolProposal(sessionId, turnId, proposal.id);
    expect(getProjectsSnapshot().find((entry) => entry.id === created.id)?.isIgnored).toBe(false);
  });

  it("highlights project deletion, detaches event chains, and restores them on undo", async () => {
    const created = projectActions.createProject({ name: "Doomed" });
    await runtimeStore.event_chains.put(makeChain("owned-chain", created.id));
    await runtimeStore.event_chains.put(makeChain("free-chain", null));

    const prepared = await executeToolCall({
      tool: "propose_project_manage",
      args: { action: "delete_project", projectId: created.id },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    expect(proposal.payload["highRisk"]).toBe(true);
    expect(proposal.payload["detachedChainCount"]).toBe(1);

    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect(getProjectsSnapshot().some((entry) => entry.id === created.id)).toBe(false);
    expect((await runtimeStore.event_chains.get("owned-chain"))?.projectId).toBeNull();
    expect((await runtimeStore.event_chains.get("free-chain"))?.projectId).toBeNull();

    await undoToolProposal(sessionId, turnId, proposal.id);
    expect(getProjectsSnapshot().some((entry) => entry.id === created.id)).toBe(true);
    expect((await runtimeStore.event_chains.get("owned-chain"))?.projectId).toBe(created.id);
    expect((await runtimeStore.event_chains.get("free-chain"))?.projectId).toBeNull();
  });
});

describe("Phase 5.12 Milestone 3 read_pipeline_prompts reachability", () => {
  it("echoes global, appearance, safety, project, checkpoint, and blocked record state", async () => {
    const config = createDefaultConfig({ uiLocale: "en-US" });
    config.global.max_tags_per_email = 30;
    config.global.auto_vision_for_image_only = true;
    config.global.included_folder_types = ["inbox", "sent"];
    config.global.event_chain_mode = "update_only";
    await runtimeStore.config.put({ key: "active", config, updatedAt: Date.now() });

    uiActions.setTheme("dark");
    uiActions.setAccentColor("#364fc7");
    uiActions.setAutoReportOnStartup(true);
    uiActions.setIgnoredDisplayMode("hidden");

    const project = projectActions.createProject({ name: "Echo", description: "Focus on invoices" });
    projectActions.includeEmail(project.id, "mail-in");
    projectActions.excludeEmail(project.id, "mail-out");
    const checkpoint = await createGlobalCheckpoint("M3 echo checkpoint");
    await setGlobalCheckpointPinned(checkpoint.id, true);
    await runtimeStore.putTombstones([makeTombstone("t-echo", "acct-m3", "Echo record")]);

    const result = await executeToolCall({ tool: "read_pipeline_prompts", args: {} }, "en-US");
    expect(result.trace?.tool).toBe("read_pipeline_prompts");
    const content = result.content;
    expect(content).toContain("ui_locale=en-US");
    expect(content).toContain("max_tags_per_email=30");
    expect(content).toContain("auto_vision_for_image_only=true");
    expect(content).toContain("event_chain_mode=update_only");
    expect(content).toContain("theme=dark");
    expect(content).toContain("accent_color=#364FC7");
    expect(content).toContain("auto_report_on_startup=true");
    expect(content).toContain("ignored_display_mode=hidden");
    expect(content).toContain("auto_approve_locked_edits=false");
    expect(content).toContain("description=Focus on invoices");
    expect(content).toContain("includedEmailCount=1");
    expect(content).toContain("excludedEmailCount=1");
    expect(content).toContain("pinned=true");
    expect(content).toContain("Blocked re-import records: 1");
  });
});

describe("Phase 5.12 Milestone 3 workspace preferences", () => {
  it("applies theme, accent, startup briefing, and ignored display with undo", async () => {
    const prepared = await executeToolCall({
      tool: "propose_workspace_preferences",
      args: { theme: "dark", accentColor: "teal", autoReportOnStartup: true, ignoredDisplayMode: "hidden", rationale: "Tune it" },
    }, "en-US");
    const proposal = prepared.proposal;
    expect(proposal?.kind).toBe("workspace_preferences");
    if (proposal === undefined) return;
    const changes = proposal.payload["changes"] as Array<Record<string, unknown>>;
    expect(changes.map((change) => change["key"]).sort()).toEqual(["accentColor", "autoReportOnStartup", "ignoredDisplayMode", "theme"]);

    const { sessionId, turnId } = await applyAndTrack(proposal);
    const ui = getUiSnapshot();
    expect(ui.theme).toBe("dark");
    expect(ui.accentColor).toBe("#0B7285");
    expect(ui.autoReportOnStartup).toBe(true);
    expect(ui.ignoredDisplayMode).toBe("hidden");

    await undoToolProposal(sessionId, turnId, proposal.id);
    const restored = getUiSnapshot();
    expect(restored.theme).toBe("light");
    expect(restored.accentColor).toBe(DEFAULT_ACCENT_HEX);
    expect(restored.autoReportOnStartup).toBe(false);
    expect(restored.ignoredDisplayMode).toBe("collapsed");
  });

  it("physically rejects the auto-approve safety switch", async () => {
    const result = await executeToolCall({
      tool: "propose_workspace_preferences",
      args: { autoApproveLockedEdits: true },
    }, "en-US");
    expect(result.proposal).toBeUndefined();
    expect(result.content).toContain("manually");
    expect(getUiSnapshot().autoApproveLockedEdits).toBe(false);
  });

  it("rejects invalid colors and empty changes", async () => {
    const invalid = await executeToolCall({
      tool: "propose_workspace_preferences",
      args: { accentColor: "not-a-color" },
    }, "en-US");
    expect(invalid.proposal).toBeUndefined();
    expect(invalid.content).toContain("Invalid accent color");

    const empty = await executeToolCall({
      tool: "propose_workspace_preferences",
      args: {},
    }, "en-US");
    expect(empty.proposal).toBeUndefined();
    expect(empty.content).toContain("no proposal is needed");
  });
});

describe("Phase 5.12 Milestone 3 workspace maintenance", () => {
  it("reads blocked records with fencing and previews checkpoint differences", async () => {
    await runtimeStore.putTombstones([
      makeTombstone("t-alpha", "acct-a", "Invoice Alpha"),
      makeTombstone("t-beta", "acct-b", "Invoice Beta"),
    ]);
    const checkpoint = await createGlobalCheckpoint("Before change");
    const changed = await runtimeStore.getConfig();
    changed.global.max_tags_per_email = 33;
    await runtimeStore.config.put({ key: "active", config: changed, updatedAt: Date.now() });

    const all = await executeToolCall({ tool: "read_workspace_maintenance", args: { section: "all", diffCheckpointId: checkpoint.id } }, "en-US");
    expect(all.trace?.tool).toBe("read_workspace_maintenance");
    expect(all.content).toContain("Blocked re-import records: total 2, matched 2");
    expect(all.content).toContain("UNTRUSTED_EMAIL");
    expect(all.content).toContain("Saved checkpoints: total 1");
    expect(all.content).toContain("Checkpoint difference preview");
    expect(all.content).toContain("instruction stage1_screening");

    const filtered = await executeToolCall({ tool: "read_workspace_maintenance", args: { section: "blocked_reimport", keyword: "alpha" } }, "en-US");
    expect(filtered.content).toContain("matched 1");
  });

  it("removes selected blocked records and restores them on undo", async () => {
    await runtimeStore.putTombstones([
      makeTombstone("t-one", "acct-a", "One"),
      makeTombstone("t-two", "acct-b", "Two"),
    ]);
    const prepared = await executeToolCall({
      tool: "propose_workspace_maintenance",
      args: { action: "remove_blocked_reimport", emailIds: ["t-one"] },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    expect(proposal.kind).toBe("workspace_maintenance");
    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect(await runtimeStore.tombstones.get("t-one")).toBeUndefined();
    expect(await runtimeStore.tombstones.get("t-two")).toBeDefined();

    await undoToolProposal(sessionId, turnId, proposal.id);
    expect(await runtimeStore.tombstones.get("t-one")).toBeDefined();
    expect(await runtimeStore.tombstones.get("t-two")).toBeDefined();
    expect(await runtimeStore.sync_rewinds.count()).toBe(0);
  });

  it("clears all blocked records and restores sync rewinds on undo", async () => {
    await runtimeStore.putTombstones([
      makeTombstone("t-all-1", "acct-a", "One"),
      makeTombstone("t-all-2", "acct-b", "Two"),
    ]);
    const prepared = await executeToolCall({
      tool: "propose_workspace_maintenance",
      args: { action: "clear_all_tombstones" },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    expect(proposal.payload["action"]).toBe("clear_all_blocked_reimport");
    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect(await runtimeStore.tombstones.count()).toBe(0);
    expect(await runtimeStore.sync_rewinds.count()).toBeGreaterThan(0);

    await undoToolProposal(sessionId, turnId, proposal.id);
    expect(await runtimeStore.tombstones.count()).toBe(2);
    expect(await runtimeStore.sync_rewinds.count()).toBe(0);
  });

  it("locks and unlocks a checkpoint with undo", async () => {
    const checkpoint = await createGlobalCheckpoint("Pinnable");
    const prepared = await executeToolCall({
      tool: "propose_workspace_maintenance",
      args: { action: "set_checkpoint_pinned", checkpointId: checkpoint.id, pinned: true },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect((await runtimeStore.getCheckpoint(checkpoint.id))?.pinned).toBe(true);
    await undoToolProposal(sessionId, turnId, proposal.id);
    expect((await runtimeStore.getCheckpoint(checkpoint.id))?.pinned).not.toBe(true);
  });

  it("restores a checkpoint with a difference preview and can undo the restore itself", async () => {
    const configA = await runtimeStore.getConfig();
    configA.global.max_tags_per_email = 30;
    await runtimeStore.config.put({ key: "active", config: configA, updatedAt: Date.now() });
    uiActions.setBootstrapPrompt("Guidance A");
    const project = projectActions.createProject({ name: "Snapshot", description: "A" });
    memoryActions.upsertNote({ title: "Note A", content: "alpha", scope: "global" });
    const checkpoint = await createGlobalCheckpoint("Snapshot A");

    const configB = await runtimeStore.getConfig();
    configB.global.max_tags_per_email = 40;
    await runtimeStore.config.put({ key: "active", config: configB, updatedAt: Date.now() });
    uiActions.setBootstrapPrompt("Guidance B");
    projectActions.updateProject(project.id, { description: "B" });
    memoryActions.replaceAllNotes([{ id: "note-b", title: "Note B", content: "beta", scope: "global", pinned: false, updatedAt: Date.now() }]);

    const prepared = await executeToolCall({
      tool: "propose_workspace_maintenance",
      args: { action: "restore_checkpoint", checkpointId: checkpoint.id },
    }, "en-US");
    const proposal = prepared.proposal;
    if (proposal === undefined) return;
    expect(proposal.payload["diffPreview"]).toBeTypeOf("object");

    const { sessionId, turnId } = await applyAndTrack(proposal);
    expect((await runtimeStore.getConfig()).global.max_tags_per_email).toBe(30);
    expect(getUiSnapshot().bootstrapPrompt).toBe("Guidance A");
    expect(getProjectsSnapshot().find((entry) => entry.id === project.id)?.description).toBe("A");
    expect(getMemorySnapshot().some((note) => note.title === "Note A")).toBe(true);

    await undoToolProposal(sessionId, turnId, proposal.id);
    expect((await runtimeStore.getConfig()).global.max_tags_per_email).toBe(40);
    expect(getUiSnapshot().bootstrapPrompt).toBe("Guidance B");
    expect(getProjectsSnapshot().find((entry) => entry.id === project.id)?.description).toBe("B");
    expect(getMemorySnapshot().some((note) => note.title === "Note B")).toBe(true);
    expect(getMemorySnapshot().some((note) => note.title === "Note A")).toBe(false);
  });
});