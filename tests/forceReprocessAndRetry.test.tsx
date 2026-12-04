import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { useLiveQuery } from "dexie-react-hooks";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, uiT, type ExtractedItem, type StoredEmail } from "../src/index";
import { EmailDetailSplitPane } from "../src/ui/components/EmailDetailSplitPane";
import { StatusBar } from "../src/ui/components/StatusBar";
import { getLlmAttemptCount, getLlmSuccessCount } from "../src/ui/services/runtimeSupport";
import { forceReprocessEmail, getJobState, queries, stopActiveJob, store } from "../src/ui/services/runtime";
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

interface View {
  container: HTMLDivElement;
  root: Root;
}

const SLOT = {
  slot: "tier1" as const,
  baseUrl: "https://llm.test/v1",
  apiKey: "sk-test",
  model: "test-model",
};
const NORMAL_BODY = "This email contains routine project updates and meeting notes. ".repeat(12);

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acc_test",
    accountName: "Test",
    folderName: "Inbox",
    folderType: "inbox",
    subject: "Routine update",
    sender: "updates@test.local",
    receivedAt: Date.now(),
    cleanMarkdown: NORMAL_BODY,
    rawPlainText: NORMAL_BODY,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier1_done",
    syncBatchId: "old",
    isIgnored: false,
    ...overrides,
  };
}

async function resetRuntime(): Promise<void> {
  stopActiveJob();
  await new Promise<void>((resolve) => setTimeout(resolve, 0));
  await Promise.all([
    store.emails.clear(), store.items.clear(), store.reports.clear(), store.config.clear(),
    store.config_history.clear(), store.named_keys.clear(), store.named_secrets.clear(),
    store.slot_bindings.clear(), store.secrets.clear(),
  ]);
  await store.config.put({ key: "active", config: createDefaultConfig({ uiLocale: "en-US" }), updatedAt: Date.now() });
  await store.saveSecret(SLOT);
  await store.saveSecret({ ...SLOT, slot: "tier2" });
}

async function seedPendingEmail(id: string): Promise<StoredEmail> {
  const email = makeEmail({ id, status: "tier1_done", errorCode: "LLMTimeoutError", errorMsg: "old timeout" });
  await store.emails.put(email);
  await store.items.put({
    id: `${id}::t1_0`,
    emailId: id,
    ruleId: null,
    syncBatchId: "old",
    receivedAt: email.receivedAt,
    title: "Cached title",
    summary: "Cached summary",
    reason: "",
    importanceScore: 8,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {
      tier1Pending: true,
      event: { temp_title: "Cached title", excerpt: "Cached summary", importance_score: 8, matched_rule_id: null, link_keys: [] },
    },
  });
  return email;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function parsePrompt(init?: RequestInit): { system: string; user: string } {
  try {
    const parsed: unknown = JSON.parse(typeof init?.body === "string" ? init.body : "");
    if (!isRecord(parsed) || !Array.isArray(parsed["messages"])) return { system: "", user: "" };
    const messages = parsed["messages"];
    const text = (message: unknown): string =>
      isRecord(message) && typeof message["content"] === "string" ? message["content"] : "";
    const pick = (role: string): string =>
      messages.filter((message) => isRecord(message) && message["role"] === role).map(text).join("\n");
    return { system: pick("system"), user: pick("user") };
  } catch {
    return { system: "", user: "" };
  }
}

function jsonResponse(content: string): Response {
  const body = JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { total_tokens: 1 } });
  return { status: 200, ok: true, text: async () => body, clone: (): Response => jsonResponse(content) } as unknown as Response;
}

function errorResponse(status: number): Response {
  const body = "{}";
  return { status, ok: false, text: async () => body, clone: (): Response => errorResponse(status) } as unknown as Response;
}

function tier1Json(title: string): string {
  return JSON.stringify({
    is_pure_spam: false,
    atomic_events: [{ temp_title: title, excerpt: title, importance_score: 8, matched_rule_id: null, link_keys: [] }],
  });
}

function tier2Json(summary: string): string {
  return JSON.stringify({ title: "Extracted", summary, reason: "reason", deadline: null, action_url: null, fields: {} });
}

function goodResponder(system: string): Response {
  if (system.includes("Tier 1 catalog router")) return jsonResponse(tier1Json("Fresh event"));
  if (system.includes("Tier 2 field extractor")) return jsonResponse(tier2Json("Fresh summary"));
  return jsonResponse("OK");
}

function installFetch(handler: (prompt: { system: string; user: string }) => Response) {
  const mock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> =>
    handler(parsePrompt(init)));
  vi.stubGlobal("fetch", mock);
  return mock;
}

