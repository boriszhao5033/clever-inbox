import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  createDefaultConfig,
  type ExtractedItem,
  type Rule,
  type RulesConfig,
  type StoredEmail,
} from "../src/index";
import {
  createGlobalCheckpoint,
  deleteGlobalCheckpoint,
  listGlobalCheckpoints,
  previewCheckpointDiff,
  restoreGlobalCheckpoint,
} from "../src/ui/services/checkpointService";
import {
  previewChatRollback,
  recordChatTurnDelta,
  rollbackChatToBeforeTurn,
} from "../src/ui/services/chatDeltaService";
import {
  CHAT_STORAGE_KEY,
  chatActions,
  findSession,
  getChatSnapshot,
  type ChatTurn,
} from "../src/ui/state/chatStore";
import { getMemorySnapshot, memoryActions } from "../src/ui/state/memoryStore";
import { getProjectsSnapshot, projectActions } from "../src/ui/state/projectStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";
import { getAccountAiMinDates, replaceAccountAiMinDates } from "../src/ui/services/runtimeSupport";

if (typeof localStorage === "undefined") {
  const data = new Map<string, string>();
  const fakeStorage = {
    getItem: (key: string): string | null => data.get(key) ?? null,
    setItem: (key: string, value: string): void => { data.set(key, String(value)); },
    removeItem: (key: string): void => { data.delete(key); },
    clear: (): void => { data.clear(); },
    key: (index: number): string | null => Array.from(data.keys())[index] ?? null,
    get length(): number { return data.size; },
  };
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: fakeStorage });
}

let dbCounter = 0;
const openStores: CleverInboxStore[] = [];

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore(`CleverInboxPhase55Rollback-${dbCounter}`);
  openStores.push(store);
  return store;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function makeEmail(id: string, cleanMarkdown = "body"): StoredEmail {
  return {
    id, accountId: "acc", accountName: "Acc", folderName: "Inbox",
    subject: id, sender: "sender@example.com", receivedAt: 1,
    cleanMarkdown, rawPlainText: cleanMarkdown, linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal",
    status: "tier2_done", syncBatchId: "b", isIgnored: false,
  };
}

function makeItem(id: string, emailId: string, title: string): ExtractedItem {
  return {
    id, emailId, ruleId: null, syncBatchId: "b", receivedAt: 1, title,
    summary: "", reason: "", importanceScore: 5, fields: {}, verifyMap: {},
    isIgnored: false, ext: {},
  };
}

function makeTurn(id: string, role: "user" | "assistant", content: string): ChatTurn {
  return { id, role, content, createdAt: Date.now() };
}

function appendTurns(sessionId: string, entries: readonly ChatTurn[]): void {
  for (const turn of entries) chatActions.appendTurn(sessionId, turn);
}

async function itemTitles(store: CleverInboxStore, emailId: string): Promise<string[]> {
  const items = await store.items.where("emailId").equals(emailId).toArray();
  return items.map((item) => item.title).sort();
}

function makeRule(id: string, name: string): Rule {
  return {
    id, name, enabled: true, override_spam: false, priority: "high",
    match_hint: "hint", display_mode: "alert_card", custom_fields: [],
  };
}

beforeEach(() => {
  memoryActions.replaceAllNotes([]);
  projectActions.replaceAllProjects([]);
  replaceAccountAiMinDates({});
  uiActions.setBootstrapPrompt("");
  for (const session of [...getChatSnapshot().sessions]) chatActions.deleteSession(session.id);
});

afterEach(async () => {
  for (const store of openStores.splice(0)) await store.delete();
});

