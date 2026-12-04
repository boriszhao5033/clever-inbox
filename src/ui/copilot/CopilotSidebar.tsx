import { useEffect, useRef, useState } from "react";
import { BookOpen, CircleStop, PanelRightClose, Plus, Send } from "lucide-react";
import { uiT } from "../../index";
import type { LocaleCode, UiKey } from "../../index";
import { COPILOT_WATCHDOG_MS, summarizeCopilotError, withCopilotWatchdog } from "../services/copilotRuntime";
import { chatActions, computeSessionContextPercent, createTurn, findSession, useChatState } from "../state/chatStore";
import { useUiState } from "../state/uiStore";
import { CopilotMessageList } from "./CopilotMessageList";
import { MemoryNotepadModal } from "./MemoryNotepadModal";
import { buildViewportBadge } from "./copilotContext";
import { COPILOT_TIMEOUT_MS, compressCopilotSession, runCopilotTurn } from "./copilotTools";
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
];
const TAB = "shrink-0 rounded-sm border px-2 py-0.5 text-[11px]";
const BUTTON = "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const ICON = "rounded-sm border border-neutral-200 p-1 text-neutral-600 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY = "flex items-center gap-1 rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const STOP = "flex items-center gap-1 rounded-sm border border-red-500 bg-red-50 px-2 py-1 text-[11px] text-red-600 hover:bg-red-100 dark:bg-red-950 dark:text-red-400";
const CHIP = "rounded-sm border border-neutral-300 px-1.5 py-0.5 text-[10px] text-neutral-600 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const FIELD = "w-full resize-none border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:border-neutral-100";
export function CopilotSidebar({ locale, onCollapse, watchdogMs = COPILOT_WATCHDOG_MS }: CopilotSidebarProps) {
  const chat = useChatState();
  const uiState = useUiState();
  const [input, setInput] = useState("");
  const [memoryOpen, setMemoryOpen] = useState(false);
  const controllerRef = useRef<AbortController | null>(null);
  const userStoppedRef = useRef(false);
  const runIdRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stoppedTurnIdsRef = useRef<Set<number>>(new Set());
  const submitRef = useRef<(prompt: string) => void>(() => undefined);
  const session = chat.sessions.find((entry) => entry.id === chat.activeSessionId) ?? chat.sessions[0];
  const busy = chat.isSending || chat.isCompacting;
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
  async function submit(prompt: string, clearInput = true): Promise<void> {
    if (session === undefined || busy || prompt.trim().length === 0) return;
    const trimmedPrompt = prompt.trim();
    const runId = runIdRef.current + 1;
    runIdRef.current = runId;
    const controller = new AbortController();
    controllerRef.current = controller;
    userStoppedRef.current = false;
    chatActions.setSending(true);
    if (clearInput) setInput("");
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
        chatActions.appendTurn(session.id, createTurn("assistant", "", { createdAt: Date.now(), error: { summary: summarizeCopilotError(err, locale), retryPrompt: trimmedPrompt } }));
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
    const timer = setTimeout(() => controller.abort(), COPILOT_TIMEOUT_MS);
    timerRef.current = timer;
    try {
      await compressCopilotSession(session.id, locale, controller.signal);
    } catch { return; } finally {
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
  const contextPercent = computeSessionContextPercent(session, 800 + input.length);
  const high = contextPercent > 75;
  const watermarkClass = high ? "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200" : "border-neutral-200 text-neutral-600 dark:border-neutral-800 dark:text-neutral-300";
  return (
    <>
      <aside className="flex h-full min-h-0 flex-col bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
        <div className="shrink-0 border-b border-neutral-200 dark:border-neutral-800">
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
                <span key={entry.id} className={`flex shrink-0 items-center border ${active ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900" : "border-neutral-200 dark:border-neutral-800"}`}>
                  <button type="button" onClick={() => chatActions.switchSession(entry.id)} title={label} className="max-w-28 truncate px-1.5 py-0.5 text-[11px]">{label}</button>
                  <button type="button" onClick={() => chatActions.deleteSession(entry.id)} aria-label={uiT(locale, "copilot.deleteSession")} title={uiT(locale, "copilot.deleteSession")} className="px-1 text-[11px] hover:text-red-600">×</button>
                </span>
              );
            })}
            <button type="button" onClick={() => chatActions.createSession()} className={`${TAB} flex items-center gap-1 border-neutral-300 text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900`}><Plus size={12} />{uiT(locale, "copilot.newSession")}</button>
          </div>
          <div className={`flex flex-wrap items-center justify-between gap-1 border-t px-3 py-1.5 ${watermarkClass}`}>
            <span className="border border-current px-1.5 py-0.5 text-[11px] tabular-nums">{uiT(locale, "copilot.contextUsage", { percent: contextPercent })}</span>
            {high ? <span className="text-[10px]">{uiT(locale, "copilot.watermarkHigh")}</span> : null}
            <button type="button" onClick={() => { void compress(); }} disabled={busy} className={BUTTON}>{uiT(locale, "copilot.compress")}</button>
          </div>
          <div className="flex items-center gap-1 border-t border-neutral-200 px-3 py-1.5 dark:border-neutral-800">
            <button type="button" onClick={() => setMemoryOpen(true)} className={`${BUTTON} flex items-center gap-1`}><BookOpen size={12} />{uiT(locale, "copilot.openMemory")}</button>
            <span className="min-w-0 flex-1 truncate text-[10px] text-neutral-500 dark:text-neutral-400" title={buildViewportBadge(locale, uiState.viewportContext)}>
              {uiT(locale, "copilot.viewportBadge", { summary: buildViewportBadge(locale, uiState.viewportContext) })}
            </span>
          </div>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-3">
          <CopilotMessageList locale={locale} session={session} busy={busy} onRetry={(retryPrompt) => { void submit(retryPrompt, false); }} />
        </div>
        <div className="flex shrink-0 flex-wrap gap-1 border-t border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
          {QUICK_ACTIONS.map((action) => (
            <button key={action.key} type="button" disabled={busy} onClick={() => { void submit(action.prompt); }} className={CHIP}>{uiT(locale, action.key)}</button>
          ))}
        </div>
        <div className="shrink-0 border-t border-neutral-200 p-2 dark:border-neutral-800">
          <textarea value={input} onChange={(event) => setInput(event.target.value)} rows={2} className={FIELD}
            placeholder={uiT(locale, "copilot.inputPlaceholder")}
            onKeyDown={(event) => { if (event.key === "Enter" && !event.shiftKey) { event.preventDefault(); void submit(input); } }} />
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="truncate text-[10px] text-neutral-500 dark:text-neutral-400">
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
