import type { MailAdapter } from "../types/adapter";
import type { ModelSlotConfig, Rule, RulesConfig, SlotName } from "../types/config";
import type { EventNodeSource, ExtractedItem, GenerateReportParams, StoredEmail, StoredReport, SyncProgressEvent, VerifyStatus } from "../types/email";
import type { LocaleCode } from "../types/i18n";
import type { CleverInboxStore } from "./store";
import type { LLMClientOptions } from "./llmClient";
import { StructuredParseError, callStructuredLLM, callTextLLM } from "./llmClient";
import { cleanEmail, computeEmailId, isSenderBlocked } from "./cleaner";
import { restoreLinksInText, verifyAndRestoreExtraction, verifyFieldValue } from "./verifier";
import { CANONICAL_EVENT_STAGES, Tier1OutputSchema, Tier2OutputSchema, buildTier1Messages, buildTier2Messages, buildTier3Messages, buildVisionMessages, sanitizeStatusLabel, type CanonicalEventStage, type Tier1AtomicEvent } from "./prompts";
import { MAX_AI_TAGS_PER_RUN, MAX_TAGS_PER_EMAIL, sanitizeAiGeneratedTags } from "./tagHygiene";
import { CoreEngineError, advancesGlobalCheckpoint, selectScopedData } from "./scopeFilter";
import { markFailure, withVision, type RerunSnapshot } from "./runnerState";
import { buildActiveEventChainsCatalog, listStandaloneReportNodes, neutralizeFenceMarkers } from "./eventChains";
import { t } from "../i18n";
const CONCURRENCY = 3;
const MAX_INPUT_CHARS = 80_000;
function randomHex(): string {
  const bytes = new Uint8Array(3); globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function makeBatchId(): string { return `batch_${Date.now()}_${randomHex()}`; }
export interface RunnerDeps { store: CleverInboxStore; adapter: MailAdapter; llmOptions?: LLMClientOptions; initialLocale?: LocaleCode; getBootstrapPrompt?: () => string | undefined; }
export interface RunnerRunOptions { onProgress?: (event: SyncProgressEvent) => void; limitPerAccount?: number; }
export interface RunResult { batchId: string; processedCount: number; failedCount: number; }
export async function resolveRequiredSlot(store: CleverInboxStore, slot: SlotName, allowPrimaryFallback: boolean): Promise<ModelSlotConfig> {
  let config = await store.resolveSlotConfig(slot);
  if (config === undefined && allowPrimaryFallback && slot !== "tier1") config = await store.resolveSlotConfig("tier1");
  if (config === undefined || config.apiKey.trim() === "") throw new CoreEngineError("engine.error.missing_slot", { slot });
  return config;
}
function findRule(config: RulesConfig, ruleId: string | null | undefined): Rule | undefined {
  return ruleId === null || ruleId === undefined ? undefined : config.rules.find((rule) => rule.id === ruleId);
}
function isAtomicEvent(value: unknown): value is Tier1AtomicEvent {
  if (typeof value !== "object" || value === null) return false;
  const record = value as Record<string, unknown>;
  return typeof record["temp_title"] === "string" && typeof record["excerpt"] === "string" && typeof record["importance_score"] === "number";
}
function makeItem(email: StoredEmail, batchId: string, suffix: string, patch: Partial<ExtractedItem>): ExtractedItem {
  return { id: `${email.id}::${suffix}`, emailId: email.id, ruleId: null, syncBatchId: batchId, receivedAt: email.receivedAt,
    title: email.subject, summary: "", reason: "", importanceScore: 5, fields: {}, verifyMap: {}, isIgnored: false, ext: {}, ...patch };
}
function extString(ext: Record<string, unknown>, key: string): string | undefined {
  const value = ext[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined;
}
function extCanonicalStage(value: unknown): CanonicalEventStage | undefined {
  return typeof value === "string" && (CANONICAL_EVENT_STAGES as readonly string[]).includes(value)
    ? (value as CanonicalEventStage)
    : undefined;
}
function ruleBriefingPrefix(rule: Rule | undefined): string | undefined {
  if (rule === undefined) return undefined;
  const record = rule as unknown as Record<string, unknown>;
  const prefix = record["fixed_briefing_prefix"];
  return typeof prefix === "string" && prefix.trim().length > 0 ? prefix.trim() : undefined;
}

async function isEmailStillAlive(store: CleverInboxStore, emailId: string): Promise<boolean> {
  return (await store.emails.get(emailId)) !== undefined && !(await store.hasTombstone(emailId));
}
async function shouldSkipWrite(deps: RunnerDeps, emailId: string): Promise<boolean> {
  if (deps.llmOptions?.signal?.aborted === true) return true;
  return !(await isEmailStillAlive(deps.store, emailId));
}
async function saveStatus(deps: RunnerDeps, email: StoredEmail, status: StoredEmail["status"]): Promise<void> {
  if (await shouldSkipWrite(deps, email.id)) return;
  await deps.store.emails.put({ ...email, status, errorCode: undefined, errorMsg: undefined });
}
async function runPool<T>(items: readonly T[], worker: (item: T) => Promise<void>, shouldStop?: () => boolean): Promise<void> {
  let cursor = 0;
  const runners = Array.from({ length: Math.min(CONCURRENCY, items.length) }, async () => {
    while (cursor < items.length) {
      if (shouldStop?.() === true) break;
      const item = items[cursor]; cursor += 1; if (item !== undefined) await worker(item);
    }
  });
  await Promise.all(runners);
}
async function runTier1(deps: RunnerDeps, config: RulesConfig, batchId: string, email: StoredEmail, preserveExistingItems = false): Promise<Tier1AtomicEvent[]> {
  const slot = await resolveRequiredSlot(deps.store, "tier1", false);
  const policies = await deps.store.listPromptPolicies();
  const nowIso = new Date().toISOString();
  const output = await callStructuredLLM(slot, buildTier1Messages(email, config, {
    directive: policies.stage1_screening.source === "default" ? undefined : policies.stage1_screening.directive,
    bootstrapPrompt: deps.getBootstrapPrompt?.(),
    nowIso,
    activeEventChains: await buildActiveEventChainsCatalog(deps.store),
  }), Tier1OutputSchema, deps.llmOptions);
  const kept = output.atomic_events.filter((event) => {
    const rule = findRule(config, event.matched_rule_id);
    return !output.is_pure_spam || (rule?.enabled === true && rule.override_spam === true);
  }).map((event) => ({ ...event, matched_rule_id: event.matched_rule_id ?? null, link_keys: event.link_keys ?? [] }));
  const pending = kept.map((event, index) => makeItem(email, batchId, `t1_${index}`, {
    ruleId: event.matched_rule_id, title: event.temp_title, summary: event.excerpt, importanceScore: event.importance_score, ext: { tier1Pending: true, event } }));
  if (!(await shouldSkipWrite(deps, email.id))) {
    if (preserveExistingItems) await deps.store.putEmailItems(pending);
    else await deps.store.saveEmailItems(email.id, pending);
    await saveStatus(deps, email, "tier1_done");
    email.status = "tier1_done";
  }
  return kept;
}
async function processEmail(deps: RunnerDeps, config: RulesConfig, batchId: string, input: StoredEmail, preserveExistingItems = false): Promise<void> {
  const store = deps.store;
  let email = input;
  if (email.status === "tier2_done") return;
  if (isSenderBlocked(email.sender, config.global.blocked_senders)) {
    if (!(await shouldSkipWrite(deps, email.id))) {
      await store.saveEmailItems(email.id, []);
      await store.emails.put({ ...email, isIgnored: true, status: "tier2_done" });
    }
    return;
  }
  if (email.specialType === "otp_fasttrack") {
    const otpCode = email.otpCode;
    const otpLine = email.otpSentence ?? email.cleanMarkdown;
    const item = makeItem(email, batchId, "otp", {
      ruleId: null, summary: restoreLinksInText(otpLine, email.linkMap),
      reason: t(config.global.ui_locale, "email.otp_fasttrack_reason"), importanceScore: 9,
      fields: otpCode ? { otp_or_ref: otpCode } : {},
      verifyMap: otpCode ? { otp_or_ref: verifyFieldValue(otpCode, email.rawPlainText) } : {},
      noticeKey: "email.otp_fasttrack_reason" });
    if (!(await shouldSkipWrite(deps, email.id))) {
      await store.saveEmailItems(email.id, [item]);
      await saveStatus(deps, email, "tier2_done");
    }
    return;
  }
  if (email.specialType === "image_only") {
    if (!config.global.auto_vision_for_image_only) {
      const item = makeItem(email, batchId, "image", { summary: restoreLinksInText(email.cleanMarkdown, email.linkMap), noticeKey: "email.image_only_notice" });
      if (!(await shouldSkipWrite(deps, email.id))) {
        await store.saveEmailItems(email.id, [item]);
        await saveStatus(deps, email, "tier2_done");
      }
      return;
    }
    const visionSlot = await resolveRequiredSlot(store, "vision", true);
    const transcription = await callTextLLM(visionSlot, buildVisionMessages(email), deps.llmOptions);
    email = { ...email, visionTranscription: transcription };
    if (!(await shouldSkipWrite(deps, email.id))) await store.emails.put(email);
  }
  const aiEmail = withVision(email);
  const nowIso = new Date().toISOString();
  let events: Tier1AtomicEvent[];
  if (email.status === "tier1_done") {
    const pending = await store.items.where("emailId").equals(email.id).toArray();
    events = pending.filter((item) => item.ext["tier1Pending"] === true).map((item) => item.ext["event"]).filter(isAtomicEvent);
    if (events.length === 0) events = await runTier1(deps, config, batchId, aiEmail, preserveExistingItems);
  } else events = await runTier1(deps, config, batchId, aiEmail, preserveExistingItems);
  const eligible = events.map((event) => ({ event, rule: findRule(config, event.matched_rule_id) }))
    .filter(({ event, rule }) => event.importance_score >= config.global.tier2_threshold || rule?.override_spam === true);
  if (eligible.length === 0) {
    if (!(await shouldSkipWrite(deps, email.id))) {
      await store.saveEmailItems(email.id, []);
      await saveStatus(deps, email, "tier2_done");
    }
    return;
  }
  const tier2Slot = await resolveRequiredSlot(store, "tier2", true);
  const policies = await store.listPromptPolicies();
  const activeEventChains = await buildActiveEventChainsCatalog(store);
  const finalItems: ExtractedItem[] = [];
  const aiTags = new Set<string>();
  for (let index = 0; index < eligible.length; index += 1) {
    const entry = eligible[index];
    if (entry === undefined) continue;
    const output = await callStructuredLLM(tier2Slot, buildTier2Messages(aiEmail, entry.event, entry.rule, config, nowIso, {
      directive: policies.stage2_extraction.source === "default" ? undefined : policies.stage2_extraction.directive,
      bootstrapPrompt: deps.getBootstrapPrompt?.(),
      nowIso,
      activeEventChains,
    }), Tier2OutputSchema, deps.llmOptions);
    const restored = verifyAndRestoreExtraction({ summary: output.summary, actionUrl: output.action_url ?? null, fields: output.fields ?? {},
      customFields: entry.rule?.custom_fields ?? [], rawPlainText: aiEmail.rawPlainText, linkMap: aiEmail.linkMap });
    const reservedKeys = [
      ...(entry.event.matched_rule_id === null ? [] : [entry.event.matched_rule_id]),
      ...aiTags,
    ];
    const sanitizedTags = sanitizeAiGeneratedTags(output.tags, {
      reservedKeys,
      maxAiTags: Math.max(0, MAX_AI_TAGS_PER_RUN - aiTags.size),
      maxTotalTags: config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL,
    });
    for (const tag of sanitizedTags) aiTags.add(tag.toLowerCase());
    const ext: Record<string, unknown> = {};
    if (sanitizedTags.length > 0) ext["extra_tags"] = sanitizedTags;
    const topicKey = output.topic_key?.trim();
    if (topicKey !== undefined && topicKey.length > 0) ext["topic_key"] = topicKey;
    const chainTitle = output.chain_title?.trim();
    if (chainTitle !== undefined && chainTitle.length > 0) ext["chain_title"] = chainTitle;
    const rawCanonical: unknown = output.canonical_stage;
    const canonicalStage = extCanonicalStage(rawCanonical);
    if (canonicalStage !== undefined) ext["canonical_stage"] = canonicalStage;
    const statusLabel = sanitizeStatusLabel(output.status_label, canonicalStage ?? null, config.global.output_language);
    if (statusLabel !== undefined) ext["status_label"] = statusLabel;
    const residualNote = output.residual_note?.trim();
    if (residualNote !== undefined && residualNote.length > 0) ext["residual_note"] = residualNote;
    finalItems.push(makeItem(email, batchId, `item_${index}`, {
      ruleId: entry.event.matched_rule_id, title: output.title, summary: restored.summary, reason: output.reason,
      importanceScore: entry.event.importance_score, deadline: output.deadline ?? null, actionUrl: restored.actionUrl,
      fields: restored.fields, verifyMap: restored.verifyMap,
      ext }));
  }
  if (!(await shouldSkipWrite(deps, email.id))) {
    await store.saveEmailItems(email.id, finalItems);
    await saveStatus(deps, email, "tier2_done");
  }
}
function buildFallbackItem(email: StoredEmail, batchId: string): ExtractedItem {
  return makeItem(email, batchId, "fallback", { summary: restoreLinksInText(withVision(email).cleanMarkdown.slice(0, 280), email.linkMap), noticeKey: "email.parse_fallback", isParseFallback: true });
}
async function runQueue(deps: RunnerDeps, config: RulesConfig, batchId: string, emails: readonly StoredEmail[], opts?: RunnerRunOptions, restore?: Map<string, RerunSnapshot>): Promise<RunResult> {
  let processedCount = 0;
  let failedCount = 0;
  const total = emails.length;
  const emit = (phase: SyncProgressEvent["phase"], emailId?: string, noticeKey?: SyncProgressEvent["noticeKey"]): void => {
    try { opts?.onProgress?.({ batchId, phase, completed: processedCount + failedCount, total, currentEmailId: emailId, noticeKey }); } catch {}
  };
  emit("fetching");
  await runPool([...emails], async (queuedEmail) => {
    try { await processEmail(deps, config, batchId, queuedEmail, restore?.has(queuedEmail.id) === true); processedCount += 1; emit("done", queuedEmail.id); }
    catch (error) {
      if (await shouldSkipWrite(deps, queuedEmail.id)) return;
      const latest = (await deps.store.emails.get(queuedEmail.id)) ?? queuedEmail;
      if (error instanceof StructuredParseError) {
        const snapshot = restore?.get(latest.id);
        if (snapshot !== undefined && (snapshot.items.length > 0 || snapshot.email.status === "tier2_done")) {
          await markFailure(deps.store, latest, error, snapshot); failedCount += 1; emit("error", latest.id);
        } else {
          await deps.store.saveEmailItems(latest.id, [buildFallbackItem(latest, batchId)]); await saveStatus(deps, latest, "tier2_done");
          processedCount += 1; emit("done", latest.id, "email.parse_fallback");
        }
      } else {
        const failure = error instanceof Error ? error : new Error(String(error));
        await markFailure(deps.store, latest, failure, restore?.get(latest.id)); failedCount += 1; emit("error", latest.id);
      }
    }
  }, () => deps.llmOptions?.signal?.aborted === true);
  return { batchId, processedCount, failedCount };
}
export async function runSyncNew(deps: RunnerDeps, opts?: RunnerRunOptions): Promise<RunResult> {
  const { store, adapter } = deps;
  const batchId = makeBatchId();
  const config = await store.getConfig(deps.initialLocale);
  const blockedIds = await store.getTombstoneIdSet();
  const queued = new Map<string, StoredEmail>();
  const interrupted = (await store.emails.toArray()).filter((email) =>
    (email.status === "fetched" || email.status === "tier1_done") && !email.isIgnored && email.errorCode === undefined
    && !blockedIds.has(email.id));
  for (const email of interrupted) { const resumed = { ...email, syncBatchId: batchId }; await store.emails.put(resumed); queued.set(resumed.id, resumed); }
  const { cursors, rewoundAccounts } = await store.getEffectiveSyncCursors();
  const metas = await adapter.listNew(cursors, opts?.limitPerAccount);
  for (const meta of metas) {
    if (deps.llmOptions?.signal?.aborted === true) break;
    const emailId = await computeEmailId(meta);
    if (blockedIds.has(emailId)) continue;
    const existing = await store.emails.get(emailId);
    if (existing !== undefined) {
      let current = existing;
      if (meta.platformMessageId !== undefined && meta.platformMessageId !== existing.platformMessageId) {
        current = { ...existing, platformMessageId: meta.platformMessageId }; await store.emails.put(current);
      }
      if (current.status === "tier2_done" || current.status === "failed" || current.errorCode !== undefined) continue;
      const resumed = { ...current, syncBatchId: batchId };
      await store.emails.put(resumed); queued.set(resumed.id, resumed);
      continue;
    }
    const raw = await adapter.getRaw(meta.platformMessageId ?? meta.id);
    const cleaned = cleanEmail(raw, { blockedSenders: config.global.blocked_senders });
    const stored: StoredEmail = { ...meta, id: emailId, cleanMarkdown: cleaned.cleanMarkdown, rawPlainText: cleaned.rawPlainText,
      linkMap: cleaned.linkMap, attachments: cleaned.attachments, inlineImageCount: raw.inlineImageCount, largeImages: raw.largeImages,
      specialType: cleaned.specialType, otpCode: cleaned.otpCode, otpSentence: cleaned.otpSentence,
      status: "fetched", syncBatchId: batchId, isIgnored: cleaned.isBlockedSender };
    await store.emails.put(stored); queued.set(stored.id, stored);
  }
  if (rewoundAccounts.length > 0 && deps.llmOptions?.signal?.aborted !== true) {
    await store.clearSyncRewinds(rewoundAccounts);
  }
  return runQueue(deps, config, batchId, [...queued.values()], opts);
}
export async function runRerunAI(deps: RunnerDeps, emailIds: readonly string[], opts?: RunnerRunOptions): Promise<RunResult> {
  const { store } = deps;
  const batchId = makeBatchId();
  const config = await store.getConfig(deps.initialLocale);
  const emails: StoredEmail[] = [];
  const restore = new Map<string, RerunSnapshot>();
  const blockedIds = await store.getTombstoneIdSet();
  for (const emailId of new Set(emailIds)) {
    if (blockedIds.has(emailId)) continue;
    const email = await store.emails.get(emailId);
    if (email === undefined) continue;
    const previousItems = await store.items.where("emailId").equals(email.id).toArray();
    if (previousItems.length > 0 || email.status === "tier2_done" || email.status === "tier1_done") restore.set(email.id, { email, items: previousItems });
    const reset: StoredEmail = { ...email, syncBatchId: batchId, status: email.status === "tier1_done" && email.errorCode !== undefined ? "tier1_done" : "fetched",
      errorCode: undefined, errorMsg: undefined, isIgnored: email.isIgnored || isSenderBlocked(email.sender, config.global.blocked_senders) };
    await store.emails.put(reset);
    emails.push(reset);
  }
  return runQueue(deps, config, batchId, emails, opts, restore);
}
interface CompactItem {
  id: string; ruleId: string | null; ruleName: string | null; fixedBriefingPrefix: string | null;
  receivedAt: number; sender: string; title: string; summary: string;
  reason: string; importanceScore: number; deadline: string | null; actionUrl: string | null;
  fields: Record<string, unknown>; verifyMap: Record<string, VerifyStatus>;
  topicKey: string | null; chainTitle: string | null; canonicalStage: CanonicalEventStage | null;
  statusLabel: string | null; residualNote: string | null; standaloneSource?: EventNodeSource;
}
function compactItem(item: ExtractedItem, sender: string, config: RulesConfig): CompactItem {
  const rule = findRule(config, item.ruleId);
  return {
    id: item.id, ruleId: item.ruleId, ruleName: rule?.name ?? null, fixedBriefingPrefix: ruleBriefingPrefix(rule) ?? null,
    receivedAt: item.receivedAt, sender, title: item.title, summary: item.summary,
    reason: item.reason, importanceScore: item.importanceScore, deadline: item.deadline ?? null, actionUrl: item.actionUrl ?? null,
    fields: item.fields, verifyMap: item.verifyMap,
    topicKey: extString(item.ext, "topic_key") ?? null,
    chainTitle: extString(item.ext, "chain_title") ?? null,
    canonicalStage: extCanonicalStage(item.ext["canonical_stage"]) ?? null,
    statusLabel: extString(item.ext, "status_label") ?? null,
    residualNote: extString(item.ext, "residual_note") ?? null,
  };
}
function fitBudget(items: CompactItem[], maxInputChars: number): number {
  let truncatedCount = 0;
  const lengths = items.map((item) => JSON.stringify(item).length);
  let total = lengths.reduce((sum, length) => sum + length, 0) + Math.max(0, lengths.length - 1) + 2;
  while (items.length > 1 && total > maxInputChars) {
    const removedLength = lengths.pop() ?? 0;
    items.pop();
    total -= removedLength + 1;
    truncatedCount += 1;
  }
  const first = items[0];
  if (first !== undefined && total > maxInputChars) {
    let firstLength = lengths[0] ?? 0;
    first.fields = {};
    let nextLength = JSON.stringify(first).length;
    total += nextLength - firstLength;
    firstLength = nextLength;
    while (first.summary.length > 0 && total > maxInputChars) {
      first.summary = first.summary.slice(0, Math.floor(first.summary.length / 2));
      nextLength = JSON.stringify(first).length;
      total += nextLength - firstLength;
      firstLength = nextLength;
    }
  }
  return truncatedCount;
}
export async function runGenerateReport(deps: RunnerDeps, params: GenerateReportParams): Promise<StoredReport> {
  const { store } = deps;
  const config = await store.getConfig(deps.initialLocale);
  const selection = await selectScopedData(store, params.timeScope, params.filters);
  const standaloneFromTs = params.timeScope.mode === "date_range"
    ? params.timeScope.fromTs
    : params.timeScope.mode === "since_last_report"
      ? (selection.latestPreviousReport?.coveredToTs ?? 0)
      : selection.coveredFromTs;
  const standaloneToTs = params.timeScope.mode === "date_range"
    ? params.timeScope.toTs
    : params.timeScope.mode === "since_last_report"
      ? Date.now()
      : selection.coveredToTs;
  const standaloneNodes = await listStandaloneReportNodes(store, standaloneFromTs, standaloneToTs);
  if (selection.items.length === 0 && standaloneNodes.length === 0) throw new CoreEngineError("engine.error.report_empty");
  const sorted = [...selection.items].sort((a, b) => b.importanceScore - a.importanceScore || b.receivedAt - a.receivedAt);
  const compact: CompactItem[] = sorted.map((item) => compactItem(item, selection.emailMap.get(item.emailId)?.sender ?? "", config));
  for (const entry of standaloneNodes) {
    const { node, chain } = entry;
    compact.push({
      id: node.id, ruleId: null, ruleName: null, fixedBriefingPrefix: null,
      receivedAt: node.occurredAt, sender: "", title: neutralizeFenceMarkers(node.title),
      summary: neutralizeFenceMarkers(node.note ?? ""), reason: "", importanceScore: 5,
      deadline: null, actionUrl: null, fields: {}, verifyMap: {},
      topicKey: chain.topicKey, chainTitle: neutralizeFenceMarkers(chain.title),
      canonicalStage: chain.canonicalStage, statusLabel: neutralizeFenceMarkers(chain.statusLabel),
      residualNote: chain.residualNote !== undefined ? neutralizeFenceMarkers(chain.residualNote) : null,
      standaloneSource: node.source,
    });
  }
  const truncatedCount = fitBudget(compact, params.maxInputChars ?? MAX_INPUT_CHARS);
  const activeEventChains = await buildActiveEventChainsCatalog(store);
  const tier3Slot = await resolveRequiredSlot(store, "tier3", true);
  const policies = await store.listPromptPolicies();
  const nowIso = new Date().toISOString();
  const markdown = await callTextLLM(tier3Slot, buildTier3Messages(JSON.stringify(compact), config, {
    previousReport: selection.latestPreviousReport, customInstruction: params.customInstruction, truncatedCount,
    directive: policies.stage3_briefing.source === "default" ? undefined : policies.stage3_briefing.directive,
    nowIso, activeEventChains }), deps.llmOptions);
  const createdAt = Date.now();
  const report: StoredReport = { id: `report_${createdAt}_${randomHex()}`, createdAt,
    batchId: params.timeScope.mode === "batch" ? params.timeScope.batchId : undefined, markdown,
    coveredFromTs: selection.coveredFromTs, coveredToTs: selection.coveredToTs,
    itemIds: compact.map((item) => item.id), outputLanguage: config.global.output_language, truncatedCount,
    checkpointEligible: advancesGlobalCheckpoint(params.timeScope, params.filters) };
  await store.reports.put(report);
  return report;
}
