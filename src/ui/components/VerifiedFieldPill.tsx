import { useState } from "react";
import { Check, Copy, TriangleAlert } from "lucide-react";
import { t, type LocaleCode, type VerifyStatus } from "../../index";

export interface VerifiedFieldPillProps {
  fieldKey: string;
  label: string;
  value: unknown;
  status?: VerifyStatus;
  locale: LocaleCode;
}

function valueText(value: unknown): string {
  if (typeof value === "string") return value;
  if (value === null || value === undefined) return "";
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  try {
    return JSON.stringify(value) ?? "";
  } catch {
    return "";
  }
}

function toneClass(status: VerifyStatus | undefined): string {
  if (status === "verified") return "border-emerald-600/60 text-emerald-800 dark:text-emerald-300";
  if (status === "mismatch") return "border-red-600/70 text-red-700 dark:text-red-300";
  return "border-neutral-200 text-neutral-700 dark:border-neutral-800 dark:text-neutral-300";
}

const COPY_CLASS = "shrink-0 border border-neutral-200 p-0.5 text-neutral-500 hover:bg-[var(--ci-bg-hover)] dark:border-neutral-800 dark:text-neutral-400 dark:hover:bg-neutral-900";

export function VerifiedFieldPill({ fieldKey, label, value, status, locale }: VerifiedFieldPillProps) {
  const [copied, setCopied] = useState(false);
  const text = valueText(value);
  const isLink = /^https?:\/\//i.test(text);
  async function copyValue(): Promise<void> {
    try {
      if (typeof navigator === "undefined" || navigator.clipboard === undefined) return;
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      return;
    }
  }
  return (
    <span
      data-field={fieldKey}
      title={`${label} (${fieldKey})`}
      className={`inline-flex max-w-full items-center gap-1 rounded-sm border px-1.5 py-0.5 text-[11px] ${toneClass(status)}`}
    >
      {status === "verified" ? <Check size={11} className="shrink-0" /> : null}
      {status === "mismatch" ? <TriangleAlert size={11} className="shrink-0" /> : null}
      <span className="shrink-0 font-medium">{label}</span>
      {isLink ? (
        <a href={text} target="_blank" rel="noopener noreferrer" className="max-w-[220px] truncate underline decoration-neutral-400 underline-offset-2">
          {text}
        </a>
      ) : (
        <span className="max-w-[220px] truncate">{text.length > 0 ? text : "—"}</span>
      )}
      {status === "mismatch" ? <span className="shrink-0 border border-red-600/70 px-1 text-[10px] uppercase tracking-wide">{t(locale, "verify.mismatch")}</span> : null}
      {text.length > 0 ? (
        <button type="button" onClick={() => void copyValue()} aria-label={label} title={label} className={COPY_CLASS}>
          {copied ? <Check size={10} /> : <Copy size={10} />}
        </button>
      ) : null}
    </span>
  );
}