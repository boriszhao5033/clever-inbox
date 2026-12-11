import { jsonrepair } from "jsonrepair";
import type { z } from "zod";
import type { ModelSlotConfig } from "../types/config";
import { registerStreamReaderCancel } from "./runEpoch";

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | readonly ChatContentPart[];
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
}

export class LLMHttpError extends Error {
  public readonly status: number;
  constructor(status: number, message: string) { super(message); this.name = "LLMHttpError"; this.status = status; }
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

/* ------------------------------------------------------------------ */
/* Adaptive zero-thinking capability cache                            */
/* ------------------------------------------------------------------ */

const endpointCapabilityCache = new Map<string, boolean>();

function endpointCacheKey(baseUrl: string, model: string): string {
  return `${baseUrl.replace(/\/+$/, "").toLowerCase()}::${model.toLowerCase()}`;
}

/** True unless the endpoint has previously rejected (400/422) a thinking field. */
export function getEndpointZeroThinkingSupport(baseUrl: string, model: string): boolean {
  return endpointCapabilityCache.get(endpointCacheKey(baseUrl, model)) !== false;
}

export function resetEndpointCapabilityCache(): void {
  endpointCapabilityCache.clear();
}

function markEndpointZeroThinkingUnsupported(baseUrl: string, model: string): void {
  endpointCapabilityCache.set(endpointCacheKey(baseUrl, model), false);
}

interface ThinkingFieldPlan {
  fields: Record<string, unknown>;
  omitTemperature: boolean;
}

function resolveThinkingFields(slot: ModelSlotConfig, mode: ThinkingMode | undefined): ThinkingFieldPlan | null {
  if (mode === undefined || mode === "default") return null;
  const disabled = mode === "disabled";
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
  const url = `${slot.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const baseBackoffMs = Math.max(0, opts?.baseBackoffMs ?? 1000);
  const maxRetries = Math.max(0, opts?.maxRetries ?? 3);
  const temperature = opts?.temperature ?? 0.1;
  const timeoutMs = Math.max(1, opts?.timeoutMs ?? 60_000);
  const externalSignal = opts?.signal;
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${slot.apiKey}`,
  };
  let jsonMode = opts?.jsonMode === true;
  let thinkingMode: ThinkingMode | undefined = opts?.thinkingMode;
  let attempts = 0;
  let response: Response | undefined;
  let lastTimeoutSignal: AbortSignal | undefined;
  const governed = isGovernedFetch(fetchImpl);

  while (response === undefined) {
    let current: Response;
    const timeoutSignal = governed ? undefined : AbortSignal.timeout(timeoutMs);
    const signal = governed
      ? externalSignal
      : externalSignal === undefined
        ? timeoutSignal
        : AbortSignal.any([externalSignal, timeoutSignal as AbortSignal]);
    lastTimeoutSignal = timeoutSignal;
    const plan = resolveThinkingFields(slot, thinkingMode);
    const body: Record<string, unknown> = { model: slot.model, messages };
    if (plan === null || !plan.omitTemperature) body["temperature"] = temperature;
    if (jsonMode) body["response_format"] = { type: "json_object" };
    if (plan !== null) Object.assign(body, plan.fields);
    const requestInit: RequestInit = {
      method: "POST",
      headers,
      ...(signal === undefined ? {} : { signal }),
      body: JSON.stringify(body),
    };
    try {
      current = await fetchImpl(url, governed ? withNetworkTimeoutMs(requestInit, timeoutMs) : requestInit);
    } catch (error) {
      if (externalSignal?.aborted) throw abortError();
      const timedOut = timeoutSignal?.aborted === true || isTimeoutError(error);
      if (timedOut) {
        if (attempts < maxRetries) {
          await wait(backoffDelay(attempts, baseBackoffMs));
          attempts += 1;
          continue;
        }
        throw new LLMTimeoutError(timeoutMs);
      }
      if (attempts < maxRetries) {
        await wait(backoffDelay(attempts, baseBackoffMs));
        attempts += 1;
        continue;
      }
      throw new Error("LLM request failed after retries: network error");
    }

    if ((current.status === 400 || current.status === 422) && plan !== null) {
      markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
      thinkingMode = undefined;
      continue;
    }

    if (current.status === 400 && jsonMode) {
      jsonMode = false;
      continue;
    }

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
    throw new LLMHttpError(response.status, `LLM HTTP ${response.status}`);
  }

