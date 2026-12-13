import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  MockAdapter,
  buildTier3Messages,
  createCoreEngine,
  createDefaultConfig,
  uiT,
  type EventChainRecord,
  type ExtractedItem,
  type Rule,
  type StoredEmail,
} from "../src/index";
import { EmailCleanedBodyView } from "../src/ui/components/EmailCleanedBodyView";
import {
  HighPriorityRadar,
  clearDismissedRadarItems,
  isExpiredOtpRadarItem,
  isResolvedByEventChain,
} from "../src/ui/components/HighPriorityRadar";
import { flushRadarPersistence, getDismissedRadarIds } from "../src/ui/state/radarStore";
import { RuleEditorForm } from "../src/ui/components/RuleEditorForm";
import { SafeMarkdown } from "../src/ui/components/SafeMarkdown";
import { ProjectSetSidebar } from "../src/ui/components/ProjectSetSidebar";
import { createBriefingTagResolver } from "../src/ui/components/briefingTagColorResolver";
import {
  buildTranslationCacheKey,
  computeTranslationContentHash,
  getCachedEmailTranslation,
  resolveEmailTranslateSlot,
  splitMarkdownIntoBlocks,
  translateEmailContent,
} from "../src/ui/services/emailTranslationService";
import { ALL_SLOTS, buildBlankKeyTemplate } from "../src/ui/services/keyFile";
import { store as runtimeStore } from "../src/ui/services/runtime";
import { getProjectsSnapshot, projectActions, type TrackedProject } from "../src/ui/state/projectStore";
import { getTokenSnapshot, tokenActions } from "../src/ui/state/tokenStore";
import { contrastRatio, deriveTagPillPalette } from "../src/ui/theme/accentPalette";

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

const NOW = Date.UTC(2026, 11, 8, 12, 0, 0);
const stores: CleverInboxStore[] = [];
let dbCounter = 0;

function makeStore(): CleverInboxStore {
  dbCounter += 1;
  const store = new CleverInboxStore("Phase56Milestone4-" + dbCounter);
  stores.push(store);
  return store;
}

function makeEmail(overrides: Partial<StoredEmail> & { id: string }): StoredEmail {
  return {
    accountId: "acc", accountName: "Account", folderName: "Inbox", folderType: "inbox",
    subject: overrides.id, sender: "sender@test.local", receivedAt: NOW,
    cleanMarkdown: "Body", rawPlainText: "Body", linkMap: {}, attachments: [],
    inlineImageCount: 0, largeImages: [], specialType: "normal", status: "tier2_done",
    syncBatchId: "batch", isIgnored: false,
    ...overrides,
  };
}

function makeItem(overrides: Partial<ExtractedItem> & { id: string; emailId: string }): ExtractedItem {
  return {
    ruleId: null, syncBatchId: "batch", receivedAt: NOW, title: overrides.id, summary: "summary",
    reason: "reason", importanceScore: 5, fields: {}, verifyMap: {}, isIgnored: false, ext: {},
    ...overrides,
  };
}

function makeRule(overrides: Partial<Rule> & { id: string; name: string }): Rule {
  return {
    enabled: true, override_spam: false, priority: "high", match_hint: "",
    display_mode: "table_row", custom_fields: [],
    ...overrides,
  };
}

function makeChain(overrides: Partial<EventChainRecord> & { id: string }): EventChainRecord {
  return {
    topicKey: overrides.id, title: overrides.id, projectId: null, canonicalStage: "active",
    statusLabel: "In Progress", manualRank: 0, boundEmailIds: [], unboundEmailIds: [],
    lastActivityAt: NOW, createdAt: NOW, updatedAt: NOW,
    ...overrides,
  };
}

function makeProject(overrides: Partial<TrackedProject> & { id: string; name: string }): TrackedProject {
  return {
    description: "", setName: "", isIgnored: false, linkedRuleIds: [], keywordFilters: [],
    includedEmailIds: [], excludedEmailIds: [], columns: [], rows: [], sortBy: null,
    manualRank: 0, manualStage: null, manualStatusLabel: "", updatedAt: NOW,
    ...overrides,
  };
}

async function seedConfig(store: CleverInboxStore, rules: Rule[] = []): Promise<void> {
  const base = createDefaultConfig({ uiLocale: "en-US" });
  await store.config.put({ key: "active", config: { ...base, rules }, updatedAt: Date.now() });
}

