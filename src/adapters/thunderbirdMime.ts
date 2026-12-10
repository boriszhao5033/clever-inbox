import type {
  AttachmentMeta, CalendarEventMeta, ForwardedMessageSummary, IngestionStatus, LargeImage,
} from "../types/adapter";

export interface TbMimePart {
  contentType?: string | null;
  body?: string | null;
  size?: number | null;
  name?: string | null;
  partName?: string | null;
  headers?: Record<string, (string | null)[] | null> | null;
  parts?: (TbMimePart | null)[] | null;
  decryptionStatus?: "none" | "skipped" | "success" | "fail" | string | null;
}

export interface TbInlineTextPart {
  contentType?: string | null;
  content?: string | null;
}

export interface TbAttachmentInfo {
  name?: string | null;
  contentType?: string | null;
  size?: number | null;
  partName?: string | null;
  contentId?: string | null;
}

export interface ExtractedMimeParts {
  htmlBody: string;
  textBody: string;
  inlineImageCount: number;
  largeImages: LargeImage[];
  attachments: AttachmentMeta[];
}

export interface ExtractedMimeResult extends ExtractedMimeParts {
  calendarEvent: CalendarEventMeta | null;
  forwardedMessages: ForwardedMessageSummary[];
  cidMap: Record<string, string>;
  ingestionStatus: IngestionStatus;
  bodySchemaVersion: 2;
  inReplyTo?: string;
  references?: readonly string[];
  listUnsubscribe?: boolean;
  autoSubmitted?: boolean;
  threadRootKey?: string;
}

export const LARGE_IMAGE_BYTES = 15 * 1024;

export const asArray = <T>(value: readonly (T | null | undefined)[] | null | undefined): readonly T[] =>
  Array.isArray(value)
    ? (value as readonly (T | null | undefined)[]).filter((item): item is T => item != null)
    : [];

export function headerValue(
  headers: Record<string, (string | null)[] | null> | null | undefined,
  name: string,
): string {
  if (headers === null || headers === undefined || typeof headers !== "object") return "";
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() !== name.toLowerCase()) continue;
    const first = asArray(values)[0];
    return (typeof first === "string" ? first : "").trim().toLowerCase();
  }
  return "";
}

export function headerRaw(
  headers: Record<string, (string | null)[] | null> | null | undefined,
  name: string,
): string {
  if (headers === null || headers === undefined || typeof headers !== "object") return "";
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() !== name.toLowerCase()) continue;
    const first = asArray(values)[0];
    return (typeof first === "string" ? first : "").trim();
  }
  return "";
}

export function disposition(part: TbMimePart | null | undefined): string {
  return part == null ? "" : headerValue(part.headers, "content-disposition");
}

export function isAttachmentPart(part: TbMimePart | null | undefined): boolean {
  const name = typeof part?.name === "string" ? part.name.trim() : "";
  return name.length > 0 && !disposition(part).includes("inline");
}

export function estimateBytes(part: TbMimePart | null | undefined): number {
  if (typeof part?.size === "number" && Number.isFinite(part.size) && part.size >= 0) return part.size;
  const length = typeof part?.body === "string" ? part.body.length : 0;
  return Math.floor((length * 3) / 4);
}

export function toDataUrl(contentType: string, body: string | null | undefined): string {
  const trimmed = typeof body === "string" ? body.trim() : "";
  if (trimmed.length === 0) return "";
  return trimmed.startsWith("data:")
    ? trimmed
    : `data:${contentType || "application/octet-stream"};base64,${trimmed.replace(/\s+/g, "")}`;
}

export function normalizeCid(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim().replace(/^</, "").replace(/>$/, "").trim() : "";
}

export function baseContentType(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  const head = value.split(";")[0];
  return (head ?? "").trim().toLowerCase();
}

export async function blobToDataUrl(
  blob: Blob,
  contentType: string,
  maxBytes: number = 2 * 1024 * 1024,
): Promise<string> {
  if (blob.size <= 0 || blob.size > maxBytes) return "";
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  if (typeof btoa !== "function" || binary.length === 0) return "";
  return `data:${contentType || "application/octet-stream"};base64,${btoa(binary)}`;
}

