import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  MAX_AI_TAGS_PER_RUN,
  MAX_TAGS_PER_EMAIL,
  MockAdapter,
  createCoreEngine,
  createDefaultConfig,
  sanitizeAiGeneratedTags,
  type CoreEngineAPI,
  type ExtractedItem,
  type GlobalCheckpointRecord,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import { DataRepairSection } from "../src/ui/components/DataRepairSection";
import { ConfigCheckpointsSection } from "../src/ui/components/ConfigCheckpointsSection";
import {
  canUndoLastUiDataRepair,
  captureUiDataRepairSnapshot,
  planDataRepairCandidates,
  resetDataRepairState,
  runDataRepairJob,
  stopDataRepairJob,
  undoLastUiDataRepair,
} from "../src/ui/services/dataRepairEngine";
import {
  CHAT_DELTA_EMAIL_CHUNK_SIZE,
  previewChatRollback,
  recordChatTurnDelta,
  rollbackChatToBeforeTurn,
} from "../src/ui/services/chatDeltaService";
import { getOverridesSnapshot, getEmailOverride, replaceAllOverrides, saveEmailOverride, unlockEmailOverride } from "../src/ui/state/manualOverrideStore";
import { chatActions, findSession, getChatSnapshot, type ChatTurn } from "../src/ui/state/chatStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { projectActions } from "../src/ui/state/projectStore";
import { uiActions } from "../src/ui/state/uiStore";
import { replaceAccountAiMinDates } from "../src/ui/services/runtimeSupport";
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

interface View {
  container: HTMLDivElement;
  root: Root;
}

const views: View[] = [];
let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`Phase56Milestone1-${dbCounter}`);
  openStores.push(store);
  return store;
}

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(() => resolve(), 20));
    });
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

function makeEmail(id: string, cleanMarkdown = `${id}_BODY`): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox",
    subject: id, sender: "sender@example.test", receivedAt: Date.now() - 1_000,
    cleanMarkdown, rawPlainText: cleanMarkdown, linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "tier2_done", syncBatchId: "batch", isIgnored: false,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "batch", receivedAt: Date.now() - 1_000,
    title: `T-${emailId}`, summary: `S-${emailId}`, reason: "", importanceScore: 8,
    deadline: null, actionUrl: null, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
    ...overrides,
  };
}

function makeTurn(id: string, role: "user" | "assistant", content: string): ChatTurn {
  return { id, role, content, createdAt: Date.now() };
}

function readTags(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === "string") : [];
}

function fakeEngine(handler: (ids: readonly string[]) => Promise<void>): CoreEngineAPI {
  return {
    syncNew: async () => ({ batchId: "sync", processedCount: 0, failedCount: 0 }),
    rerunAI: async (ids) => {
      await handler(ids);
      return { batchId: "rerun", processedCount: ids.length, failedCount: 0 };
    },
    setIgnored: async () => undefined,
    generateReport: async () => { throw new Error("not used"); },
    exportData: async () => ({ filename: "x", mimeType: "text/markdown", content: "", recordCount: 0 }),
    applyPatch: async () => ({ appliedCount: 0, snapshotId: 1, newConfig: createDefaultConfig() }),
  };
}

async function resetRuntime(): Promise<void> {
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    runtimeStore.emails.clear(),
    runtimeStore.items.clear(),
    runtimeStore.reports.clear(),
    runtimeStore.config.clear(),
    runtimeStore.config_history.clear(),
    runtimeStore.named_keys.clear(),
    runtimeStore.named_secrets.clear(),
    runtimeStore.slot_bindings.clear(),
    runtimeStore.secrets.clear(),
    runtimeStore.tombstones.clear(),
    runtimeStore.sync_rewinds.clear(),
    runtimeStore.prompt_policies.clear(),
    runtimeStore.checkpoints.clear(),
    runtimeStore.chat_deltas.clear(),
    runtimeStore.chat_delta_chunks.clear(),
  ]);
  await runtimeStore.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
  replaceAllOverrides({});
  memoryActions.replaceAllNotes([]);
  projectActions.replaceAllProjects([]);
  replaceAccountAiMinDates({});
  uiActions.setBootstrapPrompt("");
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

