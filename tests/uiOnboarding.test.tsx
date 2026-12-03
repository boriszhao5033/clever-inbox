import { act } from "react";
import type { Root } from "react-dom/client";
import { beforeEach, describe, expect, it } from "vitest";
import { uiT } from "../src/index";
import { mountApp } from "../src/ui/bootstrap";
import { DETECTED_BROWSER_LOCALE, store as runtimeStore } from "../src/ui/services/runtime";
import { uiActions } from "../src/ui/state/uiStore";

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

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const LOCALE = DETECTED_BROWSER_LOCALE;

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

async function mount(): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  let root: Root | undefined;
  await act(async () => {
    root = await mountApp(container);
  });
  await flush();
  if (root === undefined) throw new Error("mount failed");
  return { container, root };
}

async function unmount(view: View): Promise<void> {
  await act(async () => {
    view.root.unmount();
  });
  view.container.remove();
}

function findButton(container: HTMLDivElement, label: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((button) => button.textContent?.trim() === label);
}

beforeEach(async () => {
  await runtimeStore.delete();
  await runtimeStore.open();
  localStorage.removeItem("ci.onboardingCompleted");
  localStorage.removeItem("ci.bootstrapPrompt");
  uiActions.setOnboardingForceOpen(false);
  uiActions.setOnboardingCompleted(false);
});

describe("onboarding persistence and key gating", () => {
  it("persists completion so a second mount goes straight home", async () => {
    const first = await mount();
    expect(first.container.textContent).toContain(uiT(LOCALE, "onboarding.step0.langEn"));
    const enter = findButton(first.container, uiT(LOCALE, "onboarding.enterWorkspace"));
    expect(enter).toBeTruthy();
    await act(async () => {
      enter?.click();
    });
    await flush();
    expect(localStorage.getItem("ci.onboardingCompleted")).toBe("true");
    await unmount(first);

    const second = await mount();
    expect(second.container.textContent).not.toContain(uiT(LOCALE, "onboarding.step0.langEn"));
    expect(second.container.textContent).toContain(uiT(LOCALE, "page.home.placeholderTitle"));
    await unmount(second);
  });

  it("lets a configured key suppress onboarding before completion", async () => {
    const secret = "sk-onboarding-write-only-secret";
    let keyId = "";
    try {
      await act(async () => {
        const saved = await runtimeStore.saveNamedKey({
          name: "Primary",
          baseUrl: "https://example.com/v1",
          apiKey: secret,
        });
        keyId = saved.id;
        await runtimeStore.saveSlotBinding({ slot: "tier1", keyId: saved.id, model: "gpt-4o-mini" });
      });
      const view = await mount();
      const text = view.container.textContent ?? "";
      expect(text).not.toContain(uiT(LOCALE, "onboarding.step0.langEn"));
      expect(text).toContain(uiT(LOCALE, "page.home.placeholderTitle"));
      expect(text).not.toContain(secret);
      await unmount(view);
    } finally {
      if (keyId.length > 0) await runtimeStore.deleteNamedKey(keyId);
      await runtimeStore.deleteSlotBinding("tier1");
    }
  });
  it("keeps the wizard mounted after saving a key mid-flow", async () => {
    const secret = "sk-active-flow-secret";
    let keyId = "";
    const view = await mount();
    try {
      expect(view.container.textContent).toContain(uiT(LOCALE, "onboarding.step0.langEn"));
      await act(async () => {
        const saved = await runtimeStore.saveNamedKey({
          name: "Primary",
          baseUrl: "https://example.com/v1",
          apiKey: secret,
        });
        keyId = saved.id;
        await runtimeStore.saveSlotBinding({ slot: "tier1", keyId: saved.id, model: "gpt-4o-mini" });
      });
      await flush();
      const text = view.container.textContent ?? "";
      expect(text).toContain(uiT(LOCALE, "onboarding.step0.langEn"));
      expect(text).toContain(uiT(LOCALE, "onboarding.step0.title"));
      expect(text).not.toContain(secret);
    } finally {
      await unmount(view);
      if (keyId.length > 0) await runtimeStore.deleteNamedKey(keyId);
      await runtimeStore.deleteSlotBinding("tier1");
    }
  });
});
