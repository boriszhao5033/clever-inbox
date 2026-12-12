import { jsonrepair } from "jsonrepair";
import type { z } from "zod";
import type { ModelSlotConfig, SlotName } from "../types/config";
import { registerStreamReaderCancel } from "./runEpoch";

export const DEFAULT_COPILOT_CALL_TIMEOUT_MS = 25_000;
export const DEFAULT_TTFT_TIMEOUT_MS = 18_000;
export const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 14_000;
export const DEFAULT_HARD_TIMEOUT_MS = 65_000;
export const THINKING_TTFT_TIMEOUT_MS = 38_000;
export const THINKING_STREAM_IDLE_TIMEOUT_MS = 25_000;
export const THINKING_HARD_TIMEOUT_MS = 95_000;
export const DEFAULT_TTFT_EWMA_MS = 3_000;

export interface ThreeTierTimeouts {
  hardMs: number;
  ttftMs: number;
  idleMs: number;
}

export function resolveThreeTierTimeouts(opts?: LLMClientOptions): ThreeTierTimeouts {
  const thinking = opts?.thinkingMode === "enabled";
  const defaultHard = thinking ? THINKING_HARD_TIMEOUT_MS : DEFAULT_HARD_TIMEOUT_MS;
  const defaultTtft = thinking ? THINKING_TTFT_TIMEOUT_MS : DEFAULT_TTFT_TIMEOUT_MS;
  const defaultIdle = thinking ? THINKING_STREAM_IDLE_TIMEOUT_MS : DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  const hardMs = Math.max(1, opts?.hardTimeoutMs ?? opts?.timeoutMs ?? defaultHard);
  const ttftMs = Math.max(1, Math.min(hardMs, opts?.ttftTimeoutMs ?? defaultTtft));
  const idleMs = Math.max(1, Math.min(hardMs, opts?.streamIdleTimeoutMs ?? defaultIdle));
  return { hardMs, ttftMs, idleMs };
}

export interface HedgeBudgetSnapshot {
  primaryCount: number;
  hedgedCount: number;
  ratio: number;
}

export class HedgeBudgetTracker {
  private readonly maxHedgeRatio: number;
  private primaryCountValue = 0;
  private hedgedCountValue = 0;
  constructor(opts?: { maxHedgeRatio?: number }) {
    const ratio = opts?.maxHedgeRatio ?? 0.04;
    this.maxHedgeRatio = Number.isFinite(ratio) && ratio > 0 ? ratio : 0.04;
  }
  recordPrimary(): void {
    this.primaryCountValue += 1;
  }
  tryAcquireHedge(): boolean {
    if (this.hedgedCountValue + 1 <= Math.floor(this.primaryCountValue * this.maxHedgeRatio)) {
      this.hedgedCountValue += 1;
      return true;
    }
    return false;
  }
  get snapshot(): HedgeBudgetSnapshot {
    return {
      primaryCount: this.primaryCountValue,
      hedgedCount: this.hedgedCountValue,
      ratio: this.primaryCountValue > 0 ? this.hedgedCountValue / this.primaryCountValue : 0,
    };
  }
}

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | readonly ChatContentPart[];
}

export interface OpenAiToolFunctionDef {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export interface OpenAiToolDef {
  type: "function";
  function: OpenAiToolFunctionDef;
}

export interface CopilotToolCallWire {
  id: string;
  type: "function";
  function: { name: string; arguments: string };
}

export type CopilotChatMessage =
  | { role: "system" | "user"; content: string | readonly ChatContentPart[] }
  | { role: "assistant"; content: string | null; tool_calls?: readonly CopilotToolCallWire[] }
  | { role: "tool"; tool_call_id: string; content: string; name?: string };

export interface CopilotParsedToolCall {
  id: string;
  name: string;
  argumentsText: string;
  parsedArgs: Record<string, unknown>;
}

export interface CopilotLLMOptions extends LLMClientOptions {
  tools?: readonly OpenAiToolDef[];
  toolChoice?: "auto" | "none";
  forceJsonFallback?: boolean;
}

export interface CopilotLLMResult {
  content: string | null;
  toolCalls: CopilotParsedToolCall[];
  usedNativeTools: boolean;
}

export type ThinkingMode = "disabled" | "enabled" | "default";

export interface LLMClientOptions {
  fetchImpl?: typeof fetch;
  baseBackoffMs?: number;
  maxRetries?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  /** Zero-CoT control. Only injected when explicitly disabled/enabled. */
  thinkingMode?: ThinkingMode;
  /** Ask the endpoint for a streaming response (SSE / NDJSON). Defaults to false. */
  stream?: boolean;
  /** Optional watchdog heartbeat fired as response data arrives. */
  onHeartbeat?: () => void;
  /** Time allowed to receive the first meaningful payload. */
  ttftTimeoutMs?: number;
  /** Idle gap allowed between meaningful stream frames. */
  streamIdleTimeoutMs?: number;
  /** Absolute cap for the whole request, including body streaming. */
  hardTimeoutMs?: number;
  /** Optional thinking-mode auto-degrade threshold. */
  degradeThinkingAfterMs?: number;
  /** Cooldown between ungoverned 403 half-open probes. */
  auth403CooldownMs?: number;
  /** Shared task-level hedge budget guard. */
  hedgeBudget?: HedgeBudgetTracker;
  /** Delay before launching a bounded hedge attempt. */
  hedgeTriggerMs?: number;
}

export interface LLMHttpErrorMetadata {
  readonly slotName?: SlotName;
  readonly modelName?: string;
  readonly baseUrl?: string;
}

const MODEL_NOT_FOUND_MARKERS: readonly string[] = [
  "model not exist",
  "model_not_found",
  "model not found",
  "unknown model",
  "invalid model",
  "no such model",
  "unrecognized model",
  "model is not supported",
  "模型不存在",
  "未找到模型",
  "无效模型",
];

/**
 * Detects a genuine model-name failure (as opposed to an unsupported request
 * field such as thinking, tools, or response_format). Only 400/404/422
 * responses are eligible so parameter-compatibility degradations keep working.
 */
export function isModelNotFoundHttpError(status: number, bodyText: string): boolean {
  if (status !== 400 && status !== 404 && status !== 422) return false;
  const lower = bodyText.toLowerCase();
  for (const marker of MODEL_NOT_FOUND_MARKERS) {
    if (lower.includes(marker)) return true;
  }
  if (lower.includes("does not exist") && /model|模型/.test(lower)) return true;
  return false;
}

export class LLMHttpError extends Error {
  public readonly status: number;
  public readonly slotName?: SlotName;
  public readonly modelName?: string;
  public readonly baseUrl?: string;
  constructor(status: number, message: string, meta?: LLMHttpErrorMetadata) {
    super(message);
    this.name = "LLMHttpError";
    this.status = status;
    if (meta?.slotName !== undefined) this.slotName = meta.slotName;
    if (meta?.modelName !== undefined) this.modelName = meta.modelName;
    if (meta?.baseUrl !== undefined) this.baseUrl = meta.baseUrl;
  }
}

export class StructuredParseError extends Error {
  public readonly rawOutput: string;
  constructor(message: string, rawOutput: string) { super(message); this.name = "StructuredParseError"; this.rawOutput = rawOutput; }
}

export class LLMTimeoutError extends Error {
  constructor(timeoutMs: number) { super(`LLM request timed out after ${timeoutMs}ms`); this.name = "LLMTimeoutError"; }
}

export const GOVERNED_FETCH_MARKER = Symbol.for("ci.governedFetch");
export const NETWORK_TIMEOUT_MARKER = Symbol.for("ci.networkTimeoutMs");

/** Marks a fetch wrapper as governor-controlled so timeouts bind to real dispatch, not queue wait. */
export function markGovernedFetch<T extends typeof fetch>(fetchImpl: T): T {
  (fetchImpl as unknown as Record<symbol, unknown>)[GOVERNED_FETCH_MARKER] = true;
  return fetchImpl;
}

export function isGovernedFetch(fetchImpl: typeof fetch): boolean {
  return (fetchImpl as unknown as Record<symbol, unknown>)[GOVERNED_FETCH_MARKER] === true;
}

export function withNetworkTimeoutMs(init: RequestInit, timeoutMs: number): RequestInit {
  (init as Record<PropertyKey, unknown>)[NETWORK_TIMEOUT_MARKER] = timeoutMs;
  return init;
}

export function readNetworkTimeoutMs(init: RequestInit | null | undefined): number | undefined {
  if (init === null || init === undefined) return undefined;
  const value = (init as Record<PropertyKey, unknown>)[NETWORK_TIMEOUT_MARKER];
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
}

function isTimeoutError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const name = (error as { name?: unknown }).name;
  return name === "LLMTimeoutError" || name === "TimeoutError";
}

function abortError(): Error { const error = new Error("LLM request aborted"); error.name = "LLMAbortError"; return error; }

function isSignalAborted(signal: AbortSignal | undefined): boolean {
  return signal?.aborted === true;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isArray(value: unknown): value is readonly unknown[] {
  return Array.isArray(value);
}

function redactSecret(text: string, secret: string): string {
  return secret.length > 0 ? text.split(secret).join("[redacted]") : text;
}

export function extractDirtyJson(raw: string): unknown {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw)?.[1]?.trim();
  const body = fenced !== undefined && fenced.length > 0 ? fenced : raw.trim();
  const start = body.indexOf("{");
  const end = body.lastIndexOf("}");
  const candidate = start >= 0 && end > start ? body.slice(start, end + 1) : body;
  try {
    return JSON.parse(candidate) as unknown;
  } catch {
    try {
      return JSON.parse(jsonrepair(candidate)) as unknown;
    } catch {
      throw new Error("Unable to parse JSON output");
    }
  }
}

