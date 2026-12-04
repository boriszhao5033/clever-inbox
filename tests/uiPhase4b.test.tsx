import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeAll, describe, expect, it } from "vitest";
import { type RulesConfig, uiT } from "../src/index";
import App from "../src/ui/App";
import { TagBadgeGroup } from "../src/ui/components/TagBadgeGroup";
import { RulesPage } from "../src/ui/pages/RulesPage";
import { engine, loadOfflineDemoWorkspace, queries, runRerunJob, store } from "../src/ui/services/runtime";
import { exportWorkspaceProfileJson, importWorkspaceProfileJson } from "../src/ui/services/workspaceBackup";
import { getEmailOverride, getOverridesSnapshot, mergeEmailItemsWithOverride, replaceAllOverrides, saveEmailOverride, unlockEmailOverride } from "../src/ui/state/manualOverrideStore";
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

interface View {
  container: HTMLDivElement;
  root: Root;
}

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1)
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 25)); });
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

function byText(node: ParentNode, text: string, selector = "button"): HTMLElement | undefined {
  return Array.from(node.querySelectorAll<HTMLElement>(selector)).find((element) => element.textContent?.includes(text));
}

function setInput(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

let targetEmailId = "";

beforeAll(async () => {
  localStorage.clear();
  await Promise.all([store.emails.clear(), store.items.clear(), store.reports.clear(), store.config.clear(),
    store.config_history.clear(), store.named_keys.clear(), store.named_secrets.clear(), store.slot_bindings.clear()]);
  uiActions.dismissOnboarding();
  expect(await loadOfflineDemoWorkspace("en-US")).toBe(true);
  const target = (await queries.listEmails()).find((email) => email.subject.includes("COMP9417"));
  expect(target).toBeDefined();
  targetEmailId = target?.id ?? "";
});

describe("Phase 4B end-to-end", () => {
  it("loads the offline demo with 24 golden emails, extracted items and one briefing", async () => {
    expect(await store.emails.count()).toBe(24);
    expect(await store.items.count()).toBeGreaterThanOrEqual(24);
    expect(await store.reports.count()).toBe(1);
    const reports = await queries.listReports();
    expect(reports[0]?.markdown).toContain("Today's Briefing");
    const emails = await queries.listEmails({ filters: { excludeIgnored: false } });
    expect([...new Set(emails.map((email) => email.accountId))].sort()).toEqual(["personal_gmail", "uni_work"]);
    expect(emails.filter((email) => email.isIgnored)).toHaveLength(4);
    expect(emails.filter((email) => email.errorCode !== undefined)).toHaveLength(1);
  });

  it("renders the home dashboard and opens the 50/50 detail with a collapsed override", async () => {
    uiActions.setActivePage("home");
    const view = await render(<App />);
    await flush();
    const text = view.container.textContent ?? "";
    expect(text).toContain("UNSW Mailbox");
    expect(text).toContain("Personal Inbox");
    expect(text).toContain("Today's Briefing");
    expect(text.includes("839204") || text.includes("HW-2026-8841")).toBe(true);
    const row = Array.from(view.container.querySelectorAll<HTMLElement>('[role="button"]')).find((element) => element.textContent?.includes("COMP9417"));
    expect(row).toBeDefined();
    await act(async () => { row?.click(); });
    await flush();
    const split = Array.from(view.container.querySelectorAll<HTMLElement>("section")).some((section) => section.style.width === "50%");
    expect(split).toBe(true);
    expect(view.container.querySelector('[role="separator"]')).not.toBeNull();
    expect(byText(view.container, uiT("en-US", "override.title"))).toBeDefined();
    expect(view.container.querySelector(`textarea[placeholder="${uiT("en-US", "override.itemSummary")}"]`)).toBeNull();
    await unmount(view);
  });

  it("keeps the human-locked override across rerunAI and the rendered HomePage", async () => {
    const email = (await queries.listEmails()).find((entry) => entry.id === targetEmailId);
    if (email === undefined) throw new Error("target email missing");
    const previousItems = (await queries.listItems()).filter((item) => item.emailId === targetEmailId);
    saveEmailOverride({ emailId: targetEmailId, user_locked: true, ruleId: previousItems[0]?.ruleId ?? null,
      extraTags: ["locked-tag", "human"], priority: "high", importanceScore: 10, title: "Locked Homework Title",
      fields: { course_code: "COMP9417-LOCK", assignment_code: "HW-LOCKED" }, updatedAt: Date.now() });
    expect(await runRerunJob([targetEmailId])).toBe(true);
    const rerunItems = (await queries.listItems()).filter((item) => item.emailId === targetEmailId);
    const merged = mergeEmailItemsWithOverride(email, rerunItems, getEmailOverride(targetEmailId));
    expect(merged[0]?.title).toBe("Locked Homework Title");
    expect(merged[0]?.fields["course_code"]).toBe("COMP9417-LOCK");
    expect(merged[0]?.ext["user_locked"]).toBe(true);
    expect(merged[0]?.ext["extra_tags"]).toEqual(["locked-tag", "human"]);
    uiActions.setActivePage("home");
    const view = await render(<App />);
    await flush();
    expect(view.container.textContent).toContain("Locked Homework Title");
    await unmount(view);
  });

  it("collapses TagBadgeGroup into a +N toggle that reveals every tag", async () => {
    const tags = ["alpha", "beta", "gamma", "delta"];
    const view = await render(<TagBadgeGroup locale="en-US" rules={[]} ruleIds={[]} extraTags={tags} maxVisible={2} />);
    expect(view.container.textContent).not.toContain("gamma");
    const toggle = byText(view.container, "+2");
    expect(toggle).toBeDefined();
    await act(async () => { toggle?.click(); });
    expect(view.container.textContent).toContain("gamma");
    expect(view.container.textContent).toContain("delta");
    await unmount(view);
  });

  it("creates a rule from the editor and rolls back to the previous snapshot", async () => {
    const beforeIds = (await queries.getConfig()).rules.map((rule) => rule.id);
    const view = await render(<RulesPage locale="en-US" />);
    await flush();
    const newRule = byText(view.container, uiT("en-US", "rules.newRule"));
    expect(newRule).toBeDefined();
    await act(async () => { newRule?.click(); });
    await flush();
    const form = view.container.querySelector("form");
    expect(form).not.toBeNull();
    const nameInput = form === null ? null : form.querySelector<HTMLInputElement>("input");
    expect(nameInput).not.toBeNull();
    if (nameInput !== null) setInput(nameInput, "Backup Drift Rule");
    await act(async () => { form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true })); });
    await flush();
    const created = await queries.getConfig();
    expect(created.rules.some((rule) => rule.name === "Backup Drift Rule")).toBe(true);
    const snapshotId = (await queries.listSnapshots())[0]?.id;
    expect(snapshotId).toBeTypeOf("number");
    if (snapshotId === undefined) throw new Error("snapshot missing");
    const restored = await store.rollbackToSnapshot(snapshotId);
    expect(restored.rules.map((rule) => rule.id)).toEqual(beforeIds);
    await unmount(view);
  });

  it("exports and imports a secret-free workspace profile", async () => {
    const canary = await store.saveNamedKey({ name: "Canary", baseUrl: "https://secret.example/v1", apiKey: "sk-SECRET-CANARY-4B" });
    saveEmailOverride({ emailId: "canary-email", user_locked: true, title: "Canary override", extraTags: ["canary"],
      fields: { note: "locked" }, updatedAt: Date.now() });
    const exported = await exportWorkspaceProfileJson();
    expect(exported).toContain('"profile_version": 1');
    expect(exported).toContain('"rulesConfig"');
    expect(exported).toContain('"manualOverrides"');
    expect(exported).not.toContain("sk-SECRET-CANARY-4B");
    expect(exported).not.toContain("secret.example");
    const parsed = JSON.parse(exported) as { rulesConfig: RulesConfig };
    const drift = { patch_version: 1 as const, summary: "Add drift rule",
      operations: [{ op: "add_rule" as const, rule: { id: "rule_backup_drift", name: "Backup Drift", enabled: true,
        override_spam: false, priority: "low" as const, match_hint: "", display_mode: "table_row" as const,
        color: "#525252", custom_fields: [] } }] };
    await queries.previewPatch(drift);
    await engine.applyPatch(drift);
    replaceAllOverrides({});
    await importWorkspaceProfileJson(exported);
    const imported = await queries.getConfig();
    expect(imported.rules.map((rule) => rule.id)).toEqual(parsed.rulesConfig.rules.map((rule) => rule.id));
    expect(getOverridesSnapshot()["canary-email"]?.user_locked).toBe(true);
    await store.deleteNamedKey(canary.id);
    unlockEmailOverride("canary-email");
  });
});