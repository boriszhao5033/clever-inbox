import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight, Lock } from "lucide-react";
import { sanitizeEmailTags, uiT, type ExtractedItem, type LocaleCode, type Rule, type RulePriority, type StoredEmail } from "../../index";
import { engine, queries, store, updateGlobalPreferences } from "../services/runtime";
import { memoryActions } from "../state/memoryStore";
import { applyEmailLockedModification, releaseEmailLockedModification, useManualOverrides, type EmailManualOverride } from "../state/manualOverrideStore";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";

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
  memoryActions.upsertNote({ title: text, content: text, scope: "global", pinned: false });
}

export interface ManualOverrideDrawerProps {
  email: StoredEmail;
  item: ExtractedItem | undefined;
  rules: readonly Rule[];
  locale: LocaleCode;
}

const INPUT_CLASS = "ci-input";
const LABEL_CLASS = "text-[11px] text-[var(--ci-text-muted)]";
const BUTTON_CLASS = "ci-btn ci-btn-xs";
const PRIMARY_CLASS = "ci-btn ci-btn-primary ci-btn-sm";
const LOCK_BADGE = "ci-badge-warn px-1.5 py-0.5 text-[10px]";

export function ManualOverrideDrawer({ email, item, rules, locale }: ManualOverrideDrawerProps) {
  const overrides = useManualOverrides();
  const existing = overrides[email.id];
  const initialRule = rules.find((rule) => rule.id === (existing?.ruleId ?? item?.ruleId ?? null));
  const [expanded, setExpanded] = useState(false);
  const [ruleId, setRuleId] = useState<string | null>(existing?.ruleId ?? item?.ruleId ?? null);
  const [extraTags, setExtraTags] = useState((existing?.extraTags ?? []).join(", "));
  const [priority, setPriority] = useState<RulePriority>(existing?.priority ?? initialRule?.priority ?? "medium");
  const [title, setTitle] = useState(existing?.title ?? item?.title ?? email.subject);
  const [summary, setSummary] = useState(existing?.summary ?? item?.summary ?? "");
  const [rows, setRows] = useState<FieldRow[]>(() => buildRows(initialRule, item, existing));
  const [ignored, setIgnored] = useState(email.isIgnored);
  const [locked, setLocked] = useState(existing?.user_locked === true || item?.ext["user_locked"] === true);

  useEffect(() => {
    setRows(buildRows(rules.find((rule) => rule.id === ruleId), item, existing));
  }, [ruleId]);

  useEffect(() => {
    const rule = rules.find((entry) => entry.id === (existing?.ruleId ?? item?.ruleId ?? null));
    setRuleId(existing?.ruleId ?? item?.ruleId ?? null);
    setExtraTags((existing?.extraTags ?? []).join(", "));
    setPriority(existing?.priority ?? rule?.priority ?? "medium");
    setTitle(existing?.title ?? item?.title ?? email.subject);
    setSummary(existing?.summary ?? item?.summary ?? "");
    setRows(buildRows(rule, item, existing));
    setIgnored(email.isIgnored);
    setLocked(existing?.user_locked === true || item?.ext["user_locked"] === true);
  }, [email.id, email.isIgnored, existing, item]);

  async function toggleIgnore(next: boolean): Promise<void> {
    setIgnored(next);
    try {
      await engine.setIgnored({ emailIds: [email.id] }, next);
      await forceRefreshWorkspace();
    } catch {
      setIgnored(!next);
    }
  }

  async function sendFeedback(kind: "positive" | "negative"): Promise<void> {
    const pattern = senderPattern(email.sender);
    const config = await queries.getConfig();
    const current = kind === "positive" ? config.global.positive_feedback : config.global.negative_feedback;
    const next = current.includes(pattern) ? current : [...current, pattern];
    await updateGlobalPreferences(kind === "positive" ? { positive_feedback: next } : { negative_feedback: next });
    appendMemory(`${kind === "positive" ? "Prioritize" : "Less like"}: ${pattern}`);
    await forceRefreshWorkspace();
  }

  async function save(): Promise<void> {
    const score = priority === "high" ? 9 : priority === "medium" ? 6 : 3;
    await applyEmailLockedModification(store, email.id, {
      ruleId,
      extraTags: sanitizeEmailTags(extraTags, { reservedKeys: ruleId === null ? [] : [ruleId] }),
      priority,
      importanceScore: score,
      title: title.trim(),
      summary: summary.trim(),
      fields: rowsToFields(rows),
    });
    setLocked(true);
    await forceRefreshWorkspace();
  }

  async function unlock(): Promise<void> {
    await releaseEmailLockedModification(store, email.id);
    setLocked(false);
    await forceRefreshWorkspace();
  }

  const badge = locked ? <span className={LOCK_BADGE}>{uiT(locale, "inbox.lockedBadge")}</span> : null;
  if (!expanded) {
    return (
      <section className="ci-card">
        <button type="button" onClick={() => setExpanded(true)} className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs text-[var(--ci-text-secondary)]">
          <span className="flex items-center gap-1"><ChevronRight size={12} />{uiT(locale, "override.title")}</span>
          {badge}
        </button>
      </section>
    );
  }

  return (
    <section className="ci-card">
      <button type="button" onClick={() => setExpanded(false)} className="flex w-full items-center justify-between gap-2 px-2 py-1.5 text-left text-xs font-medium text-[var(--ci-text-primary)]">
        <span className="flex items-center gap-1"><ChevronDown size={12} />{uiT(locale, "override.title")}</span>
        {badge}
      </button>
      <div className="space-y-2 border-t border-[var(--ci-border-default)] p-2 dark:border-[var(--ci-border-default)]">
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className={LABEL_CLASS}>{uiT(locale, "override.category")}</span>
            <select value={ruleId ?? ""} onChange={(event) => setRuleId(event.target.value === "" ? null : event.target.value)} className={INPUT_CLASS}>
              <option value="">{uiT(locale, "inbox.unmatched")}</option>
              {rules.map((rule) => <option key={rule.id} value={rule.id}>{rule.name}</option>)}
            </select>
          </label>
          <label className="space-y-1">
            <span className={LABEL_CLASS}>{uiT(locale, "override.priority")}</span>
            <select value={priority} onChange={(event) => setPriority(event.target.value as RulePriority)} className={INPUT_CLASS}>
              <option value="high">{uiT(locale, "override.priorityHigh")}</option>
              <option value="medium">{uiT(locale, "override.priorityMedium")}</option>
              <option value="low">{uiT(locale, "override.priorityLow")}</option>
            </select>
          </label>
        </div>
        <label className="block space-y-1">
          <span className={LABEL_CLASS}>{uiT(locale, "override.extraTags")}</span>
          <input value={extraTags} onChange={(event) => setExtraTags(event.target.value)} placeholder={uiT(locale, "override.extraTagsPlaceholder")} className={INPUT_CLASS} />
        </label>
        <label className="flex items-center gap-1 text-[11px] text-[var(--ci-text-secondary)]">
          <input type="checkbox" checked={ignored} onChange={(event) => void toggleIgnore(event.target.checked)} />
          {uiT(locale, "detail.ignoreMail")}
        </label>
        <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={uiT(locale, "override.itemTitle")} className={INPUT_CLASS} />
        <textarea value={summary} onChange={(event) => setSummary(event.target.value)} placeholder={uiT(locale, "override.itemSummary")} rows={2} className={INPUT_CLASS} />
        <div className="space-y-1">
          {rows.map((row, index) => (
            <div key={index} className="flex items-center gap-1">
              <input value={row.key} onChange={(event) => setRows((current) => current.map((entry, at) => at === index ? { ...entry, key: event.target.value } : entry))} placeholder={uiT(locale, "override.fieldKeyPlaceholder")} className={INPUT_CLASS} />
              <input value={row.value} onChange={(event) => setRows((current) => current.map((entry, at) => at === index ? { ...entry, value: event.target.value } : entry))} placeholder={uiT(locale, "override.fieldValuePlaceholder")} className={INPUT_CLASS} />
              <button type="button" onClick={() => setRows((current) => current.filter((_entry, at) => at !== index))} className={BUTTON_CLASS}>×</button>
            </div>
          ))}
          <button type="button" onClick={() => setRows((current) => [...current, { key: "", value: "" }])} className={BUTTON_CLASS}>{uiT(locale, "override.addField")}</button>
        </div>
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => void sendFeedback("positive")} className={BUTTON_CLASS}>{uiT(locale, "override.prioritizeSender")}</button>
          <button type="button" onClick={() => void sendFeedback("negative")} className={BUTTON_CLASS}>{uiT(locale, "override.muteSender")}</button>
        </div>
        {locked ? <p className="flex items-center gap-1 text-[11px] text-[var(--ci-warn-text)] "><Lock size={11} />{uiT(locale, "override.lockedHint")}</p> : null}
        <div className="flex flex-wrap items-center gap-1">
          <button type="button" onClick={() => void save()} className={PRIMARY_CLASS}>{uiT(locale, "override.saveLock")}</button>
          <button type="button" onClick={() => void unlock()} className={BUTTON_CLASS}>{uiT(locale, "override.unlock")}</button>
        </div>
      </div>
    </section>
  );
}