function tryParseLooseObject(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    try {
      return JSON.parse(jsonrepair(text)) as unknown;
    } catch {
      return undefined;
    }
  }
}

function salvageTruncatedResults(raw: string): unknown[] | null {
  const marker = /"results"\s*:\s*\[/.exec(raw);
  if (marker === null) return null;
  let cursor = marker.index + marker[0].length;
  const objects: unknown[] = [];
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  for (; cursor < raw.length; cursor += 1) {
    const char = raw[cursor];
    if (inString) {
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') { inString = true; continue; }
    if (char === "{") { if (depth === 0) start = cursor; depth += 1; continue; }
    if (char === "}") {
      depth -= 1;
      if (depth === 0 && start >= 0) {
        const slice = raw.slice(start, cursor + 1);
        const parsed = tryParseLooseObject(slice);
        if (parsed !== undefined) objects.push(parsed);
        start = -1;
      }
      if (depth < 0) break;
      continue;
    }
    if (char === "]" && depth === 0) break;
  }
  return objects.length > 0 ? objects : null;
}

export function extractBatchResultsArray(raw: string): unknown[] | null {
  try {
    const parsed = extractDirtyJson(raw);
    if (isRecord(parsed) && isArray(parsed["results"])) return [...parsed["results"]];
    if (isArray(parsed)) return [...parsed];
  } catch {
    /* fall through to truncation salvage */
  }
  return salvageTruncatedResults(raw);
}
function normalizeContent(content: unknown): string | undefined {
  if (typeof content === "string") {
    return content.trim().length > 0 ? content : undefined;
  }
  if (!isArray(content)) return undefined;
  const parts: string[] = [];
  for (const part of content) {
    if (!isRecord(part)) continue;
    const text = part["text"];
    if (part["type"] === "text" && typeof text === "string") {
      parts.push(text);
    }
  }
  const joined = parts.join("");
  return joined.trim().length > 0 ? joined : undefined;
}

function extractAssistantContent(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const choices = body["choices"];
  if (!isArray(choices)) return undefined;
  const first = choices[0];
  if (!isRecord(first)) return undefined;
  const message = first["message"];
  if (!isRecord(message)) return undefined;
  return normalizeContent(message["content"]);
}

function extractDeltaContent(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const choices = body["choices"];
  if (!isArray(choices)) return undefined;
  const first = choices[0];
  if (!isRecord(first)) return undefined;
  const delta = first["delta"];
  if (!isRecord(delta)) return undefined;
  const content = delta["content"];
  return typeof content === "string" ? content : undefined;
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || (status >= 500 && status < 600);
}

function backoffDelay(attempt: number, baseBackoffMs: number): number {
  return baseBackoffMs * 2 ** attempt + Math.floor(Math.random() * Math.max(1, Math.floor(baseBackoffMs * 0.2)));
}

function wait(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function waitWithSignal(ms: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted === true) return Promise.reject(abortError());
  if (ms <= 0) return Promise.resolve();
  return new Promise<void>((resolve, reject) => {
    const cleanup = (): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
    };
    const onAbort = (): void => {
      cleanup();
      reject(abortError());
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

/* ------------------------------------------------------------------ */
/* Adaptive zero-thinking capability cache                            */
/* ------------------------------------------------------------------ */

const endpointCapabilityCache = new Map<string, boolean>();
const endpointNativeToolsCache = new Map<string, boolean>();

function endpointCacheKey(baseUrl: string, model: string): string {
  return `${baseUrl.replace(/\/+$/, "").toLowerCase()}::${model.toLowerCase()}`;
}

/** True unless the endpoint has previously rejected (400/422) a thinking field. */
export function getEndpointZeroThinkingSupport(baseUrl: string, model: string): boolean {
  return endpointCapabilityCache.get(endpointCacheKey(baseUrl, model)) !== false;
}

export function resetEndpointCapabilityCache(): void {
  endpointCapabilityCache.clear();
  endpointNativeToolsCache.clear();
  endpointTtftEwma.clear();
  auth403Streak.clear();
}

/** True unless the endpoint has previously rejected native tools / tool-role messages. */
export function getEndpointNativeToolsSupport(baseUrl: string, model: string): boolean {
  return endpointNativeToolsCache.get(endpointCacheKey(baseUrl, model)) !== false;
}

export function markEndpointNativeToolsUnsupported(baseUrl: string, model: string): void {
  endpointNativeToolsCache.set(endpointCacheKey(baseUrl, model), false);
}

function markEndpointZeroThinkingUnsupported(baseUrl: string, model: string): void {
  endpointCapabilityCache.set(endpointCacheKey(baseUrl, model), false);
}

const endpointTtftEwma = new Map<string, number>();
const auth403Streak = new Map<string, number>();

export function getEndpointEwmaTtftMs(baseUrl: string, model: string): number {
  return endpointTtftEwma.get(endpointCacheKey(baseUrl, model)) ?? DEFAULT_TTFT_EWMA_MS;
}

function recordEndpointTtftSample(baseUrl: string, model: string, observedTtftMs: number): void {
  const key = endpointCacheKey(baseUrl, model);
  const previous = endpointTtftEwma.get(key) ?? DEFAULT_TTFT_EWMA_MS;
  const sample = Math.max(1, observedTtftMs);
  endpointTtftEwma.set(key, 0.75 * previous + 0.25 * sample);
}

function noteAuth403Streak(baseUrl: string, model: string): number {
  const key = endpointCacheKey(baseUrl, model);
  const next = (auth403Streak.get(key) ?? 0) + 1;
  auth403Streak.set(key, next);
  return next;
}

function clearAuth403Streak(baseUrl: string, model: string): void {
  auth403Streak.delete(endpointCacheKey(baseUrl, model));
}

interface ThinkingFieldPlan {
  fields: Record<string, unknown>;
  omitTemperature: boolean;
}

function resolveThinkingFields(slot: ModelSlotConfig, mode: ThinkingMode | undefined): ThinkingFieldPlan | null {
  const effectiveMode: ThinkingMode = mode ?? "disabled";
  if (effectiveMode === "default") return null;
  const disabled = effectiveMode === "disabled";
  if (disabled && getEndpointZeroThinkingSupport(slot.baseUrl, slot.model) === false) return null;
  const lowerModel = slot.model.toLowerCase();
  const lowerBase = slot.baseUrl.toLowerCase();
  const isDeepseek = lowerModel.includes("deepseek") || lowerBase.includes("deepseek");
  const isGemini = lowerModel.includes("gemini") || lowerBase.includes("googleapis");
  if (isDeepseek) {
    return disabled
      ? { fields: { thinking: { type: "disabled" }, temperature: 0.1 }, omitTemperature: false }
      : { fields: { thinking: { type: "enabled" } }, omitTemperature: true };
  }
  if (isGemini) {
    return disabled
      ? { fields: { thinkingConfig: { thinkingBudget: 0 } }, omitTemperature: false }
      : { fields: { thinkingConfig: { thinkingBudget: 2048 } }, omitTemperature: false };
  }
  return disabled
    ? { fields: { reasoning_effort: "none" }, omitTemperature: false }
    : { fields: { reasoning_effort: "medium" }, omitTemperature: false };
}

export async function callTextLLM(
  slot: ModelSlotConfig,
  messages: readonly ChatMessage[],
  opts?: LLMClientOptions & { jsonMode?: boolean },
): Promise<string> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const url = slot.baseUrl.replace(/\/+$/, "") + "/chat/completions";
  const baseBackoffMs = Math.max(0, opts?.baseBackoffMs ?? 1000);
  const maxRetries = Math.max(0, opts?.maxRetries ?? 3);
  const temperature = opts?.temperature ?? 0.1;
  const { hardMs, ttftMs } = resolveThreeTierTimeouts(opts);
  const externalSignal = opts?.signal;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + slot.apiKey,
  };
  let jsonMode = opts?.jsonMode === true;
  let thinkingMode: ThinkingMode | undefined = opts?.thinkingMode;
  let attempts = 0;
  let response: Response | undefined;
  let lastTimeoutSignal: AbortSignal | undefined;
  let lastController: AbortController | undefined;
  let lastAttemptStartedAt = Date.now();
  const governed = isGovernedFetch(fetchImpl);
  const headerTimeoutMs = Math.max(1, Math.min(ttftMs, hardMs));
  const slotMeta: LLMHttpErrorMetadata = { slotName: slot.slot, modelName: slot.model, baseUrl: slot.baseUrl };
  let lastErrorBody: string | undefined;

  while (response === undefined) {
    if (externalSignal?.aborted === true) throw abortError();
    const attemptStartedAt = Date.now();
    lastAttemptStartedAt = attemptStartedAt;
    const attemptController = governed ? new AbortController() : undefined;
    lastController = attemptController;
    const timeoutSignal = governed ? undefined : AbortSignal.timeout(hardMs);
    lastTimeoutSignal = timeoutSignal;
    let signal: AbortSignal;
    if (governed) {
      const controller = attemptController as AbortController;
      signal = externalSignal === undefined
        ? controller.signal
        : AbortSignal.any([externalSignal, controller.signal]);
    } else {
      const timeout = timeoutSignal as AbortSignal;
      signal = externalSignal === undefined
        ? timeout
        : AbortSignal.any([externalSignal, timeout]);
    }
    const plan = resolveThinkingFields(slot, thinkingMode);
    const body: Record<string, unknown> = { model: slot.model, messages };
    if (plan === null || !plan.omitTemperature) body["temperature"] = temperature;
    if (jsonMode) body["response_format"] = { type: "json_object" };
    if (plan !== null) Object.assign(body, plan.fields);
    const requestInit: RequestInit = {
      method: "POST",
      headers,
      signal,
      body: JSON.stringify(body),
    };
    let current: Response;
    try {
      current = await fetchImpl(url, governed ? withNetworkTimeoutMs(requestInit, headerTimeoutMs) : requestInit);
    } catch (error) {
      if (externalSignal?.aborted) throw abortError();
      const timedOut = timeoutSignal?.aborted === true || isTimeoutError(error);
      if (timedOut) {
        if (attempts < maxRetries) {
          await wait(backoffDelay(attempts, baseBackoffMs));
          attempts += 1;
          continue;
        }
        throw new LLMTimeoutError(hardMs);
      }
      if (attempts < maxRetries) {
        await wait(backoffDelay(attempts, baseBackoffMs));
        attempts += 1;
        continue;
      }
      throw new Error("LLM request failed after retries: network error");
    }

    if (!current.ok) {
      lastErrorBody = await current.text().catch(() => "");
      if (isModelNotFoundHttpError(current.status, lastErrorBody)) {
        throw new LLMHttpError(
          current.status,
          lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(current.status),
          slotMeta,
        );
      }
    }

    if (current.status === 400 && jsonMode) {
      jsonMode = false;
      continue;
    }

    if ((current.status === 400 || current.status === 422) && plan !== null) {
      markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
      thinkingMode = "default";
      continue;
    }

    if (!governed && !current.ok) {
      if (current.status === 401 || current.status === 402) {
        throw new LLMHttpError(
          current.status,
          lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(current.status),
          slotMeta,
        );
      }
      if (current.status === 403 && (opts?.maxRetries ?? 1) > 0) {
        const streak = noteAuth403Streak(slot.baseUrl, slot.model);
        if (streak <= 2) {
          await waitWithSignal(opts?.auth403CooldownMs ?? 10_000, externalSignal);
          continue;
        }
        throw new LLMHttpError(403, lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP 403", slotMeta);
      }
    }
    if (current.ok) clearAuth403Streak(slot.baseUrl, slot.model);

    if (isRetryableStatus(current.status) && attempts < maxRetries) {
      await wait(backoffDelay(attempts, baseBackoffMs));
      attempts += 1;
      continue;
    }

    response = current;
  }

  if (response === undefined) {
    throw new Error("LLM request failed");
  }
  if (!response.ok) {
    throw new LLMHttpError(
      response.status,
      lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(response.status),
      slotMeta,
    );
  }

  const remainingHardMs = governed
    ? hardMs
    : Math.max(1, hardMs - (Date.now() - lastAttemptStartedAt));
  let bodyTimedOut = false;
  const finalController = lastController;
  const bodyTimer = governed && finalController !== undefined
    ? setTimeout(() => {
        bodyTimedOut = true;
        finalController.abort("HARD_TIMEOUT");
      }, remainingHardMs)
    : undefined;
  let rawBody: string;
  try {
    rawBody = await response.text();
  } catch (error) {
    if (externalSignal?.aborted) throw abortError();
    if (bodyTimedOut || (!governed && lastTimeoutSignal?.aborted === true)) {
      throw new LLMTimeoutError(hardMs);
    }
    throw error;
  } finally {
    if (bodyTimer !== undefined) clearTimeout(bodyTimer);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    throw new StructuredParseError("LLM response body was not valid JSON", redactSecret(rawBody, slot.apiKey));
  }
  const content = extractAssistantContent(parsed);
  if (content === undefined) {
    throw new StructuredParseError("LLM response did not contain assistant content", redactSecret(rawBody, slot.apiKey));
  }
  return content;
}
/* ------------------------------------------------------------------ */
/* Copilot native tool-calling caller with JSON envelope fallback     */
/* ------------------------------------------------------------------ */

function contentToString(content: string | readonly ChatContentPart[]): string {
  if (typeof content === "string") return content;
  const parts: string[] = [];
  for (const part of content) {
    if (part.type === "text") parts.push(part.text);
  }
  return parts.join("");
}

function parseToolArguments(raw: unknown): Record<string, unknown> {
  if (isRecord(raw)) return { ...raw };
  if (typeof raw === "string" && raw.trim().length > 0) {
    try {
      const parsed = extractDirtyJson(raw);
      return isRecord(parsed) ? { ...parsed } : {};
    } catch {
      return {};
    }
  }
  return {};
}

function extractNativeToolCalls(message: unknown): CopilotParsedToolCall[] {
  if (!isRecord(message)) return [];
  const raw = message["tool_calls"];
  if (!isArray(raw)) return [];
  const calls: CopilotParsedToolCall[] = [];
  for (let index = 0; index < raw.length; index += 1) {
    const entry = raw[index];
    if (!isRecord(entry)) continue;
    const fn = entry["function"];
    if (!isRecord(fn)) continue;
    const name = typeof fn["name"] === "string" ? fn["name"].trim() : "";
    if (name.length === 0) continue;
    const rawArgs = fn["arguments"];
    const argumentsText = typeof rawArgs === "string" ? rawArgs : JSON.stringify(rawArgs ?? {});
    const idValue = entry["id"];
    const id = typeof idValue === "string" && idValue.trim().length > 0 ? idValue : `call_${index}`;
    calls.push({ id, name, argumentsText, parsedArgs: parseToolArguments(rawArgs) });
  }
  return calls;
}

const JSON_TOOL_PROTOCOL_REMINDER =
  'Respond ONLY with a single JSON object shaped as {"tool_calls":[{"tool":"tool_name","args":{...}}],"reply":"short text"}. Put no prose outside the JSON.';

interface FlatChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

function flattenMessagesForJsonFallback(messages: readonly CopilotChatMessage[]): FlatChatMessage[] {
  const output: FlatChatMessage[] = [];
  let reminder = false;
  for (const message of messages) {
    if (message.role === "system") {
      const text = contentToString(message.content);
      if (!reminder) {
        output.push({ role: "system", content: text.length > 0 ? `${text}\n\n${JSON_TOOL_PROTOCOL_REMINDER}` : JSON_TOOL_PROTOCOL_REMINDER });
        reminder = true;
      } else {
        output.push({ role: "system", content: text });
      }
      continue;
    }
    if (message.role === "user") {
      output.push({ role: "user", content: contentToString(message.content) });
      continue;
    }
    if (message.role === "assistant") {
      const calls = message.tool_calls ?? [];
      if (calls.length > 0) {
        const envelope = {
          tool_calls: calls.map((call) => ({ tool: call.function.name, args: parseToolArguments(call.function.arguments) })),
          reply: typeof message.content === "string" ? message.content : "",
        };
        output.push({ role: "assistant", content: JSON.stringify(envelope) });
      } else {
        output.push({ role: "assistant", content: typeof message.content === "string" ? message.content : "" });
      }
      continue;
    }
    if (message.role === "tool") {
      output.push({ role: "user", content: `Tool execution result (id=${message.tool_call_id}):\n${message.content}` });
    }
  }
  if (!reminder) output.unshift({ role: "system", content: JSON_TOOL_PROTOCOL_REMINDER });
  return output;
}

/**
 * Calls an OpenAI-compatible endpoint preferring native function calling and
 * transparently degrading to a structured JSON envelope when an endpoint
 * rejects tools, the tool role, strict JSON mode, or the zero-thinking fields.
 * An assistant message carrying only tool calls legitimately has null content.
 */
export async function callCopilotLLM(
  slot: ModelSlotConfig,
  messages: readonly CopilotChatMessage[],
  opts?: CopilotLLMOptions,
): Promise<CopilotLLMResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const url = slot.baseUrl.replace(/\/+$/, "") + "/chat/completions";
  const baseBackoffMs = Math.max(0, opts?.baseBackoffMs ?? 500);
  const maxRetries = Math.max(0, opts?.maxRetries ?? 2);
  const temperature = opts?.temperature ?? 0.1;
  const tools = opts?.tools;
  const hasTools = tools !== undefined && tools.length > 0;
  let nativeTools = hasTools && opts?.forceJsonFallback !== true && getEndpointNativeToolsSupport(slot.baseUrl, slot.model);
  let includeResponseFormat = !nativeTools;
  let thinkingMode: ThinkingMode = opts?.thinkingMode ?? "disabled";
  const { hardMs, ttftMs } = resolveThreeTierTimeouts({
    ...opts,
    timeoutMs: opts?.timeoutMs ?? DEFAULT_COPILOT_CALL_TIMEOUT_MS,
  });
  const externalSignal = opts?.signal;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + slot.apiKey,
  };
  const governed = isGovernedFetch(fetchImpl);
  const headerTimeoutMs = Math.max(1, Math.min(ttftMs, hardMs));
  const slotMeta: LLMHttpErrorMetadata = { slotName: slot.slot, modelName: slot.model, baseUrl: slot.baseUrl };
  let lastErrorBody: string | undefined;
  let attempts = 0;
  let response: Response | undefined;
  let usedNativeTools = nativeTools;
  let lastController: AbortController | undefined;
  let lastTimeoutSignal: AbortSignal | undefined;

  while (response === undefined) {
    if (externalSignal?.aborted === true) throw abortError();
    const attemptController = governed ? new AbortController() : undefined;
    lastController = attemptController;
    const timeoutSignal = governed ? undefined : AbortSignal.timeout(hardMs);
    lastTimeoutSignal = timeoutSignal;
    let signal: AbortSignal;
    if (governed) {
      const controller = attemptController as AbortController;
      signal = externalSignal === undefined ? controller.signal : AbortSignal.any([externalSignal, controller.signal]);
    } else {
      const timeout = timeoutSignal as AbortSignal;
      signal = externalSignal === undefined ? timeout : AbortSignal.any([externalSignal, timeout]);
    }
    const plan = resolveThinkingFields(slot, thinkingMode);
    const outboundMessages = nativeTools ? messages : flattenMessagesForJsonFallback(messages);
    const body: Record<string, unknown> = { model: slot.model, messages: outboundMessages };
    if (plan === null || !plan.omitTemperature) body["temperature"] = temperature;
    if (nativeTools && tools !== undefined) {
      body["tools"] = tools;
      body["tool_choice"] = opts?.toolChoice ?? "auto";
    }
    if (!nativeTools && includeResponseFormat) body["response_format"] = { type: "json_object" };
    if (plan !== null) Object.assign(body, plan.fields);
    const requestInit: RequestInit = { method: "POST", headers, signal, body: JSON.stringify(body) };
    let current: Response;
    try {
      current = await fetchImpl(url, governed ? withNetworkTimeoutMs(requestInit, headerTimeoutMs) : requestInit);
    } catch (error) {
      if (externalSignal?.aborted) throw abortError();
      const timedOut = timeoutSignal?.aborted === true || isTimeoutError(error);
      if (timedOut) {
        if (attempts < maxRetries) { await wait(backoffDelay(attempts, baseBackoffMs)); attempts += 1; continue; }
        throw new LLMTimeoutError(hardMs);
      }
      throw error;
    }
    if (!current.ok) {
      const status = current.status;
      const errBody = await current.text().catch(() => "");
      lastErrorBody = errBody;
      if (isModelNotFoundHttpError(status, errBody)) {
        throw new LLMHttpError(status, errBody.length > 0 ? errBody : "LLM HTTP " + String(status), slotMeta);
      }
      const nativeRejected = nativeTools && hasTools && (status === 400 || status === 422 || status === 501);
      if (nativeRejected) {
        if (status === 501) {
          markEndpointNativeToolsUnsupported(slot.baseUrl, slot.model);
          nativeTools = false;
          includeResponseFormat = true;
          continue;
        }
        const thinkingMismatch = plan !== null && /thinking|reasoning/i.test(errBody) && !/tool|function|role/i.test(errBody);
        if (thinkingMismatch) {
          markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
          thinkingMode = "default";
          continue;
        }
        markEndpointNativeToolsUnsupported(slot.baseUrl, slot.model);
        nativeTools = false;
        includeResponseFormat = true;
        continue;
      }
      if ((status === 400 || status === 422) && plan !== null) {
        if (errBody.trim().length === 0 || /thinking|reasoning/i.test(errBody)) {
          markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
          thinkingMode = "default";
          continue;
        }
      }
      if (status === 400 && !nativeTools && includeResponseFormat) {
        includeResponseFormat = false;
        continue;
      }
      if (!governed) {
        if (status === 401 || status === 402) { response = current; break; }
        if (status === 403 && maxRetries > 0) {
          const streak = noteAuth403Streak(slot.baseUrl, slot.model);
          if (streak <= 2) { await waitWithSignal(opts?.auth403CooldownMs ?? 10_000, externalSignal); continue; }
          response = current;
          break;
        }
      }
      if (isRetryableStatus(status) && attempts < maxRetries) {
        await wait(backoffDelay(attempts, baseBackoffMs));
        attempts += 1;
        continue;
      }
      response = current;
      break;
    }
    clearAuth403Streak(slot.baseUrl, slot.model);
    usedNativeTools = nativeTools;
    response = current;
  }

  if (response === undefined) throw new Error("LLM request failed");
  if (!response.ok) {
    throw new LLMHttpError(
      response.status,
      lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(response.status),
      slotMeta,
    );
  }

  let bodyTimedOut = false;
  const finalController = lastController;
  const bodyTimer = governed && finalController !== undefined
    ? setTimeout(() => { bodyTimedOut = true; try { finalController.abort("HARD_TIMEOUT"); } catch { /* already aborted */ } }, Math.max(1, hardMs))
    : undefined;
  let rawBody: string;
  try {
    rawBody = await response.text();
  } catch (error) {
    if (externalSignal?.aborted) throw abortError();
    if (bodyTimedOut || (!governed && lastTimeoutSignal?.aborted === true)) throw new LLMTimeoutError(hardMs);
    throw error;
  } finally {
    if (bodyTimer !== undefined) clearTimeout(bodyTimer);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawBody) as unknown;
  } catch {
    throw new StructuredParseError("LLM response body was not valid JSON", redactSecret(rawBody, slot.apiKey));
  }
  let message: unknown;
  if (isRecord(parsed) && isArray(parsed["choices"])) {
    const first = parsed["choices"][0];
    if (isRecord(first)) message = first["message"];
  }
  const toolCalls = extractNativeToolCalls(message);
  const content = isRecord(message) ? normalizeContent(message["content"]) ?? null : null;
  if (content === null && toolCalls.length === 0) {
    throw new StructuredParseError("LLM response did not contain assistant content", redactSecret(rawBody, slot.apiKey));
  }
  return { content, toolCalls, usedNativeTools };
}
type ParseOutcome<T> = { ok: true; data: T } | { ok: false; errorSummary: string };

function tryParseAndValidate<T>(raw: string, schema: z.ZodType<T>): ParseOutcome<T> {
  let parsed: unknown;
  try {
    parsed = extractDirtyJson(raw);
  } catch (error) {
    return { ok: false, errorSummary: error instanceof Error ? error.message : "Invalid JSON syntax" };
  }
  const result = schema.safeParse(parsed);
  if (result.success) return { ok: true, data: result.data };
  const errorSummary = result.error.issues
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
  return { ok: false, errorSummary };
}

export async function callStructuredLLM<T>(
  slot: ModelSlotConfig,
  messages: readonly ChatMessage[],
  schema: z.ZodType<T>,
  opts?: LLMClientOptions,
): Promise<T> {
  const firstRaw = await callTextLLM(slot, messages, { ...opts, jsonMode: true });
  const firstAttempt = tryParseAndValidate(firstRaw, schema);
  if (firstAttempt.ok) return firstAttempt.data;

  const retryMessages: ChatMessage[] = [
    ...messages,
    { role: "assistant", content: firstRaw },
    {
      role: "user",
      content: `Your previous JSON failed validation: ${firstAttempt.errorSummary}. Return ONLY valid JSON matching the required schema.`,
    },
  ];
  const secondRaw = await callTextLLM(slot, retryMessages, { ...opts, jsonMode: true });
  const secondAttempt = tryParseAndValidate(secondRaw, schema);
  if (secondAttempt.ok) return secondAttempt.data;

  const errorSummary = redactSecret(secondAttempt.errorSummary, slot.apiKey);
  throw new StructuredParseError(
    `Structured output validation failed after retry: ${errorSummary}`,
    redactSecret(secondRaw, slot.apiKey),
  );
}

/* ------------------------------------------------------------------ */
/* Streaming NDJSON caller                                            */
/* ------------------------------------------------------------------ */

export interface StreamingNdjsonOptions extends LLMClientOptions {
  /** Fired for every fully-parsed object/line, in arrival order. */
  onObject?: (obj: unknown, lineIndex: number) => void;
  /** Optional epoch; a stream reader cancel callback is registered for it. */
  epoch?: number;
}

export interface StreamingNdjsonResult {
  objects: unknown[];
  rawText: string;
  partialDisconnect: boolean;
}

interface EmitGate {
  open: boolean;
  pending: { obj: unknown; lineIndex: number }[];
}

function createEmitGate(): EmitGate {
  return { open: false, pending: [] };
}

function deliverObject(
  gate: EmitGate | undefined,
  onObject: ((obj: unknown, lineIndex: number) => void) | undefined,
  obj: unknown,
  lineIndex: number,
): void {
  if (onObject === undefined) return;
  if (gate === undefined || gate.open) {
    try { onObject(obj, lineIndex); } catch { /* consumer callback must never break parsing */ }
    return;
  }
  gate.pending.push({ obj, lineIndex });
}

function openEmitGate(
  gate: EmitGate | undefined,
  onObject: ((obj: unknown, lineIndex: number) => void) | undefined,
): void {
  if (gate === undefined) return;
  gate.open = true;
  const pending = gate.pending.splice(0);
  for (const entry of pending) {
    if (onObject === undefined) continue;
    try { onObject(entry.obj, entry.lineIndex); } catch { /* consumer callback must never break parsing */ }
  }
}

function readContentType(response: Response): string {
  try {
    const headers: Headers | undefined = response.headers;
    if (headers === undefined || headers === null) return "";
    return (headers.get("content-type") ?? "").toLowerCase();
  } catch {
    return "";
  }
}

function parseNdjsonObjectLine(rawLine: string): unknown {
  let line = rawLine.replace(/\r$/, "").trim();
  if (line.length === 0 || line === "[DONE]") return undefined;
  if (line.startsWith("data:")) {
    line = line.slice(5).trim();
    if (line.length === 0 || line === "[DONE]") return undefined;
  }
  if (line.startsWith("```")) {
    line = line.replace(/^```[a-zA-Z0-9_-]*\s*/, "").replace(/```$/, "").trim();
    if (line.length === 0) return undefined;
  }
  if (!(line.startsWith("{") || line.startsWith("["))) return undefined;
  return tryParseLooseObject(line);
}

function emitParsedObject(parsed: unknown, emit: (obj: unknown) => void): boolean {
  if (isArray(parsed)) {
    let reached = false;
    for (const item of parsed) { emit(item); reached = true; }
    return reached;
  }
  if (isRecord(parsed) && isArray(parsed["results"])) {
    let reached = false;
    for (const item of parsed["results"]) { emit(item); reached = true; }
    return reached;
  }
  if (parsed !== undefined) { emit(parsed); return true; }
  return false;
}

function extractDeltaReasoningContent(body: unknown): string | undefined {
  if (!isRecord(body)) return undefined;
  const choices = body["choices"];
  if (!isArray(choices)) return undefined;
  const first = choices[0];
  if (!isRecord(first)) return undefined;
  const delta = first["delta"];
  if (!isRecord(delta)) return undefined;
  const reasoning = delta["reasoning_content"];
  return typeof reasoning === "string" ? reasoning : undefined;
}

interface StreamTiming {
  ttftMs: number;
  idleMs: number;
  hardMs: number;
  attemptStartedAt: number;
  baseUrl: string;
  model: string;
  thinkingEnabled: boolean;
}

async function readStreamingNdjson(
  response: Response,
  contentType: string,
  controller: AbortController,
  requestSignal: AbortSignal,
  externalSignal: AbortSignal | undefined,
  epoch: number | undefined,
  onObject: StreamingNdjsonOptions["onObject"],
  onHeartbeat: (() => void) | undefined,
  timing: StreamTiming,
  gate: EmitGate | undefined,
  onFirstPayload: (() => void) | undefined,
): Promise<StreamingNdjsonResult> {
  const objects: unknown[] = [];
  let rawText = "";
  let lineIndex = 0;
  const emit = (obj: unknown): void => {
    objects.push(obj);
    deliverObject(gate, onObject, obj, lineIndex);
    lineIndex += 1;
  };
  const isEventStream = contentType.includes("text/event-stream");
  let lineCarry = "";
  let contentCarry = "";
  let streamedContent = "";
  let partialDisconnect = false;
  let firstPayloadSeen = false;
  let triggeredTimeoutMs: number | null = null;
  let ttftTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let hardTimer: ReturnType<typeof setTimeout> | null = null;

  const handleResultLine = (line: string): boolean => {
    const parsed = parseNdjsonObjectLine(line);
    if (parsed === undefined) return false;
    return emitParsedObject(parsed, emit);
  };

  const flushContent = (final: boolean): boolean => {
    let produced = false;
    let newlineIndex = contentCarry.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = contentCarry.slice(0, newlineIndex);
      contentCarry = contentCarry.slice(newlineIndex + 1);
      if (line.trim().length > 0 && handleResultLine(line)) produced = true;
      newlineIndex = contentCarry.indexOf("\n");
    }
    if (final && contentCarry.trim().length > 0) {
      if (handleResultLine(contentCarry)) produced = true;
      contentCarry = "";
    }
    return produced;
  };

  const processFrameLine = (rawLine: string): boolean => {
    const line = rawLine.replace(/\r$/, "");
    if (!isEventStream) {
      if (line.trim().length === 0) return false;
      handleResultLine(line);
      return true;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith(":")) return false;
    if (!trimmed.startsWith("data:")) return false;
    const data = trimmed.slice(5).trim();
    if (data.length === 0) return false;
    if (data === "[DONE]") return true;
    const parsed = tryParseLooseObject(data);
    if (parsed === undefined) return false;
    const delta = extractDeltaContent(parsed);
    if (delta !== undefined && delta.length > 0) {
      streamedContent += delta;
      contentCarry += delta;
      flushContent(false);
      return true;
    }
    if (timing.thinkingEnabled) {
      const reasoning = extractDeltaReasoningContent(parsed);
      if (reasoning !== undefined && reasoning.length > 0) return true;
    }
    const messageContent = extractAssistantContent(parsed);
    if (messageContent !== undefined) {
      streamedContent += messageContent;
      contentCarry += messageContent;
      flushContent(false);
      return true;
    }
    if (isRecord(parsed) && isArray(parsed["choices"])) return false;
    return emitParsedObject(parsed, emit);
  };

  const body = response.body;
  if (body === null || body === undefined) {
    return { objects, rawText, partialDisconnect: false };
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancelReader = (): void => { void reader.cancel().catch(() => undefined); };
  const clearTimers = (): void => {
    if (ttftTimer !== null) { clearTimeout(ttftTimer); ttftTimer = null; }
    if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
    if (hardTimer !== null) { clearTimeout(hardTimer); hardTimer = null; }
  };
  const triggerTimeout = (timeoutMs: number): void => {
    if (triggeredTimeoutMs !== null) return;
    triggeredTimeoutMs = Math.max(1, timeoutMs);
    clearTimers();
    cancelReader();
    try { controller.abort("LLM_TIMEOUT"); } catch { /* already aborted */ }
  };
  const onValidPayload = (): void => {
    if (triggeredTimeoutMs !== null) return;
    if (!firstPayloadSeen) {
      firstPayloadSeen = true;
      if (ttftTimer !== null) { clearTimeout(ttftTimer); ttftTimer = null; }
      const observed = Math.max(1, Date.now() - timing.attemptStartedAt);
      recordEndpointTtftSample(timing.baseUrl, timing.model, observed);
      if (onFirstPayload !== undefined) {
        try { onFirstPayload(); } catch { /* hedge settlement must never break parsing */ }
      }
    }
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => triggerTimeout(timing.idleMs), Math.max(1, timing.idleMs));
    if (onHeartbeat !== undefined) {
      try { onHeartbeat(); } catch { /* heartbeat must never break streaming */ }
    }
  };

  const registration = epoch === undefined ? undefined : registerStreamReaderCancel(epoch, cancelReader);
  const onRequestAbort = (): void => { cancelReader(); };
  requestSignal.addEventListener("abort", onRequestAbort, { once: true });
  const ttftMs = Math.max(1, timing.ttftMs);
  const idleMs = Math.max(1, timing.idleMs);
  const hardMs = Math.max(1, timing.hardMs);
  ttftTimer = setTimeout(() => triggerTimeout(ttftMs), ttftMs);
  hardTimer = setTimeout(() => triggerTimeout(hardMs), hardMs);

  try {
    for (;;) {
      if (externalSignal?.aborted === true) {
        cancelReader();
        throw abortError();
      }
      if (triggeredTimeoutMs !== null) break;
      const chunk = await reader.read();
      if (chunk.done === true) break;
      const value = chunk.value;
      if (value === undefined) continue;
      const text = decoder.decode(value, { stream: true });
      rawText += text;
      lineCarry += text;
      let newlineIndex = lineCarry.indexOf("\n");
      while (newlineIndex >= 0) {
        const rawLine = lineCarry.slice(0, newlineIndex);
        lineCarry = lineCarry.slice(newlineIndex + 1);
        if (processFrameLine(rawLine)) onValidPayload();
        newlineIndex = lineCarry.indexOf("\n");
      }
    }
    if (triggeredTimeoutMs === null) {
      if (lineCarry.trim().length > 0 && processFrameLine(lineCarry)) onValidPayload();
      if (contentCarry.trim().length > 0 && flushContent(true)) onValidPayload();
      if (streamedContent.trim().length > 0) {
        const fenced = /\x60\x60\x60(?:json)?\s*([\s\S]*?)\x60\x60\x60/i.exec(streamedContent)?.[1]?.trim();
        const whole = tryParseLooseObject(fenced !== undefined && fenced.length > 0 ? fenced : streamedContent);
        if (whole !== undefined) {
          const before = objects.length;
          emitParsedObject(whole, (candidate) => {
            const key = JSON.stringify(candidate);
            if (objects.some((existing) => JSON.stringify(existing) === key)) return;
            emit(candidate);
          });
          if (objects.length > before) onValidPayload();
        }
      }
      if (isSignalAborted(externalSignal)) throw abortError();
    }
  } catch (error) {
    if (externalSignal?.aborted === true) {
      cancelReader();
      throw abortError();
    }
    if (triggeredTimeoutMs !== null) {
      /* salvage fully parsed objects below */
    } else if (objects.length >= 1) {
      partialDisconnect = true;
    } else {
      throw error;
    }
  } finally {
    clearTimers();
    requestSignal.removeEventListener("abort", onRequestAbort);
    registration?.dispose();
    try { reader.releaseLock(); } catch { /* already released */ }
  }
  if (triggeredTimeoutMs !== null) {
    if (objects.length >= 1) return { objects, rawText, partialDisconnect: true };
    throw new LLMTimeoutError(triggeredTimeoutMs);
  }
  if (controller.signal.aborted) {
    throw abortError();
  }
  return { objects, rawText, partialDisconnect };
}

