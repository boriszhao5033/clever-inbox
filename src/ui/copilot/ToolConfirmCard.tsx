import { useState } from "react";
import { defaultStageLabel, isCanonicalEventStage, uiT } from "../../index";
import type { LocaleCode, PromptStageId, UiKey } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";
import type { StateChangingTool, ToolProposal } from "../state/chatStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import {
  applyProposal, dismissToolProposal, rerunSelectedEmailAfterPromptUpdate, undoToolProposal,
} from "./copilotApply";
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
  propose_prompt_update: "tool.promptUpdateTitle",
  propose_data_repair: "tool.dataRepairTitle",
  propose_event_chain_update: "tool.eventChainTitle",
};
const EVENT_CHAIN_ACTION_KEYS: Record<string, UiKey> = {
  add_standalone_event: "tool.eventChainAction.add_standalone_event",
  update_chain_status: "tool.eventChainAction.update_chain_status",
  update_project_status: "tool.eventChainAction.update_project_status",
  create_chain: "tool.eventChainAction.create_chain",
  rename_chain: "tool.eventChainAction.rename_chain",
  archive_chain: "tool.eventChainAction.archive_chain",
  merge_chains: "tool.eventChainAction.merge_chains",
  bind_emails: "tool.eventChainAction.bind_emails",
  unbind_emails: "tool.eventChainAction.unbind_emails",
  move_and_reorder: "tool.eventChainAction.move_and_reorder",
  set_chain_mode: "tool.eventChainAction.set_chain_mode",
  update_event_node: "tool.eventChainAction.update_event_node",
  delete_event_node: "tool.eventChainAction.delete_event_node",
  split_chain: "tool.eventChainAction.split_chain",
  clean_junk_chains: "tool.eventChainAction.clean_junk_chains",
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
const BUTTON = "ci-btn ci-btn-xs";
const PRIMARY = "ci-btn ci-btn-primary ci-btn-sm";
const DANGER = "ci-btn ci-btn-danger ci-btn-sm";
const STAGE_LABEL_KEYS: Record<PromptStageId, UiKey> = {
  stage1_screening: "tool.promptStage1Label",
  stage2_extraction: "tool.promptStage2Label",
  stage3_briefing: "tool.promptStage3Label",
};
const RANGE_KEYS: Record<NonNullable<ToolProposal["range"]>, UiKey> = {
  "7d": "tool.range7d",
  "30d": "tool.range30d",
  "90d": "tool.range90d",
  all: "tool.rangeAll",
  selected: "tool.rangeSelected",
};
const MODE_KEYS: Record<NonNullable<ToolProposal["mode"]>, UiKey> = {
  smart_layered_audit: "tool.dataRepairModeAudit",
  full_reclean: "tool.dataRepairModeFull",
  clean_tags_only: "tool.dataRepairModeTags",
  config_checkpoint_only: "tool.dataRepairModeConfig",
  resume_paused: "tool.dataRepairModeResume",
};

interface RenderDiffLine {
  type: "same" | "add" | "remove" | "gap";
  text: string;
}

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
function collapseDiff(lines: readonly { type: "same" | "add" | "remove"; text: string }[]): RenderDiffLine[] {
  const context = 2;
  const output: RenderDiffLine[] = [];
  let index = 0;
  while (index < lines.length) {
    const line = lines[index];
    if (line === undefined) break;
    if (line.type !== "same") {
      output.push(line);
      index += 1;
      continue;
    }
    let end = index;
    while (end < lines.length && lines[end]?.type === "same") end += 1;
    const runLength = end - index;
    if (runLength <= context * 2 + 1) {
      for (let cursor = index; cursor < end; cursor += 1) {
        const entry = lines[cursor];
        if (entry !== undefined) output.push(entry);
      }
    } else {
      for (let cursor = index; cursor < index + context; cursor += 1) {
        const entry = lines[cursor];
        if (entry !== undefined) output.push(entry);
      }
      output.push({ type: "gap", text: "..." });
      for (let cursor = end - context; cursor < end; cursor += 1) {
        const entry = lines[cursor];
        if (entry !== undefined) output.push(entry);
      }
    }
    index = end;
  }
  return output;
}
export function ToolConfirmCard({ locale, proposal, sessionId, turnId, onConfirm, onUndo, onDismiss }: ToolConfirmCardProps) {
  const diffs = diffEntries(proposal);
  const [selected, setSelected] = useState<number[]>(() => initialSelection(proposal, diffs));
  const [rerun, setRerun] = useState<RulePatchRerunSelection | null>(null);
  const [isApplying, setIsApplying] = useState(false);
  const [rerunStatus, setRerunStatus] = useState<"idle" | "running" | "done" | "error" | "missing">("idle");
  const jobState = useJobState();
  const pending = proposal.status === "pending";
  const isCleanup = proposal.tool === "propose_local_cleanup" || proposal.tool === "propose_purge";
  const isPromptUpdate = proposal.kind === "prompt_update" || proposal.tool === "propose_prompt_update";
  const isDataRepair = proposal.kind === "data_repair" || proposal.tool === "propose_data_repair";
  const isEventChainUpdate = proposal.kind === "event_chain_update" || proposal.tool === "propose_event_chain_update";
  const payload = proposal.payload;
  const emailCount = numberOf(payload["emailCount"]);
  const stageCounts = recordOf(payload["stageCounts"]);
  const samples = listOf(payload["sampleSubjects"]).map(recordOf);
  const blockReimport = textOf(payload["mode"], "hard_clear") === "tombstone_clear";
  const updates = proposal.updates ?? [];

  function toggle(index: number): void {
    setSelected((current) => current.includes(index) ? current.filter((entry) => entry !== index) : [...current, index]);
  }
  async function confirm(): Promise<void> {
    if (isApplying) return;
    if (onConfirm !== undefined) { onConfirm(selected, rerun ?? undefined); return; }
    setIsApplying(true);
    try {
      await applyProposal(proposal, locale, {
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(turnId !== undefined ? { turnId } : {}),
        selectedOpIndices: selected,
        ...(rerun !== null ? { rerun } : {}),
      });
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
  async function rerunWithNewPrompt(): Promise<void> {
    const emailId = getUiSnapshot().viewportContext.selected_email_id ?? proposal.targetEmailId ?? null;
    if (emailId === null || emailId.length === 0) { setRerunStatus("missing"); return; }
    setRerunStatus("running");
    try {
      const result = await rerunSelectedEmailAfterPromptUpdate({ emailId, locale, sessionId, turnId });
      setRerunStatus(result.ok ? "done" : "error");
    } catch {
      setRerunStatus("error");
    }
  }
  function openDataRepair(): void {
    uiActions.setActivePage("data");
    if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("ci:focus-data-repair"));
  }
  function renderPromptBody(): JSX.Element {
    return (
      <div className="mt-2 flex flex-col gap-2 text-[11px] leading-4">
        {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
          <p className="text-[var(--ci-text-secondary)]">{proposal.rationale}</p>
        ) : null}
        {updates.length === 0 && proposal.bootstrapUpdate === undefined ? <p className="text-[var(--ci-text-muted)]">{uiT(locale, "tool.promptNoSelected")}</p> : null}
        {updates.map((update) => {
          const rendered = collapseDiff(update.diffLines);
          return (
            <div key={update.stage} className="rounded border border-[var(--ci-border-default)] p-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <span className="font-medium">{uiT(locale, STAGE_LABEL_KEYS[update.stage])}</span>
                <span className="tabular-nums text-[10px] text-[var(--ci-text-muted)]">
                  {uiT(locale, "tool.promptDiffSummary", { added: update.addedLines, removed: update.removedLines })}
                </span>
              </div>
              <div className="mt-1 max-h-48 overflow-y-auto ci-scroll rounded border border-[var(--ci-border-default)] font-mono text-[11px]">
                {rendered.map((line, index) => {
                  const key = `${update.stage}_${index}`;
                  if (line.type === "gap") {
                    return <div key={key} className="ci-text-muted px-1">...</div>;
                  }
                  if (line.type === "add") {
                    return <div key={key} className="bg-[var(--ci-success-bg)] px-1 text-[var(--ci-success-text)]">+ {line.text}</div>;
                  }
                  if (line.type === "remove") {
                    return <div key={key} className="px-1 text-[var(--ci-danger-text)] line-through opacity-90">- {line.text}</div>;
                  }
                  return <div key={key} className="ci-text-muted px-1">  {line.text}</div>;
                })}
              </div>
            </div>
          );
        })}
        {proposal.bootstrapUpdate !== undefined ? (
          <div className="rounded border border-[var(--ci-border-default)] p-1.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-medium">{uiT(locale, "tool.promptBootstrapUpdate")}</span>
            </div>
            <div className="mt-1 max-h-32 overflow-y-auto ci-scroll whitespace-pre-wrap break-words font-mono text-[11px]">
              <div className="px-1 text-[var(--ci-danger-text)] line-through opacity-90">- {proposal.bootstrapUpdate.beforeText || "-"}</div>
              <div className="px-1 text-[var(--ci-success-text)]">+ {proposal.bootstrapUpdate.afterText || "-"}</div>
            </div>
          </div>
        ) : null}
      </div>
    );
  }
  function renderDataRepairBody(): JSX.Element {
    const mode = proposal.mode ?? "smart_layered_audit";
    const range = proposal.range ?? "30d";
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
          <p className="text-[var(--ci-text-secondary)]">{proposal.rationale}</p>
        ) : null}
        <span className="font-medium">{uiT(locale, MODE_KEYS[mode])}</span>
        <span>{uiT(locale, "tool.dataRepairScope", { scope: uiT(locale, RANGE_KEYS[range]) })}</span>
        {mode === "clean_tags_only" ? (
          <span>{uiT(locale, "tool.dataRepairTagSummary", {
            items: numberOf(payload["dirtyItems"]),
            tags: numberOf(payload["removedTags"]),
            orphans: numberOf(payload["orphanOverrides"]),
          })}</span>
        ) : mode === "config_checkpoint_only" ? (
          <>
            {proposal.createCheckpointNote !== undefined ? (
              <span className="text-[var(--ci-text-muted)]">{uiT(locale, "tool.dataRepairCheckpointNote", { note: proposal.createCheckpointNote })}</span>
            ) : null}
            {proposal.accountMinDates !== undefined && Object.keys(proposal.accountMinDates).length > 0 ? (
              <span className="text-[var(--ci-text-muted)]">
                {Object.entries(proposal.accountMinDates).map(([accountId, isoDate]) => `${accountId}: ${isoDate}`).join(", ")}
              </span>
            ) : null}
          </>
        ) : (
          <span>{uiT(locale, "tool.dataRepairCandidates", {
            count: proposal.candidateCount ?? 0,
            ignored: proposal.excludedIgnoredCount ?? 0,
            locked: proposal.excludedLockedCount ?? 0,
          })}</span>
        )}
        {proposal.overwriteManualLocks === true && mode !== "config_checkpoint_only" && mode !== "clean_tags_only" ? (
          <span className="text-[var(--ci-warn-text)]">
            {uiT(locale, "tool.dataRepairOverwriteLocked")}
            {proposal.includedLockedCount !== undefined && proposal.includedLockedCount > 0
              ? ` · ${uiT(locale, "tool.dataRepairIncludedLocked", { count: proposal.includedLockedCount })}`
              : ""}
          </span>
        ) : null}
        {mode !== "config_checkpoint_only" && proposal.createCheckpointNote !== undefined ? (
          <span className="text-[var(--ci-text-muted)]">{uiT(locale, "tool.dataRepairCheckpointNote", { note: proposal.createCheckpointNote })}</span>
        ) : null}
        <span className="text-[var(--ci-text-muted)]">{uiT(locale, "tool.dataRepairSafety")}</span>
      </div>
    );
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
  function renderEventChainBody(): JSX.Element {
    const operations = listOf(payload["operations"]).map(recordOf);
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
          <p className="text-[var(--ci-text-secondary)]">{proposal.rationale}</p>
        ) : null}
        <span className="font-medium">{uiT(locale, "tool.eventChainOps", { count: operations.length })}</span>
        <ul className="list-disc pl-4">
          {operations.map((operation, index) => {
            const action = textOf(operation["action"]);
            const labelKey = EVENT_CHAIN_ACTION_KEYS[action] ?? "tool.eventChainTitle";
            const target = textOf(operation["chainTitle"]) || textOf(operation["title"]) || textOf(operation["newTitle"]) || textOf(operation["nodeId"]) || textOf(operation["chainId"]) || textOf(operation["sourceChainId"]) || textOf(operation["projectId"]) || textOf(operation["topicKey"]) || textOf(operation["mode"]);
            const rawStage = textOf(operation["canonicalStage"]);
            const stage = isCanonicalEventStage(rawStage) ? defaultStageLabel(rawStage, locale) : rawStage;
            return (
              <li key={`ec_${index}`} className="truncate">
                <span className="font-medium">{uiT(locale, labelKey)}</span>
                {target.length > 0 ? ` · ${target}` : ""}
                {stage.length > 0 ? ` · ${uiT(locale, "tool.eventChainStage", { stage })}` : ""}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }
  function renderBody(): JSX.Element {
    if (isEventChainUpdate) return renderEventChainBody();
    if (isPromptUpdate) return renderPromptBody();
    if (isDataRepair) return renderDataRepairBody();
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
          <span>{uiT(locale, "projects.columnsLabel")}: {columns.join(" / ")}</span>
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
              tokens: `${numberOf(payload["estimatedTokensMin"])}-${numberOf(payload["estimatedTokensMax"])}`,
            })}
          </span>
        ) : null}
      </div>
    );
  }
  function rerunStatusText(): string | null {
    if (rerunStatus === "running") return uiT(locale, "tool.promptRerunRunning");
    if (rerunStatus === "done") return uiT(locale, "tool.promptRerunDone");
    if (rerunStatus === "error") return uiT(locale, "tool.promptRerunFailed");
    if (rerunStatus === "missing") return uiT(locale, "tool.promptNoSelected");
    return null;
  }
  const statusText = rerunStatusText();
  const selectedEmailId = getUiSnapshot().viewportContext.selected_email_id;
  const noSelectedEmail = selectedEmailId === null || selectedEmailId.length === 0;
  const confirmDisabled = isApplying
    || (proposal.tool === "propose_rule_patch" && selected.length === 0)
    || (isCleanup && emailCount === 0)
    || (isPromptUpdate && updates.length === 0 && proposal.bootstrapUpdate === undefined)
    || (isEventChainUpdate && listOf(payload["operations"]).length === 0)
    || (isDataRepair && proposal.mode !== "config_checkpoint_only" && (proposal.candidateCount ?? 0) <= 0);
  return (
    <div className="mt-2 rounded border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] text-[var(--ci-text-primary)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
      <div className="flex items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
        <span className="truncate text-[11px] font-semibold">{uiT(locale, TITLE_KEYS[proposal.tool])}</span>
        <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] ${STATUS_CLASS[proposal.status]}`}>{uiT(locale, STATUS_KEYS[proposal.status])}</span>
      </div>
      <div className="px-2 py-1.5">
        {renderBody()}
        {proposal.resultNote !== undefined && proposal.resultNote.length > 0 ? (
          <p className="mt-1 text-[10px] text-[var(--ci-text-muted)]">{proposal.resultNote}</p>
        ) : null}
        {statusText !== null ? <p className="mt-1 text-[10px] text-[var(--ci-text-secondary)]">{statusText}</p> : null}
      </div>
      {pending ? (
        <div className="flex items-center gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          <button type="button" className={isCleanup ? DANGER : PRIMARY}
            disabled={confirmDisabled}
            onClick={() => void confirm()}>
            {isCleanup && isApplying ? uiT(locale, "tool.cleanupInFlight") : isCleanup ? uiT(locale, "tool.cleanupConfirm") : uiT(locale, "tool.confirmApply")}
          </button>
          <button type="button" className={BUTTON} onClick={dismiss} disabled={isApplying}>
            {uiT(locale, "tool.dismiss")}
          </button>
        </div>
      ) : null}
      {proposal.status === "applied" && !isCleanup ? (
        <div className="flex flex-wrap items-center gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          {jobState.running ? (
            <button type="button" className={DANGER} onClick={stopActiveJob}>
              {uiT(locale, "rerun.stop")}
            </button>
          ) : null}
          <button type="button" className={BUTTON} onClick={undo}>
            {uiT(locale, "tool.undo")}
          </button>
          {isPromptUpdate ? (
            <>
              <button type="button" className={BUTTON} disabled={rerunStatus === "running"} onClick={() => void rerunWithNewPrompt()}>
                {uiT(locale, "tool.promptRerunSelected")}
              </button>
              <button type="button" className={BUTTON} onClick={openDataRepair}>
                {uiT(locale, "tool.promptOpenDataRepair")}
              </button>
            </>
          ) : null}
          {isPromptUpdate && noSelectedEmail ? (
            <span className="w-full text-[10px] text-[var(--ci-text-muted)]">{uiT(locale, "tool.promptSelectMailHint")}</span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}