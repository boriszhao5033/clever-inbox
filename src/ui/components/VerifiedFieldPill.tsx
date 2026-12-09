import { useEffect, useRef, useState } from "react";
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
  if (status === "verified") return "border-[var(--ci-success-border)]/60 text-[var(--ci-success-text)] ";
  if (status === "mismatch") return "border-[var(--ci-danger-border)]/70 text-[var(--ci-danger-text)] ";
  return "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]";
}

const COPY_CLASS = "shrink-0 border border-[var(--ci-border-default)] p-0.5 text-[var(--ci-text-muted)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)] ";

export function VerifiedFieldPill({ fieldKey, label, value, status, locale }: VerifiedFieldPillProps) {
  const [copied, setCopied] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const text = valueText(value);
  useEffect(() => () => {
    if (timerRef.current !== null) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  }, []);
  const isLink = /^https?:\/\//i.test(text);
  async function copyValue(): Promise<void> {
    try {
      if (typeof navigator === "undefined" || navigator.clipboard === undefined) return;
      await navigator.clipboard.writeText(text);
      setCopied(true);
      if (timerRef.current !== null) clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => {
        setCopied(false);
        timerRef.current = null;
      }, 1200);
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
      {status === "mismatch" ? <span className="shrink-0 border border-[var(--ci-danger-border)]/70 px-1 text-[10px] uppercase tracking-wide">{t(locale, "verify.mismatch")}</span> : null}
      {text.length > 0 ? (
        <button type="button" onClick={() => void copyValue()} aria-label={label} title={label} className={COPY_CLASS}>
          {copied ? <Check size={10} /> : <Copy size={10} />}
        </button>
      ) : null}
    </span>
  );
}