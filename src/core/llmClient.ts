import { jsonrepair } from "jsonrepair";
import type { z } from "zod";
import type { ModelSlotConfig } from "../types/config";

export type ChatContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | readonly ChatContentPart[];
}

export interface LLMClientOptions {
  fetchImpl?: typeof fetch;
  baseBackoffMs?: number;
  maxRetries?: number;
  temperature?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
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
    const requestInit: RequestInit = {
      method: "POST",
      headers,
      ...(signal === undefined ? {} : { signal }),
      body: JSON.stringify({
        model: slot.model,
        messages,
        temperature,
        ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
      }),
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