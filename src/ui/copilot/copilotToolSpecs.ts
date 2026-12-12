import type { OpenAiToolDef } from "../../index";
import type { ToolName } from "../state/chatStore";

export type CopilotToolPermission = "read-only" | "propose-then-confirm";

export interface CopilotToolSpec {
  name: ToolName;
  permission: CopilotToolPermission;
  args: string;
  summary: string;
  returns: string;
  parameters: Record<string, unknown>;
}

const PRIORITIES = ["high", "medium", "low"] as const;
const STAGES = ["urgent", "active", "planning", "mostly_done", "completed"] as const;
const PROMPT_STAGES = ["stage1_screening", "stage2_extraction", "stage3_briefing"] as const;

function objectSchema(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: "object", properties, additionalProperties: true };
}

export const COPILOT_TOOL_SPECS: readonly CopilotToolSpec[] = [
  {
    name: "read_manual",
    permission: "read-only",
    args: "{ query?: string; source?: \"manual\" | \"ai_spec\" }",
    summary: "Read the built-in bilingual user manual, or the authoritative AI interface specification when source is ai_spec. Defaults to the user manual.",
    returns: "A short Markdown excerpt that best matches the query, truncated to a safe reading budget.",
    parameters: objectSchema({
      query: { type: "string", description: "Optional free-text keywords to match." },
      source: { type: "string", enum: ["manual", "ai_spec"], description: "Which document to read. Defaults to the user manual." },
    }),
  },
  {
    name: "read_memory",
    permission: "read-only",
    args: "{ idOrQuery?: string; id?: string; query?: string }",
    summary: "Read long-term memory notes by exact id, title, scope, or keyword. Returns at most six matching notes.",
    returns: "Matched note titles, scopes, and bodies, or a plain no-match message.",
    parameters: objectSchema({
      idOrQuery: { type: "string", description: "Exact id or free-text lookup." },
      id: { type: "string", description: "Exact note id." },
      query: { type: "string", description: "Keyword lookup across titles and scopes." },
    }),
  },
  {
    name: "search_local_emails",
    permission: "read-only",
    args: "{ query?: string; sender?: string; ruleIds?: string[]; priorities?: (\"high\"|\"medium\"|\"low\")[]; dateFrom?: string; dateTo?: string; hasAttachments?: boolean; onlyLocked?: boolean; accountId?: string | null; limit?: number }",
    summary: "Search locally cached messages by fuzzy multi-word text plus sender, category, priority, date, attachment, lock, and account filters. Reads local data only.",
    returns: "A ranked list with subject, sender, date, and a short excerpt. limit defaults to 8 and is clamped to 1..20.",
    parameters: objectSchema({
      query: { type: "string", description: "Fuzzy multi-word text query." },
      sender: { type: "string", description: "Sender substring filter." },
      ruleIds: { type: "array", items: { type: "string" }, description: "Match one or more of these category ids." },
      priorities: { type: "array", items: { type: "string", enum: [...PRIORITIES] }, description: "Priority filter." },
      dateFrom: { type: "string", description: "Inclusive ISO date lower bound (YYYY-MM-DD)." },
      dateTo: { type: "string", description: "Inclusive ISO date upper bound (YYYY-MM-DD)." },
      hasAttachments: { type: "boolean", description: "Only messages that carry attachments." },
      onlyLocked: { type: "boolean", description: "Only messages with a saved locked modification." },
      accountId: { type: ["string", "null"], description: "Restrict to one account id." },
      limit: { type: "number", minimum: 1, maximum: 20, description: "Result cap. Defaults to 8." },
    }),
  },
  {
    name: "propose_rule_patch",
    permission: "propose-then-confirm",
    args: "{ patch: { patch_version: 1, summary: string, operations: PatchOperation[] } } where PatchOperation is add_rule { op, rule }, update_rule { op, rule_id, changes }, toggle_rule { op, rule_id, enabled }, delete_rule { op, rule_id }, or update_global { op, changes }. A rule object needs id, name, enabled, override_spam, priority (high|medium|low), match_hint, display_mode (alert_card|table_row|compact_list), custom_fields (array), and optional color (#RRGGBB).",
    summary: "Prepare a rule configuration change as a pending proposal (at most 50 patch operations per call). For a change to category routing or priority, update_rule with a partial changes object on an existing rule id from the active rules snapshot is usually the smallest correct patch; add_rule needs the complete rule object. Users review each operation and choose a history rerun scope before applying; applied changes can be rolled back by snapshot.",
    returns: "A pending proposal with localized diffs and selectable operation indices. Nothing is written until the user confirms.",
    parameters: objectSchema({
      patch: { type: "object", description: "Patch plan with patch_version, summary, and operations.", additionalProperties: true },
    }),
  },
  {
    name: "write_memory",
    permission: "propose-then-confirm",
    args: "{ id?: string; title: string; content: string; scope?: MemoryScope; pinned?: boolean }",
    summary: "Prepare a long-term memory note. Title is capped at 120 characters and content at 2000 characters. Users confirm before it is saved and get a one-click undo toast.",
    returns: "A pending proposal preview. On confirmation the note is written and an undo snapshot is retained.",
    parameters: objectSchema({
      id: { type: "string", description: "Existing note id to update." },
      title: { type: "string", maxLength: 120, description: "Note title." },
      content: { type: "string", maxLength: 2000, description: "Note body." },
      scope: { type: "string", description: "global, chat_only, project:<id or name>, or rule:<id or name>." },
      pinned: { type: "boolean", description: "Whether the note is pinned." },
    }),
  },
  {
    name: "organize_project_table",
    permission: "propose-then-confirm",
    args: "{ projectId?: string | null; projectName?: string; setName?: string; mode?: \"replace_table\" | \"patch_table\"; columns?: ProjectColumn[]; rows?: AiProjectRowInput[]; upsertColumns?: ProjectColumn[]; deleteColumnKeys?: string[]; upsertRows?: AiProjectRowInput[]; updateCells?: { rowId: string; colKey: string; value: string }[]; deleteRowIds?: string[] }",
    summary: "Prepare a comparison table for a tracked project, optionally assigning the project set name (at most 30 columns and 300 rows per call). Supports a full replace_table rewrite or an incremental patch_table update of columns, rows, cells, and deleted rows. Locked modification cells are preserved on refresh and the model cannot mark cells as locked.",
    returns: "A pending table proposal. On confirmation the project is created or refreshed with manual cell protection.",
    parameters: objectSchema({
      projectId: { type: ["string", "null"], description: "Target project id, or null to create." },
      projectName: { type: "string", description: "Project name when creating." },
      setName: { type: "string", description: "Optional project set label." },
      mode: { type: "string", enum: ["replace_table", "patch_table"], description: "Rewrites the whole table or patches it incrementally." },
      columns: { type: "array", maxItems: 30, items: objectSchema({ key: { type: "string" }, label: { type: "string" }, hidden: { type: "boolean" } }) },
      rows: { type: "array", maxItems: 300, items: objectSchema({ id: { type: "string" }, emailId: { type: "string" }, cells: { type: "object", additionalProperties: true } }) },
      upsertColumns: { type: "array", maxItems: 30, items: objectSchema({ key: { type: "string" }, label: { type: "string" }, hidden: { type: "boolean" } }) },
      deleteColumnKeys: { type: "array", maxItems: 30, items: { type: "string" } },
      upsertRows: { type: "array", maxItems: 300, items: objectSchema({ id: { type: "string" }, emailId: { type: "string" }, cells: { type: "object", additionalProperties: true } }) },
      updateCells: { type: "array", maxItems: 3000, items: objectSchema({ rowId: { type: "string" }, colKey: { type: "string" }, value: { type: "string" } }) },
      deleteRowIds: { type: "array", maxItems: 300, items: { type: "string" } },
    }),
  },
  {
    name: "generate_custom_report",
    permission: "propose-then-confirm",
    args: "{ timeScope?: \"since_last_report\"|\"today\"|\"7d\"|\"30d\"|\"90d\"|\"date_range\"|\"batch\"|\"all\" | ReportTimeScope; scope?: string; fromTs?: number; toTs?: number; fromDate?: string; toDate?: string; batchId?: string; advanceDailyCheckpoint?: boolean; scopeLabel?: string; customInstruction?: string }",
    summary: "Prepare a custom briefing job over the full range of time scopes: since the last briefing, local today, the last 7, 30, or 90 days, an explicit date range, one sync batch, or all messages. Aliases such as scope, since, last_7_days, last_30_days, and last_90_days are accepted. Set advanceDailyCheckpoint to true to also move the daily briefing progress point after generation (default false). customInstruction is capped at 4000 characters.",
    returns: "A pending briefing proposal with entry and token estimates. On confirmation a stored report is generated; the daily checkpoint advances only when advanceDailyCheckpoint is true, and card undo restores the previous checkpoint.",
    parameters: objectSchema({
      timeScope: { type: "string", enum: ["since_last_report", "today", "7d", "30d", "90d", "date_range", "batch", "all"], description: "Time scope mode." },
      scope: { type: "string", description: "Alias for timeScope." },
      fromTs: { type: "number", description: "Start timestamp for a date range." },
      toTs: { type: "number", description: "End timestamp for a date range." },
      fromDate: { type: "string", description: "YYYY-MM-DD start for date_range." },
      toDate: { type: "string", description: "YYYY-MM-DD end for date_range." },
      batchId: { type: "string", description: "Sync batch id for batch mode." },
      advanceDailyCheckpoint: { type: "boolean", description: "Advance the daily briefing checkpoint after generation. Defaults to false." },
      scopeLabel: { type: "string", description: "Optional label shown to the user." },
      customInstruction: { type: "string", maxLength: 4000, description: "Extra instruction for the briefing." },
    }),
  },
  {
    name: "propose_local_cleanup",
    permission: "propose-then-confirm",
    args: "{ stages?: CleanupStage[]; tags?: string[]; priorities?: RulePriority[]; accountId?: string; fromDate?: string; beforeDate?: string; fromTs?: number; beforeTs?: number; olderThanDays?: number; onlyIgnored?: boolean; keyword?: string; emailIds?: string[]; useCurrentFilter?: boolean; scope?: \"current_filtered\"; range?: \"filtered\"; mode?: \"hard_clear\" | \"tombstone_clear\"; criteriaSummary?: string }",
    summary: "Prepare a local cleanup preview for cached messages (at most 2000 matched messages per call). Set useCurrentFilter true (or scope current_filtered / range filtered) to target the messages matched by the current page filter. Only plugin-local records are removed; original mail in the client is never modified or deleted.",
    returns: "A pending cleanup proposal with frozen matched IDs, stage counts, and sample titles. On confirmation local records are cleared in the chosen mode.",
    parameters: objectSchema({
      stages: { type: "array", items: { type: "string", enum: ["unprocessed", "tier1_only", "failed", "tier2_done"] } },
      tags: { type: "array", items: { type: "string" } },
      priorities: { type: "array", items: { type: "string", enum: [...PRIORITIES] } },
      accountId: { type: "string" },
      fromDate: { type: "string" },
      beforeDate: { type: "string" },
      fromTs: { type: "number" },
      beforeTs: { type: "number" },
      olderThanDays: { type: "number" },
      onlyIgnored: { type: "boolean" },
      keyword: { type: "string" },
      emailIds: { type: "array", maxItems: 2000, items: { type: "string" } },
      useCurrentFilter: { type: "boolean", description: "Target the current page filter result set." },
      scope: { type: "string", enum: ["current_filtered"], description: "Current page filter result set." },
      range: { type: "string", enum: ["filtered"], description: "Current page filter result set." },
      mode: { type: "string", enum: ["hard_clear", "tombstone_clear"] },
      criteriaSummary: { type: "string" },
    }),
  },
  {
    name: "read_pipeline_prompts",
    permission: "read-only",
    args: "{\"stages?\":[\"stage1_screening\"|\"stage2_extraction\"|\"stage3_briefing\"],\"includeDefaultDiff?\":boolean,\"includeWorkspaceSettings?\":boolean}",
    summary: "Read active editable pipeline prompts (stage1_screening, stage2_extraction, stage3_briefing), factory-default diffs, rules summary, global preferences, tag health, projects, checkpoints, account earliest AI dates, and the paused data repair checkpoint state",
    returns: "Current editable directives, version/source metadata, default diff status, rules (including color and fixed_briefing_prefix) & global preferences, tag overview, projects (including color), checkpoints, account AI dates, and paused data repair checkpoint progress (never exposes API keys or editable access to the locked protocol envelope)",
    parameters: objectSchema({
      stages: { type: "array", items: { type: "string", enum: [...PROMPT_STAGES] } },
      includeDefaultDiff: { type: "boolean" },
      includeWorkspaceSettings: { type: "boolean" },
    }),
  },
  {
    name: "propose_prompt_update",
    permission: "propose-then-confirm",
    args: "{\"rationale\":\"string\",\"updates\":[{\"stage\":\"stage1_screening\"|\"stage2_extraction\"|\"stage3_briefing\",\"mode\":\"replace_section\"|\"replace_all\"|\"append\"|\"reset_default\",\"targetSnippet?\":\"string\",\"replacementSnippet?\":\"string\",\"newDirective?\":\"string\",\"appendText?\":\"string\"}],\"bootstrapPrompt?\":\"string\",\"suggestedFollowUp?\":\"rerun_selected_email\"|\"open_data_repair\"|\"none\"}",
    summary: "Propose targeted or full updates (or factory reset) to one or more pipeline stage prompts (at most 10 updates per call), and optionally update the initial organization guidance, with visual diff confirmation",
    returns: "Visual diff confirmation card for stage directives and initial guidance; writes only after user clicks Confirm, with one-click rerun or data repair shortcuts",
    parameters: objectSchema({
      rationale: { type: "string" },
      updates: { type: "array", maxItems: 10, items: objectSchema({
        stage: { type: "string", enum: [...PROMPT_STAGES] },
        mode: { type: "string", enum: ["replace_section", "replace_all", "append", "reset_default"] },
        targetSnippet: { type: "string" },
        replacementSnippet: { type: "string" },
        newDirective: { type: "string" },
        appendText: { type: "string" },
      }) },
      bootstrapPrompt: { type: "string" },
      suggestedFollowUp: { type: "string", enum: ["rerun_selected_email", "open_data_repair", "none"] },
    }),
  },
  {
    name: "read_event_chains",
    permission: "read-only",
    args: "{ projectId?: string | null; onlyFreeChains?: boolean; stages?: (\"urgent\"|\"active\"|\"planning\"|\"mostly_done\"|\"completed\")[]; query?: string; onlyInactive14d?: boolean; includeNodes?: boolean; includeArchived?: boolean; limit?: number }",
    summary: "Read tracked event chains and their progress nodes, including offline manual or assistant progress nodes, partitioned active first. Supports project, free-chain, stage, fuzzy text, and 14-day inactive filters.",
    returns: "Partitioned event chain summaries with project status, status badges, 14-day inactive flags, chain and node ids, manual markers, and recent node timelines. Mail-derived text is fenced as untrusted data.",
    parameters: objectSchema({
      projectId: { type: ["string", "null"], description: "Restrict to one project or to free chains when null." },
      onlyFreeChains: { type: "boolean" },
      stages: { type: "array", items: { type: "string", enum: [...STAGES] } },
      query: { type: "string", description: "Fuzzy text filter." },
      onlyInactive14d: { type: "boolean" },
      includeNodes: { type: "boolean" },
      includeArchived: { type: "boolean" },
      limit: { type: "number", minimum: 1, maximum: 200 },
    }),
  },
  {
    name: "propose_event_chain_update",
    permission: "propose-then-confirm",
    args: "{ rationale?: string; operations: ({ action: \"add_standalone_event\"|\"update_chain_status\"|\"update_project_status\"|\"create_chain\"|\"rename_chain\"|\"archive_chain\"|\"merge_chains\"|\"bind_emails\"|\"unbind_emails\"|\"move_and_reorder\"|\"set_chain_mode\"|\"update_event_node\"|\"delete_event_node\"|\"split_chain\"|\"clean_junk_chains\"|\"delete_chains\"|\"batch_remove_nodes\"; ... })[] } (a single flat action object is also accepted). delete_chains supports chainIds, query, onlyFreeChains, projectId, stages, includeArchived, excludeChainIds, excludeKeywords, onlyInactive14d, and inactiveDays (aliases olderThanDays, staleOnly). batch_remove_nodes supports chainId, chainTitle, query, nodeIds, emailIds, nodeQuery. merge_chains supports targetChainId, chainId, sourceChainIds, sourceChainId, chainIds, sourceIds, plus optional removeNodeIds, excludeNodeIds, removeNodeKeywords, excludeNodeKeywords to drop matching nodes during the merge; nodes are only removed when one of those four fields is explicitly provided.",
    summary: "Prepare event chain changes: log offline progress, switch auto or update-only mode, update chain or project status with optional colors, create chains (blank or from a seed email with related backfill), edit or delete nodes, split or merge chains (optionally dropping named nodes explicitly listed through removeNodeIds, excludeNodeIds, removeNodeKeywords, or excludeNodeKeywords), clean junk chains, bind or unbind messages, and move chains between projects with ordering. One-sentence batch deletion is supported through delete_chains (by ids, fuzzy query, free-only, project, stage, with exclude chain ids or exclude keywords) and node removal through batch_remove_nodes (by chain and node ids, email ids, or node text); delete_chains also supports onlyInactive14d and inactiveDays (aliases olderThanDays, staleOnly) and safely handles large result sets up to 5000 chains in chunked transactions. Permanent deletion only removes local event chains and progress nodes and writes a suppression marker so the same affair never auto-revives; original mail and local mail summaries stay untouched. Each event chain holds at most 100 progress nodes; operations that would exceed the limit are rejected.",
    returns: "A localized confirmation card listing every operation. On confirm the changes are written and a one-click undo plus conversation rollback snapshot are retained. Original mail is never deleted.",
    parameters: objectSchema({
      rationale: { type: "string" },
      operations: { type: "array", items: objectSchema({ action: { type: "string", description: "Event chain action name." }, targetChainId: { type: "string", description: "merge_chains target chain id." }, chainId: { type: "string", description: "Chain id (merge_chains target or other action target)." }, sourceChainIds: { type: "array", items: { type: "string" }, description: "merge_chains source chain ids." }, sourceChainId: { type: "string", description: "merge_chains single source chain id." }, removeNodeIds: { type: "array", items: { type: "string" }, description: "merge_chains only: ids of nodes explicitly dropped during the merge." }, excludeNodeIds: { type: "array", items: { type: "string" }, description: "merge_chains only: alias for removeNodeIds." }, removeNodeKeywords: { type: "array", items: { type: "string" }, description: "merge_chains only: lowercase substring keywords of nodes explicitly dropped during the merge." }, excludeNodeKeywords: { type: "array", items: { type: "string" }, description: "merge_chains only: alias for removeNodeKeywords." } }) },
    }),
  },
  {
    name: "propose_locked_edits",
    permission: "propose-then-confirm",
    args: "{ rationale?: string; hasDownstreamDependency?: boolean; mode?: \"lock\" | \"unlock\"; useSelectedEmail?: boolean; useCurrentFilter?: boolean; scope?: \"current_filtered\"; range?: \"filtered\"; ruleId?: string | null; category?: string; extraTags?: string[]; priority?: \"high\" | \"medium\" | \"low\"; title?: string; summary?: string; fields?: Record<string, string>; items?: ({ targetType: \"email\"; emailId: string; mode: \"lock\" | \"unlock\"; ruleId?: string | null; extraTags?: string[]; priority?: \"high\" | \"medium\" | \"low\"; title?: string; summary?: string; fields?: Record<string, string> } | { targetType: \"project_cell\"; projectId: string; rowId: string; colKey: string; mode: \"lock\" | \"unlock\"; value?: string })[] }",
    summary: "Prepare locked modifications or unlocks for mail fields and project table cells (at most 200 items per call). Locking marks values as protected from daily cleaning and refreshes; unlocking removes only the protection marker and keeps the current displayed value. The current selected message is used automatically when emailId is selected, current, or empty, and useCurrentFilter true (or scope current_filtered / range filtered) expands a field template across the current page filter set. When auto-approve is on, applies without a popup; otherwise shows a review window with one-click undo and conversation rollback.",
    returns: "A pending locked-edit proposal with frozen per-item before/after review rows and the number of matched messages. Nothing is written until the user confirms or auto-approve applies it.",
    parameters: objectSchema({
      rationale: { type: "string" },
      hasDownstreamDependency: { type: "boolean" },
      mode: { type: "string", enum: ["lock", "unlock"] },
      useSelectedEmail: { type: "boolean", description: "Target the currently selected message." },
      useCurrentFilter: { type: "boolean", description: "Expand the template across the current page filter set." },
      scope: { type: "string", enum: ["current_filtered"] },
      range: { type: "string", enum: ["filtered"] },
      ruleId: { type: ["string", "null"] },
      category: { type: "string" },
      extraTags: { type: "array", items: { type: "string" } },
      priority: { type: "string", enum: ["high", "medium", "low"] },
      title: { type: "string" },
      summary: { type: "string" },
      fields: { type: "object", additionalProperties: { type: "string" } },
      items: { type: "array", maxItems: 200, items: { type: "object", additionalProperties: true, description: "One email or project cell lock target." } },
    }),
  },
  {
    name: "propose_data_repair",
    permission: "propose-then-confirm",
    args: "{\"rationale?\":\"string\",\"mode\":\"smart_layered_audit\"|\"full_reclean\"|\"clean_tags_only\"|\"config_checkpoint_only\"|\"resume_paused\",\"range?\":\"7d\"|\"30d\"|\"90d\"|\"all\"|\"selected\"|\"filtered\",\"useCurrentFilter?\":boolean,\"scope?\":\"current_filtered\",\"accountId?\":\"string\",\"overwriteManualLocks?\":boolean,\"createCheckpointNote?\":\"string\",\"accountMinDates?\":{\"accountId\":\"YYYY-MM-DD\"}}",
    summary: "Propose a layered AI audit & repair, full re-clean, tag-health cleanup, checkpoint/earliest-date save, or resume a paused repair for local mail extractions and tags. Set range filtered, useCurrentFilter true, or scope current_filtered to repair the messages matched by the current page filter. Never modifies existing briefings or original mail.",
    returns: "Data repair confirmation card with matched candidate count, sample titles, and safety summary; executes only after user confirmation",
    parameters: objectSchema({
      rationale: { type: "string" },
      mode: { type: "string", enum: ["smart_layered_audit", "full_reclean", "clean_tags_only", "config_checkpoint_only", "resume_paused"] },
      range: { type: "string", enum: ["7d", "30d", "90d", "all", "selected", "filtered"] },
      useCurrentFilter: { type: "boolean", description: "Repair the current page filter result set." },
      scope: { type: "string", enum: ["current_filtered"], description: "Current page filter result set." },
      accountId: { type: "string" },
      overwriteManualLocks: { type: "boolean" },
      createCheckpointNote: { type: "string" },
      accountMinDates: { type: "object", additionalProperties: { type: "string" } },
    }),
  },
  {
    name: "propose_email_governance",
    permission: "propose-then-confirm",
    args: "{\"action?\":\"set_ignored\"|\"acknowledge_radar\",\"emailIds?\":string[],\"ignored?\":boolean,\"itemIds?\":string[],\"acknowledged?\":boolean,\"acknowledgeAllVisible?\":boolean,\"allVisible?\":boolean,\"selectAll?\":boolean,\"excludeIds?\":string[],\"excludeKeywords?\":string[],\"radarScope?\":\"displayed\"|\"all_unacknowledged\",\"useCurrentFilter?\":boolean,\"scope?\":\"current_filtered\",\"range?\":\"filtered\",\"operations?\":object[]} (a single flat action object is also accepted)",
    summary: "Prepare to ignore or restore messages (set_ignored) and to acknowledge or restore Home high-priority radar alerts (acknowledge_radar) in one confirmation card. acknowledge_radar supports exclusion cleanup: acknowledgeAllVisible (aliases allVisible, selectAll) with excludeIds and excludeKeywords keeps every matching reminder unacknowledged, and supplying one or more non-empty exclude entries without explicit ids is treated as acknowledgeAllVisible. set_ignored can target the current page filter set with useCurrentFilter (or scope current_filtered / range filtered). acknowledge_radar also accepts radarScope displayed or all_unacknowledged to switch between the Home panel subset and the full unacknowledged backlog; excludeIds and excludeKeywords always filter the full target set, and large batches run in chunked transactions.",
    returns: "A pending governance proposal with the action type, matched message and item counts, affected accounts, a neutralized subject sample, and for radar the full lists of alerts that will be acknowledged versus kept. Nothing is written until the user confirms, and the change is fully undoable by card or conversation rollback.",
    parameters: objectSchema({
      action: { type: "string", enum: ["set_ignored", "acknowledge_radar"] },
      emailIds: { type: "array", items: { type: "string" } },
      ignored: { type: "boolean" },
      itemIds: { type: "array", items: { type: "string" } },
      acknowledged: { type: "boolean" },
      acknowledgeAllVisible: { type: "boolean" },
      allVisible: { type: "boolean" },
      selectAll: { type: "boolean" },
      excludeIds: { type: "array", items: { type: "string" } },
      excludeKeywords: { type: "array", maxItems: 100, items: { type: "string" } },
      radarScope: { type: "string", enum: ["displayed", "all_unacknowledged"], description: "Home panel subset or the full unacknowledged backlog." },
      useCurrentFilter: { type: "boolean" },
      scope: { type: "string", enum: ["current_filtered"] },
      range: { type: "string", enum: ["filtered"] },
      operations: { type: "array", items: { type: "object", additionalProperties: true } },
    }),
  },
  {
    name: "propose_project_manage",
    permission: "propose-then-confirm",
    args: "{\"action?\":\"create_project\"|\"update_project\"|\"bind_or_exclude_emails\"|\"include_emails\"|\"exclude_emails\"|\"set_project_ignored\"|\"delete_project\",\"operations?\":object[]} (a single flat action object is also accepted)",
    summary: "Prepare a tracked project lifecycle change: create or update name, description, keywords, linked rules, color, manual stage, and status label; bind or exclude messages; ignore or restore a project; or delete a project with a high-risk confirmation. At most 20 operations and 500 message bindings per call.",
    returns: "A pending project proposal with a localized operation list. Project deletion is highlighted as high risk and detaches event chains into free chains. On confirm the changes are written with a one-click undo and conversation rollback.",
    parameters: objectSchema({
      action: { type: "string", enum: ["create_project", "update_project", "bind_or_exclude_emails", "include_emails", "exclude_emails", "set_project_ignored", "delete_project"] },
      operations: { type: "array", maxItems: 20, items: { type: "object", additionalProperties: true } },
    }),
  },
  {
    name: "propose_workspace_preferences",
    permission: "propose-then-confirm",
    args: "{\"theme?\":\"light\"|\"dark\"|\"system\",\"accentColor?\":string,\"resetAccentColor?\":boolean,\"autoReportOnStartup?\":boolean,\"ignoredDisplayMode?\":\"collapsed\"|\"hidden\",\"uiLocale?\":\"zh-CN\"|\"en-US\",\"ui_locale?\":string,\"outputLanguage?\":string,\"output_language?\":string,\"timezone?\":string,\"userContext?\":string,\"user_context?\":string,\"positiveFeedback?\":string|string[],\"positive_feedback?\":string|string[],\"negativeFeedback?\":string|string[],\"negative_feedback?\":string|string[],\"autoVisionForImageOnly?\":boolean,\"auto_vision_for_image_only?\":boolean,\"maxTagsPerEmail?\":number,\"max_tags_per_email?\":number,\"eventChainMode?\":\"auto\"|\"update_only\",\"event_chain_mode?\":string,\"includedFolderTypes?\":(\"inbox\"|\"sent\"|\"archives\"|\"custom\")[],\"included_folder_types?\":string[],\"blockedSenders?\":string[],\"blocked_senders?\":string[],\"addBlockedSenders?\":string[],\"removeBlockedSenders?\":string[],\"rationale?\":\"string\"}",
    summary: "Prepare every safe workspace preference in one confirmation card. Appearance and reading: light, dark, or system theme; a preset name or #RRGGBB accent color; startup briefing; ignored-mail display. Global preferences: interface locale, output language, timezone (common city aliases are normalized), user context, positive and negative feedback, auto image-only vision, max tags per email, event chain mode, included folder types, and blocked senders with add or remove convenience lists. Both camelCase and snake_case keys are accepted. Auto-approve for locked modifications and every secret, endpoint, key, or model binding are physically rejected.",
    returns: "A pending preferences proposal that shows each setting's before and after. Invalid values are rejected. On confirm the UI preferences and global configuration are written atomically with a one-click undo and conversation rollback.",
    parameters: objectSchema({
      theme: { type: "string", enum: ["light", "dark", "system"] },
      accentColor: { type: "string" },
      resetAccentColor: { type: "boolean" },
      autoReportOnStartup: { type: "boolean" },
      ignoredDisplayMode: { type: "string", enum: ["collapsed", "hidden"] },
      uiLocale: { type: "string", enum: ["zh-CN", "en-US"] },
      ui_locale: { type: "string" },
      outputLanguage: { type: "string" },
      output_language: { type: "string" },
      timezone: { type: "string" },
      userContext: { type: "string" },
      user_context: { type: "string" },
      positiveFeedback: { type: ["string", "array"], items: { type: "string" } },
      positive_feedback: { type: ["string", "array"], items: { type: "string" } },
      negativeFeedback: { type: ["string", "array"], items: { type: "string" } },
      negative_feedback: { type: ["string", "array"], items: { type: "string" } },
      autoVisionForImageOnly: { type: "boolean" },
      auto_vision_for_image_only: { type: "boolean" },
      maxTagsPerEmail: { type: "number", minimum: 1, maximum: 60 },
      max_tags_per_email: { type: "number", minimum: 1, maximum: 60 },
      eventChainMode: { type: "string", enum: ["auto", "update_only"] },
      event_chain_mode: { type: "string" },
      includedFolderTypes: { type: "array", items: { type: "string", enum: ["inbox", "sent", "archives", "custom"] } },
      included_folder_types: { type: "array", items: { type: "string" } },
      blockedSenders: { type: "array", items: { type: "string" } },
      blocked_senders: { type: "array", items: { type: "string" } },
      addBlockedSenders: { type: "array", items: { type: "string" } },
      removeBlockedSenders: { type: "array", items: { type: "string" } },
      rationale: { type: "string" },
    }),
  },
  {
    name: "read_workspace_maintenance",
    permission: "read-only",
    args: "{\"section?\":\"all\"|\"blocked_reimport\"|\"checkpoints\"|\"briefings\"|\"radar\",\"accountId?\":string,\"keyword?\":string,\"diffCheckpointId?\":string,\"limit?\":number}",
    summary: "Read blocked re-import records, saved configuration checkpoints, current and historical briefings, and the Home radar, optionally filtered by account or keyword, and preview the difference between a saved checkpoint and the current workspace. limit defaults to 20 and is clamped to 1..50.",
    returns: "Blocked re-import records, checkpoint notes with lock state and an optional structured difference summary, briefing totals with the latest briefing detail and a history list, and active versus acknowledged radar reminders, with all mail and briefing text neutralized and fenced as untrusted data. Never exposes API keys.",
    parameters: objectSchema({
      section: { type: "string", enum: ["all", "blocked_reimport", "checkpoints", "briefings", "radar"] },
      accountId: { type: "string" },
      keyword: { type: "string" },
      diffCheckpointId: { type: "string" },
      limit: { type: "number", minimum: 1, maximum: 50 },
    }),
  },
  {
    name: "read_radar",
    permission: "read-only",
    args: "{ includeAcknowledged?: boolean; radarScope?: \"displayed\" | \"all_unacknowledged\"; limit?: number }",
    summary: "Read Home high-priority radar reminders from the same source as the Home radar and the live screen digest, split into active alerts and previously acknowledged alerts. Each entry carries itemId, emailId, title, sender, deadline, priority, and whether it is a one-time code.",
    returns: "Active and acknowledged radar entries, every title neutralized and fenced as untrusted data. includeAcknowledged defaults to true; limit defaults to 25 and is clamped to 1..50.",
    parameters: objectSchema({
      includeAcknowledged: { type: "boolean", description: "Include already acknowledged radar alerts. Defaults to true." },
      radarScope: { type: "string", enum: ["displayed", "all_unacknowledged"], description: "Read the Home panel subset or the full unacknowledged backlog." },
      limit: { type: "number", minimum: 1, maximum: 50, description: "Per-list cap. Defaults to 25." },
    }),
  },
  {
    name: "propose_workspace_maintenance",
    permission: "propose-then-confirm",
    args: "{\"action\":\"remove_blocked_reimport\"|\"remove_tombstones\"|\"clear_all_blocked_reimport\"|\"clear_all_tombstones\"|\"set_checkpoint_pinned\"|\"restore_checkpoint\"|\"delete_briefings\",\"emailIds?\":string[],\"checkpointId?\":string,\"pinned?\":boolean,\"reportIds?\":string[],\"olderThanDays?\":number,\"keepLatestCount?\":number,\"clearLastReportCheckpoint?\":boolean,\"deleteAll?\":boolean}",
    summary: "Prepare a workspace maintenance change: remove selected blocked re-import records (at most 500), clear all blocked re-import records (at most 2000), lock or unlock a saved checkpoint, restore a saved checkpoint with a structured difference preview, or delete historical briefings by ids, age, or keep-latest count (optionally clearing the daily checkpoint). A blind full briefing wipe is rejected unless deleteAll is explicitly true.",
    returns: "A pending maintenance proposal with a difference preview and, for briefing deletion, the number removed, the number kept, and a title/time sample. Before deleting briefings, the full stored reports are snapshotted into the conversation delta so card undo and conversation rollback restore every briefing. Nothing is written until the user confirms.",
    parameters: objectSchema({
      action: { type: "string", enum: ["remove_blocked_reimport", "remove_tombstones", "clear_all_blocked_reimport", "clear_all_tombstones", "set_checkpoint_pinned", "restore_checkpoint", "delete_briefings"] },
      emailIds: { type: "array", maxItems: 2000, items: { type: "string" } },
      checkpointId: { type: "string" },
      pinned: { type: "boolean" },
      reportIds: { type: "array", maxItems: 1000, items: { type: "string" } },
      olderThanDays: { type: "number", minimum: 1, maximum: 36500 },
      keepLatestCount: { type: "number", minimum: 0, maximum: 1000 },
      clearLastReportCheckpoint: { type: "boolean" },
      deleteAll: { type: "boolean" },
    }),
  },
];

export const READ_ONLY_TOOL_NAMES: readonly ToolName[] = COPILOT_TOOL_SPECS
  .filter((spec) => spec.permission === "read-only")
  .map((spec) => spec.name);

export function buildCopilotOpenAiTools(): OpenAiToolDef[] {
  return COPILOT_TOOL_SPECS.map((spec) => ({
    type: "function",
    function: {
      name: spec.name,
      description: `[${spec.permission}] ${spec.summary}`,
      parameters: spec.parameters,
    },
  }));
}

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