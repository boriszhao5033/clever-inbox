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
const EVENT_CHAIN_STAGE_ENUM = [...STAGES, "auto"] as const;
const PROMPT_STAGES = ["stage1_screening", "stage2_extraction", "stage3_briefing"] as const;
const EVENT_CHAIN_ACTIONS = [
  "add_standalone_event", "update_chain_status", "update_project_status", "create_chain", "rename_chain",
  "archive_chain", "merge_chains", "split_chain", "bind_emails", "unbind_emails", "move_and_reorder",
  "set_chain_mode", "update_event_node", "delete_event_node", "clean_junk_chains", "delete_chains",
  "batch_remove_nodes",
] as const;
const PROJECT_MANAGE_ACTIONS = [
  "create_project", "update_project", "bind_or_exclude_emails", "include_emails", "exclude_emails",
  "set_project_ignored", "delete_project",
] as const;
const GOVERNANCE_ACTIONS = ["set_ignored", "acknowledge_radar"] as const;
const RULE_OPERATIONS = ["add_rule", "update_rule", "delete_rule", "toggle_rule", "update_global"] as const;
const CLEANUP_STAGES = ["unprocessed", "tier1_only", "failed", "tier2_done"] as const;

function objectSchema(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: "object", properties, additionalProperties: true };
}

function stringArray(description?: string): Record<string, unknown> {
  return description === undefined
    ? { type: "array", items: { type: "string" } }
    : { type: "array", items: { type: "string" }, description };
}

function operationSchema(properties: Record<string, unknown>): Record<string, unknown> {
  return { type: "object", properties, required: ["action"], additionalProperties: true };
}

const RULE_CUSTOM_FIELD_SCHEMA = objectSchema({
  key: { type: "string", description: "Stable field key." },
  label: { type: "string", description: "Human-readable field label." },
  type: { type: "string", enum: ["string", "datetime", "number", "url", "boolean"] },
  required: { type: "boolean" },
  exact_verify: { type: "boolean" },
  hint: { type: "string" },
});

const RULE_FIELDS = {
  name: { type: "string" },
  enabled: { type: "boolean" },
  override_spam: { type: "boolean" },
  priority: { type: "string", enum: [...PRIORITIES] },
  match_hint: { type: "string" },
  display_mode: { type: "string", enum: ["alert_card", "table_row", "compact_list"] },
  custom_fields: { type: "array", items: RULE_CUSTOM_FIELD_SCHEMA },
  color: { type: "string", description: "#RRGGBB color, or an empty string to clear it." },
  fixed_briefing_prefix: { type: "boolean" },
};

const RULE_SCHEMA = objectSchema({
  id: { type: "string" },
  ...RULE_FIELDS,
});

const PATCH_OPERATION_SCHEMA = objectSchema({
  op: { type: "string", enum: [...RULE_OPERATIONS] },
  rule_id: { type: "string", description: "Target rule id for update_rule, toggle_rule, and delete_rule." },
  ruleId: { type: "string", description: "Alias for rule_id." },
  enabled: { type: "boolean", description: "Target enabled state for toggle_rule." },
  rule: { ...RULE_SCHEMA, description: "Complete rule object for add_rule." },
  changes: objectSchema({
    ...RULE_FIELDS,
    theme: { type: "string", enum: ["light", "dark", "system"] },
    accentColor: { type: "string" },
    autoReportOnStartup: { type: "boolean" },
    ignoredDisplayMode: { type: "string", enum: ["collapsed", "hidden"] },
  }),
});