async function resetRuntime(): Promise<void> {
  await Promise.all([
    runtimeStore.emails.clear(),
    runtimeStore.items.clear(),
    runtimeStore.reports.clear(),
    runtimeStore.config.clear(),
    runtimeStore.config_history.clear(),
    runtimeStore.secrets.clear(),
    runtimeStore.named_keys.clear(),
    runtimeStore.named_secrets.clear(),
    runtimeStore.slot_bindings.clear(),
    runtimeStore.tombstones.clear(),
    runtimeStore.sync_rewinds.clear(),
    runtimeStore.event_chains.clear(),
    runtimeStore.event_nodes.clear(),
    runtimeStore.email_translations.clear(),
  ]);
  await seedConfig(runtimeStore);
}

interface View { container: HTMLDivElement; root: Root; }

async function flush(rounds = 5): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await new Promise<void>((resolve) => setTimeout(() => resolve(), 15)); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  await flush();
  return { container, root };
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
}

function mouseEvent(type: string, init: MouseEventInit): MouseEvent {
  return new MouseEvent(type, { bubbles: true, cancelable: true, ...init });
}

function dispatchMouse(target: EventTarget, type: string, init: MouseEventInit): void {
  act(() => { target.dispatchEvent(mouseEvent(type, init)); });
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function jsonResponse(payload: unknown): Response {
  const body = JSON.stringify(payload);
  const response = {
    status: 200,
    ok: true,
    text: async (): Promise<string> => body,
    clone: (): unknown => response,
  };
  return response as unknown as Response;
}

function completion(content: string, totalTokens = 0): Response {
  return jsonResponse({
    choices: [{ message: { content } }],
    usage: { total_tokens: totalTokens },
  });
}

function parseRgba(value: string): { r: number; g: number; b: number; alpha: number } {
  const match = /rgba?\(([^)]+)\)/.exec(value);
  if (match === null) return { r: 0, g: 0, b: 0, alpha: 1 };
  const parts = (match[1] ?? "").split(",").map((part) => Number(part.trim()));
  const alphaPart = parts[3];
  return {
    r: parts[0] ?? 0,
    g: parts[1] ?? 0,
    b: parts[2] ?? 0,
    alpha: typeof alphaPart === "number" && Number.isFinite(alphaPart) ? alphaPart : 1,
  };
}

function compositeOverCanvas(background: string, canvasHex: string): string {
  const { r, g, b, alpha } = parseRgba(background);
  const body = canvasHex.replace("#", "");
  const cr = Number.parseInt(body.slice(0, 2), 16);
  const cg = Number.parseInt(body.slice(2, 4), 16);
  const cb = Number.parseInt(body.slice(4, 6), 16);
  const channel = (value: number): string => Math.round(value).toString(16).padStart(2, "0");
  return "#" + channel(r * alpha + cr * (1 - alpha)) + channel(g * alpha + cg * (1 - alpha)) + channel(b * alpha + cb * (1 - alpha));
}

beforeEach(async () => {
  localStorage.clear();
  document.documentElement.classList.remove("dark");
  document.body.style.userSelect = "";
  document.body.style.cursor = "";
  tokenActions.resetTodayUsage();
  tokenActions.setDailySoftCap(200_000);
  projectActions.replaceAllProjects([]);
  clearDismissedRadarItems();
  await resetRuntime();
});

