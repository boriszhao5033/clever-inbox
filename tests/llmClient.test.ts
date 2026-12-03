import { describe, expect, it } from "vitest";
import { LLMTimeoutError, callTextLLM } from "../src/core/llmClient";
import type { ModelSlotConfig } from "../src/types/config";

const SLOT: ModelSlotConfig = { slot: "tier1", baseUrl: "https://llm.test/v1", apiKey: "sk-test", model: "test-model" };
const MESSAGES = [{ role: "user" as const, content: "route" }];

function okResponse(content: string): Response {
  return { status: 200, ok: true, text: async () => JSON.stringify({ choices: [{ message: { content } }] }) } as Response;
}

function hangingFetch(signals: AbortSignal[]): typeof fetch {
  return async (_input, init) => new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    if (signal === null || signal === undefined) throw new Error("expected an abort signal");
    signals.push(signal);
    const fail = (): void => reject(new DOMException("Aborted", "AbortError"));
    if (signal.aborted) fail();
    else signal.addEventListener("abort", fail, { once: true });
  });
}

describe("LLM timeout and abort", () => {
  it("aborts a hanging request and surfaces a retryable timeout error", async () => {
    const signals: AbortSignal[] = [];
    const startedAt = Date.now();
    await expect(callTextLLM(SLOT, MESSAGES, {
      fetchImpl: hangingFetch(signals), timeoutMs: 10, maxRetries: 0, baseBackoffMs: 1,
    })).rejects.toBeInstanceOf(LLMTimeoutError);
    expect(Date.now() - startedAt).toBeLessThan(1000);
    expect(signals).toHaveLength(1);
    expect(signals[0]?.aborted).toBe(true);
  });

  it("retries a timed-out request before returning a valid response", async () => {
    let calls = 0;
    const fetchImpl: typeof fetch = async (_input, init) => {
      calls += 1;
      if (calls === 1) {
        return new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal;
          signal?.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError")), { once: true });
        });
      }
      return okResponse("recovered");
    };
    const content = await callTextLLM(SLOT, MESSAGES, {
      fetchImpl, timeoutMs: 10, maxRetries: 1, baseBackoffMs: 1,
    });
    expect(content).toBe("recovered");
    expect(calls).toBe(2);
  });

  it("stops immediately when the external signal aborts", async () => {
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    const promise = callTextLLM(SLOT, MESSAGES, {
      fetchImpl: hangingFetch(signals), signal: controller.signal, timeoutMs: 60_000, maxRetries: 3, baseBackoffMs: 1,
    });
    controller.abort();
    await expect(promise).rejects.toMatchObject({ name: "LLMAbortError" });
    expect(signals).toHaveLength(1);
  });
});
