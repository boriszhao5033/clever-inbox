import { act } from "react";
import { describe, expect, it } from "vitest";
import { t, uiT } from "../src/index";
import { mountApp } from "../src/ui/bootstrap";
import { DETECTED_BROWSER_LOCALE, store as runtimeStore } from "../src/ui/services/runtime";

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

async function flush(): Promise<void> {
  for (let i = 0; i < 4; i += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 25);
      });
    });
  }
}

describe("fresh profile bootstrap", () => {
  it("seeds config outside liveQuery and renders the app on a fresh database", async () => {
    await runtimeStore.delete();
    await runtimeStore.open();
    const container = document.createElement("div");
    document.body.appendChild(container);
    let failure: unknown;
    try {
      await act(async () => {
        await mountApp(container);
      });
      await flush();
    } catch (error) {
      failure = error;
    }
    expect(failure).toBeUndefined();
    const text = container.textContent ?? "";
    expect(text.trim().length).toBeGreaterThan(0);
    expect(container.children.length).toBeGreaterThan(0);
    expect(text).toContain(t(DETECTED_BROWSER_LOCALE, "app.name"));
    expect(text).toContain(uiT(DETECTED_BROWSER_LOCALE, "onboarding.step0.langEn"));
    container.remove();
  });
});