afterEach(async () => {
  for (const store of stores.splice(0)) await store.delete();
  await resetRuntime();
  projectActions.replaceAllProjects([]);
  clearDismissedRadarItems();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
describe("Phase 5.6 Milestone 4 rule prefix and adaptive tag colors", () => {
  it("persists fixed briefing prefix and sends rule metadata to Stage 3", async () => {
    const store = makeStore();
    const rule = makeRule({ id: "rule_school", name: "School", color: "#364FC7", fixed_briefing_prefix: true, match_hint: "university" });
    await seedConfig(store, [rule]);
    await store.emails.put(makeEmail({ id: "stage3-mail", subject: "COMP2521 Assignment", cleanMarkdown: "Assignment due Friday", receivedAt: NOW }));
    await store.items.put(makeItem({
      id: "stage3-item", emailId: "stage3-mail", ruleId: rule.id, title: "COMP2521 Assignment 2",
      summary: "due Friday", importanceScore: 9, ext: { topic_key: "comp2521" },
    }));
    await store.saveSecret({ slot: "tier3", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "tier3-model" });
    const bodies: string[] = [];
    const fetchImpl: typeof fetch = async (_input, init) => {
      if (typeof init?.body === "string") bodies.push(init.body);
      return completion("report");
    };
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]), llmOptions: { fetchImpl, baseBackoffMs: 1 } });
    await engine.generateReport({ timeScope: { mode: "date_range", fromTs: NOW - 1_000, toTs: NOW + 1_000 } });
    const sent = bodies.map((body) => {
      try {
        const parsed = JSON.parse(body) as { messages?: Array<{ content?: string }> };
        return (parsed.messages ?? []).map((message) => message.content ?? "").join("\n");
      } catch {
        return body;
      }
    }).join("\n");
    expect(sent).toContain('"ruleName":"School"');
    expect(sent).toContain('"fixedBriefingPrefix":true');
    expect(sent).toContain('"fixed_briefing_prefix":true');
    const messages = buildTier3Messages("[]", { ...createDefaultConfig({ uiLocale: "en-US" }), rules: [rule] }, { truncatedCount: 0 });
    expect(messages[0]?.content).toContain('"fixed_briefing_prefix":true');
  });

  it("saves add_rule and update_rule with the fixed prefix flag", async () => {
    const store = makeStore();
    await seedConfig(store);
    const engine = createCoreEngine({ store, adapter: new MockAdapter([]) });
    const rule = makeRule({ id: "rule_saved", name: "Saved", color: "#2B8A3E", fixed_briefing_prefix: true });
    await engine.applyPatch({
      patch_version: 1,
      summary: "add rule",
      operations: [{ op: "add_rule", rule }],
    });
    const afterAdd = await store.getConfig();
    expect(afterAdd.rules.find((entry) => entry.id === rule.id)?.fixed_briefing_prefix).toBe(true);
    await engine.applyPatch({
      patch_version: 1,
      summary: "update rule",
      operations: [{ op: "update_rule", rule_id: rule.id, changes: { fixed_briefing_prefix: false } }],
    });
    const afterUpdate = await store.getConfig();
    expect(afterUpdate.rules.find((entry) => entry.id === rule.id)?.fixed_briefing_prefix).toBe(false);
  });

  it("renders the fixed-prefix checkbox and a WCAG-safe adaptive pill preview", async () => {
    const rule = makeRule({ id: "rule_ui", name: "School", color: "#364FC7", fixed_briefing_prefix: true });
    const view = await render(<RuleEditorForm locale="en-US" rule={rule} onClose={() => undefined} />);
    const checkbox = view.container.querySelector<HTMLInputElement>('[data-testid="rule-fixed-briefing-prefix-checkbox"]');
    expect(checkbox?.checked).toBe(true);
    expect(view.container.querySelector('[data-testid="tag-color-preview"]')).not.toBeNull();
    await unmount(view);

    for (const color of ["#364FC7", "#2B8A3E", "#D97706", "#C92A2A", "#495057", "#0067C0"]) {
      for (const dark of [false, true]) {
        const palette = deriveTagPillPalette(color, dark);
        const composited = compositeOverCanvas(palette.backgroundColor, dark ? "#13161a" : "#ffffff");
        expect(contrastRatio(palette.color, composited)).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it("persists fixed prefix from the rule editor and color from the project sidebar", async () => {
    const view = await render(<RuleEditorForm locale="en-US" rule={null} onClose={() => undefined} />);
    const nameInput = view.container.querySelector<HTMLInputElement>("form input");
    expect(nameInput).not.toBeNull();
    act(() => { setInputValue(nameInput as HTMLInputElement, "School"); });
    const checkbox = view.container.querySelector<HTMLInputElement>('[data-testid="rule-fixed-briefing-prefix-checkbox"]');
    act(() => { checkbox?.click(); });
    const form = view.container.querySelector("form");
    await act(async () => {
      form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    await flush();
    const saved = (await runtimeStore.getConfig()).rules.find((entry) => entry.name === "School");
    expect(saved?.fixed_briefing_prefix).toBe(true);
    await unmount(view);

    projectActions.replaceAllProjects([]);
    const sidebar = await render(
      <ProjectSetSidebar
        projects={[]}
        activeId={null}
        rules={[]}
        locale="en-US"
        onSelect={() => undefined}
        onSelectFree={() => undefined}
        freeChainCount={0}
        projectStatuses={new Map()}
        sortMode="manual"
      />,
    );
    const newProject = Array.from(sidebar.container.querySelectorAll("button")).find((button) => button.textContent === uiT("en-US", "projects.newProject"));
    act(() => { newProject?.click(); });
    await flush(2);
    expect(sidebar.container.querySelector('[data-testid="tag-color-preview"]')).not.toBeNull();
    const projectName = sidebar.container.querySelector<HTMLInputElement>("input");
    expect(projectName).not.toBeNull();
    act(() => { setInputValue(projectName as HTMLInputElement, "Housing"); });
    act(() => {
      (sidebar.container.querySelector('button[aria-label="#2563EB"]') as HTMLButtonElement | null)?.click();
    });
    const create = Array.from(sidebar.container.querySelectorAll("button")).find((button) => button.textContent === uiT("en-US", "projects.createBtn"));
    act(() => { create?.click(); });
    await flush(2);
    expect(getProjectsSnapshot()[0]?.name).toBe("Housing");
    expect(getProjectsSnapshot()[0]?.color).toBe("#2563EB");
    await unmount(sidebar);
  });
});
describe("Phase 5.6 Milestone 4 briefing tag pills and inheritance", () => {
  it("resolves direct rule and project colors, including linked-rule inheritance", () => {
    const rule = makeRule({ id: "rule_school", name: "School", color: "#364FC7" });
    const housing = makeProject({ id: "project_housing", name: "Housing", color: "#2B8A3E" });
    const inherited = makeProject({ id: "project_inherit", name: "Inherited", linkedRuleIds: [rule.id] });
    const resolver = createBriefingTagResolver({
      rules: [rule], projects: [housing, inherited], items: [], reportItemIds: [], eventChains: [],
    });
    expect(resolver("School", "[School] update")).toBe("#364FC7");
    expect(resolver("housing", "[Housing] update")).toBe("#2B8A3E");
    expect(resolver("Inherited", "[Inherited] update")).toBe("#364FC7");
    expect(resolver("Unknown", "[Unknown] update")).toBeNull();
  });

  it("inherits a parent rule color for a course-code tag", async () => {
    const rule = makeRule({ id: "rule_school", name: "学校", color: "#364FC7", match_hint: "university, campus" });
    const item = makeItem({
      id: "comp-item", emailId: "comp-mail", ruleId: rule.id,
      title: "COMP2521 Assignment 2 due Friday", summary: "Submit the assignment before Friday",
      importanceScore: 8, ext: { topic_key: "comp2521-assignment" },
    });
    const resolver = createBriefingTagResolver({
      rules: [rule], projects: [], items: [item], reportItemIds: [item.id], eventChains: [],
    });
    expect(resolver("COMP2521", "- [COMP2521] Assignment 2 due Friday")).toBe("#364FC7");
    const view = await render(
      <SafeMarkdown content={"- [COMP2521] Assignment 2 due Friday"} briefingTagResolver={resolver} isDark={false} />,
    );
    const pill = view.container.querySelector('[data-testid="briefing-tag-pill"]');
    expect(pill?.getAttribute("data-tag")).toBe("COMP2521");
    expect(pill?.getAttribute("data-colored")).toBe("true");
    expect(pill?.textContent).toBe("COMP2521");
    await unmount(view);
  });

  it("renders neutral pills for unassociated tags and leaves GFM checkboxes untouched", async () => {
    const resolver = createBriefingTagResolver({ rules: [], projects: [], items: [], reportItemIds: [], eventChains: [] });
    const view = await render(
      <div>
        <SafeMarkdown content={"- [Unknown] Something"} briefingTagResolver={resolver} isDark={true} />
        <SafeMarkdown content={"- [x] Done task\n- [ ] Open task"} briefingTagResolver={resolver} isDark={true} />
      </div>,
    );
    const pills = Array.from(view.container.querySelectorAll('[data-testid="briefing-tag-pill"]'));
    expect(pills).toHaveLength(1);
    expect(pills[0]?.getAttribute("data-colored")).toBe("false");
    expect(pills[0]?.className).toContain("ci-badge-neutral");
    expect(view.container.querySelectorAll('input[type="checkbox"]').length).toBe(2);
    await unmount(view);
  });

  it("supports loose list paragraphs and project-linked event chain tags", async () => {
    const project = makeProject({ id: "project_lease", name: "Lease", color: "#2B8A3E" });
    const chain = makeChain({ id: "chain_lease", projectId: project.id, title: "Lease renewal", topicKey: "lease-renewal" });
    const resolver = createBriefingTagResolver({
      rules: [], projects: [project], items: [], reportItemIds: [], eventChains: [chain],
    });
    expect(resolver("lease-renewal", "anything")).toBe("#2B8A3E");
    const item = makeItem({
      id: "loose-item", emailId: "loose-mail", ruleId: null,
      title: "Lease renewal", summary: "Sign the lease", ext: { topic_key: "lease-renewal" },
    });
    const itemResolver = createBriefingTagResolver({
      rules: [makeRule({ id: "rule_lease", name: "Lease", color: "#2B8A3E" })],
      projects: [project], items: [item], reportItemIds: [item.id], eventChains: [chain],
    });
    const view = await render(
      <SafeMarkdown content={"- [Lease] **Important** renewal\n\n  Extra detail"} briefingTagResolver={itemResolver} isDark={false} />,
    );
    expect(view.container.querySelector('[data-testid="briefing-tag-pill"]')).not.toBeNull();
    expect(view.container.textContent).toContain("Important");
    await unmount(view);
  });
});

describe("Phase 5.6 Milestone 4 collapsible auto-dismiss radar", () => {
  function radar(emails: StoredEmail[], items: ExtractedItem[], chains: EventChainRecord[] = []) {
    return (
      <HighPriorityRadar
        emails={emails}
        effectiveItems={items}
        rules={[]}
        locale="en-US"
        onSelectEmail={() => undefined}
        onOpenClient={() => undefined}
        nowMs={NOW}
        eventChains={chains}
      />
    );
  }

  it("auto-compacts to one line when there are zero urgent items", async () => {
    const email = makeEmail({ id: "calm" });
    const item = makeItem({ id: "calm-item", emailId: "calm", importanceScore: 2, title: "Note", summary: "Nothing urgent" });
    const view = await render(radar([email], [item]));
    const section = view.container.querySelector('[data-testid="radar-section"]');
    expect(section?.getAttribute("data-collapsed")).toBe("true");
    expect(view.container.querySelector('[data-testid="radar-resize-handle"]')).toBeNull();
    expect(view.container.textContent).toContain(uiT("en-US", "radar.empty"));
    await unmount(view);
  });

  it("collapses, expands, drags with clamped bounds, resets, and persists", async () => {
    const email = makeEmail({ id: "urgent" });
    const item = makeItem({ id: "urgent-item", emailId: "urgent", importanceScore: 9, title: "Urgent", summary: "Act now" });
    const view = await render(radar([email], [item]));
    const section = () => view.container.querySelector('[data-testid="radar-section"]');
    expect(section()?.getAttribute("data-collapsed")).toBe("false");
    const toggle = view.container.querySelector<HTMLButtonElement>('[data-testid="radar-collapse-toggle"]');
    expect(toggle).not.toBeNull();
    act(() => { toggle?.click(); });
    await flush(2);
    expect(section()?.getAttribute("data-collapsed")).toBe("true");
    expect(localStorage.getItem("ci.radar.collapsed")).toBe("1");
    act(() => { toggle?.click(); });
    await flush(2);
    expect(section()?.getAttribute("data-collapsed")).toBe("false");
    const handle = view.container.querySelector<HTMLElement>('[data-testid="radar-resize-handle"]');
    expect(handle).not.toBeNull();
    const body = () => handle?.previousElementSibling as HTMLElement | null;
    expect(body()?.style.height).toBe("148px");
    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 200 });
    act(() => { window.dispatchEvent(mouseEvent("mousemove", { clientY: 320 })); });
    act(() => { window.dispatchEvent(mouseEvent("mouseup", {})); });
    await flush(2);
    expect(body()?.style.height).toBe("268px");
    expect(localStorage.getItem("ci.radar.height")).toBe("268");
    dispatchMouse(handle as HTMLElement, "mousedown", { clientY: 200 });
    act(() => { window.dispatchEvent(mouseEvent("mousemove", { clientY: -2000 })); });
    act(() => { window.dispatchEvent(mouseEvent("mouseup", {})); });
    await flush(2);
    expect(body()?.style.height).toBe("76px");
    act(() => { (handle as HTMLElement).dispatchEvent(mouseEvent("dblclick", {})); });
    await flush(2);
    expect(body()?.style.height).toBe("148px");
    expect(localStorage.getItem("ci.radar.height")).toBe("148");
    await unmount(view);
  });

  it("expires verification codes after fifteen minutes without rerunning AI", () => {
    const fresh = makeEmail({ id: "otp-fresh", specialType: "otp_fasttrack", otpCode: "123456", receivedAt: NOW - 5 * 60_000 });
    const old = makeEmail({ id: "otp-old", specialType: "otp_fasttrack", otpCode: "654321", receivedAt: NOW - 16 * 60_000 });
    const freshItem = makeItem({ id: "otp-fresh-item", emailId: "otp-fresh", importanceScore: 9, title: "验证码", summary: "Your code" });
    const oldItem = makeItem({ id: "otp-old-item", emailId: "otp-old", importanceScore: 9, title: "验证码", summary: "Your code" });
    expect(isExpiredOtpRadarItem(fresh, freshItem, NOW)).toBe(false);
    expect(isExpiredOtpRadarItem(old, oldItem, NOW)).toBe(true);
    const security = makeEmail({ id: "security-mail", receivedAt: NOW - 60 * 60_000 });
    const securityItem = makeItem({ id: "security-item", emailId: "security-mail", title: "Security alert: abnormal login", summary: "verification code requested" });
    expect(isExpiredOtpRadarItem(security, securityItem, NOW)).toBe(false);
  });

  it("evicts mostly_done and completed event chains and settled canonical stages", () => {
    const email = makeEmail({ id: "chain-mail" });
    const item = makeItem({ id: "chain-item", emailId: "chain-mail", importanceScore: 9, ext: { topic_key: "lease" } });
    const mostly = makeChain({ id: "chain-mostly", canonicalStage: "mostly_done", boundEmailIds: [email.id] });
    const completed = makeChain({ id: "chain-completed", canonicalStage: "completed", topicKey: "lease" });
    expect(isResolvedByEventChain(email, item, [item], [mostly])).toBe(true);
    expect(isResolvedByEventChain(email, item, [item], [completed])).toBe(true);
    const settledItem = makeItem({ id: "settled-item", emailId: "chain-mail", importanceScore: 9, ext: { topic_key: "lease", canonical_stage: "completed" } });
    expect(isResolvedByEventChain(email, settledItem, [settledItem], [])).toBe(true);
  });

  it("dismisses manually, persists in place across remounts, and can be cleared", async () => {
    const email = makeEmail({ id: "dismiss-mail" });
    const item = makeItem({ id: "dismiss-item", emailId: "dismiss-mail", importanceScore: 9, title: "Dismiss me", summary: "Act now" });
    await runtimeStore.emails.put(email);
    await runtimeStore.items.put(item);
    const first = await render(radar([email], [item]));
    const dismiss = first.container.querySelector<HTMLButtonElement>('[data-testid="radar-dismiss-btn-dismiss-item"]');
    expect(dismiss).not.toBeNull();
    act(() => { dismiss?.click(); });
    await flush(2);
    await flushRadarPersistence();
    expect(first.container.querySelector('[data-testid="radar-section"]')?.getAttribute("data-collapsed")).toBe("true");
    expect(localStorage.getItem("ci.radar.dismissed")).toBeNull();
    expect([...getDismissedRadarIds()]).toEqual(expect.arrayContaining(["dismiss-mail", "dismiss-item"]));
    expect((await runtimeStore.emails.get("dismiss-mail"))?.radarAcknowledged).toBe(true);
    expect((await runtimeStore.items.get("dismiss-item"))?.radarAcknowledged).toBe(true);
    await unmount(first);

    const second = await render(radar([email], [item]));
    expect(second.container.querySelector('[data-testid="radar-section"]')?.getAttribute("data-collapsed")).toBe("true");
    await unmount(second);

    clearDismissedRadarItems();
    await flushRadarPersistence();
    const third = await render(radar([email], [item]));
    expect(third.container.querySelector('[data-testid="radar-section"]')?.getAttribute("data-collapsed")).toBe("false");
    await unmount(third);
  });
});
describe("Phase 5.6 Milestone 4 cleaned-view translation", () => {
  it("resolves the email_translate slot with chat and tier1 fallbacks", async () => {
    const store = makeStore();
    await expect(resolveEmailTranslateSlot(store)).rejects.toMatchObject({ errorKey: "engine.error.missing_slot" });
    await store.saveSecret({ slot: "chat", baseUrl: "https://llm.test/v1", apiKey: "sk-chat", model: "chat-model" });
    expect((await resolveEmailTranslateSlot(store)).slot).toBe("chat");
    await store.saveSecret({ slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-tier1", model: "tier1-model" });
    expect((await resolveEmailTranslateSlot(store)).slot).toBe("chat");
    await store.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-translate", model: "translate-model" });
    expect((await resolveEmailTranslateSlot(store)).slot).toBe("email_translate");
  });

  it("keeps the key template in lockstep with ten slots", () => {
    const template = JSON.parse(buildBlankKeyTemplate()) as { slots: Record<string, unknown> };
    expect(ALL_SLOTS).toContain("email_translate");
    expect(template.slots["email_translate"]).toBeDefined();
    expect(ALL_SLOTS).toHaveLength(10);
  });

  it("hashes content deterministically and preserves table, list, and link blocks", () => {
    const markdown = [
      "# Heading",
      "",
      "First paragraph.",
      "",
      "- item one",
      "- item two",
      "",
      "| Course | Due |",
      "| --- | --- |",
      "| COMP2521 | Friday |",
      "",
      "[Link](https://example.com/a?b=1) and **bold**.",
    ].join("\n");
    expect(computeTranslationContentHash(markdown)).toBe(computeTranslationContentHash(markdown));
    expect(computeTranslationContentHash(markdown)).not.toBe(computeTranslationContentHash(markdown + "x"));
    expect(computeTranslationContentHash(markdown).endsWith(":" + markdown.length)).toBe(true);
    expect(buildTranslationCacheKey("mail", "zh-CN", "hash")).toBe("mail::zh-CN::hash");
    const blocks = splitMarkdownIntoBlocks(markdown);
    expect(blocks).toContain("# Heading");
    expect(blocks).toContain("- item one\n- item two");
    expect(blocks.some((block) => block.includes("| Course | Due |"))).toBe(true);
    expect(blocks.some((block) => block.includes("[Link](https://example.com/a?b=1)"))).toBe(true);
  });

  it("translates blocks 1:1, caches the record, and reuses it without extra calls", async () => {
    const store = makeStore();
    const markdown = "Hello world\n\n| Course | Due |\n| --- | --- |\n| COMP2521 | Friday |";
    const email = makeEmail({ id: "translate-mail", cleanMarkdown: markdown });
    await store.emails.put(email);
    await store.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    const blocks = splitMarkdownIntoBlocks(markdown);
    const translations = blocks.map((block) => "译:" + block);
    let calls = 0;
    const fetchImpl: typeof fetch = async () => {
      calls += 1;
      return completion(JSON.stringify({ translations }));
    };
    const first = await translateEmailContent({
      store, emailId: email.id, markdown, targetLanguage: "zh-CN", fetchImpl,
    });
    expect(first.cached).toBe(false);
    expect(first.record.segments).toHaveLength(blocks.length);
    expect(first.record.translatedMarkdown).toContain("| Course | Due |");
    expect(calls).toBe(1);
    const persisted = await store.getEmailTranslation(first.record.cacheKey);
    expect(persisted?.translatedMarkdown).toBe(first.record.translatedMarkdown);
    const second = await translateEmailContent({
      store, emailId: email.id, markdown, targetLanguage: "zh-CN", fetchImpl,
    });
    expect(second.cached).toBe(true);
    expect(calls).toBe(1);
    const cached = await getCachedEmailTranslation({ store, emailId: email.id, markdown, targetLanguage: "zh-CN" });
    expect(cached?.cacheKey).toBe(first.record.cacheKey);
  });

  it("records token usage through monitored fetch", async () => {
    const store = makeStore();
    await store.emails.put(makeEmail({ id: "token-mail", cleanMarkdown: "Hello" }));
    await store.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    tokenActions.resetTodayUsage();
    const before = getTokenSnapshot().todayUsed;
    const fetchMock = vi.fn(async () => completion(JSON.stringify({ translations: ["你好"] }), 321));
    vi.stubGlobal("fetch", fetchMock);
    await translateEmailContent({ store, emailId: "token-mail", markdown: "Hello", targetLanguage: "zh-CN" });
    await new Promise<void>((resolve) => setTimeout(resolve, 10));
    expect(getTokenSnapshot().todayUsed).toBeGreaterThanOrEqual(before + 321);
  });

  it("aborts immediately when the signal is cancelled", async () => {
    const store = makeStore();
    await store.emails.put(makeEmail({ id: "abort-mail", cleanMarkdown: "Hello" }));
    await store.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    const controller = new AbortController();
    const fetchImpl: typeof fetch = async (_input, init) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === null || signal === undefined) return;
      if (signal.aborted) reject(Object.assign(new Error("aborted"), { name: "AbortError" }));
      else signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
    });
    const task = translateEmailContent({
      store, emailId: "abort-mail", markdown: "Hello", targetLanguage: "zh-CN", signal: controller.signal, fetchImpl,
    });
    controller.abort();
    await expect(task).rejects.toMatchObject({ name: "LLMAbortError" });
  });

  it("refuses to translate at the daily soft cap", async () => {
    const store = makeStore();
    await store.emails.put(makeEmail({ id: "cap-mail", cleanMarkdown: "Hello" }));
    await store.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    tokenActions.setDailySoftCap(1_000);
    tokenActions.recordTokens(1_000);
    await expect(translateEmailContent({
      store, emailId: "cap-mail", markdown: "Hello", targetLanguage: "zh-CN",
    })).rejects.toThrow("Daily usage cap reached");
  });

  it("loads a cached translation with zero fetches and switches views", async () => {
    const email = makeEmail({ id: "ui-translate-mail", cleanMarkdown: "Hello world" });
    await runtimeStore.emails.put(email);
    await runtimeStore.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    await translateEmailContent({
      store: runtimeStore,
      emailId: email.id,
      markdown: email.cleanMarkdown,
      targetLanguage: "zh-CN",
      fetchImpl: async () => completion(JSON.stringify({ translations: ["你好世界"] })),
    });
    const fetchMock = vi.fn(async () => {
      throw new Error("cached translation must not fetch");
    });
    vi.stubGlobal("fetch", fetchMock);
    const view = await render(<EmailCleanedBodyView email={email} ext={undefined} locale="en-US" />);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(view.container.textContent).toContain("你好世界");
    expect(view.container.textContent).toContain(uiT("en-US", "detail.translateCached"));
    expect(view.container.querySelector('[data-testid="email-translate-mode-group"]')).not.toBeNull();
    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="translate-mode-original"]')?.click(); });
    await flush(2);
    expect(view.container.textContent).toContain("Hello world");
    act(() => { view.container.querySelector<HTMLButtonElement>('[data-testid="translate-mode-bilingual"]')?.click(); });
    await flush(2);
    expect(view.container.querySelector('[data-testid="email-bilingual-view"]')).not.toBeNull();
    expect(view.container.textContent).toContain("Hello world");
    expect(view.container.textContent).toContain("你好世界");
    expect(fetchMock).not.toHaveBeenCalled();
    await unmount(view);
  });

  it("translates on demand, caches the result, and reopens with zero extra fetches", async () => {
    const email = makeEmail({ id: "on-demand-mail", cleanMarkdown: "Hello world" });
    await runtimeStore.emails.put(email);
    await runtimeStore.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    const fetchMock = vi.fn(async () => completion(JSON.stringify({ translations: ["你好世界"] }), 111));
    vi.stubGlobal("fetch", fetchMock);
    const first = await render(<EmailCleanedBodyView email={email} ext={undefined} locale="en-US" />);
    const translate = first.container.querySelector<HTMLButtonElement>('[data-testid="email-translate-btn"]');
    expect(translate).not.toBeNull();
    await act(async () => { translate?.click(); });
    await flush(4);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(first.container.textContent).toContain("你好世界");
    await unmount(first);

    const secondFetch = vi.fn(async () => {
      throw new Error("cache hit must not fetch");
    });
    vi.stubGlobal("fetch", secondFetch);
    const second = await render(<EmailCleanedBodyView email={email} ext={undefined} locale="en-US" />);
    expect(secondFetch).not.toHaveBeenCalled();
    expect(second.container.textContent).toContain("你好世界");
    expect(second.container.textContent).toContain(uiT("en-US", "detail.translateCached"));
    await unmount(second);
  });

  it("cancels an in-flight translation from the toolbar", async () => {
    const email = makeEmail({ id: "cancel-mail", cleanMarkdown: "Hello world" });
    await runtimeStore.emails.put(email);
    await runtimeStore.saveSecret({ slot: "email_translate", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "translate-model" });
    const fetchMock = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => new Promise<Response>((_resolve, reject) => {
      const signal = init?.signal;
      if (signal === null || signal === undefined) return;
      signal.addEventListener("abort", () => reject(Object.assign(new Error("aborted"), { name: "AbortError" })), { once: true });
    }));
    vi.stubGlobal("fetch", fetchMock);
    const view = await render(<EmailCleanedBodyView email={email} ext={undefined} locale="en-US" />);
    const translate = view.container.querySelector<HTMLButtonElement>('[data-testid="email-translate-btn"]');
    act(() => { translate?.click(); });
    await flush(2);
    const cancel = view.container.querySelector<HTMLButtonElement>('[data-testid="email-translate-cancel-btn"]');
    expect(cancel).not.toBeNull();
    await act(async () => { cancel?.click(); });
    await flush(3);
    expect(view.container.querySelector('[data-testid="email-translate-btn"]')).not.toBeNull();
    expect(view.container.querySelector('[data-testid="email-translate-cancel-btn"]')).toBeNull();
    await unmount(view);
  });
});