describe("Phase 5.5 global configuration checkpoints", () => {
  it("creates, lists in reverse chronological order and deletes checkpoints", async () => {
    const store = makeStore();
    const first = await createGlobalCheckpoint("first snapshot", store);
    await delay(5);
    const second = await createGlobalCheckpoint("second snapshot", store);
    await delay(5);
    const third = await createGlobalCheckpoint("", store);

    expect(first.id.startsWith("ckpt_")).toBe(true);
    expect(third.note.length).toBeGreaterThan(0);

    const listed = await listGlobalCheckpoints(store);
    expect(listed.map((entry) => entry.id)).toEqual([third.id, second.id, first.id]);

    await deleteGlobalCheckpoint(second.id, store);
    const remaining = await listGlobalCheckpoints(store);
    expect(remaining.map((entry) => entry.id)).toEqual([third.id, first.id]);
    expect(await store.getCheckpoint(second.id)).toBeUndefined();
  });

  it("previews every tracked change and restores them atomically", async () => {
    const store = makeStore();
    await store.savePromptPolicy("stage1_screening", "STAGE1_LINE_A", "manual");
    await store.savePromptPolicy("stage2_extraction", "STAGE2_LINE_A", "manual");
    await store.savePromptPolicy("stage3_briefing", "STAGE3_LINE_A", "manual");

    const ruleA = makeRule("rule_a", "Rule A");
    const ruleB = makeRule("rule_b", "Rule B");
    const checkpointConfig: RulesConfig = {
      ...createDefaultConfig({ uiLocale: "en-US" }),
      rules: [ruleA, ruleB],
    };
    await store.saveConfigWithSnapshot(checkpointConfig, "seed rules");

    memoryActions.replaceAllNotes([
      { id: "m0", title: "M0", content: "M0", scope: "global", pinned: false, updatedAt: 1 },
    ]);
    projectActions.replaceAllProjects([
      {
        id: "p0", name: "P0", description: "", linkedRuleIds: [], keywordFilters: [],
        includedEmailIds: [], excludedEmailIds: [], columns: [], rows: [], sortBy: null, updatedAt: 1,
      },
    ]);
    replaceAccountAiMinDates({ acc1: "2026-05-01" });
    uiActions.setBootstrapPrompt("BOOTSTRAP_A");

    const ckpt = await createGlobalCheckpoint("baseline", store);

    await store.savePromptPolicy("stage1_screening", "STAGE1_LINE_A\nSTAGE1_LINE_B", "manual");
    await store.savePromptPolicy("stage3_briefing", "STAGE3_CHANGED", "manual");
    const ruleAModified: Rule = { ...ruleA, priority: "low" };
    const ruleC = makeRule("rule_c", "Rule C");
    const changedConfig: RulesConfig = {
      ...checkpointConfig,
      global: { ...checkpointConfig.global, user_context: "changed context" },
      rules: [ruleAModified, ruleC],
    };
    await store.saveConfigWithSnapshot(changedConfig, "mutate");
    memoryActions.upsertNote({ id: "m1", title: "M1", content: "M1", scope: "global" });
    projectActions.createProject("P1");
    replaceAccountAiMinDates({ acc1: "2026-06-01", acc2: "2026-07-01" });
    uiActions.setBootstrapPrompt("BOOTSTRAP_B");

    const preview = await previewCheckpointDiff(ckpt.id, store);
    expect(preview.hasAnyChange).toBe(true);
    expect(preview.prompts.stage1_screening.changed).toBe(true);
    expect(preview.prompts.stage1_screening.addedLines + preview.prompts.stage1_screening.removedLines).toBeGreaterThan(0);
    expect(preview.prompts.stage2_extraction.changed).toBe(false);
    expect(preview.prompts.stage3_briefing.changed).toBe(true);
    expect(preview.bootstrapPromptChanged).toBe(true);
    expect(preview.rulesAdded).toEqual(["Rule B"]);
    expect(preview.rulesRemoved).toEqual(["Rule C"]);
    expect(preview.rulesModified).toEqual(["Rule A"]);
    expect(preview.globalPrefsChangedKeys).toContain("user_context");
    expect(preview.memoriesChanged).toBe(true);
    expect(preview.memoriesCountTarget).toBe(1);
    expect(preview.projectsChanged).toBe(true);
    expect(preview.projectsCountTarget).toBe(1);
    expect(preview.accountDatesChanged).toBe(true);

    const restored = await restoreGlobalCheckpoint(ckpt.id, store);
    expect(restored.id).toBe(ckpt.id);

    const policies = await store.listPromptPolicies();
    expect(policies.stage1_screening.directive).toBe("STAGE1_LINE_A");
    expect(policies.stage1_screening.source).toBe("rollback");
    expect(policies.stage1_screening.version).toBeGreaterThan(ckpt.prompts.stage1_screening.version);
    expect(policies.stage2_extraction.directive).toBe("STAGE2_LINE_A");
    expect(policies.stage3_briefing.directive).toBe("STAGE3_LINE_A");

    const restoredConfig = await store.getConfig();
    expect(restoredConfig.global.user_context).toBe(checkpointConfig.global.user_context);
    expect(restoredConfig.rules.map((rule) => rule.id)).toEqual(["rule_a", "rule_b"]);
    expect(getMemorySnapshot().map((note) => note.id)).toEqual(["m0"]);
    expect(getProjectsSnapshot().map((project) => project.id)).toEqual(["p0"]);
    expect(getAccountAiMinDates()).toEqual({ acc1: "2026-05-01" });
    expect(getUiSnapshot().bootstrapPrompt).toBe("BOOTSTRAP_A");
  });
});

