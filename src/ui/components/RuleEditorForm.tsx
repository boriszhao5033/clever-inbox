import { useState, type FormEvent } from "react";
import {
  uiT,
  type CustomField,
  type CustomFieldType,
  type DisplayMode,
  type LocaleCode,
  type Rule,
  type RulePriority,
} from "../../index";
import { engine, formatCoreError, queries } from "../services/runtime";
import { safeColor, slugifyKey, SWATCHES } from "./ruleFormHelpers";

export interface RuleEditorFormProps {
  locale: LocaleCode;
  rule: Rule | null;
  onClose: () => void;
}

interface FieldRow {
  key: string;
  label: string;
  type: CustomFieldType;
  required: boolean;
  exact_verify: boolean;
  hint: string;
  manualKey: boolean;
}

const INPUT_CLASS =
  "w-full rounded-sm border border-neutral-200 bg-white px-1.5 py-1 text-xs text-neutral-900 dark:border-neutral-800 dark:bg-neutral-950 dark:text-neutral-100";
const LABEL_CLASS = "text-[11px] text-neutral-500 dark:text-neutral-400";
const BUTTON_CLASS =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY_CLASS =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const FIELD_TYPES = ["string", "datetime", "number", "url", "boolean"] as const;

function toRow(field: CustomField): FieldRow {
  return { ...field, manualKey: true };
}

function emptyRow(): FieldRow {
  return { key: "", label: "", type: "string", required: false, exact_verify: true, hint: "", manualKey: false };
}

