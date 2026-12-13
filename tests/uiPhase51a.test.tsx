import { act, type ReactElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createDefaultConfig, uiT, type LocaleCode } from "../src/index";
import { OnboardingStepOrganize } from "../src/ui/components/OnboardingStepOrganize";
import { TodayBriefingPanel } from "../src/ui/components/TodayBriefingPanel";
import {
  clearSavedReportCheckpointTs,
  getSavedReportCheckpointTs,
  saveReportCheckpointTs,
} from "../src/ui/services/runtimeSupport";
import {
  DAY_MS,
  MAX_YEARS,
  computeScopeCutoff,
  getScopeTier,
} from "../src/ui/components/SyncScopeControls";
import {
  SCALE_ITEM_LIMIT,
  SCALE_SPAN_MS,
  needsScaleConfirm,
  type BriefingScopeStats,
} from "../src/ui/components/briefingScopeHelpers";

const YEAR_MS = 365.25 * DAY_MS;

const jobStateRef = vi.hoisted(() => ({
  current: {
    running: false,
    jobKind: null as "sync" | "report" | "rerun" | null,
    phaseKey: "status.ready",
    completed: 0,
    total: 0,
    cancelled: false,
    errorMessage: null as string | null,
  },
}));

vi.mock("../src/ui/services/runtime", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/ui/services/runtime")>();
  return {
    ...actual,
    useJobState: () => jobStateRef.current,
    queries: {
      ...actual.queries,
      listItems: async () => [],
      listEmails: async () => [],
    },
    runReportJob: async () => null,
    stopActiveJob: () => undefined,
  };
});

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

interface View {
  container: HTMLDivElement;
  root: Root;
}

async function render(element: ReactElement): Promise<View> {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(element);
  });
  return { container, root };
}

async function unmount(view: View): Promise<void> {
  await act(async () => {
    view.root.unmount();
  });
  view.container.remove();
}

async function flush(): Promise<void> {
  for (let index = 0; index < 5; index += 1) {
    await act(async () => {
      await new Promise<void>((resolve) => {
        setTimeout(() => resolve(), 20);
      });
    });
  }
}

function buttonByText(container: HTMLElement, text: string): HTMLButtonElement | undefined {
  return Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes(text) === true,
  );
}

const views: View[] = [];
afterEach(async () => {
  for (const view of views.splice(0)) await unmount(view);
  localStorage.clear();
});

describe("OnboardingStepOrganize import guardrails", () => {
  const locale: LocaleCode = "en-US";
  it("removes the estimate deadlock and enables the persistent start button after select all", async () => {
    const view = await render(<OnboardingStepOrganize locale={locale} config={createDefaultConfig()} />);
    views.push(view);
    await flush();

    const hint = view.container.querySelector('[data-testid="onboarding-static-sync-hint"]');
    expect(hint).not.toBeNull();
    expect(hint?.textContent ?? "").toContain(uiT(locale, "onboarding.step3.staticHint"));

    expect(buttonByText(view.container, uiT(locale, "onboarding.step3.estimate"))).toBeUndefined();

    const startBefore = view.container.querySelector<HTMLButtonElement>('[data-testid="onboarding-start-sync-btn"]');
    expect(startBefore).not.toBeNull();
    expect(startBefore?.disabled).toBe(true);

    const selectAll = buttonByText(view.container, uiT(locale, "sync.scope.selectAll"));
    expect(selectAll).toBeTruthy();
    await act(async () => {
      selectAll?.click();
    });
    await flush();

    const startAfter = view.container.querySelector<HTMLButtonElement>('[data-testid="onboarding-start-sync-btn"]');
    expect(startAfter).not.toBeNull();
    expect(startAfter?.disabled).toBe(false);

    expect(view.container.querySelector('[data-testid="onboarding-skip-to-workspace-btn"]')).not.toBeNull();
  });
});

