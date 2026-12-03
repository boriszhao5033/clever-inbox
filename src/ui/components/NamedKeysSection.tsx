import { useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type LocaleCode } from "../../index";
import { queries, store } from "../services/runtime";

export interface NamedKeysSectionProps {
  locale: LocaleCode;
}

type Status = "idle" | "saved" | "required";

const inputClass =
  "w-full rounded-sm border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-950 dark:text-neutral-100 dark:focus:border-neutral-100";
const labelClass = "text-[11px] font-medium uppercase tracking-wide text-neutral-500 dark:text-neutral-400";
const smallButtonClass =
  "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const primaryButtonClass =
  "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-700 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900 dark:hover:bg-neutral-300";

export function NamedKeysSection({ locale }: NamedKeysSectionProps) {
  const keys = useLiveQuery(() => queries.listNamedKeys(), []);
  const [name, setName] = useState("");
  const [baseUrl, setBaseUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSecret, setEditSecret] = useState("");
  const [editError, setEditError] = useState(false);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const [status, setStatus] = useState<Status>("idle");

  const list = keys ?? [];

  async function createKey(): Promise<void> {
    if (name.trim().length === 0 || baseUrl.trim().length === 0 || apiKey.trim().length === 0) {
      setStatus("required");
      return;
    }
    await store.saveNamedKey({ name: name.trim(), baseUrl: baseUrl.trim(), apiKey });
    setName("");
    setBaseUrl("");
    setApiKey("");
    setStatus("saved");
  }

  function startChange(id: string): void {
    setEditingId(id);
    setEditSecret("");
    setEditError(false);
    setPendingDelete(null);
  }

  async function confirmChange(id: string, nameValue: string, urlValue: string): Promise<void> {
    if (editSecret.trim().length === 0) {
      setEditError(true);
      return;
    }
    await store.saveNamedKey({ id, name: nameValue, baseUrl: urlValue, apiKey: editSecret });
    setEditSecret("");
    setEditingId(null);
    setEditError(false);
    setStatus("saved");
  }

  async function confirmDelete(id: string): Promise<void> {
    await store.deleteNamedKey(id);
    setPendingDelete(null);
    if (editingId === id) setEditingId(null);
    setStatus("saved");
  }

  return (
    <section className="border border-neutral-200 dark:border-neutral-800">
      <div className="border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <h2 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "namedKeys.title")}</h2>
        <p className="mt-0.5 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "namedKeys.desc")}</p>
      </div>
      <div className="space-y-2 border-b border-neutral-200 px-3 py-3 dark:border-neutral-800">
        <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "namedKeys.addTitle")}</h3>
        <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "namedKeys.name")}</span>
            <input type="text" value={name} placeholder={uiT(locale, "namedKeys.namePlaceholder")} onChange={(event) => setName(event.target.value)} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1">
            <span className={labelClass}>{uiT(locale, "namedKeys.baseUrl")}</span>
            <input type="text" value={baseUrl} placeholder={uiT(locale, "field.baseUrlPlaceholder")} onChange={(event) => setBaseUrl(event.target.value)} className={inputClass} />
          </label>
          <label className="flex flex-col gap-1 md:col-span-2">
            <span className={labelClass}>{uiT(locale, "namedKeys.apiKey")}</span>
            <input type="password" value={apiKey} autoComplete="new-password" placeholder={uiT(locale, "namedKeys.apiKeyPlaceholder")} onChange={(event) => setApiKey(event.target.value)} className={inputClass} />
          </label>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void createKey()} className={primaryButtonClass}>{uiT(locale, "namedKeys.save")}</button>
          {status === "saved" ? <span className="text-[11px] text-emerald-700 dark:text-emerald-400">{uiT(locale, "namedKeys.saved")}</span> : null}
          {status === "required" ? <span className="text-[11px] text-red-600 dark:text-red-400">{uiT(locale, "namedKeys.required")}</span> : null}
        </div>
        <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "namedKeys.noSecretHint")}</p>
      </div>
      {keys !== undefined && list.length === 0 ? (
        <p className="px-3 py-3 text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "namedKeys.empty")}</p>
      ) : null}
      {list.map((key) => (
        <div key={key.id} className="border-t border-neutral-200 px-3 py-3 dark:border-neutral-800">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="text-sm font-medium">{key.name}</h3>
                <span className={`rounded-sm border px-1.5 py-0.5 text-[10px] ${key.hasApiKey ? "border-emerald-500 text-emerald-700 dark:text-emerald-400" : "border-amber-500 text-amber-700 dark:text-amber-400"}`}>
                  {uiT(locale, key.hasApiKey ? "namedKeys.configured" : "namedKeys.notConfigured")}
                </span>
              </div>
              <p className="mt-0.5 break-all text-[11px] text-neutral-500 dark:text-neutral-400">{key.baseUrl}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => startChange(key.id)} className={smallButtonClass}>{uiT(locale, "namedKeys.change")}</button>
              {pendingDelete === key.id ? (
                <>
                  <button type="button" onClick={() => void confirmDelete(key.id)} className={smallButtonClass}>{uiT(locale, "namedKeys.confirm")}</button>
                  <button type="button" onClick={() => setPendingDelete(null)} className={smallButtonClass}>{uiT(locale, "namedKeys.cancel")}</button>
                </>
              ) : (
                <button type="button" onClick={() => setPendingDelete(key.id)} className={smallButtonClass}>{uiT(locale, "namedKeys.delete")}</button>
              )}
            </div>
          </div>
          {pendingDelete === key.id ? (
            <p className="mt-1 text-[11px] text-amber-700 dark:text-amber-400">{uiT(locale, "namedKeys.deleteConfirm")}</p>
          ) : null}
          {editingId === key.id ? (
            <div className="mt-2 flex flex-wrap items-end gap-2">
              <label className="flex min-w-0 flex-1 flex-col gap-1">
                <span className={labelClass}>{uiT(locale, "namedKeys.changeTitle")}</span>
                <input type="password" value={editSecret} autoComplete="new-password" placeholder={uiT(locale, "namedKeys.apiKeyPlaceholder")} onChange={(event) => setEditSecret(event.target.value)} className={inputClass} />
              </label>
              <button type="button" onClick={() => void confirmChange(key.id, key.name, key.baseUrl)} className={primaryButtonClass}>{uiT(locale, "namedKeys.confirm")}</button>
              <button type="button" onClick={() => { setEditingId(null); setEditSecret(""); setEditError(false); }} className={smallButtonClass}>{uiT(locale, "namedKeys.cancel")}</button>
              {editError ? <span className="text-[11px] text-red-600 dark:text-red-400">{uiT(locale, "namedKeys.required")}</span> : null}
            </div>
          ) : null}
        </div>
      ))}
      {list.some((key) => !key.hasApiKey) ? (
        <p className="border-t border-amber-500 px-3 py-2 text-[11px] text-amber-700 dark:border-amber-500 dark:text-amber-400">{uiT(locale, "settings.noKeyWarning")}</p>
      ) : null}
    </section>
  );
}