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
    summary: "Prepare a rule configuration change as a pending proposal. Users review each operation and choose a history rerun scope before applying; applied changes can be rolled back by snapshot.",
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
    summary: "Prepare a comparison table for a tracked project, optionally assigning the project set name. Manually edited cells are always preserved on refresh.",
    returns: "A pending table proposal. On confirmation the project is created or refreshed with manual cell protection.",
  },
  {
    name: "generate_custom_report",
    permission: "propose-then-confirm",
    args: "{ timeScope?: ReportTimeScope; fromTs?: number; toTs?: number; scopeLabel?: string; customInstruction?: string }",
    summary: "Prepare a custom briefing job over a chosen time scope. Estimates entries and token range, applies the ignore gate, and never advances the daily briefing checkpoint.",
    returns: "A pending briefing proposal. On confirmation a stored report is generated and kept out of the daily checkpoint.",
  },
  {
    name: "propose_local_cleanup",
    permission: "propose-then-confirm",
    args: "{ stages?: CleanupStage[]; tags?: string[]; priorities?: RulePriority[]; accountId?: string; fromDate?: string; beforeDate?: string; fromTs?: number; beforeTs?: number; olderThanDays?: number; onlyIgnored?: boolean; keyword?: string; emailIds?: string[]; mode?: \"hard_clear\" | \"tombstone_clear\"; criteriaSummary?: string }",
    summary: "Prepare a local cleanup preview for cached messages. Only plugin-local records are removed; original mail in the client is never modified or deleted.",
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
    summary: "Propose targeted or full updates (or factory reset) to one or more pipeline stage prompts, and optionally update the initial organization guidance, with visual diff confirmation",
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
    name: "propose_data_repair",
    permission: "propose-then-confirm",
    args: "{\"rationale?\":\"string\",\"mode\":\"smart_layered_audit\"|\"full_reclean\"|\"clean_tags_only\"|\"config_checkpoint_only\"|\"resume_paused\",\"range?\":\"7d\"|\"30d\"|\"90d\"|\"all\"|\"selected\",\"accountId?\":\"string\",\"overwriteManualLocks?\":boolean,\"createCheckpointNote?\":\"string\",\"accountMinDates?\":{\"accountId\":\"YYYY-MM-DD\"}}",
    summary: "Propose a layered AI audit & repair, full re-clean, tag-health cleanup, checkpoint/earliest-date save, or resume a paused repair for local mail extractions and tags (never modifies existing briefings or original mail)",
    returns: "Data repair confirmation card with matched candidate count and safety summary; executes only after user confirmation",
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
