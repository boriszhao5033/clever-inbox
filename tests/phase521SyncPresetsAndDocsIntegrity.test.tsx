import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { act, useState, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CleverInboxStore,
  SYNC_COVERAGE_SAFETY_OVERLAP_MS,
  computeUncoveredSyncWindows,
  type LocaleCode,
  type MailAccountInfo,
} from "../src/index";
import {
  DAY_MS,
  MONTH_MS,
  SYNC_SCOPE_PREFS_KEY,
  SYNC_SCOPE_PRESETS,
  SyncScopeControls,
  YEAR_MS,
  computeScopeCutoff,
  defaultSyncScopeValue,
  formatDateInput,
  loadSyncScopePrefs,
  saveSyncScopePrefs,
  type SyncScopePrefs,
  type SyncScopeValue,
  type SyncSpanUnit,
} from "../src/ui/components/SyncScopeControls";
import { SyncScopeModal } from "../src/ui/components/SyncScopeModal";
import { executeToolCall } from "../src/ui/copilot/copilotToolRunner";
import { windowedAdapter } from "../src/ui/services/runtime";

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

const REPO_ROOT = process.cwd();
const FIXED_NOW = Date.UTC(2026, 5, 15, 12, 0, 0);

const DELIVERY_DOCS: readonly string[] = [
  "README.md",
  "README.zh-CN.md",
  "docs/INSTALL_GUIDE.zh-CN.md",
  "docs/INSTALL_GUIDE.en-US.md",
  "docs/CONFIGURATION_GUIDE.zh-CN.md",
  "docs/CONFIGURATION_GUIDE.en-US.md",
  "docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md",
  "docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md",
  "docs/AI_INTERFACE_SPEC.md",
  "docs/AI_REACHABILITY_REPORT.zh-CN.md",
  "src/docs/MANUAL.zh-CN.md",
  "src/docs/MANUAL.en-US.md",
  "public/manuals/MANUAL.zh-CN.md",
  "public/manuals/MANUAL.en-US.md",
];

const BANNED_TERMS: readonly string[] = [
  "__ci_harness",
  "devHarness",
  ".local-fixtures",
  "__CI_HARNESS__",
  "harness-dev-proxy-key",
];

const MANUAL_JARGON: readonly string[] = [
  "Tier 1",
  "Tier 2",
  "Tier 3",
  "JSON",
  "Schema",
  "Patch",
  "Tombstone",
  "IndexedDB",
  "MIME",
  "Cron",
  "Adapter",
];

interface View { container: HTMLDivElement; root: Root; }
const views: View[] = [];

function readUtf8(relativePath: string): string {
  return readFileSync(join(REPO_ROOT, relativePath), "utf8");
}

function sleep(ms: number): Promise<void> {
  return new Promise<void>((done) => { setTimeout(() => done(), ms); });
}

async function flush(rounds = 6): Promise<void> {
  for (let index = 0; index < rounds; index += 1) {
    await act(async () => { await sleep(20); });
  }
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => { root.render(element); });
  const view: View = { container, root };
  views.push(view);
  await flush();
  return view;
}

async function unmount(view: View): Promise<void> {
  await act(async () => { view.root.unmount(); });
  view.container.remove();
  const index = views.indexOf(view);
  if (index >= 0) views.splice(index, 1);
}

interface ScopeHarnessProps {
  locale: LocaleCode;
  initial: SyncScopeValue;
  changes: SyncScopeValue[];
}

function ScopeHarness(props: ScopeHarnessProps): ReactElement {
  const [value, setValue] = useState<SyncScopeValue>(props.initial);
  return (
    <SyncScopeControls
      locale={props.locale}
      accounts={[]}
      selectedAccountIds={[]}
      onToggleAccount={() => undefined}
      onSelectAll={() => undefined}
      onClearAll={() => undefined}
      value={value}
      onChange={(next) => { props.changes.push(next); setValue(next); }}
      tier="none"
      showFirstImportNotice={false}
    />
  );
}

function presetButton(view: View, id: string): HTMLButtonElement | null {
  return view.container.querySelector<HTMLButtonElement>('[data-testid="sync-preset-' + id + '"]');
}

function activePresetCount(view: View): number {
  return view.container.querySelectorAll('[data-testid^="sync-preset-"].ci-seg-btn-active').length;
}