describe("Phase 5.6 unbounded chunked chat deltas", () => {
  it("streams 2,500 email snapshots in 200-row chunks and rolls back every record", async () => {
    const store = makeStore();
    const total = 2_500;
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    for (let index = 0; index < total; index += 1) {
      const id = `m${index}`;
      emails.push(makeEmail(id, `${id}_BODY_TEXT`));
      items.push(makeItem(`item_${index}`, id));
    }
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    const overrideIds: string[] = [];
    for (let index = 0; index < total; index += 100) {
      const id = `m${index}`;
      overrideIds.push(id);
      saveEmailOverride({ emailId: id, user_locked: true, extraTags: [`manual-${index}`], updatedAt: 1 });
    }
    expect(overrideIds.length).toBe(25);

    const session = chatActions.createSession("phase56-scale");
    chatActions.appendTurn(session.id, makeTurn("u1", "user", "scale turn"));
    chatActions.appendTurn(session.id, makeTurn("a1", "assistant", "ok"));

    const delta = await recordChatTurnDelta({
      sessionId: session.id,
      turnId: "u1",
      label: "scale round",
      affectedEmailIds: emails.map((email) => email.id),
      targetStore: store,
    });
    expect(delta).not.toBeNull();
    if (delta === null) return;
    expect(delta.chunkedEmails).toBe(true);
    expect(delta.affectedEmails).toBeUndefined();
    expect(delta.affectedEmailCount).toBe(total);
    expect(JSON.stringify(delta).length).toBeLessThan(4096);

    const chunks = await store.listChatDeltaChunks(delta.id);
    expect(chunks.length).toBe(Math.ceil(total / CHAT_DELTA_EMAIL_CHUNK_SIZE));
    expect(chunks.every((chunk) => chunk.emails.length <= CHAT_DELTA_EMAIL_CHUNK_SIZE)).toBe(true);
    let chunkedEmails = 0;
    for (const chunk of chunks) {
      chunkedEmails += chunk.emails.length;
      const serialized = JSON.stringify(chunk);
      expect(serialized).not.toContain("BODY_TEXT");
      expect(serialized).not.toContain("cleanMarkdown");
      expect(serialized).not.toContain("rawPlainText");
    }
    expect(chunkedEmails).toBe(total);

    const preview = await previewChatRollback(session.id, "u1", store);
    expect(preview.affectedEmailCount).toBe(total);
    expect(preview.deltaCount).toBe(1);

    const changedItems: ExtractedItem[] = [];
    for (let index = 0; index < total; index += 1) {
      changedItems.push(makeItem(`item_${index}`, `m${index}`, { title: `CHANGED_${index}` }));
    }
    await store.items.bulkPut(changedItems);
    const first = await store.emails.get("m0");
    if (first !== undefined) await store.emails.put({ ...first, status: "tier1_done", errorCode: "boom" });
    for (const emailId of overrideIds) unlockEmailOverride(emailId);
    expect(getEmailOverride("m0")).toBeUndefined();

    const result = await rollbackChatToBeforeTurn(session.id, "u1", store);
    expect(result).toEqual({ removedTurns: 2, revertedDeltas: 1, restoredEmails: total });

    const restoredItems = await store.items.toArray();
    const byEmail = new Map(restoredItems.map((item) => [item.emailId, item.title] as const));
    let mismatched = 0;
    for (let index = 0; index < total; index += 1) {
      if (byEmail.get(`m${index}`) !== `T-m${index}`) mismatched += 1;
    }
    expect(mismatched).toBe(0);
    const restoredFirst = await store.emails.get("m0");
    expect(restoredFirst?.status).toBe("tier2_done");
    expect(restoredFirst?.errorCode).toBeUndefined();
    for (const emailId of overrideIds) {
      const override = getEmailOverride(emailId);
      expect(override?.user_locked).toBe(true);
      expect(override?.extraTags).toEqual([`manual-${Number(emailId.slice(1))}`]);
    }
    expect(await store.chat_delta_chunks.where("deltaId").equals(delta.id).count()).toBe(0);
    expect(await store.listSessionChatDeltas(session.id)).toHaveLength(0);
  }, 240_000);
});

