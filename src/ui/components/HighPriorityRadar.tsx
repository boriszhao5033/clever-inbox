import { useState } from "react";
import { Check, Copy } from "lucide-react";
import { uiT, type ExtractedItem, type LocaleCode, type Rule, type StoredEmail } from "../../index";

export interface HighPriorityRadarProps {
  emails: readonly StoredEmail[];
  effectiveItems: readonly ExtractedItem[];
  rules: readonly Rule[];
  locale: LocaleCode;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
}

const CODE_KEYS = ["otp_or_ref", "assignment_code", "reference", "query_code"] as const;
const DUE_KEYS = ["due_date", "deadline"] as const;
const BUTTON_CLASS =
  "rounded-sm border border-[var(--ci-border-default)] px-1.5 py-0.5 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";

function textOf(value: unknown): string {
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  return "";
}

function codeFor(email: StoredEmail, item: ExtractedItem): string {
  const otp = textOf(email.otpCode);
  if (otp.length > 0) return otp;
  for (const key of CODE_KEYS) {
    const value = textOf(item.fields[key]);
    if (value.length > 0 && item.verifyMap[key] === "verified") return value;
  }
  return "";
}

function dueFor(item: ExtractedItem): string {
  const direct = textOf(item.deadline);
  if (direct.length > 0) return direct;
  for (const key of DUE_KEYS) {
    const value = textOf(item.fields[key]);
    if (value.length > 0) return value;
  }
  return "";
}

function rank(entry: RadarEntry): number {
  return (entry.otp ? 4 : 0) + (entry.code.length > 0 ? 2 : 0) + (entry.due.length > 0 ? 1 : 0);
}

interface RadarEntry {
  item: ExtractedItem;
  email: StoredEmail;
  otp: boolean;
  code: string;
  due: string;
}

interface RadarCardProps extends RadarEntry {
  locale: LocaleCode;
  onSelectEmail: (emailId: string) => void;
  onOpenClient: (email: StoredEmail) => void;
}

function RadarCard({ item, email, otp, code, due, locale, onSelectEmail, onOpenClient }: RadarCardProps) {
  const [copied, setCopied] = useState(false);
  async function copy(): Promise<void> {
    const payload = code.length > 0 ? code : `${item.title}\n${item.summary}`.trim();
    try {
      if (typeof navigator === "undefined" || navigator.clipboard === undefined) return;
      await navigator.clipboard.writeText(payload);
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {
      return;
    }
  }
  const badge = otp ? uiT(locale, "radar.otpBadge") : uiT(locale, "radar.urgentBadge");
  return (
    <li className="flex flex-col gap-1 border border-[var(--ci-border-default)] px-2 py-1.5 dark:border-[var(--ci-border-default)]">
      <div className="flex items-center justify-between gap-1">
        <span className="border border-[var(--ci-border-default)] px-1 py-0.5 text-[10px] uppercase tracking-wide text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]">{badge}</span>
        {due.length > 0 ? (
          <span className="border border-[var(--ci-warn-border)] px-1 py-0.5 text-[10px] text-[var(--ci-warn-text)] ">{uiT(locale, "radar.due", { date: due })}</span>
        ) : null}
      </div>
      <button type="button" onClick={() => onSelectEmail(email.id)} className="truncate text-left text-xs font-medium text-[var(--ci-text-primary)] hover:underline dark:text-[var(--ci-text-primary)]">
        {item.title || email.subject}
      </button>
      <div className="flex flex-wrap items-center gap-1">
        {code.length > 0 ? (
          <button type="button" onClick={() => void copy()} className={`flex items-center gap-1 ${BUTTON_CLASS} font-mono`}>
            {copied ? <Check size={11} /> : <Copy size={11} />}
            {code}
          </button>
        ) : (
          <button type="button" onClick={() => void copy()} className={`flex items-center gap-1 ${BUTTON_CLASS}`}>
            {copied ? <Check size={11} /> : <Copy size={11} />}
            {copied ? uiT(locale, "radar.copied") : uiT(locale, "radar.copy")}
          </button>
        )}
        <button type="button" onClick={() => onOpenClient(email)} className={BUTTON_CLASS}>
          {uiT(locale, "inbox.openInClient")}
        </button>
        {code.length > 0 && copied ? <span className="text-[10px] text-[var(--ci-text-muted)]">{uiT(locale, "radar.copied")}</span> : null}
      </div>
    </li>
  );
}

export function HighPriorityRadar({ emails, effectiveItems, rules, locale, onSelectEmail, onOpenClient }: HighPriorityRadarProps) {
  const emailById = new Map(emails.map((email) => [email.id, email]));
  const highRuleIds = new Set(rules.filter((rule) => rule.priority === "high").map((rule) => rule.id));
  const entries: RadarEntry[] = [];
  for (const item of effectiveItems) {
    if (item.isIgnored) continue;
    const email = emailById.get(item.emailId);
    if (email === undefined || email.isIgnored) continue;
    const otp = email.specialType === "otp_fasttrack" || textOf(email.otpCode).length > 0;
    const code = codeFor(email, item);
    const due = dueFor(item);
    const urgent = item.importanceScore >= 8 || (item.ruleId !== null && highRuleIds.has(item.ruleId));
    if (!otp && !urgent && code.length === 0 && due.length === 0) continue;
    entries.push({ item, email, otp, code, due });
  }
  entries.sort((left, right) => rank(right) - rank(left));
  const visible = entries.slice(0, 6);

  return (
    <section className="border border-[var(--ci-border-default)]">
      <div className="border-b border-[var(--ci-border-default)] px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]">
        {uiT(locale, "radar.title")}
      </div>
      {visible.length === 0 ? (
        <p className="px-2 py-1.5 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "radar.empty")}</p>
      ) : (
        <ul className="grid grid-cols-1 gap-1 p-1 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((entry) => (
            <RadarCard
              key={`${entry.email.id}::${entry.item.id}`}
              {...entry}
              locale={locale}
              onSelectEmail={onSelectEmail}
              onOpenClient={onOpenClient}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
