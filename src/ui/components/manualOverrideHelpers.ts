import type { ExtractedItem, Rule } from "../../index";
import type { EmailManualOverride } from "../state/manualOverrideStore";

export interface FieldRow {
  key: string;
  value: string;
}

function toText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return "";
}

export function buildRows(
  rule: Rule | undefined,
  item: ExtractedItem | undefined,
  existing: EmailManualOverride | undefined,
): FieldRow[] {
  const values = new Map<string, string>();
  for (const field of rule?.custom_fields ?? []) values.set(field.key, "");
  for (const [key, value] of Object.entries(item?.fields ?? {})) values.set(key, toText(value));
  for (const [key, value] of Object.entries(existing?.fields ?? {})) values.set(key, value);
  return [...values.entries()].map(([key, value]) => ({ key, value }));
}

export function rowsToFields(rows: readonly FieldRow[]): Record<string, string> {
  const fields: Record<string, string> = {};
  for (const row of rows) {
    const key = row.key.trim();
    if (key.length > 0) fields[key] = row.value;
  }
  return fields;
}

export function senderPattern(sender: string): string {
  const match = /<([^<>]+)>/.exec(sender);
  return (match?.[1] ?? sender).trim();
}

export function appendMemory(text: string): void {
  try {
    if (typeof localStorage === "undefined") return;
    const raw = localStorage.getItem("ci.memories");
    if (raw === null) return;
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return;
    parsed.push({ text, createdAt: Date.now() });
    localStorage.setItem("ci.memories", JSON.stringify(parsed));
  } catch {
    return;
  }
}