describe("Phase 5.5 chat-node LIFO incremental rollback", () => {
  it("rolls back partial and cross-node mutations in strict reverse order", async () => {
    const store = makeStore();
    await store.savePromptPolicy("stage1_screening", "PROMPT_A", "manual");
    await store.savePromptPolicy("stage2_extraction", "PROMPT_X", "manual");
    memoryActions.replaceAllNotes([
      { id: "m0", title: "M0", content: "M0", scope: "global", pinned: false, updatedAt: 1 },
    ]);
    await store.emails.put(makeEmail("e1"));
    await store.emails.put(makeEmail("e2"));
    await store.saveEmailItems("e1", [makeItem("i1", "e1", "I0")]);
    await store.saveEmailItems("e2", [makeItem("i2", "e2", "J0")]);

    const session = chatActions.createSession("lifo");

    appendTurns(session.id, [makeTurn("u1", "user", "round 1"), makeTurn("a1", "assistant", "ok 1")]);
    const delta1 = await recordChatTurnDelta({
      sessionId: session.id, turnId: "u1", label: "round1",
      capturePrompts: ["stage1_screening"], affectedEmailIds: ["e1"], targetStore: store,
    });
    expect(delta1).not.toBeNull();
    await store.savePromptPolicy("stage1_screening", "PROMPT_B", "manual");
    await store.saveEmailItems("e1", [makeItem("i1", "e1", "I1")]);

    appendTurns(session.id, [makeTurn("u2", "user", "round 2"), makeTurn("a2", "assistant", "ok 2")]);
    await recordChatTurnDelta({
      sessionId: session.id, turnId: "u2", label: "round2",
      capturePrompts: ["stage1_screening", "stage2_extraction"], captureMemories: true,
      affectedEmailIds: ["e1", "e2"], targetStore: store,
    });
    await store.savePromptPolicy("stage1_screening", "PROMPT_C", "manual");
    await store.savePromptPolicy("stage2_extraction", "PROMPT_Y", "manual");
    memoryActions.upsertNote({ id: "m0", title: "M1", content: "M1", scope: "global" });
    await store.saveEmailItems("e1", [makeItem("i1", "e1", "I2")]);
    await store.saveEmailItems("e2", [makeItem("i2", "e2", "J1")]);

    appendTurns(session.id, [makeTurn("u3", "user", "round 3"), makeTurn("a3", "assistant", "ok 3")]);
    await recordChatTurnDelta({
      sessionId: session.id, turnId: "u3", label: "round3",
      captureRulesConfig: true, captureProjects: true, targetStore: store,
    });
    const base = await store.getConfig();
    await store.saveConfigWithSnapshot({ ...base, rules: [...base.rules, makeRule("r1", "R1")] }, "add R1");
    projectActions.createProject("P1");

    const partial = await previewChatRollback(session.id, "u3", store);
    expect(partial).toEqual({
      canRollback: true, cutIndex: 4, removedTurnCount: 2, deltaCount: 1,
      labels: ["round3"], affectedEmailCount: 0,
    });
    const partialResult = await rollbackChatToBeforeTurn(session.id, "u3", store);
    expect(partialResult).toEqual({ removedTurns: 2, revertedDeltas: 1, restoredEmails: 0 });

    const afterPartial = await store.listPromptPolicies();
    expect(afterPartial.stage1_screening.directive).toBe("PROMPT_C");
    expect(afterPartial.stage2_extraction.directive).toBe("PROMPT_Y");
    expect(getMemorySnapshot().map((note) => note.content)).toEqual(["M1"]);
    expect(await itemTitles(store, "e1")).toEqual(["I2"]);
    expect(await itemTitles(store, "e2")).toEqual(["J1"]);
    expect((await store.getConfig()).rules.some((rule) => rule.id === "r1")).toBe(false);
    expect(getProjectsSnapshot().some((project) => project.name === "P1")).toBe(false);
    expect(findSession(session.id)?.turns.map((turn) => turn.id)).toEqual(["u1", "a1", "u2", "a2"]);

    const cross = await rollbackChatToBeforeTurn(session.id, "u1", store);
    expect(cross).toEqual({ removedTurns: 4, revertedDeltas: 2, restoredEmails: 3 });

    const afterCross = await store.listPromptPolicies();
    expect(afterCross.stage1_screening.directive).toBe("PROMPT_A");
    expect(afterCross.stage2_extraction.directive).toBe("PROMPT_X");
    expect(getMemorySnapshot().map((note) => note.content)).toEqual(["M0"]);
    expect(await itemTitles(store, "e1")).toEqual(["I0"]);
    expect(await itemTitles(store, "e2")).toEqual(["J0"]);
    expect(findSession(session.id)?.turns.length).toBe(0);
    expect((await store.listSessionChatDeltas(session.id)).length).toBe(0);
  });

  it("treats an assistant turn id as its paired user turn", async () => {
    const store = makeStore();
    await store.savePromptPolicy("stage1_screening", "AI_A", "manual");
    const session = chatActions.createSession("assistant-pair");
    appendTurns(session.id, [
      makeTurn("u1", "user", "one"), makeTurn("a1", "assistant", "ok one"),
      makeTurn("u2", "user", "two"), makeTurn("a2", "assistant", "ok two"),
    ]);
    await recordChatTurnDelta({
      sessionId: session.id, turnId: "u1", label: "delta one",
      capturePrompts: ["stage1_screening"], targetStore: store,
    });
    await store.savePromptPolicy("stage1_screening", "AI_B", "manual");
    await recordChatTurnDelta({
      sessionId: session.id, turnId: "u2", label: "delta two",
      capturePrompts: ["stage1_screening"], targetStore: store,
    });
    await store.savePromptPolicy("stage1_screening", "AI_C", "manual");

    const preview = await previewChatRollback(session.id, "a2", store);
    expect(preview.removedTurnCount).toBe(2);
    expect(preview.labels).toEqual(["delta two"]);

    const result = await rollbackChatToBeforeTurn(session.id, "a2", store);
    expect(result.removedTurns).toBe(2);
    expect((await store.listPromptPolicies()).stage1_screening.directive).toBe("AI_B");
    expect(findSession(session.id)?.turns.map((turn) => turn.id)).toEqual(["u1", "a1"]);
  });

  it("keeps deltas KB-sized and never copies 4,000+ email bodies", async () => {
    const store = makeStore();
    await store.savePromptPolicy("stage1_screening", "SHORT_PROMPT", "manual");

    const total = 4200;
    const emails: StoredEmail[] = [];
    const items: ExtractedItem[] = [];
    const bodies = new Map<string, string>();
    for (let i = 0; i < total; i += 1) {
      const id = `e${i}`;
      const body = `BODY_BLOB_${i}_` + "x".repeat(2048);
      bodies.set(id, body);
      emails.push(makeEmail(id, body));
      items.push(makeItem(`item${i}`, id, `T${i}`));
    }
    await store.emails.bulkPut(emails);
    await store.items.bulkPut(items);

    const session = chatActions.createSession("scale");
    appendTurns(session.id, [makeTurn("su", "user", "scale"), makeTurn("sa", "assistant", "ok")]);

    const chatBefore = localStorage.getItem(CHAT_STORAGE_KEY) ?? "";
    const delta = await recordChatTurnDelta({
      sessionId: session.id, turnId: "su", label: "scale round",
      capturePrompts: ["stage1_screening"], affectedEmailIds: ["e0", "e1"], targetStore: store,
    });
    const chatAfter = localStorage.getItem(CHAT_STORAGE_KEY) ?? "";

    expect(delta).not.toBeNull();
    const serialized = JSON.stringify(delta);
    expect(serialized.length).toBeLessThan(8192);
    expect(serialized).not.toContain("BODY_BLOB_");
    expect(chatAfter).toBe(chatBefore);
    expect(chatAfter.length).toBeLessThan(8192);

    await store.saveEmailItems("e0", [makeItem("item0", "e0", "CHANGED0")]);
    await store.saveEmailItems("e1", [makeItem("item1", "e1", "CHANGED1")]);
    const result = await rollbackChatToBeforeTurn(session.id, "su", store);
    expect(result).toEqual({ removedTurns: 2, revertedDeltas: 1, restoredEmails: 2 });

    const allEmails = await store.emails.toArray();
    expect(allEmails.length).toBe(total);
    let mismatched = 0;
    for (const email of allEmails) {
      if (email.cleanMarkdown !== bodies.get(email.id)) mismatched += 1;
    }
    expect(mismatched).toBe(0);
    expect(await itemTitles(store, "e0")).toEqual(["T0"]);
    expect(await itemTitles(store, "e1")).toEqual(["T1"]);
    expect(await itemTitles(store, "e5")).toEqual(["T5"]);
    expect(await itemTitles(store, "e4199")).toEqual(["T4199"]);
  }, 120000);
});