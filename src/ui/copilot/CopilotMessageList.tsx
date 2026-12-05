import { uiT } from "../../index";
import type { LocaleCode } from "../../index";
import { SafeMarkdown } from "../components/SafeMarkdown";
import { formatChatTimestamp, type ChatSession } from "../state/chatStore";
import { ToolConfirmCard } from "./ToolConfirmCard";

export interface CopilotMessageListProps {
  locale: LocaleCode;
  session: ChatSession;
  busy: boolean;
  onRetry: (retryPrompt: string) => void;
}
export function CopilotMessageList({ locale, session, busy, onRetry }: CopilotMessageListProps) {
  const hasContent = session.turns.length > 0 || session.compressedSummary.length > 0;
  if (!hasContent) {
    return (
      <div className="border border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)]">
        <p className="text-[11px] leading-5 text-[var(--ci-text-muted)]">{uiT(locale, "copilot.demoHint")}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {session.compressedSummary.length > 0 ? (
        <div className="border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-2 py-1.5 text-[11px] leading-4 text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-secondary)]">
          <span className="mb-1 block font-semibold uppercase tracking-wide">{uiT(locale, "copilot.compressedNote")}</span>
          <span className="line-clamp-6 whitespace-pre-wrap">{session.compressedSummary}</span>
        </div>
      ) : null}
      {session.turns.map((turn) => {
        const error = turn.error;
        const userName = "self-end border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-2 py-1.5 text-xs leading-5 dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)]";
        const assistantName = "border border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]";
        const errorName = "border border-[var(--ci-danger-border)] px-2 py-1.5 ";
        return (
          <article key={turn.id} className={error !== undefined ? errorName : turn.role === "user" ? userName : assistantName}>
            {error !== undefined ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-[var(--ci-danger-text)] text-[var(--ci-danger-text)]">{uiT(locale, "copilot.errorTitle")}</span>
                <span className="text-xs leading-5 text-[var(--ci-danger-text)] ">{error.summary}</span>
                <button type="button" disabled={busy} onClick={() => onRetry(error.retryPrompt)}
                  className="self-start rounded-sm border border-[var(--ci-danger-border)] px-2 py-0.5 text-[11px] text-[var(--ci-danger-text)] hover:bg-[var(--ci-danger-bg)] disabled:cursor-not-allowed disabled:opacity-50 text-[var(--ci-danger-text)] ">
                  {uiT(locale, "copilot.retry")}
                </button>
              </div>
            ) : turn.role === "user" ? (
              <p className="whitespace-pre-wrap">{turn.content}</p>
            ) : (
              <>
                {turn.content.length > 0 ? <SafeMarkdown content={turn.content} /> : null}
                {turn.traces !== undefined && turn.traces.length > 0 ? (
                  <div className="mt-1 flex flex-wrap gap-1">
                    {turn.traces.map((trace, index) => (
                      <span key={`${turn.id}_trace_${index}`} className="border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[10px] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]">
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
            <span className="mt-1 block text-right text-[10px] tabular-nums text-[var(--ci-text-muted)] dark:text-[var(--ci-text-muted)]">{formatChatTimestamp(turn.createdAt)}</span>
          </article>
        );
      })}
    </div>
  );
}