const EVENT_CHAIN_OPERATION_SCHEMA = operationSchema({
  action: { type: "string", enum: [...EVENT_CHAIN_ACTIONS], description: "Event chain action name." },
  chainId: { type: "string", description: "Target chain id." },
  chainIds: stringArray("ONLY for targeting a few specific chains; NEVER pass truncated preview chainIds for bulk or filter-based deletions. For bulk deletion pass filter parameters and omit chainIds."),
  sourceChainIds: stringArray("merge_chains or split_chain source chain ids."),
  sourceChainId: { type: "string", description: "Single source chain id alias." },
  targetChainId: { type: "string", description: "merge_chains target chain id." },
  projectId: { type: "string", description: "Project id or name, or \"free\" for free event chains." },
  projectName: { type: "string", description: "Project name alias." },
  topicKey: { type: "string", description: "Stable topic key used to locate a chain when chainId is unknown." },
  chainTitle: { type: "string", description: "Chain title used as a locator alias." },
  title: { type: "string", description: "New or updated title." },
  newTitle: { type: "string", description: "Renamed title for split_chain or rename_chain." },
  mergedTitle: { type: "string", description: "Title for the merged chain." },
  stage: { type: "string", enum: [...EVENT_CHAIN_STAGE_ENUM], description: "Canonical stage, or auto to let the system decide." },
  statusLabel: { type: "string", description: "Custom status badge label." },
  color: { type: "string", description: "#RRGGBB project color, or an empty string to clear it." },
  residualNote: { type: "string", description: "Residual note shown on the chain." },
  note: { type: "string", description: "Progress node note text." },
  occurredAt: { type: "string", description: "ISO timestamp for the progress node." },
  archived: { type: "boolean", description: "Archive or restore flag." },
  manualRank: { type: "number", description: "Manual ordering rank." },
  mode: { type: "string", enum: ["auto", "update_only"], description: "Chain creation or discovery mode." },
  seedEmailId: { type: "string", description: "create_chain seed message id." },
  autoBackfillRelated: { type: "boolean", description: "create_chain: also bind related messages." },
  relatedEmailIds: stringArray("create_chain: extra related message ids."),
  emailIds: stringArray("bind_emails, unbind_emails, split_chain, or create_chain message ids."),
  nodeId: { type: "string", description: "Single progress node id for update_event_node or delete_event_node." },
  nodeIds: stringArray("batch_remove_nodes or split_chain progress node ids."),
  nodeQuery: { type: "string", description: "batch_remove_nodes node text locator." },
  query: { type: "string", description: "Fuzzy chain text filter for delete_chains." },
  onlyInactive14d: { type: "boolean", description: "delete_chains: only chains idle for the inactive day cutoff." },
  inactiveDays: { type: "number", description: "delete_chains: inactive day cutoff; defaults to 14." },
  olderThanDays: { type: "number", description: "Alias for inactiveDays." },
  staleOnly: { type: "boolean", description: "Alias for onlyInactive14d." },
  excludeKeywords: stringArray("delete_chains: skip chains whose title, topic, status, or project name contains a keyword, e.g. [\"UNSW\", \"学校\"]."),
  excludeChainIds: stringArray("delete_chains: explicit chain ids to skip."),
  onlyFreeChains: { type: "boolean", description: "delete_chains: only free chains." },
  stages: { type: "array", items: { type: "string", enum: [...STAGES] }, description: "delete_chains stage filter." },
  includeArchived: { type: "boolean", description: "delete_chains: include archived chains." },
  removeNodeIds: stringArray("merge_chains only: node ids explicitly dropped during the merge."),
  excludeNodeIds: stringArray("merge_chains only: alias for removeNodeIds."),
  removeNodeKeywords: stringArray("merge_chains only: lowercase node keywords explicitly dropped during the merge."),
  excludeNodeKeywords: stringArray("merge_chains only: alias for removeNodeKeywords."),
});

const PROJECT_MANAGE_OPERATION_SCHEMA = operationSchema({
  action: { type: "string", enum: [...PROJECT_MANAGE_ACTIONS], description: "Project lifecycle action." },
  projectId: { type: "string", description: "Project id or name." },
  projectName: { type: "string", description: "Project name locator alias." },
  name: { type: "string", description: "Project name for create_project, or a new name for update_project." },
  setName: { type: "string", description: "Project set label." },
  description: { type: "string", description: "Project description." },
  keywordFilters: stringArray("Project keyword filters."),
  linkedRuleIds: stringArray("Linked category rule ids or names."),
  color: { type: "string", description: "#RRGGBB color, or an empty string to clear it." },
  manualStage: { type: "string", enum: [...EVENT_CHAIN_STAGE_ENUM], description: "Manual project stage, or auto." },
  manualStatusLabel: { type: "string", description: "Manual status badge label." },
  isIgnored: { type: "boolean", description: "Ignore or restore flag for set_project_ignored." },
  ignored: { type: "boolean", description: "Alias for isIgnored." },
  emailIds: stringArray("Message ids for include_emails or exclude_emails."),
  includeEmailIds: stringArray("Messages to include in the project."),
  excludeEmailIds: stringArray("Messages to exclude from the project."),
  removeIncludedEmailIds: stringArray("Messages to remove from the included set."),
  removeExcludedEmailIds: stringArray("Messages to remove from the excluded set."),
});

