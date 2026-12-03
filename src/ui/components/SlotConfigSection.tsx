import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode, type SlotName } from "../../index";
import { ALL_SLOTS } from "../services/keyFile";
import { queries, store } from "../services/runtime";

export interface SlotConfigSectionProps {
  locale: LocaleCode;
}

interface SlotDraft {
  keyId: string;
  model: string;
  usePrimarySlot: boolean;
}

type Notice = { slot: SlotName; kind: "saved" | "key" };

const inputClass =
  "w-full rounded-sm border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 disabled:cursor-not-allowed disabled:bg-neutral-100 disabled:text-neutral-400 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-100 dark:disabled:bg-neutral-900";
const labelClass = "text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400";
const saveClass =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-700 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300";
const smallButtonClass =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";

function blankDrafts(): Record<SlotName, SlotDraft> {
  const drafts = {} as Record<SlotName, SlotDraft>;
  for (const slot of ALL_SLOTS) drafts[slot] = { keyId: "", model: "", usePrimarySlot: false };
  return drafts;
}

export function SlotConfigSection({ locale }: SlotConfigSectionProps) {
  const keys = useLiveQuery(() => queries.listNamedKeys(), []);
  const masked = useLiveQuery(() => queries.listMaskedSlots(), []);
  const [drafts, setDrafts] = useState<Record<SlotName, SlotDraft>>(blankDrafts);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (masked === undefined) return;
    setDrafts((previous) => {
      const next = { ...previous };
      for (const slot of ALL_SLOTS) {
        const row = masked.find((item) => item.slot === slot);
        next[slot] = {
          keyId: row?.keyId ?? previous[slot].keyId,
          model: row?.model ?? previous[slot].model,
          usePrimarySlot: slot !== "tier1" && row?.usePrimarySlot === true,
        };
      }
      return next;
    });
  }, [masked]);

  const keyList = keys ?? [];
  const keyById = new Map(keyList.map((key) => [key.id, key] as const));
  const primaryKeyId = drafts.tier1.keyId;
  const reuseAll = ALL_SLOTS.filter((slot) => slot !== "tier1").every((slot) => drafts[slot].usePrimarySlot);

  function updateDraft(slot: SlotName, changes: Partial<SlotDraft>): void {
    setDrafts((previous) => ({ ...previous, [slot]: { ...previous[slot], ...changes } }));
  }

  function selectedKey(slot: SlotName): { hasApiKey: boolean; name: string } | undefined {
    const draft = drafts[slot];
    const keyId = slot !== "tier1" && draft.usePrimarySlot ? primaryKeyId : draft.keyId;
    const key = keyById.get(keyId);
    return key === undefined ? undefined : { hasApiKey: key.hasApiKey, name: key.name };
  }

  async function saveSlot(slot: SlotName): Promise<boolean> {
    const draft = drafts[slot];
    const reuse = slot !== "tier1" && draft.usePrimarySlot;
    const keyId = reuse ? primaryKeyId : draft.keyId;
    if (keyId.trim().length === 0) {
      setNotice({ slot, kind: "key" });
      return false;
    }
    await store.saveSlotBinding({
      slot,
      keyId,
      model: draft.model,
      ...(reuse ? { usePrimarySlot: true } : {}),
    });
    setNotice({ slot, kind: "saved" });
    return true;
  }

  async function toggleReuseAll(checked: boolean): Promise<void> {
    const next = { ...drafts };
    for (const slot of ALL_SLOTS) {
      if (slot !== "tier1") next[slot] = { ...next[slot], usePrimarySlot: checked };
    }
    setDrafts(next);
    if (primaryKeyId.trim().length === 0) return;
    for (const slot of ALL_SLOTS) {
      if (slot === "tier1") continue;
      const keyId = checked ? primaryKeyId : next[slot].keyId;
      if (keyId.trim().length === 0) continue;
      await store.saveSlotBinding({ slot, keyId, model: next[slot].model, ...(checked ? { usePrimarySlot: true } : {}) });
    }
  }

  async function saveAll(): Promise<void> {
    for (const slot of ALL_SLOTS) await saveSlot(slot);
  }

  function warningFor(slot: SlotName): string | null {
    const key = selectedKey(slot);
    if (key === undefined || !key.hasApiKey) return uiT(locale, "settings.noKeyWarning");
    if (drafts[slot].model.trim().length === 0) return uiT(locale, "settings.emptyModelWarning");
    return null;
  }

  return (
    <section className="border border-neutral-200 dark:border-neutral-800">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <div>
          <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "settings.section.models")}</h2>
          <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "settings.reuseAll.desc")}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-2 text-xs text-neutral-700 dark:text-neutral-300">
            <input type="checkbox" checked={reuseAll} onChange={(event) => void toggleReuseAll(event.target.checked)} className="h-4 w-4 accent-neutral-900 dark:accent-neutral-100" />
            {uiT(locale, "settings.reuseAll.label")}
          </label>
          <button type="button" onClick={() => void saveAll()} className={smallButtonClass}>{uiT(locale, "settings.saveModels")}</button>
        </div>
      </div>
      {ALL_SLOTS.map((slot) => {
        const draft = drafts[slot];
        const isPrimary = slot === "tier1";
        const reuse = !isPrimary && draft.usePrimarySlot;
        const key = selectedKey(slot);
        const warning = warningFor(slot);
        const slotNotice = notice?.slot === slot ? notice.kind : null;
        return (
          <div key={slot} className="border-t border-neutral-200 px-3 py-3 dark:border-neutral-800">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <h3 className="text-sm font-medium">{uiT(locale, `slot.${slot}.label`)}</h3>
                <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, `slot.${slot}.desc`)}</p>
              </div>
              {isPrimary ? null : (
                <label className="flex items-center gap-2 text-[11px] text-neutral-700 dark:text-neutral-300">
                  <input
                    type="checkbox"
                    checked={draft.usePrimarySlot}
                    onChange={(event) => updateDraft(slot, event.target.checked ? { usePrimarySlot: true, keyId: primaryKeyId } : { usePrimarySlot: false })}
                    className="h-4 w-4 accent-neutral-900 dark:accent-neutral-100"
                  />
                  {uiT(locale, "settings.reusePrimary.label")}
                </label>
              )}
            </div>
            <div className="mt-2 grid grid-cols-1 gap-2 md:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className={labelClass}>{uiT(locale, "slotKey.label")}</span>
                <select
                  value={reuse ? primaryKeyId : draft.keyId}
                  disabled={reuse}
                  onChange={(event) => updateDraft(slot, { keyId: event.target.value })}
                  className={inputClass}
                >
                  <option value="">{uiT(locale, "slotKey.placeholder")}</option>
                  {keyList.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1">
                <span className={labelClass}>{uiT(locale, "field.model")}</span>
                <input type="text" value={draft.model} placeholder={uiT(locale, "field.modelPlaceholder")} onChange={(event) => updateDraft(slot, { model: event.target.value })} className={inputClass} />
              </label>
            </div>
            <div className="mt-2 flex flex-wrap items-center gap-2">
              {key !== undefined ? (
                <span className={`rounded-sm border px-1.5 py-0.5 text-[10px] ${key.hasApiKey ? "border-emerald-500 text-emerald-700 dark:text-emerald-400" : "border-amber-500 text-amber-700 dark:text-amber-400"}`}>
                  {uiT(locale, key.hasApiKey ? "namedKeys.configured" : "namedKeys.notConfigured")}
                </span>
              ) : null}
              {warning !== null ? <span className="text-[11px] text-amber-700 dark:text-amber-400">{warning}</span> : null}
              {slotNotice === "key" ? <span className="text-[11px] text-red-600 dark:text-red-400">{uiT(locale, "settings.selectKeyRequired")}</span> : null}
              {slotNotice === "saved" ? <span className="text-[11px] text-emerald-700 dark:text-emerald-400">{uiT(locale, "settings.slotSaved")}</span> : null}
              <button type="button" onClick={() => void saveSlot(slot)} className={`ml-auto ${saveClass}`}>{uiT(locale, "settings.saveSlot")}</button>
            </div>
          </div>
        );
      })}
    </section>
  );
}