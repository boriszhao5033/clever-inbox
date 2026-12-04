import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { uiT } from "../src/index";
import { CopilotSidebar } from "../src/ui/copilot/CopilotSidebar";
import { SafeMarkdown } from "../src/ui/components/SafeMarkdown";
import { queries, store } from "../src/ui/services/runtime";
import { chatActions, findSession, getChatSnapshot } from "../src/ui/state/chatStore";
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
async function flush(): Promise<void> {
  for (let i = 0; i < 6; i += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 25)); });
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
function findButton(node: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(node.querySelectorAll<HTMLButtonElement>("button")).find((element) => element.textContent?.trim() === label);
}
function setTextarea(input: HTMLTextAreaElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
function jsonResponse(content: string): Response {
  const body = JSON.stringify({ choices: [{ message: { role: "assistant", content } }], usage: { total_tokens: 3 } });
  return { ok: true, status: 200, text: async () => body, clone: (): Response => jsonResponse(content) } as unknown as Response;
}
async function sendMessage(view: View, text: string, locale: "en-US" | "zh-CN" = "en-US"): Promise<void> {
  const input = view.container.querySelector("textarea");
  if (input === null) throw new Error("missing textarea");
  await act(async () => { setTextarea(input, text); });
  const send = findButton(view.container, uiT(locale, "copilot.send"));
  if (send === undefined) throw new Error("missing send button");
  await act(async () => { send.click(); });
}

let keyId = "";
beforeAll(async () => {
  localStorage.clear();
  await Promise.all([store.emails.clear(), store.items.clear(), store.reports.clear(), store.config.clear(),
    store.config_history.clear(), store.named_keys.clear(), store.named_secrets.clear(), store.slot_bindings.clear()]);
  uiActions.dismissOnboarding();
  await queries.getConfig();
  const key = await store.saveNamedKey({ name: "Resilience key", baseUrl: "https://resilience.invalid.test/v1", apiKey: "sk-resilience" });
  keyId = key.id;
  await store.saveSlotBinding({ slot: "chat", keyId: key.id, model: "resilience-model" });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("copilot UX resilience", () => {
  it("recovers from model errors with an error bubble and one-click retry", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let calls = 0;
    vi.stubGlobal("fetch", vi.fn(async () => {
      calls += 1;
      if (calls === 1) throw new Error("network down");
      return jsonResponse("Recovered reply");
    }));
    chatActions.createSession();
    const view = await render(<CopilotSidebar locale="en-US" />);
    await sendMessage(view, "hello there");
    await flush();
    expect(errorSpy.mock.calls.some((call) => call[0] === "[CleverInbox Copilot]")).toBe(true);
    expect(view.container.textContent).toContain(uiT("en-US", "copilot.errorTitle"));
    expect(view.container.textContent).toContain(uiT("en-US", "copilot.networkError"));
    const retry = findButton(view.container, uiT("en-US", "copilot.retry"));
    expect(retry).toBeDefined();
    expect(retry?.disabled).toBe(false);
    const input = view.container.querySelector("textarea");
    if (input === null) throw new Error("missing textarea");
    await act(async () => { setTextarea(input, "again"); });
    await flush();
    const send = findButton(view.container, uiT("en-US", "copilot.send"));
    expect(send?.disabled).toBe(false);
    await act(async () => { retry?.click(); });
    await flush();
    expect(view.container.textContent).toContain("Recovered reply");
    expect(calls).toBeGreaterThanOrEqual(2);
    await unmount(view);
  });

  it("turns an empty model response into an explicit error bubble", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(async () => jsonResponse("")));
    chatActions.createSession();
    const view = await render(<CopilotSidebar locale="en-US" />);
    await sendMessage(view, "say nothing");
    await flush();
    expect(errorSpy.mock.calls.some((call) => call[0] === "[CleverInbox Copilot]")).toBe(true);
    expect(view.container.textContent).toContain(uiT("en-US", "copilot.emptyReplyError"));
    expect(findButton(view.container, uiT("en-US", "copilot.retry"))).toBeDefined();
    const input = view.container.querySelector("textarea");
    if (input === null) throw new Error("missing textarea");
    await act(async () => { setTextarea(input, "still here"); });
    await flush();
    expect(findButton(view.container, uiT("en-US", "copilot.send"))?.disabled).toBe(false);
    await unmount(view);
  });

  it("unlocks the composer when the front-end watchdog fires", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>(() => undefined)));
    chatActions.createSession();
    const view = await render(<CopilotSidebar locale="zh-CN" watchdogMs={50} />);
    await sendMessage(view, "please hang", "zh-CN");
    await flush();
    expect(view.container.textContent).toContain(uiT("zh-CN", "copilot.timeoutError"));
    expect(findButton(view.container, uiT("zh-CN", "copilot.retry"))).toBeDefined();
    const input = view.container.querySelector("textarea");
    if (input === null) throw new Error("missing textarea");
    expect(input.disabled).toBe(false);
    await act(async () => { setTextarea(input, "next"); });
    await flush();
    expect(findButton(view.container, uiT("zh-CN", "copilot.send"))?.disabled).toBe(false);
    await unmount(view);
  });

  it("stops immediately on manual stop and stamps HH:mm timestamps", async () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === null || signal === undefined) return;
      signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    })));
    chatActions.createSession();
    const view = await render(<CopilotSidebar locale="en-US" />);
    await sendMessage(view, "slow question");
    await flush();
    const stop = findButton(view.container, uiT("en-US", "copilot.stop"));
    expect(stop).toBeDefined();
    await act(async () => { stop?.click(); });
    await flush();
    expect(findButton(view.container, uiT("en-US", "copilot.stop"))).toBeUndefined();
    expect(view.container.textContent).toContain(uiT("en-US", "copilot.stoppedNote"));
    const stamps = Array.from(view.container.querySelectorAll("article span.tabular-nums")).map((node) => node.textContent ?? "");
    expect(stamps.length).toBeGreaterThanOrEqual(2);
    expect(stamps.every((stamp) => /^\d{2}:\d{2}$/.test(stamp))).toBe(true);
    await unmount(view);
  });

  it("does not append a spurious error turn when unmounted mid-send", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.stubGlobal("fetch", vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === null || signal === undefined) return;
      signal.addEventListener("abort", () => {
        const error = new Error("aborted");
        error.name = "AbortError";
        reject(error);
      }, { once: true });
    })));
    chatActions.createSession();
    const sessionId = getChatSnapshot().activeSessionId;
    const view = await render(<CopilotSidebar locale="en-US" />);
    await sendMessage(view, "unmount mid flight");
    await flush();
    expect(getChatSnapshot().isSending).toBe(true);
    await unmount(view);
    await flush();
    expect(getChatSnapshot().isSending).toBe(false);
    const turns = findSession(sessionId)?.turns ?? [];
    expect(turns.some((turn) => turn.role === "assistant" && turn.error !== undefined)).toBe(false);
    expect(errorSpy.mock.calls.some((call) => call[0] === "[CleverInbox Copilot]")).toBe(false);
  });
  it("renders GFM tables and still strips raw HTML", async () => {
    const content = "| Name | Value |\n| --- | --- |\n| Alpha | 1 |\n| Beta | 2 |\n\n<script>alert(1)</script>";
    const view = await render(<SafeMarkdown content={content} />);
    expect(view.container.querySelector("table")).not.toBeNull();
    expect(view.container.querySelector("thead")).not.toBeNull();
    expect(view.container.querySelector("tbody")).not.toBeNull();
    expect(view.container.querySelectorAll("th").length).toBe(2);
    expect(view.container.querySelectorAll("td").length).toBe(4);
    expect(view.container.querySelector("script")).toBeNull();
    expect(view.container.textContent).not.toContain("alert(1)");
    await unmount(view);
  });
});

afterAll(() => {
  if (keyId.length > 0) void store.deleteNamedKey(keyId);
});