async function flush(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => setTimeout(resolve, 25));
    });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  return { container, root };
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

function DetailHarness({ emailId }: { emailId: string }) {
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []) ?? [];
  const items = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []) ?? [];
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const list = itemsByEmail.get(item.emailId);
    if (list === undefined) itemsByEmail.set(item.emailId, [item]);
    else list.push(item);
  }
  return (
    <EmailDetailSplitPane
      email={emails.find((entry) => entry.id === emailId)}
      allEmails={emails}
      itemsByEmail={itemsByEmail}
      rules={[]}
      locale="en-US"
      onSelectEmail={() => undefined}
      onOpenClient={() => undefined}
    />
  );
}

beforeEach(async () => {
  localStorage.clear();
  uiActions.dismissOnboarding();
  uiActions.setFailedDrawerOpen(false);
  await resetRuntime();
});

afterEach(() => {
  vi.unstubAllGlobals();
  stopActiveJob();
});

describe("forced reprocess", () => {
  it("clears the tier1 skip cache and calls both model stages for a tier1_done error", async () => {
    const email = await seedPendingEmail("reprocess-cache");
    const mock = installFetch(({ system }) => goodResponder(system));
    const successBefore = getLlmSuccessCount();

    const result = await forceReprocessEmail(email.id, "en-US");

    expect(result.ok).toBe(true);
    expect(getLlmSuccessCount()).toBeGreaterThan(successBefore);
    const systems = mock.mock.calls.map(([, init]) => parsePrompt(init).system);
    expect(systems.some((system) => system.includes("Tier 1 catalog router"))).toBe(true);
    expect(systems.some((system) => system.includes("Tier 2 field extractor"))).toBe(true);
    const after = await store.emails.get(email.id);
    expect(after?.status).toBe("tier2_done");
    expect(after?.errorCode).toBeUndefined();
    const items = await store.items.where("emailId").equals(email.id).toArray();
    expect(items.some((item) => item.ext["tier1Pending"] === true)).toBe(false);
    expect(items.map((item) => item.summary)).toContain("Fresh summary");
  });
});

describe("single retry from the unfinished queue", () => {
  it("keeps a model HTTP failure unfinished and never reports sync complete", async () => {
    const email = makeEmail({ id: "retry-http", status: "failed", errorCode: "LLMTimeoutError", errorMsg: "old timeout" });
    await store.emails.put(email);
    let calls = 0;
    installFetch(() => {
      calls += 1;
      return calls === 1 ? errorResponse(500) : errorResponse(400);
    });
    uiActions.setFailedDrawerOpen(true);
    const view = await render(<StatusBar locale="en-US" />);
    await flush();
    const retry = buttonByExact(view.container, uiT("en-US", "status.retryOne"));
    expect(retry).toBeDefined();
    await act(async () => { retry?.click(); });
    for (let index = 0; index < 16 && getJobState().phaseKey !== "status.failed"; index += 1) await flush();
    expect(getJobState().phaseKey).toBe("status.failed");
    expect(getJobState().phaseKey).not.toBe("status.syncDone");
    const after = await store.emails.get(email.id);
    expect(after?.errorCode).toBeDefined();
    expect(after?.status).toBe("failed");
    expect(buttonByExact(view.container, uiT("en-US", "status.retryOne"))).toBeDefined();
    expect(view.container.textContent).toContain(uiT("en-US", "status.reasonConnection"));
    await unmount(view);
  });

  it("converts a silent parse fallback into a StructuredParseError and keeps the message", async () => {
    const email = makeEmail({ id: "retry-parse", status: "failed", errorCode: "LLMTimeoutError" });
    await store.emails.put(email);
    installFetch(() => jsonResponse("not json at all"));
    uiActions.setFailedDrawerOpen(true);
    const view = await render(<StatusBar locale="en-US" />);
    await flush();
    const retry = buttonByExact(view.container, uiT("en-US", "status.retryOne"));
    await act(async () => {
      retry?.click();
      await new Promise<void>((resolve) => setTimeout(resolve, 10));
    });
    await flush();
    const after = await store.emails.get(email.id);
    expect(after?.errorCode).toBe("StructuredParseError");
    expect(after?.status).toBe("failed");
    const items = await store.items.where("emailId").equals(email.id).toArray();
    expect(items.some((item) => item.isParseFallback === true)).toBe(false);
    expect(getJobState().phaseKey).toBe("status.failed");
    expect(view.container.textContent).toContain(uiT("en-US", "status.reasonResponse"));
    await unmount(view);
  });
});

