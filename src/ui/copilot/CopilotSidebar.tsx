import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, MouseEvent as ReactMouseEvent, PointerEvent as ReactPointerEvent, TouchEvent as ReactTouchEvent, UIEvent as ReactUIEvent, WheelEvent as ReactWheelEvent } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { BookOpen, CircleStop, PanelRightClose, Plus, Send } from "lucide-react";
import { uiT } from "../../index";
import type { LocaleCode, StoredEmail, UiKey } from "../../index";
import { deleteChatSessionWithDeltas } from "../services/chatDeltaService";
import { classifyCopilotError, COPILOT_WATCHDOG_MS, withCopilotWatchdog, type CopilotErrorClassification } from "../services/copilotRuntime";
import { store } from "../services/runtime";
import { canCompressSession, chatActions, computeSessionContextBreakdown, createTurn, findSession, useChatState, type CopilotTurnError } from "../state/chatStore";
import { uiActions, useUiState } from "../state/uiStore";
import { useMemoryState } from "../state/memoryStore";
import { useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";
import { CopilotMessageList } from "./CopilotMessageList";
import { MemoryNotepadModal } from "./MemoryNotepadModal";
import { buildViewportBadge, MAX_SELECTED_BODY_CHARS } from "./copilotContext";
import { COPILOT_TIMEOUT_MS, compressCopilotSession, resolveCopilotSlotModelName, runCopilotTurn } from "./copilotTools";
export interface CopilotSidebarProps {
  locale: LocaleCode;
  onCollapse?: () => void;
  watchdogMs?: number;
}
interface QuickAction { key: UiKey; prompt: string; }
const QUICK_ACTIONS: readonly QuickAction[] = [
  { key: "copilot.quickManual", prompt: "How do I use this app? Please read the manual." },
  { key: "copilot.quickRule", prompt: "Create a rule for invoices and tag them." },
  { key: "copilot.quickTable", prompt: "Organize a comparison table of my project emails." },
  { key: "copilot.quickReport", prompt: "Generate a custom briefing report for this week." },
  { key: "copilot.quickMemory", prompt: "Remember my preference: I prefer concise summaries." },
  { key: "copilot.quickPurge", prompt: "Suggest a cleanup of low priority old emails." },
  { key: "copilot.quickPrompt", prompt: "Inspect my current cleaning and briefing instructions and suggest improvements." },
];
const TAB = "ci-seg-btn";
const BUTTON = "ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50";
const ICON = "ci-btn ci-btn-icon disabled:cursor-not-allowed disabled:opacity-40";
const PRIMARY = "ci-btn ci-btn-primary ci-btn-sm disabled:cursor-not-allowed disabled:opacity-50";
const STOP = "ci-btn ci-btn-danger ci-btn-sm";
const CHIP = "ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50";
const FIELD = "ci-input w-full resize-none";
function toTurnError(classification: CopilotErrorClassification, retryPrompt: string): CopilotTurnError {
  return {
    code: classification.code,
    title: classification.title,
    summary: classification.summary,
    suggestion: classification.suggestion,
    retryPrompt,
    ...(classification.canOpenSettings === undefined ? {} : { canOpenSettings: classification.canOpenSettings }),
    ...(classification.retryable === undefined ? {} : { retryable: classification.retryable }),
    ...(classification.slotName === undefined ? {} : { slotName: classification.slotName }),
    ...(classification.slotLabel === undefined ? {} : { slotLabel: classification.slotLabel }),
    ...(classification.modelName === undefined ? {} : { modelName: classification.modelName }),
    ...(classification.status === undefined ? {} : { status: classification.status }),
  };
}
export function CopilotSidebar({ locale, onCollapse, watchdogMs = COPILOT_WATCHDOG_MS }: CopilotSidebarProps) {
  const chat = useChatState();
  const uiState = useUiState();
  const [input, setInput] = useState("");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const [isPinnedToBottom, setIsPinnedToBottom] = useState(true);
  const [showScrollToBottom, setShowScrollToBottom] = useState(false);
  const [hasUnreadWhileUnpinned, setHasUnreadWhileUnpinned] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const isPinnedToBottomRef = useRef(true);
  const touchStartYRef = useRef<number | null>(null);
  const scrollbarDragStartYRef = useRef<number | null>(null);
  const scrollbarGestureCleanupRef = useRef<(() => void) | null>(null);
  const lastContentHeightRef = useRef(0);
  const controllerRef = useRef<AbortController | null>(null);
  const userStoppedRef = useRef(false);
  const runIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedTurnIdsRef = useRef<Set<number>>(new Set());
  const submitRef = useRef<(prompt: string) => void>(() => undefined);
  const session = chat.sessions.find((entry) => entry.id === chat.activeSessionId) ?? chat.sessions[0];
  const busy = chat.isSending || chat.isCompacting;
  const activeSessionId = chat.activeSessionId ?? session?.id ?? "";
  const turns = session?.turns ?? [];
  const turnsCount = turns.length;
  const lastTurnContentLength = turns[turns.length - 1]?.content.length ?? 0;
  let proposalSignature = "";
  let tracesCount = 0;
  let hasError = false;
  for (const turn of turns) {
    if (turn.error !== undefined) hasError = true;
    tracesCount += turn.traces?.length ?? 0;
    for (const proposal of turn.proposals ?? []) proposalSignature += `${proposal.id}:${proposal.status};`;
  }
  function setPinnedState(pinned: boolean): void {
    if (isPinnedToBottomRef.current === pinned) return;
    isPinnedToBottomRef.current = pinned;
    setIsPinnedToBottom(pinned);
  }
  function syncScrollToBottom(): void {
    setPinnedState(true);
    setShowScrollToBottom(false);
    setHasUnreadWhileUnpinned(false);
    const container = scrollRef.current;
    if (container === null) return;
    container.scrollTop = container.scrollHeight;
    lastContentHeightRef.current = container.scrollHeight;
  }
  function unpinFromUserGesture(): void {
    if (!isPinnedToBottomRef.current) return;
    isPinnedToBottomRef.current = false;
    setIsPinnedToBottom(false);
    setShowScrollToBottom(true);
  }
  function detachScrollbarGesture(): void {
    scrollbarGestureCleanupRef.current?.();
    scrollbarGestureCleanupRef.current = null;
    scrollbarDragStartYRef.current = null;
  }
  function beginScrollbarGesture(clientY: number): void {
    detachScrollbarGesture();
    scrollbarDragStartYRef.current = clientY;
    const handleMove = (moveEvent: MouseEvent | PointerEvent): void => {
      const startY = scrollbarDragStartYRef.current;
      const container = scrollRef.current;
      if (startY === null || container === null) return;
      const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
      if (moveEvent.clientY < startY - 2 || distance > 48) unpinFromUserGesture();
    };
    const handleUp = (): void => { detachScrollbarGesture(); };
    window.addEventListener("pointermove", handleMove);
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("pointerup", handleUp);
    window.addEventListener("mouseup", handleUp);
    scrollbarGestureCleanupRef.current = () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("pointerup", handleUp);
      window.removeEventListener("mouseup", handleUp);
    };
  }
  function isScrollbarHit(target: EventTarget | null, container: HTMLDivElement, clientX: number): boolean {
    const rect = container.getBoundingClientRect();
    const nativeOverflow = container.offsetWidth > container.clientWidth && clientX >= rect.left + container.clientWidth;
    const edgeHit = rect.width > 0 && clientX >= rect.right - 18 && target === container;
    return nativeOverflow || edgeHit;
  }
  function scrollToBottomSmooth(): void {
    const container = scrollRef.current;
    if (container !== null) {
      const top = container.scrollHeight;
      if (typeof container.scrollTo === "function") {
        try { container.scrollTo({ top, behavior: "smooth" }); } catch { container.scrollTop = top; }
      }
      container.scrollTop = top;
    }
    syncScrollToBottom();
  }
  function handleScroll(event: ReactUIEvent<HTMLDivElement>): void {
    const container = event.currentTarget;
    const distance = container.scrollHeight - container.scrollTop - container.clientHeight;
    if (distance <= 48) {
      setPinnedState(true);
      setShowScrollToBottom(false);
      setHasUnreadWhileUnpinned(false);
      lastContentHeightRef.current = container.scrollHeight;
    }
  }
  function handleWheel(event: ReactWheelEvent<HTMLDivElement>): void {
    if (event.deltaY < 0) unpinFromUserGesture();
  }
  function handleTouchStart(event: ReactTouchEvent<HTMLDivElement>): void {
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  }
  function handleTouchMove(event: ReactTouchEvent<HTMLDivElement>): void {
    const currentY = event.touches[0]?.clientY;
    const startY = touchStartYRef.current;
    if (currentY === undefined || startY === null) return;
    if (currentY - startY > 6) unpinFromUserGesture();
  }
  function handleScrollKeyDown(event: ReactKeyboardEvent<HTMLDivElement>): void {
    if (event.key !== "ArrowUp" && event.key !== "PageUp" && event.key !== "Home") return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return;
    unpinFromUserGesture();
  }
  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>): void {
    if (isScrollbarHit(event.target, event.currentTarget, event.clientX)) beginScrollbarGesture(event.clientY);
  }
  function handleMouseDown(event: ReactMouseEvent<HTMLDivElement>): void {
    if (isScrollbarHit(event.target, event.currentTarget, event.clientX)) beginScrollbarGesture(event.clientY);
  }
  function switchToSession(id: string): void {
    syncScrollToBottom();
    chatActions.switchSession(id);
  }
  const selectedEmailId = uiState.viewportContext.selected_email_id;
  const memoryNotes = useMemoryState();
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const selectedEmail = useLiveQuery<StoredEmail | undefined>(
    (): Promise<StoredEmail | undefined> => (selectedEmailId === null ? Promise.resolve(undefined) : store.emails.get(selectedEmailId)),
    [selectedEmailId, refreshEpoch],
  );
  useEffect(() => {
    if (controllerRef.current === null && (chat.isSending || chat.isCompacting)) chatActions.resetTransientState();
    return () => {
      userStoppedRef.current = true;
      runIdRef.current += 1;
      controllerRef.current?.abort();
      controllerRef.current = null;
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = null;
      chatActions.resetTransientState();
    };
  }, []);
  useEffect(() => {
    function handlePrefill(event: Event): void {
      const detail: unknown = (event as CustomEvent<unknown>).detail; if (typeof detail !== "object" || detail === null) return;
      const prompt = (detail as Record<string, unknown>)["prompt"];
      if (typeof prompt === "string" && prompt.trim().length > 0) submitRef.current(prompt);
    }
    window.addEventListener("ci:copilot-prefill", handlePrefill);
    return () => window.removeEventListener("ci:copilot-prefill", handlePrefill);
  }, []);
  const previousSessionIdRef = useRef(activeSessionId);
  useLayoutEffect(() => {
    const container = scrollRef.current;
    if (container === null) return;
    if (previousSessionIdRef.current !== activeSessionId) {
      previousSessionIdRef.current = activeSessionId;
      isPinnedToBottomRef.current = true;
      setIsPinnedToBottom(true);
      setShowScrollToBottom(false);
      setHasUnreadWhileUnpinned(false);
      lastContentHeightRef.current = 0;
    }
    if (isPinnedToBottomRef.current) {
      container.scrollTop = container.scrollHeight;
      lastContentHeightRef.current = container.scrollHeight;
      return;
    }
    const height = container.scrollHeight;
    if (height > lastContentHeightRef.current) {
      setShowScrollToBottom(true);
      setHasUnreadWhileUnpinned(true);
    }
    lastContentHeightRef.current = height;
  }, [activeSessionId, turnsCount, lastTurnContentLength, proposalSignature, tracesCount, hasError, chat.copilotStage]);
  useEffect(() => {
    const container = scrollRef.current;
    if (container === null) return undefined;
    const settle = (): void => {
      const element = scrollRef.current;
      if (element === null) return;
      if (isPinnedToBottomRef.current) {
        element.scrollTop = element.scrollHeight;
        lastContentHeightRef.current = element.scrollHeight;
        return;
      }
      const height = element.scrollHeight;
      if (height > lastContentHeightRef.current) {
        setShowScrollToBottom(true);
        setHasUnreadWhileUnpinned(true);
      }
      lastContentHeightRef.current = height;
    };
    settle();
    if (typeof ResizeObserver === "undefined") return undefined;
    const target = contentRef.current;
    if (target === null) return undefined;
    const observer = new ResizeObserver(() => { settle(); });
    observer.observe(target);
    return () => observer.disconnect();
  }, [activeSessionId]);
  useEffect(() => () => { detachScrollbarGesture(); }, []);  async function submit(prompt: string, clearInput = true): Promise<void> {
    if (session === undefined || busy || prompt.trim().length === 0) return;
    const trimmedPrompt = prompt.trim();
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const controller = new AbortController();
    controllerRef.current = controller;
    userStoppedRef.current = false;
    chatActions.setSending(true);
    if (clearInput) setInput("");
    syncScrollToBottom();
    const timer = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);
    timerRef.current = timer;
    try {
      await withCopilotWatchdog(() => runCopilotTurn({
        sessionId: session.id, userPrompt: trimmedPrompt, locale, signal: controller.signal,
        isUserStop: () => userStoppedRef.current, watchdogMs,
      }), watchdogMs);
    } catch (err) {
      if (runIdRef.current !== runId) return;
      const turns = findSession(session.id)?.turns ?? [];
      const last = turns[turns.length - 1];
      let lastUserAt = 0;
      for (const turn of turns) if (turn.role === "user" && turn.content === trimmedPrompt) lastUserAt = Math.max(lastUserAt, turn.createdAt);
      const alreadyReported = last !== undefined && last.error !== undefined && last.content.trim().length === 0 && last.error.retryPrompt === trimmedPrompt && last.createdAt >= lastUserAt;
      if (!alreadyReported) {
        console.error("[CleverInbox Copilot]", err);
        const modelName = await resolveCopilotSlotModelName("chat");
        const classification = classifyCopilotError(err, locale, { slotName: "chat", ...(modelName === undefined ? {} : { modelName }) });
        chatActions.appendTurn(session.id, createTurn("assistant", "", {
          createdAt: Date.now(),
          error: toTurnError(classification, trimmedPrompt),
        }));
      }
    } finally {
      clearTimeout(timer);
      if (timerRef.current === timer) timerRef.current = null;
      if (runIdRef.current === runId) {
        controllerRef.current = null;
        userStoppedRef.current = false;
        chatActions.setSending(false);
      }
      stoppedTurnIdsRef.current.delete(runId);
    }
  }
  async function compress(): Promise<void> {
    if (session === undefined || busy) return;
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const controller = new AbortController();
    controllerRef.current = controller;
    chatActions.setCompacting(true);
    chatActions.setCompactionError(null);
    const timer = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);
    timerRef.current = timer;
    try {
      await withCopilotWatchdog(() => compressCopilotSession(session.id, locale, controller.signal), watchdogMs, () => controller.abort());
    } catch (err) {
      if (runIdRef.current !== runId || userStoppedRef.current) return;
      console.error("[CleverInbox Copilot]", err);
      const modelName = await resolveCopilotSlotModelName("config_optimize");
      const classification = classifyCopilotError(err, locale, { slotName: "config_optimize", ...(modelName === undefined ? {} : { modelName }) });
      chatActions.setCompactionError(toTurnError(classification, ""));
    } finally {
      clearTimeout(timer);
      if (timerRef.current === timer) timerRef.current = null;
      if (runIdRef.current === runId) {
        if (controllerRef.current === controller) controllerRef.current = null;
        chatActions.setCompacting(false);
      }
    }
  }
  function stop(): void {
    const runId = runIdRef.current;
    runIdRef.current = runId + 1;
    userStoppedRef.current = true;
    const wasSending = chat.isSending;
    controllerRef.current?.abort();
    controllerRef.current = null;
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = null;
    chatActions.resetTransientState();
    if (wasSending && session !== undefined && !stoppedTurnIdsRef.current.has(runId)) {
      stoppedTurnIdsRef.current.add(runId);
      const note = uiT(locale, "copilot.stoppedNote");
      const last = findSession(session.id)?.turns.slice(-1)[0];
      if (last === undefined || last.content !== note) chatActions.appendTurn(session.id, createTurn("assistant", note, { createdAt: Date.now() }));
    }
  }
  submitRef.current = (prompt) => { setInput(prompt); void submit(prompt, false); };
  if (session === undefined) return null;
  const selectedSubject = selectedEmail?.subject?.trim() ?? "";
  const focusChars = selectedSubject.length > 0 ? Math.min(MAX_SELECTED_BODY_CHARS, selectedEmail?.cleanMarkdown.length ?? 0) : 0;
  const breakdown = computeSessionContextBreakdown(session, { baselineChars: 800 + input.length, focusChars });
  const contextPercent = breakdown.totalPercent;
  const contextBreakdownTitle = [
    uiT(locale, "copilot.contextBreakdownBase", { percent: breakdown.basePercent }),
    uiT(locale, "copilot.contextBreakdownFocus", { percent: breakdown.focusPercent }),
    uiT(locale, "copilot.contextBreakdownConversation", { percent: breakdown.conversationPercent }),
  ].join("\n");
  const showDetach = uiState.viewportContext.current_page === "home" && selectedEmailId !== null;
  const compressible = canCompressSession(session);
  const high = contextPercent > 75;
  const watermarkClass = high ? "border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] text-[var(--ci-warn-text)]" : "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]";
  return (
    <>
      <aside className="flex h-full min-h-0 flex-col bg-[var(--ci-bg-canvas)] text-[var(--ci-text-primary)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
        <div className="shrink-0 border-b border-[var(--ci-border-default)]">
          <div className="flex items-center justify-between px-3 py-2">
            <span className="truncate text-xs font-semibold uppercase tracking-wide">{uiT(locale, "copilot.title")}</span>
            <button type="button" disabled={onCollapse === undefined} onClick={onCollapse} aria-label={uiT(locale, "top.collapseSidebar")} title={uiT(locale, "top.collapseSidebar")} className={ICON}><PanelRightClose size={14} /></button>
          </div>
          <div className="flex items-center gap-1 overflow-x-auto px-3 pb-2">
            {chat.sessions.map((entry, index) => {
              const active = entry.id === session.id;
              const defaultTitle = /^Session \d+$/.test(entry.title);
              const label = defaultTitle ? uiT(locale, "copilot.sessionTab", { index: index + 1 }) : entry.title;
              return (
                <span key={entry.id} className={`flex shrink-0 items-center rounded border ${active ? "border-[var(--accent-border)] bg-[var(--accent-subtle-bg)] text-[var(--accent-text)]" : "border-[var(--ci-border-default)]"}`}>
                  <button type="button" onClick={() => switchToSession(entry.id)} title={label} className="max-w-28 truncate px-1.5 py-0.5 text-[11px]">{label}</button>
                  <button type="button" onClick={() => { void deleteChatSessionWithDeltas(entry.id); }} aria-label={uiT(locale, "copilot.deleteSession")} title={uiT(locale, "copilot.deleteSession")} className="px-1 text-[11px] hover:text-[var(--ci-danger-text)]">×</button>
                </span>
              );
            })}
            <button type="button" onClick={() => chatActions.createSession()} className={TAB}><Plus size={12} />{uiT(locale, "copilot.newSession")}</button>
          </div>
          <div className={`flex flex-wrap items-center justify-between gap-1 border-t px-3 py-1.5 ${watermarkClass}`}>
            <span className="border border-current px-1.5 py-0.5 text-[11px] tabular-nums" title={contextBreakdownTitle}>{uiT(locale, "copilot.contextUsage", { percent: contextPercent })}</span>
            {high ? <span className="text-[10px]">{uiT(locale, "copilot.watermarkHigh")}</span> : null}
            <button type="button" onClick={() => { void compress(); }} disabled={busy || !compressible} title={!compressible ? uiT(locale, "copilot.compressDisabledHint") : undefined} className={BUTTON}>{uiT(locale, "copilot.compress")}</button>
          </div>
          <div className="flex items-center gap-1 border-t border-[var(--ci-border-default)] px-3 py-1.5 dark:border-[var(--ci-border-default)]">
            <button type="button" onClick={() => setMemoryOpen(true)} className={`${BUTTON} flex items-center gap-1`}><BookOpen size={12} />{uiT(locale, "copilot.openMemory")}{memoryNotes.length > 0 ? <span data-testid="copilot-memory-count-badge" className="ci-badge-neutral px-1 py-0 text-[10px] tabular-nums">{memoryNotes.length}</span> : null}</button>
            <span className="min-w-0 flex-1 truncate text-[10px] text-[var(--ci-text-muted)]" title={buildViewportBadge(locale, uiState.viewportContext, selectedSubject)}>
              {uiT(locale, "copilot.viewportBadge", { summary: buildViewportBadge(locale, uiState.viewportContext, selectedSubject) })}
            </span>
            {showDetach ? (
              <button type="button" data-testid="copilot-detach-email" aria-label={uiT(locale, "copilot.detachEmail")} title={uiT(locale, "copilot.detachEmail")} onClick={() => uiActions.setViewportContext({ selected_email_id: null })} className="shrink-0 rounded px-1 text-[11px] text-[var(--ci-text-muted)] hover:text-[var(--ci-text-primary)]">×</button>
            ) : null}
          </div>
        </div>
        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            data-testid="copilot-message-scroll"
            data-pinned={isPinnedToBottom ? "true" : "false"}
            onScroll={handleScroll}
            onWheel={handleWheel}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onKeyDown={handleScrollKeyDown}
            onPointerDown={handlePointerDown}
            onMouseDown={handleMouseDown}
            tabIndex={0}
            className="h-full overflow-y-auto ci-scroll p-3"
          >
            <CopilotMessageList locale={locale} session={session} busy={busy} stage={chat.copilotStage} contentRef={contentRef} onRetry={(retryPrompt) => { void submit(retryPrompt, false); }} />
          </div>
          {!isPinnedToBottom && showScrollToBottom ? (
            <button type="button" data-testid="copilot-scroll-to-bottom" onClick={scrollToBottomSmooth} className="ci-scroll-pill absolute bottom-2 left-1/2 -translate-x-1/2">
              {hasUnreadWhileUnpinned ? uiT(locale, "copilot.scrollToBottomNew") : uiT(locale, "copilot.scrollToBottom")}
            </button>
          ) : null}
        </div>
        {chat.sessionCompactionError !== null ? (
          <div data-testid="copilot-compaction-error-card" className="shrink-0 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
            <div className="rounded border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] p-2 text-[11px] leading-4 text-[var(--ci-danger-text)]">
              <p className="font-semibold">{chat.sessionCompactionError.title !== undefined && chat.sessionCompactionError.title.length > 0 ? chat.sessionCompactionError.title : uiT(locale, "copilot.compactionErrorTitle")}</p>
              <p className="mt-0.5 whitespace-pre-wrap">{chat.sessionCompactionError.summary}</p>
              {chat.sessionCompactionError.suggestion !== undefined && chat.sessionCompactionError.suggestion.length > 0 ? (
                <p className="mt-0.5 text-[var(--ci-text-secondary)]">
                  <span className="font-medium">{uiT(locale, "copilot.compactionErrorSuggestionLabel")}: </span>
                  {chat.sessionCompactionError.suggestion}
                </p>
              ) : null}
              {chat.sessionCompactionError.slotLabel !== undefined || chat.sessionCompactionError.modelName !== undefined ? (
                <p className="mt-1 font-medium">
                  {uiT(locale, "copilot.errorSlotLine", { slot: chat.sessionCompactionError.slotLabel ?? "-", model: chat.sessionCompactionError.modelName ?? "-" })}
                </p>
              ) : null}
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-1">
              <button type="button" data-testid="copilot-compaction-retry" disabled={busy} onClick={() => { void compress(); }} className={BUTTON}>
                {uiT(locale, "copilot.compactionErrorRetry")}
              </button>
              {chat.sessionCompactionError.canOpenSettings === true ? (
                <button type="button" data-testid="copilot-compaction-open-settings" onClick={() => uiActions.setActivePage("settings")} className={BUTTON}>
                  {uiT(locale, "copilot.errorOpenSettings")}
                </button>
              ) : null}
              <button type="button" data-testid="copilot-compaction-close" onClick={() => chatActions.setCompactionError(null)} className={BUTTON}>
                {uiT(locale, "copilot.compactionErrorClose")}
              </button>
            </div>
          </div>
        ) : null}
        <div className="flex shrink-0 flex-wrap gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">          {QUICK_ACTIONS.map((action) => (
            <button key={action.key} type="button" disabled={busy} onClick={() => { void submit(action.prompt); }} className={CHIP}>{uiT(locale, action.key)}</button>
          ))}
        </div>
        <div className="shrink-0 border-t border-[var(--ci-border-default)] p-2 dark:border-[var(--ci-border-default)]">
          <textarea value={input} onChange={(event) => setInput(event.target.value)} rows={2} className={FIELD}
            placeholder={uiT(locale, "copilot.inputPlaceholder")}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(input); } }} />
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="truncate text-[10px] text-[var(--ci-text-muted)]">
              {chat.isSending ? uiT(locale, "copilot.thinking") : chat.isCompacting ? uiT(locale, "copilot.compressing") : ""}
            </span>
            {busy ? (
              <button type="button" onClick={stop} className={STOP}>
                <CircleStop size={12} />
                {uiT(locale, "copilot.stop")}
              </button>
            ) : (
              <button type="button" onClick={() => { void submit(input); }} disabled={input.trim().length === 0} className={PRIMARY}>
                <Send size={12} />
                {uiT(locale, "copilot.send")}
              </button>
            )}
          </div>
        </div>
      </aside>
      <MemoryNotepadModal open={memoryOpen} locale={locale} onClose={() => setMemoryOpen(false)} />
    </>
  );
}
