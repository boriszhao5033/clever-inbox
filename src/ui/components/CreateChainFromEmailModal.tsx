import { useEffect, useState } from "react";
import {
  CANONICAL_EVENT_STAGES,
  MAX_EVENT_CHAIN_NODES,
  defaultStageLabel,
  isEventChainNodeLimitError,
  uiT,
} from "../../index";
import type {
  CanonicalEventStage,
  LocaleCode,
  StoredEmail,
} from "../../index";
import { createChainFromEmail, findRelatedEmailsForChainSeed } from "../services/eventChainService";
import { store } from "../services/runtime";
import type { TrackedProject } from "../state/projectStore";

export interface CreateChainFromEmailModalProps {
  locale: LocaleCode;
  email: StoredEmail;
  suggestedTitle: string;
  projects: readonly TrackedProject[];
  outputLanguage: string;
  open: boolean;
  onClose: () => void;
  onCreated: () => void;
}

const BUTTON = "ci-btn ci-btn-xs";
const FIELD = "w-full border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)]";

export function CreateChainFromEmailModal(props: CreateChainFromEmailModalProps) {
  const { locale, email, suggestedTitle, projects, outputLanguage, open, onClose, onCreated } = props;
  const [title, setTitle] = useState(suggestedTitle);
  const [stage, setStage] = useState<CanonicalEventStage>("planning");
  const [projectId, setProjectId] = useState("");
  const [autoBackfill, setAutoBackfill] = useState(true);
  const [candidates, setCandidates] = useState<StoredEmail[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    if (!open) return;
    setTitle(suggestedTitle);
    setStage("planning");
    setProjectId("");
    setAutoBackfill(true);
    setCandidates([]);
    setSelected([]);
    setErrorMsg("");
  }, [open, email.id, suggestedTitle]);

  useEffect(() => {
    if (!open || !autoBackfill) {
      setCandidates([]);
      setSelected([]);
      return;
    }
    let cancelled = false;
    setLoading(true);
    void findRelatedEmailsForChainSeed(store, email.id)
      .then((rows) => {
        if (cancelled) return;
        setCandidates(rows);
        setSelected(rows.slice(0, MAX_EVENT_CHAIN_NODES - 1).map((row) => row.id));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, autoBackfill, email.id]);

  if (!open) return null;

  function toggle(emailId: string): void {
    if (!selected.includes(emailId) && selected.length >= MAX_EVENT_CHAIN_NODES - 1) {
      setErrorMsg(uiT(locale, "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES }));
      return;
    }
    setErrorMsg("");
    setSelected((current) => current.includes(emailId) ? current.filter((id) => id !== emailId) : [...current, emailId]);
  }
  async function create(): Promise<void> {
    setErrorMsg("");
    setBusy(true);
    try {
      await createChainFromEmail(store, {
        seedEmailId: email.id,
        relatedEmailIds: autoBackfill ? selected : [],
        title,
        projectId: projectId.trim().length > 0 ? projectId.trim() : null,
        canonicalStage: stage,
        outputLanguage,
      });
      onCreated();
      onClose();
    } catch (error) {
      if (isEventChainNodeLimitError(error)) {
        setErrorMsg(uiT(locale, "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES }));
      } else {
        setErrorMsg(error instanceof Error ? error.message : "");
      }
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-3" role="dialog" aria-modal="true">
      <div data-testid="create-chain-from-email-modal" className="flex max-h-[90vh] w-full max-w-xl flex-col overflow-hidden border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)]">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-3 py-2">
          <h2 className="text-sm font-semibold">{uiT(locale, "chains.createFromEmailTitle")}</h2>
          <button type="button" className={BUTTON} onClick={onClose}>{uiT(locale, "common.close")}</button>
        </header>
        <div className="min-h-0 flex-1 space-y-2 overflow-y-auto ci-scroll p-3">
          {errorMsg.length > 0 ? (
            <div role="alert" data-testid="create-chain-limit-error" className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]">{errorMsg}</div>
          ) : null}
          <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
            <span>{uiT(locale, "chains.titleLabel")}</span>
            <input value={title} onChange={(event) => setTitle(event.target.value)} className={FIELD} />
          </label>
          <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
            <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
              <span>{uiT(locale, "chains.stageLabel")}</span>
              <select value={stage} onChange={(event) => setStage(event.target.value as CanonicalEventStage)} className={FIELD}>
                {CANONICAL_EVENT_STAGES.map((entry) => <option key={entry} value={entry}>{defaultStageLabel(entry, locale)}</option>)}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
              <span>{uiT(locale, "chains.projectLabel")}</span>
              <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className={FIELD}>
                <option value="">{uiT(locale, "chains.moveToFree")}</option>
                {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
              </select>
            </label>
          </div>
          <label className="flex items-center gap-2 text-[11px] ci-text-secondary">
            <input
              type="checkbox"
              data-testid="create-chain-auto-backfill-checkbox"
              checked={autoBackfill}
              onChange={(event) => setAutoBackfill(event.target.checked)}
              className="h-4 w-4"
            />
            {uiT(locale, "chains.autoBackfill")}
          </label>
          {autoBackfill ? (
            <div className="space-y-1 border border-[var(--ci-border-default)] p-2">
              <p className="text-[10px] font-semibold uppercase tracking-wide ci-text-muted">{uiT(locale, "chains.relatedCandidates")}</p>
              {loading ? <p className="text-[11px] ci-text-muted">{uiT(locale, "common.loading")}</p> : null}
              {!loading && candidates.length === 0 ? <p className="text-[11px] ci-text-muted">{uiT(locale, "chains.relatedCandidatesEmpty")}</p> : null}
              {candidates.map((candidate) => (
                <label key={candidate.id} className="flex items-start gap-2 py-0.5 text-[11px]">
                  <input type="checkbox" checked={selected.includes(candidate.id)} onChange={() => toggle(candidate.id)} className="mt-0.5" />
                  <span className="min-w-0">
                    <span className="block truncate font-medium">{candidate.subject}</span>
                    <span className="block truncate text-[10px] ci-text-muted">{candidate.sender}</span>
                  </span>
                </label>
              ))}
            </div>
          ) : null}
          <div className="flex justify-end gap-1">
            <button type="button" className={BUTTON} onClick={onClose}>{uiT(locale, "chains.cancel")}</button>
            <button type="button" data-testid="confirm-create-chain-from-email-btn" disabled={busy || title.trim().length === 0} className="ci-btn ci-btn-primary ci-btn-sm" onClick={() => void create()}>{uiT(locale, "chains.createChainBtn")}</button>
          </div>
        </div>
      </div>
    </div>
  );
}