interface StreamingPipelineBaseArgs {
  slot: ModelSlotConfig;
  messages: readonly ChatMessage[];
  opts: StreamingNdjsonOptions;
  fetchImpl: typeof fetch;
  governed: boolean;
  timeouts: ThreeTierTimeouts;
}

interface StreamingPipelineArgs extends StreamingPipelineBaseArgs {
  controller: AbortController;
  gate: EmitGate | undefined;
  onFirstPayload: (() => void) | undefined;
}

async function runStreamingPipeline(args: StreamingPipelineArgs): Promise<StreamingNdjsonResult> {
  const { slot, messages, opts, fetchImpl, governed, timeouts, controller } = args;
  const url = slot.baseUrl.replace(/\/+$/, "") + "/chat/completions";
  const temperature = opts.temperature ?? 0.1;
  const externalSignal = opts.signal;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + slot.apiKey,
  };
  let thinkingMode: ThinkingMode | undefined = opts.thinkingMode;
  let useStream = opts.stream !== false;
  let includeStreamUsage = true;
  let response: Response | undefined;
  let attemptStartedAt = Date.now();
  const auth403Enabled = (opts.maxRetries ?? 1) > 0;
  const auth403CooldownMs = opts.auth403CooldownMs ?? 10_000;
  const slotMeta: LLMHttpErrorMetadata = { slotName: slot.slot, modelName: slot.model, baseUrl: slot.baseUrl };
  let lastErrorBody: string | undefined;

  for (let guard = 0; guard < 6; guard += 1) {
    if (externalSignal?.aborted === true) throw abortError();
    if (controller.signal.aborted) throw abortError();
    const plan = resolveThinkingFields(slot, thinkingMode);
    const body: Record<string, unknown> = { model: slot.model, messages };
    if (plan === null || !plan.omitTemperature) body["temperature"] = temperature;
    if (useStream) {
      body["stream"] = true;
      if (includeStreamUsage) body["stream_options"] = { include_usage: true };
    }
    if (plan !== null) Object.assign(body, plan.fields);
    attemptStartedAt = Date.now();
    const requestSignal = externalSignal === undefined
      ? controller.signal
      : AbortSignal.any([externalSignal, controller.signal]);
    const requestInit: RequestInit = {
      method: "POST",
      headers,
      signal: requestSignal,
      body: JSON.stringify(body),
    };
    let headerTimer: ReturnType<typeof setTimeout> | null = null;
    let headerTimedOut = false;
    if (!governed) {
      headerTimer = setTimeout(() => {
        headerTimedOut = true;
        try { controller.abort("TTFT_TIMEOUT"); } catch { /* already aborted */ }
      }, Math.max(1, Math.min(timeouts.ttftMs, timeouts.hardMs)));
    }
    let current: Response;
    try {
      current = await fetchImpl(
        url,
        governed
          ? withNetworkTimeoutMs(requestInit, Math.max(1, Math.min(timeouts.ttftMs, timeouts.hardMs)))
          : requestInit,
      );
    } catch (error) {
      if (externalSignal?.aborted) throw abortError();
      if (headerTimedOut || isTimeoutError(error)) throw new LLMTimeoutError(timeouts.ttftMs);
      throw error;
    } finally {
      if (headerTimer !== null) clearTimeout(headerTimer);
    }
    if (!current.ok) {
      lastErrorBody = await current.text().catch(() => "");
      if (isModelNotFoundHttpError(current.status, lastErrorBody)) {
        throw new LLMHttpError(
          current.status,
          lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(current.status),
          slotMeta,
        );
      }
    }
    if ((current.status === 400 || current.status === 422) && plan !== null) {
      markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
      thinkingMode = "default";
      continue;
    }
    if ((current.status === 400 || current.status === 422) && useStream && includeStreamUsage) {
      includeStreamUsage = false;
      continue;
    }
    if ((current.status === 400 || current.status === 422) && useStream) {
      useStream = false;
      continue;
    }
    if (!governed) {
      if (current.status === 401 || current.status === 402) {
        throw new LLMHttpError(
          current.status,
          lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(current.status),
          slotMeta,
        );
      }
      if (current.status === 403 && auth403Enabled) {
        const streak = noteAuth403Streak(slot.baseUrl, slot.model);
        if (streak <= 2) {
          await waitWithSignal(auth403CooldownMs, externalSignal);
          continue;
        }
        throw new LLMHttpError(403, lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP 403", slotMeta);
      }
    }
    if (current.ok) clearAuth403Streak(slot.baseUrl, slot.model);
    response = current;
    break;
  }

  if (response === undefined) throw new Error("LLM request failed");
  if (!response.ok) {
    throw new LLMHttpError(
      response.status,
      lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(response.status),
      slotMeta,
    );
  }

  const contentType = readContentType(response);
  const bodyStream = response.body;
  const canStream = bodyStream !== null && bodyStream !== undefined
    && (contentType.includes("text/event-stream") || contentType.includes("application/x-ndjson"));
  const requestSignal = externalSignal === undefined
    ? controller.signal
    : AbortSignal.any([externalSignal, controller.signal]);
  const now = Date.now();
  const ttftRemaining = governed ? timeouts.ttftMs : Math.max(1, timeouts.ttftMs - (now - attemptStartedAt));
  const hardRemaining = governed ? timeouts.hardMs : Math.max(1, timeouts.hardMs - (now - attemptStartedAt));
  if (canStream) {
    return readStreamingNdjson(
      response,
      contentType,
      controller,
      requestSignal,
      externalSignal,
      opts.epoch,
      opts.onObject,
      opts.onHeartbeat,
      {
        ttftMs: ttftRemaining,
        idleMs: timeouts.idleMs,
        hardMs: hardRemaining,
        attemptStartedAt,
        baseUrl: slot.baseUrl,
        model: slot.model,
        thinkingEnabled: opts.thinkingMode === "enabled",
      },
      args.gate,
      args.onFirstPayload,
    );
  }

  let bodyTimedOut = false;
  const bodyTimer = setTimeout(() => {
    bodyTimedOut = true;
    try { controller.abort("HARD_TIMEOUT"); } catch { /* already aborted */ }
  }, Math.max(1, hardRemaining));
  let text: string;
  try {
    text = await response.text();
  } catch (error) {
    if (externalSignal?.aborted) throw abortError();
    if (bodyTimedOut) throw new LLMTimeoutError(timeouts.hardMs);
    throw error;
  } finally {
    clearTimeout(bodyTimer);
  }
  recordEndpointTtftSample(slot.baseUrl, slot.model, Date.now() - attemptStartedAt);
  const objects: unknown[] = [];
  let lineIndex = 0;
  const emit = (obj: unknown): void => {
    objects.push(obj);
    deliverObject(args.gate, opts.onObject, obj, lineIndex);
    lineIndex += 1;
  };
  const envelope = tryParseLooseObject(text);
  const content = extractAssistantContent(envelope) ?? text;
  const parsedContent = tryParseLooseObject(content);
  const emitted = emitParsedObject(parsedContent, emit);
  if (!emitted) {
    for (const line of content.split(/\r?\n/)) {
      if (line.trim().length === 0) continue;
      const parsedLine = parseNdjsonObjectLine(line);
      if (parsedLine !== undefined) emitParsedObject(parsedLine, emit);
    }
  }
  if (objects.length > 0 || text.trim().length > 0) {
    if (args.onFirstPayload !== undefined) {
      try { args.onFirstPayload(); } catch { /* hedge settlement must never break parsing */ }
    }
  }
  return { objects, rawText: text, partialDisconnect: false };
}

