import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  EventChainNodeLimitError,
  LiveEventChainRegistry,
  MAX_EVENT_CHAIN_NODES,
  createDefaultConfig,
  normalizeTopicKey,
  uiT,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type StoredEmail,
} from "../src/index";
import { EmailDetailSplitPane } from "../src/ui/components/EmailDetailSplitPane";
import { HomePage } from "../src/ui/pages/HomePage";
import {
  clearEmailBodyExts,
  saveEmailBodyExt,
  type StoredEmailBodyExt,
} from "../src/ui/services/emailBodyStore";
import {
  applyHtmlDomTranslation,
  extractTranslatableHtmlBlocks,
} from "../src/ui/services/htmlDomTranslation";
import {
  resolveEmailTranslateSlot,
  translateEmailContent,
} from "../src/ui/services/emailTranslationService";
import {
  addStandaloneEventNode,
  bindEmailsToChain,
  createChainFromEmail,
  mergeEventChains,
  reconcileEventChains,
} from "../src/ui/services/eventChainService";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { store as runtimeStore } from "../src/ui/services/runtime";
import { tokenActions } from "../src/ui/state/tokenStore";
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

const NOW = Date.UTC(2026, 11, 10, 9, 0, 0);
const WORKSPACE_HEIGHT_KEY = "ci.home.workspaceHeight";
const RIGHT_PANE_COLLAPSED_KEY = "ci.pane.detailRightCollapsed";

const stores: CleverInboxStore[] = [];
let dbCounter = 0;

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore("Phase5101-" + dbCounter);
  stores.push(store);
  return store;
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acc-5101",
    accountName: "Phase 5.10.1 Account",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.id,
    sender: "sender@test.local",
    receivedAt: NOW,
    cleanMarkdown: "Hello world",
    rawPlainText: "Hello world",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch-5101",
    isIgnored: false,
    ...overrides,
  };
}

function makeItem(overrides: Partial<ExtractedItem> & { id: string; emailId: string }): ExtractedItem {
  return {
    ruleId: null,
    syncBatchId: "batch-5101",
    receivedAt: NOW,
    title: overrides.id,
    summary: "A meaningful progress update",
    reason: "reason",
    importanceScore: 7,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
    ...overrides,
  };
}

