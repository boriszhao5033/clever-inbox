import { useEffect, useMemo, useState } from "react";
import { uiT, type LocaleCode } from "../../index";
import { chatActions, useChatState } from "../state/chatStore";
import { hydrateManualOverridesFromDb } from "../state/manualOverrideStore";
import { hydrateProjectsFromDb } from "../state/projectStore";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { store } from "../services/runtime";
import { applyLockedEditsAndContinue, dismissToolProposal } from "./copilotApply";
import { findProposalForTarget, readLockedEditReviewRows } from "./LockedEditsReviewModal";
import {
  broadcastLockedEditsResolution,
  type LockedEditsReviewTarget,
} from "./lockedEditsReviewBus";

export interface LockedEditsStandalonePageProps {
  locale: LocaleCode;
  sessionId?: string;
  turnId?: string;
  proposalId?: string;
}

function readParam(name: string): string | null {
  try {
    if (typeof window === "undefined") return null;
    return new URLSearchParams(window.location.search).get(name);
  } catch {
    return null;
  }
}

function resolveTarget(props: LockedEditsStandalonePageProps): LockedEditsReviewTarget | null {
  const sessionId = props.sessionId ?? readParam("sessionId");
  const turnId = props.turnId ?? readParam("turnId");
  const proposalId = props.proposalId ?? readParam("proposalId");
  if (sessionId === null || turnId === null || proposalId === null) return null;
  if (sessionId.length === 0 || turnId.length === 0 || proposalId.length === 0) return null;
  return { sessionId, turnId, proposalId };
}

export function LockedEditsStandalonePage(props: LockedEditsStandalonePageProps) {
  const { locale } = props;
  const snapshot = useChatState();
  const [target] = useState<LockedEditsReviewTarget | null>(() => resolveTarget(props));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        await Promise.all([
          chatActions.hydrateFromDb(store),
          hydrateProjectsFromDb(store),
          hydrateManualOverridesFromDb(store),
        ]);
      } catch {
        chatActions.hydrate();
      }
    })();
  }, []);

  const proposal = useMemo(
    () => (target === null ? null : findProposalForTarget(snapshot, target)),
    [snapshot, target],
  );
  const rows = proposal === null ? [] : readLockedEditReviewRows(proposal);
  const hasLock = rows.some((row) => row.mode === "lock");
  const hasUnlock = rows.some((row) => row.mode === "unlock");

  async function confirm(): Promise<void> {
    if (busy || target === null) return;
    setBusy(true);
    try {
      await applyLockedEditsAndContinue(target.sessionId, target.turnId, target.proposalId, locale);
      await forceRefreshWorkspace();
      broadcastLockedEditsResolution({
        type: "locked_edits_resolved",
        sessionId: target.sessionId,
        turnId: target.turnId,
        proposalId: target.proposalId,
        resolution: "applied",
      });
      setNotice(uiT(locale, "tool.lockedEditsApplied", { count: rows.length }));
    } finally {
      setBusy(false);
    }
  }

  function cancel(): void {
    if (target === null) return;
    dismissToolProposal(target.sessionId, target.turnId, target.proposalId);
    void forceRefreshWorkspace();
    broadcastLockedEditsResolution({
      type: "locked_edits_resolved",
      sessionId: target.sessionId,
      turnId: target.turnId,
      proposalId: target.proposalId,
      resolution: "dismissed",
    });
    setNotice(uiT(locale, "tool.lockedEditsCancel"));
  }

  if (target === null) {
    return (
      <main className="ci-canvas flex min-h-screen items-center justify-center p-6 text-xs ci-text-muted">
        {uiT(locale, "tool.lockedEditsEmpty")}
      </main>
    );
  }

  const pending = proposal !== null && proposal.status === "pending";
  const confirmLabel = hasUnlock && !hasLock ? uiT(locale, "tool.lockedEditsConfirmUnlock") : uiT(locale, "tool.lockedEditsConfirm");

  return (
    <main className="ci-canvas flex min-h-screen flex-col p-3 text-[var(--ci-text-primary)]" data-testid="locked-edits-standalone-page">
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--ci-border-default)] pb-2">
        <div className="min-w-0">
          <h1 className="text-base font-semibold">{uiT(locale, "tool.lockedEditsTitle")}</h1>
          {proposal?.rationale !== undefined && proposal.rationale.length > 0 ? (
            <p className="mt-0.5 text-[11px] ci-text-muted">{proposal.rationale}</p>
          ) : null}
        </div>
        <span className="ci-badge-neutral px-2 py-0.5 text-[10px]">{target.proposalId}</span>
      </header>
      <div className="mt-2 flex flex-col gap-2">
        {hasLock ? (
          <p className="rounded border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]">
            {uiT(locale, "tool.lockedEditsReason")}
          </p>
        ) : null}
        {hasUnlock ? (
          <p className="rounded border border-[var(--ci-border-default)] px-2 py-1 text-[11px] ci-text-secondary">
            {uiT(locale, "tool.lockedEditsUnlockReason")}
          </p>
        ) : null}
        {notice !== null ? <p className="text-[11px] ci-text-secondary">{notice}</p> : null}
        {rows.length === 0 ? (
          <p className="text-[11px] ci-text-muted">{uiT(locale, "tool.lockedEditsEmpty")}</p>
        ) : (
          <div className="overflow-x-auto rounded border border-[var(--ci-border-default)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="bg-[var(--ci-bg-elevated)]">
                  <th className="border-b border-[var(--ci-border-default)] px-2 py-1 font-semibold">{uiT(locale, "tool.lockedEditsColumnTarget")}</th>
                  <th className="border-b border-[var(--ci-border-default)] px-2 py-1 font-semibold">{uiT(locale, "tool.lockedEditsColumnField")}</th>
                  <th className="border-b border-[var(--ci-border-default)] px-2 py-1 font-semibold">{uiT(locale, "tool.lockedEditsColumnBefore")}</th>
                  <th className="border-b border-[var(--ci-border-default)] px-2 py-1 font-semibold">{uiT(locale, "tool.lockedEditsColumnAfter")}</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id} className="border-b border-[var(--ci-border-default)] last:border-b-0">
                    <td className="px-2 py-1 align-top">{row.targetTitle}</td>
                    <td className="px-2 py-1 align-top ci-text-secondary">{row.fieldLabel}</td>
                    <td className={"px-2 py-1 align-top ci-text-muted" + (row.preserveCurrent ? "" : " line-through")}>{row.beforeValue}</td>
                    <td className="px-2 py-1 align-top">{row.preserveCurrent ? (<><span>{row.afterValue}</span><span className="ci-text-muted"> · {uiT(locale, "tool.lockedEditsKeepCurrent")}</span></>) : row.afterValue}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
      <div className="mt-3 flex items-center justify-end gap-2 border-t border-[var(--ci-border-default)] pt-2">
        <button type="button" data-testid="locked-edits-cancel-btn" disabled={!pending || busy} onClick={cancel} className="ci-btn ci-btn-sm">
          {uiT(locale, "tool.lockedEditsCancel")}
        </button>
        <button type="button" data-testid="locked-edits-confirm-btn" disabled={!pending || busy} onClick={() => void confirm()} className="ci-btn ci-btn-primary ci-btn-sm">
          {confirmLabel}
        </button>
      </div>
    </main>
  );
}