function setInputValue(input: HTMLInputElement, value: string): void {
  const descriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
  descriptor?.set?.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

function setSelectValue(select: HTMLSelectElement, value: string): void {
  select.value = value;
  select.dispatchEvent(new Event("change", { bubbles: true }));
}

function spanValue(unit: SyncSpanUnit, amount: number): SyncScopeValue {
  return {
    mode: "years",
    years: unit === "years" ? amount : 1,
    startDate: "",
    spanUnit: unit,
    spanAmount: amount,
  };
}

function normalizeLinkTarget(raw: string): string | null {
  let target = raw.trim();
  if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1).trim();
  const whitespaceIndex = target.search(/\s+/);
  if (whitespaceIndex >= 0) target = target.slice(0, whitespaceIndex);
  target = target.split("#")[0] ?? "";
  if (target.length === 0) return null;
  if (/^(https?:|mailto:|tel:|data:)/i.test(target)) return null;
  if (target.startsWith("#") || target.startsWith("//")) return null;
  try {
    return decodeURIComponent(target);
  } catch {
    return target;
  }
}

function extractRelativeLinks(text: string): string[] {
  const links: string[] = [];
  const linkPattern = /!?\[[^\]]*\]\(([^)]+)\)/g;
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    let match: RegExpExecArray | null = linkPattern.exec(line);
    while (match !== null) {
      const group = match[1];
      if (group !== undefined) links.push(group);
      match = linkPattern.exec(line);
    }
    linkPattern.lastIndex = 0;
  }
  return links;
}

