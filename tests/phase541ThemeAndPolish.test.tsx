import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDefaultConfig,
  uiT,
  type StoredEmail,
  type StoredReport,
} from "../src/index";
import { EmailDetailSplitPane } from "../src/ui/components/EmailDetailSplitPane";
import { TodayBriefingPanel } from "../src/ui/components/TodayBriefingPanel";
import { SettingsPage } from "../src/ui/pages/SettingsPage";
import { store } from "../src/ui/services/runtime";
import { uiActions } from "../src/ui/state/uiStore";
import {
  ACCENT_PRESETS,
  buildAccentShadeSteps,
  contrastRatio,
  deriveAccentVariables,
  normalizeHexColor,
  resolveSafeAccentHex,
} from "../src/ui/theme/accentPalette";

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
const ACCENT_KEY = "ci.accentColor";
const LIGHT_CANVAS = "#FFFFFF";
const DARK_CANVAS = "#1A1E24";
const DARK_BORDER_CANVAS = "#13161A";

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

function mouseEvent(type: string, init: MouseEventInit): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
}

function dispatchMouse(target: EventTarget, type: string, init: MouseEventInit): void {
  act(() => {
    target.dispatchEvent(mouseEvent(type, init));
  });
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function byCategory(container: ParentNode, id: string): HTMLButtonElement | null {
  return container.querySelector<HTMLButtonElement>(`[data-settings-category="${id}"]`);
}

function byTestId<T extends HTMLElement>(container: ParentNode, id: string): T | null {
  return container.querySelector<T>(`[data-testid="${id}"]`);
}

function buttonByText(container: ParentNode, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll<HTMLButtonElement>("button")).find(
    (button) => (button.textContent ?? "").trim() === label,
  );
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acct_phase541",
    accountName: "Phase 541 Account",
    folderName: "Inbox",
    folderType: "inbox",
    subject: overrides.id,
    sender: "sender@test.local",
    receivedAt: Date.UTC(2026, 1, 1),
    cleanMarkdown: "Phase 5.4.1 body",
    rawPlainText: "Phase 5.4.1 body",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "phase541-batch",
    isIgnored: false,
    ...overrides,
  };
}

