import type { AttachmentMeta, LargeImage } from "../types/adapter";

export interface TbMimePart {
  contentType?: string | null;
  body?: string | null;
  size?: number | null;
  name?: string | null;
  headers?: Record<string, (string | null)[] | null> | null;
  parts?: (TbMimePart | null)[] | null;
}

export interface TbAttachmentInfo {
  name?: string | null;
  contentType?: string | null;
  size?: number | null;
}

export interface ExtractedMimeParts {
  htmlBody: string;
  textBody: string;
  inlineImageCount: number;
  largeImages: LargeImage[];
  attachments: AttachmentMeta[];
}

export const LARGE_IMAGE_BYTES = 15 * 1024;

const asArray = <T>(value: readonly (T | null | undefined)[] | null | undefined): readonly T[] =>
  Array.isArray(value)
    ? (value as readonly (T | null | undefined)[]).filter((item): item is T => item != null)
    : [];

export function headerValue(
  headers: Record<string, (string | null)[] | null> | null | undefined,
  name: string,
): string {
  if (headers === null || headers === undefined || typeof headers !== "object") return "";
  for (const [key, values] of Object.entries(headers)) {
    if (key.toLowerCase() !== name) continue;
    const first = asArray(values)[0];
    return (typeof first === "string" ? first : "").toLowerCase();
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
