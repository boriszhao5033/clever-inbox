export { createCoreEngine, createCoreQueries } from "./core/engine";
export type { CoreEngineDeps, CoreReadQueries } from "./core/engine";

export { CleverInboxStore, MAX_CONFIG_SNAPSHOTS, EventChainNodeLimitError, isEventChainNodeLimitError, computeScopedEventChainInverseDelta, SYNC_COVERAGE_SAFETY_OVERLAP_MS, mergeIntervals, subtractInterval, computeUncoveredSyncWindows } from "./core/store";
export type { CleanupRecycleChunkRecord, CleanupRecycleMode, CleanupRecycleSnapshotRecord, CleanupTombstoneRecord, CleanupTombstoneSource, MaskedSlotSummary, PurgeFilter, PurgeResult, SyncRewindRecord, SyncTimeInterval, SyncCoverageRecord } from "./core/store";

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
  extractBatchResultsArray,
  isModelNotFoundHttpError,
  DEFAULT_COPILOT_CALL_TIMEOUT_MS,
  callTextLLM,
  callStructuredLLM,
  callStreamingTextLLM,
  GOVERNED_FETCH_MARKER,
  NETWORK_TIMEOUT_MARKER,
  markGovernedFetch,
  isGovernedFetch,
  withNetworkTimeoutMs,
  readNetworkTimeoutMs,
  callCopilotLLM,
  getEndpointNativeToolsSupport,
  markEndpointNativeToolsUnsupported,
} from "./core/llmClient";
export type { ChatMessage, ChatContentPart, LLMClientOptions, StreamingTextOptions, OpenAiToolFunctionDef, OpenAiToolDef, CopilotToolCallWire, CopilotChatMessage, CopilotParsedToolCall, CopilotLLMOptions, CopilotLLMResult, LLMHttpErrorMetadata } from "./core/llmClient";