describe("Phase 5.21 8-tier sync presets, cutoff math, coverage gaps and preference restore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  afterEach(async () => {
    for (const view of views.splice(0)) {
      try { await unmount(view); } catch { /* already unmounted */ }
    }
    vi.restoreAllMocks();
    localStorage.clear();
  });

  it("renders all eight Chinese presets and activates the one-month default for new users", async () => {
    const changes: SyncScopeValue[] = [];
    const view = await render(<ScopeHarness locale="zh-CN" initial={defaultSyncScopeValue()} changes={changes} />);
    const buttons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[data-testid^="sync-preset-"]'));
    expect(buttons).toHaveLength(SYNC_SCOPE_PRESETS.length);
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      "7天", "1个月", "3个月", "6个月", "1年", "2年", "5年", "10年",
    ]);
    expect(presetButton(view, "1m")?.className).toContain("ci-seg-btn-active");
    expect(presetButton(view, "7d")?.className).not.toContain("ci-seg-btn-active");
    const defaults = defaultSyncScopeValue();
    expect(defaults.mode).toBe("years");
    expect(defaults.spanUnit).toBe("months");
    expect(defaults.spanAmount).toBe(1);
  });

  it("renders all eight English presets", async () => {
    const changes: SyncScopeValue[] = [];
    const view = await render(<ScopeHarness locale="en-US" initial={defaultSyncScopeValue()} changes={changes} />);
    const buttons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[data-testid^="sync-preset-"]'));
    expect(buttons.map((button) => button.textContent?.trim())).toEqual([
      "7d", "1m", "3m", "6m", "1y", "2y", "5y", "10y",
    ]);
    expect(presetButton(view, "1m")?.className).toContain("ci-seg-btn-active");
  });

  it("fires onChange for every preset and for custom day, month and year spans", async () => {
    const changes: SyncScopeValue[] = [];
    const view = await render(<ScopeHarness locale="zh-CN" initial={defaultSyncScopeValue(FIXED_NOW)} changes={changes} />);

    for (const preset of SYNC_SCOPE_PRESETS) {
      const button = presetButton(view, preset.id);
      expect(button).not.toBeNull();
      await act(async () => { button?.click(); });
      const last = changes[changes.length - 1];
      expect(last).toBeDefined();
      expect(last?.mode).toBe("years");
      expect(last?.spanUnit).toBe(preset.unit);
      expect(last?.spanAmount).toBe(preset.amount);
      expect(presetButton(view, preset.id)?.className).toContain("ci-seg-btn-active");
      expect(activePresetCount(view)).toBe(1);
    }

    await act(async () => { presetButton(view, "7d")?.click(); });
    const dayInput = view.container.querySelector<HTMLInputElement>('[data-testid="sync-custom-span-input"]');
    expect(dayInput).not.toBeNull();
    if (dayInput !== null) await act(async () => { setInputValue(dayInput, "45"); });
    const afterDays = changes[changes.length - 1];
    expect(afterDays?.spanUnit).toBe("days");
    expect(afterDays?.spanAmount).toBe(45);

    const unitSelect = view.container.querySelector<HTMLSelectElement>('[data-testid="sync-custom-span-unit"]');
    expect(unitSelect).not.toBeNull();
    if (unitSelect !== null) await act(async () => { setSelectValue(unitSelect, "months"); });
    const afterMonths = changes[changes.length - 1];
    expect(afterMonths?.spanUnit).toBe("months");
    expect(afterMonths?.spanAmount).toBe(45);

    const monthInput = view.container.querySelector<HTMLInputElement>('[data-testid="sync-custom-span-input"]');
    if (monthInput !== null) await act(async () => { setInputValue(monthInput, "2"); });
    const afterTwoMonths = changes[changes.length - 1];
    expect(afterTwoMonths?.spanUnit).toBe("months");
    expect(afterTwoMonths?.spanAmount).toBe(2);

    if (unitSelect !== null) await act(async () => { setSelectValue(unitSelect, "years"); });
    const afterYears = changes[changes.length - 1];
    expect(afterYears?.spanUnit).toBe("years");
    expect(afterYears?.spanAmount).toBe(2);
    expect(presetButton(view, "2y")?.className).toContain("ci-seg-btn-active");
  });

  it("computes exact cutoff timestamps for all eight presets", () => {
    expect(computeScopeCutoff(spanValue("days", 7), FIXED_NOW)).toBe(FIXED_NOW - 7 * DAY_MS);
    expect(computeScopeCutoff(spanValue("months", 1), FIXED_NOW)).toBe(FIXED_NOW - 30 * DAY_MS);
    expect(computeScopeCutoff(spanValue("months", 3), FIXED_NOW)).toBe(FIXED_NOW - 90 * DAY_MS);
    expect(computeScopeCutoff(spanValue("months", 6), FIXED_NOW)).toBe(FIXED_NOW - 180 * DAY_MS);
    expect(computeScopeCutoff(spanValue("years", 1), FIXED_NOW)).toBe(FIXED_NOW - YEAR_MS);
    expect(computeScopeCutoff(spanValue("years", 2), FIXED_NOW)).toBe(FIXED_NOW - 2 * YEAR_MS);
    expect(computeScopeCutoff(spanValue("years", 5), FIXED_NOW)).toBe(FIXED_NOW - 5 * YEAR_MS);
    expect(computeScopeCutoff(spanValue("years", 10), FIXED_NOW)).toBe(FIXED_NOW - 10 * YEAR_MS);
    expect(computeScopeCutoff(spanValue("days", 7), FIXED_NOW)).toBe(FIXED_NOW - 7 * DAY_MS);
  });

  it("links mergeAccountSyncCoverage with historical gap computation for wider ranges", async () => {
    const store = new CleverInboxStore("Phase521Coverage-" + Math.random().toString(36).slice(2));
    try {
      const cutoff7 = FIXED_NOW - 7 * DAY_MS;
      const merged = await store.mergeAccountSyncCoverage("acc1", [{ fromTs: cutoff7, toTs: FIXED_NOW }], FIXED_NOW);
      expect(merged.intervals).toEqual([{ fromTs: cutoff7, toTs: FIXED_NOW }]);
      const stored = await store.getSyncCoverage("acc1");
      expect(stored?.intervals).toEqual([{ fromTs: cutoff7, toTs: FIXED_NOW }]);

      const overlap = SYNC_COVERAGE_SAFETY_OVERLAP_MS;
      const cases: ReadonlyArray<{ unit: SyncSpanUnit; amount: number }> = [
        { unit: "months", amount: 1 },
        { unit: "months", amount: 3 },
        { unit: "years", amount: 1 },
      ];
      for (const entry of cases) {
        const cutoff = computeScopeCutoff(spanValue(entry.unit, entry.amount), FIXED_NOW);
        expect(cutoff).toBeLessThan(cutoff7);
        const windows = computeUncoveredSyncWindows(cutoff, FIXED_NOW, stored?.intervals ?? []);
        const gap = windows.find((window) => window.fromTs === cutoff && window.toTs === cutoff7 + overlap);
        expect(gap).toBeDefined();
        expect(windows.some((window) => window.fromTs < cutoff)).toBe(false);
        expect(windowSpan(gap)).toBe(cutoff7 + overlap - cutoff);
      }
    } finally {
      await store.delete();
    }
  });

  it("round-trips new preference formats and restores legacy two-year scope", async () => {
    const daysScope: SyncScopeValue = {
      mode: "years",
      years: 1,
      startDate: formatDateInput(FIXED_NOW - 7 * DAY_MS),
      spanUnit: "days",
      spanAmount: 7,
    };
    const daysPrefs: SyncScopePrefs = { selectedAccountIds: ["acc1"], scope: daysScope };
    saveSyncScopePrefs(daysPrefs);
    const loadedDays = loadSyncScopePrefs();
    expect(loadedDays).not.toBeNull();
    expect(loadedDays?.selectedAccountIds).toEqual(["acc1"]);
    expect(loadedDays?.scope.mode).toBe("years");
    expect(loadedDays?.scope.spanUnit).toBe("days");
    expect(loadedDays?.scope.spanAmount).toBe(7);
    expect(loadedDays?.scope.startDate).toBe(daysScope.startDate);

    const monthsPrefs: SyncScopePrefs = {
      selectedAccountIds: ["acc2"],
      scope: {
        mode: "years",
        years: 1,
        startDate: formatDateInput(FIXED_NOW - 3 * MONTH_MS),
        spanUnit: "months",
        spanAmount: 3,
      },
    };
    saveSyncScopePrefs(monthsPrefs);
    const loadedMonths = loadSyncScopePrefs();
    expect(loadedMonths?.scope.spanUnit).toBe("months");
    expect(loadedMonths?.scope.spanAmount).toBe(3);

    localStorage.setItem(
      SYNC_SCOPE_PREFS_KEY,
      '{"selectedAccountIds":["acc1"],"scope":{"mode":"years","years":2,"startDate":"2024-01-01"}}',
    );
    const legacy = loadSyncScopePrefs();
    expect(legacy).not.toBeNull();
    expect(legacy?.selectedAccountIds).toEqual(["acc1"]);
    expect(legacy?.scope.mode).toBe("years");
    expect(legacy?.scope.years).toBe(2);
    expect(legacy?.scope.spanUnit).toBe("years");
    expect(legacy?.scope.spanAmount).toBe(2);
    if (legacy !== null) {
      const view = await render(<ScopeHarness locale="zh-CN" initial={legacy.scope} changes={[]} />);
      expect(presetButton(view, "2y")?.className).toContain("ci-seg-btn-active");
    }
  });

  it("opens the sync scope dialog with the eight presets and the one-month default", async () => {
    const accounts: MailAccountInfo[] = [{ id: "acc_modal", name: "Modal Account", type: "imap" }];
    vi.spyOn(windowedAdapter, "listAccounts").mockResolvedValue(accounts);
    const view = await render(<SyncScopeModal open={true} locale="zh-CN" onClose={() => undefined} />);
    expect(view.container.querySelector('[role="dialog"]')).not.toBeNull();
    const buttons = Array.from(view.container.querySelectorAll<HTMLButtonElement>('[data-testid^="sync-preset-"]'));
    expect(buttons).toHaveLength(8);
    expect(presetButton(view, "1m")?.className).toContain("ci-seg-btn-active");
  });
});

