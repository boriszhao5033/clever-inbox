import { z } from "zod";
import type { I18nKey, I18nParams } from "./i18n";
import type { EventChainRecord, EventChainSuppressionRecord, EventNodeRecord, StoredReport } from "./email";

export const CustomFieldTypeSchema = z.enum([
  "string",
  "datetime",
  "number",
  "url",
  "boolean",
]);
export type CustomFieldType = z.infer<typeof CustomFieldTypeSchema>;

export const CustomFieldSchema = z.object({
  key: z.string(),
  label: z.string(),
  type: CustomFieldTypeSchema,
  required: z.boolean(),
  exact_verify: z.boolean(),
  hint: z.string(),
});
export type CustomField = z.infer<typeof CustomFieldSchema>;

export const RulePrioritySchema = z.enum(["high", "medium", "low"]);
export type RulePriority = z.infer<typeof RulePrioritySchema>;

export const DisplayModeSchema = z.enum([
  "alert_card",
  "table_row",
  "compact_list",
]);
export type DisplayMode = z.infer<typeof DisplayModeSchema>;

export const EventChainGenerationModeSchema = z.enum(["auto", "update_only"]);
export type EventChainGenerationMode = z.infer<typeof EventChainGenerationModeSchema>;

export const RuleSchema = z.object({
  id: z.string(),
  name: z.string(),
  enabled: z.boolean(),
  override_spam: z.boolean(),
  priority: RulePrioritySchema,
  match_hint: z.string(),
  display_mode: DisplayModeSchema,
  custom_fields: z.array(CustomFieldSchema),
  color: z.string().min(1).optional(),
  fixed_briefing_prefix: z.boolean().optional(),
});
export type Rule = z.infer<typeof RuleSchema>;

export const GlobalConfigSchema = z.object({
  ui_locale: z.string().min(1),
  output_language: z.string().min(1),
  timezone: z.string().min(1),
  user_context: z.string(),
  negative_feedback: z.array(z.string()),
  positive_feedback: z.array(z.string()),
  tier2_threshold: z.number().int().min(1).max(10),
  auto_vision_for_image_only: z.boolean(),
  included_folder_types: z.array(z.string()).default(["inbox"]),
  blocked_senders: z.array(z.string()).default([]),
  max_tags_per_email: z.number().int().min(1).max(60).default(25),
  event_chain_mode: EventChainGenerationModeSchema.default("auto"),
});
export type GlobalConfig = z.infer<typeof GlobalConfigSchema>;

export const RulesConfigSchema = z.object({
  schema_version: z.literal(1),
  global: GlobalConfigSchema,
  rules: z.array(RuleSchema),
});
export type RulesConfig = z.infer<typeof RulesConfigSchema>;

export const PatchOperationSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add_rule"), rule: RuleSchema }),
  z.object({
    op: z.literal("update_rule"),
    rule_id: z.string(),
    changes: RuleSchema.omit({ id: true }).partial(),
  }),
  z.object({ op: z.literal("delete_rule"), rule_id: z.string() }),
  z.object({
    op: z.literal("toggle_rule"),
    rule_id: z.string(),
    enabled: z.boolean(),
  }),
  z.object({
    op: z.literal("update_global"),
    changes: GlobalConfigSchema.partial(),
  }),
]);
export type PatchOperation = z.infer<typeof PatchOperationSchema>;

export const ConfigPatchSchema = z.object({
  patch_version: z.literal(1),
  summary: z.string(),
  operations: z.array(PatchOperationSchema),
});
export type ConfigPatch = z.infer<typeof ConfigPatchSchema>;

export const SlotNameSchema = z.enum([
  "tier1",
  "tier2",
  "tier3",
  "vision",
  "table_organize",
  "rule_plan",
  "config_optimize",
  "chat",
  "data_repair",
  "email_translate",
]);
export type SlotName = z.infer<typeof SlotNameSchema>;

export const PROMPT_STAGE_IDS = [
  "stage1_screening",
  "stage2_extraction",
  "stage3_briefing",
] as const;
export const PromptStageIdSchema = z.enum(PROMPT_STAGE_IDS);
export type PromptStageId = z.infer<typeof PromptStageIdSchema>;

export const PromptUpdateSourceSchema = z.enum(["default", "manual", "copilot", "rollback"]);
export type PromptUpdateSource = z.infer<typeof PromptUpdateSourceSchema>;

export interface PromptPolicyRecord {
  stage: PromptStageId;
  directive: string;
  version: number;
  updatedAt: number;
  source: PromptUpdateSource;
  factoryVersion?: string;
}

export interface GlobalCheckpointRecord {
  id: string;
  createdAt: number;
  note: string;
  prompts: Record<PromptStageId, PromptPolicyRecord>;
  bootstrapPrompt: string;
  rulesConfig: RulesConfig;
  memoriesJson: string;
  projectsJson: string;
  manualOverridesJson?: string;
  accountAiMinDates: Record<string, string>;
  eventChainsJson?: string;
  eventNodesJson?: string;
  pinned?: boolean;
}

export interface ChatEmailDeltaSnapshot {
  emailId: string;
  prevEmailMeta: {
    status: "fetched" | "tier1_done" | "tier2_done" | "failed";
    isIgnored: boolean;
    errorCode?: string;
    errorMsg?: string;
    syncBatchId: string;
  } | null;
  prevItemsJson: string;
  prevOverrideJson?: string | null;
}

export interface ChatDeltaEmailChunkRecord {
  id: string;
  deltaId: string;
  sessionId: string;
  chunkIndex: number;
  emails: ChatEmailDeltaSnapshot[];
}

