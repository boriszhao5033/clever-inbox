import type { RulesConfig } from "./config";
import type { I18nKey } from "./i18n";
import type { AttachmentMeta, EmailMeta, LargeImage } from "./adapter";
import type { CanonicalEventStage } from "../core/prompts";

export type SpecialEmailType = "normal" | "otp_fasttrack" | "image_only";

export type FinalizingStage = "reconciling_chains" | "cleaning_tags" | "refreshing_views";

export type EmailProcessStatus =
  | "fetched"
  | "tier1_done"
  | "tier2_done"
  | "failed";

export type VerifyStatus = "verified" | "mismatch" | "skipped";

export interface CleanedEmail {
  cleanMarkdown: string;
  rawPlainText: string;
  linkMap: Record<string, string>;
  specialType: SpecialEmailType;
  otpCode?: string;
  otpSentence?: string;
  isBlockedSender: boolean;
  inReplyTo?: string;
  references?: readonly string[];
  listUnsubscribe?: boolean;
  autoSubmitted?: boolean;
  threadRootKey?: string;
  dehydratedHash?: string;
  attachments: AttachmentMeta[];
}

export interface StoredEmail extends EmailMeta {
  cleanMarkdown: string;
  rawPlainText: string;
  linkMap: Record<string, string>;
  attachments: AttachmentMeta[];
  inlineImageCount: number;
  largeImages: LargeImage[];
  specialType: SpecialEmailType;
  otpCode?: string;
  otpSentence?: string;
  visionTranscription?: string;
  status: EmailProcessStatus;
  syncBatchId: string;
  isIgnored: boolean;
  errorCode?: string;
  errorMsg?: string;
  inReplyTo?: string;
  references?: readonly string[];
  listUnsubscribe?: boolean;
  autoSubmitted?: boolean;
  threadRootKey?: string;
  dehydratedHash?: string;
  radarAcknowledged?: boolean;
  needsBodyRefetch?: boolean;
}

export type EmailTranslationViewMode = "cleaned" | "raw_html" | "raw_plain";
export type EmailTranslationDisplayMode = "original" | "translated" | "bilingual";

export interface EmailTranslationSegment {
  source: string;
  translated: string;
}

export interface EmailTranslationRecord {
  cacheKey: string;
  emailId: string;
  targetLanguage: string;
  contentHash: string;
  translatedMarkdown: string;
  segments: EmailTranslationSegment[];
  createdAt: number;
  viewMode?: EmailTranslationViewMode;
}

export interface ExtractedItem {
  id: string;
  emailId: string;
  ruleId: string | null;
  syncBatchId: string;
  receivedAt: number;
  title: string;
  summary: string;
  reason: string;
  importanceScore: number;
  deadline?: string | null;
  actionUrl?: string | null;
  fields: Record<string, unknown>;
  verifyMap: Record<string, VerifyStatus>;
  noticeKey?: I18nKey;
  isParseFallback?: boolean;
  isIgnored: boolean;
  radarAcknowledged?: boolean;
  ext: Record<string, unknown>;
}

export type EventNodeSource = "email" | "manual" | "copilot";
export type EventChainSortMode = "manual" | "urgency" | "recent";

export interface EventChainRecord {
  id: string;
  topicKey: string;
  title: string;
  projectId: string | null;
  canonicalStage: CanonicalEventStage;
  statusLabel: string;
  statusManualOverride?: boolean;
  statusUpdatedAt?: number;
  residualNote?: string;
  manualRank: number;
  isArchived?: boolean;
  isManualChain?: boolean;
  color?: string;
  boundEmailIds: string[];
  unboundEmailIds: string[];
  lastActivityAt: number;
  createdAt: number;
  updatedAt: number;
}

export interface EventChainSuppressionRecord {
  id: string;
  projectId: string | null;
  topicKey: string;
  titleStem?: string;
  suppressedUpToTimestamp: number;
  suppressedEmailIds: string[];
  updatedAt: number;
}

export interface EventNodeRecord {
  id: string;
  chainId: string;
  emailId: string | null;
  itemId?: string | null;
  source: EventNodeSource;
  title: string;
  note?: string;
  occurredAt: number;
  timeManualOverride?: boolean;
  titleManualOverride?: boolean;
  stageAfter?: CanonicalEventStage;
  statusLabelAfter?: string;
  residualNoteAfter?: string;
  createdAt: number;
}

