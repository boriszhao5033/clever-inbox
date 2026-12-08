import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_STAGE_DIRECTIVES,
  createDefaultConfig,
  uiT,
  type ExtractedItem,
  type StoredEmail,
  type StoredReport,
} from "../src/index";
import { CopilotMessageList } from "../src/ui/copilot/CopilotMessageList";
import { DataCenterPage } from "../src/ui/pages/DataCenterPage";
import { SettingsPage } from "../src/ui/pages/SettingsPage";
import { recordChatTurnDelta } from "../src/ui/services/chatDeltaService";
import { listGlobalCheckpoints } from "../src/ui/services/checkpointService";
import { resetDataRepairState, stopDataRepairJob } from "../src/ui/services/dataRepairEngine";
import { replaceAccountAiMinDates } from "../src/ui/services/runtimeSupport";
import { stopActiveJob, store } from "../src/ui/services/runtime";
import { chatActions, findSession, getChatSnapshot, useChatState, type ChatSession, type ChatTurn } from "../src/ui/state/chatStore";
import { memoryActions } from "../src/ui/state/memoryStore";
import { projectActions } from "../src/ui/state/projectStore";
import { uiActions } from "../src/ui/state/uiStore";
import { tokenActions } from "../src/ui/state/tokenStore";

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

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(() => resolve(), 25));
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
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(textarea, value);
  textarea.dispatchEvent(new Event("input", { bubbles: true }));
}

function click(element: Element | null | undefined): void {
  if (element === null || element === undefined) throw new Error("element not found");
  (element as HTMLElement).click();
}

function byCategory(container: ParentNode, id: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`[data-settings-category="${id}"]`);
}

function byTestId<T extends Element>(container: ParentNode, id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_main",
    accountName: "Main Box",
    folderName: "Inbox",
    subject: "Subject",
    sender: "sender@example.test",
    receivedAt: Date.now() - 1_000,
    cleanMarkdown: "Body text",
    rawPlainText: "Body text",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(id: string, emailId: string, overrides: Partial<ExtractedItem> = {}): ExtractedItem {
  return {
    id,
    emailId,
    ruleId: null,
    syncBatchId: "batch",
    receivedAt: Date.now() - 1_000,
    title: "Existing title",
    summary: "Existing summary",
    reason: "Existing reason",
    importanceScore: 8,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
    ...overrides,
  };
}

function makeReport(id: string): StoredReport {
  return {
    id,
    createdAt: Date.now() - 5_000,
    markdown: `# ${id}`,
    coveredFromTs: 0,
    coveredToTs: Date.now(),
    itemIds: [],
    outputLanguage: "en-US",
  };
}

function makeTurn(id: string, role: "user" | "assistant", content: string): ChatTurn {
  return { id, role, content, createdAt: Date.now() };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

interface PromptRequest {
  system: string;
  user: string;
}

function readPrompt(init?: RequestInit): PromptRequest {
  let parsed: unknown;
  try {
    parsed = typeof init?.body === "string" ? JSON.parse(init.body) as unknown : undefined;
  } catch {
    parsed = undefined;
  }
  const record = isRecord(parsed) ? parsed : {};
  const messages = Array.isArray(record["messages"]) ? record["messages"] : [];
  let system = "";
  let user = "";
  for (const message of messages) {
    if (!isRecord(message)) continue;
    const role = message["role"];
    const content = typeof message["content"] === "string" ? message["content"] : "";
    if (role === "system") system += `${content}\n`;
    if (role === "user") user += `${content}\n`;
  }
  return { system, user };
}

function parseDigestIds(user: string): string[] {
  const start = user.indexOf("{");
  const end = user.lastIndexOf("}");
  if (start < 0 || end <= start) return [];
  try {
    const parsed: unknown = JSON.parse(user.slice(start, end + 1));
    if (!isRecord(parsed) || !Array.isArray(parsed["emails"])) return [];
    const ids: string[] = [];
    for (const entry of parsed["emails"]) {
      if (isRecord(entry) && typeof entry["emailId"] === "string") ids.push(entry["emailId"]);
    }
    return ids;
  } catch {
    return [];
  }
}

function completion(content: string): Response {
  const body = JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: 3 } });
  const response = {
    ok: true,
    status: 200,
    text: async (): Promise<string> => body,
  };
  return { ...response, clone: () => completion(content) } as unknown as Response;
}

