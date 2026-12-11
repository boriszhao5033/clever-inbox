import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  uiT,
  type ExtractedItem,
  type StoredEmail,
} from "../src/index";
import { buildTier3Messages } from "../src/core/prompts";
import { EmailDetailSplitPane } from "../src/ui/components/EmailDetailSplitPane";
import { TodayBriefingPanel } from "../src/ui/components/TodayBriefingPanel";
import { buildCopilotContext } from "../src/ui/copilot/copilotContext";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { COPILOT_TOOL_SPECS } from "../src/ui/copilot/copilotToolSpecs";
import { TOOL_NAMES } from "../src/ui/copilot/copilotTools";
import { HomePage } from "../src/ui/pages/HomePage";
import { SettingsPage } from "../src/ui/pages/SettingsPage";
import { store } from "../src/ui/services/runtime";
import { resolveIsDarkTheme, uiActions } from "../src/ui/state/uiStore";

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

const ROOT = process.cwd();
const RIGHT_RATIO_KEY = "ci.pane.detailRightSummaryRatio";
const RELATED_COLLAPSED_KEY = "ci.pane.detailRelatedCollapsed";
const THEME_KEY = "ci.theme";
const originalMatchMedia = window.matchMedia;

interface View {
  container: HTMLDivElement;
  root: Root;
}

const views: View[] = [];

function stubSystemDark(matches: boolean): void {
  const query = {
    matches,
    media: "(prefers-color-scheme: dark)",
    onchange: null,
    addListener: () => undefined,
    removeListener: () => undefined,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
    dispatchEvent: () => false,
  };
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: () => query,
  });
}

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 20);
      });
    });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  const view = { container, root };
  views.push(view);
  await flush();
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => {
    view.root.unmount();
  });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_phase54",
    accountName: "Phase 54 Account",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.id,
    sender: "sender@test.local",
    receivedAt: Date.UTC(2026, 0, 1),
    cleanMarkdown: "Phase 5.4 body",
    rawPlainText: "Phase 5.4 body",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "phase54-batch",
    isIgnored: false,
    ...overrides,
  };
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function mouseEvent(type: string, init: MouseEventInit): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
}

function dispatchMouse(target: EventTarget, type: string, init: MouseEventInit): void {
  act(() => {
    target.dispatchEvent(mouseEvent(type, init));
  });
}

function byCategory(container: ParentNode, id: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`[data-settings-category="${id}"]`);
}

async function resetRuntime(): Promise<void> {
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
  ]);
  await store.config.put({
    key: "active",
    config: createDefaultConfig({ uiLocale: "en-US" }),
    updatedAt: Date.now(),
  });
  uiActions.dismissOnboarding();
  uiActions.setActivePage("home");
  uiActions.setSettingsTab("keys");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null, active_project_id: null });
}

beforeEach(async () => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.body.style.userSelect = "";
  document.body.style.cursor = "";
  uiActions.setTheme("light");
  vi.restoreAllMocks();
  await resetRuntime();
});

afterEach(async () => {
  for (const view of views.splice(0)) {
    try {
      await act(async () => {
        view.root.unmount();
      });
      view.container.remove();
    } catch {
      // already unmounted
    }
  }
  document.body.style.userSelect = "";
  document.body.style.cursor = "";
  document.documentElement.classList.remove("dark");
  localStorage.clear();
  if (typeof originalMatchMedia === "function") {
    Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: originalMatchMedia });
  } else {
    Reflect.deleteProperty(window, "matchMedia");
  }
  vi.restoreAllMocks();
});

describe("Phase 5.4 Carbon visual tokens and three-state theme", () => {
  it("ships the Carbon surface palette and applies light, dark, and system themes", () => {
    const css = readFileSync(join(ROOT, "src", "ui", "styles.css"), "utf8");
    expect(css).toContain("@custom-variant dark");
    for (const token of [
      "#0d0f12", "#13161a", "#1a1e24", "#232830", "#292f39", "#282e38", "#21262e",
      "#2f3640", "#525c6b", "#5b6575", "#eceff4", "#9aa3b2", "#687182",
    ]) {
      expect(css).toContain(token);
    }

    uiActions.setTheme("dark");
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(resolveIsDarkTheme("dark")).toBe(true);

    uiActions.setTheme("light");
    expect(localStorage.getItem(THEME_KEY)).toBe("light");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    stubSystemDark(true);
    uiActions.setTheme("system");
    expect(localStorage.getItem(THEME_KEY)).toBe("system");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
    expect(resolveIsDarkTheme("system")).toBe(true);

    stubSystemDark(false);
    uiActions.setTheme("system");
    expect(document.documentElement.classList.contains("dark")).toBe(false);
    expect(resolveIsDarkTheme("system")).toBe(false);

    uiActions.toggleTheme();
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);
  });
});