  const rawBody = await response.text().catch((error: unknown) => {
    if (externalSignal?.aborted) throw abortError();
    if (lastTimeoutSignal?.aborted) throw new LLMTimeoutError(timeoutMs);
    throw error;
  });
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

async function readStreamingNdjson(
  response: Response,
  contentType: string,
  requestSignal: AbortSignal | undefined,
  externalSignal: AbortSignal | undefined,
  epoch: number | undefined,
  onObject: StreamingNdjsonOptions["onObject"],
  onHeartbeat: (() => void) | undefined,
): Promise<StreamingNdjsonResult> {
  const objects: unknown[] = [];
  let rawText = "";
  let lineIndex = 0;
  const emit = (obj: unknown): void => {
    objects.push(obj);
    if (onObject !== undefined) {
      try { onObject(obj, lineIndex); } catch { /* consumer callback must never break parsing */ }
    }
    lineIndex += 1;
  };
  const isEventStream = contentType.includes("text/event-stream");
  let lineCarry = "";
  let contentCarry = "";
  let streamedContent = "";
  let partialDisconnect = false;

  const handleResultLine = (line: string): void => {
    const parsed = parseNdjsonObjectLine(line);
    if (parsed !== undefined) emitParsedObject(parsed, emit);
  };

  const flushContent = (final: boolean): void => {
    let newlineIndex = contentCarry.indexOf("\n");
    while (newlineIndex >= 0) {
      const line = contentCarry.slice(0, newlineIndex);
      contentCarry = contentCarry.slice(newlineIndex + 1);
      if (line.trim().length > 0) handleResultLine(line);
      newlineIndex = contentCarry.indexOf("\n");
    }
    if (final && contentCarry.trim().length > 0) {
      handleResultLine(contentCarry);
      contentCarry = "";
    }
  };

  const processFrameLine = (rawLine: string): void => {
    const line = rawLine.replace(/\r$/, "");
    if (!isEventStream) {
      if (line.trim().length === 0) return;
      handleResultLine(line);
      return;
    }
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith(":")) return;
    if (!trimmed.startsWith("data:")) return;
    const data = trimmed.slice(5).trim();
    if (data.length === 0 || data === "[DONE]") return;
    const parsed = tryParseLooseObject(data);
    if (parsed === undefined) { handleResultLine(data); return; }
    const delta = extractDeltaContent(parsed);
    if (delta !== undefined) { streamedContent += delta; contentCarry += delta; flushContent(false); return; }
    const messageContent = extractAssistantContent(parsed);
    if (messageContent !== undefined) { streamedContent += messageContent; contentCarry += messageContent; flushContent(false); return; }
    emitParsedObject(parsed, emit);
  };

  const body = response.body;
  if (body === null || body === undefined) {
    return { objects, rawText, partialDisconnect: false };
  }
  const reader = body.getReader();
  const decoder = new TextDecoder();
  const cancelReader = (): void => { void reader.cancel().catch(() => undefined); };
  const registration = epoch === undefined ? undefined : registerStreamReaderCancel(epoch, cancelReader);
  externalSignal?.addEventListener("abort", cancelReader, { once: true });
  const heartbeat = onHeartbeat;

