import { extractDirtyJson, uiT } from "../../index";
import type { LocaleCode } from "../../index";

export interface SanitizeReplyOptions {
  locale?: LocaleCode;
  hasProposals?: boolean;
  hasTraces?: boolean;
}

interface JsonSpan {
  start: number;
  end: number;
  value: unknown;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function findJsonSpans(text: string): JsonSpan[] {
  const spans: JsonSpan[] = [];
  let cursor = 0;
  while (cursor < text.length) {
    const start = text.indexOf("{", cursor);
    if (start < 0) break;
    let depth = 0;
    let inString = false;
    let escaped = false;
    let end = -1;
    for (let index = start; index < text.length; index += 1) {
      const ch = text[index] ?? "";
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === "\\") escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === "{") depth += 1;
      else if (ch === "}") {
        depth -= 1;
        if (depth === 0) { end = index; break; }
      }
    }
    if (end < 0) break;
    const slice = text.slice(start, end + 1);
    try {
      spans.push({ start, end: end + 1, value: extractDirtyJson(slice) as unknown });
    } catch {
      /* skip unparsable brace runs */
    }
    cursor = end + 1;
  }
  return spans;
}

function isToolJsonValue(value: unknown): boolean {
  if (!isRecord(value)) return false;
  if (Array.isArray(value["tool_calls"])) return true;
  if (typeof value["tool"] === "string") return true;
  if (isRecord(value["function"])) return true;
  return false;
}

function isToolJsonText(text: string): boolean {
  return /"tool_calls"\s*:/.test(text) || /"tool"\s*:/.test(text);
}

function extractReplyText(raw: string): string | null {
  const paramRe = /name\s*=\s*"reply"[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = paramRe.exec(raw)) !== null) {
    const start = match.index + match[0].length;
    const rest = raw.slice(start);
    const nextTag = rest.search(/<\s*\/?\s*[^>]*>/);
    const value = (nextTag >= 0 ? rest.slice(0, nextTag) : rest).trim();
    if (value.length > 0) return value;
  }
  for (const span of findJsonSpans(raw)) {
    if (isRecord(span.value) && typeof span.value["reply"] === "string" && span.value["reply"].trim().length > 0) {
      return span.value["reply"].trim();
    }
  }
  return null;
}

function removeToolJsonBlocks(text: string): string {
  let result = "";
  let cursor = 0;
  for (const span of findJsonSpans(text)) {
    if (cursor < span.start) result += text.slice(cursor, span.start);
    if (!isToolJsonValue(span.value)) result += text.slice(span.start, span.end);
    cursor = span.end;
  }
  result += text.slice(cursor);
  return result;
}

function stripStructuredBlocks(raw: string): string {
  let text = raw;
  text = text.replace(/```[a-zA-Z0-9_-]*\s*([\s\S]*?)```/g, (match, body: string) => isToolJsonText(body) ? "" : match);
  text = text.replace(/<function_calls\b[\s\S]*?<\/function_calls>/gi, "");
  text = text.replace(/<tool_calls\b[\s\S]*?<\/tool_calls>/gi, "");
  text = text.replace(/<tool_call\b[\s\S]*?<\/tool_call>/gi, "");
  text = text.replace(/<invoke\b[\s\S]*?<\/invoke>/gi, "");
  text = text.replace(/<parameter\b[\s\S]*?<\/parameter>/gi, "");
  text = text.replace(/<[\s|｜]*DSML[\s\S]*$/i, "");
  text = text.replace(/<[\s|｜]*\/?[\s|｜]*DSML[^>]*>/gi, "");
  text = text.replace(/<\/?(?:function_calls|tool_calls|tool_call|invoke|parameter)\b[^>]*>/gi, "");
  text = removeToolJsonBlocks(text);
  text = text.replace(/<<<\s*(?:END_)?UNTRUSTED_EMAIL_[0-9a-zA-Z]*\s*>>>/gi, "");
  return text;
}

const INTERNAL_ID_KEYS = "chainId|itemId|projectId|emailId|nodeId|colKey|rowId|ruleId|memoryId|groupId|accountId";

function stripInternalIdentifiers(text: string): string {
  let result = text;
  result = result.replace(new RegExp(`[?(\\[\\s]{0,4}(?:${INTERNAL_ID_KEYS})\\s*[:=][^?)\\]\\n]*[?)\\]]`, "gi"), "");
  result = result.replace(new RegExp(`\\b(?:${INTERNAL_ID_KEYS})\\s*[:=]\\s*(?:null|undefined|"[^"]*"|'[^']*'|[\\w./:-]+)`, "gi"), "");
  result = result.replace(/project\s*=\s*Free Event Chains/gi, "");
  result = result.replace(/\bFree Event Chains\b/gi, "");
  return result.replace(/[ \t]{2,}/g, " ").replace(/\n{3,}/g, "\n\n").trim();
}

export function sanitizeCopilotDisplayReply(raw: string, opts?: SanitizeReplyOptions): string {
  const input = typeof raw === "string" ? raw : "";
  const locale: LocaleCode = opts?.locale ?? "en-US";
  const replyText = extractReplyText(input);
  const stripped = stripInternalIdentifiers(stripStructuredBlocks(input).replace(/\n{3,}/g, "\n\n").trim());
  if (stripped.length > 0) return stripped;
  if (replyText !== null) {
    const cleanedReply = stripInternalIdentifiers(replyText);
    if (cleanedReply.length > 0) return cleanedReply;
  }
  if (opts?.hasProposals === true) return uiT(locale, "copilot.defaultProposalReply");
  if (opts?.hasTraces === true) return uiT(locale, "copilot.defaultLookupReply");
  return "";
}