describe("Phase 5.4 email detail splitter persistence and cleanup", () => {
  const email = makeEmail({ id: "detail-mail", subject: "Splitter mail" });
  const itemsByEmail = new Map<string, readonly ExtractedItem[]>();

  function harness(): ReactElement {
    return (
      <EmailDetailSplitPane
        email={email}
        allEmails={[email]}
        itemsByEmail={itemsByEmail}
        rules={[]}
        locale="en-US"
        onSelectEmail={() => undefined}
        onOpenClient={() => undefined}
      />
    );
  }

  it("drags, resets, collapses, persists, and cleans up listeners on unmount", async () => {
    const view = await render(harness());
    const splitter = view.container.querySelector<HTMLElement>('[data-testid="detail-right-splitter"]');
    expect(splitter).not.toBeNull();
    const summaryPane = splitter?.previousElementSibling as HTMLElement | null;
    expect(summaryPane?.style.flexBasis).toBe("58%");
    expect(localStorage.getItem(RIGHT_RATIO_KEY)).toBe("0.58");

    dispatchMouse(splitter as HTMLElement, "mousedown", { clientY: 100 });
    act(() => {
      window.dispatchEvent(mouseEvent("mousemove", { clientY: 220 }));
    });
    act(() => {
      window.dispatchEvent(mouseEvent("mouseup", {}));
    });
    await flush(2);
    expect(Number(localStorage.getItem(RIGHT_RATIO_KEY))).toBeGreaterThan(0.58);
    expect(document.body.style.userSelect).toBe("");
    expect(document.body.style.cursor).toBe("");

    act(() => {
      (splitter as HTMLElement).dispatchEvent(mouseEvent("dblclick", {}));
    });
    await flush(2);
    expect(localStorage.getItem(RIGHT_RATIO_KEY)).toBe("0.58");
    expect((splitter?.previousElementSibling as HTMLElement | null)?.style.flexBasis).toBe("58%");

    const toggle = view.container.querySelector<HTMLButtonElement>('[data-testid="detail-related-toggle"]');
    act(() => {
      toggle?.click();
    });
    await flush(3);
    expect(localStorage.getItem(RELATED_COLLAPSED_KEY)).toBe("1");
    expect(view.container.querySelector('[data-testid="detail-right-splitter"]')).toBeNull();
    await unmount(view);

    const remount = await render(harness());
    expect(remount.container.querySelector('[data-testid="detail-right-splitter"]')).toBeNull();
    await unmount(remount);

    localStorage.removeItem(RELATED_COLLAPSED_KEY);
    const dragView = await render(harness());
    const dragSplitter = dragView.container.querySelector<HTMLElement>('[data-testid="detail-right-splitter"]');
    dispatchMouse(dragSplitter as HTMLElement, "mousedown", { clientY: 100 });
    expect(document.body.style.userSelect).toBe("none");
    expect(document.body.style.cursor).toBe("row-resize");
    await unmount(dragView);
    expect(document.body.style.userSelect).toBe("");
    expect(document.body.style.cursor).toBe("");
    expect(() => {
      window.dispatchEvent(mouseEvent("mousemove", { clientY: 300 }));
    }).not.toThrow();
  });
});

