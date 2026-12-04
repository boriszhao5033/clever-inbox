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
      <div className="border border-neutral-200 p-3 dark:border-neutral-800">
        <p className="text-[11px] leading-5 text-[var(--ci-text-muted)]">{uiT(locale, "copilot.demoHint")}</p>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      {session.compressedSummary.length > 0 ? (
        <div className="border border-neutral-300 bg-neutral-50 px-2 py-1.5 text-[11px] leading-4 text-neutral-600 dark:border-neutral-700 dark:bg-[var(--ci-bg-elevated)] dark:text-neutral-300">
          <span className="mb-1 block font-semibold uppercase tracking-wide">{uiT(locale, "copilot.compressedNote")}</span>
          <span className="line-clamp-6 whitespace-pre-wrap">{session.compressedSummary}</span>
        </div>
      ) : null}
      {session.turns.map((turn) => {
        const error = turn.error;
        const userName = "self-end border border-neutral-300 bg-neutral-50 px-2 py-1.5 text-xs leading-5 dark:border-neutral-700 dark:bg-[var(--ci-bg-elevated)]";
        const assistantName = "border border-neutral-200 px-2 py-1.5 dark:border-neutral-800";
        const errorName = "border border-red-500 px-2 py-1.5 dark:border-red-500";
        return (
          <article key={turn.id} className={error !== undefined ? errorName : turn.role === "user" ? userName : assistantName}>
            {error !== undefined ? (
              <div className="flex flex-col gap-1">
                <span className="text-[11px] font-semibold text-red-600 text-[var(--ci-danger-text)]">{uiT(locale, "copilot.errorTitle")}</span>
                <span className="text-xs leading-5 text-red-700 dark:text-red-300">{error.summary}</span>
                <button type="button" disabled={busy} onClick={() => onRetry(error.retryPrompt)}
                  className="self-start rounded-sm border border-red-500 px-2 py-0.5 text-[11px] text-red-600 hover:bg-red-50 disabled:cursor-not-allowed disabled:opacity-50 text-[var(--ci-danger-text)] dark:hover:bg-red-950">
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
                      <span key={`${turn.id}_trace_${index}`} className="border border-neutral-300 px-1.5 py-0.5 text-[10px] text-neutral-600 dark:border-neutral-700 dark:text-neutral-300">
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
            <span className="mt-1 block text-right text-[10px] tabular-nums text-neutral-400 dark:text-neutral-500">{formatChatTimestamp(turn.createdAt)}</span>
          </article>
        );
      })}
    </div>
  );
}