async function resetRuntime(): Promise<void> {
  stopDataRepairJob();
  stopActiveJob();
  resetDataRepairState();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    store.emails.clear(),
    store.items.clear(),
    store.reports.clear(),
    store.config.clear(),
    store.config_history.clear(),
    store.named_keys.clear(),
    store.named_secrets.clear(),
    store.slot_bindings.clear(),
    store.secrets.clear(),
    store.tombstones.clear(),
    store.sync_rewinds.clear(),
    store.prompt_policies.clear(),
    store.checkpoints.clear(),
    store.chat_deltas.clear(),
  ]);
  await store.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
}

beforeEach(async () => {
  localStorage.clear();
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(200_000);
  memoryActions.replaceAllNotes([]);
  projectActions.replaceAllProjects([]);
  replaceAccountAiMinDates({});
  uiActions.setBootstrapPrompt("");
  uiActions.setSettingsTab("keys");
  uiActions.setActivePage("home");
  uiActions.setViewportContext({
    active_account: null,
    selected_email_id: null,
    active_filters: { keyword: "", sender: "", account: "", category: "", priority: "", includeIgnored: false },
  });
  for (const session of [...getChatSnapshot().sessions]) chatActions.deleteSession(session.id);
  chatActions.hydrate();
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try { await unmount(view); } catch { /* already unmounted */ }
  }
  stopDataRepairJob();
  resetDataRepairState();
  for (const session of [...getChatSnapshot().sessions]) chatActions.deleteSession(session.id);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 5.5 settings prompt policy editor", () => {
  it("switches stages, edits and saves instructions, shows diffs, restores defaults, and previews locked protections", async () => {
    await store.getConfig("en-US");
    const view = await render(<SettingsPage locale="en-US" />);
    await flush();

    const category = byCategory(view.container, "prompts");
    expect(category).not.toBeNull();
    act(() => { click(category); });
    await flush();

    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.title"));
    const editor = () => byTestId<HTMLTextAreaElement>(view.container, "prompt-directive-editor");
    expect(editor()?.value).toBe(DEFAULT_STAGE_DIRECTIVES.stage1_screening);

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "prompt-stage-tab-stage2_extraction")); });
    await flush(2);
    expect(editor()?.value).toBe(DEFAULT_STAGE_DIRECTIVES.stage2_extraction);
    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.stage2"));

    act(() => { setTextareaValue(editor() as HTMLTextAreaElement, "CUSTOM_STAGE2_LINE\nSECOND_LINE"); });
    await flush(2);
    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.unsaved"));

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "prompt-diff-toggle")); });
    await flush(2);
    const diffPanel = byTestId<HTMLElement>(view.container, "prompt-diff-panel");
    expect(diffPanel).not.toBeNull();
    expect(diffPanel?.textContent).toContain("CUSTOM_STAGE2_LINE");

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "prompt-save-btn")); });
    await flush(4);
    const saved = await store.getPromptPolicy("stage2_extraction");
    expect(saved.directive).toBe("CUSTOM_STAGE2_LINE\nSECOND_LINE");
    expect(saved.source).toBe("manual");
    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.saved"));
    expect(byTestId(view.container, "prompt-stage-tab-stage2_extraction")?.getAttribute("data-customized")).toBe("true");

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "prompt-reset-stage-btn")); });
    await flush(4);
    const restored = await store.getPromptPolicy("stage2_extraction");
    expect(restored.source).toBe("default");
    expect(restored.directive).toBe(DEFAULT_STAGE_DIRECTIVES.stage2_extraction);
    expect(editor()?.value).toBe(DEFAULT_STAGE_DIRECTIVES.stage2_extraction);

    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.lockedTitle"));
    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.lockedFence"));
    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.injectedTitle"));
    expect(view.container.textContent).toContain(uiT("en-US", "promptPolicy.bootstrapTitle"));
  });
});