export interface StoredChatSessionRow {
  id: string;
  title: string;
  compressedSummary: string;
  turns: readonly unknown[];
  isActive?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface StoredProjectColumnRow {
  key: string;
  label: string;
  hidden?: boolean;
}

export interface StoredProjectTableRow {
  id: string;
  emailId?: string;
  cells: Record<string, string>;
  highlight?: "emerald" | "amber" | "none";
  manuallyEditedCells?: string[];
}

export interface StoredTrackedProjectRow {
  id: string;
  name: string;
  description: string;
  keywords: string[];
  linkedRuleIds: string[];
  includedEmailIds: string[];
  excludedEmailIds: string[];
  columns: StoredProjectColumnRow[];
  rows: StoredProjectTableRow[];
  createdAt: number;
  updatedAt: number;
  setName?: string;
  isIgnored?: boolean;
  color?: string;
  manualStage?: EventChainRecord["canonicalStage"] | null;
  manualStatusLabel?: string;
  manualResidualNote?: string;
  manualRank?: number;
  keywordFilters?: string[];
  sortBy?: { columnKey: string; direction: "asc" | "desc" } | null;
}

export interface StoredManualOverrideRow {
  emailId: string;
  ruleId?: string | null;
  extraTags: string[];
  priority?: RulePriority;
  importanceScore?: number;
  title?: string;
  summary?: string;
  fields: Record<string, string>;
  lockedFields: string[];
  updatedAt: number;
  user_locked?: true;
}

export interface ScopedEventChainInverseDelta {
  upsertedChainsBefore: EventChainRecord[];
  createdChainIds: string[];
  upsertedNodesBefore: EventNodeRecord[];
  createdNodeIds: string[];
  upsertedSuppressionsBefore: EventChainSuppressionRecord[];
  createdSuppressionIds: string[];
  affectedItemFlags: Array<{ itemId: string; prevChainSuppressed: boolean }>;
}
export interface ChatDeltaRecord {
  id: string;
  seq: number;
  sessionId: string;
  userTurnId: string;
  assistantTurnId: string;
  createdAt: number;
  label: string;
  prevPrompts?: Partial<Record<PromptStageId, PromptPolicyRecord>>;
  prevBootstrapPrompt?: string;
  prevRulesConfig?: RulesConfig;
  prevMemoriesJson?: string;
  prevProjectsJson?: string;
  prevEventChainsJson?: string;
  prevEventNodesJson?: string;
  prevAccountAiMinDates?: Record<string, string>;
  prevRadarDismissedJson?: string;
  radarAckDelta?: {
    acknowledgedItemIds: string[];
    acknowledgedEmailIds: string[];
    restoredItemIds: string[];
    restoredEmailIds: string[];
  };
  prevUiPrefsJson?: string;
  prevTombstonesJson?: string;
  prevSyncRewindsJson?: string;
  prevCheckpointPin?: { id: string; pinned: boolean };
  affectedEmails?: ChatEmailDeltaSnapshot[];
  affectedEmailCount?: number;
  chunkedEmails?: boolean;
  createdReportId?: string;
  createdCheckpointId?: string;
  cleanupRecycleSnapshotId?: string;
  eventChainSuppressions?: EventChainSuppressionRecord[];
  suppressedItemSnapshots?: Array<{ itemId: string; prevChainSuppressed: boolean }>;
  reports?: StoredReport[];
  scopedEventChainDelta?: ScopedEventChainInverseDelta;
  scopedProjectsBefore?: StoredTrackedProjectRow[];
  scopedCreatedProjectIds?: string[];
  scopedMemoriesBefore?: unknown[];
  scopedCreatedMemoryIds?: string[];
}

export interface DataRepairCheckpointScope {
  range: "7d" | "30d" | "90d" | "all";
  accountId: string | null;
  explicitEmailIds?: string[];
  overwriteManualLocks: boolean;
  isFilteredSelection?: boolean;
}

export type DataRepairPauseReason = "running" | "user_paused" | "soft_cap" | "interrupted" | "fatal_error" | "rate_limit_circuit";

export interface DataRepairCheckpointRecord {
  id: "active";
  mode: "smart_layered_audit" | "full_reclean";
  scope: DataRepairCheckpointScope;
  promptSignature: string;
  totalCandidates: number;
  pendingEmailIds: string[];
  completedEmailIds: string[];
  failedEmailIds: string[];
  auditedCount: number;
  repairedCount: number;
  repairedStage1Count: number;
  repairedStage2Count: number;
  skippedCount: number;
  failedCount: number;
  cleanedDirtyTagCount: number;
  pauseReason: DataRepairPauseReason;
  createdAt: number;
  updatedAt: number;
  bypassSoftCap?: boolean;
  fatalErrorMessage?: string | null;
}

export const ModelSlotConfigSchema = z.object({
  slot: SlotNameSchema,
  baseUrl: z.string(),
  apiKey: z.string(),
  model: z.string(),
  usePrimarySlot: z.boolean().optional(),
});
export type ModelSlotConfig = z.infer<typeof ModelSlotConfigSchema>;

export interface ConfigSnapshot {
  id?: number;
  createdAt: number;
  patchSummary: string;
  config: RulesConfig;
}

export interface PatchDiffEntry {
  index: number;
  kind: "added" | "modified" | "deleted" | "toggled" | "global_changed";
  targetId?: string;
  labelKey: I18nKey;
  labelParams?: I18nParams;
  before?: unknown;
  after?: unknown;
}

export interface NamedKeyMeta { id: string; name: string; baseUrl: string; createdAt: number; }
export interface NamedKeySummary { id: string; name: string; baseUrl: string; hasApiKey: boolean; }
export interface NamedKeySecretRow { id: string; apiKey: string; }
export interface SlotBinding { slot: SlotName; keyId: string; model: string; usePrimarySlot?: boolean; }


