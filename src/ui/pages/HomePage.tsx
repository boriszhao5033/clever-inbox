import { useCallback, useEffect, useRef, useState, type MouseEvent as ReactMouseEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { createDefaultConfig, uiT, type LocaleCode, type StoredEmail } from "../../index";
import { EmailDetailSplitPane } from "../components/EmailDetailSplitPane";
import { HighPriorityRadar } from "../components/HighPriorityRadar";
import { InboxListPane } from "../components/InboxListPane";
import { OnboardingWizard } from "../components/OnboardingWizard";
import { ResizablePane } from "../components/ResizablePane";
import { TodayBriefingPanel } from "../components/TodayBriefingPanel";
import { isMailClientEnv, loadOfflineDemoWorkspace, openEmailInClient, store } from "../services/runtime";
import { useMergedWorkspaceItems, useWorkspaceLiveData, useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";
import { uiActions, useUiState } from "../state/uiStore";

export interface HomePageProps {
  locale: LocaleCode;
}

const BUTTON_CLASS = "ci-btn ci-btn-sm";
const PRIMARY_CLASS = "ci-btn ci-btn-primary ci-btn-sm";
const WORKSPACE_HEIGHT_KEY = "ci.home.workspaceHeight";
const SCREEN_FALLBACK_HEIGHT = "calc(100vh - 72px)";

function readCustomHeight(): number | null {
  try {
    if (typeof localStorage === "undefined") return null;
    const raw = localStorage.getItem(WORKSPACE_HEIGHT_KEY);
    if (raw === null) return null;
    const parsed = Number(raw);
    return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
  } catch {
    return null;
  }
}

function writeCustomHeight(value: number | null): void {
  try {
    if (typeof localStorage === "undefined") return;
    if (value === null) localStorage.removeItem(WORKSPACE_HEIGHT_KEY);
    else localStorage.setItem(WORKSPACE_HEIGHT_KEY, String(value));
  } catch {
    return;
  }
}

export function HomePage({ locale }: HomePageProps) {
  const data = useWorkspaceLiveData();
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const { itemsByEmail, effectiveItems } = useMergedWorkspaceItems();
  const uiState = useUiState();
  const [clientWarning, setClientWarning] = useState(false);
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const [canvasEl, setCanvasEl] = useState<HTMLDivElement | null>(null);
  const [viewportHeight, setViewportHeight] = useState(0);
  const [customHeight, setCustomHeight] = useState<number | null>(readCustomHeight);
  const selectedEmailId = uiState.viewportContext.selected_email_id;
  const activeAccount = uiState.viewportContext.active_account;
  const selectedEmail = useLiveQuery<StoredEmail | undefined>(
    () => (selectedEmailId === null ? Promise.resolve(undefined) : store.emails.get(selectedEmailId)),
    [selectedEmailId, refreshEpoch],
  );

  const setCanvas = useCallback((node: HTMLDivElement | null) => {
    canvasRef.current = node;
    setCanvasEl(node);
  }, []);

  useEffect(() => {
    uiActions.setViewportContext({ active_account: activeAccount, selected_email_id: selectedEmailId });
  }, [activeAccount, selectedEmailId]);

  const sawWorkspaceRef = useRef(false);
  useEffect(() => {
    if (data === undefined) return;
    if (!sawWorkspaceRef.current) {
      sawWorkspaceRef.current = true;
      return;
    }
    if (selectedEmailId === null) return;
    if (data.emails.some((email) => email.id === selectedEmailId)) return;
    uiActions.setViewportContext({ selected_email_id: null });
  }, [data, selectedEmailId]);

  useEffect(() => {
    if (canvasEl === null) return;
    const measure = (): void => setViewportHeight(canvasEl.clientHeight);
    measure();
    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver(measure);
      observer.observe(canvasEl);
    }
    window.addEventListener("resize", measure);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [canvasEl]);

  const effectiveHeight = customHeight === null
    ? (viewportHeight > 0 ? `${viewportHeight}px` : SCREEN_FALLBACK_HEIGHT)
    : `${customHeight}px`;

  if (data === undefined) {
    return (
      <main className="ci-canvas flex h-full items-center justify-center text-xs ci-text-muted">
        {uiT(locale, "common.loading")}
      </main>
    );
  }

  const config = data.config ?? createDefaultConfig({ uiLocale: locale });
  const emails = data.emails;
  const items = data.items;
  const reports = data.reports;
  const namedKeys = data.namedKeys;
  const chainRows = data.eventChains;
  const nodeRows = data.eventNodes;
  const emailCount = emails.length;
  const reportCount = reports.length;
  const hasConfiguredKey = namedKeys.some((key) => key.hasApiKey);
  const showOnboarding =
    emailCount === 0 &&
    reportCount === 0 &&
    !uiState.onboardingCompleted &&
    (!hasConfiguredKey || uiState.onboardingForceOpen);

  if (showOnboarding) {
    return <OnboardingWizard locale={locale} config={config} />;
  }

  const rules = config.rules;
  const emptyWorkspace = emailCount === 0 && reportCount === 0;

  function reopenGuide(): void {
    uiActions.setOnboardingCompleted(false);
    uiActions.setOnboardingForceOpen(true);
  }

  function selectEmail(emailId: string): void {
    uiActions.setViewportContext({ selected_email_id: emailId });
  }

  function selectAccount(accountId: string | null): void {
    uiActions.setViewportContext({ active_account: accountId, selected_email_id: null });
  }

  async function handleOpenClient(email: StoredEmail): Promise<void> {
    const opened = await openEmailInClient(email.platformMessageId);
    if (!opened) setClientWarning(true);
  }

  function scrollWorkspaceToTop(): void {
    const canvas = canvasRef.current;
    const workspace = workspaceRef.current;
    if (canvas === null || workspace === null) return;
    const top = workspace.offsetTop;
    canvas.scrollTop = top;
    canvas.scrollTo?.({ top });
  }

  function resetWorkspaceHeight(): void {
    setCustomHeight(null);
    writeCustomHeight(null);
  }

  function startBottomDrag(event: ReactMouseEvent<HTMLDivElement>): void {
    event.preventDefault();
    const startY = event.clientY;
    const measured = workspaceRef.current?.getBoundingClientRect().height ?? 0;
    const startPx = customHeight ?? (viewportHeight > 0 ? viewportHeight : (measured > 0 ? measured : 720));
    let latestHeight = startPx;
    let autoGrowTimer: number | null = null;
    const stopAutoGrow = (): void => {
      if (autoGrowTimer === null) return;
      window.clearInterval(autoGrowTimer);
      autoGrowTimer = null;
    };
    const applyHeight = (next: number): void => {
      latestHeight = next;
      setCustomHeight(next);
      writeCustomHeight(next);
    };
    const canvasRect = (): DOMRect | null => {
      const canvas = canvasRef.current;
      if (canvas === null) return null;
      const rect = canvas.getBoundingClientRect();
      return rect.height > 0 ? rect : null;
    };
    const startAutoGrow = (): void => {
      if (autoGrowTimer !== null) return;
      autoGrowTimer = window.setInterval(() => {
        if (latestHeight >= 2400) {
          stopAutoGrow();
          return;
        }
        applyHeight(Math.min(2400, latestHeight + 24));
        const canvas = canvasRef.current;
        if (canvas !== null) canvas.scrollTop = canvas.scrollTop + 24;
      }, 40);
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "ns-resize";
    const handleMove = (moveEvent: MouseEvent): void => {
      const next = Math.max(480, Math.min(2400, Math.round(startPx + (moveEvent.clientY - startY))));
      applyHeight(next);
      const rect = canvasRect();
      if (rect !== null && moveEvent.clientY >= rect.bottom - 12) startAutoGrow();
      else stopAutoGrow();
    };
    const handleUp = (): void => {
      stopAutoGrow();
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
    };
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
  }

  return (
    <main ref={setCanvas} data-testid="home-scroll-canvas" className="ci-app flex h-full min-h-0 flex-col overflow-y-auto ci-scroll">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-4 py-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <h1 className="text-sm font-semibold tracking-tight">{uiT(locale, "nav.home")}</h1>
          <span className="ci-badge-neutral px-1.5 py-0.5 text-[11px]">{uiT(locale, "home.statsEmails", { count: emailCount })}</span>
          <span className="ci-badge-neutral px-1.5 py-0.5 text-[11px]">{uiT(locale, "home.statsItems", { count: items.length })}</span>
          <span className="ci-badge-neutral px-1.5 py-0.5 text-[11px]">{uiT(locale, "home.statsReports", { count: reportCount })}</span>
        </div>
        <div className="flex shrink-0 items-center gap-1">
          {!isMailClientEnv && emailCount === 0 ? (
            <button type="button" onClick={() => void loadOfflineDemoWorkspace(locale)} className={BUTTON_CLASS}>
              {uiT(locale, "demo.loadButton")}
            </button>
          ) : null}
          {emailCount === 0 ? (
            <button type="button" onClick={reopenGuide} className={BUTTON_CLASS}>
              {uiT(locale, "home.openGuide")}
            </button>
          ) : null}
        </div>
      </header>
      {clientWarning ? (
        <div className="ci-badge-warn flex shrink-0 items-center justify-between gap-2 px-4 py-1 text-[11px]">
          <span>{uiT(locale, "inbox.clientUnavailable")}</span>
          <button type="button" onClick={() => setClientWarning(false)} className="ci-btn ci-btn-xs">
            {uiT(locale, "common.close")}
          </button>
        </div>
      ) : null}
      <div className="shrink-0 px-4 pt-2">
        <HighPriorityRadar
          emails={emails}
          effectiveItems={effectiveItems}
          rules={rules}
          locale={locale}
          onSelectEmail={selectEmail}
          onOpenClient={(email) => void handleOpenClient(email)}
          eventChains={chainRows}
          eventNodes={nodeRows}
        />
      </div>
      <div className="shrink-0 px-4 pt-2">
        <TodayBriefingPanel reports={reports} hasEmails={emailCount > 0} locale={locale} autoReportOnStartup={uiState.autoReportOnStartup} />
      </div>
      <div
        ref={workspaceRef}
        data-testid="home-mail-workspace"
        data-min-height={effectiveHeight}
        data-height-mode={customHeight === null ? "screen" : "custom"}
        className="flex shrink-0 flex-col"
        style={{ height: effectiveHeight, minHeight: effectiveHeight }}
      >
        {emptyWorkspace ? null : (
          <div data-testid="home-workspace-topbar" className="flex h-7 shrink-0 flex-wrap items-center justify-end gap-1 px-4 pt-1">
            <button
              type="button"
              data-testid="workspace-scroll-top-btn"
              onClick={scrollWorkspaceToTop}
              className="ci-btn ci-btn-xs"
            >
              {uiT(locale, "home.pinWorkspaceTop")}
            </button>
            <button
              type="button"
              data-testid="workspace-reset-height-btn"
              onClick={resetWorkspaceHeight}
              disabled={customHeight === null}
              className="ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50"
            >
              {uiT(locale, "home.resetWorkspaceHeight")}
            </button>
          </div>
        )}
        <div className="flex min-h-0 flex-1 flex-col px-4 pb-3 pt-2">
          {emptyWorkspace ? (
            <section className="ci-card p-4">
              <h2 className="text-sm font-semibold">{uiT(locale, "page.home.placeholderTitle")}</h2>
              <p className="mt-2 text-xs leading-5 ci-text-secondary">{uiT(locale, "page.home.placeholderBody")}</p>
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button type="button" onClick={reopenGuide} className={BUTTON_CLASS}>
                  {uiT(locale, "home.openGuide")}
                </button>
                {!isMailClientEnv ? (
                  <button type="button" onClick={() => void loadOfflineDemoWorkspace(locale)} className={PRIMARY_CLASS}>
                    {uiT(locale, "demo.loadButton")}
                  </button>
                ) : null}
              </div>
            </section>
          ) : (
            <div className="flex min-h-0 flex-1 overflow-hidden rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)]">
              <ResizablePane
                storageKey="ci.pane.inboxList"
                side="left"
                defaultWidth={360}
                minWidth={260}
                maxWidth={560}
                collapsedWidth={40}
                locale={locale}
                title={uiT(locale, "inbox.allAccounts")}
              >
                <InboxListPane
                  emails={emails}
                  itemsByEmail={itemsByEmail}
                  rules={rules}
                  selectedEmailId={selectedEmailId}
                  activeAccount={activeAccount}
                  onSelectAccount={selectAccount}
                  onSelectEmail={selectEmail}
                  onOpenClient={(email) => void handleOpenClient(email)}
                  locale={locale}
                />
              </ResizablePane>
              <div className="flex min-h-0 min-w-0 flex-1">
                <EmailDetailSplitPane
                  email={selectedEmail}
                  allEmails={emails}
                  itemsByEmail={itemsByEmail}
                  rules={rules}
                  locale={locale}
                  onSelectEmail={selectEmail}
                  onOpenClient={(email) => void handleOpenClient(email)}
                  onCloseEmail={() => uiActions.setViewportContext({ selected_email_id: null })}
                  eventChains={chainRows}
                  eventNodes={nodeRows}
                />
              </div>
            </div>
          )}
        </div>
        {emptyWorkspace ? null : (
          <div
            data-testid="workspace-bottom-resize-handle"
            role="separator"
            aria-orientation="horizontal"
            aria-label={uiT(locale, "home.workspaceResizeHint")}
            title={uiT(locale, "home.workspaceResizeHint")}
            onMouseDown={startBottomDrag}
            onDoubleClick={resetWorkspaceHeight}
            className="group relative flex h-2 w-full shrink-0 cursor-ns-resize items-center justify-center ci-divider-h"
          >
            <span className="h-0.5 w-10 bg-[var(--ci-border-default)] transition-colors group-hover:bg-[var(--accent-primary)]" />
          </div>
        )}
      </div>
    </main>
  );
}