import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { describe, expect, it } from "vitest";
import { uiT } from "../src/index";
import { SettingsPage } from "../src/ui/pages/SettingsPage";
import { store } from "../src/ui/services/runtime";

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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

async function render(): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(<SettingsPage locale="en-US" />);
  });
  await flush();
  return { container, root };
}

function findButton(container: HTMLDivElement, label: string): HTMLButtonElement {
  const button = Array.from(container.querySelectorAll("button")).find((item) => item.textContent?.trim() === label);
  if (button === undefined) throw new Error(`button not found: ${label}`);
  return button;
}

async function unmount(view: View): Promise<void> {
  await act(async () => {
    view.root.unmount();
  });
  view.container.remove();
}

describe("settings tabs, slot reuse, and write-only keys", () => {
  it("renders all tabs, exposes reuse controls, and never reveals a saved secret", async () => {
    const secret = "sk-write-only-unique-phase4a5";
    const created: string[] = [];
    const view = await render();
    const { container } = view;
    try {
      for (const key of ["settings.tab.keys", "settings.tab.models", "settings.tab.general", "settings.tab.usage"] as const) {
        expect(container.textContent).toContain(uiT("en-US", key));
      }

      await act(async () => {
        findButton(container, uiT("en-US", "settings.tab.models")).click();
      });
      await flush();
      expect(container.textContent).toContain(uiT("en-US", "settings.reusePrimary.label"));

      let savedId = "";
      await act(async () => {
        const saved = await store.saveNamedKey({ name: "Test Key", baseUrl: "https://example.com/v1", apiKey: secret });
        savedId = saved.id;
        created.push(saved.id);
        await store.saveSlotBinding({ slot: "tier1", keyId: saved.id, model: "gpt-4o-mini" });
      });
      await flush();

      await act(async () => {
        findButton(container, uiT("en-US", "settings.tab.keys")).click();
      });
      await flush();

      const text = container.textContent ?? "";
      expect(text).toContain(uiT("en-US", "namedKeys.configured"));
      expect(text).not.toContain(secret);
      expect(text).not.toContain(secret.slice(0, 6));
      expect(text).not.toContain("•");
      expect(text).not.toContain("***");
      expect(savedId.length).toBeGreaterThan(0);
    } finally {
      await unmount(view);
      for (const id of created) await store.deleteNamedKey(id);
      await store.deleteSlotBinding("tier1");
    }
  });
});