import { useState, type RefObject } from "react";
import { RotateCcw } from "lucide-react";
import { uiT } from "../../index";
import type { LocaleCode } from "../../index";
import { SafeMarkdown } from "../components/SafeMarkdown";
import {
  previewChatRollback,
  rollbackChatToBeforeTurn,
  type ChatRollbackPreview,
} from "../services/chatDeltaService";
import { formatChatTimestamp, type ChatSession, type ChatTurnError, type CopilotStage } from "../state/chatStore";
import { uiActions } from "../state/uiStore";
import { sanitizeCopilotDisplayReply } from "./copilotReplySanitizer";
import { ToolConfirmCard } from "./ToolConfirmCard";

export interface CopilotMessageListProps {
  locale: LocaleCode;
  session: ChatSession;
  busy: boolean;
  stage?: CopilotStage;
  contentRef?: RefObject<HTMLDivElement>;
  onRetry: (retryPrompt: string) => void;
}

interface RollbackConfirmState {
  turnId: string;
  preview: ChatRollbackPreview;
}

function stageText(stage: CopilotStage | undefined, locale: LocaleCode): string {
  if (stage === "searching") return uiT(locale, "copilot.stageSearching");
  if (stage === "validating") return uiT(locale, "copilot.stageValidating");
  if (stage === "compacting") return uiT(locale, "copilot.stageCompacting");
  return uiT(locale, "copilot.stageThinking");
}

function needsSettings(error: ChatTurnError | undefined): boolean {
  if (error === undefined) return false;
  if (error.canOpenSettings === true) return true;
  const code = error.code;
  if (code === "HTTP_MODEL_NOT_FOUND" || code === "HTTP_BAD_REQUEST" || code === "HTTP_AUTH" || code === "HTTP_QUOTA" || code === "HTTP_NOT_FOUND") return true;
  return error.status === 400 || error.status === 401 || error.status === 402 || error.status === 403 || error.status === 404;
}