function makeChain(overrides: Partial<EventChainRecord> & { id: string }): EventChainRecord {
  return {
    topicKey: overrides.id,
    title: overrides.id,
    projectId: null,
    canonicalStage: "active",
    statusLabel: "In Progress",
    manualRank: 0,
    boundEmailIds: [],
    unboundEmailIds: [],
    lastActivityAt: NOW,
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function makeNode(overrides: Partial<EventNodeRecord> & { id: string; chainId: string }): EventNodeRecord {
  return {
    emailId: null,
    itemId: null,
    source: "manual",
    title: overrides.id,
    occurredAt: NOW,
    createdAt: NOW,
    ...overrides,
  };
}

function makeBodyExt(emailId: string, bodyHtml: string, bodyPlain: string): StoredEmailBodyExt {
  return {
    emailId,
    bodyHtml,
    bodyPlain,
    attachmentsMeta: [],
    calendarEvent: null,
    forwardedMessages: [],
    cidMap: {},
    ingestionStatus: "ok",
    bodySchemaVersion: 2,
    cleanViewMarkdown: bodyPlain,
    telemetry: {
      rawHtmlChars: bodyHtml.length,
      cleanedChars: bodyPlain.length,
      strippedMarkupRatio: 0,
      collapsedQuoteChars: 0,
      tableCount: 0,
      imageCount: 0,
      attachmentCount: 0,
      fragmentedLineRatio: 0,
      nonEmptyLineCount: bodyPlain.split("\n").length,
      usedSource: "html",
    },
    updatedAt: NOW,
  };
}

async function seedDefaultConfig(store: CleverInboxStore): Promise<void> {
  await store.config.put({
    key: "active",
    config: createDefaultConfig({ uiLocale: "en-US" }),
    updatedAt: Date.now(),
  });
}

async function seedFullChain(store: CleverInboxStore, chainId: string, count = MAX_EVENT_CHAIN_NODES): Promise<EventChainRecord> {
  const chain = makeChain({ id: chainId, topicKey: normalizeTopicKey("Lease renewal"), title: "Lease renewal" });
  await store.putEventChain(chain);
  for (let index = 0; index < count; index += 1) {
    await store.putEventNode(makeNode({
      id: "node_" + chainId + "_" + index,
      chainId,
      title: "Progress " + (index + 1),
      occurredAt: NOW + index * 1_000,
      createdAt: NOW + index,
    }));
  }
  return chain;
}

async function resetRuntime(): Promise<void> {
  await Promise.all([
    runtimeStore.emails.clear(),
    runtimeStore.items.clear(),
    runtimeStore.reports.clear(),
    runtimeStore.config.clear(),
    runtimeStore.config_history.clear(),
    runtimeStore.secrets.clear(),
    runtimeStore.named_keys.clear(),
    runtimeStore.named_secrets.clear(),
    runtimeStore.slot_bindings.clear(),
    runtimeStore.tombstones.clear(),
    runtimeStore.sync_rewinds.clear(),
    runtimeStore.event_chains.clear(),
    runtimeStore.event_nodes.clear(),
    runtimeStore.email_translations.clear(),
  ]);
  await clearEmailBodyExts();
  await seedDefaultConfig(runtimeStore);
}

interface View { container: HTMLDivElement; root: Root; }

const views: View[] = [];

async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => { setTimeout(() => resolve(), 15); });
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

async function rerender(view: View, element: ReactElement): Promise<void> {
  await act(async () => { view.root.render(element); });
  await flush(4);
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

function mouseEvent(type: string, init: MouseEventInit): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
}

function dispatchMouse(target: EventTarget, type: string, init: MouseEventInit): void {
  act(() => { target.dispatchEvent(mouseEvent(type, init)); });
}

function completion(content: string, totalTokens = 0): Response {
  const body = JSON.stringify({ choices: [{ message: { content } }], usage: { total_tokens: totalTokens } });
  const response = {
    status: 200,
    ok: true,
    text: async (): Promise<string> => body,
    clone: (): unknown => response,
  };
  return response as unknown as Response;
}

function buttonByText(container: ParentNode, text: string): HTMLButtonElement | null {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find((button) => button.textContent?.trim() === text) ?? null;
}

function makePaneHarness(
  email: StoredEmail,
  allEmails: readonly StoredEmail[],
  chains: readonly EventChainRecord[] = [],
  nodes: readonly EventNodeRecord[] = [],
  onSelectEmail: (emailId: string) => void = () => undefined,
): ReactElement {
  return (
    <EmailDetailSplitPane
      email={email}
      allEmails={allEmails}
      itemsByEmail={new Map<string, readonly ExtractedItem[]>()}
      rules={[]}
      locale="en-US"
      onSelectEmail={onSelectEmail}
      onOpenClient={() => undefined}
      eventChains={chains}
      eventNodes={nodes}
    />
  );
}

beforeEach(async () => {
  localStorage.clear();
  document.body.style.userSelect = "";
  document.body.style.cursor = "";
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(200_000);
  uiActions.dismissOnboarding();
  uiActions.setActivePage("home");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null });
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try {
      await act(async () => { view.root.unmount(); });
      view.container.remove();
    } catch {
      // already unmounted
    }
  }
  for (const store of stores.splice(0)) await store.delete();
  await resetRuntime();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("Phase 5.10.1 translation slot fallback", () => {
  it("falls through email_translate, chat, tier1, and resolves tier2 seamlessly", async () => {
    const store = makeStore();
    await store.saveSecret({ slot: "tier2", baseUrl: "https://llm.test/v1", apiKey: "sk-tier2", model: "tier2-model" });
    const resolved = await resolveEmailTranslateSlot(store);
    expect(resolved.slot).toBe("tier2");
    expect(resolved.apiKey).toBe("sk-tier2");

    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-tier1", model: "tier1-model" });
    expect((await resolveEmailTranslateSlot(store)).slot).toBe("tier1");
  });
});

