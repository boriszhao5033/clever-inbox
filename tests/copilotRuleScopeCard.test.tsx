import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeAll, describe, expect, it } from "vitest";
import { uiT, type ExtractedItem, type StoredEmail } from "../src/index";
import { ToolConfirmCard } from "../src/ui/copilot/ToolConfirmCard";
import { queries, store } from "../src/ui/services/runtime";
import type { ToolProposal } from "../src/ui/state/chatStore";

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

interface View {
  container: HTMLDivElement;
  root: Root;
}

async function flush(): Promise<void> {
  for (let index = 0; index < 6; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(resolve, 25)); });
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

function email(): StoredEmail {
  return {
    id: "email_scope",
    accountId: "acct",
    accountName: "Account",
    folderName: "Inbox",
    subject: "Scope test",
    sender: "sender@example.com",
    receivedAt: Date.now(),
    cleanMarkdown: "Invoice body",
    rawPlainText: "raw",
    linkMap: {},
    attachments: [],
    inlineImageCount: 0,
    largeImages: [],
    specialType: "normal",
    status: "tier2_done",
    syncBatchId: "batch",
    isIgnored: false,
  };
}

function item(): ExtractedItem {
  return {
    id: "item_scope",
    emailId: "email_scope",
    ruleId: "rule_a",
    syncBatchId: "batch",
    receivedAt: Date.now(),
    title: "Invoice",
    summary: "",
    reason: "",
    importanceScore: 5,
    fields: {},
    verifyMap: {},
    isIgnored: false,
    ext: {},
  };
}

function proposal(patch: unknown): ToolProposal {
  return {
    id: "proposal_scope",
    tool: "propose_rule_patch",
    status: "pending",
    summary: "Rule change",
    payload: { patch, diffs: [{ index: 0, label: "Update rule" }], selectedOpIndices: [0] },
  };
}

beforeAll(async () => {
  localStorage.clear();
  await Promise.all([store.emails.clear(), store.items.clear()]);
  await store.emails.put(email());
  await store.items.put(item());
  await queries.listEmails({ filters: { excludeIgnored: false } });
});

describe("rule patch confirmation scope", () => {
  it("marks a name/color patch as display-only with no rerun selector", async () => {
    const view = await render(<ToolConfirmCard locale="en-US" proposal={proposal({
      operations: [{ op: "update_rule", rule_id: "rule_a", changes: { name: "Renamed", color: "#2563EB" } }],
    })} />);
    await flush();
    expect(view.container.textContent).toContain(uiT("en-US", "tool.rulePatchDisplayOnly"));
    expect(view.container.querySelectorAll('input[type="radio"]')).toHaveLength(0);
    await unmount(view);
  });

  it("offers matched, 7-day and 30-day rerun scopes with local counts", async () => {
    const view = await render(<ToolConfirmCard locale="en-US" proposal={proposal({
      operations: [{ op: "update_rule", rule_id: "rule_a", changes: { match_hint: "invoice" } }],
    })} />);
    await flush();
    expect(view.container.textContent).toContain(uiT("en-US", "tool.rulePatchRerunLegend"));
    expect(view.container.querySelectorAll('input[type="radio"]')).toHaveLength(4);
    expect(view.container.textContent).toContain("1 messages");
    await unmount(view);
  });
});
