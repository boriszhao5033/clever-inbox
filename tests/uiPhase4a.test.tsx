import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it } from "vitest";
import {
  CleverInboxStore,
  createCoreQueries,
  createDefaultConfig,
  MockAdapter,
  uiT,
} from "../src/index";
import App from "../src/ui/App";
import { SafeMarkdown } from "../src/ui/components/SafeMarkdown";
import { estimateHistoryScope } from "../src/ui/services/historyEstimator";
import { buildBlankKeyTemplate, importKeyFileText } from "../src/ui/services/keyFile";
import { store as runtimeStore } from "../src/ui/services/runtime";
import { getTokenSnapshot, tokenActions } from "../src/ui/state/tokenStore";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

const ROOT = process.cwd();
const SRC = join(ROOT, "src");
const MARKDOWN = "<script>alert(1)</script>\n\n[bad](javascript:alert(1)) [ok](https://example.com)";

function readText(path: string): string {
  return readFileSync(path, "utf8");
}

function walk(dir: string, pattern: RegExp): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) files.push(...walk(full, pattern));
    else if (pattern.test(entry)) files.push(full);
  }
  return files;
}

function rel(full: string): string {
  return full.slice(ROOT.length + 1).replace(/\\/g, "/");
}

function loc(text: string): number {
  const lines = text.split(/\r?\n/);
  if (lines[lines.length - 1] === "") lines.pop();
  return lines.length;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 25);
      });
    });
  }
}

interface View {
  container: HTMLDivElement;
  root: Root;
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return { container, root };
}

async function unmount(view: View): Promise<void> {
  await act(async () => {
    view.root.unmount();
  });
  view.container.remove();
}