describe("Phase 5.10.1 in-place HTML DOM translation", () => {
  const HTML = [
    "<!DOCTYPE html><html><head><title>Example</title></head><body>",
    '<table class="layout"><tr><td><img src="https://example.com/banner.png" alt="Banner"> Welcome to Example University</td></tr>',
    '<tr><td>Hello, your application is ready. <a href="https://example.com/apply">Apply Now</a></td></tr>',
    '<tr><td>$1,299.00 AUD</td><td>https://example.com</td><td><code>CONF123</code></td></tr></table>',
    "<style>.inline-note { color: #c00; }</style>",
    "</body></html>",
  ].join("");

  it("skips style, code, amounts, and URLs while serializing anchor placeholders", () => {
    const blocks = extractTranslatableHtmlBlocks(HTML);
    expect(blocks).toHaveLength(2);
    expect(blocks[1]).toContain("[[A0:Apply Now]]");
    const joined = blocks.join("\n");
    expect(joined).not.toContain("CONF123");
    expect(joined).not.toContain("$1,299.00 AUD");
    expect(joined).not.toContain("https://example.com");
    expect(joined).not.toContain("color: #c00");
  });

  it("preserves the banner image, table, style, and anchor link in translated and bilingual modes", () => {
    const blocks = extractTranslatableHtmlBlocks(HTML);
    const segments = blocks.map((source, index) => ({
      source,
      translated: index === 1 ? "你好，你的申请已就绪。 [[A0:立即申请]]" : "欢迎来到示例大学。",
    }));
    for (const mode of ["translated", "bilingual"] as const) {
      const output = applyHtmlDomTranslation({
        html: HTML,
        segments,
        mode,
        allowRemoteImages: false,
        baseCss: ".ci-base { color: #111; }",
        cspBlocked: "default-src 'none'; img-src data:;",
        cspRemote: "default-src 'none'; img-src https: data:;",
      });
      const doc = new DOMParser().parseFromString(output, "text/html");
      expect(doc.querySelector('img[src="https://example.com/banner.png"]')).not.toBeNull();
      expect(doc.querySelector("table.layout")).not.toBeNull();
      expect(Array.from(doc.querySelectorAll("style")).some((style) => (style.textContent ?? "").includes(".inline-note"))).toBe(true);
      const anchors = Array.from(doc.querySelectorAll<HTMLAnchorElement>('a[href="https://example.com/apply"]'));
      expect(anchors.length).toBeGreaterThan(0);
      expect(anchors.some((anchor) => anchor.textContent === "立即申请")).toBe(true);
      if (mode === "bilingual") {
        expect(anchors.some((anchor) => anchor.textContent === "Apply Now")).toBe(true);
        expect(doc.querySelector('[data-ci-bilingual="1"]')).not.toBeNull();
      } else {
        expect(doc.body.textContent ?? "").not.toContain("Apply Now");
      }
    }
  });

  it("neutralizes malicious LLM output into inert text with no script, image, or handler", () => {
    const html = '<p>Hello, please review <a href="https://example.com">this page</a>.</p>';
    const blocks = extractTranslatableHtmlBlocks(html);
    expect(blocks).toHaveLength(1);
    const payload = '你好 <script>window.__xss=1</script><img src=x onerror="alert(1)">';
    const output = applyHtmlDomTranslation({
      html,
      segments: [{ source: blocks[0] ?? "", translated: payload }],
      mode: "translated",
      allowRemoteImages: true,
      baseCss: "",
      cspBlocked: "default-src 'none';",
      cspRemote: "default-src 'none';",
    });
    const doc = new DOMParser().parseFromString(output, "text/html");
    expect(doc.querySelectorAll("script")).toHaveLength(0);
    expect(doc.querySelector('img[src="x"]')).toBeNull();
    expect(doc.querySelector("[onerror]")).toBeNull();
    expect(doc.body.textContent ?? "").toContain("<script>window.__xss=1</script>");
    expect(doc.querySelector('a[href="https://example.com"]')).not.toBeNull();
  });
});