async function runThinkingStreamingWithDegrade(args: StreamingPipelineBaseArgs): Promise<StreamingNdjsonResult> {
  const controller = new AbortController();
  const degradeMs = args.opts.degradeThinkingAfterMs;
  let degradeTriggered = false;
  const degradeTimer = degradeMs !== undefined && degradeMs > 0
    ? setTimeout(() => {
        degradeTriggered = true;
        try { controller.abort("DEGRADE_THINKING"); } catch { /* already aborted */ }
      }, degradeMs)
    : null;
  try {
    return await runStreamingPipeline({ ...args, controller, gate: undefined, onFirstPayload: undefined });
  } catch (error) {
    const canDegrade = (degradeTriggered || error instanceof LLMTimeoutError)
      && args.opts.signal?.aborted !== true;
    if (!canDegrade) throw error;
    const retryOpts: StreamingNdjsonOptions = {
      ...args.opts,
      thinkingMode: "disabled",
      degradeThinkingAfterMs: undefined,
    };
    const retryController = new AbortController();
    return runStreamingPipeline({
      ...args,
      opts: retryOpts,
      timeouts: resolveThreeTierTimeouts(retryOpts),
      controller: retryController,
      gate: undefined,
      onFirstPayload: undefined,
    });
  } finally {
    if (degradeTimer !== null) clearTimeout(degradeTimer);
  }
}

