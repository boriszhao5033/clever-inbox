import { useEffect, useMemo, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import {
  CANONICAL_EVENT_STAGES,
  MAX_EVENT_CHAIN_NODES,
  defaultStageLabel,
  isEventChainNodeLimitError,
  uiT,
} from "../../index";
import type {
  CanonicalEventStage,
  EventChainRecord,
  EventNodeRecord,
  ExtractedItem,
  LocaleCode,
  StoredEmail,
} from "../../index";
import {
  addStandaloneEventNode,
  batchRemoveNodesFromChain,
  bindEmailsToChain,
  mergeMultipleEventChains,
  removeNodeFromChain,
  sortEventNodesChronologically,
  splitEventChain,
  updateEventChainMeta,
  updateEventNode,
} from "../services/eventChainService";
import { store } from "../services/runtime";
import type { TrackedProject } from "../state/projectStore";
import { TagColorPicker } from "./TagColorPicker";

export interface EventChainManageModalProps {
  locale: LocaleCode;
  chain: EventChainRecord;
  nodes: readonly EventNodeRecord[];
  allChains: readonly EventChainRecord[];
  projects: readonly TrackedProject[];
  outputLanguage: string;
  open: boolean;
  onClose: () => void;
  onChanged: () => void;
}

const BUTTON = "ci-btn ci-btn-xs";
const FIELD = "w-full border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)]";
const DANGER = "ci-btn ci-btn-danger ci-btn-xs";

function toInputValue(ts: number): string {
  const date = new Date(ts);
  if (!Number.isFinite(date.getTime())) return "";
  const pad = (value: number): string => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function parseInputValue(value: string): number | undefined {
  if (value.trim().length === 0) return undefined;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

interface NodeEditorProps {
  locale: LocaleCode;
  node: EventNodeRecord;
  outputLanguage: string;
  onChanged: () => void;
}

function NodeEditor({ locale, node, outputLanguage, onChanged }: NodeEditorProps) {
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState(node.title);
  const [note, setNote] = useState(node.note ?? "");
  const [datetime, setDatetime] = useState(toInputValue(node.occurredAt));

  useEffect(() => {
    setTitle(node.title);
    setNote(node.note ?? "");
    setDatetime(toInputValue(node.occurredAt));
    setOpen(false);
  }, [node.id, node.title, node.note, node.occurredAt]);

  async function save(): Promise<void> {
    await updateEventNode(store, node.id, {
      title,
      note,
      occurredAt: parseInputValue(datetime),
      outputLanguage,
    });
    setOpen(false);
    onChanged();
  }
  async function remove(): Promise<void> {
    await removeNodeFromChain(store, node.id);
    onChanged();
  }
  return (
    <div data-testid={`manage-node-${node.id}`} className="ci-chain-node flex flex-col gap-1 border border-[var(--ci-border-default)] p-2">
      <div className="flex flex-wrap items-center gap-1 text-[10px] text-[var(--ci-text-muted)]">
        <span>{new Date(node.occurredAt).toLocaleString()}</span>
        <span className="ci-status-pill">{node.emailId === null ? uiT(locale, "chains.manualSource") : uiT(locale, "chains.emailSource")}</span>
      </div>
      {open ? (
        <div className="flex flex-col gap-1">
          <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={uiT(locale, "chains.titleLabel")} className={FIELD} />
          <textarea value={note} onChange={(event) => setNote(event.target.value)} rows={2} placeholder={uiT(locale, "chains.standaloneNotePlaceholder")} className={FIELD} />
          <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
            <span>{uiT(locale, "chains.datetimeLabel")}</span>
            <input type="datetime-local" value={datetime} onChange={(event) => setDatetime(event.target.value)} className={FIELD} />
          </label>
          <div className="flex gap-1">
            <button type="button" className="ci-btn ci-btn-primary ci-btn-xs" data-testid={`save-node-${node.id}`} onClick={() => void save()}>{uiT(locale, "chains.saveNode")}</button>
            <button type="button" className={BUTTON} onClick={() => setOpen(false)}>{uiT(locale, "chains.cancel")}</button>
          </div>
        </div>
      ) : (
        <>
          <p className="text-xs font-medium">{node.title}</p>
          {node.note !== undefined && node.note.trim().length > 0 ? <p className="text-[11px] text-[var(--ci-text-secondary)]">{node.note}</p> : null}
          <div className="flex flex-wrap gap-1">
            <button type="button" className={BUTTON} data-testid={`edit-node-${node.id}`} onClick={() => setOpen(true)}>{uiT(locale, "chains.editNode")}</button>
            <button type="button" className={DANGER} data-testid={`remove-node-${node.id}`} onClick={() => void remove()}>{uiT(locale, "chains.removeNode")}</button>
          </div>
        </>
      )}
    </div>
  );
}

export function EventChainManageModal(props: EventChainManageModalProps) {
  const { locale, chain, nodes, allChains, projects, outputLanguage, open, onClose, onChanged } = props;
  const emails = useLiveQuery(() => store.emails.toArray(), []);
  const items = useLiveQuery(() => store.items.toArray(), []);
  const [title, setTitle] = useState(chain.title);
  const [stage, setStage] = useState<CanonicalEventStage>(chain.canonicalStage);
  const [statusLabel, setStatusLabel] = useState(chain.statusLabel);
  const [residualNote, setResidualNote] = useState(chain.residualNote ?? "");
  const [projectId, setProjectId] = useState(chain.projectId ?? "");
  const [color, setColor] = useState(chain.color ?? "");
  const [newNodeTitle, setNewNodeTitle] = useState("");
  const [newNodeNote, setNewNodeNote] = useState("");
  const [newNodeTime, setNewNodeTime] = useState(toInputValue(Date.now()));
  const [search, setSearch] = useState("");
  const [selectedNodeIds, setSelectedNodeIds] = useState<string[]>([]);
  const [splitTitle, setSplitTitle] = useState("");
  const [mergeIds, setMergeIds] = useState<string[]>([]);
  const [mergeTitle, setMergeTitle] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  useEffect(() => {
    setTitle(chain.title);
    setStage(chain.canonicalStage);
    setStatusLabel(chain.statusLabel);
    setResidualNote(chain.residualNote ?? "");
    setProjectId(chain.projectId ?? "");
    setColor(chain.color ?? "");
    setSelectedNodeIds([]);
    setMergeIds([]);
    setMergeTitle("");
    setSearch("");
    setErrorMsg("");
  }, [chain.id, chain.title, chain.canonicalStage, chain.statusLabel, chain.residualNote, chain.projectId, chain.color]);

  const emailList: readonly StoredEmail[] = emails ?? [];
  const itemList: readonly ExtractedItem[] = items ?? [];
  const summaryByEmail = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of itemList) {
      const summary = item.summary.trim();
      if (summary.length === 0) continue;
      const existing = map.get(item.emailId) ?? "";
      if (existing.length < summary.length) map.set(item.emailId, summary);
    }
    return map;
  }, [itemList]);
  const sortedNodes = sortEventNodesChronologically(nodes, "asc");
  const searchResults = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (query.length === 0) return [];
    return emailList
      .filter((email) => !email.isIgnored)
      .filter((email) => {
        if (email.subject.toLowerCase().includes(query)) return true;
        if (email.sender.toLowerCase().includes(query)) return true;
        return (summaryByEmail.get(email.id) ?? "").toLowerCase().includes(query);
      })
      .slice(0, 20);
  }, [emailList, search, summaryByEmail]);

  if (!open) return null;

  async function saveChain(): Promise<void> {
    setBusy(true);
    try {
      await updateEventChainMeta(store, chain.id, {
        title,
        stage,
        statusLabel,
        residualNote,
        projectId: projectId.trim().length > 0 ? projectId.trim() : null,
        color: color.trim().length > 0 ? color.trim() : null,
        outputLanguage,
      });
      onChanged();
    } finally {
      setBusy(false);
    }
  }
  async function addNode(): Promise<void> {
    const trimmed = newNodeTitle.trim();
    if (trimmed.length === 0) return;
    if (sortedNodes.length >= MAX_EVENT_CHAIN_NODES) {
      setErrorMsg(uiT(locale, "chains.nodeLimitReached", { limit: MAX_EVENT_CHAIN_NODES }));
      return;
    }
    setErrorMsg("");
    setBusy(true);
    try {
      await addStandaloneEventNode(store, {
        chainId: chain.id,
        title: trimmed,
        note: newNodeNote,
        occurredAt: parseInputValue(newNodeTime),
        source: "manual",
        outputLanguage,
      });
      setNewNodeTitle("");
      setNewNodeNote("");
      setNewNodeTime(toInputValue(Date.now()));
      onChanged();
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
  async function bindEmail(emailId: string): Promise<void> {
    setErrorMsg("");
    setBusy(true);
    try {
      await bindEmailsToChain(store, chain.id, [emailId]);
      onChanged();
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
  async function executeSplit(): Promise<void> {
    if (selectedNodeIds.length === 0) return;
    setBusy(true);
    try {
      await splitEventChain(store, {
        sourceChainId: chain.id,
        nodeIds: selectedNodeIds,
        newTitle: splitTitle.trim() || `${chain.title} 2`,
        outputLanguage,
      });
      setSelectedNodeIds([]);
      setSplitTitle("");
      onChanged();
    } finally {
      setBusy(false);
    }
  }
  async function executeMerge(): Promise<void> {
    if (mergeIds.length === 0) return;
    setErrorMsg("");
    setBusy(true);
    try {
      await mergeMultipleEventChains(store, mergeIds, chain.id, mergeTitle.trim() || undefined);
      setMergeIds([]);
      setMergeTitle("");
      onChanged();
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
  async function batchRemoveNodes(): Promise<void> {
    if (selectedNodeIds.length === 0) return;
    setErrorMsg("");
    setBusy(true);
    try {
      const result = await batchRemoveNodesFromChain(store, chain.id, selectedNodeIds);
      setSelectedNodeIds([]);
      if (result.chainAutoDeleted) onClose();
      onChanged();
    } catch (error) {
      setErrorMsg(error instanceof Error ? error.message : "");
    } finally {
      setBusy(false);
    }
  }
  function toggleNode(nodeId: string): void {
    setSelectedNodeIds((current) => current.includes(nodeId) ? current.filter((id) => id !== nodeId) : [...current, nodeId]);
  }
  function toggleMerge(chainId: string): void {
    setMergeIds((current) => current.includes(chainId) ? current.filter((id) => id !== chainId) : [...current, chainId]);
  }

  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-3" role="dialog" aria-modal="true">
      <div data-testid="event-chain-manage-modal" className="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)]">
        <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-3 py-2">
          <h2 className="truncate text-sm font-semibold">{uiT(locale, "chains.manageTitle")} · {chain.title}</h2>
          <button type="button" className={BUTTON} onClick={onClose}>{uiT(locale, "common.close")}</button>
        </header>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto ci-scroll p-3">
          {errorMsg.length > 0 ? (
            <div role="alert" data-testid="chain-manage-error" className="border border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] px-2 py-1 text-[11px] text-[var(--ci-warn-text)]">{errorMsg}</div>
          ) : null}
          <section className="space-y-2 border border-[var(--ci-border-default)] p-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "chains.chainProps")}</h3>
            <input value={title} onChange={(event) => setTitle(event.target.value)} placeholder={uiT(locale, "chains.titleLabel")} className={FIELD} />
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
                <span>{uiT(locale, "chains.stageLabel")}</span>
                <select value={stage} onChange={(event) => setStage(event.target.value as CanonicalEventStage)} className={FIELD}>
                  {CANONICAL_EVENT_STAGES.map((entry) => <option key={entry} value={entry}>{defaultStageLabel(entry, locale)}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
                <span>{uiT(locale, "chains.statusLabelField")}</span>
                <input value={statusLabel} onChange={(event) => setStatusLabel(event.target.value)} className={FIELD} />
              </label>
              <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
                <span>{uiT(locale, "chains.projectLabel")}</span>
                <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className={FIELD}>
                  <option value="">{uiT(locale, "chains.moveToFree")}</option>
                  {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
                <span>{uiT(locale, "chains.residualNote")}</span>
                <input value={residualNote} onChange={(event) => setResidualNote(event.target.value)} className={FIELD} />
              </label>
            </div>
            <div className="flex flex-col gap-1">
              <span className="text-[10px] ci-text-muted">{uiT(locale, "chains.colorLabel")}</span>
              <TagColorPicker locale={locale} value={color} onChange={setColor} allowClear />
            </div>
            <button type="button" data-testid="save-chain-meta-btn" disabled={busy} className="ci-btn ci-btn-primary ci-btn-sm" onClick={() => void saveChain()}>{uiT(locale, "chains.saveChain")}</button>
          </section>

          <section className="space-y-2 border border-[var(--ci-border-default)] p-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "chains.nodesSection")}</h3>
              <span data-testid="chain-node-count" className="text-[10px] ci-text-muted">{uiT(locale, "chains.nodeCountWithLimit", { count: sortedNodes.length, limit: MAX_EVENT_CHAIN_NODES })}</span>
            </div>
            {sortedNodes.length === 0 ? <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "chains.noChains")}</p> : null}
            {sortedNodes.map((node) => (
              <div key={node.id} className="flex items-start gap-2">
                <input type="checkbox" checked={selectedNodeIds.includes(node.id)} onChange={() => toggleNode(node.id)} className="mt-2" />
                <div className="min-w-0 flex-1">
                  <NodeEditor locale={locale} node={node} outputLanguage={outputLanguage} onChanged={onChanged} />
                </div>
              </div>
            ))}
            <button type="button" data-testid="batch-remove-nodes-btn" disabled={busy || selectedNodeIds.length === 0} className="ci-btn ci-btn-danger ci-btn-xs" onClick={() => void batchRemoveNodes()}>{uiT(locale, "chains.batchRemoveNodes")}</button>
            <div className="flex flex-col gap-1 border border-[var(--ci-border-default)] p-2">
              <h4 className="text-[10px] font-semibold uppercase tracking-wide ci-text-muted">{uiT(locale, "chains.addNodeSection")}</h4>
              <input value={newNodeTitle} onChange={(event) => setNewNodeTitle(event.target.value)} placeholder={uiT(locale, "chains.standaloneTitlePlaceholder")} className={FIELD} />
              <input value={newNodeNote} onChange={(event) => setNewNodeNote(event.target.value)} placeholder={uiT(locale, "chains.standaloneNotePlaceholder")} className={FIELD} />
              <label className="flex flex-col gap-1 text-[10px] ci-text-muted">
                <span>{uiT(locale, "chains.datetimeLabel")}</span>
                <input type="datetime-local" value={newNodeTime} onChange={(event) => setNewNodeTime(event.target.value)} className={FIELD} />
              </label>
              <button type="button" data-testid="add-dated-node-btn" disabled={busy} className="ci-btn ci-btn-primary ci-btn-xs" onClick={() => void addNode()}>{uiT(locale, "chains.add")}</button>
            </div>
          </section>

          <section className="space-y-2 border border-[var(--ci-border-default)] p-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "chains.searchEmailSection")}</h3>
            <input value={search} onChange={(event) => setSearch(event.target.value)} placeholder={uiT(locale, "chains.emailSearchPlaceholder")} className={FIELD} />
            {search.trim().length > 0 && searchResults.length === 0 ? <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "chains.noEmailResults")}</p> : null}
            {searchResults.map((email) => (
              <div key={email.id} className="flex items-center justify-between gap-2 border border-[var(--ci-border-subtle)] p-1">
                <div className="min-w-0">
                  <p className="truncate text-[11px] font-medium">{email.subject}</p>
                  <p className="truncate text-[10px] ci-text-muted">{email.sender}</p>
                </div>
                <button type="button" className={BUTTON} data-testid={`bind-email-${email.id}`} onClick={() => void bindEmail(email.id)}>{uiT(locale, "chains.bindEmail")}</button>
              </div>
            ))}
          </section>

          <section className="space-y-2 border border-[var(--ci-border-default)] p-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "chains.splitSection")}</h3>
            <p className="text-[11px] ci-text-muted">{uiT(locale, "chains.splitSelectHint")}</p>
            <input value={splitTitle} onChange={(event) => setSplitTitle(event.target.value)} placeholder={uiT(locale, "chains.splitNewTitle")} className={FIELD} />
            <button type="button" data-testid="execute-split-chain-btn" disabled={busy || selectedNodeIds.length === 0} className="ci-btn ci-btn-primary ci-btn-xs" onClick={() => void executeSplit()}>{uiT(locale, "chains.splitExecute")}</button>
          </section>

          <section className="space-y-2 border border-[var(--ci-border-default)] p-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide">{uiT(locale, "chains.mergeSection")}</h3>
            <p className="text-[11px] ci-text-muted">{uiT(locale, "chains.mergeSelectHint")}</p>
            <div className="max-h-40 overflow-y-auto ci-scroll">
              {allChains.filter((entry) => entry.id !== chain.id).map((entry) => (
                <label key={entry.id} className="flex items-center gap-2 py-0.5 text-[11px]">
                  <input type="checkbox" checked={mergeIds.includes(entry.id)} onChange={() => toggleMerge(entry.id)} />
                  <span className="truncate">{entry.title}</span>
                </label>
              ))}
            </div>
            <input value={mergeTitle} onChange={(event) => setMergeTitle(event.target.value)} placeholder={uiT(locale, "chains.mergeTitlePlaceholder")} className={FIELD} />
            <button type="button" data-testid="execute-merge-chains-btn" disabled={busy || mergeIds.length === 0} className="ci-btn ci-btn-primary ci-btn-xs" onClick={() => void executeMerge()}>{uiT(locale, "chains.mergeExecute")}</button>
          </section>
        </div>
      </div>
    </div>
  );
}
