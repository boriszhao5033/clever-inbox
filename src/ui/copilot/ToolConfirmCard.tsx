import { useState } from "react";
import { uiT } from "../../index";
import type { LocaleCode, UiKey } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";
import type { StateChangingTool, ToolProposal } from "../state/chatStore";
import { applyToolProposal, dismissToolProposal, undoToolProposal } from "./copilotApply";
import { RulePatchScopeSection } from "./RulePatchScopeSection";
import type { RulePatchRerunSelection } from "./RulePatchScopeSection";

export interface ToolConfirmCardProps {
  locale: LocaleCode;
  proposal: ToolProposal;
  sessionId?: string;
  turnId?: string;
  onConfirm?: (selectedOpIndices: number[], rerun?: RulePatchRerunSelection) => void;
  onUndo?: () => void;
  onDismiss?: () => void;
}
const TITLE_KEYS: Record<StateChangingTool, UiKey> = {
  propose_rule_patch: "tool.rulePatchTitle",
  generate_custom_report: "tool.customReportTitle",
  organize_project_table: "tool.projectTableTitle",
  write_memory: "tool.writeMemoryTitle",
  propose_purge: "tool.purgeTitle",
  propose_local_cleanup: "tool.purgeTitle",
};
const STATUS_KEYS: Record<ToolProposal["status"], UiKey> = {
  pending: "tool.badgePending",
  applied: "tool.badgeApplied",
  undone: "tool.badgeUndone",
  dismissed: "tool.badgeDismissed",
};
const STATUS_CLASS: Record<ToolProposal["status"], string> = {
  pending: "border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]",
  applied: "border-[var(--ci-success-border)] bg-[var(--ci-success-bg)] text-[var(--ci-success-text)]  ",
  undone: "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]",
  dismissed: "border-[var(--ci-border-default)] text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]",
};
const BUTTON = "rounded-sm border border-[var(--ci-border-default)] px-2 py-1 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const PRIMARY = "rounded-sm border border-[var(--ci-border-focus)] bg-[var(--ci-cta-bg)] px-2 py-1 text-[11px] text-[var(--ci-cta-text)] hover:bg-[var(--ci-cta-hover)] ci-active";
const DANGER = "rounded-sm border border-[var(--ci-danger-border)] px-2 py-1 text-[11px] text-[var(--ci-danger-text)] hover:bg-[var(--ci-danger-bg)] text-[var(--ci-danger-text)] ";

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? value as Record<string, unknown> : {};
}
function textOf(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}
function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}
function listOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}
function diffEntries(proposal: ToolProposal): { index: number; label: string }[] {
  const output: { index: number; label: string }[] = [];
  for (const entry of listOf(proposal.payload["diffs"])) {
    const record = recordOf(entry);
    output.push({ index: numberOf(record["index"]), label: textOf(record["label"]) });
  }
  return output;
}
function initialSelection(proposal: ToolProposal, diffs: readonly { index: number }[]): number[] {
  const raw = listOf(proposal.payload["selectedOpIndices"]);
  if (raw.length > 0) return raw.filter((entry): entry is number => typeof entry === "number");
  return diffs.map((diff) => diff.index);
}
export function ToolConfirmCard({ locale, proposal, sessionId, turnId, onConfirm, onUndo, onDismiss }: ToolConfirmCardProps) {
  const diffs = diffEntries(proposal);
  const [selected, setSelected] = useState<number[]>(() => initialSelection(proposal, diffs));
  const [rerun, setRerun] = useState<RulePatchRerunSelection | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const jobState = useJobState();
  const pending = proposal.status === "pending";
  const isCleanup = proposal.tool === "propose_local_cleanup" || proposal.tool === "propose_purge";
  const payload = proposal.payload;
  const emailCount = numberOf(payload["emailCount"]);
  const stageCounts = recordOf(payload["stageCounts"]);
  const samples = listOf(payload["sampleSubjects"]).map(recordOf);
  const blockReimport = textOf(payload["mode"], "hard_clear") === "tombstone_clear";

  function toggle(index: number): void {
    setSelected((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index]);
  }
  async function confirm(): Promise<void> {
    if (isApplying) return;
    if (onConfirm !== undefined) { onConfirm(selected, rerun ?? undefined); return; }
    if (sessionId === undefined || turnId === undefined) return;
    if (!isCleanup) { void applyToolProposal(sessionId, turnId, proposal.id, selected, rerun ?? undefined, locale); return; }
    setIsApplying(true);
    try {
      await applyToolProposal(sessionId, turnId, proposal.id, selected, rerun ?? undefined, locale);
    } finally {
      setIsApplying(false);
    }
  }
  function undo(): void {
    if (onUndo !== undefined) { onUndo(); return; }
    if (sessionId !== undefined && turnId !== undefined) void undoToolProposal(sessionId, turnId, proposal.id);
  }
  function dismiss(): void {
    if (onDismiss !== undefined) { onDismiss(); return; }
    if (sessionId !== undefined && turnId !== undefined) dismissToolProposal(sessionId, turnId, proposal.id);
  }
  function renderCleanupBody(): JSX.Element {
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span className="font-medium">{uiT(locale, blockReimport ? "tool.cleanupModeBlock" : "tool.cleanupModeHard")}</span>
        <span>{uiT(locale, "tool.purgeCriteria", { criteria: textOf(payload["criteriaLabel"]) })}</span>
        <span className="font-medium text-[var(--ci-danger-text)] ">
          {uiT(locale, "tool.purgeCounts", { emails: emailCount, items: numberOf(payload["itemCount"]) })}
        </span>
        <span>{uiT(locale, "tool.cleanupStageBreakdown", {
          unprocessed: numberOf(stageCounts["unprocessed"]),
          tier1: numberOf(stageCounts["tier1_only"]),
          failed: numberOf(stageCounts["failed"]),
          tier2: numberOf(stageCounts["tier2_done"]),
        })}</span>
        {samples.length > 0 ? (
          <div>
            <span className="font-medium">{uiT(locale, "tool.cleanupSamples")}</span>
            <ul className="mt-1 list-disc pl-4">
              {samples.slice(0, 5).map((sample, index) => (
                <li key={`${textOf(sample["id"], "sample")}_${index}`} className="truncate">
                  {textOf(sample["subject"], uiT(locale, "inbox.unmatched"))}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {emailCount === 0 ? <span className="text-[var(--ci-danger-text)] ">{uiT(locale, "tool.cleanupZeroMatches")}</span> : null}
        <span className="text-[var(--ci-danger-text)] ">{uiT(locale, "tool.cleanupSafety")}</span>
        <span className="text-[var(--ci-danger-text)] ">{uiT(locale, "tool.purgePermanentNote")}</span>
      </div>
    );
  }
  function renderBody(): JSX.Element {
    if (proposal.tool === "propose_rule_patch") {
      return (
        <>
          <ul className="mt-2 flex flex-col gap-1">
            {diffs.map((diff) => (
              <li key={diff.index}>
                <label className="flex items-start gap-2 text-[11px] leading-4">
                  <input type="checkbox" checked={selected.includes(diff.index)} onChange={() => toggle(diff.index)} disabled={!pending} />
                  <span>{diff.label}</span>
                </label>
              </li>
            ))}
          </ul>
          {pending ? (
            <RulePatchScopeSection locale={locale} patch={payload["patch"]} selectedOpIndices={selected}
              radioName={`rule-patch-scope-${proposal.id}`} onSelectionChange={setRerun} />
          ) : null}
        </>
      );
    }
    if (isCleanup) return renderCleanupBody();
    if (proposal.tool === "organize_project_table") {
      const columns = listOf(payload["columns"]).map((entry) => textOf(recordOf(entry)["label"])).filter((label) => label.length > 0);
      return (
        <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
          <span className="font-medium">{textOf(payload["projectName"])}</span>
          <span>{uiT(locale, "projects.columnsLabel")}: {columns.join(" · ")}</span>
          <span>{uiT(locale, "projects.linkedMailsLabel", { count: listOf(payload["rows"]).length })}</span>
        </div>
      );
    }
    if (proposal.tool === "write_memory") {
      return (
        <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
          <span className="flex flex-wrap items-center gap-1">
            <span className="font-medium">{textOf(payload["title"])}</span>
            <span className="border border-[var(--ci-border-default)] px-1 text-[10px] dark:border-[var(--ci-border-default)]">{textOf(payload["scope"], "global")}</span>
          </span>
          <span className="line-clamp-4 text-[var(--ci-text-secondary)]">{textOf(payload["content"])}</span>
        </div>
      );
    }
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span className="font-medium">{textOf(payload["scopeLabel"])}</span>
        <span className="text-[var(--ci-text-secondary)]">{textOf(payload["customInstruction"])}</span>
        {typeof payload["estimatedEntries"] === "number" ? (
          <span className="text-[var(--ci-text-muted)]">
            {uiT(locale, "tool.reportEstimate", {
              entries: numberOf(payload["estimatedEntries"]),
              tokens: `${numberOf(payload["estimatedTokensMin"])}–${numberOf(payload["estimatedTokensMax"])}`,
            })}
          </span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="mt-2 border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
        <span className="truncate text-[11px] font-semibold">{uiT(locale, TITLE_KEYS[proposal.tool])}</span>
        <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] ${STATUS_CLASS[proposal.status]}`}>{uiT(locale, STATUS_KEYS[proposal.status])}</span>
      </div>
      <div className="px-2 py-1.5">
        {renderBody()}
        {proposal.resultNote !== undefined && proposal.resultNote.length > 0 ? (
          <p className="mt-1 text-[10px] text-[var(--ci-text-muted)]">{proposal.resultNote}</p>
        ) : null}
      </div>
      {pending ? (
        <div className="flex items-center gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          <button type="button" className={isCleanup ? DANGER : PRIMARY}
            disabled={(proposal.tool === "propose_rule_patch" && selected.length === 0) || (isCleanup && emailCount === 0) || isApplying}
            onClick={() => void confirm()}>
            {isCleanup && isApplying ? uiT(locale, "tool.cleanupInFlight") : isCleanup ? uiT(locale, "tool.cleanupConfirm") : uiT(locale, "tool.confirmApply")}
          </button>
          <button type="button" className={BUTTON} onClick={dismiss} disabled={isApplying}>
            {uiT(locale, "tool.dismiss")}
          </button>
        </div>
      ) : null}
      {proposal.status === "applied" && !isCleanup ? (
        <div className="flex items-center gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          {jobState.running ? (
            <button type="button" className={DANGER} onClick={stopActiveJob}>
              {uiT(locale, "rerun.stop")}
            </button>
          ) : null}
          <button type="button" className={BUTTON} onClick={undo}>
            {uiT(locale, "tool.undo")}
          </button>
        </div>
      ) : null}
    </div>
  );
}