describe("Phase 5.10.1 chunked translation fallback and cache policy", () => {
  it("keeps the first 16 paragraphs translated, falls back on chunk two, and skips permanent cache", async () => {
    const store = makeStore();
    const markdown = Array.from({ length: 20 }, (_entry, index) => "Paragraph " + (index + 1)).join("\n\n");
    await store.emails.put(makeEmail({ id: "long-mail", cleanMarkdown: markdown }));
    await store.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      if (calls === 1) {
        const translations = Array.from({ length: 16 }, (_entry, index) => "译文 " + (index + 1));
        return completion(JSON.stringify({ translations }));
      }
      throw new Error("chunk two network failure");
    };
    const result = await translateEmailContent({
      store,
      emailId: "long-mail",
      markdown,
      targetLanguage: "zh-CN",
      fetchImpl,
    });
    expect(calls).toBe(2);
    expect(result.record.segments).toHaveLength(20);
    expect(result.record.segments.slice(0, 16).every((segment) => segment.translated.startsWith("译文"))).toBe(true);
    for (let index = 16; index < 20; index += 1) {
      expect(result.record.segments[index]?.translated).toBe("Paragraph " + (index + 1));
    }
    expect(result.record.translatedMarkdown).toContain("译文 1");
    expect(result.record.translatedMarkdown).toContain("Paragraph 20");
    expect(await store.email_translations.count()).toBe(0);
  });
});

describe("Phase 5.10.1 detail header translation controls and cache reuse", () => {
  it("shows the three-state switcher across cleaned, web, and plain views, then caches and retranslates", async () => {
    const html = '<html><body><p>Hello world</p></body></html>';
    const plain = "Hello world";
    const email = makeEmail({ id: "ui-translate", cleanMarkdown: plain });
    await runtimeStore.emails.put(email);
    await saveEmailBodyExt(makeBodyExt(email.id, html, plain));
    await runtimeStore.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    let calls = 0;
    const fetchMock = vi.fn(async () => {
      calls += 1;
      return completion(JSON.stringify({ translations: [calls === 1 ? "你好世界" : "你好世界二"] }), 50);
    });
    vi.stubGlobal("fetch", fetchMock);

    const view = await render(makePaneHarness(email, [email]));
    const modeGroup = (): Element | null => view.container.querySelector('[data-testid="email-translate-mode-group"]');
    expect(modeGroup()).not.toBeNull();

    act(() => { buttonByText(view.container, uiT("en-US", "detail.rawTab"))?.click(); });
    await flush(4);
    expect(modeGroup()).not.toBeNull();
    expect(view.container.querySelector("iframe")).not.toBeNull();

    act(() => { buttonByText(view.container, uiT("en-US", "detail.plainLayout"))?.click(); });
    await flush(4);
    expect(modeGroup()).not.toBeNull();
    expect(view.container.textContent).toContain(plain);

    act(() => { buttonByText(view.container, uiT("en-US", "detail.cleanedTab"))?.click(); });
    await flush(4);
    expect(modeGroup()).not.toBeNull();

    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="translate-mode-translated"]')?.click(); });
    await flush(8);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).toContain("你好世界");
    expect(await runtimeStore.email_translations.count()).toBe(1);

    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="translate-mode-original"]')?.click(); });
    await flush(3);
    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="translate-mode-translated"]')?.click(); });
    await flush(5);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(view.container.textContent).toContain("你好世界");
    await unmount(view);

    const cachedView = await render(makePaneHarness(email, [email]));
    act(() => { cachedView.container.querySelector<HTMLButtonElement>('[data-testid="translate-mode-translated"]')?.click(); });
    await flush(6);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(cachedView.container.querySelector('[data-testid="email-translate-cached-badge"]')).not.toBeNull();
    expect(cachedView.container.textContent).toContain("你好世界");

    act(() => { cachedView.container.querySelector<HTMLButtonElement>('[data-testid="email-retranslate-btn"]')?.click(); });
    await flush(8);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(cachedView.container.textContent).toContain("你好世界二");
    expect(await runtimeStore.email_translations.count()).toBe(1);
    const records = await runtimeStore.email_translations.toArray();
    expect(records[0]?.translatedMarkdown).toContain("你好世界二");
    await unmount(cachedView);
  });
});

