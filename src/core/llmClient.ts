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

  while (response === undefined) {
    let current: Response;
    const timeoutSignal = AbortSignal.timeout(timeoutMs);
    const signal = externalSignal === undefined ? timeoutSignal : AbortSignal.any([externalSignal, timeoutSignal]);
    lastTimeoutSignal = timeoutSignal;
    try {
      current = await fetchImpl(url, {
        method: "POST",
        headers,
        signal,
        body: JSON.stringify({
          model: slot.model,
          messages,
          temperature,
          ...(jsonMode ? { response_format: { type: "json_object" } } : {}),
        }),
      });
    } catch {
      if (externalSignal?.aborted) throw abortError();
      if (timeoutSignal.aborted) {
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