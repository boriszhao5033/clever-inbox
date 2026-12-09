export { createCoreEngine, createCoreQueries } from "./core/engine";
export type { CoreEngineDeps, CoreReadQueries } from "./core/engine";

export { CleverInboxStore, MAX_CONFIG_SNAPSHOTS } from "./core/store";
export type { CleanupTombstoneRecord, CleanupTombstoneSource, MaskedSlotSummary, PurgeFilter, PurgeResult, SyncRewindRecord } from "./core/store";

export { cleanEmail, computeEmailId, isSenderBlocked } from "./core/cleaner";
export {
  normalizeForVerify,
  verifyFieldValue,
  verifyFields,
  restoreUrlToken,
  restoreLinksInText,
  verifyAndRestoreExtraction,
} from "./core/verifier";

export {
  PatchValidationError,
  buildExternalAIPack,
  parsePatchInput,
  validateAndDiffPatch,
  applyPatch,
} from "./core/patcher";
export type { ValidatedPatchPlan } from "./core/patcher";

export {
  LLMHttpError,
  LLMTimeoutError,
  StructuredParseError,
  extractDirtyJson,
  callTextLLM,
  callStructuredLLM,
} from "./core/llmClient";
export type { ChatMessage, LLMClientOptions } from "./core/llmClient";

export {
  DEFAULT_STAGE_DIRECTIVES,
  MINIMAL_FALLBACK_DIRECTIVES,
  LOCKED_PROTOCOL_SUMMARY,
  SIMPLE_INSTRUCTION,
  sanitizeEditableDirective,
  resolveEffectiveDirective,
  buildTier1Messages,
  buildTier2Messages,
  buildTier3Messages,
  buildVisionMessages,
  Tier2OutputSchema,
  wrapUntrustedEmail,
} from "./core/prompts";
export type { PromptBuildOptions, Tier3Options, Tier1AtomicEvent, Tier2Output, PromptRuntimeVariables, CanonicalEventStage } from "./core/prompts";
export {
  interpolatePromptVariables,
  buildOutputLanguageLock,
  CANONICAL_EVENT_STAGES,
  CanonicalEventStageSchema,
  sanitizeStatusLabel,
} from "./core/prompts";
export {
  STAGE1_MAX_BATCH_SIZE,
  STAGE1_MAX_BATCH_CHARS,
  STAGE1_SINGLE_EMAIL_CHAR_THRESHOLD,
  STAGE2_MAX_BATCH_SIZE,
  STAGE2_MAX_BATCH_CHARS,
  STAGE2_SINGLE_EMAIL_CHAR_THRESHOLD,
  Stage1BatchResultSchema,
  Stage1BatchOutputSchema,
  Stage2BatchResultSchema,
  Stage2BatchOutputSchema,
  neutralizeBatchMarkers,
  packStage1Batches,
  packStage2Batches,
  makeStage2ItemKey,
  buildTier1BatchMessages,
  buildTier2BatchMessages,
} from "./core/microBatchPrompts";
export type { Stage1BatchResult, Stage2BatchResult, Stage2BatchTask } from "./core/microBatchPrompts";
export {
  FACTORY_PROMPT_VERSION,
  FACTORY_STAGE_DIRECTIVES,
  getFactoryStageDirectives,
  getFactoryStageDirective,
  isStockFactoryDirective,
  resolveFactoryPromptLocale,
} from "./config/defaultPrompts";
export type { FactoryPromptLocale } from "./config/defaultPrompts";
export {
  MAX_TAGS_PER_EMAIL,
  MAX_AI_TAGS_PER_RUN,
  MAX_TAG_LENGTH,
  sanitizeSingleTag,
  sanitizeEmailTags,
  sanitizeAiGeneratedTags,
  sanitizeExtractedItemsForEmail,
  inspectAndCleanStoreTags,
} from "./core/tagHygiene";
export type { DirtyTagAuditReport } from "./core/tagHygiene";
export { CoreEngineError, selectScopedData } from "./core/scopeFilter";
export { exportData } from "./core/exporter";
export { MockAdapter, DEFAULT_MOCK_EMAILS } from "./adapters/mock";
export { ThunderbirdAdapter } from "./adapters/thunderbird";
export type { ThunderbirdMessenger, ThunderbirdAdapterOptions } from "./adapters/thunderbird";
export {
  FALLBACK_LOCALE,
  registerLocale,
  resolveLocale,
  getRegisteredLocales,
  t,
} from "./i18n";
export {
  INACTIVE_CHAIN_THRESHOLD_MS,
  getStagePartitionTier,
  sortPartitionedChains,
  sortPartitionedProjects,
  reorderChainsInPartition,
  computeProjectEffectiveStatus,
  isChainInactive14Days,
  stageUrgencyWeight,
  isCanonicalEventStage,
  defaultStageLabel,
  normalizeTopicKey,
  topicKeyFromSubject,
  neutralizeFenceMarkers,
  buildActiveEventChainsCatalog,
  buildStandardTagPoolHint,
  listStandaloneReportNodes,
} from "./core/eventChains";
export type {
  ProjectStatusSource,
  ProjectEffectiveStatus,
  StandaloneReportNode,
  EventChainsCatalogOptions,
} from "./core/eventChains";
export { createDefaultConfig, getBootstrapPrompt } from "./presets/defaultRules";

export * from "./types/adapter";
export * from "./types/config";
export { EventChainGenerationModeSchema } from "./types/config";
export type { EventChainGenerationMode } from "./types/config";
export type { NamedKeyMeta, NamedKeySummary, NamedKeySecretRow, SlotBinding } from "./types/config";
export * from "./types/email";
export * from "./types/i18n";
export { uiT, type UiKey } from "./i18n";
export { extractFullMimeData } from "./adapters/mimeExtractor";
export type { ExtractFullMimeOptions } from "./adapters/mimeExtractor";
export { parseIcsCalendarEvent } from "./adapters/thunderbirdMime";
export type {
  ExtractedMimeParts, ExtractedMimeResult, TbAttachmentInfo, TbInlineTextPart, TbMimePart,
} from "./adapters/thunderbirdMime";
export type { TbGetFullOptions } from "./adapters/thunderbird";
