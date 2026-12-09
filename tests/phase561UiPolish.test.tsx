import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  uiT,
  type StoredEmail,
} from "../src/index";
import App from "../src/ui/App";
import { GeneralPrefsSection } from "../src/ui/components/GeneralPrefsSection";
import { CopilotSidebar } from "../src/ui/copilot/CopilotSidebar";
import { buildCopilotContext } from "../src/ui/copilot/copilotContext";
import { SettingsPage } from "../src/ui/pages/SettingsPage";
import { store } from "../src/ui/services/runtime";
import {
  CHAT_STORAGE_KEY,
  chatActions,
  createTurn,
  getChatSnapshot,
} from "../src/ui/state/chatStore";
import { getUiSnapshot, uiActions } from "../src/ui/state/uiStore";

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

interface View {
  container: HTMLDivElement;
  root: Root;
}

const views: View[] = [];

async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 15);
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

function byTestId<T extends HTMLElement>(container: ParentNode, id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

function byCategory(container: ParentNode, id: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`[data-settings-category="${id}"]`);
}

function buttonByText(container: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => (button.textContent ?? "").trim() === label,
  );
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "account1",
    accountName: "Account One",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.id,
    sender: "sender@test.local",
    receivedAt: Date.UTC(2026, 11, 8, 12, 0, 0),
    cleanMarkdown: "Body",
    rawPlainText: "Body",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "phase561-batch",
    isIgnored: false,
    ...overrides,
  };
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
    store.event_chains.clear(),
    store.event_nodes.clear(),
  ]);
  await store.config.put({
    key: "active",
    config: createDefaultConfig({ uiLocale: "zh-CN" }),
    updatedAt: Date.now(),
  });
  uiActions.dismissOnboarding();
  uiActions.setActivePage("home");
  uiActions.setSettingsTab("keys");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null, active_project_id: null });
}

function resetChatToEmptySession(): void {
  chatActions.createSession();
  const activeId = getChatSnapshot().activeSessionId;
  for (const session of [...getChatSnapshot().sessions]) {
    if (session.id !== activeId) chatActions.deleteSession(session.id);
  }
}

