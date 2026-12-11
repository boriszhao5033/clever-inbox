export const LOCKED_EDITS_CHANNEL_NAME = "ci.locked_edits_review";
const STORAGE_EVENT_KEY = "ci.locked_edits_review.event";

export interface LockedEditsOpenRequest {
  sessionId?: string;
  turnId?: string;
  proposalId?: string;
}

export interface LockedEditsResolution {
  type: "locked_edits_resolved";
  sessionId: string;
  turnId: string;
  proposalId: string;
  resolution: "applied" | "dismissed";
}

type OpenListener = (request: LockedEditsOpenRequest) => void;
type ResolutionListener = (resolution: LockedEditsResolution) => void;

const openListeners = new Set<OpenListener>();
const resolutionListeners = new Set<ResolutionListener>();
let channel: BroadcastChannel | null = null;
let channelBound = false;

function getChannel(): BroadcastChannel | null {
  if (channelBound) return channel;
  channelBound = true;
  try {
    if (typeof BroadcastChannel === "undefined") return null;
    channel = new BroadcastChannel(LOCKED_EDITS_CHANNEL_NAME);
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const data = event.data;
      if (typeof data !== "object" || data === null) return;
      const record = data as Record<string, unknown>;
      if (record["type"] === "locked_edits_open") {
        dispatchOpen({
          sessionId: typeof record["sessionId"] === "string" ? record["sessionId"] : undefined,
          turnId: typeof record["turnId"] === "string" ? record["turnId"] : undefined,
          proposalId: typeof record["proposalId"] === "string" ? record["proposalId"] : undefined,
        });
      } else if (record["type"] === "locked_edits_resolved") {
        dispatchResolution(record as unknown as LockedEditsResolution);
      }
    };
  } catch {
    channel = null;
  }
  return channel;
}

function dispatchOpen(request: LockedEditsOpenRequest): void {
  for (const listener of openListeners) listener(request);
}
function dispatchResolution(resolution: LockedEditsResolution): void {
  for (const listener of resolutionListeners) listener(resolution);
}

export function openLockedEditsReview(request: LockedEditsOpenRequest = {}): void {
  dispatchOpen(request);
  getChannel()?.postMessage({ type: "locked_edits_open", ...request });
}

export function broadcastLockedEditsResolution(resolution: LockedEditsResolution): void {
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(STORAGE_EVENT_KEY, JSON.stringify({ ...resolution, nonce: Date.now() }));
    }
  } catch {
    // ignore storage failures
  }
  getChannel()?.postMessage(resolution);
  dispatchResolution(resolution);
}

export function subscribeLockedEditsOpen(listener: OpenListener): () => void {
  openListeners.add(listener);
  return () => { openListeners.delete(listener); };
}

export function subscribeLockedEditsResolution(listener: ResolutionListener): () => void {
  resolutionListeners.add(listener);
  return () => { resolutionListeners.delete(listener); };
}

getChannel();

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("storage", (event: StorageEvent) => {
    if (event.key !== STORAGE_EVENT_KEY || typeof event.newValue !== "string") return;
    try {
      const parsed: unknown = JSON.parse(event.newValue);
      if (typeof parsed === "object" && parsed !== null && (parsed as Record<string, unknown>)["type"] === "locked_edits_resolved") {
        dispatchResolution(parsed as unknown as LockedEditsResolution);
      }
    } catch {
      // ignore malformed events
    }
  });
}
export interface LockedEditsReviewTarget {
  sessionId: string;
  turnId: string;
  proposalId: string;
}

export function buildLockedEditsReviewUrl(target: LockedEditsReviewTarget): string {
  const href = typeof window !== "undefined" && typeof window.location?.href === "string"
    ? window.location.href
    : "http://localhost/dashboard.html";
  try {
    const url = new URL(href);
    url.search = "";
    url.hash = "";
    if (!url.pathname.endsWith("dashboard.html")) url.pathname = "/dashboard.html";
    url.searchParams.set("view", "locked-edits-review");
    url.searchParams.set("sessionId", target.sessionId);
    url.searchParams.set("turnId", target.turnId);
    url.searchParams.set("proposalId", target.proposalId);
    return url.toString();
  } catch {
    return `dashboard.html?view=locked-edits-review&sessionId=${encodeURIComponent(target.sessionId)}&turnId=${encodeURIComponent(target.turnId)}&proposalId=${encodeURIComponent(target.proposalId)}`;
  }
}

interface TabsMessenger {
  tabs?: { create?: (properties: { url: string }) => Promise<unknown> | unknown };
}

export function openLockedEditsInNewTab(target: LockedEditsReviewTarget): void {
  const url = buildLockedEditsReviewUrl(target);
  const scope = globalThis as unknown as { messenger?: TabsMessenger; browser?: TabsMessenger };
  const create = scope.messenger?.tabs?.create ?? scope.browser?.tabs?.create;
  if (typeof create === "function") {
    try {
      void create.call(scope.messenger?.tabs ?? scope.browser?.tabs, { url });
      return;
    } catch {
      // fall through to window.open
    }
  }
  if (typeof window !== "undefined") window.open(url, "_blank");
}