import { useEffect, useMemo, useState } from "react";
import { X } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { chatActions, useChatState, type ChatSnapshot, type ToolProposal } from "../state/chatStore";
import { reloadEmailOverrides } from "../state/manualOverrideStore";
import { reloadProjectsFromStorage } from "../state/projectStore";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { applyLockedEditsAndContinue, continueDependentProposals, dismissToolProposal, estimateProposalAffectedCount, LARGE_BATCH_WARNING_THRESHOLD } from "./copilotApply";
import {
  broadcastLockedEditsResolution,
  openLockedEditsInNewTab,
  subscribeLockedEditsOpen,
  subscribeLockedEditsResolution,
  type LockedEditsReviewTarget,
} from "./lockedEditsReviewBus";

export interface LockedEditsReviewModalProps {
  locale: LocaleCode;
}

interface LockedEditReviewRowView {
  id: string;
  mode: "lock" | "unlock";
  targetTitle: string;
  fieldLabel: string;
  beforeValue: string;
  afterValue: string;
  preserveCurrent: boolean;
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}
function textOf(value: unknown): string {
  return typeof value === "string" ? value : "";
}


export function readLockedEditReviewRows(proposal: ToolProposal): LockedEditReviewRowView[] {
  const raw = proposal.payload["reviewRows"];
  if (!Array.isArray(raw)) return [];
  const rows: LockedEditReviewRowView[] = [];
  raw.forEach((entry, index) => {
    const record = recordOf(entry);
    const mode = record["mode"] === "unlock" ? "unlock" : "lock";
    rows.push({
      id: textOf(record["id"]) || `locked_edit_${index}`,
      mode,
      targetTitle: textOf(record["targetTitle"]),
      fieldLabel: textOf(record["fieldLabel"]),
      beforeValue: textOf(record["beforeValue"]),
      afterValue: textOf(record["afterValue"]),
      preserveCurrent: record["preserveCurrent"] === true || mode === "unlock",
    });
  });
  return rows;
}

export function findProposalForTarget(snapshot: ChatSnapshot, target: LockedEditsReviewTarget): ToolProposal | null {
  const session = snapshot.sessions.find((entry) => entry.id === target.sessionId);
  const turn = session?.turns.find((entry) => entry.id === target.turnId);
  return turn?.proposals?.find((entry) => entry.id === target.proposalId) ?? null;
}

export function findAutoLockedEditsTarget(snapshot: ChatSnapshot): LockedEditsReviewTarget | null {
  for (let sessionIndex = snapshot.sessions.length - 1; sessionIndex >= 0; sessionIndex -= 1) {
    const session = snapshot.sessions[sessionIndex];
    if (session === undefined) continue;
    for (let turnIndex = session.turns.length - 1; turnIndex >= 0; turnIndex -= 1) {
      const turn = session.turns[turnIndex];
      if (turn === undefined) continue;
      const proposals = turn.proposals ?? [];
      const locked = proposals.filter((proposal) => proposal.tool === "propose_locked_edits" && proposal.status === "pending");
      const candidate = locked[locked.length - 1];
      if (candidate === undefined) continue;
      const pendingOthers = proposals.some((proposal) => proposal.tool !== "propose_locked_edits" && proposal.status === "pending");
      if (candidate.lockedEditSchedule === "prerequisite_blocking" || !pendingOthers) {
        return { sessionId: session.id, turnId: turn.id, proposalId: candidate.id };
      }
    }
  }
  return null;
}

