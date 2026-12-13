import { useEffect, useState } from "react";
import { ChevronDown, Pencil, Plus, Trash } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import {
  MAX_ACCELERATOR_ENDPOINTS,
  deleteAcceleratorEndpoint,
  listMaskedAcceleratorEndpoints,
  saveAcceleratorEndpoint,
  setAcceleratorEndpointEnabled,
  type MaskedAcceleratorEndpoint,
} from "../services/batchAcceleratorPool";
import { store } from "../services/runtime";
import { forceRefreshWorkspace, useWorkspaceRefreshEpoch } from "../state/workspaceLiveStore";

export interface BatchAcceleratorPoolSectionProps {
  locale: LocaleCode;
}

interface EndpointForm {
  id: string | null;
  name: string;
  baseUrl: string;
  model: string;
  apiKey: string;
}

const EMPTY_FORM: EndpointForm = { id: null, name: "", baseUrl: "", model: "", apiKey: "" };

export function BatchAcceleratorPoolSection({ locale }: BatchAcceleratorPoolSectionProps) {
  const [expanded, setExpanded] = useState(false);
  const [endpoints, setEndpoints] = useState<MaskedAcceleratorEndpoint[]>([]);
  const refreshEpoch = useWorkspaceRefreshEpoch();
  const [form, setForm] = useState<EndpointForm | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  async function refresh(): Promise<void> {
    try {
      setEndpoints(await listMaskedAcceleratorEndpoints(store));
    } catch {
      setEndpoints([]);
    }
  }

  useEffect(() => {
    void refresh();
  }, [refreshEpoch]);

  function beginCreate(): void {
    setError(null);
    setNotice(null);
    if (endpoints.length >= MAX_ACCELERATOR_ENDPOINTS) return;
    setForm({ ...EMPTY_FORM });
  }

  function beginEdit(endpoint: MaskedAcceleratorEndpoint): void {
    setError(null);
    setNotice(null);
    setForm({ id: endpoint.id, name: endpoint.name, baseUrl: endpoint.baseUrl, model: endpoint.model, apiKey: "" });
  }

  async function handleSave(): Promise<void> {
    if (form === null || saving) return;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      await saveAcceleratorEndpoint(store, {
        id: form.id,
        name: form.name,
        baseUrl: form.baseUrl,
        model: form.model,
        apiKey: form.apiKey,
      });
      setForm(null);
      setNotice(uiT(locale, "accelerator.saved"));
      await refresh();
      await forceRefreshWorkspace();
    } catch {
      setError(uiT(locale, "accelerator.saveError"));
    } finally {
      setSaving(false);
    }
  }

  async function handleToggle(endpoint: MaskedAcceleratorEndpoint): Promise<void> {
    await setAcceleratorEndpointEnabled(endpoint.id, !endpoint.enabled);
    await refresh();
    await forceRefreshWorkspace();
  }

  async function handleDelete(endpoint: MaskedAcceleratorEndpoint): Promise<void> {
    await deleteAcceleratorEndpoint(store, endpoint.id);
    if (form !== null && form.id === endpoint.id) setForm(null);
    await refresh();
    await forceRefreshWorkspace();
  }

  return (
    <section className="ci-card overflow-hidden" data-testid="batch-accelerator-pool-section">
      <button
        type="button"
        onClick={() => setExpanded((value) => !value)}
        aria-expanded={expanded}
        data-testid="batch-accelerator-toggle-btn"
        className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left"
      >
        <span className="flex flex-col gap-0.5">
          <span className="text-xs font-semibold">{uiT(locale, "accelerator.title")}</span>
          <span className="text-[11px] leading-4 ci-text-muted">{uiT(locale, "accelerator.subtitle")}</span>
        </span>
        <span className="flex items-center gap-2 text-[11px] ci-text-muted">
          <span className="ci-badge-neutral px-2 py-0.5 rounded-sm">{endpoints.length} / {MAX_ACCELERATOR_ENDPOINTS}</span>
          <ChevronDown size={14} className={expanded ? "rotate-180 transition-transform" : "transition-transform"} />
        </span>
      </button>

      {expanded ? (
        <div className="space-y-2 border-t border-[var(--ci-border-default)] px-3 py-3">
          <p className="text-[11px] leading-5 ci-text-muted">{uiT(locale, "accelerator.hint")}</p>

          {endpoints.length === 0 ? (
            <p className="text-[11px] ci-text-muted" data-testid="batch-accelerator-empty">{uiT(locale, "accelerator.empty")}</p>
          ) : (
            <ul className="space-y-2">
              {endpoints.map((endpoint) => (
                <li key={endpoint.id} className="rounded border border-[var(--ci-border-default)] px-2 py-2">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-xs font-medium">{endpoint.name || uiT(locale, "accelerator.unnamed")}</p>
                      <p className="truncate text-[10px] ci-text-muted">{endpoint.baseUrl} · {endpoint.model}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        <span className={endpoint.enabled ? "ci-badge-neutral px-1.5 py-0.5 text-[10px] rounded-sm" : "ci-badge-warn px-1.5 py-0.5 text-[10px] rounded-sm"}>
                          {endpoint.enabled ? uiT(locale, "accelerator.enabled") : uiT(locale, "accelerator.disabled")}
                        </span>
                        <span className={endpoint.hasApiKey ? "ci-badge-neutral px-1.5 py-0.5 text-[10px] rounded-sm" : "ci-badge-warn px-1.5 py-0.5 text-[10px] rounded-sm"}>
                          {endpoint.hasApiKey ? uiT(locale, "accelerator.keySaved") : uiT(locale, "accelerator.keyMissing")}
                        </span>
                      </div>
                    </div>
                    <div className="flex items-center gap-1">
                      <button type="button" onClick={() => void handleToggle(endpoint)} className="ci-btn ci-btn-sm">
                        {endpoint.enabled ? uiT(locale, "accelerator.disable") : uiT(locale, "accelerator.enable")}
                      </button>
                      <button type="button" onClick={() => beginEdit(endpoint)} aria-label={uiT(locale, "accelerator.edit")} title={uiT(locale, "accelerator.edit")} className="ci-btn ci-btn-sm ci-btn-icon-xs">
                        <Pencil size={12} />
                      </button>
                      <button type="button" onClick={() => void handleDelete(endpoint)} aria-label={uiT(locale, "accelerator.delete")} title={uiT(locale, "accelerator.delete")} className="ci-btn ci-btn-sm ci-btn-icon-xs">
                        <Trash size={12} />
                      </button>
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          )}

          {form === null ? (
            <button
              type="button"
              data-testid="batch-accelerator-add-btn"
              disabled={endpoints.length >= MAX_ACCELERATOR_ENDPOINTS}
              onClick={beginCreate}
              className="ci-btn ci-btn-sm"
            >
              <Plus size={12} />
              {uiT(locale, "accelerator.add")}
            </button>
          ) : (
            <div className="space-y-2 rounded border border-[var(--ci-border-default)] px-2 py-2" data-testid="batch-accelerator-form">
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="ci-text-muted">{uiT(locale, "accelerator.name")}</span>
                <input
                  data-testid="batch-accelerator-name"
                  value={form.name}
                  onChange={(event) => setForm({ ...form, name: event.target.value })}
                  className="ci-input px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="ci-text-muted">{uiT(locale, "accelerator.baseUrl")}</span>
                <input
                  data-testid="batch-accelerator-baseurl"
                  value={form.baseUrl}
                  onChange={(event) => setForm({ ...form, baseUrl: event.target.value })}
                  className="ci-input px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="ci-text-muted">{uiT(locale, "accelerator.model")}</span>
                <input
                  data-testid="batch-accelerator-model"
                  value={form.model}
                  onChange={(event) => setForm({ ...form, model: event.target.value })}
                  className="ci-input px-2 py-1 text-xs"
                />
              </label>
              <label className="flex flex-col gap-1 text-[11px]">
                <span className="ci-text-muted">{uiT(locale, "accelerator.apiKey")}</span>
                <input
                  data-testid="batch-accelerator-apikey"
                  type="password"
                  autoComplete="off"
                  value={form.apiKey}
                  placeholder={uiT(locale, "accelerator.apiKeyPlaceholder")}
                  onChange={(event) => setForm({ ...form, apiKey: event.target.value })}
                  className="ci-input px-2 py-1 text-xs"
                />
              </label>
              <div className="flex flex-wrap items-center gap-2">
                <button type="button" data-testid="batch-accelerator-save-btn" disabled={saving} onClick={() => void handleSave()} className="ci-btn ci-btn-primary ci-btn-sm">
                  {uiT(locale, "accelerator.save")}
                </button>
                <button type="button" disabled={saving} onClick={() => setForm(null)} className="ci-btn ci-btn-sm">
                  {uiT(locale, "accelerator.cancel")}
                </button>
              </div>
            </div>
          )}

          {error !== null ? <p className="text-[11px] text-[var(--ci-danger-text)]">{error}</p> : null}
          {notice !== null ? <p className="text-[11px] text-[var(--ci-success-text)]">{notice}</p> : null}
          <p className="text-[10px] ci-text-muted">{uiT(locale, "accelerator.limit")}</p>
        </div>
      ) : null}
    </section>
  );
}