export function extractMimeParts(
  full: TbMimePart | null | undefined,
  attachmentInfos: readonly TbAttachmentInfo[],
): ExtractedMimeParts {
  const htmlParts: string[] = [];
  const textParts: string[] = [];
  const largeImages: LargeImage[] = [];
  const attachments: AttachmentMeta[] = [];
  const names = new Set<string>();
  let inlineImageCount = 0;

  const visit = (part: TbMimePart | null | undefined): void => {
    if (part == null) return;
    const type = typeof part.contentType === "string" ? part.contentType.toLowerCase() : "";
    const body = typeof part.body === "string" ? part.body : "";
    if (type === "text/html" && body.trim() !== "") htmlParts.push(body);
    else if (type === "text/plain" && body.trim() !== "") textParts.push(body);
    if (type.startsWith("image/") && !disposition(part).startsWith("attachment")) {
      inlineImageCount += 1;
      const estimatedBytes = estimateBytes(part);
      if (estimatedBytes > LARGE_IMAGE_BYTES && body.trim() !== "") {
        largeImages.push({ contentType: type, base64DataUrl: toDataUrl(type, body), estimatedBytes });
      }
    }
    const name = typeof part.name === "string" ? part.name.trim() : "";
    if (isAttachmentPart(part) && !names.has(name)) {
      names.add(name);
      attachments.push({ name, contentType: type, size: estimateBytes(part) });
    }
    for (const child of asArray(part.parts)) visit(child);
  };

  visit(full);

  for (const info of attachmentInfos) {
    const name = typeof info.name === "string" ? info.name.trim() : "";
    if (name.length === 0 || names.has(name)) continue;
    names.add(name);
    attachments.push({
      name,
      contentType: typeof info.contentType === "string" ? info.contentType : "",
      size: typeof info.size === "number" && Number.isFinite(info.size) ? info.size : 0,
    });
  }

  return {
    htmlBody: htmlParts.join("\n"),
    textBody: textParts.join("\n"),
    inlineImageCount,
    largeImages,
    attachments,
  };
}

function unfold(text: string): string {
  return text.replace(/\r?\n[ \t]/g, "");
}

function splitProperty(line: string): { name: string; value: string } | null {
  let inQuotes = false;
  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    if (char === '"') inQuotes = !inQuotes;
    else if (char === ":" && !inQuotes) {
      const head = line.slice(0, index);
      const separator = head.indexOf(";");
      const name = (separator === -1 ? head : head.slice(0, separator)).trim().toUpperCase();
      return { name, value: line.slice(index + 1) };
    }
  }
  return null;
}

function unescapeText(value: string): string {
  return value.replace(/\\([nN,;\\])/g, (_match: string, token: string) =>
    token === "n" || token === "N" ? "\n" : token);
}

export function parseIcsCalendarEvent(body: string | null | undefined): CalendarEventMeta | null {
  if (typeof body !== "string" || body.trim() === "") return null;
  const lines = unfold(body).split(/\r?\n/);
  const event: CalendarEventMeta = { summary: "", dtStart: "", dtEnd: "", location: "", organizer: "" };
  let inEvent = false;
  let found = false;
  for (const rawLine of lines) {
    const line = rawLine.trim();
    const upper = line.toUpperCase();
    if (upper === "BEGIN:VEVENT") { inEvent = true; found = true; continue; }
    if (upper === "END:VEVENT") { if (inEvent) break; continue; }
    if (!inEvent) continue;
    const property = splitProperty(line);
    if (property === null) continue;
    switch (property.name) {
      case "SUMMARY": event.summary = unescapeText(property.value).trim(); break;
      case "DTSTART": event.dtStart = unescapeText(property.value).trim(); break;
      case "DTEND": event.dtEnd = unescapeText(property.value).trim(); break;
      case "LOCATION": event.location = unescapeText(property.value).trim(); break;
      case "ORGANIZER": event.organizer = unescapeText(property.value).trim(); break;
      default: break;
    }
  }
  return found ? event : null;
}