describe("Phase 5.5 global configuration checkpoints UI", () => {
  it("creates a checkpoint, previews differences, restores it, and deletes it", async () => {
    await store.getConfig("en-US");
    const view = await render(<SettingsPage locale="en-US" />);
    await flush();
    act(() => { click(byCategory(view.container, "prompts")); });
    await flush();

    const noteInput = byTestId<HTMLInputElement>(view.container, "checkpoint-note-input");
    expect(noteInput).not.toBeNull();
    act(() => { setInputValue(noteInput as HTMLInputElement, "Baseline checkpoint"); });
    act(() => { click(byTestId<HTMLButtonElement>(view.container, "checkpoint-create-btn")); });
    await flush(8);

    const listed = await listGlobalCheckpoints();
    expect(listed).toHaveLength(1);
    expect(listed[0]?.note).toBe("Baseline checkpoint");
    expect(view.container.textContent).toContain("Baseline checkpoint");

    await store.savePromptPolicy("stage1_screening", "CHECKPOINT_CHANGED_LINE", "manual");
    act(() => { click(byTestId<HTMLButtonElement>(view.container, "checkpoint-diff-btn")); });
    await flush(4);
    const diffLines = byTestId<HTMLElement>(view.container, "checkpoint-diff-lines");
    expect(diffLines).not.toBeNull();
    expect(diffLines?.textContent).toContain("CHECKPOINT_CHANGED_LINE");

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "checkpoint-restore-btn")); });
    await flush(2);
    expect(byTestId(view.container, "checkpoint-restore-confirm-btn")).not.toBeNull();
    expect(view.container.textContent).toContain(uiT("en-US", "checkpoint.confirmRestore"));
    act(() => { click(byTestId<HTMLButtonElement>(view.container, "checkpoint-restore-confirm-btn")); });
    await flush(8);

    const restored = await store.getPromptPolicy("stage1_screening");
    expect(restored.directive).toBe(DEFAULT_STAGE_DIRECTIVES.stage1_screening);
    expect(view.container.textContent).toContain(uiT("en-US", "checkpoint.restored"));

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "checkpoint-delete-btn")); });
    await flush(8);
    expect(await listGlobalCheckpoints()).toHaveLength(0);
    expect(view.container.textContent).toContain(uiT("en-US", "checkpoint.empty"));
  });
});

describe("Phase 5.5 data repair panel", () => {
  it("keeps the safety promise, runs a layered repair, cleans tags, and never touches reports", async () => {
    const candidate = makeEmail({ id: "repair-candidate", subject: "Repair me" });
    const locked = makeEmail({ id: "repair-locked", subject: "Locked mail" });
    const candidateItem = makeItem("repair-candidate-item", candidate.id, { ext: { extra_tags: ["{bad"] } });
    const lockedItem = makeItem("repair-locked-item", locked.id, { ext: { extra_tags: ["{bad2"], user_locked: true } });
    await store.emails.bulkPut([candidate, locked]);
    await store.items.bulkPut([candidateItem, lockedItem]);
    const report = makeReport("repair-report-keep");
    await store.reports.put(report);
    const beforeReports = await store.reports.toArray();
    await store.saveSecret({ slot: "data_repair", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "audit-model" });
    await store.saveSecret({ slot: "tier2", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "tier2-model" });

    vi.stubGlobal("fetch", vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const prompt = readPrompt(init);
      if (prompt.system.includes("[DATA_REPAIR_LAYER1_AUDIT]")) {
        const ids = parseDigestIds(prompt.user);
        return completion(JSON.stringify({ verdicts: ids.map((id) => ({ email_id: id, pass_stage1: true })) }));
      }
      if (prompt.system.includes("Tier 2 field extractor")) {
        return completion(JSON.stringify({
          title: "Repaired title",
          summary: "Repaired summary",
          reason: "Repaired reason",
          deadline: null,
          action_url: null,
          fields: {},
          tags: ["clean-tag"],
        }));
      }
      return completion("OK");
    }));

    const view = await render(<DataCenterPage locale="en-US" />);
    await flush(10);

    expect(view.container.textContent).toContain(uiT("en-US", "data.repairSafetyBanner"));
    expect(byTestId(view.container, "repair-mode-smart")).not.toBeNull();
    expect(byTestId(view.container, "repair-mode-full")).not.toBeNull();
    expect(view.container.textContent).toContain(uiT("en-US", "data.repairCandidates", { count: 1 }));
    expect(view.container.textContent).toContain(uiT("en-US", "data.repairExcluded", { ignored: 0, locked: 1 }));
    expect(view.container.textContent).toContain(uiT("en-US", "data.repairTagsAbnormal", { count: 2 }));

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "repair-mode-full")); });
    expect(byTestId(view.container, "repair-mode-full")?.getAttribute("aria-pressed")).toBe("true");
    act(() => { click(byTestId<HTMLButtonElement>(view.container, "repair-mode-smart")); });
    expect(byTestId(view.container, "repair-mode-smart")?.getAttribute("aria-pressed")).toBe("true");

    const start = byTestId<HTMLButtonElement>(view.container, "data-repair-start-btn");
    expect(start).not.toBeNull();
    expect(start?.disabled).toBe(false);
    act(() => { click(start); });
    await flush(24);

    expect(view.container.textContent).toContain("Audited 1 / repaired 1");
    expect(view.container.textContent).toContain(uiT("en-US", "data.repairDone"));
    const repairedItems = await store.items.where("emailId").equals(candidate.id).toArray();
    expect(repairedItems[0]?.title).toBe("Repaired title");
    expect(repairedItems[0]?.ext["extra_tags"]).toEqual(["clean-tag"]);
    expect(await store.reports.toArray()).toEqual(beforeReports);

    await store.items.put({ ...lockedItem, ext: { extra_tags: ["{bad3"], user_locked: true } });
    act(() => { click(byTestId<HTMLButtonElement>(view.container, "repair-clean-tags-btn")); });
    await flush(6);
    expect(view.container.textContent).toContain(uiT("en-US", "data.repairTagsCleaned", { tags: 1, orphans: 0 }));
    const cleanedLocked = await store.items.get(lockedItem.id);
    expect(cleanedLocked?.ext["extra_tags"]).toEqual([]);
    expect(await store.reports.toArray()).toEqual(beforeReports);
  });
});