describe("Phase 5.10.1 home workspace sizing and detail pane collapse", () => {
  it("starts screen-height, pins to top, drags to 1500px, persists, and resets twice", async () => {
    await runtimeStore.emails.put(makeEmail({ id: "home-mail", subject: "Home workspace mail" }));
    uiActions.setViewportContext({ selected_email_id: "home-mail" });
    const view = await render(<HomePage locale="en-US" />);
    const canvas = view.container.querySelector<HTMLElement>('[data-testid="home-scroll-canvas"]');
    const workspace = view.container.querySelector<HTMLElement>('[data-testid="home-mail-workspace"]');
    expect(canvas).not.toBeNull();
    expect(workspace).not.toBeNull();
    expect(workspace?.className).toContain("shrink-0");
    expect(workspace?.getAttribute("data-min-height")).toBe("calc(100vh - 72px)");
    expect(workspace?.getAttribute("data-height-mode")).toBe("screen");

    Object.defineProperty(workspace as HTMLElement, "offsetTop", { configurable: true, value: 480 });
    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="workspace-scroll-top-btn"]')?.click(); });
    expect(canvas?.scrollTop).toBe(480);

    const handle = view.container.querySelector<HTMLElement>('[data-testid="workspace-bottom-resize-handle"]');
    expect(handle).not.toBeNull();
    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 100 });
    act(() => { window.dispatchEvent(mouseEvent("mousemove", { clientY: 880 })); });
    act(() => { window.dispatchEvent(mouseEvent("mouseup", {})); });
    await flush(3);
    expect(workspace?.style.height).toBe("1500px");
    expect(localStorage.getItem(WORKSPACE_HEIGHT_KEY)).toBe("1500");

    act(() => { (handle as HTMLElement).dispatchEvent(mouseEvent("dblclick", {})); });
    await flush(3);
    expect(localStorage.getItem(WORKSPACE_HEIGHT_KEY)).toBeNull();
    expect(workspace?.getAttribute("data-height-mode")).toBe("screen");

    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 100 });
    act(() => { window.dispatchEvent(mouseEvent("mousemove", { clientY: 580 })); });
    act(() => { window.dispatchEvent(mouseEvent("mouseup", {})); });
    await flush(3);
    expect(workspace?.style.height).toBe("1200px");
    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="workspace-reset-height-btn"]')?.click(); });
    await flush(3);
    expect(localStorage.getItem(WORKSPACE_HEIGHT_KEY)).toBeNull();
    await unmount(view);
  });

  it("auto-grows while holding at the bottom edge and stops on leave or mouseup", async () => {
    await runtimeStore.emails.put(makeEmail({ id: "auto-grow-mail", subject: "Auto grow mail" }));
    uiActions.setViewportContext({ selected_email_id: "auto-grow-mail" });
    const view = await render(<HomePage locale="en-US" />);
    const canvas = view.container.querySelector<HTMLElement>('[data-testid="home-scroll-canvas"]');
    const workspace = view.container.querySelector<HTMLElement>('[data-testid="home-mail-workspace"]');
    const handle = view.container.querySelector<HTMLElement>('[data-testid="workspace-bottom-resize-handle"]');
    expect(canvas).not.toBeNull();
    expect(workspace).not.toBeNull();
    expect(handle).not.toBeNull();
    const rect = { bottom: 800, height: 800, top: 0, left: 0, right: 1000, width: 1000, x: 0, y: 0, toJSON: () => ({}) } as unknown as DOMRect;
    Object.defineProperty(canvas as HTMLElement, "getBoundingClientRect", { configurable: true, value: () => rect });
    vi.useFakeTimers();
    try {
      dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 700 });
      act(() => { window.dispatchEvent(mouseEvent("mousemove", { clientY: 795 })); });
      expect(Number(localStorage.getItem(WORKSPACE_HEIGHT_KEY))).toBe(815);
      await act(async () => { vi.advanceTimersByTime(200); });
      const grown = Number(localStorage.getItem(WORKSPACE_HEIGHT_KEY));
      expect(grown).toBeGreaterThan(815);
      expect((canvas as HTMLElement).scrollTop).toBeGreaterThan(0);
      act(() => { window.dispatchEvent(mouseEvent("mousemove", { clientY: 400 })); });
      const stopped = Number(localStorage.getItem(WORKSPACE_HEIGHT_KEY));
      await act(async () => { vi.advanceTimersByTime(200); });
      expect(Number(localStorage.getItem(WORKSPACE_HEIGHT_KEY))).toBe(stopped);
      act(() => { window.dispatchEvent(mouseEvent("mouseup", {})); });
    } finally {
      vi.useRealTimers();
    }
    await unmount(view);
  });

  it("collapses the right summary pane to a 40px rail, fills the middle, and remembers the state", async () => {
    const email = makeEmail({ id: "collapse-mail" });
    const view = await render(makePaneHarness(email, [email]));
    const collapse = view.container.querySelector<HTMLButtonElement>('[data-testid="detail-right-pane-collapse"]');
    expect(collapse).not.toBeNull();
    act(() => { collapse?.click(); });
    await flush(4);
    const rail = view.container.querySelector<HTMLElement>('[data-testid="detail-right-pane-rail"]');
    expect(rail).not.toBeNull();
    expect(rail?.style.width).toBe("40px");
    expect(view.container.querySelector('[data-testid="detail-left-splitter"]')).toBeNull();
    const middle = rail?.previousElementSibling as HTMLElement | null;
    expect(middle?.className).toContain("flex-1");
    expect(localStorage.getItem(RIGHT_PANE_COLLAPSED_KEY)).toBe("1");
    await unmount(view);

    const remount = await render(makePaneHarness(email, [email]));
    expect(remount.container.querySelector('[data-testid="detail-right-pane-rail"]')).not.toBeNull();
    act(() => { remount.container.querySelector<HTMLButtonElement>('[data-testid="detail-right-pane-expand"]')?.click(); });
    await flush(4);
    expect(remount.container.querySelector('[data-testid="detail-right-pane-rail"]')).toBeNull();
    expect(remount.container.querySelector('[data-testid="detail-left-splitter"]')).not.toBeNull();
    expect(localStorage.getItem(RIGHT_PANE_COLLAPSED_KEY)).toBe("0");
    await unmount(remount);
  });
});