function windowSpan(interval: { fromTs: number; toTs: number } | undefined): number {
  if (interval === undefined) return 0;
  return interval.toTs - interval.fromTs;
}

describe("Phase 5.21 bilingual manual purity, mirror parity and Copilot read_manual retrieval", () => {
  it("keeps the src manuals byte-identical to the public mirrors", () => {
    const pairs: ReadonlyArray<readonly [string, string]> = [
      ["src/docs/MANUAL.zh-CN.md", "public/manuals/MANUAL.zh-CN.md"],
      ["src/docs/MANUAL.en-US.md", "public/manuals/MANUAL.en-US.md"],
    ];
    for (const pair of pairs) {
      const left = readFileSync(join(REPO_ROOT, pair[0]));
      const right = readFileSync(join(REPO_ROOT, pair[1]));
      expect(left.length).toBeGreaterThan(0);
      expect(left.equals(right)).toBe(true);
    }
  });

  it("drops legacy changelog blocks while keeping the 1.0.7 marker, six chapters and plain language", () => {
    const zh = readUtf8("src/docs/MANUAL.zh-CN.md");
    const en = readUtf8("src/docs/MANUAL.en-US.md");
    for (const legacy of ["新增内容", "延续自 v0.", "What's New"]) {
      expect(zh).not.toContain(legacy);
      expect(en).not.toContain(legacy);
    }
    expect(zh).toContain("v1.0.7");
    expect(en).toContain("v1.0.7");
    const zhChapters = [
      "第 1 章：3 分钟快速上手",
      "第 2 章：首页工作台详解",
      "第 3 章：分类规则与筛选",
      "第 4 章：专项追踪（事件链与项目对比表）",
      "第 5 章：右侧智能助手（AI 全可达操作指南）",
      "第 6 章：数据中心、设置与常见排障",
    ];
    const enChapters = [
      "Chapter 1: 3-Minute Quick Start",
      "Chapter 2: Home Workspace Tour",
      "Chapter 3: Classification Rules & Filtering",
      "Chapter 4: Project Tracking — Event Chains & Comparison Tables",
      "Chapter 5: Global Assistant — Natural-Language Control Guide",
      "Chapter 6: Data Center, Settings & Troubleshooting",
    ];
    for (const chapter of zhChapters) expect(zh).toContain(chapter);
    for (const chapter of enChapters) expect(en).toContain(chapter);
    for (const term of MANUAL_JARGON) {
      expect(zh).not.toContain(term);
      expect(en).not.toContain(term);
    }
  });

  it("retrieves the rewritten manual chapters through the read_manual Copilot tool", async () => {
    const zhCases: ReadonlyArray<{ query: string; expected: string }> = [
      { query: "deepseek-flash", expected: "deepseek-flash" },
      { query: "高优先级雷达", expected: "高优先级雷达" },
      { query: "批量管理", expected: "批量选择" },
      { query: "数据修复", expected: "数据修复" },
    ];
    for (const entry of zhCases) {
      const result = await executeToolCall({ tool: "read_manual", args: { query: entry.query } }, "zh-CN");
      expect(result.trace?.tool).toBe("read_manual");
      expect(result.content.length).toBeGreaterThan(0);
      expect(result.content).toContain(entry.expected);
    }

    const enCases: ReadonlyArray<{ query: string; expected: string }> = [
      { query: "deepseek-flash", expected: "deepseek-flash" },
      { query: "High-Priority Radar", expected: "High-Priority Radar" },
      { query: "Batch Management", expected: "Batch select" },
      { query: "Data Repair", expected: "Data Repair" },
    ];
    for (const entry of enCases) {
      const result = await executeToolCall({ tool: "read_manual", args: { query: entry.query } }, "en-US");
      expect(result.trace?.tool).toBe("read_manual");
      expect(result.content.length).toBeGreaterThan(0);
      expect(result.content).toContain(entry.expected);
    }
  });
});

