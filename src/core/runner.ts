import type { MailAdapter } from "../types/adapter";
import type { ModelSlotConfig, Rule, RulesConfig, SlotName } from "../types/config";
import type { EventNodeSource, ExtractedItem, GenerateReportParams, StoredEmail, StoredReport, SyncProgressEvent, VerifyStatus } from "../types/email";
import type { LocaleCode } from "../types/i18n";
import type { CleverInboxStore } from "./store";
import type { LLMClientOptions } from "./llmClient";
import { LLMHttpError, StructuredParseError, callStructuredLLM, callTextLLM, extractDirtyJson } from "./llmClient";
import { cleanEmail, computeEmailId, isSenderBlocked } from "./cleaner";
import { restoreLinksInText, restoreUrlToken, verifyAndRestoreExtraction, verifyFieldValue } from "./verifier";
import {
  CANONICAL_EVENT_STAGES, Tier1OutputSchema, Tier2OutputSchema, buildTier1Messages, buildTier2Messages,
  buildTier3Messages, buildVisionMessages, sanitizeStatusLabel,
  type CanonicalEventStage, type Tier1AtomicEvent,
} from "./prompts";
import {
  Stage1BatchResultSchema, Stage2BatchResultSchema, buildTier1BatchMessages, buildTier2BatchMessages,
  makeStage2ItemKey, packStage1Batches, packStage2Batches, type Stage2BatchTask,
} from "./microBatchPrompts";
import { MAX_AI_TAGS_PER_RUN, MAX_TAGS_PER_EMAIL, sanitizeAiGeneratedTags } from "./tagHygiene";
import { CoreEngineError, advancesGlobalCheckpoint, selectScopedData } from "./scopeFilter";
import { markFailure, withVision, type RerunSnapshot } from "./runnerState";
import { buildActiveEventChainsCatalog, buildStandardTagPoolHint, listStandaloneReportNodes, neutralizeFenceMarkers, normalizeTopicKey } from "./eventChains";
import { t } from "../i18n";
const CONCURRENCY = 3;
const MAX_INPUT_CHARS = 80_000;
const FIRST_WINDOW_SIZE = 24;
const STEADY_WINDOW_SIZE = 108;
const STAGE1_BATCH_CONCURRENCY = 6;
const STAGE2_BATCH_CONCURRENCY = 6;
const FALLBACK_SPLIT_CONCURRENCY = 8;
const PREFETCH_CONCURRENCY = 20;
const FATAL_AUTH_STATUSES = new Set([401, 402, 403]);
function randomHex(): string {
  const bytes = new Uint8Array(3); globalThis.crypto.getRandomValues(bytes);
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function makeBatchId(): string { return `batch_${Date.now()}_${randomHex()}`; }
function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}
export interface RunnerDeps { store: CleverInboxStore; adapter: MailAdapter; llmOptions?: LLMClientOptions; initialLocale?: LocaleCode; getBootstrapPrompt?: () => string | undefined; }
export interface RunnerRunOptions {
  onProgress?: (event: SyncProgressEvent) => void;
  limitPerAccount?: number;
  onWindowCompleted?: (emailIds: readonly string[]) => Promise<void> | void;
  projectEmailIds?: ReadonlySet<string>;
  repairSignature?: string;
  resolveProjectForEmail?: (email: StoredEmail, ruleId: string | null) => string | null;
}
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
async function runPoolWithLimit<T>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<void>,
  shouldStop?: () => boolean,
): Promise<void> {
  if (items.length === 0) return;
  const width = Math.max(1, Math.min(limit, items.length));
  let cursor = 0;
  const runners = Array.from({ length: width }, async () => {
    while (cursor < items.length) {
      if (shouldStop?.() === true) break;
      const item = items[cursor];
      cursor += 1;
      if (item !== undefined) await worker(item);
    }
  });
  await Promise.all(runners);
}
interface ActiveChainMatcher { emailIds: ReadonlySet<string>; tokens: ReadonlySet<string>; }
function chainTokenSet(text: string): string[] {
  return normalizeTopicKey(text).split("-").filter((token) => token.length >= 2);
}
async function buildActiveChainMatcher(store: CleverInboxStore): Promise<ActiveChainMatcher> {
  const chains = await store.listEventChains({ includeArchived: false });
  const emailIds = new Set<string>();
  const tokens = new Set<string>();
  for (const chain of chains) {
    if (chain.canonicalStage === "completed") continue;
    for (const emailId of chain.boundEmailIds) emailIds.add(emailId);
    for (const token of chainTokenSet(`${chain.topicKey} ${chain.title}`)) tokens.add(token);
  }
  return { emailIds, tokens };
}
function emailChainTokens(email: StoredEmail): string[] {
  const tokens = new Set<string>(chainTokenSet(`${email.sender} ${email.subject}`));
  const lower = email.sender.toLowerCase();
  const at = lower.indexOf("@");
  if (at >= 0) {
    for (const part of lower.slice(at + 1).split(".")) {
      const trimmed = part.trim();
      if (trimmed.length >= 3) tokens.add(trimmed);
    }
  }
  return [...tokens];
}
function isAbortLike(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { name?: unknown; code?: unknown };
  return candidate.name === "AbortError" || candidate.name === "LLMAbortError" || candidate.code === "ABORT_ERR";
}
function isFatalError(error: unknown): boolean {
  return error instanceof LLMHttpError && FATAL_AUTH_STATUSES.has(error.status);
}
function shouldPropagate(error: unknown): boolean {
  return isAbortLike(error) || isFatalError(error);
}
function buildWindowSizes(total: number): number[] {
  if (total <= 0) return [];
  const sizes: number[] = [];
  let remaining = total;
  sizes.push(Math.min(FIRST_WINDOW_SIZE, remaining));
  remaining -= FIRST_WINDOW_SIZE;
  while (remaining > 0) {
    sizes.push(Math.min(STEADY_WINDOW_SIZE, remaining));
    remaining -= STEADY_WINDOW_SIZE;
  }
  return sizes;
}
interface RunContext {
  deps: RunnerDeps;
  config: RulesConfig;
  batchId: string;
  restore?: Map<string, RerunSnapshot>;
  nowIso: string;
  stage1Directive: string | undefined;
  stage2Directive: string | undefined;
  bootstrapPrompt: string | undefined;
  activeEventChains: string | undefined;
  standardTagPool: string;
  repairSignature: string | undefined;
  projectEmailIds: ReadonlySet<string>;
  resolveProjectForEmail: ((email: StoredEmail, ruleId: string | null) => string | null) | undefined;
  activeChainEmailIds: ReadonlySet<string>;
  activeChainTokens: ReadonlySet<string>;
}
interface Stage1Entry { email: StoredEmail; promptEmail: StoredEmail; preserve: boolean; }
type Stage1Outcome = { ok: true; events: Tier1AtomicEvent[] } | { ok: false; error: unknown };
interface Tier1OutputLike {
  is_pure_spam: boolean;
  atomic_events: readonly { temp_title: string; excerpt: string; importance_score: number; matched_rule_id?: string | null; link_keys?: string[] }[];
}
function keepEvents(output: Tier1OutputLike, config: RulesConfig): Tier1AtomicEvent[] {
  return output.atomic_events.filter((event) => {
    const rule = findRule(config, event.matched_rule_id);
    return !output.is_pure_spam || (rule?.enabled === true && rule.override_spam === true);
  }).map((event) => ({ ...event, matched_rule_id: event.matched_rule_id ?? null, link_keys: event.link_keys ?? [] }));
}
async function persistTier1(
  ctx: RunContext,
  promptEmail: StoredEmail,
  saveEmail: StoredEmail,
  output: Tier1OutputLike,
  preserveExistingItems: boolean,
): Promise<Tier1AtomicEvent[]> {
  const kept = keepEvents(output, ctx.config);
  const pending = kept.map((event, index) => makeItem(promptEmail, ctx.batchId, `t1_${index}`, {
    ruleId: event.matched_rule_id, title: event.temp_title, summary: event.excerpt, importanceScore: event.importance_score, ext: { tier1Pending: true, event } }));
  if (!(await shouldSkipWrite(ctx.deps, saveEmail.id))) {
    if (preserveExistingItems) await ctx.deps.store.putEmailItems(pending);
    else await ctx.deps.store.saveEmailItems(saveEmail.id, pending);
    await saveStatus(ctx.deps, saveEmail, "tier1_done");
    saveEmail.status = "tier1_done";
  }
  return kept;
}
async function runTier1Single(ctx: RunContext, entry: Stage1Entry): Promise<Tier1AtomicEvent[]> {
  const slot = await resolveRequiredSlot(ctx.deps.store, "tier1", false);
  const output = await callStructuredLLM(slot, buildTier1Messages(entry.promptEmail, ctx.config, {
    directive: ctx.stage1Directive,
    bootstrapPrompt: ctx.bootstrapPrompt,
    nowIso: ctx.nowIso,
    activeEventChains: ctx.activeEventChains,
    standardTagPool: ctx.standardTagPool,
  }), Tier1OutputSchema, ctx.deps.llmOptions);
  return persistTier1(ctx, entry.promptEmail, entry.email, output, entry.preserve);
}
async function runTier1BatchCall(ctx: RunContext, entries: readonly Stage1Entry[]): Promise<Map<string, Tier1AtomicEvent[]>> {
  const slot = await resolveRequiredSlot(ctx.deps.store, "tier1", false);
  const messages = buildTier1BatchMessages(entries.map((entry) => entry.promptEmail), ctx.config, {
    directive: ctx.stage1Directive,
    bootstrapPrompt: ctx.bootstrapPrompt,
    nowIso: ctx.nowIso,
    activeEventChains: ctx.activeEventChains,
    standardTagPool: ctx.standardTagPool,
  });
  const raw = await callTextLLM(slot, messages, { ...ctx.deps.llmOptions, jsonMode: true });
  const parsed = extractDirtyJson(raw);
  if (!isRecord(parsed) || !Array.isArray(parsed["results"])) {
    throw new StructuredParseError("Tier 1 micro-batch response missing results array", raw);
  }
  const byId = new Map(entries.map((entry) => [entry.email.id, entry] as const));
  const result = new Map<string, Tier1AtomicEvent[]>();
  for (const entry of parsed["results"]) {
    const parsedResult = Stage1BatchResultSchema.safeParse(entry);
    if (!parsedResult.success) continue;
    const target = byId.get(parsedResult.data.email_id);
    if (target === undefined || result.has(target.email.id)) continue;
    const events = await persistTier1(ctx, target.promptEmail, target.email, parsedResult.data, target.preserve);
    result.set(target.email.id, events);
  }
  return result;
}
async function runStage1Group(
  ctx: RunContext,
  entries: readonly Stage1Entry[],
  out: Map<string, Stage1Outcome>,
): Promise<void> {
  if (entries.length === 0) return;
  if (entries.length === 1) {
    const entry = entries[0];
    if (entry === undefined) return;
    try {
      const events = await runTier1Single(ctx, entry);
      out.set(entry.email.id, { ok: true, events });
    } catch (error) {
      if (shouldPropagate(error)) throw error;
      out.set(entry.email.id, { ok: false, error });
    }
    return;
  }
  let partial = new Map<string, Tier1AtomicEvent[]>();
  try {
    partial = await runTier1BatchCall(ctx, entries);
  } catch (error) {
    if (shouldPropagate(error)) throw error;
    partial = new Map();
  }
  for (const entry of entries) {
    const events = partial.get(entry.email.id);
    if (events !== undefined) out.set(entry.email.id, { ok: true, events });
  }
  const remaining = entries.filter((entry) => !partial.has(entry.email.id));
  if (remaining.length === 0) return;
  await runPoolWithLimit(remaining, FALLBACK_SPLIT_CONCURRENCY, async (entry) => {
    await runStage1Group(ctx, [entry], out);
  });
}
interface Stage2PlanEntry { email: StoredEmail; event: Tier1AtomicEvent; rule: Rule | undefined; eventIndex: number; itemKey: string; }
interface FastTrackEntry { event: Tier1AtomicEvent; rule: Rule | undefined; eventIndex: number; expiredOtp: boolean; }
interface Stage2Plan { email: StoredEmail; promptEmail: StoredEmail; eligible: Stage2PlanEntry[]; fastTrack: FastTrackEntry[]; }
interface Tier2OutputShape {
  title: string; summary: string; reason: string; deadline?: string | null; action_url?: string | null;
  fields: Record<string, unknown>; tags: string[]; topic_key?: string | null; chain_title?: string | null;
  canonical_stage?: unknown; status_label?: string | null; residual_note?: string | null;
}
type Stage2Outcome = { ok: true; output: Tier2OutputShape } | { ok: false; error: unknown };
async function runTier2Single(ctx: RunContext, task: Stage2BatchTask): Promise<Tier2OutputShape> {
  const slot = await resolveRequiredSlot(ctx.deps.store, "tier2", true);
  const activeEventChains = await buildActiveEventChainsCatalog(ctx.deps.store, {
    maxChains: 25,
    maxTokensBudget: 750,
    batchEmails: [task.email],
  });
  const output = await callStructuredLLM(slot, buildTier2Messages(task.email, task.event, task.rule, ctx.config, ctx.nowIso, {
    directive: ctx.stage2Directive,
    bootstrapPrompt: ctx.bootstrapPrompt,
    nowIso: ctx.nowIso,
    activeEventChains,
    standardTagPool: ctx.standardTagPool,
  }), Tier2OutputSchema, ctx.deps.llmOptions);
  return { ...output, fields: output.fields ?? {}, tags: output.tags ?? [] };
}
async function runTier2BatchCall(ctx: RunContext, tasks: readonly Stage2BatchTask[]): Promise<Map<string, Tier2OutputShape>> {
  const slot = await resolveRequiredSlot(ctx.deps.store, "tier2", true);
  const activeEventChains = await buildActiveEventChainsCatalog(ctx.deps.store, {
    maxChains: 25,
    maxTokensBudget: 750,
    batchEmails: tasks.map((task) => task.email),
  });
  const messages = buildTier2BatchMessages(tasks, ctx.config, ctx.nowIso, {
    directive: ctx.stage2Directive,
    bootstrapPrompt: ctx.bootstrapPrompt,
    nowIso: ctx.nowIso,
    activeEventChains,
    standardTagPool: ctx.standardTagPool,
  });
  const raw = await callTextLLM(slot, messages, { ...ctx.deps.llmOptions, jsonMode: true });
  const parsed = extractDirtyJson(raw);
  if (!isRecord(parsed) || !Array.isArray(parsed["results"])) {
    throw new StructuredParseError("Tier 2 micro-batch response missing results array", raw);
  }
  const byKey = new Set(tasks.map((task) => task.itemKey));
  const result = new Map<string, Tier2OutputShape>();
  for (const entry of parsed["results"]) {
    const parsedResult = Stage2BatchResultSchema.safeParse(entry);
    if (!parsedResult.success) continue;
    const { item_key: itemKey, ...output } = parsedResult.data;
    if (!byKey.has(itemKey) || result.has(itemKey)) continue;
    result.set(itemKey, { ...output, fields: output.fields ?? {}, tags: output.tags ?? [] });
  }
  return result;
}
async function runStage2Group(
  ctx: RunContext,
  tasks: readonly Stage2BatchTask[],
  out: Map<string, Stage2Outcome>,
): Promise<void> {
  if (tasks.length === 0) return;
  if (tasks.length === 1) {
    const task = tasks[0];
    if (task === undefined) return;
    try {
      const output = await runTier2Single(ctx, task);
      out.set(task.itemKey, { ok: true, output });
    } catch (error) {
      if (shouldPropagate(error)) throw error;
      out.set(task.itemKey, { ok: false, error });
    }
    return;
  }
  let partial = new Map<string, Tier2OutputShape>();
  try {
    partial = await runTier2BatchCall(ctx, tasks);
  } catch (error) {
    if (shouldPropagate(error)) throw error;
    partial = new Map();
  }
  for (const task of tasks) {
    const output = partial.get(task.itemKey);
    if (output !== undefined) out.set(task.itemKey, { ok: true, output });
  }
  const remaining = tasks.filter((task) => !partial.has(task.itemKey));
  if (remaining.length === 0) return;
  await runPoolWithLimit(remaining, FALLBACK_SPLIT_CONCURRENCY, async (task) => {
    await runStage2Group(ctx, [task], out);
  });
}
interface PreparedEmail { email: StoredEmail; promptEmail: StoredEmail; events: Tier1AtomicEvent[] | null; preserve: boolean; }
interface PrepareResult { terminal: boolean; prepared?: PreparedEmail; }
async function prepareEmail(ctx: RunContext, input: StoredEmail, preserveExistingItems: boolean): Promise<PrepareResult> {
  const store = ctx.deps.store;
  let email = input;
  if (email.status === "tier2_done") return { terminal: true };
  if (isSenderBlocked(email.sender, ctx.config.global.blocked_senders)) {
    if (!(await shouldSkipWrite(ctx.deps, email.id))) {
      await store.saveEmailItems(email.id, []);
      await store.emails.put({ ...email, isIgnored: true, status: "tier2_done" });
    }
    return { terminal: true };
  }
  if (email.specialType === "otp_fasttrack") {
    const otpCode = email.otpCode;
    const otpLine = email.otpSentence ?? email.cleanMarkdown;
    const item = makeItem(email, ctx.batchId, "otp", {
      ruleId: null, summary: restoreLinksInText(otpLine, email.linkMap),
      reason: t(ctx.config.global.ui_locale, "email.otp_fasttrack_reason"), importanceScore: 9,
      fields: otpCode ? { otp_or_ref: otpCode } : {},
      verifyMap: otpCode ? { otp_or_ref: verifyFieldValue(otpCode, email.rawPlainText) } : {},
      noticeKey: "email.otp_fasttrack_reason" });
    if (!(await shouldSkipWrite(ctx.deps, email.id))) {
      await store.saveEmailItems(email.id, [item]);
      await saveStatus(ctx.deps, email, "tier2_done");
    }
    return { terminal: true };
  }
  if (email.specialType === "image_only") {
    if (!ctx.config.global.auto_vision_for_image_only) {
      const item = makeItem(email, ctx.batchId, "image", { summary: restoreLinksInText(email.cleanMarkdown, email.linkMap), noticeKey: "email.image_only_notice" });
      if (!(await shouldSkipWrite(ctx.deps, email.id))) {
        await store.saveEmailItems(email.id, [item]);
        await saveStatus(ctx.deps, email, "tier2_done");
      }
      return { terminal: true };
    }
    const visionSlot = await resolveRequiredSlot(store, "vision", true);
    const transcription = await callTextLLM(visionSlot, buildVisionMessages(email), ctx.deps.llmOptions);
    email = { ...email, visionTranscription: transcription };
    if (!(await shouldSkipWrite(ctx.deps, email.id))) await store.emails.put(email);
  }
  const aiEmail = withVision(email);
  if (email.status === "tier1_done") {
    const pending = await store.items.where("emailId").equals(email.id).toArray();
    const events = pending.filter((item) => item.ext["tier1Pending"] === true).map((item) => item.ext["event"]).filter(isAtomicEvent);
    if (events.length > 0) return { terminal: false, prepared: { email, promptEmail: aiEmail, events, preserve: false } };
  }
  return { terminal: false, prepared: { email, promptEmail: aiEmail, events: null, preserve: preserveExistingItems } };
}
const OTP_KEYWORDS = /(?:验证码|校验码|动态码|登录码|verification\s*code|one[- ]?time\s*(?:code|password)|\botp\b)/i;
const OTP_BREACH_KEYWORDS = /(?:安全|风险|异常登录|异常活动|密码泄露|账号被盗|breach|security\s*alert|unauthorized|suspicious)/i;