async function runHedgedStreamingPipeline(args: StreamingPipelineBaseArgs): Promise<StreamingNdjsonResult> {
  const budget = args.opts.hedgeBudget;
  if (budget === undefined) {
    return runStreamingPipeline({
      ...args,
      controller: new AbortController(),
      gate: undefined,
      onFirstPayload: undefined,
    });
  }
  budget.recordPrimary();
  const externalSignal = args.opts.signal;
  if (externalSignal?.aborted === true) throw abortError();

  const primaryController = new AbortController();
  const hedgeController = new AbortController();
  const primaryGate = createEmitGate();
  const hedgeGate = createEmitGate();
  const hedgeDelayMs = args.opts.hedgeTriggerMs
    ?? Math.max(14_000, Math.round(2.5 * getEndpointEwmaTtftMs(args.slot.baseUrl, args.slot.model)));

  let winner: "primary" | "hedge" | null = null;
  let hedgeStarted = false;
  let finished = false;
  let primarySettled = false;
  let hedgeSettled = false;
  let hedgeTimer: ReturnType<typeof setTimeout> | null = null;
  let primaryOutcome: { ok: true; result: StreamingNdjsonResult } | { ok: false; error: unknown } | null = null;
  let hedgeOutcome: { ok: true; result: StreamingNdjsonResult } | { ok: false; error: unknown } | null = null;
  let resolveOuter: (result: StreamingNdjsonResult) => void = () => undefined;
  let rejectOuter: (error: unknown) => void = () => undefined;
  const outer = new Promise<StreamingNdjsonResult>((resolve, reject) => {
    resolveOuter = resolve;
    rejectOuter = reject;
  });

  const abortLane = (controller: AbortController): void => {
    try { controller.abort("HEDGE_SETTLED"); } catch { /* already aborted */ }
  };
  const onExternalAbort = (): void => {
    abortLane(primaryController);
    abortLane(hedgeController);
    if (finished) return;
    finished = true;
    if (hedgeTimer !== null) clearTimeout(hedgeTimer);
    rejectOuter(abortError());
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  const finalize = (outcome: { ok: true; result: StreamingNdjsonResult } | { ok: false; error: unknown }): void => {
    if (finished) return;
    finished = true;
    if (hedgeTimer !== null) clearTimeout(hedgeTimer);
    externalSignal?.removeEventListener("abort", onExternalAbort);
    abortLane(primaryController);
    abortLane(hedgeController);
    if (outcome.ok) resolveOuter(outcome.result);
    else rejectOuter(outcome.error);
  };

  const maybeResolve = (): void => {
    if (finished) return;
    if (winner === "primary" && primaryOutcome !== null) { finalize(primaryOutcome); return; }
    if (winner === "hedge" && hedgeOutcome !== null) { finalize(hedgeOutcome); return; }
    if (winner !== null) return;
    if (!hedgeStarted) {
      if (primaryOutcome !== null) finalize(primaryOutcome);
      return;
    }
    if (primaryOutcome?.ok === true && primaryOutcome.result.objects.length > 0) {
      winner = "primary";
      finalize(primaryOutcome);
      return;
    }
    if (hedgeOutcome?.ok === true && hedgeOutcome.result.objects.length > 0) {
      winner = "hedge";
      finalize(hedgeOutcome);
      return;
    }
    if (primarySettled && hedgeSettled) {
      if (primaryOutcome?.ok === true) { finalize(primaryOutcome); return; }
      if (hedgeOutcome !== null) { finalize(hedgeOutcome); return; }
      if (primaryOutcome !== null) finalize(primaryOutcome);
    }
  };

  const settleLane = (
    key: "primary" | "hedge",
    outcome: { ok: true; result: StreamingNdjsonResult } | { ok: false; error: unknown },
  ): void => {
    if (key === "primary") { primarySettled = true; primaryOutcome = outcome; }
    else { hedgeSettled = true; hedgeOutcome = outcome; }
    maybeResolve();
  };

  const markFirstPayload = (key: "primary" | "hedge"): void => {
    if (finished || winner !== null) return;
    winner = key;
    const gate = key === "primary" ? primaryGate : hedgeGate;
    openEmitGate(gate, args.opts.onObject);
    const loser = key === "primary" ? hedgeController : primaryController;
    if (key === "hedge" || hedgeStarted) abortLane(loser);
    maybeResolve();
  };

  void runStreamingPipeline({
    ...args,
    controller: primaryController,
    gate: primaryGate,
    onFirstPayload: () => markFirstPayload("primary"),
  }).then((result) => settleLane("primary", { ok: true, result }))
    .catch((error: unknown) => settleLane("primary", { ok: false, error }));

  hedgeTimer = setTimeout(() => {
    if (finished || winner !== null || primarySettled) return;
    if (externalSignal?.aborted === true) return;
    if (!budget.tryAcquireHedge()) return;
    hedgeStarted = true;
    void runStreamingPipeline({
      ...args,
      controller: hedgeController,
      gate: hedgeGate,
      onFirstPayload: () => markFirstPayload("hedge"),
    }).then((result) => settleLane("hedge", { ok: true, result }))
      .catch((error: unknown) => settleLane("hedge", { ok: false, error }));
  }, Math.max(1, hedgeDelayMs));

  return outer;
}

/**
 * Calls an OpenAI-compatible chat endpoint asking for a streamed response and
 * parses it as either SSE `data:` frames carrying `choices[0].delta.content` or
 * a bare newline-delimited JSON byte stream. Falls back transparently to a
 * normal `application/json` completion (the shape used by existing unit-test
 * mocks) and to non-streaming when an endpoint rejects `stream: true` (400/422).
 */
export async function callStreamingNdjsonLLM(
  slot: ModelSlotConfig,
  messages: readonly ChatMessage[],
  opts?: StreamingNdjsonOptions,
): Promise<StreamingNdjsonResult> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const effective: StreamingNdjsonOptions = opts ?? {};
  const args: StreamingPipelineBaseArgs = {
    slot,
    messages,
    opts: effective,
    fetchImpl,
    governed: isGovernedFetch(fetchImpl),
    timeouts: resolveThreeTierTimeouts(effective),
  };
  if (effective.thinkingMode === "enabled") {
    return runThinkingStreamingWithDegrade(args);
  }
  if (effective.hedgeBudget !== undefined && effective.signal?.aborted !== true) {
    return runHedgedStreamingPipeline(args);
  }
  return runStreamingPipeline({
    ...args,
    controller: new AbortController(),
    gate: undefined,
    onFirstPayload: undefined,
  });
}

