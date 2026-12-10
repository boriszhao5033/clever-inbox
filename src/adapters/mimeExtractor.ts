import type {
  AttachmentMeta, CalendarEventMeta, ForwardedMessageSummary, IngestionStatus, LargeImage,
} from "../types/adapter";
import {
  LARGE_IMAGE_BYTES, asArray, baseContentType, disposition, estimateBytes, headerRaw, normalizeCid, parseIcsCalendarEvent, toDataUrl,
  type ExtractedMimeResult, type TbAttachmentInfo, type TbInlineTextPart, type TbMimePart,
} from "./thunderbirdMime";

const ENCRYPTED_TYPES = new Set<string>([
  "multipart/encrypted",
  "application/pkcs7-mime",
  "application/x-pkcs7-mime",
  "application/pgp-encrypted",
]);

export interface ExtractFullMimeOptions {
  fetchFailed?: boolean;
  attachmentDataUrls?: Readonly<Record<string, string>>;
}

function isMessagePart(type: string): boolean {
  return type.startsWith("message/rfc822") || type.startsWith("message/global");
}

function isCalendarPart(type: string, name: string): boolean {
  return type === "text/calendar" || type.startsWith("text/calendar")
    || type === "application/ics" || name.toLowerCase().endsWith(".ics");
}

function nonWhitespaceLength(value: string): number {
  return value.replace(/\s+/g, "").length;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"');
}

function forwardedText(part: TbMimePart): { text: string; html: string } {
  const texts: string[] = [];
  const htmls: string[] = [];
  const walk = (node: TbMimePart | null | undefined): void => {
    if (node == null) return;
    const type = baseContentType(node.contentType);
    const body = typeof node.body === "string" ? node.body : "";
    if (body.trim() !== "") {
      if (type === "text/plain") texts.push(body);
      else if (type === "text/html") htmls.push(body);
    }
    for (const child of asArray(node.parts)) walk(child);
  };
  walk(part);
  return { text: texts.join("\n"), html: htmls.join("\n") };
}

function collectForwarded(part: TbMimePart, out: ForwardedMessageSummary[]): void {
  const children = asArray(part.parts);
  const root = children[0];
  const ownHeaders = headerRaw(part.headers, "from").length > 0 || headerRaw(part.headers, "subject").length > 0;
  const headers = ownHeaders ? part.headers : root?.headers;
  const sender = headerRaw(headers, "from");
  const subject = headerRaw(headers, "subject");
  const content = forwardedText(part);
  const plain = content.text.trim().length > 0 ? content.text : stripHtml(content.html);
  const snippet = plain.replace(/\s+/g, " ").trim().slice(0, 600);
  if (sender.length > 0 || subject.length > 0 || snippet.length > 0) out.push({ sender, subject, snippet });
}

function chooseBody(fromFull: string, fromInline: string): string {
  if (fromInline.trim() === "") return fromFull;
  if (fromFull.trim() === "") return fromInline;
  return nonWhitespaceLength(fromInline) > nonWhitespaceLength(fromFull) ? fromInline : fromFull;
}

function trimHeader(value: string | null | undefined): string {
  return typeof value === "string" ? value.trim() : "";
}