function emailAgeMinutes(nowMs: number, receivedAt: number): number {
  return Math.max(0, Math.floor((nowMs - receivedAt) / 60_000));
}

function eventMatchesActiveChain(email: StoredEmail, ctx: RunContext): boolean {
  if (ctx.projectEmailIds.has(email.id)) return true;
  if (ctx.resolveProjectForEmail !== undefined && ctx.resolveProjectForEmail(email, null) !== null) return true;
  if (ctx.activeChainEmailIds.has(email.id)) return true;
  return emailChainTokens(email).some((token) => ctx.activeChainTokens.has(token));
}

function classifyFastTrack(
  ctx: RunContext,
  email: StoredEmail,
  event: Tier1AtomicEvent,
  rule: Rule | undefined,
): { fastTrack: boolean; expiredOtp: boolean } {
  if ((rule?.custom_fields.length ?? 0) > 0 || rule?.override_spam === true) return { fastTrack: false, expiredOtp: false };
  if (eventMatchesActiveChain(email, ctx)) return { fastTrack: false, expiredOtp: false };
  const parsedNow = Date.parse(ctx.nowIso);
  const ageMinutes = emailAgeMinutes(Number.isFinite(parsedNow) ? parsedNow : Date.now(), email.receivedAt);
  const otpText = `${email.subject} ${event.temp_title} ${event.excerpt}`;
  const expiredOtp = ageMinutes > 15 && OTP_KEYWORDS.test(otpText) && !OTP_BREACH_KEYWORDS.test(otpText);
  if (event.needs_deep_extraction === false) return { fastTrack: true, expiredOtp };
  if (expiredOtp) return { fastTrack: true, expiredOtp };
  if (event.needs_deep_extraction !== true && event.importance_score < ctx.config.global.tier2_threshold) {
    return { fastTrack: true, expiredOtp };
  }
  return { fastTrack: false, expiredOtp };
}