const GOVERNANCE_OPERATION_SCHEMA = operationSchema({
  action: { type: "string", enum: [...GOVERNANCE_ACTIONS], description: "Governance action." },
  emailIds: stringArray("Target message ids."),
  itemIds: stringArray("Target extracted item ids."),
  ignored: { type: "boolean", description: "set_ignored: true to ignore, false to restore." },
  useCurrentFilter: { type: "boolean", description: "set_ignored: target the current page filter result set." },
  acknowledged: { type: "boolean", description: "acknowledge_radar: true to acknowledge, false to restore." },
  acknowledgeAllVisible: { type: "boolean", description: "acknowledge_radar: acknowledge the whole target scope except excludes." },
  allVisible: { type: "boolean", description: "Alias for acknowledgeAllVisible." },
  selectAll: { type: "boolean", description: "Alias for acknowledgeAllVisible." },
  radarScope: { type: "string", enum: ["displayed", "all_unacknowledged"], description: "Home panel subset or the full unacknowledged backlog." },
  excludeIds: stringArray("Radar acknowledge: item or message ids to keep unacknowledged."),
  excludeKeywords: stringArray("Radar acknowledge: keywords of items to keep unacknowledged."),
  scope: { type: "string", enum: ["current_filtered"], description: "Alias for useCurrentFilter." },
  range: { type: "string", enum: ["filtered"], description: "Alias for useCurrentFilter." },
});

const LOCKED_EDIT_ITEM_SCHEMA = objectSchema({
  targetType: { type: "string", enum: ["email", "project_cell"], description: "Email or project table cell target." },
  action: { type: "string", enum: ["lock", "unlock"], description: "Lock or unlock the target." },
  mode: { type: "string", enum: ["lock", "unlock"], description: "Alias for action; also accepted as mode." },
  emailId: { type: "string", description: "Email id for an email target." },
  ruleId: { type: ["string", "null"], description: "Category rule id, or null to clear the category." },
  priority: { type: "string", enum: [...PRIORITIES] },
  importanceScore: { type: "number" },
  title: { type: "string" },
  summary: { type: "string" },
  addTags: stringArray("Tags to add to the locked value."),
  removeTags: stringArray("Tags to remove from the locked value."),
  extraTags: stringArray("Extra tags to lock."),
  fields: { type: "object", additionalProperties: { type: "string" }, description: "Extracted field key/value pairs." },
  lockedFields: stringArray("Field keys to lock."),
  unlockFields: stringArray("Field keys to unlock."),
  projectId: { type: "string", description: "Project id for a project_cell target." },
  rowId: { type: "string", description: "Project table row id for a project_cell target." },
  colKey: { type: "string", description: "Project table column key for a project_cell target." },
  value: { type: "string", description: "New value for a project_cell target." },
});

const PROJECT_COLUMN_SCHEMA = objectSchema({
  key: { type: "string" },
  label: { type: "string" },
  hidden: { type: "boolean" },
});