describe("Phase 5.21 bilingual delivery docs integrity and zero dead links", () => {
  it("validates UTF-8 without BOM, version markers, banned terms and glued headings", () => {
    for (const relativePath of DELIVERY_DOCS) {
      const fullPath = join(REPO_ROOT, relativePath);
      expect(existsSync(fullPath)).toBe(true);
      const bytes = readFileSync(fullPath);
      expect(bytes.length).toBeGreaterThan(0);
      const hasBom = bytes.length >= 3 && bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf;
      expect(hasBom).toBe(false);
      const text = readFileSync(fullPath, "utf8");
      expect(text.includes("\uFFFD")).toBe(false);
      expect(text.includes("---#")).toBe(false);
      expect(text).toContain("1.0.7");
      for (const term of BANNED_TERMS) expect(text).not.toContain(term);
    }
  });

  it("keeps benchmark numbers, Thunderbird/DeepSeek appendices and the Dexie v13 facts", () => {
    for (const relativePath of ["README.md", "README.zh-CN.md"]) {
      const text = readUtf8(relativePath);
      for (const token of ["181,928", "2,043", "3,501", "deepseek-flash"]) expect(text).toContain(token);
    }
    for (const relativePath of ["docs/CONFIGURATION_GUIDE.zh-CN.md", "docs/CONFIGURATION_GUIDE.en-US.md"]) {
      const text = readUtf8(relativePath);
      for (const token of [
        "Thunderbird", "OAuth2", "993", "https://platform.deepseek.com", "https://api.deepseek.com", "deepseek-flash",
      ]) {
        expect(text).toContain(token);
      }
    }
    for (const relativePath of [
      "docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md",
      "docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md",
    ]) {
      const text = readUtf8(relativePath);
      for (const token of ["26", "Dexie", "Playbook A", "Playbook B", "Playbook C"]) expect(text).toContain(token);
    }
  });

  it("resolves every relative Markdown link to an existing repository file", () => {
    for (const relativePath of DELIVERY_DOCS) {
      const fullPath = join(REPO_ROOT, relativePath);
      const baseDir = dirname(fullPath);
      const links = extractRelativeLinks(readFileSync(fullPath, "utf8"));
      for (const raw of links) {
        const target = normalizeLinkTarget(raw);
        if (target === null) continue;
        expect(existsSync(resolve(baseDir, target))).toBe(true);
      }
    }
  });
});