describe("Phase 5.10.1 event chain hard limit", () => {
  it("exports a hard limit of exactly 100 nodes", () => {
    expect(MAX_EVENT_CHAIN_NODES).toBe(100);
  });

  it("stops the live registry from appending node 101", () => {
    const chain = makeChain({ id: "chain-live", topicKey: normalizeTopicKey("Lease renewal"), title: "Lease renewal" });
    const nodes = Array.from({ length: MAX_EVENT_CHAIN_NODES }, (_entry, index) => makeNode({
      id: "live-seed-" + index,
      chainId: chain.id,
      title: "Seeded progress " + (index + 1),
      occurredAt: NOW + index * 1_000,
    }));
    const registry = new LiveEventChainRegistry({ chains: [chain], nodes });
    const decision = registry.resolveAndRegisterStage2Output({
      email: { id: "live-new-mail", sender: "leasing@agency.example", subject: "Lease renewal inspection", receivedAt: NOW + 200_000, specialType: "normal" },
      title: "Lease renewal inspection",
      topicKey: "Lease renewal",
      chainTitle: "Lease renewal",
      occurredAt: NOW + 200_000,
    });
    expect(decision.chainId).toBeNull();
    expect(registry.listRegisteredNodes()).toHaveLength(MAX_EVENT_CHAIN_NODES);
  });

  it("keeps reconcile from inserting node 101 while preserving the 100 existing nodes", async () => {
    const store = makeStore();
    await seedDefaultConfig(store);
    await seedFullChain(store, "chain-reconcile");
    const email = makeEmail({ id: "reconcile-mail", subject: "Lease renewal inspection", sender: "leasing@agency.example", receivedAt: NOW + 200_000 });
    await store.emails.put(email);
    await store.items.put(makeItem({
      id: "reconcile-item",
      emailId: email.id,
      title: "Inspection scheduled",
      summary: "The inspection is booked for Monday",
      receivedAt: NOW + 200_000,
      ext: { topic_key: "Lease renewal" },
    }));
    await reconcileEventChains(store, { nowMs: NOW + 200_000, outputLanguage: "en-US" });
    const chainNodes = await store.listEventNodes("chain-reconcile");
    expect(chainNodes).toHaveLength(MAX_EVENT_CHAIN_NODES);
    expect(chainNodes.some((node) => node.id === "node_reconcile-mail_reconcile-item")).toBe(false);
  });

  it("rejects manual, bind, merge, create, and direct writes over the cap with zero dirty writes", async () => {
    const store = makeStore();
    await seedDefaultConfig(store);
    const full = await seedFullChain(store, "chain-full");
    const before = await store.event_nodes.toArray();

    await expect(addStandaloneEventNode(store, {
      chainId: full.id,
      title: "Manual overflow",
      note: "Should not persist",
      occurredAt: NOW + 999_000,
    })).rejects.toBeInstanceOf(EventChainNodeLimitError);
    expect(await store.listEventNodes(full.id)).toHaveLength(MAX_EVENT_CHAIN_NODES);

    const bindMail = makeEmail({ id: "bind-mail", subject: "New bind email" });
    await store.emails.put(bindMail);
    await expect(bindEmailsToChain(store, full.id, [bindMail.id])).rejects.toBeInstanceOf(EventChainNodeLimitError);
    const fullAfterBind = await store.event_chains.get(full.id);
    expect(fullAfterBind?.boundEmailIds).toEqual([]);
    expect(await store.listEventNodes(full.id)).toHaveLength(MAX_EVENT_CHAIN_NODES);

    const source = await seedFullChain(store, "chain-source", 1);
    await expect(mergeEventChains(store, source.id, full.id)).rejects.toBeInstanceOf(EventChainNodeLimitError);
    expect(await store.event_chains.get(source.id)).toBeDefined();
    expect(await store.listEventNodes(full.id)).toHaveLength(MAX_EVENT_CHAIN_NODES);
    expect(await store.listEventNodes(source.id)).toHaveLength(1);

    const overflowEmails = Array.from({ length: MAX_EVENT_CHAIN_NODES + 1 }, (_entry, index) => makeEmail({
      id: "overflow-" + index,
      subject: "Overflow email " + index,
    }));
    await store.emails.bulkPut(overflowEmails);
    await expect(createChainFromEmail(store, {
      seedEmailId: "overflow-0",
      relatedEmailIds: overflowEmails.slice(1).map((email) => email.id),
      title: "Overflow chain",
    })).rejects.toBeInstanceOf(EventChainNodeLimitError);
    expect(await store.event_chains.count()).toBe(2);

    await expect(store.putEventNode(makeNode({
      id: "direct-overflow",
      chainId: full.id,
      title: "Direct overflow",
      occurredAt: NOW + 1_000_000,
    }))).rejects.toBeInstanceOf(EventChainNodeLimitError);
    const after = await store.event_nodes.toArray();
    expect(after).toHaveLength(before.length + 1);
    expect(after.some((node) => node.id === "direct-overflow")).toBe(false);
  });

  it("rejects an oversized Copilot proposal with a bilingual limit message", async () => {
    await seedFullChain(runtimeStore, "chain-copilot-full");
    const result = await executeToolCall({
      tool: "propose_event_chain_update",
      args: {
        rationale: "Overflow attempt",
        operations: [{
          action: "add_standalone_event",
          chainId: "chain-copilot-full",
          title: "Extra progress",
          note: "Over the cap",
        }],
      },
    }, "en-US");
    expect(result.proposal).toBeUndefined();
    expect(result.content).toContain(uiT("en-US", "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES }));
    expect(result.content).toContain(uiT("zh-CN", "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES }));
  });
});

describe("Phase 5.10.1 read-only related event chain tab", () => {
  it("lists chain mail and offline nodes chronologically, highlights the current mail, and hides off-chain", async () => {
    const current = makeEmail({ id: "chain-mail-a", subject: "Current chain mail" });
    const other = makeEmail({ id: "chain-mail-b", subject: "Earlier chain mail" });
    const offChain = makeEmail({ id: "off-chain-mail", subject: "Off chain mail" });
    const chain = makeChain({ id: "chain-related", title: "Lease renewal", boundEmailIds: [current.id, other.id] });
    const nodes: EventNodeRecord[] = [
      makeNode({ id: "node-offline", chainId: chain.id, emailId: null, title: "Phone call with agent", note: "Verbal confirmation", occurredAt: NOW - 3_000 }),
      makeNode({ id: "node-other", chainId: chain.id, emailId: other.id, itemId: "item-other", source: "email", title: "Earlier chain mail update", occurredAt: NOW - 2_000 }),
      makeNode({ id: "node-current", chainId: chain.id, emailId: current.id, itemId: "item-current", source: "email", title: "Current chain mail update", occurredAt: NOW - 1_000 }),
    ];
    const selected: string[] = [];
    const onSelectEmail = (emailId: string): void => { selected.push(emailId); };
    const view = await render(makePaneHarness(current, [current, other, offChain], [chain], nodes, onSelectEmail));
    const tab = view.container.querySelector<HTMLButtonElement>('[data-testid="detail-related-tab-chain"]');
    expect(tab).not.toBeNull();
    expect(tab?.textContent).toBe(uiT("en-US", "detail.relatedByChain", { count: 3 }));
    act(() => { tab?.click(); });
    await flush(4);
    const panel = view.container.querySelector('[data-testid="detail-related-chain-panel"]');
    expect(panel).not.toBeNull();
    expect(panel?.textContent).toContain("Phone call with agent");
    expect(panel?.textContent).toContain("Verbal confirmation");
    expect(panel?.querySelectorAll('[data-current-email="true"]')).toHaveLength(1);
    expect(panel?.querySelector('[data-current-email="true"]')?.textContent).toContain("Current chain mail update");
    const items = Array.from(panel?.querySelectorAll("li") ?? []);
    expect(items[0]?.textContent).toContain("Phone call with agent");
    expect(items[1]?.textContent).toContain("Earlier chain mail update");
    expect(items[2]?.textContent).toContain("Current chain mail update");
    expect(Array.from(panel?.querySelectorAll<HTMLButtonElement>("button") ?? []).every((button) => (button.getAttribute("data-testid") ?? "").startsWith("related-chain-mail-"))).toBe(true);

    const otherButton = panel?.querySelector<HTMLButtonElement>('[data-testid="related-chain-mail-chain-mail-b"]');
    expect(otherButton).not.toBeNull();
    act(() => { otherButton?.click(); });
    expect(selected).toEqual(["chain-mail-b"]);

    await rerender(view, makePaneHarness(offChain, [current, other, offChain], [chain], nodes, onSelectEmail));
    expect(view.container.querySelector('[data-testid="detail-related-tab-chain"]')).toBeNull();
    await unmount(view);
  });
});