export function extractFullMimeData(
  full: TbMimePart | null | undefined,
  attachmentInfos: readonly TbAttachmentInfo[],
  inlineTextParts: readonly TbInlineTextPart[] = [],
  opts: ExtractFullMimeOptions = {},
): ExtractedMimeResult {
  const htmlParts: string[] = [];
  const textParts: string[] = [];
  const largeImages: LargeImage[] = [];
  const attachments: AttachmentMeta[] = [];
  const forwardedMessages: ForwardedMessageSummary[] = [];
  const cidMap: Record<string, string> = {};
  const names = new Set<string>();
  let inlineImageCount = 0;
  let calendarEvent: CalendarEventMeta | null = null;
  let hasEncryptedContainer = false;
  let decryptionFailed = false;

  const addAttachment = (name: string, contentType: string, size: number): void => {
    if (name.length === 0 || names.has(name)) return;
    names.add(name);
    attachments.push({ name, contentType, size });
  };

  const visit = (part: TbMimePart | null | undefined, allowBody: boolean, collect: boolean): void => {
    if (part == null) return;
    if (part.decryptionStatus === "fail") decryptionFailed = true;
    const type = baseContentType(part.contentType);
    if (ENCRYPTED_TYPES.has(type)) hasEncryptedContainer = true;
    const body = typeof part.body === "string" ? part.body : "";
    const name = typeof part.name === "string" ? part.name.trim() : "";
    const partName = typeof part.partName === "string" ? part.partName.trim() : "";
    const disp = disposition(part);
    const attachmentDisposition = disp.startsWith("attachment");
    const cid = normalizeCid(headerRaw(part.headers, "content-id"));
    const supplied = cid.length > 0
      ? (opts.attachmentDataUrls?.[cid] ?? (partName.length > 0 ? opts.attachmentDataUrls?.[partName] : undefined))
      : undefined;

    if (isMessagePart(type)) {
      if (collect && attachmentDisposition && name.length > 0) {
        addAttachment(name, type, estimateBytes(part));
        return;
      }
      collectForwarded(part, forwardedMessages);
      for (const child of asArray(part.parts)) visit(child, false, false);
      return;
    }

    if (collect && isCalendarPart(type, name)) {
      const parsed = parseIcsCalendarEvent(body);
      if (parsed !== null && calendarEvent === null) calendarEvent = parsed;
    }

    if (allowBody && (type === "text/html" || type === "text/plain") && body.trim() !== "") {
      if (!attachmentDisposition || name.length === 0) {
        if (type === "text/html") htmlParts.push(body);
        else textParts.push(body);
      }
    }

    if (collect && type.startsWith("image/")) {
      const inline = !attachmentDisposition;
      if (inline) inlineImageCount += 1;
      if (cid.length > 0 && inline && body.trim() !== "") cidMap[cid] = toDataUrl(type, body);
      else if (cid.length > 0 && supplied !== undefined && cidMap[cid] === undefined) cidMap[cid] = supplied;
      const estimatedBytes = estimateBytes(part);
      if (inline && estimatedBytes > LARGE_IMAGE_BYTES && body.trim() !== "") {
        largeImages.push({ contentType: type, base64DataUrl: toDataUrl(type, body), estimatedBytes });
      }
    }

    const pureInlineImage = type.startsWith("image/") && cid.length > 0 && !attachmentDisposition;
    if (collect && name.length > 0 && !disp.startsWith("inline") && !pureInlineImage) {
      addAttachment(name, type, estimateBytes(part));
    }

    for (const child of asArray(part.parts)) visit(child, allowBody, collect);
  };

  visit(full, true, true);

  for (const info of attachmentInfos) {
    const name = trimHeader(info.name);
    const type = baseContentType(info.contentType);
    const cid = normalizeCid(info.contentId);
    const partName = trimHeader(info.partName);
    if (cid.length > 0) {
      const supplied = opts.attachmentDataUrls?.[cid]
        ?? (partName.length > 0 ? opts.attachmentDataUrls?.[partName] : undefined);
      if (supplied !== undefined && cidMap[cid] === undefined) cidMap[cid] = supplied;
      if (type.startsWith("image/")) continue;
    }
    const size = typeof info.size === "number" && Number.isFinite(info.size) ? info.size : 0;
    addAttachment(name, type, size);
  }

  const inlineHtml: string[] = [];
  const inlineText: string[] = [];
  for (const entry of inlineTextParts) {
    const content = typeof entry.content === "string" ? entry.content : "";
    if (content.trim() === "") continue;
    const type = baseContentType(entry.contentType);
    const kind = type === "" ? (content.trim().startsWith("<") ? "text/html" : "text/plain") : type;
    if (kind === "text/html") inlineHtml.push(content);
    else if (kind === "text/plain") inlineText.push(content);
  }

  const htmlBody = chooseBody(htmlParts.join("\n"), inlineHtml.join("\n"));
  const textBody = chooseBody(textParts.join("\n"), inlineText.join("\n"));

  const references = parseReferenceIds(headerRaw(full?.headers, "references"));
  const inReplyToRaw = headerRaw(full?.headers, "in-reply-to");
  const messageIdRaw = headerRaw(full?.headers, "message-id");
  const listUnsubscribeRaw = headerRaw(full?.headers, "list-unsubscribe");
  const autoSubmittedRaw = headerRaw(full?.headers, "auto-submitted");
  const threadRootRaw = [references[0], inReplyToRaw, messageIdRaw]
    .find((value) => value !== undefined && value.trim().length > 0) ?? "";
  const threadRootKey = normalizeHeaderId(threadRootRaw);
  let ingestionStatus: IngestionStatus = "ok";
  if (opts.fetchFailed === true) ingestionStatus = "partial_error";
  else if ((decryptionFailed || hasEncryptedContainer) && htmlBody.trim() === "" && textBody.trim() === "") {
    ingestionStatus = "encrypted";
  } else if (full == null && inlineHtml.length === 0 && inlineText.length === 0) {
    ingestionStatus = "partial_error";
  }

  return {
    htmlBody,
    textBody,
    inlineImageCount,
    largeImages,
    attachments,
    calendarEvent,
    forwardedMessages,
    cidMap,
    ingestionStatus,
    bodySchemaVersion: 2,
    inReplyTo: inReplyToRaw.trim().length > 0 ? inReplyToRaw.trim() : undefined,
    references: references.length > 0 ? references : undefined,
    listUnsubscribe: listUnsubscribeRaw.trim().length > 0,
    autoSubmitted: autoSubmittedRaw.trim().length > 0 && autoSubmittedRaw.trim().toLowerCase() !== "no",
    threadRootKey: threadRootKey.length > 0 ? threadRootKey : undefined,
  };
}


function parseReferenceIds(raw: string): string[] {
  if (raw.trim().length === 0) return [];
  return raw.split(/\s+/).map((token) => token.trim()).filter((token) => token.length > 0);
}

function normalizeHeaderId(raw: string): string {
  return raw.trim().replace(/^</, "").replace(/>$/, "").trim().toLowerCase();
}