export { getRunEpoch, bumpRunEpoch } from "./core/runEpoch";
export { computeRepairPromptSignature } from "./core/repairSignature";
export type { RepairPromptDirectives } from "./core/repairSignature";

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
  SINGLE_EMAIL_MARKDOWN_CAP,
  capEmailMarkdown,
  stripMetaNarrativeShell,
  needsLocalizedSummary,
  buildDeterministicBlufSummary,
  wrapUntrustedEmail,
} from "./core/prompts";
export type { PromptBuildOptions, Tier3Options, Tier1AtomicEvent, Tier2Output, PromptRuntimeVariables, CanonicalEventStage, DeterministicBlufInput } from "./core/prompts";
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
  STAGE1_MAX_BATCH_INPUT_TOKENS,
  STAGE1_SINGLE_EMAIL_CHAR_THRESHOLD,
  STAGE2_MAX_BATCH_SIZE,
  STAGE2_MAX_BATCH_CHARS,
  STAGE2_SINGLE_EMAIL_CHAR_THRESHOLD,
  STAGE2_MAX_TASKS_PER_BATCH,
  STAGE2_MAX_EVENTS_PER_EMAIL,
  STAGE2_MAX_BATCH_INPUT_TOKENS,
  STAGE2_SINGLE_EMAIL_TOKEN_THRESHOLD,
  STAGE1_BLOCK_MARKDOWN_CAP,
  STAGE2_BLOCK_MARKDOWN_CAP,
  trimBlockMarkdown,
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
export { CoreEngineError, selectScopedData, withPreloadedScopedSelection, readPreloadedScopedSelection } from "./core/scopeFilter";
export type { ScopedSelection } from "./core/scopeFilter";
export { exportData } from "./core/exporter";
export { MockAdapter, DEFAULT_MOCK_EMAILS } from "./adapters/mock";
export { ThunderbirdAdapter, raceWebExtCall, WebExtTimeoutError, THUNDERBIRD_WEBEXT_TIMEOUTS } from "./adapters/thunderbird";
export type { ThunderbirdMessenger, ThunderbirdAdapterOptions, ThunderbirdWebExtTimeouts } from "./adapters/thunderbird";
export {
  FALLBACK_LOCALE,
  registerLocale,
  resolveLocale,
  getRegisteredLocales,
  t,
} from "./i18n";
export {
  INACTIVE_CHAIN_THRESHOLD_MS,
  MAX_EVENT_CHAIN_NODES,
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
  extractSenderOrgKey,
  stage2AffinityKey,
  isStage2ChainNoise,
  LiveEventChainRegistry,
} from "./core/eventChains";
export type {
  ProjectStatusSource,
  ProjectEffectiveStatus,
  StandaloneReportNode,
  EventChainsCatalogOptions,
  EventChainRegistrySource,
  Stage2AffinityCandidate,
  Stage2ChainCandidate,
  Stage2ChainDecision,
  LiveEventChainRegistrySeed,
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
export type { TbAccount, TbFolder, TbGetFullOptions, TbMessageHeader, TbMessagePage, TbMessageQuery } from "./adapters/thunderbird";

/* Phase 5.11 — core engine layer exports */

export {
  TaskAbortRegistry,
  getTaskAbortRegistry,
  beginEpochAbortScope,
  abortActiveEpoch,
  getActiveEpochSignal,
  registerStreamReaderCancel,
  registerAbortTimer,
  registerWorkerAbort,
} from "./core/runEpoch";
export type { EpochAbortScope, EpochAbortReason, EpochAbortRegistration } from "./core/runEpoch";

export {
  computeDualRepairSignatures,
  computeStage1Signature,
  computeStage2Signature,
} from "./core/repairSignature";
export type { DualRepairSignatures } from "./core/repairSignature";

export {
  callStreamingNdjsonLLM,
  getEndpointEwmaTtftMs,
  getEndpointZeroThinkingSupport,
  resetEndpointCapabilityCache,
  resolveThreeTierTimeouts,
  HedgeBudgetTracker,
  DEFAULT_TTFT_TIMEOUT_MS,
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  DEFAULT_HARD_TIMEOUT_MS,
  THINKING_TTFT_TIMEOUT_MS,
  THINKING_STREAM_IDLE_TIMEOUT_MS,
  THINKING_HARD_TIMEOUT_MS,
  DEFAULT_TTFT_EWMA_MS,
} from "./core/llmClient";
export type {
  StreamingNdjsonOptions,
  StreamingNdjsonResult,
  ThinkingMode,
  ThreeTierTimeouts,
  HedgeBudgetSnapshot,
} from "./core/llmClient";

export {
  verifyEmailFactAnchors,
  buildFactAnchorRetryHint,
  detectHighComplexityEmail,
  isUntranslatedEnglish,
} from "./core/factAnchorVerifier";
export type { FactAnchorResult, FactAnchorFailureReason } from "./core/factAnchorVerifier";

export {
  MAX_DEHYDRATED_CACHE_ENTRIES,
  getDehydratedEmailCacheSize,
  estimatePromptTokens,
  interleaveStage1BatchesWrr,
  dehydrateEmailMarkdown,
  dehydrateEmailsInWorker,
  getCachedDehydratedEmail,
  clearDehydratedEmailCache,
  groupIdenticalBroadcastEmails,
  groupIdenticalBroadcastEmailsAsync,
  clusterAndPackStage1Batches,
  clusterAndPackStage1BatchesAsync,
  packStage2DynamicBatches,
  fnv1aHash,
} from "./core/emailDehydrator";
export type {
  DehydratedEmail,
  DehydrateOptions,
  DehydratedEmailResult,
  BroadcastCloneGroup,
  Stage1PackOptions,
  AsyncDedupeOptions,
} from "./core/emailDehydrator";

export {
  buildStandardTagDictionary,
  decodeCompactTags,
  buildStage1NdjsonMessages,
  buildStage2NdjsonMessages,
  parseStage1BatchOutput,
  parseStage2BatchOutput,
} from "./core/microBatchPrompts";
export type {
  StandardTagDictionary,
  NdjsonPromptOptions,
  ParsedStage1Result,
  ParsedStage2Result,
} from "./core/microBatchPrompts";

export {
  BbrConcurrencyPool,
  EndpointPoolDispatcher,
  splitCanaryWarmup,
  runSingleFlightCanaryWarmup,
  shouldTailHedge,
  runWithTailHedge,
} from "./core/bbrConcurrencyPool";
export type { BbrPoolOptions, EndpointHealth, CanarySplit, TailHedgeInput, TaskPriority } from "./core/bbrConcurrencyPool";

export { reduceCandidateEventChains } from "./core/eventChains";
export type { CandidateEventChain, ReduceCandidateEventChainsOptions } from "./core/eventChains";

export { WriteBehindFlusher } from "./core/writeBehindFlusher";
export type { WriteBehindBatch, WriteBehindFlusherOptions } from "./core/writeBehindFlusher";

export { BRIEFING_DIRECT_BUDGET_CHARS, prepareBriefingCompactPayload } from "./core/runner";
export type { BriefingCompactPayloadItem, PreparedBriefingEntry, PreparedBriefingPayload } from "./core/runner";