describe("no model call means no success", () => {
  it("rejects a blocked sender and a missing key without increasing the success counter", async () => {
    const blocked = makeEmail({ id: "blocked-retry", status: "failed", errorCode: "LLMNotInvokedError", sender: "spam@blocked.example" });
    await store.emails.put(blocked);
    const config = await store.getConfig();
    await store.config.put({
      key: "active",
      config: { ...config, global: { ...config.global, blocked_senders: ["blocked.example"] } },
      updatedAt: Date.now(),
    });
    const mock = installFetch(({ system }) => goodResponder(system));
    const successBefore = getLlmSuccessCount();
    const attemptBefore = getLlmAttemptCount();
    const blockedResult = await forceReprocessEmail(blocked.id, "en-US");
    expect(blockedResult.ok).toBe(false);
    expect(getLlmSuccessCount()).toBe(successBefore);
    expect(getLlmAttemptCount()).toBe(attemptBefore);
    expect(mock).not.toHaveBeenCalled();
    const blockedAfter = await store.emails.get(blocked.id);
    expect(blockedAfter?.errorCode).toBe("SenderBlockedError");
    expect(blockedAfter?.status).toBe("failed");

    const noKey = makeEmail({ id: "no-key-retry", status: "failed", errorCode: "CoreEngineError" });
    await store.emails.put(noKey);
    await Promise.all([store.secrets.clear(), store.slot_bindings.clear(), store.named_keys.clear(), store.named_secrets.clear()]);
    const noKeyResult = await forceReprocessEmail(noKey.id, "en-US");
    expect(noKeyResult.ok).toBe(false);
    expect(getLlmSuccessCount()).toBe(successBefore);
    const noKeyAfter = await store.emails.get(noKey.id);
    expect(noKeyAfter?.errorCode).toBeDefined();
    expect(noKeyAfter?.status).toBe("failed");
  });
});

describe("detail reprocess button", () => {
  it("shows loading, renders a red error banner, then refreshes after a successful retry", async () => {
    const email = makeEmail({ id: "detail-reprocess", status: "tier2_done" });
    await store.emails.put(email);
    await store.items.put({
      id: `${email.id}::item_0`, emailId: email.id, ruleId: null, syncBatchId: "old", receivedAt: email.receivedAt,
      title: "Old title", summary: "Old summary", reason: "", importanceScore: 8, fields: {}, verifyMap: {},
      isIgnored: false, ext: {},
    });

    const gateRef: { release: (() => void) | null } = { release: null };
    const gate = new Promise<void>((resolve) => { gateRef.release = resolve; });
    let mode: "fail" | "ok" = "fail";
    const fetchMock = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const current = mode;
      const { system } = parsePrompt(init);
      await gate;
      return current === "fail" ? jsonResponse("not json at all") : goodResponder(system);
    });
    vi.stubGlobal("fetch", fetchMock);

    const view = await render(<DetailHarness emailId={email.id} />);
    await flush();
    const open = buttonByText(view.container, uiT("en-US", "inbox.openInClient"));
    const reprocess = buttonByText(view.container, uiT("en-US", "detail.reprocess"));
    expect(open).toBeDefined();
    expect(reprocess).toBeDefined();
    expect(open?.nextElementSibling).toBe(reprocess);

    await act(async () => {
      reprocess?.click();
      await Promise.resolve();
    });
    const busy = buttonByExact(view.container, uiT("en-US", "detail.reprocessing"));
    expect(busy).toBeDefined();
    expect(busy?.disabled).toBe(true);

    gateRef.release?.();
    await flush();
    expect(view.container.querySelector('[role="alert"]')).not.toBeNull();
    expect(view.container.textContent).toContain("Could not reprocess this message");
    expect(view.container.textContent).toContain("Old summary");
    const failedEmail = await store.emails.get(email.id);
    expect(failedEmail?.errorCode).toBe("StructuredParseError");

    mode = "ok";
    const reprocessAgain = buttonByText(view.container, uiT("en-US", "detail.reprocess"));
    expect(reprocessAgain).toBeDefined();
    await act(async () => { reprocessAgain?.click(); });
    await flush();
    expect(view.container.querySelector('[role="alert"]')).toBeNull();
    expect(view.container.textContent).toContain("Fresh summary");
    const successEmail = await store.emails.get(email.id);
    expect(successEmail?.errorCode).toBeUndefined();
    expect(successEmail?.status).toBe("tier2_done");
    await unmount(view);
  });
});