import { buildDemoCompletion } from "./demoLogic";

export { DEMO_STARTER_RULES } from "./demoRules";

export const DEMO_ENDPOINT_URL = "https://demo.clever-inbox.local/v1";

interface DemoRequestMessage {
  role?: string;
  content?: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const part of content) {
    if (isRecord(part) && typeof part["text"] === "string") parts.push(part["text"]);
  }
  return parts.join("\n");
}

function wantsStream(init?: RequestInit): boolean {
  try {
    if (typeof init?.body !== "string") return false;
    const parsed: unknown = JSON.parse(init.body);
    return isRecord(parsed) && parsed["stream"] === true;
  } catch {
    return false;
  }
}

function buildSseBody(content: string, chunkSize = 64): string {
  let body = "";
  for (let index = 0; index < content.length; index += chunkSize) {
    const piece = content.slice(index, index + chunkSize);
    body += "data: " + JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] }) + "\n\n";
  }
  return body + "data: [DONE]\n\n";
}

function readMessages(init?: RequestInit): DemoRequestMessage[] {
  try {
    if (typeof init?.body !== "string") return [];
    const parsed: unknown = JSON.parse(init.body);
    if (!isRecord(parsed) || !Array.isArray(parsed["messages"])) return [];
    return parsed["messages"].filter(isRecord).map((message) => ({
      role: typeof message["role"] === "string" ? message["role"] : "",
      content: message["content"],
    }));
  } catch {
    return [];
  }
}

function isAborted(signal?: AbortSignal | null): boolean {
  return signal?.aborted === true;
}

function abortError(): Error {
  const error = new Error("Demo request aborted");
  error.name = "AbortError";
  return error;
}

function wait(ms: number, signal?: AbortSignal | null): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted === true) {
      reject(abortError());
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    function onAbort(): void {
      clearTimeout(timer);
      reject(abortError());
    }
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function isDemoEndpoint(input: RequestInfo | URL): boolean {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  return url.startsWith(DEMO_ENDPOINT_URL);
}

export async function handleDemoFetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  void input;
  if (isAborted(init?.signal)) throw abortError();
  const messages = readMessages(init);
  const system = messages.filter((message) => message.role === "system").map((message) => textFromContent(message.content)).join("\n");
  const user = messages.filter((message) => message.role === "user").map((message) => textFromContent(message.content)).join("\n");
  await wait(10, init?.signal);
  if (isAborted(init?.signal)) throw abortError();
  const content = buildDemoCompletion(system, user);
  if (wantsStream(init) && system.includes("Tier 3 executive report writer")) {
    return new Response(buildSseBody(content), { status: 200, headers: { "Content-Type": "text/event-stream" } });
  }
  const promptTokens = Math.ceil((system.length + user.length) / 4);
  const completionTokens = Math.ceil(content.length / 4);
  const payload = {
    id: "chatcmpl-demo",
    object: "chat.completion",
    choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
    usage: { prompt_tokens: promptTokens, completion_tokens: completionTokens, total_tokens: promptTokens + completionTokens },
  };
  return new Response(JSON.stringify(payload), { status: 200, headers: { "Content-Type": "application/json" } });
}