  try {
    for (;;) {
      if (externalSignal?.aborted === true) {
        cancelReader();
        throw abortError();
      }
      const chunk = await reader.read();
      if (chunk.done === true) break;
      const value = chunk.value;
      if (value === undefined) continue;
      if (heartbeat !== undefined) {
        try { heartbeat(); } catch { /* heartbeat must never break streaming */ }
      }
      const text = decoder.decode(value, { stream: true });
      rawText += text;
      lineCarry += text;
      let newlineIndex = lineCarry.indexOf("\n");
      while (newlineIndex >= 0) {
        const rawLine = lineCarry.slice(0, newlineIndex);
        lineCarry = lineCarry.slice(newlineIndex + 1);
        processFrameLine(rawLine);
        newlineIndex = lineCarry.indexOf("\n");
      }
    }
    if (lineCarry.trim().length > 0) processFrameLine(lineCarry);
    if (contentCarry.trim().length > 0) flushContent(true);
    if (streamedContent.trim().length > 0) {
      const fenced = /\x60\x60\x60(?:json)?\s*([\s\S]*?)\x60\x60\x60/i.exec(streamedContent)?.[1]?.trim();
      const whole = tryParseLooseObject(fenced !== undefined && fenced.length > 0 ? fenced : streamedContent);
      if (whole !== undefined) {
        emitParsedObject(whole, (candidate) => {
          const key = JSON.stringify(candidate);
          if (objects.some((existing) => JSON.stringify(existing) === key)) return;
          emit(candidate);
        });
      }
    }
    if (isSignalAborted(externalSignal)) throw abortError();
  } catch (error) {
    if (externalSignal?.aborted === true) {
      cancelReader();
      throw abortError();
    }
    if (objects.length >= 1) {
      partialDisconnect = true;
    } else {
      throw error;
    }
  } finally {
    externalSignal?.removeEventListener("abort", cancelReader);
    registration?.dispose();
    try { reader.releaseLock(); } catch { /* already released */ }
  }
  return { objects, rawText, partialDisconnect };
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
  const url = `${slot.baseUrl.replace(/\/+$/, "")}/chat/completions`;
  const timeoutMs = Math.max(1, opts?.timeoutMs ?? 60_000);
  const temperature = opts?.temperature ?? 0.1;
  const externalSignal = opts?.signal;
  const governed = isGovernedFetch(fetchImpl);
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    Authorization: `Bearer ${slot.apiKey}`,
  };
  let thinkingMode: ThinkingMode | undefined = opts?.thinkingMode;
  let useStream = opts?.stream !== false;
  let includeStreamUsage = true;
  let response: Response | undefined;
  const timeoutSignal = governed ? undefined : AbortSignal.timeout(timeoutMs);
  const requestSignal = governed
    ? externalSignal
    : externalSignal === undefined
      ? timeoutSignal
      : AbortSignal.any([externalSignal, timeoutSignal as AbortSignal]);

  for (let guard = 0; guard < 6; guard += 1) {
    const plan = resolveThinkingFields(slot, thinkingMode);
    const body: Record<string, unknown> = { model: slot.model, messages };
    if (plan === null || !plan.omitTemperature) body["temperature"] = temperature;
    if (useStream) {
      body["stream"] = true;
      if (includeStreamUsage) body["stream_options"] = { include_usage: true };
    }
    if (plan !== null) Object.assign(body, plan.fields);
    const requestInit: RequestInit = {
      method: "POST",
      headers,
      ...(requestSignal === undefined ? {} : { signal: requestSignal }),
      body: JSON.stringify(body),
    };
    let current: Response;
    try {
      current = await fetchImpl(url, governed ? withNetworkTimeoutMs(requestInit, timeoutMs) : requestInit);
    } catch (error) {
      if (externalSignal?.aborted) throw abortError();
      if (timeoutSignal?.aborted === true || isTimeoutError(error)) throw new LLMTimeoutError(timeoutMs);
      throw error;
    }
    if ((current.status === 400 || current.status === 422) && plan !== null) {
      markEndpointZeroThinkingUnsupported(slot.baseUrl, slot.model);
      thinkingMode = undefined;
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
    response = current;
    break;
  }

  if (response === undefined) throw new Error("LLM request failed");
  if (!response.ok) throw new LLMHttpError(response.status, `LLM HTTP ${response.status}`);

  const contentType = readContentType(response);
  const bodyStream = response.body;
  const canStream = bodyStream !== null && bodyStream !== undefined
    && (contentType.includes("text/event-stream") || contentType.includes("application/x-ndjson"));
  if (canStream) {
    return readStreamingNdjson(response, contentType, requestSignal, externalSignal, opts?.epoch, opts?.onObject, opts?.onHeartbeat);
  }

  const text = await response.text().catch((error: unknown) => {
    if (externalSignal?.aborted) throw abortError();
    if (timeoutSignal?.aborted === true) throw new LLMTimeoutError(timeoutMs);
    throw error;
  });
  const objects: unknown[] = [];
  let lineIndex = 0;
  const emit = (obj: unknown): void => {
    objects.push(obj);
    if (opts?.onObject !== undefined) {
      try { opts.onObject(obj, lineIndex); } catch { /* consumer callback must never break parsing */ }
    }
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
  return { objects, rawText: text, partialDisconnect: false };
}