describe("Phase 5.4 briefing resizing and home page scrolling", () => {
  it("collapses, drags with clamped bounds, resets, fits content, and persists", async () => {
    const view = await render(
      <TodayBriefingPanel reports={[]} hasEmails={true} locale="en-US" autoReportOnStartup={false} />,
    );
    const section = view.container.querySelector<HTMLElement>("section");
    const toggle = view.container.querySelector<HTMLButtonElement>('[data-testid="briefing-collapse-toggle"]');
    const body = () => view.container.querySelector<HTMLElement>('[data-testid="briefing-body"]');
    expect(body()?.style.height).toBe("220px");

    act(() => {
      toggle?.click();
    });
    await flush(3);
    expect(section?.getAttribute("data-collapsed")).toBe("true");
    expect(body()).toBeNull();
    expect(localStorage.getItem("ci.briefing.collapsed")).toBe("1");

    act(() => {
      toggle?.click();
    });
    await flush(3);
    expect(section?.getAttribute("data-collapsed")).toBe("false");
    const handle = view.container.querySelector<HTMLElement>('[data-testid="briefing-resize-handle"]');
    expect(handle).not.toBeNull();

    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 100 });
    act(() => {
      window.dispatchEvent(mouseEvent("mousemove", { clientY: 400 }));
    });
    act(() => {
      window.dispatchEvent(mouseEvent("mouseup", {}));
    });
    await flush(2);
    expect(body()?.style.height).toBe("520px");
    expect(localStorage.getItem("ci.briefing.height")).toBe("520");
    expect(document.body.style.userSelect).toBe("");

    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 100 });
    act(() => {
      window.dispatchEvent(mouseEvent("mousemove", { clientY: 2400 }));
    });
    act(() => {
      window.dispatchEvent(mouseEvent("mouseup", {}));
    });
    await flush(2);
    expect(body()?.style.height).toBe("720px");

    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 100 });
    act(() => {
      window.dispatchEvent(mouseEvent("mousemove", { clientY: -2000 }));
    });
    act(() => {
      window.dispatchEvent(mouseEvent("mouseup", {}));
    });
    await flush(2);
    expect(body()?.style.height).toBe("110px");

    act(() => {
      (handle as HTMLElement).dispatchEvent(mouseEvent("dblclick", {}));
    });
    await flush(2);
    expect(body()?.style.height).toBe("220px");
    expect(localStorage.getItem("ci.briefing.height")).toBe("220");

    const fit = view.container.querySelector<HTMLButtonElement>('[data-testid="briefing-fit-toggle"]');
    act(() => {
      fit?.click();
    });
    await flush(2);
    expect(localStorage.getItem("ci.briefing.fitContent")).toBe("1");
    expect(body()?.getAttribute("data-fit-content")).toBe("true");
    expect(body()?.style.maxHeight).toBe("none");

    act(() => {
      fit?.click();
    });
    await flush(2);
    expect(localStorage.getItem("ci.briefing.fitContent")).toBe("0");
  });

  it("keeps a single home scroll canvas and a stable three-column workspace after a tall briefing", async () => {
    localStorage.setItem("ci.briefing.height", "720");
    await store.emails.put(makeEmail({ id: "home-mail", subject: "Milestone three mail" }));
    uiActions.setViewportContext({ selected_email_id: "home-mail" });
    const view = await render(<HomePage locale="en-US" />);
    const canvas = view.container.querySelector<HTMLElement>('[data-testid="home-scroll-canvas"]');
    const workspace = view.container.querySelector<HTMLElement>('[data-testid="home-mail-workspace"]');
    expect(canvas).not.toBeNull();
    expect(canvas?.className).toContain("overflow-y-auto");
    expect(canvas?.className).toContain("ci-scroll");
    expect(workspace).not.toBeNull();
    expect(workspace?.getAttribute("data-min-height")).toBe("calc(100vh - 72px)");
    expect(workspace?.style.minHeight).toBe("calc(100vh - 72px)");
    expect(workspace?.textContent).toContain("Milestone three mail");
    expect(workspace?.querySelector('[data-pane-side="left"]')).not.toBeNull();
    expect(workspace?.querySelector('[data-testid="detail-left-splitter"]')).not.toBeNull();
  });
});

describe("Phase 5.4 bilingual settings search and appearance controls", () => {
  it("renders seven categories, switches content, toggles themes, and filters bilingually", async () => {
    stubSystemDark(false);
    const view = await render(<SettingsPage locale="en-US" />);
    const categoryButtons = () => Array.from(view.container.querySelectorAll<HTMLButtonElement>("[data-settings-category]"));
    expect(categoryButtons().map((button) => button.getAttribute("data-settings-category")).sort()).toEqual([
      "accounts", "advanced", "general", "keys", "maintenance", "models", "prompts",
    ]);

    act(() => {
      byCategory(view.container, "models")?.click();
    });
    await flush(3);
    expect(view.container.textContent).toContain(uiT("en-US", "settings.section.models"));

    act(() => {
      byCategory(view.container, "general")?.click();
    });
    await flush(3);
    expect(view.container.textContent).toContain(uiT("en-US", "settings.section.general"));
    expect(view.container.querySelector('[data-testid="theme-light"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="theme-dark"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="theme-system"]')).not.toBeNull();

    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="theme-dark"]')?.click();
    });
    expect(localStorage.getItem(THEME_KEY)).toBe("dark");
    expect(document.documentElement.classList.contains("dark")).toBe(true);

    act(() => {
      view.container.querySelector<HTMLButtonElement>('[data-testid="theme-system"]')?.click();
    });
    expect(localStorage.getItem(THEME_KEY)).toBe("system");
    expect(document.documentElement.classList.contains("dark")).toBe(false);

    const search = view.container.querySelector<HTMLInputElement>('[data-testid="settings-search-input"]');
    expect(search).not.toBeNull();
    const typeQuery = async (value: string): Promise<void> => {
      act(() => {
        setInputValue(search as HTMLInputElement, value);
      });
      await flush(3);
    };

    await typeQuery("重跑");
    expect(categoryButtons().map((button) => button.getAttribute("data-settings-category"))).toEqual(["maintenance"]);
    expect(view.container.textContent).toContain(uiT("en-US", "settings.tab.maintenance"));

    await typeQuery("最早");
    expect(categoryButtons().map((button) => button.getAttribute("data-settings-category"))).toEqual(["accounts"]);

    await typeQuery("limit");
    expect(categoryButtons().map((button) => button.getAttribute("data-settings-category"))).toEqual(["advanced"]);

    await typeQuery("timezone");
    expect(categoryButtons().map((button) => button.getAttribute("data-settings-category"))).toEqual(["general"]);

    await typeQuery("no-such-settings-keyword");
    expect(categoryButtons()).toHaveLength(0);
    expect(view.container.textContent).toContain(uiT("en-US", "settings.search.empty"));

    await typeQuery("");
    expect(categoryButtons()).toHaveLength(7);
  });
});

