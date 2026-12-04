import { tokenActions } from "../state/tokenStore";
import { handleDemoFetch, isDemoEndpoint } from "./demoResponder";

let llmAttemptCount = 0;
let llmSuccessCount = 0;

export function getLlmAttemptCount(): number {
  return llmAttemptCount;
}

export function getLlmSuccessCount(): number {
  return llmSuccessCount;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function usageTokens(payload: unknown): number {
  if (!isRecord(payload) || !isRecord(payload["usage"])) return 0;
  const usage = payload["usage"];
  const total = usage["total_tokens"];
  if (typeof total === "number" && Number.isFinite(total) && total > 0) return Math.round(total);
  const prompt = usage["prompt_tokens"];
  const completion = usage["completion_tokens"];
  if (typeof prompt !== "number" || !Number.isFinite(prompt) || typeof completion !== "number" || !Number.isFinite(completion)) return 0;
  const sum = prompt + completion;
  return sum > 0 ? Math.round(sum) : 0;
}

async function recordResponseUsage(response: Response, requestBody: BodyInit | null | undefined): Promise<void> {
  const text = await response.text();
  let tokens = 0;
  try { tokens = usageTokens(JSON.parse(text) as unknown); } catch { tokens = 0; }
  if (tokens <= 0) {
    const requestChars = typeof requestBody === "string" ? requestBody.length : 0;
    tokens = Math.ceil((requestChars + text.length) / 4);
  }
  if (tokens > 0) tokenActions.recordTokens(tokens);
}

export async function monitoredFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  llmAttemptCount += 1;
  const response = isDemoEndpoint(input) ? await handleDemoFetch(input, init) : await globalThis.fetch(input, init);
  if (response.ok) {
    llmSuccessCount += 1;
    void recordResponseUsage(response.clone(), init?.body).catch(() => undefined);
  }
  return response;
}