function ChatHarness({ sessionId }: { sessionId: string }): JSX.Element | null {
  const chat = useChatState();
  const session: ChatSession | undefined = chat.sessions.find((entry) => entry.id === sessionId) ?? chat.sessions[0];
  if (session === undefined) return null;
  return <CopilotMessageList locale="en-US" session={session} busy={false} onRetry={() => undefined} />;
}

describe("Phase 5.5 chat turn rollback UI", () => {
  it("shows rollback on user turns, previews deltas, and restores prompts and email state", async () => {
    const session = chatActions.createSession("Rollback session");
    const email = makeEmail({ id: "rollback-mail", subject: "Rollback mail" });
    const item = makeItem("rollback-item", email.id, { title: "Before rollback" });
    await store.emails.put(email);
    await store.items.put(item);
    chatActions.appendTurn(session.id, makeTurn("u1", "user", "First question"));
    chatActions.appendTurn(session.id, makeTurn("a1", "assistant", "First answer"));

    await recordChatTurnDelta({
      sessionId: session.id,
      turnId: "u1",
      label: "Prompt change",
      capturePrompts: ["stage1_screening"],
      affectedEmailIds: [email.id],
    });
    await store.savePromptPolicy("stage1_screening", "ROLLBACK_CHANGED", "manual");
    await store.items.put({ ...item, title: "After change" });

    const view = await render(<ChatHarness sessionId={session.id} />);
    await flush();
    const rollbackButton = byTestId<HTMLButtonElement>(view.container, "chat-rollback-btn-u1");
    expect(rollbackButton).not.toBeNull();
    act(() => { click(rollbackButton); });
    await flush(4);

    const confirmBox = byTestId<HTMLElement>(view.container, "chat-rollback-confirm-box");
    expect(confirmBox).not.toBeNull();
    expect(confirmBox?.textContent).toContain(uiT("en-US", "copilot.rollbackConfirmSummary", { turns: 2, deltas: 1, emails: 1 }));

    act(() => { click(byTestId<HTMLButtonElement>(view.container, "chat-rollback-confirm-btn")); });
    await flush(10);

    expect(findSession(session.id)?.turns.length).toBe(0);
    expect((await store.getPromptPolicy("stage1_screening")).directive).toBe(DEFAULT_STAGE_DIRECTIVES.stage1_screening);
    const restoredItems = await store.items.where("emailId").equals(email.id).toArray();
    expect(restoredItems[0]?.title).toBe("Before rollback");
    expect(await store.listSessionChatDeltas(session.id)).toHaveLength(0);
    expect(view.container.textContent).toContain(uiT("en-US", "copilot.rollbackDone"));
  });
});