/* ------------------------------------------------------------------ */
/* Streaming text (SSE token stream) caller                           */
/* ------------------------------------------------------------------ */

export interface StreamingTextOptions extends LLMClientOptions {
  /** Time allowed to receive the first meaningful content token. */
  ttftContentTimeoutMs?: number;
  /** Idle gap allowed between meaningful content tokens. */
  interChunkTimeoutMs?: number;
  /** Fired with each content delta and the accumulated markdown so far. */
  onTokenChunk?: (delta: string, accumulatedMarkdown: string) => void;
  /** Optional epoch; a stream reader cancel callback is registered for it. */
  epoch?: number;
}

interface StreamingTextTiming {
  ttftMs: number;
  idleMs: number;
  hardMs: number;
  attemptStartedAt: number;
  baseUrl: string;
  model: string;
  thinkingEnabled: boolean;
}

function resolveStreamingTextTimeouts(opts?: StreamingTextOptions): { ttftMs: number; idleMs: number; hardMs: number } {
  const thinking = opts?.thinkingMode === "enabled";
  const ttftMs = Math.max(1, thinking
    ? (opts?.ttftContentTimeoutMs ?? opts?.ttftTimeoutMs ?? THINKING_TTFT_TIMEOUT_MS)
    : (opts?.ttftContentTimeoutMs ?? opts?.ttftTimeoutMs ?? DEFAULT_TTFT_TIMEOUT_MS));
  const idleMs = Math.max(1, thinking
    ? (opts?.interChunkTimeoutMs ?? opts?.streamIdleTimeoutMs ?? THINKING_STREAM_IDLE_TIMEOUT_MS)
    : (opts?.interChunkTimeoutMs ?? opts?.streamIdleTimeoutMs ?? 15_000));
  const hardMs = Math.max(1, thinking
    ? (opts?.hardTimeoutMs ?? opts?.timeoutMs ?? THINKING_HARD_TIMEOUT_MS)
    : (opts?.hardTimeoutMs ?? opts?.timeoutMs ?? 90_000));
  return { ttftMs, idleMs, hardMs };
}