export function RuleEditorForm({ locale, rule, onClose }: RuleEditorFormProps) {
  const [name, setName] = useState(rule?.name ?? "");
  const [color, setColor] = useState(safeColor(rule?.color));
  const [priority, setPriority] = useState<RulePriority>(rule?.priority ?? "medium");
  const [displayMode, setDisplayMode] = useState<DisplayMode>(rule?.display_mode ?? "table_row");
  const [overrideSpam, setOverrideSpam] = useState(rule?.override_spam ?? false);
  const [matchHint, setMatchHint] = useState(rule?.match_hint ?? "");
  const [fields, setFields] = useState<FieldRow[]>(() => (rule?.custom_fields ?? []).map(toRow));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  function updateField(index: number, changes: Partial<FieldRow>): void {
    setFields((current) => current.map((row, at) => (at === index ? { ...row, ...changes } : row)));
  }

  function changeLabel(index: number, label: string): void {
    setFields((current) =>
      current.map((row, at) => {
        if (at !== index) return row;
        return { ...row, label, key: row.manualKey ? row.key : slugifyKey(label) };
      }),
    );
  }

  function changeType(index: number, type: CustomFieldType): void {
    const exact = type === "url" ? false : fields[index]?.exact_verify ?? true;
    updateField(index, { type, exact_verify: exact });
  }

  async function submit(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const custom_fields: CustomField[] = fields
        .filter((row) => row.label.trim().length > 0 || row.key.trim().length > 0)
        .map((row) => ({
          key: row.key.trim().length > 0 ? row.key.trim() : slugifyKey(row.label),
          label: row.label.trim().length > 0 ? row.label.trim() : row.key.trim(),
          type: row.type,
          required: row.required,
          exact_verify: row.type === "url" ? false : row.exact_verify,
          hint: row.hint.trim(),
        }));
      const base = {
        name: name.trim(),
        color: safeColor(color),
        priority,
        display_mode: displayMode,
        override_spam: overrideSpam,
        match_hint: matchHint.trim(),
        custom_fields,
      };
      const patch = rule === null
        ? {
            patch_version: 1 as const,
            summary: `Create category rule ${base.name}`,
            operations: [{ op: "add_rule" as const, rule: { id: `rule_${Date.now().toString(36)}`, enabled: true, ...base } }],
          }
        : {
            patch_version: 1 as const,
            summary: `Update category rule ${base.name}`,
            operations: [{ op: "update_rule" as const, rule_id: rule.id, changes: base }],
          };
      await queries.previewPatch(patch);
      await engine.applyPatch(patch);
      onClose();
    } catch (err) {
      setError(formatCoreError(err, locale));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(event) => void submit(event)} className="mt-2 border border-neutral-200 p-3 dark:border-neutral-800">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="space-y-1">
          <span className={LABEL_CLASS}>{uiT(locale, "rules.ruleName")}</span>
          <input value={name} onChange={(event) => setName(event.target.value)} className={INPUT_CLASS} />
        </label>
        <div className="space-y-1">
          <span className={LABEL_CLASS}>{uiT(locale, "rules.ruleColor")}</span>
          <div className="flex flex-wrap items-center gap-1">
            <input type="color" value={safeColor(color)} onChange={(event) => setColor(event.target.value)} aria-label={uiT(locale, "rules.ruleColor")} className="h-6 w-8 rounded-sm border border-neutral-300 dark:border-neutral-700" />
            {SWATCHES.map((swatch) => (
              <button
                key={swatch}
                type="button"
                aria-label={swatch}
                title={swatch}
                onClick={() => setColor(swatch)}
                className={`h-5 w-5 rounded-sm border ${color.toLowerCase() === swatch.toLowerCase() ? "border-neutral-900 dark:border-neutral-100" : "border-neutral-300 dark:border-neutral-700"}`}
                style={{ backgroundColor: swatch }}
              />
            ))}
          </div>
        </div>
        <label className="space-y-1">
          <span className={LABEL_CLASS}>{uiT(locale, "override.priority")}</span>
          <select value={priority} onChange={(event) => setPriority(event.target.value as RulePriority)} className={INPUT_CLASS}>
            <option value="high">{uiT(locale, "override.priorityHigh")}</option>
            <option value="medium">{uiT(locale, "override.priorityMedium")}</option>
            <option value="low">{uiT(locale, "override.priorityLow")}</option>
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL_CLASS}>{uiT(locale, "rules.displayMode")}</span>
          <select value={displayMode} onChange={(event) => setDisplayMode(event.target.value as DisplayMode)} className={INPUT_CLASS}>
            <option value="alert_card">{uiT(locale, "rules.modeAlert")}</option>
            <option value="table_row">{uiT(locale, "rules.modeTable")}</option>
            <option value="compact_list">{uiT(locale, "rules.modeCompact")}</option>
          </select>
        </label>
      </div>
      <label className="mt-2 flex items-center gap-1 text-[11px] text-neutral-600 dark:text-neutral-300">
        <input type="checkbox" checked={overrideSpam} onChange={(event) => setOverrideSpam(event.target.checked)} />
        {uiT(locale, "rules.overrideSpam")}
      </label>
      <label className="mt-2 block space-y-1">
        <span className={LABEL_CLASS}>{uiT(locale, "rules.matchHint")}</span>
        <textarea value={matchHint} onChange={(event) => setMatchHint(event.target.value)} rows={2} placeholder={uiT(locale, "rules.matchHintPlaceholder")} className={INPUT_CLASS} />
      </label>
      <div className="mt-3 space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-neutral-600 dark:text-neutral-300">{uiT(locale, "rules.fieldsHeading")}</span>
          <button type="button" onClick={() => setFields((current) => [...current, emptyRow()])} className={BUTTON_CLASS}>{uiT(locale, "rules.addCustomField")}</button>
        </div>
        {fields.map((row, index) => (
          <div key={index} className="border border-neutral-200 p-2 dark:border-neutral-800">
            <div className="flex items-center gap-1">
              <input value={row.label} onChange={(event) => changeLabel(index, event.target.value)} placeholder={uiT(locale, "rules.fieldLabel")} className={INPUT_CLASS} />
              <span className="shrink-0 text-[10px] text-neutral-500 dark:text-neutral-400">{row.key.length > 0 ? row.key : "-"}</span>
              <button type="button" onClick={() => setFields((current) => current.filter((_row, at) => at !== index))} className={BUTTON_CLASS}>×</button>
            </div>
            <div className="mt-1 grid grid-cols-2 gap-1">
              <select value={row.type} onChange={(event) => changeType(index, event.target.value as CustomFieldType)} className={INPUT_CLASS}>
                {FIELD_TYPES.map((type) => <option key={type} value={type}>{type}</option>)}
              </select>
              <input value={row.hint} onChange={(event) => updateField(index, { hint: event.target.value })} placeholder={uiT(locale, "rules.fieldHint")} className={INPUT_CLASS} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-3 text-[11px] text-neutral-600 dark:text-neutral-300">
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={row.required} onChange={(event) => updateField(index, { required: event.target.checked })} />
                {uiT(locale, "rules.fieldRequired")}
              </label>
              <label className="flex items-center gap-1">
                <input type="checkbox" checked={row.type === "url" ? false : row.exact_verify} disabled={row.type === "url"} onChange={(event) => updateField(index, { exact_verify: event.target.checked })} />
                {uiT(locale, "rules.fieldVerify")}
              </label>
            </div>
            {row.type === "url" ? <p className="mt-1 text-[10px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "rules.fieldUrlVerifyNote")}</p> : null}
          </div>
        ))}
      </div>
      {error === null ? null : <p className="mt-2 text-[11px] text-red-600 dark:text-red-400">{error}</p>}
      <div className="mt-3 flex flex-wrap gap-1">
        <button type="submit" disabled={busy} className={PRIMARY_CLASS}>{uiT(locale, "rules.saveRule")}</button>
        <button type="button" onClick={onClose} className={BUTTON_CLASS}>{uiT(locale, "rules.cancelEdit")}</button>
      </div>
    </form>
  );
}