describe("Phase 5.6 data repair overwrite lock switch", () => {
  async function seedLockedRepair(): Promise<{ lockedId: string; normalId: string }> {
    const lockedId = "repair-locked";
    const normalId = "repair-normal";
    await runtimeStore.emails.bulkPut([
      makeEmail(lockedId, "LOCKED_BODY"),
      makeEmail(normalId, "NORMAL_BODY"),
    ]);
    await runtimeStore.items.bulkPut([
      makeItem("repair-locked-item", lockedId, { summary: "old locked", ext: { user_locked: true, extra_tags: ["keep"] } }),
      makeItem("repair-normal-item", normalId, { summary: "old normal" }),
    ]);
    saveEmailOverride({ emailId: lockedId, user_locked: true, extraTags: ["manual"], updatedAt: 1 });
    return { lockedId, normalId };
  }

  function repairingEngine(): CoreEngineAPI {
    return fakeEngine(async (ids) => {
      for (const id of ids) {
        await runtimeStore.saveEmailItems(id, [makeItem(`${id}::repaired`, id, { title: "Repaired", summary: "Repaired summary" })]);
        const email = await runtimeStore.emails.get(id);
        if (email !== undefined) await runtimeStore.emails.put({ ...email, status: "tier2_done", errorCode: undefined, errorMsg: undefined });
      }
    });
  }

  it("skips manual locks by default, repairs and unlocks them when overwrite is enabled, and the UI undo restores both", async () => {
    const { lockedId, normalId } = await seedLockedRepair();

    const defaultPlan = await planDataRepairCandidates({ range: "all" });
    expect(defaultPlan.candidates.map((email) => email.id)).toEqual([normalId]);
    expect(defaultPlan.excludedLockedCount).toBe(1);
    expect(defaultPlan.includedLockedCount).toBe(0);

    const overwritePlan = await planDataRepairCandidates({ range: "all", overwriteManualLocks: true });
    expect(overwritePlan.candidates.map((email) => email.id).sort()).toEqual([lockedId, normalId].sort());
    expect(overwritePlan.excludedLockedCount).toBe(0);
    expect(overwritePlan.includedLockedCount).toBe(1);

    await captureUiDataRepairSnapshot([lockedId, normalId]);
    expect(await canUndoLastUiDataRepair()).toBe(true);

    const progress = await runDataRepairJob({
      mode: "full_reclean",
      scope: { range: "all", overwriteManualLocks: true },
      engine: repairingEngine(),
      locale: "en-US",
    });
    expect(progress.repairedCount).toBe(2);
    expect(progress.failedCount).toBe(0);

    const repairedLocked = await runtimeStore.items.where("emailId").equals(lockedId).toArray();
    expect(repairedLocked[0]?.title).toBe("Repaired");
    expect("user_locked" in (repairedLocked[0]?.ext ?? {})).toBe(false);
    expect(getEmailOverride(lockedId)).toBeUndefined();

    const emails = await runtimeStore.emails.toArray();
    const items = await runtimeStore.items.toArray();
    const config = await runtimeStore.getConfig("en-US");
    const view = await render(
      <DataRepairSection locale="en-US" emails={emails} items={items} rules={config.rules} />,
    );
    const undo = byTestId<HTMLButtonElement>(view.container, "data-repair-undo-btn");
    expect(undo).not.toBeNull();
    act(() => { undo?.click(); });
    await flush(12);

    const restoredLocked = await runtimeStore.items.where("emailId").equals(lockedId).toArray();
    expect(restoredLocked[0]?.summary).toBe("old locked");
    expect(restoredLocked[0]?.ext["user_locked"]).toBe(true);
    expect(getEmailOverride(lockedId)?.user_locked).toBe(true);
    expect(getEmailOverride(lockedId)?.extraTags).toEqual(["manual"]);
    const restoredNormal = await runtimeStore.items.where("emailId").equals(normalId).toArray();
    expect(restoredNormal[0]?.summary).toBe("old normal");
    expect(await canUndoLastUiDataRepair()).toBe(false);
  }, 120_000);

  it("restores extraction items and the manual lock through the shared chat rollback path", async () => {
    const store = makeStore();
    const emailId = "copilot-lock";
    await store.emails.put(makeEmail(emailId));
    await store.items.put(makeItem("copilot-lock-item", emailId, { summary: "before repair", ext: { user_locked: true } }));
    saveEmailOverride({ emailId, user_locked: true, extraTags: ["copilot-manual"], updatedAt: 1 });

    const session = chatActions.createSession("phase56-copilot");
    chatActions.appendTurn(session.id, makeTurn("cu", "user", "repair with overwrite"));
    chatActions.appendTurn(session.id, makeTurn("ca", "assistant", "prepared"));

    const delta = await recordChatTurnDelta({
      sessionId: session.id,
      turnId: "cu",
      label: "Apply data repair",
      affectedEmailIds: [emailId],
      targetStore: store,
    });
    expect(delta?.chunkedEmails).toBe(true);
    expect(delta?.affectedEmailCount).toBe(1);

    await store.saveEmailItems(emailId, [makeItem("copilot-lock-item", emailId, { summary: "after repair" })]);
    unlockEmailOverride(emailId);
    expect(getEmailOverride(emailId)).toBeUndefined();

    const result = await rollbackChatToBeforeTurn(session.id, "cu", store);
    expect(result).toEqual({ removedTurns: 2, revertedDeltas: 1, restoredEmails: 1 });
    expect((await store.items.where("emailId").equals(emailId).toArray())[0]?.summary).toBe("before repair");
    expect(getEmailOverride(emailId)?.user_locked).toBe(true);
    expect(getEmailOverride(emailId)?.extraTags).toEqual(["copilot-manual"]);
    expect(findSession(session.id)?.turns).toHaveLength(0);
    expect(await store.chat_delta_chunks.count()).toBe(0);
  }, 60_000);
});