beforeEach(async () => {
  localStorage.clear();
  localStorage.removeItem(CHAT_STORAGE_KEY);
  document.documentElement.classList.remove("dark");
  vi.restoreAllMocks();
  await resetRuntime();
  resetChatToEmptySession();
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
  uiActions.dismissOnboarding();
  uiActions.setActivePage("home");
  uiActions.setSettingsTab("keys");
  uiActions.setViewportContext({ selected_email_id: null, active_account: null, active_project_id: null });
  document.documentElement.classList.remove("dark");
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("Phase 5.6.1 carbon copy removal and theme labels", () => {
  it("drops the Carbon copy from settings copy and manuals while keeping bilingual theme labels", async () => {
    for (const relative of [
      join("src", "i18n", "uiSettingsZh.ts"),
      join("src", "i18n", "uiSettingsEn.ts"),
      join("src", "docs", "MANUAL.zh-CN.md"),
      join("src", "docs", "MANUAL.en-US.md"),
    ]) {
      const text = readFileSync(join(ROOT, relative), "utf8");
      expect(text).not.toContain("Carbon");
    }

    expect(uiT("zh-CN", "pref.themeDark")).toBe("深色");
    expect(uiT("en-US", "pref.themeDark")).toBe("Dark");
    expect(uiT("zh-CN", "pref.appearanceHint")).toContain("浅色、深色");
    expect(uiT("en-US", "pref.appearanceHint").toLowerCase()).toContain("light, dark");

    const view = await render(<GeneralPrefsSection locale="zh-CN" />);
    await flush(4);
    expect(view.container.textContent ?? "").not.toContain("Carbon");
    const darkButton = byTestId<HTMLButtonElement>(view.container, "theme-dark");
    expect(darkButton).not.toBeNull();
    expect((darkButton?.textContent ?? "").trim()).toBe("深色");
    await unmount(view);
  });
});

describe("Phase 5.6.1 AI output language and timezone selectors", () => {
  it("reflects the stored language, exposes all options, and saves the detected timezone", async () => {
    await store.config.put({
      key: "active",
      config: createDefaultConfig({ uiLocale: "en-US", outputLanguage: "zh-CN", timezone: "Asia/Shanghai" }),
      updatedAt: Date.now(),
    });

    const view = await render(<SettingsPage locale="zh-CN" />);
    act(() => {
      byCategory(view.container, "general")?.click();
    });
    await flush(4);
    expect(byTestId(view.container, "general-prefs-section")).not.toBeNull();

    const select = byTestId<HTMLSelectElement>(view.container, "pref-ai-language-select");
    expect(select).not.toBeNull();
    expect(select?.value).toBe("zh-CN");
    const optionValues = select === null ? [] : Array.from(select.options).map((option) => option.value);
    for (const value of ["follow", "zh-CN", "zh-TW", "en-US", "ja-JP", "ko-KR", "fr-FR", "de-DE", "es-ES", "__custom__"]) {
      expect(optionValues).toContain(value);
    }

    act(() => {
      if (select !== null) setSelectValue(select, "__custom__");
    });
    await flush(4);
    const customInput = byTestId<HTMLInputElement>(view.container, "pref-ai-language-custom-input");
    expect(customInput).not.toBeNull();
    expect(customInput?.value).toBe("zh-CN");

    const search = byTestId<HTMLInputElement>(view.container, "pref-timezone-search");
    const autoButton = byTestId<HTMLButtonElement>(view.container, "pref-timezone-auto");
    expect(search).not.toBeNull();
    expect(autoButton).not.toBeNull();
    expect(byTestId(view.container, "pref-timezone-selected")?.textContent ?? "").toContain("Asia/Shanghai");
    const initialOptions = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="option"]')).map(
      (option) => option.textContent ?? "",
    );
    expect(
      initialOptions.some((text) => /\(UTC[+-]\d{2}:\d{2}\) Australia\/Sydney/.test(text)),
    ).toBe(true);

    act(() => {
      if (search !== null) setInputValue(search, "Tokyo");
    });
    await flush(4);
    const optionsAfterSearch = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[role="option"]'));
    const tokyoOption = optionsAfterSearch.find((option) => (option.textContent ?? "").includes("Asia/Tokyo"));
    expect(tokyoOption).toBeDefined();
    expect(optionsAfterSearch.some((option) => (option.textContent ?? "").includes("Australia/Sydney"))).toBe(false);

    act(() => {
      tokyoOption?.click();
    });
    await flush(4);
    expect(byTestId(view.container, "pref-timezone-selected")?.textContent ?? "").toContain("Asia/Tokyo");

    act(() => {
      byTestId<HTMLButtonElement>(view.container, "pref-timezone-auto")?.click();
    });
    await flush(4);
    const saveButton = buttonByText(view.container, uiT("zh-CN", "settings.saveGeneral"));
    expect(saveButton).toBeDefined();
    await act(async () => {
      saveButton?.click();
    });
    await flush(8);

    const detected = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    expect((await store.getConfig()).global.timezone).toBe(detected);
    await unmount(view);
  });
});

describe("Phase 5.6.1 close button, Escape guard, and copilot detach", () => {
  it("closes via the header button and clears the copilot untrusted block", async () => {
    const email = makeEmail({ id: "account1::a2c30a8111deadbeef", subject: "Quarterly Budget Review" });
    await store.emails.put(email);
    uiActions.dismissOnboarding();
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: email.id, active_account: null, active_project_id: null });

    const view = await render(<App />);
    await flush(8);
    const closeButton = byTestId<HTMLButtonElement>(view.container, "detail-close-btn");
    expect(closeButton).not.toBeNull();
    const closeLabel = closeButton?.getAttribute("title") ?? closeButton?.getAttribute("aria-label") ?? "";
    expect(closeLabel).toContain("关闭当前邮件 (Esc)");

    act(() => {
      closeButton?.click();
    });
    await flush(6);
    expect(getUiSnapshot().viewportContext.selected_email_id).toBeNull();
    expect(view.container.textContent ?? "").toContain("未选择邮件");
    expect(buildCopilotContext("zh-CN", null).untrustedEmailBlock).toBeNull();

    act(() => {
      uiActions.setViewportContext({ selected_email_id: email.id });
    });
    await flush(6);
    expect(getUiSnapshot().viewportContext.selected_email_id).toBe(email.id);

    act(() => {
      document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await flush(6);
    expect(getUiSnapshot().viewportContext.selected_email_id).toBeNull();

    act(() => {
      uiActions.setViewportContext({ selected_email_id: email.id });
    });
    await flush(6);
    const guardInput = document.createElement("input");
    document.body.appendChild(guardInput);
    act(() => {
      guardInput.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });
    await flush(4);
    expect(getUiSnapshot().viewportContext.selected_email_id).toBe(email.id);
    guardInput.remove();
    await unmount(view);
  });
});