describe("Phase 4A static compliance", () => {
  const srcFiles = walk(SRC, /\.(ts|tsx)$/);
  const uiFiles = srcFiles.filter((file) => rel(file).startsWith("src/ui/"));
  it("keeps every source file below 250 lines", () => {
    expect(srcFiles.filter((file) => loc(readText(file)) >= 250).map(rel)).toEqual([]);
  });
  it("avoids unsafe types, ignore markers, deep imports and forbidden styling in ui", () => {
    const banned = new RegExp("\\bany\\b|@ts" + "-ignore|@ts" + "-expect-error");
    const deep = /from\s+["'][^"'\n]*(?:core|adapters|types|i18n)\//;
    const style = new RegExp("rounded-(?:md|lg|xl|2xl|full)|backdrop" + "-blur|bg" + "-gradient-");
    const offenders = uiFiles.filter((file) => {
      const text = readText(file);
      return banned.test(text) || deep.test(text) || style.test(text);
    });
    expect(offenders.map(rel)).toEqual([]);
  });
  it("keeps i18n copy and manuals free of developer jargon", () => {
    const targets = [
      "src/i18n/uiShellEn.ts",
      "src/i18n/uiShellZh.ts",
      "src/i18n/uiSettingsEn.ts",
      "src/i18n/uiSettingsZh.ts",
      "src/i18n/uiWorkspaceEn.ts",
      "src/i18n/uiWorkspaceZh.ts",
      "src/i18n/uiCopilotEn.ts",
      "src/i18n/uiCopilotZh.ts",
      "src/i18n/uiBriefingEn.ts",
      "src/i18n/uiBriefingZh.ts",
      "src/docs/MANUAL.zh-CN.md",
      "src/docs/MANUAL.en-US.md",
    ];
    const jargon = /\bJSON\b|\bSchema\b|Tier [123]|IndexedDB|\bPatch\b|\bCron\b|\bAdapter\b/;
    expect(targets.filter((target) => jargon.test(readText(join(ROOT, target))))).toEqual([]);
  });
});

describe("key file template and import", () => {
  const stores: CleverInboxStore[] = [];
  afterEach(async () => {
    for (const store of stores.splice(0)) await store.delete();
  });
  it("builds an empty template and imports primary-for-all without leaking keys", async () => {
    const secret = "sk-phase4a-secret-001";
    const template = JSON.parse(buildBlankKeyTemplate()) as {
      primary: { apiKey: string };
      slots: Record<string, { apiKey: string }>;
    };
    expect(template.primary.apiKey).toBe("");
    expect(Object.values(template.slots).every((slot) => slot.apiKey === "")).toBe(true);
    template.primary.apiKey = secret;
    const store = new CleverInboxStore("TestPhase4ADB");
    stores.push(store);
    const queries = createCoreQueries(store, "en-US");
    const result = await importKeyFileText(JSON.stringify(template), store);
    expect(result.importedCount).toBe(8);
    const masked = await queries.listMaskedSlots();
    expect(masked).toHaveLength(8);
    expect(masked.find((row) => row.slot === "tier1")?.hasApiKey).toBe(true);
    const secondary = masked.filter((row) => row.slot !== "tier1");
    expect(secondary).toHaveLength(7);
    expect(secondary.every((row) => row.usePrimarySlot)).toBe(true);
    expect(JSON.stringify(masked)).not.toContain(secret);
    expect(masked.some((row) => "apiKey" in row)).toBe(false);
  });
});

describe("history scope estimator", () => {
  it("estimates a zero-cost scope and writes no mail", async () => {
    const store = new CleverInboxStore("TestPhase4AHistory");
    try {
      const result = await estimateHistoryScope({
        adapter: new MockAdapter(),
        config: createDefaultConfig(),
        range: "all",
      });
      expect(result.total).toBe(6);
      expect(result.otp).toBe(1);
      expect(result.image).toBe(1);
      expect(result.normal).toBe(4);
      expect(result.minTokens).toBeGreaterThan(0);
      expect(result.maxTokens).toBeGreaterThanOrEqual(result.minTokens);
      expect(await store.emails.count()).toBe(0);
    } finally {
      await store.delete();
    }
  });
  it("throws AbortError immediately for an aborted signal", async () => {
    const controller = new AbortController();
    controller.abort();
    await expect(
      estimateHistoryScope({
        adapter: new MockAdapter(),
        config: createDefaultConfig(),
        range: "all",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});

describe("token soft cap and SafeMarkdown", () => {
  it("enforces the default soft cap and allows a manual override", () => {
    tokenActions.resetTodayUsage();
    tokenActions.setDailySoftCap(200_000);
    expect(getTokenSnapshot().dailySoftCap).toBe(200_000);
    expect(getTokenSnapshot().isSoftCapReached).toBe(false);
    tokenActions.recordTokens(200_000);
    expect(getTokenSnapshot().isSoftCapReached).toBe(true);
    tokenActions.overrideTodayCap();
    expect(getTokenSnapshot().isSoftCapReached).toBe(false);
  });
  it("sanitizes scripts and unsafe links while rendering https links", async () => {
    const view = await render(<SafeMarkdown content={MARKDOWN} />);
    const { container } = view;
    expect(container.querySelector("script")).toBeNull();
    expect(container.querySelector('a[href^="javascript"]')).toBeNull();
    const degraded = Array.from(container.querySelectorAll("span")).find((el) => el.textContent === "bad");
    expect(degraded).toBeTruthy();
    const link = container.querySelector('a[href="https://example.com"]');
    expect(link).not.toBeNull();
    expect(link?.getAttribute("rel")).toBe("noopener noreferrer");
    await unmount(view);
  });
});

describe("first-run onboarding and pane persistence", () => {
  it("shows onboarding step 0 and restores pane collapse from storage", async () => {
    localStorage.clear();
    await runtimeStore.getConfig("en-US");
    const first = await render(<App />);
    await flush();
    const buttons = Array.from(first.container.querySelectorAll("button"));
    expect(buttons.some((button) => button.textContent?.includes(uiT("en-US", "onboarding.step0.langZh")))).toBe(true);
    expect(buttons.some((button) => button.textContent?.includes(uiT("en-US", "onboarding.step0.langEn")))).toBe(true);
    const collapse = buttons.find((button) => button.getAttribute("aria-label") === uiT("en-US", "top.collapseSidebar"));
    expect(collapse).toBeTruthy();
    await act(async () => {
      collapse?.click();
    });
    const stored = JSON.parse(localStorage.getItem("ci.pane.copilot") ?? "{}") as { collapsed?: boolean };
    expect(stored.collapsed).toBe(true);
    await unmount(first);
    const second = await render(<App />);
    await flush();
    const expand = second.container.querySelector(`button[aria-label="${uiT("en-US", "top.expandSidebar")}"]`);
    expect(expand).not.toBeNull();
    await unmount(second);
  });
});