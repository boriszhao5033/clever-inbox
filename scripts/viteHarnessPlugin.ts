import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import {
  normalizeHarnessDataset,
  normalizeOpenAiBaseUrl,
  selectCanary50Dataset,
  type HarnessDataset,
} from "./harnessDataset";

const HARNESS_PREFIX = "/__ci_harness/";
const FIXTURE_DIR = resolve(process.cwd(), ".local-fixtures");
const FIXTURE_FILE = join(FIXTURE_DIR, "real-400-dirty-emails.json");
const LLM_FILE = join(FIXTURE_DIR, "llm.local.json");
const PROXY_PATH = "/__ci_harness/llm-proxy/v1/chat/completions";
const MAX_PROXY_BODY_BYTES = 64 * 1024 * 1024;

interface LlmConfig {
  baseUrl: string;
  apiKey: string;
  model: string;
}

interface FixtureCache {
  mtimeMs: number;
  dataset: HarnessDataset;
}

let fixtureCache: FixtureCache | null = null;

class PayloadTooLargeError extends Error {
  constructor() {
    super("payload_too_large");
    this.name = "PayloadTooLargeError";
  }
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

function readLlmConfig(): LlmConfig | null {
  const candidates: string[] = [];
  if (existsSync(LLM_FILE)) candidates.push(LLM_FILE);
  if (existsSync(FIXTURE_DIR)) {
    const entries = readdirSync(FIXTURE_DIR)
      .filter((name) => name.endsWith(".local.json") && name !== "llm.local.json")
      .sort((left, right) => left.localeCompare(right));
    for (const name of entries) candidates.push(join(FIXTURE_DIR, name));
  }
  for (const file of candidates) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(file, "utf8"));
      const record = asRecord(parsed);
      if (record === null) continue;
      const apiKey = typeof record["apiKey"] === "string" ? record["apiKey"].trim() : "";
      const model = typeof record["model"] === "string" ? record["model"].trim() : "";
      const rawBaseUrl = typeof record["baseUrl"] === "string" ? record["baseUrl"].trim() : "";
      if (apiKey.length === 0 || model.length === 0) continue;
      return {
        baseUrl: rawBaseUrl.length > 0 ? rawBaseUrl : "https://api.openai.com/v1",
        apiKey,
        model,
      };
    } catch {
      continue;
    }
  }
  return null;
}

function loadFixtureDataset(): HarnessDataset | null {
  if (!existsSync(FIXTURE_FILE)) return null;
  try {
    const mtimeMs = statSync(FIXTURE_FILE).mtimeMs;
    if (fixtureCache !== null && fixtureCache.mtimeMs === mtimeMs) return fixtureCache.dataset;
    const raw: unknown = JSON.parse(readFileSync(FIXTURE_FILE, "utf8"));
    const dataset = normalizeHarnessDataset(raw);
    if (dataset === null) return null;
    fixtureCache = { mtimeMs, dataset };
    return dataset;
  } catch {
    return null;
  }
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.writableEnded) return;
  res.statusCode = status;
  res.setHeader("content-type", "application/json; charset=utf-8");
  res.setHeader("cache-control", "no-store");
  res.end(JSON.stringify(payload));
}

function readRequestBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise<Buffer>((resolveBody, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    let tooLarge = false;
    req.on("data", (chunk: Buffer | string) => {
      const buffer = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
      total += buffer.length;
      if (total > MAX_PROXY_BODY_BYTES) {
        tooLarge = true;
        return;
      }
      chunks.push(buffer);
    });
    req.on("end", () => {
      if (tooLarge) reject(new PayloadTooLargeError());
      else resolveBody(Buffer.concat(chunks));
    });
    req.on("error", (error: Error) => reject(error));
  });
}
async function streamUpstream(upstream: Response, res: ServerResponse): Promise<void> {
  const skipHeaders = new Set([
    "content-length", "content-encoding", "transfer-encoding", "connection", "keep-alive",
  ]);
  const headers: Record<string, string> = {};
  for (const [key, value] of upstream.headers) {
    if (skipHeaders.has(key.toLowerCase())) continue;
    headers[key] = value;
  }
  res.writeHead(upstream.status, headers);
  if (upstream.body === null) {
    res.end();
    return;
  }
  const reader = upstream.body.getReader();
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    const buffer = Buffer.from(chunk.value);
    if (!res.write(buffer)) {
      await new Promise<void>((resolveDrain) => res.once("drain", () => resolveDrain()));
    }
  }
  res.end();
}

