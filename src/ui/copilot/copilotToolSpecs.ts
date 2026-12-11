import type { ToolName } from "../state/chatStore";

export type CopilotToolPermission = "read-only" | "propose-then-confirm";

export interface CopilotToolSpec {
  name: ToolName;
  permission: CopilotToolPermission;
  args: string;
  summary: string;
  returns: string;
}

export const COPILOT_TOOL_SPECS: readonly CopilotToolSpec[] = [
  {
    name: "read_manual",
    permission: "read-only",
    args: "{ query?: string; source?: \"manual\" | \"ai_spec\" }",
    summary: "Read the built-in bilingual user manual, or the authoritative AI interface specification when source is ai_spec. Defaults to the user manual.",
    returns: "A short Markdown excerpt that best matches the query, truncated to a safe reading budget.",
  },
  {
    name: "read_memory",
    permission: "read-only",
    args: "{ idOrQuery?: string; id?: string; query?: string }",
    summary: "Read long-term memory notes by exact id, title, scope, or keyword. Returns at most six matching notes.",
    returns: "Matched note titles, scopes, and bodies, or a plain no-match message.",
  },
  {
    name: "search_local_emails",
    permission: "read-only",
    args: "{ query?: string; sender?: string; ruleIds?: string[]; priorities?: (\"high\"|\"medium\"|\"low\")[]; dateFrom?: string; dateTo?: string; hasAttachments?: boolean; onlyLocked?: boolean; accountId?: string | null; limit?: number }",
    summary: "Search locally cached messages by fuzzy multi-word text plus sender, category, priority, date, attachment, lock, and account filters. Reads local data only.",
    returns: "A ranked list with subject, sender, date, and a short excerpt. limit defaults to 8 and is clamped to 1..20.",
  },
  {
    name: "propose_rule_patch",
    permission: "propose-then-confirm",
    args: "{ patch: ConfigPatch }",
    summary: "Prepare a rule configuration change as a pending proposal (at most 50 patch operations per call). Users review each operation and choose a history rerun scope before applying; applied changes can be rolled back by snapshot.",
    returns: "A pending proposal with localized diffs and selectable operation indices. Nothing is written until the user confirms.",
  },
  {
    name: "write_memory",
    permission: "propose-then-confirm",
    args: "{ id?: string; title: string; content: string; scope?: MemoryScope; pinned?: boolean }",
    summary: "Prepare a long-term memory note. Title is capped at 120 characters and content at 2000 characters. Users confirm before it is saved and get a one-click undo toast.",
    returns: "A pending proposal preview. On confirmation the note is written and an undo snapshot is retained.",
  },
  {
    name: "organize_project_table",
    permission: "propose-then-confirm",
    args: "{ projectId?: string | null; projectName?: string; setName?: string; columns: ProjectColumn[]; rows: AiProjectRowInput[] }",
    summary: "Prepare a comparison table for a tracked project, optionally assigning the project set name (at most 30 columns and 300 rows per call). Locked modification cells are preserved on refresh; the model cannot mark cells as locked.",
    returns: "A pending table proposal. On confirmation the project is created or refreshed with manual cell protection.",
  },
  {
    name: "generate_custom_report",
    permission: "propose-then-confirm",
    args: "{ timeScope?: ReportTimeScope; fromTs?: number; toTs?: number; scopeLabel?: string; customInstruction?: string }",
    summary: "Prepare a custom briefing job over a chosen time scope (customInstruction capped at 4000 characters). Estimates entries and token range, applies the ignore gate, and never advances the daily briefing checkpoint.",
    returns: "A pending briefing proposal. On confirmation a stored report is generated and kept out of the daily checkpoint.",
  },
  {
    name: "propose_local_cleanup",
    permission: "propose-then-confirm",
    args: "{ stages?: CleanupStage[]; tags?: string[]; priorities?: RulePriority[]; accountId?: string; fromDate?: string; beforeDate?: string; fromTs?: number; beforeTs?: number; olderThanDays?: number; onlyIgnored?: boolean; keyword?: string; emailIds?: string[]; mode?: \"hard_clear\" | \"tombstone_clear\"; criteriaSummary?: string }",
    summary: "Prepare a local cleanup preview for cached messages (at most 2000 matched messages per call). Only plugin-local records are removed; original mail in the client is never modified or deleted.",
    returns: "A pending cleanup proposal with frozen matched IDs and counts. On confirmation local records are cleared in the chosen mode.",
  },
  {
    name: "read_pipeline_prompts",
    permission: "read-only",
    args: "{\"stages?\":[\"stage1_screening\"|\"stage2_extraction\"|\"stage3_briefing\"],\"includeDefaultDiff?\":boolean,\"includeWorkspaceSettings?\":boolean}",
    summary: "Read active editable pipeline prompts (stage1_screening, stage2_extraction, stage3_briefing), factory-default diffs, rules summary, global preferences, tag health, projects, checkpoints, account earliest AI dates, and the paused data repair checkpoint state",
    returns: "Current editable directives, version/source metadata, default diff status, rules (including color and fixed_briefing_prefix) & global preferences, tag overview, projects (including color), checkpoints, account AI dates, and paused data repair checkpoint progress (never exposes API keys or editable access to the locked protocol envelope)",
  },
  {
    name: "propose_prompt_update",
    permission: "propose-then-confirm",
    args: "{\"rationale\":\"string\",\"updates\":[{\"stage\":\"stage1_screening\"|\"stage2_extraction\"|\"stage3_briefing\",\"mode\":\"replace_section\"|\"replace_all\"|\"append\"|\"reset_default\",\"targetSnippet?\":\"string\",\"replacementSnippet?\":\"string\",\"newDirective?\":\"string\",\"appendText?\":\"string\"}],\"bootstrapPrompt?\":\"string\",\"suggestedFollowUp?\":\"rerun_selected_email\"|\"open_data_repair\"|\"none\"}",
    summary: "Propose targeted or full updates (or factory reset) to one or more pipeline stage prompts (at most 10 updates per call), and optionally update the initial organization guidance, with visual diff confirmation",
    returns: "Visual diff confirmation card for stage directives and initial guidance; writes only after user clicks Confirm, with one-click rerun or data repair shortcuts",
  },
  {
    name: "read_event_chains",
    permission: "read-only",
    args: "{ projectId?: string | null; onlyFreeChains?: boolean; stages?: (\"urgent\"|\"active\"|\"planning\"|\"mostly_done\"|\"completed\")[]; query?: string; onlyInactive14d?: boolean; includeNodes?: boolean; includeArchived?: boolean; limit?: number }",
    summary: "Read tracked event chains and their progress nodes, including offline manual or assistant progress nodes, partitioned active first. Supports project, free-chain, stage, fuzzy text, and 14-day inactive filters.",
    returns: "Partitioned event chain summaries with project status, status badges, 14-day inactive flags, chain and node ids, manual markers, and recent node timelines. Mail-derived text is fenced as untrusted data.",
  },
  {
    name: "propose_event_chain_update",
    permission: "propose-then-confirm",
    args: "{ rationale?: string; operations: ({ action: \"add_standalone_event\"|\"update_chain_status\"|\"update_project_status\"|\"create_chain\"|\"rename_chain\"|\"archive_chain\"|\"merge_chains\"|\"bind_emails\"|\"unbind_emails\"|\"move_and_reorder\"|\"set_chain_mode\"|\"update_event_node\"|\"delete_event_node\"|\"split_chain\"|\"clean_junk_chains\"; ... })[] } (a single flat action object is also accepted)",
    summary: "Prepare event chain changes: log offline progress, switch auto or update-only mode, update chain or project status with optional colors, create chains (blank or from a seed email with related backfill), edit or delete nodes, split or merge chains, clean junk chains, bind or unbind messages, and move chains between projects with ordering. Each event chain holds at most 100 progress nodes; operations that would exceed the limit are rejected.",
    returns: "A localized confirmation card listing every operation. On confirm the changes are written and a one-click undo plus conversation rollback snapshot are retained. Original mail is never deleted.",
  },
  {
    name: "propose_locked_edits",
    permission: "propose-then-confirm",
    args: "{ rationale?: string; hasDownstreamDependency?: boolean; items: ({ targetType: \"email\"; emailId: string; mode: \"lock\" | \"unlock\"; ruleId?: string | null; extraTags?: string[]; priority?: \"high\" | \"medium\" | \"low\"; title?: string; summary?: string; fields?: Record<string, string> } | { targetType: \"project_cell\"; projectId: string; rowId: string; colKey: string; mode: \"lock\" | \"unlock\"; value?: string })[] }",
    summary: "Prepare locked modifications or unlocks for mail fields and project table cells (at most 200 items per call). Locking marks values as protected from daily cleaning and refreshes; unlocking removes only the protection marker and keeps the current displayed value. When auto-approve is on, applies without a popup; otherwise shows a review window with one-click undo and conversation rollback.",
    returns: "A pending locked-edit proposal with frozen per-item before/after review rows. Nothing is written until the user confirms or auto-approve applies it.",
  },  {
    name: "propose_data_repair",
    permission: "propose-then-confirm",
    args: "{\"rationale?\":\"string\",\"mode\":\"smart_layered_audit\"|\"full_reclean\"|\"clean_tags_only\"|\"config_checkpoint_only\"|\"resume_paused\",\"range?\":\"7d\"|\"30d\"|\"90d\"|\"all\"|\"selected\",\"accountId?\":\"string\",\"overwriteManualLocks?\":boolean,\"createCheckpointNote?\":\"string\",\"accountMinDates?\":{\"accountId\":\"YYYY-MM-DD\"}}",
    summary: "Propose a layered AI audit & repair, full re-clean, tag-health cleanup, checkpoint/earliest-date save, or resume a paused repair for local mail extractions and tags (never modifies existing briefings or original mail)",
    returns: "Data repair confirmation card with matched candidate count and safety summary; executes only after user confirmation",
  },
  {
    name: "propose_email_governance",
    permission: "propose-then-confirm",
    args: "{\"action?\":\"set_ignored\"|\"acknowledge_radar\",\"emailIds?\":string[],\"ignored?\":boolean,\"itemIds?\":string[],\"acknowledged?\":boolean,\"operations?\":object[]} (a single flat action object is also accepted)",
    summary: "Prepare to ignore or restore messages (set_ignored) and to acknowledge or restore Home high-priority radar alerts (acknowledge_radar) in one confirmation card. At most 500 affected messages or items per call; larger batches are rejected.",
    returns: "A pending governance proposal with the action type, matched message and item counts, affected accounts, and a neutralized subject sample. Nothing is written until the user confirms, and the change is fully undoable by card or conversation rollback.",
  },
  {
    name: "propose_project_manage",
    permission: "propose-then-confirm",
    args: "{\"action?\":\"create_project\"|\"update_project\"|\"bind_or_exclude_emails\"|\"include_emails\"|\"exclude_emails\"|\"set_project_ignored\"|\"delete_project\",\"operations?\":object[]} (a single flat action object is also accepted)",
    summary: "Prepare a tracked project lifecycle change: create or update name, description, keywords, linked rules, color, manual stage, and status label; bind or exclude messages; ignore or restore a project; or delete a project with a high-risk confirmation. At most 20 operations and 500 message bindings per call.",
    returns: "A pending project proposal with a localized operation list. Project deletion is highlighted as high risk and detaches event chains into free chains. On confirm the changes are written with a one-click undo and conversation rollback.",
  },
  {
    name: "propose_workspace_preferences",
    permission: "propose-then-confirm",
    args: "{\"theme?\":\"light\"|\"dark\"|\"system\",\"accentColor?\":string,\"resetAccentColor?\":boolean,\"autoReportOnStartup?\":boolean,\"ignoredDisplayMode?\":\"collapsed\"|\"hidden\",\"rationale?\":string}",
    summary: "Prepare appearance and reading preferences: light, dark, or system theme; a preset name or #RRGGBB accent color; startup briefing toggle; and how ignored mail is shown. Auto-approve for locked modifications can never be changed here.",
    returns: "A pending preferences proposal that shows each setting's before and after. Invalid colors or attempts to change the safety switch are rejected. On confirm the change is written with a one-click undo and conversation rollback.",
  },
  {
    name: "read_workspace_maintenance",
    permission: "read-only",
    args: "{\"section?\":\"all\"|\"blocked_reimport\"|\"checkpoints\",\"accountId?\":string,\"keyword?\":string,\"diffCheckpointId?\":string,\"limit?\":number}",
    summary: "Read blocked re-import records and saved configuration checkpoints, optionally filtered by account or keyword, and preview the difference between a saved checkpoint and the current workspace. limit defaults to 20 and is clamped to 1..50.",
    returns: "Blocked re-import records with neutralized subject and sender fenced as untrusted data, checkpoint notes with lock state, and an optional structured difference summary. Never exposes API keys.",
  },
  {
    name: "propose_workspace_maintenance",
    permission: "propose-then-confirm",
    args: "{\"action\":\"remove_blocked_reimport\"|\"remove_tombstones\"|\"clear_all_blocked_reimport\"|\"clear_all_tombstones\"|\"set_checkpoint_pinned\"|\"restore_checkpoint\",\"emailIds?\":string[],\"checkpointId?\":string,\"pinned?\":boolean}",
    summary: "Prepare a workspace maintenance change: remove selected blocked re-import records (at most 500), clear all blocked re-import records (at most 2000), lock or unlock a saved checkpoint, or restore a saved checkpoint with a structured difference preview.",
    returns: "A pending maintenance proposal with a difference preview. Restoring a checkpoint first snapshots the current workspace into conversation history so the restore itself can be undone by card or conversation rollback. Nothing is written until the user confirms.",
  },
];

export const READ_ONLY_TOOL_NAMES: readonly ToolName[] = COPILOT_TOOL_SPECS
  .filter((spec) => spec.permission === "read-only")
  .map((spec) => spec.name);

export function buildCopilotToolProtocolSection(): string {
  const lines = [
    "Tool protocol (single source of truth):",
    "Call format: {\"tool_calls\":[{\"tool\":\"tool_name\",\"args\":{...}}],\"reply\":\"short text\"}.",
    "Read-only tools run immediately. State-changing tools are propose-then-confirm and never write until the user confirms.",
    "Registered tools:",
  ];
  for (const spec of COPILOT_TOOL_SPECS) {
    lines.push(`- ${spec.name} [${spec.permission}] args ${spec.args} - ${spec.summary} Returns: ${spec.returns}`);
  }
  return lines.join("\n");
}