export function LockedEditsReviewModal({ locale }: LockedEditsReviewModalProps) {
  const snapshot = useChatState();
  const [manualTarget, setManualTarget] = useState<LockedEditsReviewTarget | null>(null);
  const [fullscreen, setFullscreen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showLargeDetails, setShowLargeDetails] = useState(false);

  useEffect(() => {
    const unsubscribeOpen = subscribeLockedEditsOpen((request) => {
      if (request.sessionId !== undefined && request.turnId !== undefined && request.proposalId !== undefined) {
        setManualTarget({ sessionId: request.sessionId, turnId: request.turnId, proposalId: request.proposalId });
      }
    });
    const unsubscribeResolution = subscribeLockedEditsResolution((resolution) => {
      setManualTarget((current) => current !== null && current.proposalId === resolution.proposalId ? null : current);
      void (async () => {
        await forceRefreshWorkspace({ broadcast: false, source: "remote" });
        if (resolution.resolution === "applied") {
          await continueDependentProposals(resolution.sessionId, resolution.turnId, resolution.proposalId, locale);
        }
      })();
    });
    return () => {
      unsubscribeOpen();
      unsubscribeResolution();
    };
  }, [locale]);

  const autoTarget = useMemo(() => findAutoLockedEditsTarget(snapshot), [snapshot]);
  const target = useMemo(() => {
    if (manualTarget !== null) {
      const manualProposal = findProposalForTarget(snapshot, manualTarget);
      if (manualProposal !== null && manualProposal.status === "pending") return manualTarget;
    }
    return autoTarget;
  }, [autoTarget, manualTarget, snapshot]);
  const proposal = target === null ? null : findProposalForTarget(snapshot, target);
  const rows = proposal === null ? [] : readLockedEditReviewRows(proposal);

  if (target === null || proposal === null || proposal.status !== "pending") return null;
  const hasLock = rows.some((row) => row.mode === "lock");
  const hasUnlock = rows.some((row) => row.mode === "unlock");
  const confirmLabel = hasUnlock && !hasLock ? uiT(locale, "tool.lockedEditsConfirmUnlock") : uiT(locale, "tool.lockedEditsConfirm");

  async function confirm(): Promise<void> {
    if (busy || target === null) return;
    setBusy(true);
    try {
      await applyLockedEditsAndContinue(target.sessionId, target.turnId, target.proposalId, locale);
      broadcastLockedEditsResolution({
        type: "locked_edits_resolved",
        sessionId: target.sessionId,
        turnId: target.turnId,
        proposalId: target.proposalId,
        resolution: "applied",
      });
      setManualTarget(null);
    } finally {
      setBusy(false);
    }
  }

  function cancel(): void {
    if (target === null) return;
    dismissToolProposal(target.sessionId, target.turnId, target.proposalId);
    broadcastLockedEditsResolution({
      type: "locked_edits_resolved",
      sessionId: target.sessionId,
      turnId: target.turnId,
      proposalId: target.proposalId,
      resolution: "dismissed",
    });
    setManualTarget(null);
  }

  function openTab(): void {
    if (target !== null) openLockedEditsInNewTab(target);
  }

  const panelClass = fullscreen
    ? "ci-card flex h-full w-full flex-col overflow-hidden rounded"
    : "ci-card flex max-h-[85vh] w-full max-w-3xl flex-col overflow-hidden rounded";

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4" role="dialog" aria-modal="true" data-testid="locked-edits-review-modal">
      <div className={panelClass}>
        <div className="flex items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-3 py-2">
          <div className="min-w-0">
            <h2 className="truncate text-sm font-semibold">{uiT(locale, "tool.lockedEditsTitle")}</h2>
            {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
              <p className="mt-0.5 truncate text-[11px] ci-text-muted">{proposal.rationale}</p>
            ) : null}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button type="button" data-testid="locked-edits-fullscreen-btn" onClick={() => setFullscreen((value) => !value)} className="ci-btn ci-btn-xs">
              {fullscreen ? uiT(locale, "tool.lockedEditsRestoreWindow") : uiT(locale, "tool.lockedEditsFullscreen")}
            </button>
            <button type="button" data-testid="locked-edits-open-tab-btn" onClick={openTab} className="ci-btn ci-btn-xs">
              {uiT(locale, "tool.lockedEditsOpenTab")}
            </button>
            <button type="button" aria-label={uiT(locale, "tool.lockedEditsCancel")} title={uiT(locale, "tool.lockedEditsCancel")} onClick={cancel} className="ci-btn ci-btn-icon ci-btn-xs">
              <X size={13} />
            </button>
          </div>
        </div>
        <div className="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto ci-scroll px-3 py-2">
          {estimateProposalAffectedCount(proposal) > LARGE_BATCH_WARNING_THRESHOLD ? (
            <div data-testid="large-batch-warning-banner" className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1.5 text-[11px] leading-4 text-[var(--ci-warn-text)]">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="min-w-0">{uiT(locale, "tool.largeBatchWarning", { count: estimateProposalAffectedCount(proposal) })}</span>
                <button type="button" data-testid="large-batch-details-toggle" className="ci-btn ci-btn-xs" onClick={() => setShowLargeDetails((value) => !value)}>
                  {uiT(locale, showLargeDetails ? "tool.largeBatchDetailsHide" : "tool.largeBatchDetailsShow", { count: estimateProposalAffectedCount(proposal) })}
                </button>
              </div>
              {showLargeDetails ? (
                <ul className="mt-1 max-h-48 overflow-y-auto ci-scroll list-disc pl-4">
                  {rows.map((row) => (
                    <li key={`lb_locked_${row.id}`} className="truncate">{row.targetTitle} · {row.fieldLabel}</li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}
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
          {rows.length === 0 ? (
            <p className="text-[11px] ci-text-muted">{uiT(locale, "tool.lockedEditsEmpty")}</p>
          ) : (
            <div className="overflow-x-auto rounded border border-[var(--ci-border-default)]">
              <table className="w-full border-collapse text-left text-[11px]">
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
                      <td className="px-2 py-1 align-top">
                        {row.preserveCurrent ? (
                          <>
                            <span>{row.afterValue}</span>
                            <span className="ci-text-muted"> · {uiT(locale, "tool.lockedEditsKeepCurrent")}</span>
                          </>
                        ) : row.afterValue}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="flex items-center justify-end gap-2 border-t border-[var(--ci-border-default)] px-3 py-2">
          <button type="button" data-testid="locked-edits-cancel-btn" disabled={busy} onClick={cancel} className="ci-btn ci-btn-sm">
            {uiT(locale, "tool.lockedEditsCancel")}
          </button>
          <button type="button" data-testid="locked-edits-confirm-btn" disabled={busy} onClick={() => void confirm()} className="ci-btn ci-btn-primary ci-btn-sm">
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
}