function makeReport(overrides: Partial<StoredReport> = {}): StoredReport {
  return {
    id: "report_phase541",
    createdAt: Date.now(),
    markdown: "## Briefing\n\nA short summary for the test.",
    coveredFromTs: Date.now() - 3_600_000,
    coveredToTs: Date.now(),
    itemIds: [],
    outputLanguage: "en-US",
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

beforeEach(async () => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.documentElement.removeAttribute("style");
  document.body.style.userSelect = "";
  document.body.style.cursor = "";
  uiActions.setTheme("light");
  uiActions.resetAccentColor();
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
  vi.restoreAllMocks();
});

describe("Phase 5.4.1 adaptive accent palette contrast hierarchy", () => {
  const extremeLights = ["#FFF700", "#E0FFFF", "#FFFFFF"];
  const extremeDarks = ["#050814", "#000000", "#1A1D20"];
  const anchors = ["#0067C0", "#495057"];
  const palette = [...extremeLights, ...extremeDarks, ...anchors, ...ACCENT_PRESETS.map((preset) => preset.hex)];

  it("keeps primary, text, and border contrast above the light and dark thresholds", () => {
    for (const hex of palette) {
      const light = deriveAccentVariables(hex, false);
      expect(contrastRatio(light["--accent-primary"], LIGHT_CANVAS), `${hex} light primary`).toBeGreaterThanOrEqual(3.3);
      expect(contrastRatio(light["--accent-text"], LIGHT_CANVAS), `${hex} light text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(light["--accent-border"], LIGHT_CANVAS), `${hex} light border`).toBeGreaterThanOrEqual(3.0);

      const dark = deriveAccentVariables(hex, true);
      expect(contrastRatio(dark["--accent-primary"], DARK_CANVAS), `${hex} dark primary`).toBeGreaterThanOrEqual(3.3);
      expect(contrastRatio(dark["--accent-text"], DARK_CANVAS), `${hex} dark text`).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(dark["--accent-border"], DARK_BORDER_CANVAS), `${hex} dark border`).toBeGreaterThanOrEqual(3.0);
    }
  });

  it("chooses an adaptive on-primary ink that always clears 4.5:1 on the real primary", () => {
    for (const hex of palette) {
      for (const isDark of [false, true]) {
        const vars = deriveAccentVariables(hex, isDark);
        expect(["#ffffff", "#0f1216"]).toContain(vars["--accent-on-primary"]);
        expect(contrastRatio(vars["--accent-primary"], vars["--accent-on-primary"]), `${hex} on-primary ${isDark}`).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("emits 0.10 and 0.17 subtle alpha in light and dark modes", () => {
    for (const hex of palette) {
      expect(deriveAccentVariables(hex, false)["--accent-subtle-bg"]).toMatch(/,\s*0\.10\)/);
      expect(deriveAccentVariables(hex, true)["--accent-subtle-bg"]).toMatch(/,\s*0\.17\)/);
    }
  });

  it("normalizes short and long hex input and falls back to the default blue", () => {
    expect(normalizeHexColor("#06c")).toBe("#0066CC");
    expect(normalizeHexColor("0067c0")).toBe("#0067C0");
    expect(normalizeHexColor("#12")).toBeNull();
    expect(normalizeHexColor("#zzzzzz")).toBeNull();
    expect(resolveSafeAccentHex("#12")).toBe("#0067C0");
    expect(resolveSafeAccentHex("#zzzzzz")).toBe("#0067C0");
    expect(resolveSafeAccentHex(null)).toBe("#0067C0");
    expect(resolveSafeAccentHex(undefined)).toBe("#0067C0");
    expect(buildAccentShadeSteps("#0067C0")).toHaveLength(5);
  });
});

describe("Phase 5.4.1 settings accent presets, custom picker, and persistence", () => {
  async function openGeneral(): Promise<View> {
    const view = await render(<SettingsPage locale="zh-CN" />);
    act(() => {
      byCategory(view.container, "general")?.click();
    });
    await flush(3);
    expect(view.container.querySelector('[data-testid="general-prefs-section"]')).not.toBeNull();
    return view;
  }

  it("matches general settings for both the Chinese and accent search terms", async () => {
    const view = await render(<SettingsPage locale="zh-CN" />);
    const search = byTestId<HTMLInputElement>(view.container, "settings-search-input");
    expect(search).not.toBeNull();

    const typeQuery = async (value: string): Promise<string[]> => {
      act(() => {
        setInputValue(search as HTMLInputElement, value);
      });
      await flush(3);
      return Array.from(view.container.querySelectorAll<HTMLButtonElement>("[data-settings-category]")).map(
        (button) => button.getAttribute("data-settings-category") ?? "",
      );
    };

    expect(await typeQuery("主题色彩")).toEqual(["general"]);
    expect(await typeQuery("accent")).toEqual(["general"]);
  });

  it("applies presets instantly and derives safe variables for graphite", async () => {
    const view = await openGeneral();
    for (const preset of ACCENT_PRESETS) {
      act(() => {
        byTestId<HTMLButtonElement>(view.container, `accent-preset-${preset.id}`)?.click();
      });
      await flush(2);
      expect(localStorage.getItem(ACCENT_KEY)).toBe(preset.hex);
      const expected = deriveAccentVariables(preset.hex, false);
      expect(document.documentElement.style.getPropertyValue("--accent-primary")).toBe(expected["--accent-primary"]);
    }

    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-preset-graphite")?.click();
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).toBe("#495057");
    expect(document.documentElement.style.getPropertyValue("--accent-primary")).toBe(
      deriveAccentVariables("#495057", false)["--accent-primary"],
    );
  });

  it("hydrates the custom picker controls and responds to canvas, hue, and shade input", async () => {
    const view = await openGeneral();
    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-picker-toggle")?.click();
    });
    await flush(3);

    expect(byTestId(view.container, "accent-picker-card")).not.toBeNull();
    const canvas = byTestId<HTMLDivElement>(view.container, "accent-sv-canvas");
    const hue = byTestId<HTMLInputElement>(view.container, "accent-hue-slider");
    const hexInput = byTestId<HTMLInputElement>(view.container, "accent-hex-input");
    expect(canvas).not.toBeNull();
    expect(hue).not.toBeNull();
    expect(hexInput).not.toBeNull();
    expect(byTestId(view.container, "accent-shade-steps")).not.toBeNull();
    expect(byTestId(view.container, "accent-dual-preview")).not.toBeNull();
    expect(byTestId(view.container, "accent-reset-default")).not.toBeNull();

    const initial = localStorage.getItem(ACCENT_KEY);
    canvas!.getBoundingClientRect = () =>
      ({ x: 0, y: 0, top: 0, left: 0, right: 200, bottom: 120, width: 200, height: 120, toJSON: () => ({}) }) as DOMRect;
    dispatchMouse(canvas as HTMLDivElement, "mousedown", { clientX: 170, clientY: 20 });
    await flush(2);
    act(() => {
      window.dispatchEvent(mouseEvent("mousemove", { clientX: 40, clientY: 90 }));
    });
    act(() => {
      window.dispatchEvent(mouseEvent("mouseup", {}));
    });
    await flush(2);
    const afterCanvas = localStorage.getItem(ACCENT_KEY);
    expect(afterCanvas).not.toBe(initial);
    expect(document.documentElement.style.getPropertyValue("--accent-primary")).toBe(
      deriveAccentVariables(afterCanvas ?? "#0067C0", false)["--accent-primary"],
    );

    act(() => {
      setInputValue(hue as HTMLInputElement, "180");
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).not.toBe(afterCanvas);

    const beforeShade = localStorage.getItem(ACCENT_KEY) ?? "#0067C0";
    const shades = buildAccentShadeSteps(beforeShade);
    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-shade-0")?.click();
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).toBe(shades[0]);
  });

  it("rejects invalid hex values without breaking the active accent and restores on blur", async () => {
    const view = await openGeneral();
    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-preset-indigo")?.click();
    });
    await flush(2);
    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-picker-toggle")?.click();
    });
    await flush(3);

    const hexInput = byTestId<HTMLInputElement>(view.container, "accent-hex-input");
    const active = localStorage.getItem(ACCENT_KEY);
    const primary = document.documentElement.style.getPropertyValue("--accent-primary");

    act(() => {
      setInputValue(hexInput as HTMLInputElement, "#12G");
    });
    await flush(2);
    expect(byTestId(view.container, "accent-hex-error")).not.toBeNull();
    expect(localStorage.getItem(ACCENT_KEY)).toBe(active);
    expect(document.documentElement.style.getPropertyValue("--accent-primary")).toBe(primary);

    act(() => {
      hexInput?.dispatchEvent(new FocusEvent("focusout", { bubbles: true }));
    });
    await flush(2);
    expect(byTestId(view.container, "accent-hex-error")).toBeNull();
    expect((hexInput as HTMLInputElement).value).toBe(active);

    act(() => {
      setInputValue(hexInput as HTMLInputElement, "#5F3DC4");
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).toBe("#5F3DC4");

    act(() => {
      setInputValue(hexInput as HTMLInputElement, "#5F3");
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).toBe("#55FF33");
    expect(byTestId(view.container, "accent-hex-error")).toBeNull();
  });

  it("re-derives primary and subtle alpha when the theme flips", async () => {
    act(() => {
      uiActions.setAccentColor("#050814");
    });
    const lightPrimary = document.documentElement.style.getPropertyValue("--accent-primary");
    const lightSubtle = document.documentElement.style.getPropertyValue("--accent-subtle-bg");
    expect(lightSubtle).toMatch(/,\s*0\.10\)/);

    act(() => {
      uiActions.setTheme("dark");
    });
    const darkPrimary = document.documentElement.style.getPropertyValue("--accent-primary");
    const darkSubtle = document.documentElement.style.getPropertyValue("--accent-subtle-bg");
    expect(darkPrimary).not.toBe(lightPrimary);
    expect(darkSubtle).toMatch(/,\s*0\.17\)/);

    act(() => {
      uiActions.setTheme("light");
    });
    expect(document.documentElement.style.getPropertyValue("--accent-primary")).toBe(lightPrimary);
    expect(document.documentElement.style.getPropertyValue("--accent-subtle-bg")).toBe(lightSubtle);
  });

  it("resets the accent to the default classic blue", async () => {
    const view = await openGeneral();
    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-preset-crimson")?.click();
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).toBe("#C92A2A");

    act(() => {
      byTestId<HTMLButtonElement>(view.container, "accent-reset-default")?.click();
    });
    await flush(2);
    expect(localStorage.getItem(ACCENT_KEY)).toBe("#0067C0");
    expect(document.documentElement.style.getPropertyValue("--accent-primary")).toBe(
      deriveAccentVariables("#0067C0", false)["--accent-primary"],
    );
  });
});

describe("Phase 5.4.1 plain-language copy and compact button unification", () => {
  it("serves the user-facing related and override labels without developer phrasing", () => {
    expect(uiT("zh-CN", "detail.relatedByRule")).toBe("同类邮件");
    expect(uiT("en-US", "detail.relatedByRule")).toBe("Same Category");
    expect(uiT("zh-CN", "override.title")).toBe("手动修正结果");
    expect(uiT("en-US", "override.title")).toBe("Manual Adjustment");
  });

  it("removes the stale jargon phrases from every UI dictionary", () => {
    const forbidden = ["同一命中规则", "人工修正兜底", "发件人硬屏蔽"];
    const files = readdirSync(join(ROOT, "src", "i18n"))
      .filter((name) => /^ui.*\.ts$/.test(name))
      .map((name) => join(ROOT, "src", "i18n", name));
    expect(files.length).toBeGreaterThan(0);
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const phrase of forbidden) {
        expect(text.includes(phrase), `${file} still contains ${phrase}`).toBe(false);
      }
    }
  });

  it("declares the inherited compact form baseline and Segoe font stack", () => {
    const css = readFileSync(join(ROOT, "src", "ui", "styles.css"), "utf8").replace(/\r\n/g, "\n");
    expect(css).toContain("button,\ninput,\nselect,\ntextarea {");
    expect(css).toContain("font-family: inherit;");
    expect(css).toContain("font-size: inherit;");
    expect(css).toContain("line-height: inherit;");
    expect(css).toContain('"Segoe UI Variable Text"');
  });

  it("mounts the compact ci-btn/ci-btn-sm header actions and the accent top border", async () => {
    const view = await render(
      <TodayBriefingPanel reports={[makeReport()]} hasEmails={true} locale="zh-CN" autoReportOnStartup={false} />,
    );
    const section = view.container.querySelector<HTMLElement>("section");
    expect(section).not.toBeNull();
    expect(section?.getAttribute("style") ?? "").toContain("var(--accent-primary)");

    const refresh = buttonByText(view.container, uiT("zh-CN", "briefing.refresh"));
    const fit = byTestId<HTMLButtonElement>(view.container, "briefing-fit-toggle");
    const collapse = byTestId<HTMLButtonElement>(view.container, "briefing-collapse-toggle");
    for (const button of [refresh, fit, collapse]) {
      expect(button).not.toBeNull();
      expect(button?.classList.contains("ci-btn")).toBe(true);
      expect(button?.classList.contains("ci-btn-sm")).toBe(true);
    }

    const scopeLabels = [
      "briefing.scope.since",
      "briefing.scope.today",
      "briefing.scope.7d",
      "briefing.scope.range",
      "briefing.scope.all",
      "briefing.historyLink",
    ].map((key) => uiT("zh-CN", key as Parameters<typeof uiT>[1]));
    for (const label of scopeLabels) {
      const button = buttonByText(view.container, label);
      expect(button, label).not.toBeUndefined();
      expect(button?.classList.contains("ci-seg-btn")).toBe(true);
      expect(button?.classList.contains("ci-btn-xs")).toBe(false);
    }
  });

  it("uses unified segment buttons and clear collapse copy in the related mail pane", async () => {
    const email = makeEmail({ id: "detail-phase541", subject: "Related header mail" });
    const view = await render(
      <EmailDetailSplitPane
        email={email}
        allEmails={[email]}
        itemsByEmail={new Map()}
        rules={[]}
        locale="zh-CN"
        onSelectEmail={() => undefined}
        onOpenClient={() => undefined}
      />,
    );

    const contact = buttonByText(view.container, "同一联系人");
    const rule = buttonByText(view.container, "同类邮件");
    expect(contact).not.toBeUndefined();
    expect(rule).not.toBeUndefined();
    expect(contact?.classList.contains("ci-seg-btn")).toBe(true);
    expect(rule?.classList.contains("ci-seg-btn")).toBe(true);

    const toggle = byTestId<HTMLButtonElement>(view.container, "detail-related-toggle");
    expect(toggle).not.toBeNull();
    expect(toggle?.textContent ?? "").toContain("收起");
    expect(toggle?.querySelector("svg")).not.toBeNull();
    expect(toggle?.textContent ?? "").not.toContain("＋");
    expect(toggle?.textContent ?? "").not.toContain("－");

    act(() => {
      toggle?.click();
    });
    await flush(3);
    const collapsedToggle = byTestId<HTMLButtonElement>(view.container, "detail-related-toggle");
    expect(collapsedToggle?.textContent ?? "").toContain("展开");
    expect(collapsedToggle?.querySelector("svg")).not.toBeNull();
  });
});