describe("Phase 5.4 documentation and AI interface parity guards", () => {
  const specPath = join(ROOT, "docs", "AI_INTERFACE_SPEC.md");
  const specText = readFileSync(specPath, "utf8");

  it("keeps registered tools, runtime prompts, specs, and the AI spec in exact parity", () => {
    expect(TOOL_NAMES).toHaveLength(19);
    const specNames = COPILOT_TOOL_SPECS.map((spec) => spec.name);
    expect([...TOOL_NAMES].sort()).toEqual([...specNames].sort());
    expect(new Set(TOOL_NAMES).size).toBe(TOOL_NAMES.length);

    const systemPrompt = buildCopilotContext("en-US", null).systemPrompt;
    for (const spec of COPILOT_TOOL_SPECS) {
      expect(spec.summary.trim().length).toBeGreaterThan(0);
      expect(spec.args.trim().length).toBeGreaterThan(0);
      expect(spec.returns.trim().length).toBeGreaterThan(0);
      expect(JSON.stringify(spec)).toContain(spec.name);
      expect(systemPrompt).toContain(spec.name);
      expect(specText).toContain(spec.name);
    }

    const headingMatches = Array.from(specText.matchAll(/^### 2\.\d+ `([^`]+)`/gm));
    const documented = headingMatches.map((match) => match[1] ?? "");
    expect(documented).toHaveLength(19);
    expect(new Set(documented).size).toBe(documented.length);
    expect([...documented].sort()).toEqual([...TOOL_NAMES].sort());
  });

  it("serves the AI interface spec on demand while the default manual stays user-facing", async () => {
    const aiSpec = await executeToolCall(
      { tool: "read_manual", args: { source: "ai_spec", query: "propose_local_cleanup" } },
      "en-US",
    );
    expect(aiSpec.content).toContain("propose_local_cleanup");
    expect(aiSpec.content).toContain("propose-then-confirm");

    const manual = await executeToolCall(
      { tool: "read_manual", args: { query: "propose_local_cleanup" } },
      "en-US",
    );
    expect(manual.content.length).toBeGreaterThan(0);
    expect(manual.content).not.toBe(aiSpec.content);
    expect(manual.content).not.toContain("### 2.8");
  });

  it("keeps manuals and UI dictionaries free of internal developer jargon", () => {
    const forbidden = /\bTombstone\b|\bIndexedDB\b|\bMIME\b|Tier\s*[123]|\bJSON\b|\bSchema\b|\bPatch\b|\bCron\b|\bAdapter\b|\bDOM\b|\bruleId\b|\bitemId\b|\bemailId\b|\bimportanceScore\b|\bverifyMap\b/;
    const files = [
      join(ROOT, "src", "docs", "MANUAL.zh-CN.md"),
      join(ROOT, "src", "docs", "MANUAL.en-US.md"),
      ...readdirSync(join(ROOT, "src", "i18n"))
        .filter((name) => /^ui.*\.ts$/.test(name))
        .map((name) => join(ROOT, "src", "i18n", name)),
    ];
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      expect(forbidden.test(text), `${file} leaked internal developer jargon`).toBe(false);
    }
  });

  it("keeps Tier 3 report prompts explicitly free of internal field names", () => {
    const messages = buildTier3Messages("[]", createDefaultConfig({ uiLocale: "en-US" }), { truncatedCount: 0 });
    const system = messages[0]?.content ?? "";
    expect(system).toContain("never expose internal development field names");
    for (const forbidden of ["ruleId", "itemId", "importanceScore"]) {
      expect(system).toContain(forbidden);
    }
    expect(system).toContain("Do not write");
  });
});