describe("Phase 5.6 pinned global configuration checkpoints", () => {
  async function checkpointRecord(
    store: CleverInboxStore,
    id: string,
    note: string,
    createdAt: number,
    pinned: boolean,
  ): Promise<GlobalCheckpointRecord> {
    const prompts = await store.listPromptPolicies();
    const rulesConfig = await store.getConfig("en-US");
    return {
      id,
      createdAt,
      note,
      prompts,
      bootstrapPrompt: "",
      rulesConfig,
      memoriesJson: "[]",
      projectsJson: "[]",
      accountAiMinDates: {},
      ...(pinned ? { pinned: true } : {}),
    };
  }

  it("never auto-evicts pinned checkpoints while capping unpinned ones at fifty", async () => {
    const store = makeStore();
    const pinnedIds = ["pin-a", "pin-b", "pin-c"];
    for (let index = 0; index < pinnedIds.length; index += 1) {
      const id = pinnedIds[index] ?? `pin-${index}`;
      await store.putCheckpoint(await checkpointRecord(store, id, id, index + 1, true));
    }
    for (let index = 0; index < 55; index += 1) {
      const id = `free-${index}`;
      await store.putCheckpoint(await checkpointRecord(store, id, id, 100 + index, false));
    }
    const rows = await store.listCheckpoints();
    const pinnedRows = rows.filter((row) => row.pinned === true);
    const unpinnedRows = rows.filter((row) => row.pinned !== true);
    expect(rows).toHaveLength(53);
    expect(pinnedRows.map((row) => row.id).sort()).toEqual([...pinnedIds].sort());
    expect(unpinnedRows).toHaveLength(50);
    const unpinnedDates = unpinnedRows.map((row) => row.createdAt).sort((a, b) => a - b);
    expect(unpinnedDates[0]).toBe(105);
    expect(unpinnedDates[unpinnedDates.length - 1]).toBe(154);
    expect(await store.getCheckpoint("free-0")).toBeUndefined();
    expect(await store.getCheckpoint("free-4")).toBeUndefined();
    expect(await store.getCheckpoint("free-5")).toBeDefined();
  }, 60_000);

  it("pins and unpins from the settings panel and requires confirmation to delete a pinned checkpoint", async () => {
    const pinned = await checkpointRecord(runtimeStore, "ckpt_pinned", "Pinned checkpoint", 300, true);
    const unpinned = await checkpointRecord(runtimeStore, "ckpt_free", "Free checkpoint", 200, false);
    await runtimeStore.putCheckpoint(pinned);
    await runtimeStore.putCheckpoint(unpinned);

    const view = await render(<ConfigCheckpointsSection locale="en-US" />);
    const rowByText = (text: string): HTMLLIElement | null => {
      const rows = Array.from(view.container.querySelectorAll("li"));
      return rows.find((row) => row.textContent?.includes(text)) ?? null;
    };

    const freeRow = rowByText("Free checkpoint");
    expect(freeRow).not.toBeNull();
    const freePin = freeRow === null ? null : freeRow.querySelector<HTMLButtonElement>('[data-testid="checkpoint-pin-btn"]');
    expect(freePin?.getAttribute("aria-pressed")).toBe("false");
    act(() => { freePin?.click(); });
    await flush(8);
    expect((await runtimeStore.getCheckpoint("ckpt_free"))?.pinned).toBe(true);

    const refreshedFree = rowByText("Free checkpoint");
    const freePinAgain = refreshedFree === null ? null : refreshedFree.querySelector<HTMLButtonElement>('[data-testid="checkpoint-pin-btn"]');
    act(() => { freePinAgain?.click(); });
    await flush(8);
    expect((await runtimeStore.getCheckpoint("ckpt_free"))?.pinned).toBe(false);

    const freeDelete = rowByText("Free checkpoint")?.querySelector<HTMLButtonElement>('[data-testid="checkpoint-delete-btn"]');
    act(() => { freeDelete?.click(); });
    await flush(8);
    expect(await runtimeStore.getCheckpoint("ckpt_free")).toBeUndefined();
    expect(byTestId(view.container, "checkpoint-delete-confirm-panel")).toBeNull();

    const pinnedRow = rowByText("Pinned checkpoint");
    const pinnedDelete = pinnedRow?.querySelector<HTMLButtonElement>('[data-testid="checkpoint-delete-btn"]');
    act(() => { pinnedDelete?.click(); });
    await flush(6);
    expect(await runtimeStore.getCheckpoint("ckpt_pinned")).toBeDefined();
    const confirmPanel = byTestId<HTMLElement>(view.container, "checkpoint-delete-confirm-panel");
    expect(confirmPanel).not.toBeNull();

    act(() => { byTestId<HTMLButtonElement>(view.container, "checkpoint-delete-confirm-btn")?.click(); });
    await flush(8);
    expect(await runtimeStore.getCheckpoint("ckpt_pinned")).toBeUndefined();
    expect(await runtimeStore.listCheckpoints()).toHaveLength(0);
  }, 60_000);
});