function buildStage2Plan(ctx: RunContext, email: StoredEmail, promptEmail: StoredEmail, events: readonly Tier1AtomicEvent[]): Stage2Plan {
  const eligible: Stage2PlanEntry[] = [];
  const fastTrack: FastTrackEntry[] = [];
  events.forEach((event, eventIndex) => {
    const rule = findRule(ctx.config, event.matched_rule_id);
    const decision = classifyFastTrack(ctx, email, event, rule);
    if (decision.fastTrack) {
      fastTrack.push({ event, rule, eventIndex, expiredOtp: decision.expiredOtp });
      return;
    }
    if (event.importance_score >= ctx.config.global.tier2_threshold || rule?.override_spam === true) {
      eligible.push({ email: promptEmail, event, rule, eventIndex, itemKey: makeStage2ItemKey(promptEmail.id, eventIndex) });
    }
  });
  return { email, promptEmail, eligible, fastTrack };
}

function firstRestoredActionUrl(event: Tier1AtomicEvent, email: StoredEmail): string | null {
  for (const key of event.link_keys ?? []) {
    const restored = restoreUrlToken(key, email.linkMap);
    if (restored !== null && restored.trim().length > 0) return restored;
  }
  return null;
}

function buildFastTrackItems(ctx: RunContext, plan: Stage2Plan): ExtractedItem[] {
  const items: ExtractedItem[] = [];
  const usedTags = new Set<string>();
  for (const entry of plan.fastTrack) {
    const matchedRuleId = entry.event.matched_rule_id ?? null;
    const sanitizedTags = sanitizeAiGeneratedTags(entry.event.tags ?? [], {
      reservedKeys: matchedRuleId === null ? [...usedTags] : [matchedRuleId, ...usedTags],
      maxAiTags: Math.max(0, MAX_AI_TAGS_PER_RUN - usedTags.size),
      maxTotalTags: ctx.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL,
    });
    for (const tag of sanitizedTags) usedTags.add(tag.toLowerCase());
    const ext: Record<string, unknown> = { fast_tracked: true };
    if (sanitizedTags.length > 0) ext["extra_tags"] = sanitizedTags;
    if (ctx.repairSignature !== undefined) ext["repair_sig"] = ctx.repairSignature;
    const summarySource = entry.event.excerpt.trim() || plan.promptEmail.cleanMarkdown.slice(0, 180);
    items.push(makeItem(plan.promptEmail, ctx.batchId, `item_${entry.eventIndex}`, {
      ruleId: matchedRuleId,
      title: entry.event.temp_title.trim() || plan.promptEmail.subject,
      summary: restoreLinksInText(summarySource, plan.promptEmail.linkMap),
      reason: "",
      importanceScore: entry.expiredOtp ? Math.min(2, entry.event.importance_score) : entry.event.importance_score,
      actionUrl: firstRestoredActionUrl(entry.event, plan.promptEmail),
      fields: {},
      verifyMap: {},
      ext,
    }));
  }
  return items;
}
function buildFinalItems(ctx: RunContext, plan: Stage2Plan, outputs: Map<string, Stage2Outcome>): ExtractedItem[] | null {
  const finalItems: ExtractedItem[] = [];
  const aiTags = new Set<string>();
  for (const entry of plan.eligible) {
    const outcome = outputs.get(entry.itemKey);
    if (outcome === undefined || !outcome.ok) return null;
    const output = outcome.output;
    const restored = verifyAndRestoreExtraction({ summary: output.summary, actionUrl: output.action_url ?? null, fields: output.fields ?? {},
      customFields: entry.rule?.custom_fields ?? [], rawPlainText: plan.promptEmail.rawPlainText, linkMap: plan.promptEmail.linkMap });
    const matchedRuleId = entry.event.matched_rule_id ?? null;
    const reservedKeys = [
      ...(matchedRuleId === null ? [] : [matchedRuleId]),
      ...aiTags,
    ];
    const sanitizedTags = sanitizeAiGeneratedTags(output.tags, {
      reservedKeys,
      maxAiTags: Math.max(0, MAX_AI_TAGS_PER_RUN - aiTags.size),
      maxTotalTags: ctx.config.global.max_tags_per_email ?? MAX_TAGS_PER_EMAIL,
    });
    for (const tag of sanitizedTags) aiTags.add(tag.toLowerCase());
    const ext: Record<string, unknown> = {};
    if (sanitizedTags.length > 0) ext["extra_tags"] = sanitizedTags;
    const topicKey = output.topic_key?.trim();
    if (topicKey !== undefined && topicKey.length > 0) ext["topic_key"] = topicKey;
    const chainTitle = output.chain_title?.trim();
    if (chainTitle !== undefined && chainTitle.length > 0) ext["chain_title"] = chainTitle;
    const canonicalStage = extCanonicalStage(output.canonical_stage);
    if (canonicalStage !== undefined) ext["canonical_stage"] = canonicalStage;
    const statusLabel = sanitizeStatusLabel(output.status_label, canonicalStage ?? null, ctx.config.global.output_language);
    if (statusLabel !== undefined) ext["status_label"] = statusLabel;
    const residualNote = output.residual_note?.trim();
    if (residualNote !== undefined && residualNote.length > 0) ext["residual_note"] = residualNote;
    if (ctx.repairSignature !== undefined) ext["repair_sig"] = ctx.repairSignature;
    finalItems.push(makeItem(plan.promptEmail, ctx.batchId, `item_${entry.eventIndex}`, {
      ruleId: entry.event.matched_rule_id, title: output.title, summary: restored.summary, reason: output.reason,
      importanceScore: entry.event.importance_score, deadline: output.deadline ?? null, actionUrl: restored.actionUrl,
      fields: restored.fields, verifyMap: restored.verifyMap, ext }));
  }
  return finalItems;
}
function buildFallbackItem(email: StoredEmail, batchId: string): ExtractedItem {
  return makeItem(email, batchId, "fallback", { summary: restoreLinksInText(withVision(email).cleanMarkdown.slice(0, 280), email.linkMap), noticeKey: "email.parse_fallback", isParseFallback: true });
}
type FailureOutcome = { outcome: "processed" | "failed" | "skipped"; noticeKey?: SyncProgressEvent["noticeKey"] };
async function handleEmailFailure(ctx: RunContext, email: StoredEmail, error: unknown): Promise<FailureOutcome> {
  const deps = ctx.deps;
  if (await shouldSkipWrite(deps, email.id)) return { outcome: "skipped" };
  const latest = (await deps.store.emails.get(email.id)) ?? email;
  if (error instanceof StructuredParseError) {
    const snapshot = ctx.restore?.get(latest.id);
    if (snapshot !== undefined && (snapshot.items.length > 0 || snapshot.email.status === "tier2_done")) {
      await markFailure(deps.store, latest, error, snapshot);
      return { outcome: "failed" };
    }
    await deps.store.saveEmailItems(latest.id, [buildFallbackItem(latest, ctx.batchId)]);
    await saveStatus(deps, latest, "tier2_done");
    return { outcome: "processed", noticeKey: "email.parse_fallback" };
  }
  const failure = error instanceof Error ? error : new Error(String(error));
  await markFailure(deps.store, latest, failure, ctx.restore?.get(latest.id));
  return { outcome: "failed" };
}
async function runQueue(ctx: RunContext, emails: readonly StoredEmail[], opts?: RunnerRunOptions): Promise<RunResult> {
  const deps = ctx.deps;
  let processedCount = 0;
  let failedCount = 0;
  const total = emails.length;
  const emit = (phase: SyncProgressEvent["phase"], emailId?: string, noticeKey?: SyncProgressEvent["noticeKey"]): void => {
    try { opts?.onProgress?.({ batchId: ctx.batchId, phase, completed: processedCount + failedCount, total, currentEmailId: emailId, noticeKey }); } catch {}
  };
  emit("fetching");
  const sorted = [...emails].sort((left, right) => right.receivedAt - left.receivedAt);
  const windows: StoredEmail[][] = [];
  let offset = 0;
  for (const size of buildWindowSizes(sorted.length)) {
    windows.push(sorted.slice(offset, offset + size));
    offset += size;
  }
  let fatalError: unknown = null;
  const stopped = (): boolean => deps.llmOptions?.signal?.aborted === true || fatalError !== null;

  const handleFailureResult = async (email: StoredEmail, error: unknown): Promise<void> => {
    const outcome = await handleEmailFailure(ctx, email, error);
    if (outcome.outcome === "processed") { processedCount += 1; emit("done", email.id, outcome.noticeKey); }
    else if (outcome.outcome === "failed") { failedCount += 1; emit("error", email.id); }
  };

  for (const window of windows) {
    if (stopped()) break;
    const prepared: PreparedEmail[] = [];
    await runPool(window, async (queued) => {
      if (stopped()) return;
      try {
        const prep = await prepareEmail(ctx, queued, ctx.restore?.has(queued.id) === true);
        if (prep.terminal) { processedCount += 1; emit("done", queued.id); return; }
        if (prep.prepared !== undefined) prepared.push(prep.prepared);
      } catch (error) {
        if (shouldPropagate(error)) { fatalError = error; return; }
        await handleFailureResult(queued, error);
      }
    }, stopped);
    if (fatalError !== null || stopped()) break;

    const stage1Out = new Map<string, Stage1Outcome>();
    const needTier1 = prepared.filter((entry) => entry.events === null);
    if (needTier1.length > 0) {
      const byId = new Map(needTier1.map((entry) => [entry.email.id, entry] as const));
      try {
        const toEntries = (batch: readonly StoredEmail[]): Stage1Entry[] => batch
          .map((email) => byId.get(email.id))
          .filter((entry): entry is PreparedEmail => entry !== undefined)
          .map((entry) => ({ email: entry.email, promptEmail: entry.promptEmail, preserve: entry.preserve }));
        const batches = packStage1Batches(needTier1.map((entry) => entry.promptEmail));
        const first = batches[0];
        if (first !== undefined) await runStage1Group(ctx, toEntries(first), stage1Out);
        await runPoolWithLimit(batches.slice(1), STAGE1_BATCH_CONCURRENCY, async (batch) => {
          if (stopped()) return;
          await runStage1Group(ctx, toEntries(batch), stage1Out);
        }, stopped);
      } catch (error) {
        fatalError = error;
      }
    }
    if (fatalError !== null || stopped()) break;

    const ready: PreparedEmail[] = [];
    for (const entry of prepared) {
      if (entry.events !== null) { ready.push(entry); continue; }
      const outcome = stage1Out.get(entry.email.id);
      if (outcome !== undefined && outcome.ok) { entry.events = outcome.events; ready.push(entry); continue; }
      await handleFailureResult(entry.email, outcome !== undefined && !outcome.ok ? outcome.error : new Error("Tier 1 micro-batch produced no result"));
    }

    const plans = ready.map((entry) => buildStage2Plan(ctx, entry.email, entry.promptEmail, entry.events ?? []));
    const tasks: Stage2BatchTask[] = [];
    for (const plan of plans) {
      for (const eligible of plan.eligible) tasks.push({ email: plan.promptEmail, event: eligible.event, rule: eligible.rule, eventIndex: eligible.eventIndex, itemKey: eligible.itemKey });
    }
    const stage2Out = new Map<string, Stage2Outcome>();
    if (tasks.length > 0) {
      try {
        await runPoolWithLimit(packStage2Batches(tasks), STAGE2_BATCH_CONCURRENCY, async (batch) => {
          if (stopped()) return;
          await runStage2Group(ctx, batch, stage2Out);
        }, stopped);
      } catch (error) {
        fatalError = error;
      }
    }
    if (fatalError !== null || stopped()) break;

    await runPool(plans, async (plan) => {
      if (stopped()) return;
      try {
        const fastItems = buildFastTrackItems(ctx, plan);
        let combined = fastItems;
        if (plan.eligible.length > 0) {
          const stage2Items = buildFinalItems(ctx, plan, stage2Out);
          if (stage2Items === null) {
            const firstError = [...stage2Out.values()].find((entry) => !entry.ok);
            await handleFailureResult(plan.email, firstError !== undefined && !firstError.ok ? firstError.error : new Error("Tier 2 micro-batch produced no result"));
            return;
          }
          combined = [...fastItems, ...stage2Items];
        }
        if (!(await shouldSkipWrite(deps, plan.email.id))) {
          await deps.store.saveEmailItems(plan.email.id, combined);
          await saveStatus(deps, plan.email, "tier2_done");
        }
        processedCount += 1; emit("done", plan.email.id);
      } catch (error) {
        if (shouldPropagate(error)) { fatalError = error; return; }
        await handleFailureResult(plan.email, error);
      }
    }, stopped);
    if (fatalError !== null || stopped()) break;

    try { await opts?.onWindowCompleted?.(window.map((email) => email.id)); } catch { /* window hooks must never break a sync */ }
  }

  if (fatalError !== null) throw fatalError;
  return { batchId: ctx.batchId, processedCount, failedCount };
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
  const interruptedResumed = interrupted.map((email) => ({ ...email, syncBatchId: batchId }));
  if (interruptedResumed.length > 0) await store.emails.bulkPut(interruptedResumed);
  for (const resumed of interruptedResumed) queued.set(resumed.id, resumed);
  const startingCursors = await store.listAccountCursors();
  const startingTimestampByAccount = new Map<string, number>();
  for (const cursor of startingCursors) {
    const previous = startingTimestampByAccount.get(cursor.accountId);
    if (previous === undefined || cursor.lastTimestamp > previous) startingTimestampByAccount.set(cursor.accountId, cursor.lastTimestamp);
  }
  const { cursors, rewoundAccounts } = await store.getEffectiveSyncCursors();
  const metas = [...await adapter.listNew(cursors, opts?.limitPerAccount)].sort((left, right) => right.receivedAt - left.receivedAt);
  let abortedMidIngest = false;
  let cursor = 0;
  {
    const waves: (typeof metas)[] = [];
    let waveOffset = 0;
    for (const size of buildWindowSizes(metas.length)) {
      waves.push(metas.slice(waveOffset, waveOffset + size));
      waveOffset += size;
    }
    for (const wave of waves) {
      if (deps.llmOptions?.signal?.aborted === true) { abortedMidIngest = true; break; }
      const waveEmails: StoredEmail[] = [];
      await runPoolWithLimit(wave, PREFETCH_CONCURRENCY, async (meta) => {
        if (deps.llmOptions?.signal?.aborted === true) { abortedMidIngest = true; return; }
        const emailId = await computeEmailId(meta);
        if (blockedIds.has(emailId)) return;
        const existing = await store.emails.get(emailId);
        if (existing !== undefined) {
          let current = existing;
          if (meta.platformMessageId !== undefined && meta.platformMessageId !== existing.platformMessageId) {
            current = { ...existing, platformMessageId: meta.platformMessageId };
          }
          if (current.status === "tier2_done" || current.status === "failed" || current.errorCode !== undefined) return;
          const resumed = { ...current, syncBatchId: batchId };
          waveEmails.push(resumed); queued.set(resumed.id, resumed);
          return;
        }
        try {
          const raw = await adapter.getRaw(meta.platformMessageId ?? meta.id);
          const cleaned = cleanEmail(raw, { blockedSenders: config.global.blocked_senders });
          const stored: StoredEmail = { ...meta, id: emailId, cleanMarkdown: cleaned.cleanMarkdown, rawPlainText: cleaned.rawPlainText,
            linkMap: cleaned.linkMap, attachments: cleaned.attachments, inlineImageCount: raw.inlineImageCount, largeImages: raw.largeImages,
            specialType: cleaned.specialType, otpCode: cleaned.otpCode, otpSentence: cleaned.otpSentence,
            status: "fetched", syncBatchId: batchId, isIgnored: cleaned.isBlockedSender };
          waveEmails.push(stored); queued.set(stored.id, stored);
        } catch (error) {
          if (isAbortLike(error)) { abortedMidIngest = true; return; }
          throw error;
        }
      }, () => deps.llmOptions?.signal?.aborted === true);
      if (waveEmails.length > 0) await store.emails.bulkPut(waveEmails);
      if (abortedMidIngest) { cursor = waveOffset - wave.length; break; }
    }
  }
  if (abortedMidIngest) {
    const uningestedAccounts = new Set<string>();
    for (const meta of metas.slice(cursor)) uningestedAccounts.add(meta.accountId);
    for (const accountId of uningestedAccounts) {
      await store.recordSyncRewind(accountId, startingTimestampByAccount.get(accountId) ?? 0);
    }
  } else if (rewoundAccounts.length > 0) {
    await store.clearSyncRewinds(rewoundAccounts);
  }
  const policies = await store.listPromptPolicies();
  const ctx: RunContext = {
    deps, config, batchId,
    nowIso: new Date().toISOString(),
    stage1Directive: policies.stage1_screening.source === "default" ? undefined : policies.stage1_screening.directive,
    stage2Directive: policies.stage2_extraction.source === "default" ? undefined : policies.stage2_extraction.directive,
    bootstrapPrompt: deps.getBootstrapPrompt?.(),
    activeEventChains: await buildActiveEventChainsCatalog(store),
    standardTagPool: await buildStandardTagPoolHint(store, config),
    repairSignature: opts?.repairSignature,
    projectEmailIds: opts?.projectEmailIds ?? new Set<string>(),
    resolveProjectForEmail: opts?.resolveProjectForEmail,
    activeChainEmailIds: (await buildActiveChainMatcher(store)).emailIds,
    activeChainTokens: (await buildActiveChainMatcher(store)).tokens,
  };
  return runQueue(ctx, [...queued.values()], opts);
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
    emails.push(reset);
  }
  if (emails.length > 0) await store.emails.bulkPut(emails);
  const policies = await store.listPromptPolicies();
  const ctx: RunContext = {
    deps, config, batchId, restore,
    nowIso: new Date().toISOString(),
    stage1Directive: policies.stage1_screening.source === "default" ? undefined : policies.stage1_screening.directive,
    stage2Directive: policies.stage2_extraction.source === "default" ? undefined : policies.stage2_extraction.directive,
    bootstrapPrompt: deps.getBootstrapPrompt?.(),
    activeEventChains: await buildActiveEventChainsCatalog(store),
    standardTagPool: await buildStandardTagPoolHint(store, config),
    repairSignature: opts?.repairSignature,
    projectEmailIds: opts?.projectEmailIds ?? new Set<string>(),
    resolveProjectForEmail: opts?.resolveProjectForEmail,
    activeChainEmailIds: (await buildActiveChainMatcher(store)).emailIds,
    activeChainTokens: (await buildActiveChainMatcher(store)).tokens,
  };
  const result = await runQueue(ctx, emails, opts);
  if (deps.llmOptions?.signal?.aborted === true) {
    for (const [emailId, snapshot] of restore) {
      const latest = await store.emails.get(emailId);
      if (latest === undefined) continue;
      if (latest.status === "tier2_done" && latest.errorCode === undefined) continue;
      if (!(await isEmailStillAlive(store, emailId))) continue;
      await store.saveEmailItems(emailId, snapshot.items);
      await store.emails.put(snapshot.email);
    }
  }
  return result;
}
interface CompactItem {
  id: string; ruleId: string | null; ruleName: string | null; fixedBriefingPrefix: boolean;
  receivedAt: number; sender: string; title: string; summary: string;
  reason: string; importanceScore: number; deadline: string | null; actionUrl: string | null;
  fields: Record<string, unknown>; verifyMap: Record<string, VerifyStatus>;
  topicKey: string | null; chainTitle: string | null; canonicalStage: CanonicalEventStage | null;
  statusLabel: string | null; residualNote: string | null; standaloneSource?: EventNodeSource;
}
function compactItem(item: ExtractedItem, sender: string, config: RulesConfig): CompactItem {
  const rule = findRule(config, item.ruleId);
  return {
    id: item.id, ruleId: item.ruleId, ruleName: rule?.name ?? null, fixedBriefingPrefix: rule?.fixed_briefing_prefix === true,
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
      id: node.id, ruleId: null, ruleName: null, fixedBriefingPrefix: false,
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