export interface StoredReport {
  id: string;
  createdAt: number;
  batchId?: string;
  markdown: string;
  coveredFromTs: number;
  coveredToTs: number;
  itemIds: string[];
  outputLanguage: string;
  truncatedCount?: number;
  deltaSummary?: string;
  checkpointEligible?: boolean;
}

export interface SyncProgressEvent {
  batchId: string;
  phase: "fetching" | "cleaning" | "tier1" | "tier2" | "done" | "error";
  completed: number;
  total: number;
  currentEmailId?: string;
  inFlightStage1?: number;
  inFlightStage2?: number;
  noticeKey?: I18nKey;
  fetchedCount?: number;
  fetchTotal?: number;
  cleanedCount?: number;
}

export interface ReportFilters {
  accountIds?: string[];
  senderQueries?: string[];
  ruleIds?: string[];
  eventKeyword?: string;
  excludeEmailIds?: string[];
  excludeIgnored?: boolean;
}

export type ReportTimeScope =
  | { mode: "since_last_report" }
  | { mode: "batch"; batchId: string }
  | { mode: "date_range"; fromTs: number; toTs: number };

export interface GenerateReportParams {
  timeScope: ReportTimeScope;
  filters?: ReportFilters;
  customInstruction?: string;
  maxInputChars?: number;
  onStreamChunk?: (delta: string, accumulatedMarkdown: string) => void;
  signal?: AbortSignal;
}

export type ExportKind =
  | "cleaned_md"
  | "ai_processed_md"
  | "ai_processed_json"
  | "report_md"
  | "llm_knowledge_bundle";

export interface ExportParams {
  kind: ExportKind;
  reportId?: string;
  timeScope?: ReportTimeScope;
  filters?: ReportFilters;
}

export interface ExportResult {
  filename: string;
  mimeType: "text/markdown" | "application/json";
  content: string;
  recordCount: number;
}

export interface CoreEngineAPI {
  syncNew(opts?: {
    onProgress?: (event: SyncProgressEvent) => void;
    onWindowCompleted?: (emailIds: readonly string[]) => Promise<void> | void;
    limitPerAccount?: number;
    background?: boolean;
    bypassSoftCap?: boolean;
    projectEmailIds?: ReadonlySet<string>;
    repairSignature?: string;
    dualSignatures?: { combined: string; stage1Sig: string; stage2Sig: string };
    resolveProjectForEmail?: (email: StoredEmail, ruleId: string | null) => string | null;
    expectedEpoch?: number;
    scopedEmailIds?: readonly string[];
    beforeFlushCommit?: (emailIds: readonly string[]) => Promise<void>;
    onHeartbeat?: () => void;
    onItemsCompleted?: (count: number) => void;
    onFinalizingStage?: (stage: FinalizingStage | null) => void;
  }): Promise<{ batchId: string; processedCount: number; failedCount: number; aborted?: boolean }>;

  rerunAI(
    emailIds: string[],
    opts?: {
      onProgress?: (event: SyncProgressEvent) => void;
      projectEmailIds?: ReadonlySet<string>;
      repairSignature?: string;
    dualSignatures?: { combined: string; stage1Sig: string; stage2Sig: string };
      resolveProjectForEmail?: (email: StoredEmail, ruleId: string | null) => string | null;
      overwriteManualLocks?: boolean;
      isConcurrentlyLocked?: (emailId: string) => boolean;
      skipReconcile?: boolean;
      expectedEpoch?: number;
      signal?: AbortSignal;
      onCommittedEmailIds?: (emailIds: readonly string[]) => void;
      beforeFlushCommit?: (emailIds: readonly string[]) => Promise<void>;
      onHeartbeat?: () => void;
      onItemsCompleted?: (count: number) => void;
      onFinalizingStage?: (stage: FinalizingStage | null) => void;
    }
  ): Promise<{ batchId: string; processedCount: number; failedCount: number; aborted?: boolean; committedEmailIds?: readonly string[] }>;

  setIgnored(
    target: { emailIds?: string[]; itemIds?: string[] },
    ignored: boolean
  ): Promise<void>;

  generateReport(params: GenerateReportParams): Promise<StoredReport>;

  exportData(params: ExportParams): Promise<ExportResult>;

  applyPatch(
    patchJson: unknown,
    selectedOpIndices?: number[]
  ): Promise<{
    appliedCount: number;
    snapshotId: number;
    newConfig: RulesConfig;
  }>;
}