describe("sync scope cutoffs and warning tiers", () => {
  const NOW = Date.parse("2026-01-01T00:00:00.000Z");
  it("classifies 5-year and 10-year boundaries", () => {
    expect(getScopeTier(NOW - 5 * YEAR_MS, NOW)).toBe("none");
    expect(getScopeTier(NOW - 5 * YEAR_MS - DAY_MS, NOW)).toBe("over5y");
    expect(getScopeTier(NOW - 10 * YEAR_MS, NOW)).toBe("over5y");
    expect(getScopeTier(NOW - 10 * YEAR_MS - DAY_MS, NOW)).toBe("over10y");
  });
  it("caps explicit dates and year spans at 30 years", () => {
    const floor = NOW - MAX_YEARS * YEAR_MS;
    expect(computeScopeCutoff({ mode: "date", years: 1, startDate: "1900-01-01" }, NOW)).toBeCloseTo(floor, -2);
    expect(computeScopeCutoff({ mode: "years", years: 999, startDate: "" }, NOW)).toBeCloseTo(floor, -2);
    expect(computeScopeCutoff({ mode: "years", years: 5, startDate: "" }, NOW)).toBeCloseTo(NOW - 5 * YEAR_MS, -2);
  });
});

describe("briefing checkpoint persistence", () => {
  it("saves the newest checkpoint, ignores invalid values and clears on demand", () => {
    localStorage.clear();
    expect(getSavedReportCheckpointTs()).toBe(0);
    saveReportCheckpointTs(1_000);
    expect(getSavedReportCheckpointTs()).toBe(1_000);
    saveReportCheckpointTs(500);
    expect(getSavedReportCheckpointTs()).toBe(1_000);
    saveReportCheckpointTs(2_000);
    expect(getSavedReportCheckpointTs()).toBe(2_000);
    saveReportCheckpointTs(0);
    saveReportCheckpointTs(Number.NaN);
    expect(getSavedReportCheckpointTs()).toBe(2_000);
    clearSavedReportCheckpointTs();
    expect(getSavedReportCheckpointTs()).toBe(0);
  });
});

describe("briefing scale confirmation", () => {
  function stats(patch: Partial<BriefingScopeStats>): BriefingScopeStats {
    return { matchedCount: 0, matchedEmails: 0, earliestMs: 0, latestMs: 0, spanMs: 0, ...patch };
  }
  it("requires a second confirmation above 100 items or 180 days", () => {
    expect(needsScaleConfirm(stats({ matchedCount: SCALE_ITEM_LIMIT }))).toBe(false);
    expect(needsScaleConfirm(stats({ matchedCount: SCALE_ITEM_LIMIT + 1 }))).toBe(true);
    expect(needsScaleConfirm(stats({ spanMs: SCALE_SPAN_MS }))).toBe(false);
    expect(needsScaleConfirm(stats({ spanMs: SCALE_SPAN_MS + 1 }))).toBe(true);
    expect(needsScaleConfirm(stats({ matchedCount: SCALE_ITEM_LIMIT, spanMs: SCALE_SPAN_MS }))).toBe(false);
  });
});

describe("TodayBriefingPanel job-kind ownership", () => {
  const locale: LocaleCode = "en-US";
  const reports: never[] = [];
  it("shows the generating state only for report jobs", async () => {
    jobStateRef.current = {
      running: true,
      jobKind: "sync",
      phaseKey: "status.fetching",
      completed: 0,
      total: 0,
      cancelled: false,
      errorMessage: null,
    };
    const syncView = await render(
      <TodayBriefingPanel reports={reports} hasEmails={true} locale={locale} autoReportOnStartup={false} />,
    );
    views.push(syncView);
    await flush();
    const syncText = syncView.container.textContent ?? "";
    expect(syncText).not.toContain(uiT(locale, "briefing.generating"));
    expect(syncText).not.toContain(uiT(locale, "top.stop"));

    jobStateRef.current = {
      running: true,
      jobKind: "report",
      phaseKey: "status.fetching",
      completed: 0,
      total: 0,
      cancelled: false,
      errorMessage: null,
    };
    const reportView = await render(
      <TodayBriefingPanel reports={reports} hasEmails={true} locale={locale} autoReportOnStartup={false} />,
    );
    views.push(reportView);
    await flush();
    expect(reportView.container.textContent ?? "").toContain(uiT(locale, "briefing.generating"));
  });
});