const PROJECT_ROW_SCHEMA = objectSchema({
  id: { type: "string" },
  emailId: { type: "string" },
  cells: { type: "object", additionalProperties: true },
  highlight: { type: "string", enum: ["emerald", "amber", "none"] },
});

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
    args: "{ query?: string; sender?: string; ruleId?: string; ruleIds?: string[]; priorities?: (\"high\"|\"medium\"|\"low\")[]; fromDate?: string; dateFrom?: string; toDate?: string; dateTo?: string; hasAttachments?: boolean; onlyLocked?: boolean; accountId?: string | null; limit?: number }",
    summary: "Search locally cached messages by fuzzy multi-word text plus sender, category, priority, date, attachment, lock, and account filters. Reads local data only.",
    returns: "A ranked list with subject, sender, date, and a short excerpt. limit defaults to 8 and is clamped to 1..20. When Summary.hasMore is true the preview is truncated and must not be reused as an explicit id list for bulk operations.",
    parameters: objectSchema({
      query: { type: "string", description: "Fuzzy multi-word text query." },
      sender: { type: "string", description: "Sender substring filter." },
      ruleId: { type: "string", description: "Legacy single category id filter." },
      ruleIds: stringArray("Match one or more of these category ids."),
      priorities: { type: "array", items: { type: "string", enum: [...PRIORITIES] }, description: "Priority filter." },
      fromDate: { type: "string", description: "Inclusive ISO date lower bound (YYYY-MM-DD)." },
      dateFrom: { type: "string", description: "Alias for fromDate." },
      toDate: { type: "string", description: "Inclusive ISO date upper bound (YYYY-MM-DD)." },
      dateTo: { type: "string", description: "Alias for toDate." },
      hasAttachments: { type: "boolean", description: "Only messages that carry attachments." },
      onlyLocked: { type: "boolean", description: "Only messages with a saved locked modification." },
      accountId: { type: ["string", "null"], description: "Restrict to one account id." },
      limit: { type: "number", minimum: 1, maximum: 20, description: "Result cap. Defaults to 8." },
    }),
  },
  {
    name: "propose_rule_patch",
    permission: "propose-then-confirm",
    args: "{ patch: { patch_version?: number, summary: string, operations: PatchOperation[] } } where PatchOperation is add_rule { op, rule }, update_rule { op, rule_id, changes }, toggle_rule { op, rule_id, enabled }, delete_rule { op, rule_id }, or update_global { op, changes }. A rule object needs id, name, enabled, override_spam, priority (high|medium|low), match_hint, display_mode (alert_card|table_row|compact_list), custom_fields (array), and optional color (#RRGGBB).",
    summary: "Prepare a rule configuration change as a pending proposal (at most 50 patch operations per call). For a change to category routing or priority, update_rule with a partial changes object on an existing rule id from the active rules snapshot is usually the smallest correct patch; add_rule needs the complete rule object. Users review each operation and choose a history rerun scope before applying; applied changes can be rolled back by snapshot.",
    returns: "A pending proposal with localized diffs and selectable operation indices. Nothing is written until the user confirms.",
    parameters: objectSchema({
      patch: {
        type: "object",
        description: "Patch plan with patch_version, summary, and operations.",
        properties: {
          patch_version: { type: "number", description: "Patch format version. Defaults to 1." },
          summary: { type: "string", description: "Short human-readable summary." },
          operations: { type: "array", maxItems: 50, items: PATCH_OPERATION_SCHEMA, description: "At most 50 patch operations." },
        },
        required: ["operations"],
        additionalProperties: true,
      },
    }),
  },
  {
    name: "write_memory",
    permission: "propose-then-confirm",
    args: "{ id?: string; title: string; content: string; scope?: MemoryScope; pinned?: boolean }",
    summary: "Prepare a long-term memory note. Title is capped at 120 characters and content at 2000 characters. Users confirm before it is saved and get a one-click undo toast.",
    returns: "A pending proposal preview. On confirmation the note is written and an undo snapshot is retained.",
    parameters: objectSchema({
      id: { type: "string", description: "Existing note id to update; omit to create a new note." },
      title: { type: "string", maxLength: 120, description: "Note title." },
      content: { type: "string", maxLength: 2000, description: "Note body." },
      scope: { type: "string", description: "global, chat_only, project:<id or name>, or rule:<id or name>." },
      pinned: { type: "boolean", description: "Whether the note is pinned." },
    }),
  },
  {
    name: "organize_project_table",
    permission: "propose-then-confirm",
    args: "{ projectId?: string | null; projectName?: string; setName?: string; mode?: \"replace_table\" | \"patch_table\"; columns?: ProjectColumn[]; rows?: ProjectRow[]; upsertColumns?: ProjectColumn[]; deleteColumnKeys?: string[]; upsertRows?: ProjectRow[]; updateCells?: { rowId: string; colKey: string; value: string }[]; deleteRowIds?: string[] }",
    summary: "Prepare a comparison table for a tracked project, optionally assigning the project set name (at most 30 columns and 300 rows per call). Supports a full replace_table rewrite or an incremental patch_table update of columns, rows, cells, and deleted rows. Locked modification cells are preserved on refresh and the model cannot mark cells as locked.",
    returns: "A pending table proposal. On confirmation the project is created or refreshed with manual cell protection.",
    parameters: objectSchema({
      projectId: { type: ["string", "null"], description: "Target project id, or null to create." },
      projectName: { type: "string", description: "Project name when creating." },
      setName: { type: "string", description: "Optional project set label." },
      mode: { type: "string", enum: ["replace_table", "patch_table"], description: "Rewrites the whole table or patches it incrementally." },
      columns: { type: "array", maxItems: 30, items: PROJECT_COLUMN_SCHEMA, description: "Full column list for replace_table." },
      rows: { type: "array", maxItems: 300, items: PROJECT_ROW_SCHEMA, description: "Full row list for replace_table." },
      upsertColumns: { type: "array", maxItems: 30, items: PROJECT_COLUMN_SCHEMA, description: "Columns to add or update in patch_table." },
      deleteColumnKeys: { type: "array", maxItems: 30, items: { type: "string" } },
      upsertRows: { type: "array", maxItems: 300, items: PROJECT_ROW_SCHEMA, description: "Rows to add or update in patch_table." },
      updateCells: { type: "array", maxItems: 3000, items: objectSchema({ rowId: { type: "string" }, colKey: { type: "string" }, value: { type: "string" } }) },
      deleteRowIds: { type: "array", maxItems: 300, items: { type: "string" } },
    }),
  },
  {
    name: "generate_custom_report",
    permission: "propose-then-confirm",
    args: "{ timeScope?: \"since_last_report\"|\"today\"|\"7d\"|\"30d\"|\"90d\"|\"date_range\"|\"batch\"|\"all\" | ReportTimeScope; scope?: string; fromTs?: number; toTs?: number; fromDate?: string; toDate?: string; batchId?: string; filters?: ReportFilters; advanceDailyCheckpoint?: boolean; scopeLabel?: string; customInstruction?: string }",
    summary: "Prepare a custom briefing job over the full range of time scopes: since the last briefing, local today, the last 7, 30, or 90 days, an explicit date range, one sync batch, or all messages. Aliases such as scope, since, last_7_days, last_30_days, and last_90_days are accepted. filters narrows rules, accounts, senders, keywords, and excluded messages. Set advanceDailyCheckpoint to true to also move the daily briefing progress point after generation (default false). customInstruction is capped at 4000 characters.",
    returns: "A pending briefing proposal with entry and token estimates. On confirmation a stored report is generated; the daily checkpoint advances only when advanceDailyCheckpoint is true, and card undo restores the previous checkpoint.",
    parameters: objectSchema({
      timeScope: { type: "string", enum: ["since_last_report", "today", "7d", "30d", "90d", "date_range", "batch", "all"], description: "Time scope mode." },
      scope: { type: "string", description: "Alias for timeScope." },
      fromTs: { type: "number", description: "Start timestamp for a date range." },
      toTs: { type: "number", description: "End timestamp for a date range." },
      fromDate: { type: "string", description: "YYYY-MM-DD start for date_range." },
      toDate: { type: "string", description: "YYYY-MM-DD end for date_range." },
      batchId: { type: "string", description: "Sync batch id for batch mode." },
      filters: objectSchema({
        ruleIds: stringArray("Only messages matched by these category ids."),
        accountIds: stringArray("Only messages from these account ids."),
        senderQueries: stringArray("Sender substring filters."),
        eventKeyword: { type: "string", description: "Fuzzy event keyword filter." },
        excludeEmailIds: stringArray("Message ids to exclude."),
        excludeIgnored: { type: "boolean", description: "Exclude ignored messages." },
        priorities: { type: "array", items: { type: "string", enum: [...PRIORITIES] }, description: "Priority filter alias." },
        keyword: { type: "string", description: "Keyword alias for eventKeyword." },
        sender: { type: "string", description: "Sender alias for senderQueries." },
      }),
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
    returns: "A pending cleanup proposal with frozen matched IDs, stage counts, and sample titles. On confirmation local records are cleared in the chosen mode. When a preview reports hasMore true, pass filter fields instead of the truncated preview emailIds.",
    parameters: objectSchema({
      stages: { type: "array", items: { type: "string", enum: [...CLEANUP_STAGES] } },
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
      emailIds: { type: "array", maxItems: 2000, items: { type: "string" }, description: "Explicit message ids. Only for a few specific messages; never pass truncated preview ids for a bulk cleanup." },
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
    args: "{ projectId?: string | null; onlyFreeChains?: boolean; stages?: (\"urgent\"|\"active\"|\"planning\"|\"mostly_done\"|\"completed\")[]; query?: string; onlyInactive14d?: boolean; staleOnly?: boolean; inactiveDays?: number; olderThanDays?: number; excludeKeywords?: string[]; includeNodes?: boolean; includeArchived?: boolean; limit?: number }",
    summary: "Read tracked event chains and their progress nodes, including offline manual or assistant progress nodes, partitioned active first. Supports project, free-chain, stage, fuzzy text, and inactivity filters. When the preview reports hasMore true, NEVER pass the truncated chainIds to a later bulk delete; pass the same filter parameters to propose_event_chain_update delete_chains instead.",
    returns: "Partitioned event chain summaries with project status, status badges, inactivity flags, chain and node ids, manual markers, and recent node timelines. limit defaults to 20 and is capped at 200. Mail-derived text is fenced as untrusted data.",
    parameters: objectSchema({
      projectId: { type: ["string", "null"], description: "Restrict to one project id or name, or to free chains when null." },
      onlyFreeChains: { type: "boolean", description: "Only free event chains." },
      stages: { type: "array", items: { type: "string", enum: [...STAGES] }, description: "Stage filter." },
      query: { type: "string", description: "Fuzzy text filter." },
      onlyInactive14d: { type: "boolean", description: "Only chains idle for the inactivity cutoff." },
      staleOnly: { type: "boolean", description: "Alias for onlyInactive14d." },
      inactiveDays: { type: "number", minimum: 0, description: "Inactivity day cutoff; defaults to 14." },
      olderThanDays: { type: "number", minimum: 0, description: "Alias for inactiveDays." },
      excludeKeywords: stringArray("Skip chains whose title, topic, status, or project name contains a keyword."),
      includeNodes: { type: "boolean", description: "Include recent progress nodes. Defaults to true." },
      includeArchived: { type: "boolean", description: "Include archived chains." },
      limit: { type: "number", minimum: 1, maximum: 200, description: "Preview cap. Defaults to 20, maximum 200." },
    }),
  },
  {
    name: "propose_event_chain_update",
    permission: "propose-then-confirm",
    args: "{ rationale?: string; operations: ({ action: \"add_standalone_event\"|\"update_chain_status\"|\"update_project_status\"|\"create_chain\"|\"rename_chain\"|\"archive_chain\"|\"merge_chains\"|\"split_chain\"|\"bind_emails\"|\"unbind_emails\"|\"move_and_reorder\"|\"set_chain_mode\"|\"update_event_node\"|\"delete_event_node\"|\"clean_junk_chains\"|\"delete_chains\"|\"batch_remove_nodes\"; ... })[] } (a single flat action object is also accepted). For delete_chains pass onlyInactive14d, onlyFreeChains, projectId, stages, includeArchived, excludeChainIds, excludeKeywords, query, inactiveDays/olderThanDays/staleOnly; do NOT pass truncated preview chainIds for bulk deletion.",
    summary: "Prepare event chain changes: log offline progress, switch auto or update-only mode, update chain or project status with optional colors, create chains (blank or from a seed email with related backfill), edit or delete nodes, split or merge chains (optionally dropping named nodes explicitly listed through removeNodeIds, excludeNodeIds, removeNodeKeywords, or excludeNodeKeywords), clean junk chains, bind or unbind messages, and move chains between projects with ordering. delete_chains matches the full table by server-side filter (up to 5000 chains in chunked transactions) and writes a suppression marker so the same affair never auto-revives; original mail and local mail summaries stay untouched. chainIds is only for a few specific chains the user named, never for bulk deletion from a truncated preview. Each event chain holds at most 100 progress nodes; operations that would exceed the limit are rejected.",
    returns: "A localized confirmation card listing every operation. On confirm the changes are written and a one-click undo plus conversation rollback snapshot are retained. Original mail is never deleted.",
    parameters: objectSchema({
      rationale: { type: "string" },
      operations: { type: "array", maxItems: 40, items: EVENT_CHAIN_OPERATION_SCHEMA, description: "Event chain operations. A single flat action object is also accepted." },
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
      priority: { type: "string", enum: [...PRIORITIES] },
      title: { type: "string" },
      summary: { type: "string" },
      fields: { type: "object", additionalProperties: { type: "string" } },
      items: { type: "array", maxItems: 200, items: LOCKED_EDIT_ITEM_SCHEMA, description: "Email or project cell lock targets." },
    }),
  },
  {
    name: "propose_data_repair",
    permission: "propose-then-confirm",
    args: "{\"rationale?\":\"string\",\"mode\":\"smart_layered_audit\"|\"full_reclean\"|\"clean_tags_only\"|\"config_checkpoint_only\"|\"resume_paused\",\"range?\":\"7d\"|\"30d\"|\"90d\"|\"all\"|\"selected\"|\"filtered\",\"useCurrentFilter?\":boolean,\"scope?\":\"current_filtered\",\"accountId?\":\"string\",\"emailIds?\":string[],\"explicitEmailIds?\":string[],\"overwriteManualLocks?\":boolean,\"checkpointNote?\":\"string\",\"createCheckpointNote?\":\"string\",\"createGlobalCheckpoint?\":boolean,\"accountMinDates?\":{\"accountId\":\"YYYY-MM-DD\"},\"accountAiMinDates?\":{\"accountId\":\"YYYY-MM-DD\"}}",
    summary: "Propose a layered AI audit & repair, full re-clean, tag-health cleanup, checkpoint/earliest-date save, or resume a paused repair for local mail extractions and tags. Set range filtered, useCurrentFilter true, or scope current_filtered to repair the messages matched by the current page filter. Never modifies existing briefings or original mail.",
    returns: "Data repair confirmation card with matched candidate count, sample titles, and safety summary; executes only after user confirmation",
    parameters: objectSchema({
      rationale: { type: "string" },
      mode: { type: "string", enum: ["smart_layered_audit", "full_reclean", "clean_tags_only", "config_checkpoint_only", "resume_paused"] },
      range: { type: "string", enum: ["7d", "30d", "90d", "all", "selected", "filtered"] },
      useCurrentFilter: { type: "boolean", description: "Repair the current page filter result set." },
      scope: { type: "string", enum: ["current_filtered"], description: "Current page filter result set." },
      accountId: { type: "string" },
      emailIds: stringArray("Explicit message ids to repair. Do not pass truncated preview ids for a bulk repair."),
      explicitEmailIds: stringArray("Alias for emailIds used with range selected."),
      overwriteManualLocks: { type: "boolean" },
      checkpointNote: { type: "string", description: "Checkpoint note for config_checkpoint_only." },
      createCheckpointNote: { type: "string", description: "Alias for checkpointNote." },
      createGlobalCheckpoint: { type: "boolean", description: "Create a global configuration checkpoint with the given note." },
      accountMinDates: { type: "object", additionalProperties: { type: "string" }, description: "Map of account id to earliest YYYY-MM-DD AI date." },
      accountAiMinDates: { type: "object", additionalProperties: { type: "string" }, description: "Alias for accountMinDates." },
    }),
  },
  {
    name: "propose_email_governance",
    permission: "propose-then-confirm",
    args: "{\"action?\":\"set_ignored\"|\"acknowledge_radar\",\"emailIds?\":string[],\"ignored?\":boolean,\"itemIds?\":string[],\"acknowledged?\":boolean,\"acknowledgeAllVisible?\":boolean,\"allVisible?\":boolean,\"selectAll?\":boolean,\"excludeIds?\":string[],\"excludeKeywords?\":string[],\"radarScope?\":\"displayed\"|\"all_unacknowledged\",\"useCurrentFilter?\":boolean,\"scope?\":\"current_filtered\",\"range?\":\"filtered\",\"operations?\":object[]} (a single flat action object is also accepted)",
    summary: "Prepare to ignore or restore messages (set_ignored) and to acknowledge or restore Home high-priority radar alerts (acknowledge_radar) in one confirmation card. acknowledge_radar supports exclusion cleanup: acknowledgeAllVisible (aliases allVisible, selectAll) with excludeIds and excludeKeywords keeps every matching reminder unacknowledged, and supplying one or more non-empty exclude entries without explicit ids is treated as acknowledgeAllVisible. set_ignored can target the current page filter set with useCurrentFilter (or scope current_filtered / range filtered). acknowledge_radar also accepts radarScope displayed or all_unacknowledged to switch between the Home panel subset and the full unacknowledged backlog; excludeIds and excludeKeywords always filter the full target set, and large batches run in chunked transactions. When a preview reports hasMore true, never pass its truncated ids; pass acknowledgeAllVisible plus excludes or radarScope all_unacknowledged.",
    returns: "A pending governance proposal with the action type, matched message and item counts, affected accounts, a neutralized subject sample, and for radar the full lists of alerts that will be acknowledged versus kept. Nothing is written until the user confirms, and the change is fully undoable by card or conversation rollback.",
    parameters: objectSchema({
      action: { type: "string", enum: [...GOVERNANCE_ACTIONS] },
      emailIds: stringArray("Target message ids; never a truncated preview list for a bulk acknowledge."),
      ignored: { type: "boolean" },
      itemIds: stringArray("Target extracted item ids."),
      acknowledged: { type: "boolean" },
      acknowledgeAllVisible: { type: "boolean" },
      allVisible: { type: "boolean" },
      selectAll: { type: "boolean" },
      excludeIds: stringArray("Radar acknowledge: item or message ids to keep unacknowledged."),
      excludeKeywords: { type: "array", maxItems: 100, items: { type: "string" }, description: "Radar acknowledge: keywords of items to keep unacknowledged." },
      radarScope: { type: "string", enum: ["displayed", "all_unacknowledged"], description: "Home panel subset or the full unacknowledged backlog." },
      useCurrentFilter: { type: "boolean" },
      scope: { type: "string", enum: ["current_filtered"] },
      range: { type: "string", enum: ["filtered"] },
      operations: { type: "array", items: GOVERNANCE_OPERATION_SCHEMA, description: "Batch operations; a single flat action object is also accepted." },
    }),
  },
  {
    name: "propose_project_manage",
    permission: "propose-then-confirm",
    args: "{\"action?\":\"create_project\"|\"update_project\"|\"bind_or_exclude_emails\"|\"include_emails\"|\"exclude_emails\"|\"set_project_ignored\"|\"delete_project\",\"projectId?\":string,\"projectName?\":string,\"name?\":string,\"emailIds?\":string[],\"operations?\":object[]} (a single flat action object is also accepted)",
    summary: "Prepare a tracked project lifecycle change: create or update name, description, keywords, linked rules, color, manual stage, and status label; bind or exclude messages; ignore or restore a project; or delete a project with a high-risk confirmation. At most 20 operations and 500 message bindings per call.",
    returns: "A pending project proposal with a localized operation list. Project deletion is highlighted as high risk and detaches event chains into free chains. On confirm the changes are written with a one-click undo and conversation rollback.",
    parameters: objectSchema({
      action: { type: "string", enum: [...PROJECT_MANAGE_ACTIONS] },
      projectId: { type: "string", description: "Project id or name for a flat single operation." },
      projectName: { type: "string", description: "Project name locator for a flat single operation." },
      name: { type: "string", description: "Project name for a flat create or update." },
      emailIds: stringArray("Message ids for a flat include or exclude operation."),
      operations: { type: "array", maxItems: 20, items: PROJECT_MANAGE_OPERATION_SCHEMA, description: "Project operations. A single flat action object is also accepted." },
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
      limit: { type: "number", minimum: 1, maximum: 50, description: "Per-section cap. Defaults to 20." },
    }),
  },
  {
    name: "read_radar",
    permission: "read-only",
    args: "{ includeAcknowledged?: boolean; radarScope?: \"displayed\" | \"all_unacknowledged\"; limit?: number }",
    summary: "Read Home high-priority radar reminders from the same source as the Home radar and the live screen digest, split into active alerts and previously acknowledged alerts. Each entry carries itemId, emailId, title, sender, deadline, priority, and whether it is a one-time code.",
    returns: "Active and acknowledged radar entries, every title neutralized and fenced as untrusted data. includeAcknowledged defaults to true; limit defaults to 25 and is clamped to 1..50. When hasMore is true the preview is truncated and its ids must not be reused for a bulk acknowledge.",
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