async function readStreamingTextResponse(
  response: Response,
  contentType: string,
  controller: AbortController,
  requestSignal: AbortSignal,
  externalSignal: AbortSignal | undefined,
  epoch: number | undefined,
  onHeartbeat: (() => void) | undefined,
  onTokenChunk: ((delta: string, accumulatedMarkdown: string) => void) | undefined,
  timing: StreamingTextTiming,
): Promise<string> {
  const body = response.body;
  if (body === null || body === undefined) return "";
  const isEventStream = contentType.includes("text/event-stream");
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let accumulated = "";
  let lineCarry = "";
  let firstContentSeen = false;
  let triggeredTimeoutMs: number | null = null;
  let done = false;
  let ttftTimer: ReturnType<typeof setTimeout> | null = null;
  let idleTimer: ReturnType<typeof setTimeout> | null = null;
  let hardTimer: ReturnType<typeof setTimeout> | null = null;
  const cancelReader = (): void => { void reader.cancel().catch(() => undefined); };
  const clearTimers = (): void => {
    if (ttftTimer !== null) { clearTimeout(ttftTimer); ttftTimer = null; }
    if (idleTimer !== null) { clearTimeout(idleTimer); idleTimer = null; }
    if (hardTimer !== null) { clearTimeout(hardTimer); hardTimer = null; }
  };
  const triggerTimeout = (timeoutMs: number): void => {
    if (triggeredTimeoutMs !== null) return;
    triggeredTimeoutMs = Math.max(1, timeoutMs);
    clearTimers();
    cancelReader();
    try { controller.abort("LLM_TIMEOUT"); } catch { /* already aborted */ }
  };
  const touchIdle = (): void => {
    if (triggeredTimeoutMs !== null) return;
    if (idleTimer !== null) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => triggerTimeout(timing.idleMs), Math.max(1, timing.idleMs));
  };
  const fireHeartbeat = (): void => {
    if (onHeartbeat === undefined) return;
    try { onHeartbeat(); } catch { /* heartbeat must never break streaming */ }
  };
  const onValidContent = (delta: string): void => {
    if (triggeredTimeoutMs !== null) return;
    accumulated += delta;
    if (!firstContentSeen) {
      firstContentSeen = true;
      if (ttftTimer !== null) { clearTimeout(ttftTimer); ttftTimer = null; }
      recordEndpointTtftSample(timing.baseUrl, timing.model, Math.max(1, Date.now() - timing.attemptStartedAt));
    }
    touchIdle();
    fireHeartbeat();
    if (onTokenChunk !== undefined) {
      try { onTokenChunk(delta, accumulated); } catch { /* consumer callback must never break streaming */ }
    }
  };
  const onReasoningContent = (): void => {
    if (triggeredTimeoutMs !== null) return;
    touchIdle();
    fireHeartbeat();
  };
  const processLine = (rawLine: string): void => {
    const line = rawLine.replace(/\r$/, "");
    if (!isEventStream) return;
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith(":")) return;
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data.length === 0) return;
    if (data === "[DONE]") { done = true; return; }
    const parsed = tryParseLooseObject(data);
    if (parsed === undefined) return;
    const delta = extractDeltaContent(parsed);
    if (delta !== undefined && delta.length > 0) { onValidContent(delta); return; }
    if (timing.thinkingEnabled) {
      const reasoning = extractDeltaReasoningContent(parsed);
      if (reasoning !== undefined && reasoning.length > 0) { onReasoningContent(); return; }
    }
    const messageContent = extractAssistantContent(parsed);
    if (messageContent !== undefined && messageContent.length > 0) onValidContent(messageContent);
  };
  const registration = epoch === undefined ? undefined : registerStreamReaderCancel(epoch, cancelReader);
  const onRequestAbort = (): void => { cancelReader(); };
  requestSignal.addEventListener("abort", onRequestAbort, { once: true });
  ttftTimer = setTimeout(() => triggerTimeout(timing.ttftMs), Math.max(1, timing.ttftMs));
  hardTimer = setTimeout(() => triggerTimeout(timing.hardMs), Math.max(1, timing.hardMs));
  try {
    for (;;) {
      if (externalSignal?.aborted === true) {
        cancelReader();
        throw abortError();
      }
      if (triggeredTimeoutMs !== null || done) break;
      const chunk = await reader.read();
      if (chunk.done === true) break;
      const value = chunk.value;
      if (value === undefined) continue;
      const text = decoder.decode(value, { stream: true });
      lineCarry += text;
      let newlineIndex = lineCarry.indexOf("\n");
      while (newlineIndex >= 0) {
        const rawLine = lineCarry.slice(0, newlineIndex);
        lineCarry = lineCarry.slice(newlineIndex + 1);
        processLine(rawLine);
        if (done) break;
        newlineIndex = lineCarry.indexOf("\n");
      }
    }
    if (triggeredTimeoutMs === null && !done && lineCarry.trim().length > 0) processLine(lineCarry);
  } catch (error) {
    if (externalSignal?.aborted === true) {
      cancelReader();
      throw abortError();
    }
    if (triggeredTimeoutMs !== null) throw new LLMTimeoutError(triggeredTimeoutMs);
    throw error;
  } finally {
    clearTimers();
    requestSignal.removeEventListener("abort", onRequestAbort);
    registration?.dispose();
    try { reader.releaseLock(); } catch { /* already released */ }
  }
  if (triggeredTimeoutMs !== null) throw new LLMTimeoutError(triggeredTimeoutMs);
  if (isSignalAborted(externalSignal)) throw abortError();
  return accumulated;
}

