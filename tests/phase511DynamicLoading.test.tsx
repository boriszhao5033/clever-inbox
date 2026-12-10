import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createDefaultConfig,
  uiT,
  type EventChainRecord,
  type EventNodeRecord,
  type ExtractedItem,
  type StoredEmail,
} from "../src/index";
import { ProjectsPage } from "../src/ui/pages/ProjectsPage";
import { RulesPage } from "../src/ui/pages/RulesPage";
import { store } from "../src/ui/services/runtime";
import { refreshWorkspaceLiveStore } from "../src/ui/state/workspaceLiveStore";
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

const LOCALE = "en-US";
const EMAIL_COUNT = 4_000;
const CHAIN_COUNT = 200;
const TAG_COUNT = 1_000;
const NODES_PER_CHAIN = 2;

interface View { container: HTMLDivElement; root: Root; }

async function flush(rounds = 8): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 25)); });
  }
}

async function waitFor(predicate: () => boolean, timeoutMs = 10_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("waitFor timed out");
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

function cards(container: ParentNode): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>('[data-testid^="event-chain-card-"]'));
}

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setSelect(select: HTMLSelectElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
  setter?.call(select, value);
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function scrollToBottom(element: HTMLElement): void {
  Object.defineProperty(element, "scrollHeight", { configurable: true, value: 1_000 });
  Object.defineProperty(element, "clientHeight", { configurable: true, value: 200 });
  Object.defineProperty(element, "scrollTop", { configurable: true, writable: true, value: 700 });
  element.dispatchEvent(new Event("scroll", { bubbles: true }));
}

function findScrollParent(start: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = start.parentElement;
  while (node !== null) {
    if (node.className.includes("overflow-y-auto") || node.className.includes("overflow-auto")) return node;
    node = node.parentElement;
  }
  return null;
}

function makeEmail(index: number): StoredEmail {
  return {
    id: `dyn-mail-${index}`,
    accountId: "acc",
    accountName: "Account",
    folderName: "Inbox",
    subject: `Mail subject ${index}`,
    sender: `sender${index % 100}@example.test`,
    receivedAt: Date.now() - index * 1_000,
    cleanMarkdown: `Mail body ${index}`,
    rawPlainText: `Mail body ${index}`,
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "dynamic-batch",
    isIgnored: false,
  };
}

function makeItem(index: number): ExtractedItem {
  const tag = `Tag-${String(index % TAG_COUNT).padStart(4, "0")}`;
  return {
    id: `dyn-mail-${index}::0`,
    emailId: `dyn-mail-${index}`,
    ruleId: null,
    syncBatchId: "dynamic-batch",
    receivedAt: Date.now() - index * 1_000,
    title: `Item title ${index}`,
    summary: `Item summary ${index}`,
    reason: "Routine",
    importanceScore: 5,
    deadline: null,
    actionUrl: null,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: { extra_tags: [tag] },
  };
}

function makeChain(index: number): EventChainRecord {
  const lastActivityAt = Date.now() - index * 60_000;
  return {
    id: `dyn-chain-${String(index).padStart(3, "0")}`,
    topicKey: `topic-${index}`,
    title: `Chain ${String(index).padStart(3, "0")}`,
    projectId: null,
    canonicalStage: "active",
    statusLabel: "Active",
    manualRank: index,
    boundEmailIds: [`dyn-mail-${index}`, `dyn-mail-${index + 1}`],
    unboundEmailIds: [],
    lastActivityAt,
    createdAt: lastActivityAt,
    updatedAt: lastActivityAt,
  };
}

function makeNodes(chain: EventChainRecord): EventNodeRecord[] {
  return Array.from({ length: NODES_PER_CHAIN }, (_unused, offset) => ({
    id: `${chain.id}-node-${offset}`,
    chainId: chain.id,
    emailId: chain.boundEmailIds[offset] ?? null,
    source: "manual" as const,
    title: `${chain.title} step ${offset + 1}`,
    occurredAt: chain.lastActivityAt + offset * 1_000,
    createdAt: chain.lastActivityAt,
  }));
}

let seeded = false;

beforeAll(async () => {
  localStorage.clear();
  await Promise.all([
    store.emails.clear(), store.items.clear(), store.event_chains.clear(), store.event_nodes.clear(),
    store.config.clear(), store.reports.clear(), store.named_keys.clear(), store.named_secrets.clear(),
    store.slot_bindings.clear(), store.secrets.clear(),
  ]);
  uiActions.dismissOnboarding();
  const config = createDefaultConfig({ uiLocale: LOCALE });
  await store.config.put({ key: "active", config, updatedAt: Date.now() });
  const emails = Array.from({ length: EMAIL_COUNT }, (_unused, index) => makeEmail(index));
  const items = Array.from({ length: EMAIL_COUNT }, (_unused, index) => makeItem(index));
  const chains = Array.from({ length: CHAIN_COUNT }, (_unused, index) => makeChain(index));
  const nodes = chains.flatMap((chain) => makeNodes(chain));
  await store.emails.bulkPut(emails);
  await store.items.bulkPut(items);
  await store.event_chains.bulkPut(chains);
  await store.event_nodes.bulkPut(nodes);
  await refreshWorkspaceLiveStore();
  uiActions.setActivePage("projects");
  uiActions.setViewportContext({ active_project_id: null });
  seeded = true;
});

afterAll(async () => {
  if (!seeded) return;
  await Promise.all([store.emails.clear(), store.items.clear(), store.event_chains.clear(), store.event_nodes.clear()]);
});

describe("Phase 5.11 ProjectsPage incremental chain loading", () => {
  it("mounts only the first 35 chains, keeps collapsed cards node-free, expands one chain, grows to 70 on scroll, and resets on search/filter", async () => {
    uiActions.setActivePage("projects");
    uiActions.setViewportContext({ active_project_id: null });
    const view = await render(<ProjectsPage locale={LOCALE} />);
    try {
      await waitFor(() => cards(view.container).length === 35);
      expect(cards(view.container)).toHaveLength(35);
      expect(view.container.textContent ?? "").toContain(uiT(LOCALE, "chains.totalCount", { count: CHAIN_COUNT }));
      expect(view.container.querySelectorAll(".ci-chain-node")).toHaveLength(0);

      const firstCard = cards(view.container)[0];
      expect(firstCard).toBeDefined();
      const expandButton = Array.from(firstCard?.querySelectorAll<HTMLButtonElement>("button") ?? [])
        .find((button) => (button.textContent ?? "").trim() === "+");
      expect(expandButton).toBeDefined();
      await act(async () => { expandButton?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await flush();
      const firstNodes = firstCard?.querySelectorAll(".ci-chain-node").length ?? 0;
      expect(firstNodes).toBeGreaterThan(0);
      expect(view.container.querySelectorAll(".ci-chain-node")).toHaveLength(firstNodes);
      const others = cards(view.container).slice(1);
      expect(others.every((card) => card.querySelectorAll(".ci-chain-node").length === 0)).toBe(true);

      const searchInput = view.container.querySelector<HTMLInputElement>('[data-testid="chains-search-input"]');
      expect(searchInput).not.toBeNull();
      const scrollParent = searchInput === null ? null : findScrollParent(searchInput);
      expect(scrollParent).not.toBeNull();
      if (scrollParent !== null) {
        await act(async () => { scrollToBottom(scrollParent); });
        await flush();
      }
      expect(cards(view.container)).toHaveLength(70);

      if (searchInput !== null) {
        await act(async () => { setInput(searchInput, "Chain"); });
        await flush();
      }
      expect(cards(view.container).length).toBeLessThanOrEqual(35);
      expect(cards(view.container)).toHaveLength(35);

      const stageFilter = view.container.querySelector<HTMLSelectElement>('[data-testid="chains-stage-filter-select"]');
      expect(stageFilter).not.toBeNull();
      if (stageFilter !== null) {
        await act(async () => { setSelect(stageFilter, "active"); });
        await flush();
      }
      expect(cards(view.container).length).toBeLessThanOrEqual(35);
    } finally {
      await unmount(view);
    }
  }, 60_000);
});

describe("Phase 5.11 RulesPage incremental tag and match loading", () => {
  it("caps the initial tag pool at 60 and matched rows at 50, grows to 120/100, and filters by tag instantly", async () => {
    const view = await render(<RulesPage locale={LOCALE} />);
    try {
      await waitFor(() => view.container.querySelectorAll('[data-testid="rules-matched-mail-row"]').length === 50);
      expect(view.container.querySelectorAll('[data-testid="rules-tag-capsule"]')).toHaveLength(60);
      expect(view.container.querySelectorAll('[data-testid="rules-matched-mail-row"]')).toHaveLength(50);
      expect(view.container.textContent ?? "").toContain(uiT(LOCALE, "rules.matchedCount", { count: EMAIL_COUNT }));

      const tagLoadMore = view.container.querySelector<HTMLButtonElement>('[data-testid="rules-tag-load-more-btn"]');
      expect(tagLoadMore).not.toBeNull();
      await act(async () => { tagLoadMore?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await flush();
      expect(view.container.querySelectorAll('[data-testid="rules-tag-capsule"]')).toHaveLength(120);

      const matchScroll = view.container.querySelector<HTMLElement>('[data-testid="rules-matched-scroll-container"]');
      expect(matchScroll).not.toBeNull();
      if (matchScroll !== null) {
        await act(async () => { scrollToBottom(matchScroll); });
        await flush();
      }
      expect(view.container.querySelectorAll('[data-testid="rules-matched-mail-row"]')).toHaveLength(100);

      const tagSearch = view.container.querySelector<HTMLInputElement>('[data-testid="rules-tag-search-input"]');
      expect(tagSearch).not.toBeNull();
      if (tagSearch !== null) {
        await act(async () => { setInput(tagSearch, "Tag-0500"); });
        await flush();
      }
      const filteredCapsules = view.container.querySelectorAll<HTMLButtonElement>('[data-testid="rules-tag-capsule"]');
      expect(filteredCapsules).toHaveLength(1);
      expect(filteredCapsules[0]?.textContent ?? "").toContain("Tag-0500");
      await act(async () => { filteredCapsules[0]?.dispatchEvent(new MouseEvent("click", { bubbles: true })); });
      await flush();
      expect(filteredCapsules[0]?.getAttribute("aria-pressed")).toBe("true");
      expect(view.container.querySelectorAll('[data-testid="rules-matched-mail-row"]')).toHaveLength(4);
      expect(view.container.textContent ?? "").toContain(uiT(LOCALE, "rules.matchedCount", { count: 4 }));
    } finally {
      await unmount(view);
    }
  }, 60_000);
});