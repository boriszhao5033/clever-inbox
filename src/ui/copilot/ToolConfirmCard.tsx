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
};
const STATUS_KEYS: Record<ToolProposal["status"], UiKey> = {
  pending: "tool.badgePending",
  applied: "tool.badgeApplied",
  undone: "tool.badgeUndone",
  dismissed: "tool.badgeDismissed",
};
const STATUS_CLASS: Record<ToolProposal["status"], string> = {
  pending: "border-amber-500 bg-amber-50 text-amber-800 dark:bg-amber-950 dark:text-amber-200",
  applied: "border-emerald-500 bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
  undone: "border-neutral-300 text-neutral-600 dark:border-neutral-700 dark:text-neutral-300",
  dismissed: "border-neutral-300 text-neutral-500 dark:border-neutral-700 dark:text-neutral-400",
};
const BUTTON = "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const DANGER = "rounded-sm border border-red-500 px-2 py-1 text-[11px] text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950";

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
  const jobState = useJobState();
  const pending = proposal.status === "pending";
  const isPurge = proposal.tool === "propose_purge";
  const payload = proposal.payload;

  function toggle(index: number): void {
    setSelected((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index]);
  }
  function confirm(): void {
    if (onConfirm !== undefined) { onConfirm(selected, rerun ?? undefined); return; }
    if (sessionId !== undefined && turnId !== undefined) void applyToolProposal(sessionId, turnId, proposal.id, selected, rerun ?? undefined, locale);
  }
  function undo(): void {
    if (onUndo !== undefined) { onUndo(); return; }
    if (sessionId !== undefined && turnId !== undefined) void undoToolProposal(sessionId, turnId, proposal.id);
  }
  function dismiss(): void {
    if (onDismiss !== undefined) { onDismiss(); return; }
    if (sessionId !== undefined && turnId !== undefined) dismissToolProposal(sessionId, turnId, proposal.id);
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
    if (isPurge) {
      return (
        <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
          <span className="font-medium text-red-700 dark:text-red-300">
            {uiT(locale, "tool.purgeCounts", { emails: numberOf(payload["emailCount"]), items: numberOf(payload["itemCount"]) })}
          </span>
          <span>{uiT(locale, "tool.purgeCriteria", { criteria: textOf(payload["criteriaLabel"]) })}</span>
          <span className="text-red-700 dark:text-red-300">{uiT(locale, "tool.purgePermanentNote")}</span>
        </div>
      );
    }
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
            <span className="border border-neutral-300 px-1 text-[10px] dark:border-neutral-700">{textOf(payload["scope"], "global")}</span>
          </span>
          <span className="line-clamp-4 text-neutral-600 dark:text-neutral-300">{textOf(payload["content"])}</span>
        </div>
      );
    }
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span className="font-medium">{textOf(payload["scopeLabel"])}</span>
        <span className="text-neutral-600 dark:text-neutral-300">{textOf(payload["customInstruction"])}</span>
      </div>
    );
  }
  return (
    <div className="mt-2 border border-neutral-300 bg-white text-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100">
      <div className="flex items-center justify-between gap-2 border-b border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
        <span className="truncate text-[11px] font-semibold">{uiT(locale, TITLE_KEYS[proposal.tool])}</span>
        <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] ${STATUS_CLASS[proposal.status]}`}>{uiT(locale, STATUS_KEYS[proposal.status])}</span>
      </div>
      <div className="px-2 py-1.5">
        {renderBody()}
        {proposal.resultNote !== undefined && proposal.resultNote.length > 0 ? (
          <p className="mt-1 text-[10px] text-neutral-500 dark:text-neutral-400">{proposal.resultNote}</p>
        ) : null}
      </div>
      {pending ? (
        <div className="flex items-center gap-1 border-t border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
          <button type="button" className={isPurge ? DANGER : PRIMARY} disabled={proposal.tool === "propose_rule_patch" && selected.length === 0}
            onClick={confirm}>
            {uiT(locale, "tool.confirmApply")}
          </button>
          <button type="button" className={BUTTON} onClick={dismiss}>
            {uiT(locale, "tool.dismiss")}
          </button>
        </div>
      ) : null}
      {proposal.status === "applied" && !isPurge ? (
        <div className="flex items-center gap-1 border-t border-neutral-200 px-2 py-1.5 dark:border-neutral-800">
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