/**
 * Streams an OpenAI-compatible chat completion, forwarding each content token
 * through `onTokenChunk` and returning the full accumulated text. Falls back
 * transparently to a normal JSON completion (the shape used by existing unit-test
 * mocks) and to non-streaming when an endpoint rejects `stream: true` (400/422).
 */
export async function callStreamingTextLLM(
  slot: ModelSlotConfig,
  messages: readonly ChatMessage[],
  opts?: StreamingTextOptions,
): Promise<string> {
  const fetchImpl = opts?.fetchImpl ?? fetch;
  const url = slot.baseUrl.replace(/\/+$/, "") + "/chat/completions";
  const baseBackoffMs = Math.max(0, opts?.baseBackoffMs ?? 1000);
  const maxRetries = Math.max(0, opts?.maxRetries ?? 3);
  const temperature = opts?.temperature ?? 0.1;
  const externalSignal = opts?.signal;
  const governed = isGovernedFetch(fetchImpl);
  const { ttftMs, idleMs, hardMs } = resolveStreamingTextTimeouts(opts);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: "Bearer " + slot.apiKey,
  };
  let thinkingMode: ThinkingMode | undefined = opts?.thinkingMode;
  let useStream = opts?.stream !== false;
  let includeStreamUsage = true;
  let attempts = 0;
  let response: Response | undefined;
  let attemptStartedAt = Date.now();
  const slotMeta: LLMHttpErrorMetadata = { slotName: slot.slot, modelName: slot.model, baseUrl: slot.baseUrl };
  let lastErrorBody: string | undefined;

  for (let guard = 0; guard < 12 && response === undefined; guard += 1) {
    if (externalSignal?.aborted === true) throw abortError();
    const controller = new AbortController();
    const plan = resolveThinkingFields(slot, thinkingMode);
    const body: Record<string, unknown> = { model: slot.model, messages };
    if (plan === null || !plan.omitTemperature) body["temperature"] = temperature;
    if (useStream) {
      body["stream"] = true;
      if (includeStreamUsage) body["stream_options"] = { include_usage: true };
    }
    if (plan !== null) Object.assign(body, plan.fields);
    attemptStartedAt = Date.now();
    const requestSignal = externalSignal === undefined
      ? controller.signal
      : AbortSignal.any([externalSignal, controller.signal]);
    const requestInit: RequestInit = {
      method: "POST",
      headers,
      signal: requestSignal,
      body: JSON.stringify(body),
    };
    let headerTimer: ReturnType<typeof setTimeout> | null = null;
    let headerTimedOut = false;
    if (!governed) {
      headerTimer = setTimeout(() => {
        headerTimedOut = true;
        try { controller.abort("TTFT_TIMEOUT"); } catch { /* already aborted */ }
      }, ttftMs);
    }
    let current: Response;
    try {
      current = await fetchImpl(url, governed ? withNetworkTimeoutMs(requestInit, ttftMs) : requestInit);
    } catch (error) {
      if (externalSignal?.aborted) throw abortError();
      if (headerTimedOut || isTimeoutError(error)) {
        if (attempts < maxRetries) {
          await wait(backoffDelay(attempts, baseBackoffMs));
          attempts += 1;
          continue;
        }
        throw new LLMTimeoutError(hardMs);
      }
      if (attempts < maxRetries) {
        await wait(backoffDelay(attempts, baseBackoffMs));
        attempts += 1;
        continue;
      }
      throw new Error("LLM request failed after retries: network error");
    } finally {
      if (headerTimer !== null) clearTimeout(headerTimer);
    }
    if (!current.ok) {
      lastErrorBody = await current.text().catch(() => "");
      if (isModelNotFoundHttpError(current.status, lastErrorBody)) {
        throw new LLMHttpError(
          current.status,
          lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(current.status),
          slotMeta,
        );
      }
    }
    if ((current.status === 400 || current.status === 422) && plan !== null) {
      markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
      thinkingMode = "default";
      continue;
    }
    if ((current.status === 400 || current.status === 422) && useStream && includeStreamUsage) {
      includeStreamUsage = false;
      continue;
    }
    if ((current.status === 400 || current.status === 422) && useStream) {
      useStream = false;
      continue;
    }
    if (!governed) {
      if (current.status === 401 || current.status === 402) {
        throw new LLMHttpError(
          current.status,
          lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(current.status),
          slotMeta,
        );
      }
      if (current.status === 403 && (opts?.maxRetries ?? 1) > 0) {
        const streak = noteAuth403Streak(slot.baseUrl, slot.model);
        if (streak <= 2) {
          await waitWithSignal(opts?.auth403CooldownMs ?? 10_000, externalSignal);
          continue;
        }
        throw new LLMHttpError(403, lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP 403", slotMeta);
      }
    }
    if (current.ok) clearAuth403Streak(slot.baseUrl, slot.model);
    if (isRetryableStatus(current.status) && attempts < maxRetries) {
      await wait(backoffDelay(attempts, baseBackoffMs));
      attempts += 1;
      continue;
    }
    response = current;
  }

  if (response === undefined) throw new Error("LLM request failed");
  if (!response.ok) {
    throw new LLMHttpError(
      response.status,
      lastErrorBody !== undefined && lastErrorBody.length > 0 ? lastErrorBody : "LLM HTTP " + String(response.status),
      slotMeta,
    );
  }

  const contentType = readContentType(response);
  const bodyStream = response.body;
  const canStream = bodyStream !== null && bodyStream !== undefined
    && (contentType.includes("text/event-stream") || contentType.includes("application/x-ndjson"));
  const controller = new AbortController();
  const requestSignal = externalSignal === undefined
    ? controller.signal
    : AbortSignal.any([externalSignal, controller.signal]);
  const timing: StreamingTextTiming = {
    ttftMs,
    idleMs,
    hardMs,
    attemptStartedAt,
    baseUrl: slot.baseUrl,
    model: slot.model,
    thinkingEnabled: opts?.thinkingMode === "enabled",
  };
  if (canStream) {
    return readStreamingTextResponse(
      response,
      contentType,
      controller,
      requestSignal,
      externalSignal,
      opts?.epoch,
      opts?.onHeartbeat,
      opts?.onTokenChunk,
      timing,
    );
  }

  let bodyTimedOut = false;
  const bodyTimer = setTimeout(() => {
    bodyTimedOut = true;
    try { controller.abort("HARD_TIMEOUT"); } catch { /* already aborted */ }
  }, Math.max(1, hardMs - (Date.now() - attemptStartedAt)));
  let rawText: string;
  try {
    rawText = await response.text();
  } catch (error) {
    if (externalSignal?.aborted) throw abortError();
    if (bodyTimedOut) throw new LLMTimeoutError(hardMs);
    throw error;
  } finally {
    clearTimeout(bodyTimer);
  }
  recordEndpointTtftSample(slot.baseUrl, slot.model, Math.max(1, Date.now() - attemptStartedAt));
  const envelope = tryParseLooseObject(rawText);
  const content = (envelope !== undefined ? extractAssistantContent(envelope) : undefined) ?? rawText.trim();
  if (content.length === 0) {
    throw new StructuredParseError("LLM response did not contain assistant content", redactSecret(rawText, slot.apiKey));
  }
  if (opts?.onHeartbeat !== undefined) {
    try { opts.onHeartbeat(); } catch { /* heartbeat must never break streaming */ }
  }
  if (opts?.onTokenChunk !== undefined) {
    try { opts.onTokenChunk(content, content); } catch { /* consumer callback must never break streaming */ }
  }
  return content;
}