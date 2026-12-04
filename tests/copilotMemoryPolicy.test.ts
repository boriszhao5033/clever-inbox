import { afterEach, describe, expect, it, vi } from "vitest";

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

const POLICY_TITLE = "成本与最低开销策略 / Cost & Minimal-Token Policy";

describe("default cost policy memory", () => {
  afterEach(() => {
    localStorage.clear();
    vi.resetModules();
  });

  it("seeds one editable pinned global note on first initialization", async () => {
    localStorage.clear();
    vi.resetModules();
    const store = await import("../src/ui/state/memoryStore");
    const note = store.getMemorySnapshot().find((entry) => entry.id === "mem_default_cost_policy");
    expect(note?.title).toBe(POLICY_TITLE);
    expect(note?.scope).toBe("global");
    expect(note?.pinned).toBe(true);
    expect(note?.content).toContain("零成本");
    expect(note?.content.toLowerCase()).toContain("zero-cost");
  });

  it("stays deleted after the user removes it", async () => {
    localStorage.clear();
    vi.resetModules();
    const first = await import("../src/ui/state/memoryStore");
    const note = first.getMemorySnapshot().find((entry) => entry.id === "mem_default_cost_policy");
    expect(note).toBeDefined();
    if (note !== undefined) first.memoryActions.deleteNote(note.id);
    expect(first.getMemorySnapshot().some((entry) => entry.id === "mem_default_cost_policy")).toBe(false);
    vi.resetModules();
    const second = await import("../src/ui/state/memoryStore");
    expect(second.getMemorySnapshot().some((entry) => entry.id === "mem_default_cost_policy")).toBe(false);
  });
});