describe("Phase 5.6 dual-layer tag guardrails", () => {
  it("caps AI-generated tags at ten per run and manual overrides at the configured total", () => {
    const aiTags = Array.from({ length: 16 }, (_unused, index) => `AI Tag ${index}`);
    expect(sanitizeAiGeneratedTags(aiTags)).toHaveLength(MAX_AI_TAGS_PER_RUN);

    const withRule = sanitizeAiGeneratedTags(aiTags, { reservedKeys: ["rule_alpha"] });
    expect(withRule).toHaveLength(MAX_AI_TAGS_PER_RUN);
    expect(withRule).not.toContain("rule_alpha");

    expect(MAX_TAGS_PER_EMAIL).toBe(25);
  });

  it("keeps the runner within the per-run AI cap across multiple atomic events", async () => {
    const store = makeStore();
    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "tier1-model" });
    await store.saveSecret({ slot: "tier2", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "tier2-model" });
    await store.emails.put({ ...makeEmail("ai-cap-email"), status: "fetched" });

    let tier2Calls = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      const raw = typeof init?.body === "string" ? init.body : "";
      let content = "OK";
      try {
        const parsed: unknown = JSON.parse(raw);
        if (typeof parsed === "object" && parsed !== null && Array.isArray((parsed as { messages?: unknown }).messages)) {
          let system = "";
          for (const message of (parsed as { messages: unknown[] }).messages) {
            if (typeof message !== "object" || message === null) continue;
            const record = message as { role?: unknown; content?: unknown };
            if (record.role === "system" && typeof record.content === "string") system = record.content;
          }
          if (system.includes("Tier 1 catalog router")) {
            content = JSON.stringify({
              is_pure_spam: false,
              atomic_events: [
                { temp_title: "First", excerpt: "First", importance_score: 9, matched_rule_id: null, link_keys: [] },
                { temp_title: "Second", excerpt: "Second", importance_score: 8, matched_rule_id: null, link_keys: [] },
              ],
            });
          } else if (system.includes("Tier 2 field extractor")) {
            tier2Calls += 1;
            const a = ["A0", "A1", "A2", "A3", "A4", "A5", "A6", "A7"];
            const b = ["B0", "B1", "B2", "B3", "B4", "B5", "B6", "B7"];
            content = [
              JSON.stringify({ i: 0, title: "Item", summary: "Item summary", reason: "r", deadline: null, action_url: null, fields: {}, tags: a }),
              JSON.stringify({ i: 1, title: "Item", summary: "Item summary", reason: "r", deadline: null, action_url: null, fields: {}, tags: b }),
            ].join("\n");
          }
        }
      } catch {
        content = "OK";
      }
      return { status: 200, ok: true, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) } as Response;
    };

    const engine = createCoreEngine({
      store,
      adapter: new MockAdapter([]),
      initialLocale: "en-US",
      llmOptions: { fetchImpl },
    });
    await engine.rerunAI(["ai-cap-email"]);

    const items = await store.items.where("emailId").equals("ai-cap-email").toArray();
    expect(items).toHaveLength(2);
    const totalTags = items.reduce((sum, item) => sum + readTags(item.ext["extra_tags"]).length, 0);
    expect(totalTags).toBe(MAX_AI_TAGS_PER_RUN);
  }, 60_000);

  it("honors the configured per-message tag budget in storage and manual overrides", async () => {
    const store = makeStore();
    const base = createDefaultConfig({ uiLocale: "en-US" });
    const tuned: RulesConfig = {
      ...base,
      global: { ...base.global, max_tags_per_email: 12 },
    };
    await store.config.put({ key: "active", config: tuned, updatedAt: Date.now() });

    const items: ExtractedItem[] = [0, 1, 2].map((index) => makeItem(
      `tag-item-${index}`,
      "tag-email",
      { ext: { extra_tags: Array.from({ length: 20 }, (_unused, tagIndex) => `Tag ${index}-${tagIndex}`) } },
    ));
    await store.saveEmailItems("tag-email", items);
    const loaded = await store.items.where("emailId").equals("tag-email").toArray();
    const storedTags = loaded.reduce((sum, item) => sum + readTags(item.ext["extra_tags"]).length, 0);
    expect(storedTags).toBeLessThanOrEqual(12);

    saveEmailOverride({
      emailId: "override-email",
      user_locked: true,
      ruleId: "rule_reserved",
      extraTags: Array.from({ length: 40 }, (_unused, index) => `Manual ${index}`),
      updatedAt: 1,
    });
    expect((getEmailOverride("override-email")?.extraTags ?? []).length).toBeLessThanOrEqual(MAX_TAGS_PER_EMAIL - 1);
    void getOverridesSnapshot();
  });
});
