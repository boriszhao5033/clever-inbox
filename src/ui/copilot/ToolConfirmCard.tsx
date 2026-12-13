import { useState } from "react";
import { defaultStageLabel, isCanonicalEventStage, uiT } from "../../index";
import type { LocaleCode, PromptStageId, UiKey } from "../../index";
import { stopActiveJob, useJobState } from "../services/runtime";
import type { StateChangingTool, ToolProposal } from "../state/chatStore";
import { getUiSnapshot, uiActions } from "../state/uiStore";
import {
  applyProposal, applyToolProposal, dismissToolProposal, estimateProposalAffectedCount, LARGE_BATCH_WARNING_THRESHOLD,
  rerunSelectedEmailAfterPromptUpdate, undoToolProposal,
} from "./copilotApply";
import { RulePatchScopeSection } from "./RulePatchScopeSection";
import { readLockedEditReviewRows } from "./LockedEditsReviewModal";
import { openLockedEditsInNewTab, openLockedEditsReview } from "./lockedEditsReviewBus";
import type { RulePatchRerunSelection } from "./RulePatchScopeSection";
import { chatActions } from "../state/chatStore";
import { useProjectState } from "../state/projectStore";
import { useWorkspaceLiveData } from "../state/workspaceLiveStore";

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
  failed: "tool.badgeFailed",
};
const STATUS_CLASS: Record<ToolProposal["status"], string> = {
  pending: "border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] text-[var(--ci-warn-text)]  text-[var(--ci-warn-text)]",
  applied: "border-[var(--ci-success-border)] bg-[var(--ci-success-bg)] text-[var(--ci-success-text)]  ",
  undone: "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]",
  dismissed: "border-[var(--ci-border-default)] text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]",
  failed: "border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] text-[var(--ci-danger-text)]",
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
function uniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const output: string[] = [];
  for (const value of values) {
    const trimmed = value.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) continue;
    seen.add(trimmed);
    output.push(trimmed);
  }
  return output;
}
function Spinner(): JSX.Element {
  return (
    <svg className="animate-spin" width="12" height="12" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeWidth="3" strokeLinecap="round" />
    </svg>
  );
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
  const [isUndoing, setIsUndoing] = useState(false);
  const [batchProgress, setBatchProgress] = useState<{ done: number; total: number } | null>(null);
  const [showLargeDetails, setShowLargeDetails] = useState(false);
  const [rerunStatus, setRerunStatus] = useState<"idle" | "running" | "done" | "error" | "missing">("idle");
  const jobState = useJobState();
  const liveProjects = useProjectState();
  const workspace = useWorkspaceLiveData();
  const chainTitleById = new Map((workspace?.eventChains ?? []).map((chain) => [chain.id, chain.title] as const));
  const ruleNameById = new Map((workspace?.config?.rules ?? []).map((rule) => [rule.id, rule.name] as const));
  const projectNameById = new Map(liveProjects.map((project) => [project.id, project.name] as const));
  const emailSubjectById = new Map((workspace?.emails ?? []).map((email) => [email.id, email.subject] as const));
  const accountNameById = new Map<string, string>();
  for (const email of workspace?.emails ?? []) {
    if (!accountNameById.has(email.accountId)) accountNameById.set(email.accountId, email.accountName);
  }
  const estimatedAffectedCount = estimateProposalAffectedCount(proposal);
  const largeBatch = estimatedAffectedCount >= LARGE_BATCH_WARNING_THRESHOLD;
  const pending = proposal.status === "pending";
  const failure = proposal.errorDiagnostic;
  const failed = proposal.status === "failed" || failure !== undefined;
  const failureStatusAllowsSettings = failure?.status === 400 || failure?.status === 401 || failure?.status === 402 || failure?.status === 403 || failure?.status === 404;
  const showFailureSettings = failure?.canOpenSettings === true || failureStatusAllowsSettings;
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
    if (isApplying || isUndoing) return;
    if (onConfirm !== undefined) { onConfirm(selected, rerun ?? undefined); return; }
    setIsApplying(true);
    setBatchProgress(null);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      await applyProposal(proposal, locale, {
        ...(sessionId !== undefined ? { sessionId } : {}),
        ...(turnId !== undefined ? { turnId } : {}),
        selectedOpIndices: selected,
        ...(rerun !== null ? { rerun } : {}),
        onProgress: (done: number, total: number) => setBatchProgress({ done, total }),
      });
    } finally {
      setIsApplying(false);
      setBatchProgress(null);
    }
  }
  async function undo(): Promise<void> {
    if (isUndoing || isApplying) return;
    if (onUndo !== undefined) { onUndo(); return; }
    if (sessionId === undefined || turnId === undefined) return;
    setIsUndoing(true);
    setBatchProgress(null);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      await undoToolProposal(sessionId, turnId, proposal.id, { onProgress: (done, total) => setBatchProgress({ done, total }), locale });
    } finally {
      setIsUndoing(false);
      setBatchProgress(null);
    }
  }
  function dismiss(): void {
    if (onDismiss !== undefined) { onDismiss(); return; }
    if (sessionId !== undefined && turnId !== undefined) dismissToolProposal(sessionId, turnId, proposal.id);
  }
  async function retryFailed(): Promise<void> {
    if (sessionId === undefined || turnId === undefined || isApplying || isUndoing) return;
    chatActions.clearProposalError(sessionId, turnId, proposal.id);
    if (proposal.failedPhase === "undo") {
      await undo();
      return;
    }
    setIsApplying(true);
    setBatchProgress(null);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    try {
      await applyToolProposal(sessionId, turnId, proposal.id, selected, rerun ?? undefined, locale, {
        onProgress: (done: number, total: number) => setBatchProgress({ done, total }),
      });
    } finally {
      setIsApplying(false);
      setBatchProgress(null);
    }
  }
  function cancelFailed(): void {
    if (sessionId === undefined || turnId === undefined) return;
    chatActions.clearProposalError(sessionId, turnId, proposal.id);
    dismissToolProposal(sessionId, turnId, proposal.id);
  }
  function affectedDetailItems(): string[] {
    const items: string[] = [];
    if (isEmailGovernance) {
      for (const entry of listOf(payload["acknowledgedPreview"]).map(recordOf)) items.push(textOf(entry["title"]));
      for (const entry of listOf(payload["keptPreview"]).map(recordOf)) items.push(textOf(entry["title"]));
    } else if (isEventChainUpdate) {
      for (const operation of listOf(payload["operations"]).map(recordOf)) {
        const action = textOf(operation["action"]);
        if (action === "merge_chains") items.push(textOf(operation["targetChainTitle"]));
        else if (action === "delete_chains") {
          for (const entry of listOf(operation["targetChainsPreview"]).map(recordOf)) items.push(textOf(entry["title"]));
        } else if (action === "batch_remove_nodes") {
          for (const title of listOf(operation["nodeTitles"])) if (typeof title === "string") items.push(title);
        } else {
          items.push(textOf(operation["chainTitle"]) || textOf(operation["beforeTitle"]) || textOf(operation["title"]) || textOf(operation["newTitle"]));
        }
      }
    } else if (isLockedEdits) {
      for (const row of readLockedEditReviewRows(proposal)) items.push(`${row.targetTitle} · ${row.fieldLabel}`);
    } else if (isCleanup || isDataRepair) {
      for (const entry of listOf(payload["sampleSubjects"]).map(recordOf)) items.push(textOf(entry["subject"]));
      for (const id of listOf(payload["snapshotEmailIds"])) {
        if (typeof id !== "string") continue;
        const subject = emailSubjectById.get(id);
        if (subject !== undefined) items.push(subject);
      }
    } else if (isMaintenance) {
      for (const entry of listOf(payload["sampleBriefings"]).map(recordOf)) items.push(textOf(entry["headline"]));
      for (const entry of listOf(payload["sampleSubjects"]).map(recordOf)) items.push(textOf(entry["subject"]));
    } else if (isProjectManage) {
      for (const operation of listOf(payload["operations"]).map(recordOf)) {
        const projectId = textOf(operation["projectId"]);
        items.push(textOf(operation["name"]) || projectNameById.get(projectId) || textOf(operation["beforeName"]));
      }
    } else if (proposal.tool === "organize_project_table") {
      for (const entry of listOf(payload["columns"]).map(recordOf)) items.push(textOf(entry["label"]));
    }
    return uniqueStrings(items.filter((entry) => entry.length > 0)).slice(0, 300);
  }
  function renderLargeBatchBanner(): JSX.Element | null {
    if (!largeBatch) return null;
    const details = affectedDetailItems();
    return (
      <div data-testid="large-batch-warning-banner" className="mb-1 border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1.5 text-[11px] leading-4 text-[var(--ci-warn-text)]">
        <div className="flex flex-wrap items-center justify-between gap-1">
          <span className="min-w-0">{uiT(locale, "tool.largeBatchWarning", { count: estimatedAffectedCount })}</span>
          <button type="button" data-testid="large-batch-details-toggle" className={BUTTON} onClick={() => setShowLargeDetails((value) => !value)}>
            {uiT(locale, showLargeDetails ? "tool.largeBatchDetailsHide" : "tool.largeBatchDetailsShow", { count: estimatedAffectedCount })}
          </button>
        </div>
        {showLargeDetails && details.length > 0 ? (
          <ul className="mt-1 max-h-48 overflow-y-auto ci-scroll list-disc pl-4">
            {details.map((entry, index) => <li key={`lb_${index}`} className="truncate">{entry}</li>)}
          </ul>
        ) : null}
      </div>
    );
  }
  function freeOrProjectLocation(projectIdRaw: unknown, projectNameRaw?: unknown): string {
    const name = projectsName(projectIdRaw, projectNameRaw);
    return name.length > 0 ? uiT(locale, "tool.locationProject", { name }) : uiT(locale, "tool.locationFreeChain");
  }
  function projectsName(projectIdRaw: unknown, projectNameRaw?: unknown): string {
    const direct = textOf(projectNameRaw);
    if (direct.length > 0) return direct;
    const id = textOf(projectIdRaw);
    if (id.length === 0) return "";
    return projectNameById.get(id) ?? "";
  }
  function chainLabel(projectIdRaw: unknown, projectNameRaw?: unknown): string {
    const direct = textOf(projectNameRaw);
    if (direct.length > 0) return direct;
    const id = textOf(projectIdRaw);
    if (id.length === 0) return "";
    return chainTitleById.get(id) ?? "";
  }
  function memoryScopeText(): string {
    const scope = textOf(payload["scope"]);
    const fallback = textOf(payload["scopeDisplayLabel"]);
    if (scope.startsWith("project:")) {
      const id = scope.slice("project:".length);
      const resolved = projectNameById.get(id) ?? (fallback.startsWith("project:") ? "" : fallback);
      return uiT(locale, "memory.scopeProject", { name: resolved.length > 0 ? resolved : uiT(locale, "tool.memoryScopeUnknownProject") });
    }
    if (scope.startsWith("rule:")) {
      const id = scope.slice("rule:".length);
      const resolved = ruleNameById.get(id) ?? (fallback.startsWith("rule:") ? "" : fallback);
      return uiT(locale, "memory.scopeRule", { name: resolved.length > 0 ? resolved : uiT(locale, "tool.memoryScopeUnknownRule") });
    }
    if (scope === "chat_only") return uiT(locale, "memory.scopeChatOnly");
    return uiT(locale, "tool.memoryScopeGlobal");
  }
  function switchRadarScope(scope: "displayed" | "all_unacknowledged"): void {
    if (sessionId === undefined || turnId === undefined) return;
    if (proposal.status !== "pending") return;
    const plan = recordOf(payload[scope === "all_unacknowledged" ? "allUnacknowledgedScopePlan" : "displayedScopePlan"]);
    if (Object.keys(plan).length === 0) return;
    const ackEntries = listOf(plan["acknowledge"]).map(recordOf);
    const keepEntries = listOf(plan["keep"]).map(recordOf);
    const toPreview = (entry: Record<string, unknown>): { itemId: string; emailId: string; title: string } => ({
      itemId: textOf(entry["itemId"]), emailId: textOf(entry["emailId"]), title: textOf(entry["title"]),
    });
    const ackPreview = ackEntries.map(toPreview);
    const keepPreview = keepEntries.map(toPreview);
    const planEmailIds = listOf(plan["acknowledgeEmailIds"]).map((entry) => textOf(entry)).filter((id) => id.length > 0);
    const planItemIds = listOf(plan["acknowledgeItemIds"]).map((entry) => textOf(entry)).filter((id) => id.length > 0);
    const emailIds = planEmailIds.length > 0 ? uniqueStrings(planEmailIds) : uniqueStrings(ackPreview.map((entry) => entry.emailId));
    const itemIds = planItemIds.length > 0 ? uniqueStrings(planItemIds) : uniqueStrings(ackPreview.map((entry) => entry.itemId));
    const acknowledgeCount = numberOf(plan["acknowledgeCount"]) || ackPreview.length;
    const currentOps = listOf(payload["operations"]).map(recordOf);
    const radarIndex = currentOps.findIndex((operation) => textOf(operation["action"]) === "acknowledge_radar");
    if (radarIndex < 0) return;
    const nextOps = currentOps.map((operation, index) => index === radarIndex ? {
      ...operation,
      emailIds,
      itemIds,
      acknowledgedPreview: ackPreview,
      keptPreview: keepPreview,
      targetRadarKeys: uniqueStrings([...emailIds, ...itemIds]),
      radarScope: scope,
      radarReminderCount: acknowledgeCount,
    } : operation);
    const allEmailIds = new Set<string>();
    const allItemIds = new Set<string>();
    for (const operation of nextOps) {
      for (const id of listOf(operation["emailIds"])) allEmailIds.add(textOf(id));
      for (const id of listOf(operation["itemIds"])) allItemIds.add(textOf(id));
    }
    chatActions.updateProposal(sessionId, turnId, proposal.id, {
      payload: {
        ...payload,
        operations: nextOps,
        radarScope: scope,
        emailCount: allEmailIds.size,
        itemCount: allItemIds.size,
        acknowledgedPreview: ackPreview,
        keptPreview: keepPreview,
        targetRadarKeys: uniqueStrings([...emailIds, ...itemIds]),
      },
    });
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
        {proposal.accountId !== undefined && proposal.accountId !== null && proposal.accountId.length > 0 ? (
          <span className="text-[var(--ci-text-muted)]">{uiT(locale, "tool.dataRepairAccountScope", { name: textOf(payload["accountDisplayName"]) || (proposal.accountId !== undefined && proposal.accountId !== null ? accountNameById.get(proposal.accountId) : undefined) || uiT(locale, "tool.accountUnknown") })}</span>
        ) : null}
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
            {listOf(payload["accountMinDateDiffs"]).length > 0 ? (
              <ul className="pl-4 text-[var(--ci-text-muted)]">
                {listOf(payload["accountMinDateDiffs"]).map(recordOf).map((diff, index) => {
                  const accountId = textOf(diff["accountId"]);
                  const name = textOf(diff["accountName"]) || accountNameById.get(accountId) || uiT(locale, "tool.accountUnknown");
                  const before = textOf(diff["before"]);
                  const after = textOf(diff["after"]);
                  return (
                    <li key={`repair_diff_${index}`} className="truncate">
                      {uiT(locale, "tool.dataRepairAccountDates", {
                        name,
                        before: before.length > 0 ? before : uiT(locale, "tool.dataRepairDateUnset"),
                        after,
                      })}
                    </li>
                  );
                })}
              </ul>
            ) : proposal.accountMinDates !== undefined && Object.keys(proposal.accountMinDates).length > 0 ? (
              <ul className="pl-4 text-[var(--ci-text-muted)]">
                {Object.entries(proposal.accountMinDates).map(([accountId, isoDate]) => (
                  <li key={`repair_date_${accountId}`} className="truncate">
                    {uiT(locale, "tool.dataRepairAccountDates", {
                      name: accountNameById.get(accountId) ?? uiT(locale, "tool.accountUnknown"),
                      before: uiT(locale, "tool.dataRepairDateUnset"),
                      after: isoDate,
                    })}
                  </li>
                ))}
              </ul>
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
    const freeChain = uiT(locale, "tool.locationFreeChain");
    const locationOf = (operation: Record<string, unknown>): string => {
      const name = projectsName(operation["projectId"], operation["projectName"]);
      return name.length > 0 ? uiT(locale, "tool.locationProject", { name }) : freeChain;
    };
    const beforeLocationOf = (operation: Record<string, unknown>): string => {
      const before = textOf(operation["beforeProjectName"]);
      return before.length > 0 ? uiT(locale, "tool.locationProject", { name: before }) : freeChain;
    };
    const locationDetailOf = (operation: Record<string, unknown>): string => {
      const name = projectsName(operation["projectId"], operation["projectName"]);
      return name.length > 0 ? uiT(locale, "tool.locationProjectLabel", { name }) : uiT(locale, "tool.locationFreeChainLabel");
    };
    const chainOf = (operation: Record<string, unknown>): string => {
      const direct = textOf(operation["chainTitle"]) || textOf(operation["beforeTitle"]) || textOf(operation["targetChainTitle"]);
      if (direct.length > 0) return direct;
      for (const rawId of [operation["chainId"], operation["sourceChainId"]]) {
        const id = textOf(rawId);
        if (id.length === 0) continue;
        const title = chainTitleById.get(id);
        if (title !== undefined) return title;
      }
      return "";
    };
    const stageText = (rawStage: unknown, rawLabel: unknown): string => {
      const stage = textOf(rawStage);
      const label = textOf(rawLabel);
      if (isCanonicalEventStage(stage)) return label.length > 0 ? `${defaultStageLabel(stage, locale)} · ${label}` : defaultStageLabel(stage, locale);
      return label.length > 0 ? label : stage;
    };
    function renderLine(operation: Record<string, unknown>, index: number): JSX.Element {
      const action = textOf(operation["action"]);
      const labelKey = EVENT_CHAIN_ACTION_KEYS[action] ?? "tool.eventChainTitle";
      const segments: string[] = [];
      const detail: string[] = [];
      if (action === "create_chain") {
        segments.push(textOf(operation["title"]) || textOf(operation["newTitle"]));
        detail.push(locationDetailOf(operation));
      } else if (action === "add_standalone_event") {
        const chain = chainOf(operation);
        if (chain.length > 0) segments.push(chain);
        const nodeTitle = textOf(operation["title"]);
        if (nodeTitle.length > 0) segments.push(nodeTitle);
        detail.push(locationDetailOf(operation));
      } else if (action === "split_chain") {
        const before = textOf(operation["beforeTitle"]);
        const after = textOf(operation["afterTitle"]) || textOf(operation["newTitle"]) || textOf(operation["title"]);
        segments.push(`${before} ➔ ${after}`);
        detail.push(locationDetailOf(operation));
      } else if (action === "move_and_reorder") {
        const title = chainOf(operation);
        segments.push(`${title} · ${beforeLocationOf(operation)} ➔ ${locationOf(operation)}`);
      } else if (action === "merge_chains") {
        const sources = listOf(operation["sourceChainTitles"]).filter((entry): entry is string => typeof entry === "string");
        segments.push(uiT(locale, "tool.mergeChainsLine", { sources: sources.join(" / "), target: textOf(operation["targetChainTitle"]) }));
      } else if (action === "rename_chain") {
        const before = textOf(operation["beforeTitle"]) || chainOf(operation);
        const after = textOf(operation["title"]) || textOf(operation["newTitle"]) || textOf(operation["chainTitle"]);
        segments.push(`${before} ➔ ${after}`);
      } else if (action === "update_chain_status") {
        const chain = chainOf(operation);
        if (chain.length > 0) segments.push(chain);
        const before = stageText(operation["beforeStage"], operation["beforeStatusLabel"]);
        const after = stageText(operation["canonicalStage"], operation["statusLabel"]);
        if (before.length > 0 || after.length > 0) detail.push(`${before.length > 0 ? before : "-"} ➔ ${after.length > 0 ? after : "-"}`);
      } else if (action === "set_chain_mode") {
        const beforeMode = textOf(operation["beforeMode"]);
        const afterMode = textOf(operation["mode"]);
        const modeLabel = (mode: string): string => uiT(locale, mode === "update_only" ? "chains.modeUpdateOnly" : "chains.modeAuto");
        segments.push(uiT(locale, "tool.chainModeChange", { before: beforeMode.length > 0 ? modeLabel(beforeMode) : "-", after: modeLabel(afterMode) }));
      } else if (action === "archive_chain") {
        const chain = chainOf(operation);
        if (chain.length > 0) segments.push(chain);
        const beforeArchived = operation["beforeArchived"] === true;
        const afterArchived = operation["archived"] !== false;
        segments.push(`${uiT(locale, beforeArchived ? "tool.chainArchivedState" : "tool.chainNotArchivedState")} ➔ ${uiT(locale, afterArchived ? "tool.chainArchivedState" : "tool.chainNotArchivedState")}`);
      } else if (action === "bind_emails" || action === "unbind_emails") {
        const chain = chainOf(operation);
        if (chain.length > 0) segments.push(chain);
        const beforeCount = numberOf(operation["beforeBoundCount"]);
        const afterCount = numberOf(operation["afterBoundCount"]);
        const delta = numberOf(operation["deltaCount"]);
        segments.push(uiT(locale, "tool.chainBoundCount", { before: beforeCount, after: afterCount, delta: delta > 0 ? `+${delta}` : String(delta) }));
        const subjects = listOf(operation["emailSubjects"]).filter((entry): entry is string => typeof entry === "string");
        if (subjects.length > 0) detail.push(subjects.join(" / "));
      } else if (action === "clean_junk_chains") {
        segments.push(uiT(locale, "tool.cleanJunkCount", { count: numberOf(operation["junkCount"]) }));
        const titles = listOf(operation["junkTitles"]).filter((entry): entry is string => typeof entry === "string");
        if (titles.length > 0) detail.push(uiT(locale, "tool.cleanJunkTitles", { titles: titles.join(" / ") }));
      } else if (action === "update_project_status") {
        const name = projectsName(operation["projectId"], operation["projectName"]);
        if (name.length > 0) segments.push(name);
        const before = textOf(operation["beforeStatusLabel"]);
        const after = stageText(operation["canonicalStage"], operation["statusLabel"]);
        if (before.length > 0 || after.length > 0) detail.push(`${before.length > 0 ? before : "-"} ➔ ${after.length > 0 ? after : "-"}`);
      } else if (action === "update_event_node") {
        const chain = chainOf(operation);
        const node = textOf(operation["nodeTitle"]) || textOf(operation["beforeTitle"]);
        const after = textOf(operation["afterTitle"]) || textOf(operation["title"]) || node;
        segments.push([chain, `${node} ➔ ${after}`].filter((part) => part.length > 0).join(" · "));
      } else if (action === "delete_event_node") {
        const chain = chainOf(operation);
        const node = textOf(operation["nodeTitle"]) || textOf(operation["beforeTitle"]);
        segments.push([chain, node].filter((part) => part.length > 0).join(" · "));
      } else if (action === "batch_remove_nodes") {
        const chain = chainOf(operation);
        const titles = listOf(operation["nodeTitles"]).filter((entry): entry is string => typeof entry === "string");
        segments.push(uiT(locale, "tool.batchRemoveNodesLine", { chain, nodes: titles.join(" / ") }));
      } else if (action === "delete_chains") {
        const preview = listOf(operation["targetChainsPreview"]).map(recordOf);
        const names = preview.slice(0, 6).map((entry) => uiT(locale, "tool.deleteChainNodeCount", { title: textOf(entry["title"]), count: numberOf(entry["nodeCount"]) })).join(", ");
        segments.push(uiT(locale, "tool.deleteChainsPreview", { count: preview.length, names }));
      } else {
        const chain = chainOf(operation);
        if (chain.length > 0) segments.push(chain);
      }
      const stage = textOf(operation["canonicalStage"]);
      const stageLabel = isCanonicalEventStage(stage) ? defaultStageLabel(stage, locale) : "";
      return (
        <li key={`ec_${index}`}>
          <span className="font-medium">{uiT(locale, labelKey)}</span>
          {segments.filter((part) => part.length > 0).map((segment, segIndex) => <span key={`ecseg_${index}_${segIndex}`}> · {segment}</span>)}
          {stageLabel.length > 0 && action !== "update_chain_status" ? <span> · {uiT(locale, "tool.eventChainStage", { stage: stageLabel })}</span> : null}
          {detail.length > 0 ? <span className="block pl-2 text-[var(--ci-text-secondary)]">{detail.join(" · ")}</span> : null}
        </li>
      );
    }
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        {proposal.rationale !== undefined && proposal.rationale.length > 0 ? (
          <p className="text-[var(--ci-text-secondary)]">{proposal.rationale}</p>
        ) : null}
        <span className="font-medium">{uiT(locale, "tool.eventChainOps", { count: operations.length })}</span>
        <ul className="list-disc pl-4">
          {operations.map((operation, index) => renderLine(operation, index))}
        </ul>
      </div>
    );
  }  function renderLockedEditsBody(): JSX.Element {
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
              <span className="font-medium">{row.targetTitle}</span>
              {` · ${row.fieldLabel}：${row.beforeValue} ➔ ${row.afterValue}`}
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
        {textOf(payload["radarScope"]).length > 0 ? (() => {
          const scope = textOf(payload["radarScope"]);
          const displayedPlan = recordOf(payload["displayedScopePlan"]);
          const allPlan = recordOf(payload["allUnacknowledgedScopePlan"]);
          const hasPlans = Object.keys(displayedPlan).length > 0 && Object.keys(allPlan).length > 0;
          const displayedCount = numberOf(displayedPlan["acknowledgeCount"]);
          const allCount = numberOf(allPlan["acknowledgeCount"]);
          const showingAll = scope === "all_unacknowledged";
          return (
            <div className="flex flex-wrap items-center gap-1">
              <span className="font-medium text-[var(--ci-text-primary)]">
                {showingAll ? uiT(locale, "tool.radarScopeAll", { count: allCount }) : uiT(locale, "tool.radarScopeDisplayed", { count: displayedCount })}
              </span>
              {pending && hasPlans && displayedCount !== allCount ? (
                <button type="button" data-testid="radar-scope-toggle-btn" className={BUTTON} onClick={() => switchRadarScope(showingAll ? "displayed" : "all_unacknowledged")}>
                  {showingAll
                    ? uiT(locale, "tool.radarScopeSwitchToDisplayed", { count: displayedCount })
                    : uiT(locale, "tool.radarScopeSwitchToAll", { count: allCount })}
                </button>
              ) : null}
            </div>
          );
        })() : null}
        <ul className="list-disc pl-4">
          {operations.map((operation, index) => {
            const action = textOf(operation["action"]);
            const labelKey: UiKey = action === "set_ignored" ? "tool.governanceAction.set_ignored" : "tool.governanceAction.acknowledge_radar";
            const direct = action === "set_ignored"
              ? uiT(locale, operation["ignored"] === false ? "tool.governanceRestore" : "tool.governanceIgnore", { count: listOf(operation["emailIds"]).length })
              : uiT(locale, operation["acknowledged"] === false ? "tool.governanceRestoreRadar" : "tool.governanceAcknowledgeRadar", {
                count: numberOf(operation["radarReminderCount"]) || Math.max(listOf(operation["emailIds"]).length, listOf(operation["itemIds"]).length),
              });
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
    const projectNameOf = (operation: Record<string, unknown>): string => {
      const id = textOf(operation["projectId"]);
      return textOf(operation["name"]) || textOf(operation["beforeName"]) || projectNameById.get(id) || "";
    };
    const ruleNamesOf = (operation: Record<string, unknown>): string[] => {
      const direct = listOf(operation["linkedRuleNames"]).filter((entry): entry is string => typeof entry === "string");
      if (direct.length > 0) return direct;
      const ids = listOf(operation["linkedRuleIds"]).filter((entry): entry is string => typeof entry === "string");
      return ids.map((id) => ruleNameById.get(id) ?? id);
    };
    const beforeRuleNamesOf = (operation: Record<string, unknown>): string[] => {
      const direct = listOf(operation["beforeLinkedRuleNames"]).filter((entry): entry is string => typeof entry === "string");
      if (direct.length > 0) return direct;
      const ids = listOf(operation["beforeLinkedRuleIds"]).filter((entry): entry is string => typeof entry === "string");
      return ids.map((id) => ruleNameById.get(id) ?? id);
    };
    const subjectNamesOf = (operation: Record<string, unknown>, key: string): string => {
      const entries = listOf(operation[key]).map(recordOf);
      return entries.slice(0, 5).map((entry) => textOf(entry["subject"]) || emailSubjectById.get(textOf(entry["id"])) || "").filter((entry) => entry.length > 0).join(", ");
    };
    function detailLine(operation: Record<string, unknown>): string[] {
      const action = textOf(operation["action"]);
      const lines: string[] = [];
      if (action === "update_project") {
        const pushChange = (labelKey: UiKey, before: string, after: string): void => {
          if (before === after) return;
          lines.push(`${uiT(locale, labelKey)}：${before.length > 0 ? before : "-"} ➔ ${after.length > 0 ? after : "-"}`);
        };
        const name = textOf(operation["name"]);
        const beforeName = textOf(operation["beforeName"]);
        if (name.length > 0 && beforeName.length > 0 && name !== beforeName) lines.push(`${beforeName} ➔ ${name}`);
        if (operation["setName"] !== undefined) pushChange("tool.projectSetNameLabel", textOf(operation["beforeSetName"]), textOf(operation["setName"]));
        if (operation["description"] !== undefined) pushChange("tool.projectDescriptionLabel", textOf(operation["beforeDescription"]), textOf(operation["description"]));
        if (operation["keywordFilters"] !== undefined) {
          const beforeKeywords = listOf(operation["beforeKeywordFilters"]).filter((entry): entry is string => typeof entry === "string");
          const afterKeywords = listOf(operation["keywordFilters"]).filter((entry): entry is string => typeof entry === "string");
          pushChange("tool.projectKeywordsLabel", beforeKeywords.join(" / "), afterKeywords.join(" / "));
        }
        if (listOf(operation["linkedRuleIds"]).length > 0 || listOf(operation["beforeLinkedRuleIds"]).length > 0) {
          const beforeRules = beforeRuleNamesOf(operation);
          const afterRules = ruleNamesOf(operation);
          lines.push(`${uiT(locale, "tool.projectLinkedRules")}：${beforeRules.length > 0 ? beforeRules.join(" / ") : "-"} ➔ ${afterRules.length > 0 ? afterRules.join(" / ") : "-"}`);
        }
        if (operation["color"] !== undefined) pushChange("tool.projectColorLabel", textOf(operation["beforeColor"]), textOf(operation["color"]));
        const stageLabel = (value: unknown): string => {
          const raw = textOf(value);
          return isCanonicalEventStage(raw) ? defaultStageLabel(raw, locale) : raw;
        };
        if (operation["manualStage"] !== undefined) pushChange("tool.projectManualStageLabel", stageLabel(operation["beforeManualStage"]), stageLabel(operation["manualStage"]));
        if (operation["manualStatusLabel"] !== undefined) pushChange("tool.projectManualStatusLabel", textOf(operation["beforeManualStatusLabel"]), textOf(operation["manualStatusLabel"]));
      } else if (action === "create_project") {
        const rules = ruleNamesOf(operation);
        if (rules.length > 0) lines.push(`${uiT(locale, "tool.projectLinkedRules")}：${rules.join(" / ")}`);
      } else if (action === "set_project_ignored") {
        const current = liveProjects.find((project) => project.id === textOf(operation["projectId"]));
        const beforeIgnored = current?.isIgnored === true;
        const afterIgnored = operation["ignored"] !== false;
        const beforeText = uiT(locale, beforeIgnored ? "tool.projectIgnoredState" : "tool.projectVisibleState");
        const afterText = uiT(locale, afterIgnored ? "tool.projectIgnoredState" : "tool.projectVisibleState");
        lines.push(`${beforeText} ➔ ${afterText}`);
      } else if (action === "bind_or_exclude_emails") {
        const includeNames = subjectNamesOf(operation, "includeSubjects");
        const excludeNames = subjectNamesOf(operation, "excludeSubjects");
        if (includeNames.length > 0) lines.push(`${uiT(locale, "tool.projectBindInclude")}：${includeNames}`);
        if (excludeNames.length > 0) lines.push(`${uiT(locale, "tool.projectBindExclude")}：${excludeNames}`);
      }
      return lines;
    }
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
            const target = projectNameOf(operation);
            const detail = action === "bind_or_exclude_emails"
              ? uiT(locale, "tool.projectBindCounts", {
                include: listOf(operation["includeEmailIds"]).length,
                removeInclude: listOf(operation["removeIncludedEmailIds"]).length,
                exclude: listOf(operation["excludeEmailIds"]).length,
                removeExclude: listOf(operation["removeExcludedEmailIds"]).length,
              })
              : "";
            const secondary = detailLine(operation);
            return (
              <li key={`pm_${index}`} className={action === "delete_project" ? "text-[var(--ci-danger-text)]" : undefined}>
                <span className="font-medium">{uiT(locale, labelKey)}</span>
                {target.length > 0 ? ` · ${target}` : ""}
                {detail.length > 0 ? ` · ${detail}` : ""}
                {secondary.map((line, lineIndex) => <span key={`pmd_${index}_${lineIndex}`} className="block pl-2 text-[var(--ci-text-secondary)]">{line}</span>)}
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
  }  function renderPreferencesBody(): JSX.Element {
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
            <span className="text-[var(--ci-text-secondary)]">{uiT(locale, payload["pinned"] === true ? "tool.checkpointPinOnTransition" : "tool.checkpointPinOffTransition")}</span>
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
      const patchMode = textOf(payload["mode"]) === "patch_table";
      const projectId = textOf(payload["projectId"]);
      const currentProject = liveProjects.find((project) => project.id === projectId);
      const columnLabelOf = (key: string): string => currentProject?.columns.find((column) => column.key === key)?.label ?? key;
      const projectName = textOf(payload["projectName"]) || projectNameById.get(projectId) || "";
      if (patchMode) {
        const upsertColumns = listOf(payload["upsertColumns"]).map(recordOf);
        const deletedColumns = listOf(payload["deleteColumnKeys"]).filter((entry): entry is string => typeof entry === "string");
        const upsertRows = listOf(payload["upsertRows"]).map(recordOf);
        const updateCells = listOf(payload["updateCells"]).map(recordOf);
        const deleteRows = listOf(payload["deleteRowIds"]).filter((entry): entry is string => typeof entry === "string");
        const deleteColumnLabels = listOf(payload["deleteColumnLabels"]).filter((entry): entry is string => typeof entry === "string").map((label, index) => label.length > 0 ? label : columnLabelOf(deletedColumns[index] ?? ""));
        const deleteRowLabels = listOf(payload["deleteRowLabels"]).filter((entry): entry is string => typeof entry === "string");
        const emptyText = uiT(locale, "tool.projectTableEmptyValue");
        const skippedLocked = numberOf(payload["skippedLockedCells"]);
        return (
          <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
            <span className="font-medium">{projectName}</span>
            <span>{uiT(locale, "tool.projectTableModePatch")}</span>
            <span>{uiT(locale, "tool.projectTablePatchSummary", {
              cols: upsertColumns.length,
              delCols: deletedColumns.length,
              rows: upsertRows.length,
              cells: updateCells.length,
              delRows: deleteRows.length,
            })}</span>
            {upsertColumns.length + deletedColumns.length > 0 ? (
              <span className="truncate text-[var(--ci-text-secondary)]">
                {uiT(locale, "projects.columnsLabel")}: {[...upsertColumns.map((entry) => textOf(entry["label"])), ...deletedColumns.map(columnLabelOf)].filter((label) => label.length > 0).join(" / ")}
              </span>
            ) : null}
            {skippedLocked > 0 ? <span>{uiT(locale, "tool.lockedCellsProtected", { count: skippedLocked })}</span> : null}
            {deleteColumnLabels.length > 0 ? <span className="truncate">{uiT(locale, "tool.projectTableDeleteColumns", { names: deleteColumnLabels.join(" / ") })}</span> : null}
            {deleteRowLabels.length > 0 ? <span className="truncate">{uiT(locale, "tool.projectTableDeleteRows", { names: deleteRowLabels.join(" / ") })}</span> : null}
            {updateCells.length > 0 ? (
              <ul className="list-disc pl-4">
                {updateCells.slice(0, 20).map((cell, index) => (
                  <li key={`pt_cell_${index}`} className="truncate">
                    {uiT(locale, "tool.projectTableUpdateCellLine", {
                      row: textOf(cell["rowLabel"]) || "-",
                      col: textOf(cell["colLabel"]) || columnLabelOf(textOf(cell["colKey"])),
                      before: textOf(cell["beforeValue"]) || emptyText,
                      after: textOf(cell["afterValue"]) || emptyText,
                    })}
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        );
      }
      const columns = listOf(payload["columns"]).map((entry) => textOf(recordOf(entry)["label"])).filter((label) => label.length > 0);
      return (
        <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
          <span className="font-medium">{projectName}</span>
          <span>{uiT(locale, "tool.projectTableModeReplace")}</span>
          <span>{uiT(locale, "projects.columnsLabel")}: {columns.join(" / ")}</span>
          <span>{uiT(locale, "projects.linkedMailsLabel", { count: listOf(payload["rows"]).length })}</span>
          {typeof payload["skippedLockedCells"] === "number" && payload["skippedLockedCells"] > 0 ? (
            <span>{uiT(locale, "tool.lockedCellsProtected", { count: payload["skippedLockedCells"] })}</span>
          ) : null}
        </div>
      );
    }
    if (proposal.tool === "write_memory") {
      const isUpdate = payload["isUpdate"] === true;
      const beforeContent = textOf(payload["beforeContent"]);
      const beforeTitle = textOf(payload["beforeTitle"]);
      const titleText = textOf(payload["title"]);
      return (
        <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
          <span className="flex flex-wrap items-center gap-1">
            <span className="font-medium">{isUpdate && beforeTitle.length > 0 ? `${beforeTitle} ➔ ${titleText}` : titleText}</span>
            <span className="border border-[var(--ci-border-default)] px-1 text-[10px] dark:border-[var(--ci-border-default)]">{memoryScopeText()}</span>
          </span>
          {isUpdate && beforeContent.length > 0 ? (
            <div className="flex flex-col gap-0.5 text-[var(--ci-text-secondary)]">
              <span className="line-clamp-2 text-[var(--ci-danger-text)] line-through opacity-90">{beforeContent}</span>
              <span className="text-[var(--ci-text-muted)]">➔</span>
              <span className="line-clamp-4">{textOf(payload["content"])}</span>
            </div>
          ) : (
            <span className="line-clamp-4 text-[var(--ci-text-secondary)]">{textOf(payload["content"])}</span>
          )}
        </div>
      );
    }
    return (
      <div className="mt-2 flex flex-col gap-1 text-[11px] leading-4">
        <span className="font-medium">{textOf(payload["scopeLabel"])}</span>
        <span className="text-[var(--ci-text-secondary)]">{textOf(payload["customInstruction"])}</span>
        {textOf(payload["dateRangeNormalizedNote"]).length > 0 ? (
          <span className="text-[var(--ci-warn-text)]">{textOf(payload["dateRangeNormalizedNote"])}</span>
        ) : null}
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
  const noOpBadge = proposal.noOpWarning === true;
  const badgeClass = noOpBadge
    ? "border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] text-[var(--ci-warn-text)]"
    : STATUS_CLASS[proposal.status];
  const badgeLabel = noOpBadge ? uiT(locale, "tool.noEffectiveChangeBadge") : uiT(locale, STATUS_KEYS[proposal.status]);
  const progress = batchProgress;
  const bigBatchProgress = progress !== null && progress.total > LARGE_BATCH_WARNING_THRESHOLD;
  const confirmLabel = isApplying
    ? (bigBatchProgress && progress !== null
      ? uiT(locale, "tool.applyingInBatches", { done: progress.done, total: progress.total })
      : uiT(locale, "tool.applyingChanges"))
    : isCleanup ? uiT(locale, "tool.cleanupConfirm") : uiT(locale, "tool.confirmApply");
  const undoLabel = isUndoing
    ? (bigBatchProgress && progress !== null
      ? uiT(locale, "tool.undoingInBatches", { done: progress.done, total: progress.total })
      : uiT(locale, "tool.undoingChanges"))
    : uiT(locale, "tool.undo");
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
        <span className={`shrink-0 border px-1.5 py-0.5 text-[10px] ${badgeClass}`}>{badgeLabel}</span>
      </div>
      <div className="px-2 py-1.5">
        {renderLargeBatchBanner()}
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
          <button type="button" className={`${isCleanup || isHighRisk ? DANGER : PRIMARY} inline-flex items-center gap-1`}
            disabled={confirmDisabled}
            onClick={() => void confirm()}>
            {isApplying ? <Spinner /> : null}
            <span>{confirmLabel}</span>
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
          <button type="button" className={`${BUTTON} inline-flex items-center gap-1`} disabled={isUndoing || isApplying} onClick={() => void undo()}>
            {isUndoing ? <Spinner /> : null}
            <span>{undoLabel}</span>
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
      {failed ? (
        <div className="border-t border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
          <div data-testid="tool-proposal-error-card" className="rounded border border-[var(--ci-danger-border)] bg-[var(--ci-danger-bg)] p-2 text-[11px] leading-4 text-[var(--ci-danger-text)]">
            <p className="font-semibold">{failure?.title !== undefined && failure.title.length > 0 ? failure.title : uiT(locale, "tool.badgeFailed")}</p>
            <p className="mt-0.5 whitespace-pre-wrap">{failure?.summary ?? ""}</p>
            {failure?.suggestion !== undefined && failure.suggestion.length > 0 ? (
              <p className="mt-0.5 text-[var(--ci-text-secondary)]">
                <span className="font-medium">{uiT(locale, "copilot.errorSuggestionLabel")}: </span>
                {failure.suggestion}
              </p>
            ) : null}
            {failure?.slotLabel !== undefined || failure?.modelName !== undefined ? (
              <p className="mt-1 font-medium">
                {uiT(locale, "copilot.errorSlotLine", {
                  slot: failure?.slotLabel ?? "-",
                  model: failure?.modelName ?? "-",
                })}
              </p>
            ) : null}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-1">
            {sessionId !== undefined && turnId !== undefined ? (
              <button type="button" data-testid="tool-proposal-retry-btn" className={BUTTON} disabled={isApplying || isUndoing} onClick={() => { void retryFailed(); }}>
                {uiT(locale, proposal.failedPhase === "undo" ? "tool.undo" : "copilot.retry")}
              </button>
            ) : null}
            {showFailureSettings ? (
              <button type="button" data-testid="tool-proposal-open-settings-btn" className={BUTTON} onClick={() => uiActions.setActivePage("settings")}>
                {uiT(locale, "copilot.errorOpenSettings")}
              </button>
            ) : null}
            {proposal.failedPhase !== "undo" && sessionId !== undefined && turnId !== undefined ? (
              <button type="button" className={BUTTON} onClick={cancelFailed}>
                {uiT(locale, "tool.dismiss")}
              </button>
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}