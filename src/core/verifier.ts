import type { CustomField } from "../types/config";
import type { VerifyStatus } from "../types/email";

export function normalizeForVerify(text: string): string {
  return text.toLowerCase().replace(/[\s\-_\u2010-\u2015\u2212]+/g, "");
}

export function verifyFieldValue(value: unknown, rawPlainText: string): VerifyStatus {
  if (value === null || value === undefined) return "skipped";
  let strValue: string;
  if (typeof value === "string") {
    strValue = value;
  } else if (typeof value === "number" || typeof value === "boolean") {
    strValue = String(value);
  } else {
    return "mismatch";
  }
  const normVal = normalizeForVerify(strValue);
  if (normVal.length === 0) return "skipped";
  const normRaw = normalizeForVerify(rawPlainText);
  return normRaw.includes(normVal) ? "verified" : "mismatch";
}

export function verifyFields(
  fields: Record<string, unknown>,
  customFields: readonly CustomField[],
  rawPlainText: string,
): Record<string, VerifyStatus> {
  const verifyMap: Record<string, VerifyStatus> = {};
  for (const fieldDef of customFields) {
    if (!fieldDef.exact_verify) {
      verifyMap[fieldDef.key] = "skipped";
      continue;
    }
    const val = fields[fieldDef.key];
    if (val === null || val === undefined || (typeof val === "string" && val.trim() === "")) {
      verifyMap[fieldDef.key] = fieldDef.required ? "mismatch" : "skipped";
      continue;
    }
    verifyMap[fieldDef.key] = verifyFieldValue(val, rawPlainText);
  }
  return verifyMap;
}

export function restoreUrlToken(
  input: string | null | undefined,
  linkMap: Readonly<Record<string, string>>,
): string | null {
  if (!input || input.trim().length === 0) return null;
  const trimmed = input.trim();
  const exact =
    /^\[[^\]]*\]\(\s*\[?(LINK_\d+)\]?\s*\)$/.exec(trimmed) ??
    /^\[(LINK_\d+)\]$/.exec(trimmed) ??
    /^(LINK_\d+)$/.exec(trimmed);
  if (exact) {
    const key = exact[1] ?? "";
    return linkMap[key] ?? null;
  }
  const tokens = trimmed.match(/LINK_\d+/g);
  if (tokens) {
    for (const token of tokens) {
      if (linkMap[token] === undefined) return null;
    }
    return trimmed.replace(/LINK_\d+/g, (token: string) => linkMap[token] ?? "");
  }
  const lower = trimmed.toLowerCase();
  if (lower.startsWith("http://") || lower.startsWith("https://") || lower.startsWith("mailto:")) {
    return trimmed;
  }
  return null;
}

export function restoreLinksInText(
  text: string,
  linkMap: Readonly<Record<string, string>>,
): string {
  const withLinks = text.replace(
    /\[([^\]]*)\]\(\s*\[?(LINK_\d+)\]?\s*\)/g,
    (_match: string, label: string, key: string) => {
      const url = linkMap[key];
      return url === undefined ? label : `[${label}](${url})`;
    },
  );
  const replaced = withLinks.replace(
    /\[?(LINK_\d+)\]?/g,
    (_match: string, key: string) => linkMap[key] ?? "",
  );
  return replaced.replace(/[ \t]{2,}/g, " ").replace(/\s+([.,!?;:])/g, "$1").trim();
}

export interface VerifyAndRestoreInput {
  summary: string;
  actionUrl?: string | null;
  fields: Record<string, unknown>;
  customFields: readonly CustomField[];
  rawPlainText: string;
  linkMap: Readonly<Record<string, string>>;
}

export interface VerifyAndRestoreResult {
  summary: string;
  actionUrl: string | null;
  fields: Record<string, unknown>;
  verifyMap: Record<string, VerifyStatus>;
}

export function verifyAndRestoreExtraction(input: VerifyAndRestoreInput): VerifyAndRestoreResult {
  const summary = restoreLinksInText(input.summary, input.linkMap);
  const actionUrl = restoreUrlToken(input.actionUrl, input.linkMap);
  const defs = new Map<string, CustomField>();
  for (const def of input.customFields) defs.set(def.key, def);
  const restoredFields: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(input.fields)) {
    if (typeof value === "string") {
      const def = defs.get(key);
      if (def?.type === "url" || /^\[?LINK_\d+\]?$/.test(value.trim())) {
        restoredFields[key] = restoreUrlToken(value, input.linkMap);
      } else {
        restoredFields[key] = restoreLinksInText(value, input.linkMap);
      }
    } else {
      restoredFields[key] = value;
    }
  }
  const verifyMap = verifyFields(restoredFields, input.customFields, input.rawPlainText);
  return { summary, actionUrl, fields: restoredFields, verifyMap };
}