describe("Phase 5.6.1 copilot status and context polish", () => {
  it("reports a 7% empty baseline, disables compression, then enables it after history", async () => {
    const view = await render(<CopilotSidebar locale="zh-CN" />);
    await flush(6);

    const usage = Array.from(view.container.querySelectorAll<HTMLSpanElement>("span[title]")).find((span) =>
      (span.getAttribute("title") ?? "").includes("基础指令与工具基线占比"),
    );
    expect(usage).toBeDefined();
    expect(usage?.textContent ?? "").toContain("7%");
    const breakdownTitle = usage?.getAttribute("title") ?? "";
    expect(breakdownTitle).toContain("基础指令与工具基线占比");
    expect(breakdownTitle).toContain("当前焦点上下文占比");
    expect(breakdownTitle).toContain("当前对话消息占比");

    const compressButton = buttonByText(view.container, uiT("zh-CN", "copilot.compress"));
    expect(compressButton).toBeDefined();
    expect(compressButton?.disabled).toBe(true);
    expect(compressButton?.title ?? "").toContain("暂无可压缩的对话历史");

    const sessionId = getChatSnapshot().activeSessionId;
    act(() => {
      chatActions.appendTurn(sessionId, createTurn("user", "u".repeat(150)));
      chatActions.appendTurn(sessionId, createTurn("assistant", "a".repeat(150)));
    });
    await flush(4);
    const enabledCompress = buttonByText(view.container, uiT("zh-CN", "copilot.compress"));
    expect(enabledCompress).toBeDefined();
    expect(enabledCompress?.disabled).toBe(false);
    await unmount(view);
  });

  it("shows the selected subject instead of the raw id and detaches it", async () => {
    const email = makeEmail({ id: "account1::a2c30a8111deadbeef", subject: "Quarterly Budget Review" });
    await store.emails.put(email);
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: email.id, active_account: null, active_project_id: null });

    const view = await render(<CopilotSidebar locale="zh-CN" />);
    await flush(6);
    const badge = Array.from(view.container.querySelectorAll<HTMLSpanElement>("span")).find((span) =>
      (span.textContent ?? "").includes("正在查看"),
    );
    expect(badge).toBeDefined();
    expect(badge?.textContent ?? "").toContain("Quarterly Budget Review");
    expect(badge?.textContent ?? "").not.toContain("account1::a2c30a8111");

    const detach = byTestId<HTMLButtonElement>(view.container, "copilot-detach-email");
    expect(detach).not.toBeNull();
    act(() => {
      detach?.click();
    });
    await flush(4);
    expect(getUiSnapshot().viewportContext.selected_email_id).toBeNull();
    await unmount(view);
  });

  it("hides the stale subject in the badge when the active page is no longer home", async () => {
    const email = makeEmail({ id: "account1::a2c30a8111deadbeef", subject: "Quarterly Budget Review" });
    await store.emails.put(email);
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: email.id, active_account: null, active_project_id: null });
    uiActions.setActivePage("settings");

    const view = await render(<CopilotSidebar locale="zh-CN" />);
    await flush(6);
    expect(getUiSnapshot().viewportContext.current_page).toBe("settings");
    expect(getUiSnapshot().viewportContext.selected_email_id).toBe(email.id);
    const badge = Array.from(view.container.querySelectorAll<HTMLSpanElement>("span")).find((span) =>
      (span.textContent ?? "").includes("正在查看"),
    );
    expect(badge).toBeDefined();
    expect(badge?.textContent ?? "").not.toContain("Quarterly Budget Review");
    await unmount(view);
  });
});