function StageSpinner(): JSX.Element {
  return (
    <svg className="animate-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
}

export function CopilotMessageList({ locale, session, busy, stage, contentRef, onRetry }: CopilotMessageListProps) {
  const [rollback, setRollback] = useState<RollbackConfirmState | null>(null);
  const [rollingBack, setRollingBack] = useState(false);
  const [rollbackNotice, setRollbackNotice] = useState<string | null>(null);
  const hasContent = session.turns.length > 0 || session.compressedSummary.length > 0;

  async function openRollback(turnId: string): Promise<void> {
    setRollbackNotice(null);
    try {
      const preview = await previewChatRollback(session.id, turnId);
      if (!preview.canRollback) {
        setRollbackNotice(uiT(locale, "copilot.rollbackFailed"));
        return;
      }
      setRollback({ turnId, preview });
    } catch {
      setRollbackNotice(uiT(locale, "copilot.rollbackFailed"));
    }
  }

  async function confirmRollback(): Promise<void> {
    if (rollback === null) return;
    setRollingBack(true);
    try {
      await rollbackChatToBeforeTurn(session.id, rollback.turnId);
      setRollback(null);
      setRollbackNotice(uiT(locale, "copilot.rollbackDone"));
    } catch {
      setRollbackNotice(uiT(locale, "copilot.rollbackFailed"));
    } finally {
      setRollingBack(false);
    }
  }

  const stageIndicator = busy ? (
    <div data-testid="copilot-stage-indicator" className="flex items-center gap-1 text-[11px] leading-5 text-[var(--ci-text-secondary)]">
      <StageSpinner />
      <span>{stageText(stage, locale)}</span>
    </div>
  ) : null;

  if (!hasContent) {
    return (
      <div ref={contentRef} data-testid="copilot-message-content" className="rounded border border-[var(--ci-border-default)] p-3">
        {rollbackNotice === null ? null : (
          <p className="mb-1 text-[11px] leading-5 text-[var(--ci-text-secondary)]">{rollbackNotice}</p>
        )}
        <p className="text-[11px] leading-5 text-[var(--ci-text-muted)]">{uiT(locale, "copilot.demoHint")}</p>
        {stageIndicator}
      </div>
    );
  }

  return (
    <div ref={contentRef} data-testid="copilot-message-content" className="flex flex-col gap-2">
      {rollbackNotice === null ? null : (
        <p className="text-[11px] leading-5 text-[var(--ci-text-secondary)]">{rollbackNotice}</p>
      )}
      {session.compressedSummary.length > 0 ? (
        <div className="rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-2 py-1.5 text-[11px] leading-4 text-[var(--ci-text-secondary)]">
          <span className="mb-1 block font-semibold uppercase tracking-wide">{uiT(locale, "copilot.compressedNote")}</span>
          <span className="line-clamp-6 whitespace-pre-wrap">{session.compressedSummary}</span>
        </div>
      ) : null}
      {session.turns.map((turn) => {
        const error = turn.error;
        const safeReply = turn.role === "assistant" && error === undefined
          ? sanitizeCopilotDisplayReply(turn.content, {
            locale,
            hasProposals: (turn.proposals?.length ?? 0) > 0,
            hasTraces: (turn.traces?.length ?? 0) > 0,
          })
          : turn.content;
        const userName = "self-end rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-2 py-1.5 text-xs leading-5";
        const assistantName = "rounded border border-[var(--ci-border-default)] px-2 py-1.5";
        const errorName = "rounded border border-[var(--ci-danger-border)] px-2 py-1.5";
        return (
          <article key={turn.id} className={error !== undefined ? errorName : turn.role === "user" ? userName : assistantName}>
            {error !== undefined ? (
              <div data-testid="copilot-error-diagnostic-card" className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-[var(--ci-danger-text)]">{uiT(locale, "copilot.errorTitle")}{error.title !== undefined && error.title.length > 0 ? ` · ${error.title}` : ""}</span>
                <span className="text-xs leading-5 text-[var(--ci-danger-text)] ">{error.summary}</span>
                {error.suggestion !== undefined && error.suggestion.length > 0 ? (
                  <span className="text-[11px] leading-5 text-[var(--ci-text-secondary)]">
                    <span className="font-medium">{uiT(locale, "copilot.errorSuggestionLabel")}: </span>
                    {error.suggestion}
                  </span>
                ) : null}
                {error.slotLabel !== undefined || error.modelName !== undefined ? (
                  <span data-testid="copilot-error-slot-line" className="text-[10px] font-medium leading-4 text-[var(--ci-text-primary)]">
                    {uiT(locale, "copilot.errorSlotLine", { slot: error.slotLabel ?? "-", model: error.modelName ?? "-" })}
                  </span>
                ) : null}
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" data-testid="copilot-error-retry" disabled={busy} onClick={() => onRetry(error.retryPrompt)}
                    className="ci-btn ci-btn-danger ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50">
                    {uiT(locale, "copilot.retry")}
                  </button>
                  {needsSettings(error) ? (
                    <button type="button" data-testid="copilot-error-open-settings" onClick={() => uiActions.setActivePage("settings")} className="ci-btn ci-btn-xs">
                      {uiT(locale, "copilot.errorOpenSettings")}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : turn.role === "user" ? (
              <>
                <p className="whitespace-pre-wrap">{turn.content}</p>
                <div className="mt-1 flex items-center justify-end">
                  <button
                    type="button"
                    data-testid={`chat-rollback-btn-${turn.id}`}
                    disabled={busy || rollingBack}
                    title={uiT(locale, "copilot.rollbackBeforeTurn")}
                    aria-label={uiT(locale, "copilot.rollbackBeforeTurn")}
                    onClick={() => { void openRollback(turn.id); }}
                    className="ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    <RotateCcw size={11} />
                    {uiT(locale, "copilot.rollbackBeforeTurn")}
                  </button>
                </div>
                {rollback !== null && rollback.turnId === turn.id ? (
                  <div data-testid="chat-rollback-confirm-box" className="mt-1 rounded border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1.5">
                    <p className="text-[11px] font-semibold text-[var(--ci-warn-text)]">{uiT(locale, "copilot.rollbackConfirmTitle")}</p>
                    <p className="mt-0.5 text-[11px] leading-5 text-[var(--ci-text-secondary)]">
                      {uiT(locale, "copilot.rollbackConfirmSummary", {
                        turns: rollback.preview.removedTurnCount,
                        deltas: rollback.preview.deltaCount,
                        emails: rollback.preview.affectedEmailCount,
                      })}
                    </p>
                    {rollback.preview.labels.length > 0 ? (
                      <p className="mt-0.5 text-[10px] leading-4 text-[var(--ci-text-muted)]">{rollback.preview.labels.join(" · ")}</p>
                    ) : null}
                    <div className="mt-1 flex items-center gap-1">
                      <button
                        type="button"
                        data-testid="chat-rollback-confirm-btn"
                        disabled={rollingBack}
                        onClick={() => { void confirmRollback(); }}
                        className="ci-btn ci-btn-danger ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {uiT(locale, "copilot.rollbackConfirm")}
                      </button>
                      <button
                        type="button"
                        disabled={rollingBack}
                        onClick={() => setRollback(null)}
                        className="ci-btn ci-btn-xs disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {uiT(locale, "copilot.rollbackCancel")}
                      </button>
                    </div>
                  </div>
                ) : null}
              </>
            ) : (
              <>
                {safeReply.length > 0 ? <SafeMarkdown content={safeReply} /> : null}
                {turn.traces !== undefined && turn.traces.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {turn.traces.map((trace, index) => (
                      <span key={`${turn.id}_trace_${index}`} className="rounded border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[10px] text-[var(--ci-text-secondary)]">
                        {trace.detail}
                      </span>
                    ))}
                  </div>
                ) : null}
                {turn.proposals !== undefined && turn.proposals.length > 0 ? (
                  <div className="mt-1 flex flex-col gap-1">
                    {turn.proposals.map((proposal) => (
                      <ToolConfirmCard key={proposal.id} locale={locale} sessionId={session.id} turnId={turn.id} proposal={proposal} />
                    ))}
                  </div>
                ) : null}
              </>
            )}
            <span className="mt-1 block text-right text-[10px] tabular-nums text-[var(--ci-text-muted)]">{formatChatTimestamp(turn.createdAt)}</span>
          </article>
        );
      })}
      {stageIndicator}
    </div>
  );
}