async function proxyChatCompletion(
  req: IncomingMessage,
  res: ServerResponse,
  config: LlmConfig,
): Promise<void> {
  const body = await readRequestBody(req);
  const controller = new AbortController();
  res.on("close", () => {
    if (!res.writableEnded) controller.abort();
  });
  const target = `${normalizeOpenAiBaseUrl(config.baseUrl)}/chat/completions`;
  const headers: Record<string, string> = {
    "content-type": typeof req.headers["content-type"] === "string" ? req.headers["content-type"] : "application/json",
    "accept": typeof req.headers["accept"] === "string" ? req.headers["accept"] : "application/json",
    "authorization": `Bearer ${config.apiKey}`,
  };
  const upstream = await fetch(target, {
    method: "POST",
    headers,
    body: new Uint8Array(body),
    signal: controller.signal,
  });
  await streamUpstream(upstream, res);
}

async function handleHarnessRequest(req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  const requestUrl = new URL(req.url ?? "/", "http://harness.local");
  const pathname = requestUrl.pathname;
  if (!pathname.startsWith(HARNESS_PREFIX)) return false;

  if (pathname === "/__ci_harness/config") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }
    const config = readLlmConfig();
    sendJson(res, 200, {
      ok: true,
      hasLlmConfig: config !== null,
      model: config?.model ?? "",
      proxyBaseUrl: "/__ci_harness/llm-proxy/v1",
    });
    return true;
  }

  if (pathname === "/__ci_harness/dataset") {
    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }
    const name = requestUrl.searchParams.get("name") ?? "canary50";
    if (name !== "canary50" && name !== "real400" && name !== "scale4000") {
      sendJson(res, 400, { ok: false, error: "unknown_dataset" });
      return true;
    }
    const dataset = loadFixtureDataset();
    if (dataset === null) {
      sendJson(res, 404, { ok: false, error: "fixture_unavailable" });
      return true;
    }
    if (name === "canary50") {
      const selection = selectCanary50Dataset(dataset.emails, dataset.bodies);
      sendJson(res, 200, {
        ok: true,
        name,
        sourceCount: dataset.emails.length,
        emails: selection.emails,
        bodies: selection.bodies,
        counts: selection.counts,
      });
      return true;
    }
    if (name === "scale4000") {
      sendJson(res, 200, {
        ok: true,
        name,
        scaleTarget: 4000,
        sourceCount: dataset.emails.length,
        emails: dataset.emails,
        bodies: dataset.bodies,
      });
      return true;
    }
    sendJson(res, 200, {
      ok: true,
      name,
      sourceCount: dataset.emails.length,
      emails: dataset.emails,
      bodies: dataset.bodies,
    });
    return true;
  }

  if (pathname === PROXY_PATH) {
    if (req.method !== "POST") {
      sendJson(res, 405, { ok: false, error: "method_not_allowed" });
      return true;
    }
    const config = readLlmConfig();
    if (config === null) {
      sendJson(res, 503, { ok: false, error: "llm_config_unavailable" });
      return true;
    }
    try {
      await proxyChatCompletion(req, res, config);
    } catch (error) {
      if (res.headersSent) {
        if (!res.writableEnded) res.end();
        return true;
      }
      if (responseClosed(res)) return true;
      if (error instanceof PayloadTooLargeError) {
        sendJson(res, 413, { ok: false, error: "payload_too_large" });
        return true;
      }
      if (!res.writableEnded) sendJson(res, 502, { ok: false, error: "upstream_unavailable" });
    }
    return true;
  }

  sendJson(res, 404, { ok: false, error: "not_found" });
  return true;
}

function responseClosed(res: ServerResponse): boolean {
  return res.writableEnded || res.destroyed;
}

export function cleverInboxHarnessPlugin(): Plugin {
  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void): void => {
    void handleHarnessRequest(req, res)
      .then((handled) => {
        if (!handled) next();
      })
      .catch(() => {
        if (!res.writableEnded) {
          try {
            sendJson(res, 500, { ok: false, error: "harness_error" });
          } catch {
            res.destroy();
          }
        }
      });
  };
  return {
    name: "clever-inbox-harness",
    configureServer(server) {
      server.middlewares.use(middleware);
    },
    configurePreviewServer(server) {
      server.middlewares.use(middleware);
    },
  };
}