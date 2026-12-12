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
import { readLockedEditReviewRows } from "./LockedEditsReviewModal";
import { openLockedEditsInNewTab, openLockedEditsReview } from "./lockedEditsReviewBus";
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
  propose_local_cleanup: "tool.purgeTitle",
  propose_locked_edits: "tool.lockedEditsTitle",
  propose_prompt_update: "tool.promptUpdateTitle",
  propose_data_repair: "tool.dataRepairTitle",
  propose_event_chain_update: "tool.eventChainTitle",
  propose_email_governance: "tool.emailGovernanceTitle",
  propose_project_manage: "tool.projectManageTitle",
  propose_workspace_preferences: "tool.workspacePreferencesTitle",
  propose_workspace_maintenance: "tool.workspaceMaintenanceTitle",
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
  delete_chains: "tool.eventChainAction.delete_chains",
  batch_remove_nodes: "tool.eventChainAction.batch_remove_nodes",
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
  filtered: "tool.rangeFiltered",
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
  const isCleanup = proposal.tool === "propose_local_cleanup";
  const isLockedEdits = proposal.tool === "propose_locked_edits";
  const isPromptUpdate = proposal.kind === "prompt_update" || proposal.tool === "propose_prompt_update";
  const isDataRepair = proposal.kind === "data_repair" || proposal.tool === "propose_data_repair";
  const isEventChainUpdate = proposal.kind === "event_chain_update" || proposal.tool === "propose_event_chain_update";
  const isEmailGovernance = proposal.kind === "email_governance" || proposal.tool === "propose_email_governance";
  const isProjectManage = proposal.kind === "project_manage" || proposal.tool === "propose_project_manage";
  const isPreferences = proposal.kind === "workspace_preferences" || proposal.tool === "propose_workspace_preferences";
  const isMaintenance = proposal.kind === "workspace_maintenance" || proposal.tool === "propose_workspace_maintenance";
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
          <>
            <span>{uiT(locale, "tool.dataRepairCandidates", {
              count: proposal.candidateCount ?? 0,
              ignored: proposal.excludedIgnoredCount ?? 0,
              locked: proposal.excludedLockedCount ?? 0,
            })}</span>
            {listOf(payload["sampleSubjects"]).length > 0 ? (
              <ul className="list-disc pl-4">
                {listOf(payload["sampleSubjects"]).map(recordOf).slice(0, 5).map((sample, index) => (
                  <li key={`repair_sample_${index}`} className="truncate">{textOf(sample["subject"], uiT(locale, "inbox.unmatched"))}</li>
                ))}
              </ul>
            ) : null}
          </>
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
        <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.cleanupUndoHint")}</span>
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
            let extra = "";
            if (action === "delete_chains") {
              const preview = listOf(operation["targetChainsPreview"]).map(recordOf);
              if (preview.length > 0) {
                const names = preview.slice(0, 6).map((entry) => uiT(locale, "tool.deleteChainNodeCount", {
                  title: textOf(entry["title"]),
                  count: numberOf(entry["nodeCount"]),
                })).join(", ");
                extra = ` · ${uiT(locale, "tool.deleteChainsPreview", { count: preview.length, names })}`;
              }
            } else if (action === "batch_remove_nodes") {
              const nodeCount = listOf(operation["nodeIds"]).length;
              extra = ` · ${uiT(locale, "tool.batchRemoveNodesPreview", {
                count: nodeCount,
                chain: textOf(operation["targetChainTitle"]) || textOf(operation["chainId"]),
              })}`;
            }
            return (
              <li key={`ec_${index}`} className="truncate">
                <span className="font-medium">{uiT(locale, labelKey)}</span>
                {target.length > 0 ? ` · ${target}` : ""}
                {stage.length > 0 ? ` · ${uiT(locale, "tool.eventChainStage", { stage })}` : ""}
                {extra}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }
  function renderLockedEditsBody(): JSX.Element {
    const rows = readLockedEditReviewRows(proposal);
    const hasLock = rows.some((row) => row.mode === "lock");
    const hasUnlock = rows.some((row) => row.mode === "unlock");
    function openWindow(): void {
      if (sessionId === undefined || turnId === undefined) return;
      openLockedEditsReview({ sessionId, turnId, proposalId: proposal.id });
    }
    function openTab(): void {
      openLockedEditsInNewTab({ sessionId: sessionId ?? "", turnId: turnId ?? "", proposalId: proposal.id });
    }
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
          <p className="text-[var(--ci-text-secondary)]">{proposal.rationale}</p>
        ) : null}
        {hasLock ? <span className="text-[var(--ci-warn-text)]">{uiT(locale, "tool.lockedEditsReason")}</span> : null}
        {hasUnlock ? <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.lockedEditsUnlockReason")}</span> : null}
        <ul className="list-disc pl-4">
          {rows.slice(0, 6).map((row) => (
            <li key={row.id} className="truncate">
              {row.targetTitle} · {row.fieldLabel}
              {row.mode === "unlock" ? ` · ${uiT(locale, "tool.lockedEditsActionUnlock")}` : ` · ${uiT(locale, "tool.lockedEditsAction")}`}
            </li>
          ))}
        </ul>
        {rows.length > 6 ? <span className="ci-text-muted">+{rows.length - 6}</span> : null}
        {pending ? (
          <div className="flex flex-wrap items-center gap-1">
            <button type="button" className={BUTTON} onClick={openWindow}>{uiT(locale, "tool.lockedEditsOpenWindow")}</button>
            <button type="button" className={BUTTON} onClick={openTab}>{uiT(locale, "tool.lockedEditsOpenTab")}</button>
          </div>
        ) : null}
      </div>
    );
  }
  function renderEmailGovernanceBody(): JSX.Element {
    const operations = listOf(payload["operations"]).map(recordOf);
    const samples = listOf(payload["sampleSubjects"]).map(recordOf);
    const acknowledgedPreview = listOf(payload["acknowledgedPreview"]).map(recordOf);
    const keptPreview = listOf(payload["keptPreview"]).map(recordOf);
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span>{uiT(locale, "tool.emailGovernanceCounts", {
          emails: numberOf(payload["emailCount"]),
          items: numberOf(payload["itemCount"]),
          accounts: numberOf(payload["accountCount"]),
        })}</span>
        <ul className="list-disc pl-4">
          {operations.map((operation, index) => {
            const action = textOf(operation["action"]);
            const labelKey: UiKey = action === "set_ignored" ? "tool.governanceAction.set_ignored" : "tool.governanceAction.acknowledge_radar";
            const direct = action === "set_ignored"
              ? uiT(locale, operation["ignored"] === false ? "tool.governanceRestore" : "tool.governanceIgnore", { count: listOf(operation["emailIds"]).length })
              : uiT(locale, operation["acknowledged"] === false ? "tool.governanceRestoreRadar" : "tool.governanceAcknowledgeRadar", { count: listOf(operation["emailIds"]).length + listOf(operation["itemIds"]).length });
            return (
              <li key={`gov_${index}`} className="truncate">
                <span className="font-medium">{uiT(locale, labelKey)}</span> · {direct}
              </li>
            );
          })}
        </ul>
        {acknowledgedPreview.length > 0 ? (
          <div>
            <span className="font-medium">{uiT(locale, "tool.governanceAckPreviewTitle", { count: acknowledgedPreview.length })}</span>
            <ul className="mt-1 list-disc pl-4">
              {acknowledgedPreview.slice(0, 8).map((entry, index) => (
                <li key={`gov_ack_${index}`} className="truncate">{textOf(entry["title"], uiT(locale, "inbox.unmatched"))}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {keptPreview.length > 0 ? (
          <div>
            <span className="font-medium">{uiT(locale, "tool.governanceKeepPreviewTitle", { count: keptPreview.length })}</span>
            <ul className="mt-1 list-disc pl-4">
              {keptPreview.slice(0, 8).map((entry, index) => (
                <li key={`gov_keep_${index}`} className="truncate">{textOf(entry["title"], uiT(locale, "inbox.unmatched"))}</li>
              ))}
            </ul>
          </div>
        ) : null}
        {samples.length > 0 ? (
          <div>
            <span className="font-medium">{uiT(locale, "tool.cleanupSamples")}</span>
            <ul className="mt-1 list-disc pl-4">
              {samples.slice(0, 5).map((sample, index) => (
                <li key={`gov_sample_${index}`} className="truncate">{textOf(sample["subject"], uiT(locale, "inbox.unmatched"))}</li>
              ))}
            </ul>
          </div>
        ) : null}
        <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.emailGovernanceUndoHint")}</span>
      </div>
    );
  }
  function renderProjectManageBody(): JSX.Element {
    const operations = listOf(payload["operations"]).map(recordOf);
    const highRisk = payload["highRisk"] === true;
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span className="font-medium">{uiT(locale, "tool.projectManageOps", { count: operations.length })}</span>
        <ul className="list-disc pl-4">
          {operations.map((operation, index) => {
            const action = textOf(operation["action"]);
            const labelKey: UiKey = action === "create_project" ? "tool.projectAction.create_project"
              : action === "update_project" ? "tool.projectAction.update_project"
                : action === "set_project_ignored" ? "tool.projectAction.set_project_ignored"
                  : action === "delete_project" ? "tool.projectAction.delete_project"
                    : "tool.projectAction.bind_or_exclude_emails";
            const target = textOf(operation["name"]) || textOf(operation["projectId"]);
            const detail = action === "bind_or_exclude_emails"
              ? uiT(locale, "tool.projectBindCounts", {
                include: listOf(operation["includeEmailIds"]).length,
                removeInclude: listOf(operation["removeIncludedEmailIds"]).length,
                exclude: listOf(operation["excludeEmailIds"]).length,
                removeExclude: listOf(operation["removeExcludedEmailIds"]).length,
              })
              : action === "set_project_ignored"
                ? uiT(locale, operation["ignored"] === false ? "tool.projectRestore" : "tool.projectIgnore")
                : "";
            return (
              <li key={`pm_${index}`} className={action === "delete_project" ? "truncate text-[var(--ci-danger-text)]" : "truncate"}>
                <span className="font-medium">{uiT(locale, labelKey)}</span>
                {target.length > 0 ? ` · ${target}` : ""}
                {detail.length > 0 ? ` · ${detail}` : ""}
              </li>
            );
          })}
        </ul>
        {highRisk ? (
          <div className="rounded border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] px-1.5 py-1 text-[var(--ci-danger-text)]">
            {uiT(locale, "tool.projectManageDeleteWarning", { chains: numberOf(payload["detachedChainCount"]) })}
          </div>
        ) : null}
        <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.projectManageUndoHint")}</span>
      </div>
    );
  }
  function renderPreferencesBody(): JSX.Element {
    const changes = listOf(payload["changes"]).map(recordOf);
    function labelOf(key: string): string {
      if (key === "theme") return uiT(locale, "tool.prefLabel.theme");
      if (key === "accentColor") return uiT(locale, "tool.prefLabel.accentColor");
      if (key === "autoReportOnStartup") return uiT(locale, "tool.prefLabel.autoReportOnStartup");
      if (key === "ignoredDisplayMode") return uiT(locale, "tool.prefLabel.ignoredDisplayMode");
      if (key === "ui_locale") return uiT(locale, "tool.prefLabel.ui_locale");
      if (key === "output_language") return uiT(locale, "tool.prefLabel.output_language");
      if (key === "timezone") return uiT(locale, "tool.prefLabel.timezone");
      if (key === "user_context") return uiT(locale, "tool.prefLabel.user_context");
      if (key === "positive_feedback") return uiT(locale, "tool.prefLabel.positive_feedback");
      if (key === "negative_feedback") return uiT(locale, "tool.prefLabel.negative_feedback");
      if (key === "auto_vision_for_image_only") return uiT(locale, "tool.prefLabel.auto_vision_for_image_only");
      if (key === "max_tags_per_email") return uiT(locale, "tool.prefLabel.max_tags_per_email");
      if (key === "event_chain_mode") return uiT(locale, "tool.prefLabel.event_chain_mode");
      if (key === "included_folder_types") return uiT(locale, "tool.prefLabel.included_folder_types");
      if (key === "blocked_senders") return uiT(locale, "tool.prefLabel.blocked_senders");
      return key;
    }
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
          <p className="text-[var(--ci-text-secondary)]">{proposal.rationale}</p>
        ) : null}
        <ul className="list-disc pl-4">
          {changes.map((change, index) => (
            <li key={`pref_${index}`} className="truncate">
              <span className="font-medium">{labelOf(textOf(change["key"]))}</span>
              {` · ${textOf(change["before"])} → ${textOf(change["after"])}`}
            </li>
          ))}
        </ul>
        <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.preferenceUndoHint")}</span>
      </div>
    );
  }
  function ruleNamesSuffix(diff: Record<string, unknown>): string {
    const parts: string[] = [];
    for (const [key, label] of [["rulesAdded", "+"], ["rulesRemoved", "-"], ["rulesModified", "~"]] as Array<[string, string]>) {
      const names = listOf(diff[key]).filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
      if (names.length > 0) parts.push(label + names.join(", "));
    }
    return parts.length > 0 ? " · " + parts.join(" · ") : "";
  }
  function globalKeysSuffix(diff: Record<string, unknown>): string {
    const keys = listOf(diff["globalPrefsChangedKeys"]).filter((entry): entry is string => typeof entry === "string" && entry.trim().length > 0);
    return keys.length > 0 ? " · " + keys.join(", ") : "";
  }
  function renderMaintenanceBody(): JSX.Element {
    const action = textOf(payload["action"]);
    const samples = listOf(payload["sampleSubjects"]).map(recordOf);
    const actionLabel: UiKey = action === "remove_blocked_reimport" ? "tool.maintenanceAction.remove_blocked_reimport"
      : action === "clear_all_blocked_reimport" ? "tool.maintenanceAction.clear_all_blocked_reimport"
        : action === "set_checkpoint_pinned" ? "tool.maintenanceAction.set_checkpoint_pinned"
          : action === "delete_briefings" ? "tool.maintenanceAction.delete_briefings"
            : "tool.maintenanceAction.restore_checkpoint";
    const diff = recordOf(payload["diffPreview"]);
    const prompts = recordOf(diff["prompts"]);
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span className="font-medium">{uiT(locale, actionLabel)}</span>
        {action === "remove_blocked_reimport" || action === "clear_all_blocked_reimport" ? (
          <>
            <span className="text-[var(--ci-danger-text)]">{uiT(locale, "tool.maintenanceBlockedCount", { count: numberOf(payload["tombstoneCount"]) })}</span>
            {samples.length > 0 ? (
              <ul className="list-disc pl-4">
                {samples.slice(0, 5).map((sample, index) => (
                  <li key={`mtn_sample_${index}`} className="truncate">{textOf(sample["subject"], uiT(locale, "inbox.unmatched"))}</li>
                ))}
              </ul>
            ) : null}
            <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.maintenanceBlockedHint")}</span>
          </>
        ) : null}
        {action === "delete_briefings" ? (
          <>
            <span className="text-[var(--ci-danger-text)]">{uiT(locale, "tool.maintenanceBriefingCounts", { remove: numberOf(payload["reportCount"]), keep: numberOf(payload["keptCount"]) })}</span>
            {listOf(payload["sampleBriefings"]).length > 0 ? (
              <ul className="list-disc pl-4">
                {listOf(payload["sampleBriefings"]).map(recordOf).slice(0, 5).map((sample, index) => (
                  <li key={`mtn_brief_${index}`} className="truncate">
                    {new Date(numberOf(sample["createdAt"])).toLocaleString()} · {textOf(sample["headline"], uiT(locale, "inbox.unmatched"))}
                  </li>
                ))}
              </ul>
            ) : null}
            <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.maintenanceBriefingHint")}</span>
          </>
        ) : null}
        {action === "set_checkpoint_pinned" ? (
          <>
            <span>{uiT(locale, "tool.maintenanceCheckpointNote", { note: textOf(payload["checkpointNote"]) })}</span>
            <span className="text-[var(--ci-text-muted)]">{new Date(numberOf(payload["checkpointCreatedAt"])).toLocaleString()}</span>
            <span>{uiT(locale, payload["pinned"] === true ? "tool.maintenancePinOn" : "tool.maintenancePinOff")}</span>
          </>
        ) : null}
        {action === "restore_checkpoint" ? (
          <div className="flex flex-col gap-1">
            <span>{uiT(locale, "tool.maintenanceCheckpointNote", { note: textOf(payload["checkpointNote"]) })}</span>
            <div className="rounded border border-[var(--ci-border-default)] p-1.5">
              <span className="font-medium">{uiT(locale, "tool.maintenanceDiffTitle")}</span>
              <ul className="mt-1 list-disc pl-4">
                {(["stage1_screening", "stage2_extraction", "stage3_briefing"] as PromptStageId[]).map((stage) => {
                  const summary = recordOf(prompts[stage]);
                  return (
                    <li key={`mtn_stage_${stage}`} className="truncate">
                      {uiT(locale, STAGE_LABEL_KEYS[stage])} · {uiT(locale, "tool.promptDiffSummary", { added: numberOf(summary["addedLines"]), removed: numberOf(summary["removedLines"]) })}
                    </li>
                  );
                })}
                <li>{uiT(locale, "tool.maintenanceDiffBootstrap", { changed: diff["bootstrapPromptChanged"] === true ? "✓" : "—" })}</li>
                <li>{uiT(locale, "tool.maintenanceDiffRules", {
                  added: listOf(diff["rulesAdded"]).length,
                  removed: listOf(diff["rulesRemoved"]).length,
                  modified: listOf(diff["rulesModified"]).length,
                })}{ruleNamesSuffix(diff)}</li>
                <li>{uiT(locale, "tool.maintenanceDiffGlobal", { count: listOf(diff["globalPrefsChangedKeys"]).length })}{globalKeysSuffix(diff)}</li>
                <li>{uiT(locale, "tool.maintenanceDiffMemories", { before: numberOf(diff["memoriesCountBefore"]), after: numberOf(diff["memoriesCountTarget"]) })}</li>
                <li>{uiT(locale, "tool.maintenanceDiffProjects", { before: numberOf(diff["projectsCountBefore"]), after: numberOf(diff["projectsCountTarget"]) })}</li>
                <li>{uiT(locale, "tool.maintenanceDiffDates", { changed: diff["accountDatesChanged"] === true ? "✓" : "—" })}</li>
              </ul>
            </div>
            <span className="text-[var(--ci-text-secondary)]">{uiT(locale, "tool.maintenanceRestoreHint")}</span>
          </div>
        ) : null}
      </div>
    );
  }
  function renderBody(): JSX.Element {
    if (isEmailGovernance) return renderEmailGovernanceBody();
    if (isProjectManage) return renderProjectManageBody();
    if (isPreferences) return renderPreferencesBody();
    if (isMaintenance) return renderMaintenanceBody();
    if (isLockedEdits) return renderLockedEditsBody();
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
  const isHighRisk = (isProjectManage && payload["highRisk"] === true)
    || (isMaintenance && textOf(payload["action"]) === "clear_all_blocked_reimport");
  const confirmDisabled = isApplying
    || (isEmailGovernance && listOf(payload["operations"]).length === 0)
    || (isProjectManage && listOf(payload["operations"]).length === 0)
    || (isPreferences && listOf(payload["changes"]).length === 0)
    || (isMaintenance && textOf(payload["action"]).length === 0)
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
        {proposal.dependsOnProposalId !== undefined && pending ? (
          <p className="mt-1 text-[10px] text-[var(--ci-warn-text)]">{uiT(locale, "tool.lockedEditsBlockedHint")}</p>
        ) : null}
        {statusText !== null ? <p className="mt-1 text-[10px] text-[var(--ci-text-secondary)]">{statusText}</p> : null}
      </div>
      {pending ? (
        <div className="flex items-center gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          <button type="button" className={isCleanup || isHighRisk ? DANGER : PRIMARY}
            disabled={confirmDisabled}
            onClick={() => void confirm()}>
            {isCleanup && isApplying ? uiT(locale, "tool.cleanupInFlight") : isCleanup ? uiT(locale, "tool.cleanupConfirm") : uiT(locale, "tool.confirmApply")}
          </button>
          <button type="button" className={BUTTON} onClick={dismiss} disabled={isApplying}>
            {uiT(locale, "tool.dismiss")}
          </button>
        </div>
      ) : null}
      {proposal.status === "applied" ? (
        <div className="flex flex-wrap items-center gap-1 border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          {jobState.running ? (
            <button type="button" className={DANGER} onClick={() => stopActiveJob()}>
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