import { useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import {
  CANONICAL_EVENT_STAGES,
  defaultStageLabel,
  isChainInactive14Days,
  reorderChainsInPartition,
  sortPartitionedChains,
  uiT,
} from "../../index";
import type {
  CanonicalEventStage,
  EventChainGenerationMode,
  EventChainRecord,
  EventChainSortMode,
  EventNodeRecord,
  LocaleCode,
  StoredEmail,
} from "../../index";
import {
  addStandaloneEventNode,
  archiveEventChain,
  deleteEventChains,
  deleteStandaloneNode,
  restoreDeletedEventChains,
  type DeletedEventChainsSnapshot,
  mergeEventChains,
  moveChainToProject,
  renameEventChain,
  setChainManualRank,
  sortEventNodesChronologically,
  unbindEmailFromChain,
  updateChainStatus,
} from "../services/eventChainService";
import { store } from "../services/runtime";
import type { TrackedProject } from "../state/projectStore";
import { uiActions } from "../state/uiStore";
import { forceRefreshWorkspace } from "../state/workspaceLiveStore";
import { EventChainStatusBadge } from "./EventChainStatusBadge";
import { EventChainManageModal } from "./EventChainManageModal";
import { ActionUndoToast, ConfirmDeleteModal, type BatchProgress } from "./ActionFeedbackOverlay";

export interface EventChainListPanelProps {
  locale: LocaleCode;
  chains: readonly EventChainRecord[];
  archivedChains?: readonly EventChainRecord[];
  nodesByChain: ReadonlyMap<string, readonly EventNodeRecord[]>;
  projects: readonly TrackedProject[];
  allChains: readonly EventChainRecord[];
  emailsById: ReadonlyMap<string, StoredEmail>;
  sortMode: EventChainSortMode;
  viewProjectId: string | null;
  onChanged: () => void;
  outputLanguage?: string;
  chainMode?: EventChainGenerationMode;
}

const BUTTON = "ci-btn ci-btn-xs";
const DANGER = "ci-btn ci-btn-danger ci-btn-xs";
const FIELD = "w-full border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)]";
const CONTROL_FIELD = "border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)]";
export const CHAINS_PAGE_CHUNK_SIZE = 35;
const DELETE_CHUNK_SIZE = 80;
const CHAINS_LOAD_GATE_MS = 200;

interface ChainCardProps {
  chain: EventChainRecord;
  nodes: readonly EventNodeRecord[];
  locale: LocaleCode;
  projects: readonly TrackedProject[];
  allChains: readonly EventChainRecord[];
  emailsById: ReadonlyMap<string, StoredEmail>;
  onChanged: () => void;
  onMove: (chainId: string, direction: -1 | 1) => void;
  nodeTimeOrder: "asc" | "desc";
  outputLanguage: string;
  archived: boolean;
  batchMode: boolean;
  selected: boolean;
  index: number;
  onToggleSelect: (id: string, index: number, shift: boolean) => void;
  onDelete: (id: string) => void;
  onArchive: (id: string, archived: boolean) => void;
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function ChainCard({ chain, nodes, locale, projects, allChains, emailsById, onChanged, onMove, nodeTimeOrder, outputLanguage, archived, batchMode, selected, index, onToggleSelect, onDelete, onArchive }: ChainCardProps) {
  const [manageOpen, setManageOpen] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const orderedNodes = expanded ? sortEventNodesChronologically(nodes, nodeTimeOrder) : [];
  const [editingStatus, setEditingStatus] = useState(false);
  const [statusStage, setStatusStage] = useState<CanonicalEventStage>(chain.canonicalStage);
  const [statusLabel, setStatusLabel] = useState(chain.statusLabel);
  const [residualDraft, setResidualDraft] = useState(chain.residualNote ?? "");
  const [adding, setAdding] = useState(false);
  const [progressTitle, setProgressTitle] = useState("");
  const [progressNote, setProgressNote] = useState("");
  const [progressStage, setProgressStage] = useState<"" | CanonicalEventStage>("");
  const [progressLabel, setProgressLabel] = useState("");
  const [renaming, setRenaming] = useState(false);
  const [renameDraft, setRenameDraft] = useState(chain.title);
  const stale = isChainInactive14Days(chain);

  async function saveStatus(): Promise<void> {
    await updateChainStatus(store, chain.id, {
      stage: statusStage,
      statusLabel,
      residualNote: residualDraft,
      outputLanguage: locale,
    });
    setEditingStatus(false);
    onChanged();
  }
  async function completeChain(): Promise<void> {
    await updateChainStatus(store, chain.id, { stage: "completed", outputLanguage: locale });
    onChanged();
  }
  async function addProgress(): Promise<void> {
    const title = progressTitle.trim();
    if (title.length === 0) return;
    await addStandaloneEventNode(store, {
      chainId: chain.id,
      title,
      note: progressNote,
      source: "manual",
      ...(progressStage !== "" ? { stageAfter: progressStage } : {}),
      ...(progressStage !== "" && progressLabel.trim().length > 0 ? { statusLabelAfter: progressLabel.trim() } : {}),
      outputLanguage: locale,
    });
    setProgressTitle("");
    setProgressNote("");
    setProgressStage("");
    setProgressLabel("");
    setAdding(false);
    onChanged();
  }
  async function removeEmail(emailId: string): Promise<void> {
    await unbindEmailFromChain(store, chain.id, [emailId]);
    onChanged();
  }
  async function removeNode(nodeId: string): Promise<void> {
    await deleteStandaloneNode(store, nodeId);
    onChanged();
  }
  async function saveRename(): Promise<void> {
    const title = renameDraft.trim();
    if (title.length > 0) await renameEventChain(store, chain.id, title);
    setRenaming(false);
    onChanged();
  }
  async function moveTo(value: string): Promise<void> {
    await moveChainToProject(store, chain.id, value.length > 0 ? value : null);
    onChanged();
  }
  async function mergeInto(value: string): Promise<void> {
    if (value.length === 0) return;
    await mergeEventChains(store, chain.id, value);
    onChanged();
  }
  function viewInInbox(emailId: string): void {
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: emailId });
  }

  return (
    <article data-testid={`event-chain-card-${chain.id}`} className="ci-chain-card rounded p-2">
      {chain.color !== undefined && chain.color.trim().length > 0 ? (
        <span data-testid={`chain-color-accent-${chain.id}`} className="mb-1 block h-1 w-full rounded-sm" style={{ backgroundColor: chain.color }} />
      ) : null}
      <div className="flex flex-wrap items-center gap-1">
        <span className="ci-chain-handle" draggable title={uiT(locale, "chains.moveUp")}>⋮⋮</span>
        {batchMode ? (
          <input
            type="checkbox"
            data-testid={`chain-select-checkbox-${chain.id}`}
            checked={selected}
            onChange={(event) => onToggleSelect(chain.id, index, (event.nativeEvent as MouseEvent).shiftKey === true)}
            className="mt-1"
          />
        ) : null}
        <button type="button" className={BUTTON} aria-label={expanded ? uiT(locale, "briefing.collapse") : uiT(locale, "briefing.expand")} onClick={() => setExpanded((value) => !value)}>
          {expanded ? "−" : "+"}
        </button>
        {renaming ? (
          <span className="flex min-w-0 flex-1 items-center gap-1">
            <input value={renameDraft} onChange={(event) => setRenameDraft(event.target.value)} className={FIELD} />
            <button type="button" className={BUTTON} onClick={() => void saveRename()}>{uiT(locale, "chains.save")}</button>
            <button type="button" className={BUTTON} onClick={() => setRenaming(false)}>{uiT(locale, "chains.cancel")}</button>
          </span>
        ) : (
          <button type="button" className="min-w-0 flex-1 truncate text-left text-xs font-medium" onClick={() => setExpanded((value) => !value)}>{chain.title}</button>
        )}
        {archived ? <span className="ci-status-pill">{uiT(locale, "chains.archivedBadge")}</span> : null}
        <span className="text-[10px] text-[var(--ci-text-muted)]">({nodes.length})</span>
        {stale ? (
          <>
            <span data-testid="chain-stale-14d-badge" className="ci-status-pill ci-status-stale">{uiT(locale, "chains.staleBadge")}</span>
            <button type="button" className={BUTTON} onClick={() => void completeChain()}>{uiT(locale, "chains.complete")}</button>
          </>
        ) : null}
        <EventChainStatusBadge
          locale={locale}
          stage={chain.canonicalStage}
          label={chain.statusLabel}
          onClick={() => setEditingStatus((value) => !value)}
          testId={`chain-status-badge-${chain.id}`}
        />
        <button type="button" className={BUTTON} data-testid={`manage-chain-btn-${chain.id}`} onClick={() => setManageOpen(true)}>{uiT(locale, "chains.manage")}</button>
        <button type="button" className={BUTTON} data-testid={`chain-move-up-${chain.id}`} onClick={() => onMove(chain.id, -1)}>↑</button>
        <button type="button" className={BUTTON} data-testid={`chain-move-down-${chain.id}`} onClick={() => onMove(chain.id, 1)}>↓</button>
        <button type="button" className={DANGER} data-testid={`delete-chain-btn-${chain.id}`} onClick={() => onDelete(chain.id)}>{uiT(locale, "chains.deleteChain")}</button>
        {archived ? (
          <button type="button" className={BUTTON} data-testid={`unarchive-chain-btn-${chain.id}`} onClick={() => onArchive(chain.id, false)}>{uiT(locale, "chains.unarchiveChain")}</button>
        ) : (
          <button type="button" className={BUTTON} data-testid={`archive-chain-btn-${chain.id}`} onClick={() => onArchive(chain.id, true)}>{uiT(locale, "chains.archiveChain")}</button>
        )}
      </div>
      {chain.canonicalStage === "mostly_done" && chain.residualNote !== undefined && chain.residualNote.trim().length > 0 ? (
        <p className="ci-chain-residual mt-1">{chain.residualNote}</p>
      ) : null}
      {editingStatus ? (
        <div className="mt-2 flex flex-col gap-1 border border-[var(--ci-border-default)] p-2">
          <select value={statusStage} onChange={(event) => setStatusStage(event.target.value as CanonicalEventStage)} className={FIELD}>
            {CANONICAL_EVENT_STAGES.map((stage) => (
              <option key={stage} value={stage}>{defaultStageLabel(stage, locale)}</option>
            ))}
          </select>
          <input value={statusLabel} onChange={(event) => setStatusLabel(event.target.value)} placeholder={uiT(locale, "chains.statusLabelPlaceholder")} className={FIELD} />
          <input value={residualDraft} onChange={(event) => setResidualDraft(event.target.value)} placeholder={uiT(locale, "chains.residualPlaceholder")} className={FIELD} />
          <div className="flex gap-1">
            <button type="button" className="ci-btn ci-btn-primary ci-btn-sm" onClick={() => void saveStatus()}>{uiT(locale, "chains.saveStatus")}</button>
            <button type="button" className={BUTTON} onClick={() => setEditingStatus(false)}>{uiT(locale, "chains.cancel")}</button>
          </div>
        </div>
      ) : null}
      {expanded ? (
        <div className="mt-2 flex flex-col gap-2">
          <div className="flex flex-col gap-2">
            {nodes.length === 0 ? <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "chains.noChains")}</p> : null}
            {orderedNodes.map((node) => {
              const email = node.emailId === null ? undefined : emailsById.get(node.emailId);
              return (
                <div key={node.id} className="ci-chain-node flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-1 text-[10px] text-[var(--ci-text-muted)]">
                    <span>{formatDate(node.occurredAt)}</span>
                    {node.emailId === null ? (
                      <span className="ci-status-pill">{node.source === "copilot" ? uiT(locale, "chains.copilotSource") : uiT(locale, "chains.manualSource")}</span>
                    ) : null}
                    {node.stageAfter !== undefined ? (
                      <EventChainStatusBadge locale={locale} stage={node.stageAfter} label={node.statusLabelAfter} />
                    ) : null}
                  </div>
                  <p className="text-xs font-medium">{node.title}</p>
                  {node.note !== undefined && node.note.trim().length > 0 ? <p className="text-[11px] text-[var(--ci-text-secondary)]">{node.note}</p> : null}
                  {email !== undefined ? <p className="text-[10px] text-[var(--ci-text-muted)]">{email.sender}</p> : null}
                  <div className="flex flex-wrap gap-1">
                    {node.emailId !== null ? (
                      <>
                        <button type="button" className={BUTTON} onClick={() => viewInInbox(node.emailId as string)}>{uiT(locale, "chains.openInInbox")}</button>
                        <button type="button" className={BUTTON} onClick={() => void removeEmail(node.emailId as string)}>{uiT(locale, "chains.unbindEmail")}</button>
                      </>
                    ) : (
                      <button type="button" className={BUTTON} onClick={() => void removeNode(node.id)}>{uiT(locale, "chains.deleteNode")}</button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {adding ? (
            <div className="flex flex-col gap-1 border border-[var(--ci-border-default)] p-2">
              <input value={progressTitle} onChange={(event) => setProgressTitle(event.target.value)} placeholder={uiT(locale, "chains.standaloneTitlePlaceholder")} className={FIELD} />
              <input value={progressNote} onChange={(event) => setProgressNote(event.target.value)} placeholder={uiT(locale, "chains.standaloneNotePlaceholder")} className={FIELD} />
              <select value={progressStage} onChange={(event) => setProgressStage(event.target.value as "" | CanonicalEventStage)} className={FIELD}>
                <option value="">{uiT(locale, "chains.stageUpdate")}</option>
                {CANONICAL_EVENT_STAGES.map((stage) => (
                  <option key={stage} value={stage}>{defaultStageLabel(stage, locale)}</option>
                ))}
              </select>
              <input value={progressLabel} onChange={(event) => setProgressLabel(event.target.value)} placeholder={uiT(locale, "chains.statusLabelPlaceholder")} className={FIELD} />
              <div className="flex gap-1">
                <button type="button" className="ci-btn ci-btn-primary ci-btn-sm" onClick={() => void addProgress()}>{uiT(locale, "chains.add")}</button>
                <button type="button" className={BUTTON} onClick={() => setAdding(false)}>{uiT(locale, "chains.cancel")}</button>
              </div>
            </div>
          ) : (
            <button type="button" className={BUTTON} data-testid={`add-standalone-node-btn-${chain.id}`} onClick={() => setAdding(true)}>{uiT(locale, "chains.addStandalone")}</button>
          )}
          <div className="flex flex-wrap items-center gap-1">
            <select data-testid={`move-chain-project-select-${chain.id}`} value={chain.projectId ?? ""} onChange={(event) => void moveTo(event.target.value)} className={`${FIELD} max-w-48`}>
              <option value="">{uiT(locale, "chains.moveToFree")}</option>
              {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
            </select>
            <select data-testid={`merge-chain-select-${chain.id}`} value="" onChange={(event) => void mergeInto(event.target.value)} className={`${FIELD} max-w-48`}>
              <option value="">{uiT(locale, "chains.mergeInto")}</option>
              {allChains.filter((entry) => entry.id !== chain.id).map((entry) => <option key={entry.id} value={entry.id}>{entry.title}</option>)}
            </select>
            <button type="button" className={BUTTON} onClick={() => { setRenameDraft(chain.title); setRenaming(true); }}>{uiT(locale, "chains.renameChain")}</button>
          </div>
        </div>
      ) : null}
      {manageOpen ? (
        <EventChainManageModal
          locale={locale}
          chain={chain}
          nodes={nodes}
          allChains={allChains}
          projects={projects}
          outputLanguage={outputLanguage}
          open
          onClose={() => setManageOpen(false)}
          onChanged={onChanged}
        />
      ) : null}
    </article>
  );
}

export function EventChainListPanel({
  locale,
  chains,
  archivedChains = [],
  nodesByChain,
  projects,
  allChains,
  emailsById,
  sortMode,
  viewProjectId,
  onChanged,
  outputLanguage = "en-US",
  chainMode = "auto",
}: EventChainListPanelProps) {
  const [nodeTimeOrder, setNodeTimeOrder] = useState<"asc" | "desc">("asc");
  const [search, setSearch] = useState("");
  const [stageFilter, setStageFilter] = useState<"all" | CanonicalEventStage>("all");
  const [visibleLimit, setVisibleLimit] = useState(CHAINS_PAGE_CHUNK_SIZE);
  const [showArchived, setShowArchived] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [deleteConfirmIds, setDeleteConfirmIds] = useState<string[] | null>(null);
  const [deleteProgress, setDeleteProgress] = useState<BatchProgress | null>(null);
  const [undoSnapshot, setUndoSnapshot] = useState<DeletedEventChainsSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [moveTarget, setMoveTarget] = useState("");
  const lastClickedIndexRef = useRef<number | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadGateRef = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshedDone, setRefreshedDone] = useState(false);
  const refreshTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (refreshTimerRef.current !== null) {
      clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    const valid = new Set<string>();
    for (const chain of chains) valid.add(chain.id);
    for (const chain of archivedChains) valid.add(chain.id);
    setSelectedIds((previous) => {
      const next = previous.filter((id) => valid.has(id));
      return next.length === previous.length ? previous : next;
    });
    setDeleteConfirmIds((previous) => {
      if (previous === null) return previous;
      const next = previous.filter((id) => valid.has(id));
      if (next.length === 0) return null;
      return next.length === previous.length ? previous : next;
    });
  }, [chains, archivedChains]);

  function handleRefresh(): void {
    if (refreshing) return;
    setRefreshedDone(false);
    setRefreshing(true);
    void forceRefreshWorkspace({ broadcast: false, source: "manual" }).finally(() => {
      setRefreshing(false);
      setRefreshedDone(true);
      if (refreshTimerRef.current !== null) clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = setTimeout(() => {
        refreshTimerRef.current = null;
        setRefreshedDone(false);
      }, 1200);
    });
  }

  const archivedList = sortPartitionedChains(archivedChains, sortMode);
  const sourceChains = showArchived ? archivedList : chains;

  function mergeSnapshots(left: DeletedEventChainsSnapshot, right: DeletedEventChainsSnapshot): DeletedEventChainsSnapshot {
    return {
      deletedChains: [...left.deletedChains, ...right.deletedChains],
      deletedNodes: [...left.deletedNodes, ...right.deletedNodes],
      previousSuppressions: [...left.previousSuppressions, ...right.previousSuppressions],
      addedSuppressionIds: [...left.addedSuppressionIds, ...right.addedSuppressionIds],
      affectedItemFlags: [...left.affectedItemFlags, ...right.affectedItemFlags],
    };
  }

  function titleOf(chainId: string): string {
    return allChains.find((entry) => entry.id === chainId)?.title
      ?? chains.find((entry) => entry.id === chainId)?.title
      ?? archivedChains.find((entry) => entry.id === chainId)?.title
      ?? chainId;
  }

  function openDeleteConfirm(ids: readonly string[]): void {
    if (ids.length === 0) return;
    setUndoSnapshot(null);
    setDeleteProgress(null);
    setDeleteConfirmIds([...ids]);
  }

  async function move(chainId: string, direction: -1 | 1): Promise<void> {
    const next = reorderChainsInPartition(chains, chainId, direction);
    for (const chain of next) {
      const before = chains.find((entry) => entry.id === chain.id);
      if (before !== undefined && before.manualRank !== chain.manualRank) {
        await setChainManualRank(store, chain.id, chain.manualRank);
      }
    }
    onChanged();
  }

  async function runDelete(ids: readonly string[]): Promise<void> {
    if (ids.length === 0 || busy) return;
    setBusy(true);
    setDeleteProgress({ done: 0, total: ids.length });
    try {
      let merged: DeletedEventChainsSnapshot = {
        deletedChains: [], deletedNodes: [], previousSuppressions: [], addedSuppressionIds: [], affectedItemFlags: [],
      };
      for (let offset = 0; offset < ids.length; offset += DELETE_CHUNK_SIZE) {
        const slice = ids.slice(offset, offset + DELETE_CHUNK_SIZE);
        const snapshot = await deleteEventChains(store, slice);
        merged = mergeSnapshots(merged, snapshot);
        setDeleteProgress({ done: Math.min(offset + slice.length, ids.length), total: ids.length });
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
      setDeleteConfirmIds(null);
      if (merged.deletedChains.length > 0) {
        setUndoSnapshot(merged);
        setSelectedIds([]);
        setBatchMode(false);
        onChanged();
      }
    } finally {
      setBusy(false);
      setDeleteProgress(null);
    }
  }
  async function undoDelete(): Promise<void> {
    if (undoSnapshot === null) return;
    setBusy(true);
    try {
      await restoreDeletedEventChains(store, undoSnapshot);
      setUndoSnapshot(null);
      onChanged();
    } finally {
      setBusy(false);
    }
  }
  async function batchArchive(archived: boolean): Promise<void> {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      for (const id of selectedIds) await archiveEventChain(store, id, archived);
      setSelectedIds([]);
      onChanged();
    } finally {
      setBusy(false);
    }
  }
  async function batchMove(): Promise<void> {
    if (selectedIds.length === 0) return;
    setBusy(true);
    try {
      for (const id of selectedIds) await moveChainToProject(store, id, moveTarget.length > 0 ? moveTarget : null);
      setSelectedIds([]);
      onChanged();
    } finally {
      setBusy(false);
    }
  }
  async function singleArchive(chainId: string, archived: boolean): Promise<void> {
    await archiveEventChain(store, chainId, archived);
    onChanged();
  }
  function toggleSelect(id: string, index: number, shift: boolean): void {
    const ids = visible.map((chain) => chain.id);
    if (shift && lastClickedIndexRef.current !== null) {
      const start = Math.min(lastClickedIndexRef.current, index);
      const end = Math.max(lastClickedIndexRef.current, index);
      const range = ids.slice(start, end + 1);
      setSelectedIds((current) => {
        const set = new Set(current);
        const shouldSelect = !set.has(id);
        for (const rangeId of range) {
          if (shouldSelect) set.add(rangeId);
          else set.delete(rangeId);
        }
        return [...set];
      });
    } else {
      setSelectedIds((current) => (current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id]));
    }
    lastClickedIndexRef.current = index;
  }

  const query = search.trim().toLowerCase();
  const nodeTextOf = (chain: EventChainRecord): string => {
    const nodes = nodesByChain.get(chain.id) ?? [];
    return nodes.map((node) => `${node.title} ${node.note ?? ""}`).join(" ").toLowerCase();
  };
  const filtered = sourceChains.filter((chain) => {
    if (stageFilter !== "all" && chain.canonicalStage !== stageFilter) return false;
    if (query.length === 0) return true;
    if ([chain.title, chain.topicKey, chain.statusLabel].join(" ").toLowerCase().includes(query)) return true;
    return nodeTextOf(chain).includes(query);
  });
  const ordered = sortPartitionedChains([...filtered], sortMode);
  const visible = ordered.slice(0, visibleLimit);
  const loadMore = (): void => {
    const now = Date.now();
    if (now - loadGateRef.current < CHAINS_LOAD_GATE_MS) return;
    loadGateRef.current = now;
    setVisibleLimit((current) => (current >= ordered.length ? current : Math.min(current + CHAINS_PAGE_CHUNK_SIZE, ordered.length)));
  };

  useEffect(() => {
    setVisibleLimit(CHAINS_PAGE_CHUNK_SIZE);
    loadGateRef.current = 0;
    let node: HTMLElement | null = rootRef.current?.parentElement ?? null;
    while (node !== null) {
      const overflow = window.getComputedStyle(node).overflowY;
      if (overflow === "auto" || overflow === "scroll" || node.className.includes("overflow-y-auto") || node.className.includes("overflow-auto")) break;
      node = node.parentElement;
    }
    if (node !== null) node.scrollTop = 0;
  }, [viewProjectId, sortMode, search, stageFilter, chainMode, showArchived]);

  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (sentinel === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: "0px 0px 200px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [ordered.length, visibleLimit, viewProjectId, sortMode, search, stageFilter, chainMode, showArchived]);

  useEffect(() => {
    let node: HTMLElement | null = rootRef.current?.parentElement ?? null;
    while (node !== null) {
      const overflow = window.getComputedStyle(node).overflowY;
      if (overflow === "auto" || overflow === "scroll" || node.className.includes("overflow-y-auto") || node.className.includes("overflow-auto")) break;
      node = node.parentElement;
    }
    if (node === null) return;
    const container: HTMLElement = node;
    const onScroll = (): void => {
      if (container.scrollHeight - container.scrollTop - container.clientHeight <= 200) loadMore();
    };
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => container.removeEventListener("scroll", onScroll);
  }, [ordered.length, search, stageFilter, sortMode, showArchived]);

  if (chains.length === 0 && archivedList.length === 0) {
    return <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)]">{viewProjectId === null ? uiT(locale, "chains.emptyFree") : uiT(locale, "chains.emptyProject")}</p>;
  }

  const deleteTitles = (deleteConfirmIds ?? []).map(titleOf);
  return (
    <div ref={rootRef} className="flex flex-col gap-2">
      <div data-testid="chains-sticky-toolbar" className="sticky top-0 z-20 flex flex-col gap-2 border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-app)] py-2">
        <div className="flex flex-wrap items-center gap-1">
          <input
            data-testid="chains-search-input"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={uiT(locale, "chains.searchPlaceholder")}
            className={`${CONTROL_FIELD} min-w-0 flex-1`}
          />
          <select
            data-testid="chains-stage-filter-select"
            value={stageFilter}
            onChange={(event) => setStageFilter(event.target.value === "all" ? "all" : event.target.value as CanonicalEventStage)}
            className={CONTROL_FIELD}
          >
            <option value="all">{uiT(locale, "chains.stageFilterAll")}</option>
            {CANONICAL_EVENT_STAGES.map((stage) => (
              <option key={stage} value={stage}>{defaultStageLabel(stage, locale)}</option>
            ))}
          </select>
          <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "chains.totalCount", { count: chains.length })}</span>
          <button
            type="button"
            data-testid="chains-toggle-archived-btn"
            className={BUTTON}
            onClick={() => { setShowArchived((value) => !value); setSelectedIds([]); setBatchMode(false); }}
          >
            {uiT(locale, "chains.archivedToggle", { count: archivedList.length })}
          </button>
          {!showArchived ? (
            <button
              type="button"
              data-testid="chains-batch-select-btn"
              className={BUTTON}
              onClick={() => { setBatchMode((value) => !value); setSelectedIds([]); lastClickedIndexRef.current = null; }}
            >
              {uiT(locale, batchMode ? "chains.batchSelectExit" : "chains.batchSelect")}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="chain-node-time-order-btn"
            title={uiT(locale, "chains.nodeTimeOrderHint")}
            className={BUTTON}
            onClick={() => setNodeTimeOrder((value) => value === "asc" ? "desc" : "asc")}
          >
            {uiT(locale, nodeTimeOrder === "asc" ? "chains.nodeTimeOrderAsc" : "chains.nodeTimeOrderDesc")}
          </button>
          <button
            type="button"
            data-testid="projects-refresh-view-btn"
            title={uiT(locale, "top.refreshViewHint")}
            aria-label={uiT(locale, "top.refreshViewHint")}
            className={BUTTON}
            onClick={handleRefresh}
          >
            {refreshedDone ? "✓" : <RefreshCw size={12} className={refreshing ? "animate-spin" : ""} />}
          </button>
        </div>
        {batchMode && !showArchived ? (
          <div data-testid="chains-batch-bar" className="flex flex-wrap items-center gap-1 border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] p-2 text-[11px]">
            <span className="font-medium">{uiT(locale, "chains.selectedCount", { count: selectedIds.length })}</span>
            <button type="button" className={BUTTON} data-testid="chains-select-all-btn" onClick={() => setSelectedIds(ordered.map((chain) => chain.id))}>{uiT(locale, "chains.selectAllCount", { count: ordered.length })}</button>
            <button type="button" className={BUTTON} data-testid="chains-clear-select-btn" onClick={() => setSelectedIds([])}>{uiT(locale, "chains.clearSelection")}</button>
            <button type="button" className={DANGER} data-testid="chains-batch-delete-btn" disabled={busy || selectedIds.length === 0} onClick={() => openDeleteConfirm(selectedIds)}>{uiT(locale, "chains.batchDeleteCount", { count: selectedIds.length })}</button>
            <button type="button" className={BUTTON} data-testid="chains-batch-archive-btn" disabled={busy || selectedIds.length === 0} onClick={() => void batchArchive(true)}>{uiT(locale, "chains.batchArchive")}</button>
            <button type="button" className={BUTTON} data-testid="chains-batch-unarchive-btn" disabled={busy || selectedIds.length === 0} onClick={() => void batchArchive(false)}>{uiT(locale, "chains.batchUnarchive")}</button>
            <select data-testid="chains-batch-move-select" value={moveTarget} onChange={(event) => setMoveTarget(event.target.value)} className={CONTROL_FIELD}>
              <option value="">{uiT(locale, "chains.moveToFree")}</option>
              {projects.map((entry) => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
            </select>
            <button type="button" className={BUTTON} data-testid="chains-batch-move-btn" disabled={busy || selectedIds.length === 0} onClick={() => void batchMove()}>{uiT(locale, "chains.batchMove")}</button>
          </div>
        ) : null}
      </div>
      {visible.length === 0 ? <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "chains.emptyFiltered")}</p> : null}
      {visible.map((chain, index) => (
        <ChainCard
          key={chain.id}
          chain={chain}
          nodes={nodesByChain.get(chain.id) ?? []}
          locale={locale}
          projects={projects}
          allChains={allChains}
          emailsById={emailsById}
          onChanged={onChanged}
          onMove={(chainId, direction) => void move(chainId, direction)}
          nodeTimeOrder={nodeTimeOrder}
          outputLanguage={outputLanguage}
          archived={showArchived}
          batchMode={batchMode && !showArchived}
          selected={selectedIds.includes(chain.id)}
          index={index}
          onToggleSelect={toggleSelect}
          onDelete={(id) => openDeleteConfirm([id])}
          onArchive={(id, archived) => void singleArchive(id, archived)}
        />
      ))}
      {visible.length < ordered.length ? <div ref={sentinelRef} data-testid="chains-load-more-sentinel" className="h-px w-full" /> : null}
      {deleteConfirmIds !== null ? (
        <ConfirmDeleteModal
          locale={locale}
          title={uiT(locale, "chains.deleteConfirmTitle")}
          countLabel={uiT(locale, "chains.deleteCountNote", { count: deleteConfirmIds.length })}
          items={deleteTitles}
          safetyNote={uiT(locale, "chains.deleteSafetyHint")}
          confirmLabel={uiT(locale, "chains.confirmDelete")}
          cancelLabel={uiT(locale, "chains.cancel")}
          busy={busy}
          progress={deleteProgress}
          testId="chains-delete-confirm"
          confirmBtnTestId="chains-confirm-delete-btn"
          cancelBtnTestId="chains-cancel-delete-btn"
          onConfirm={() => { if (deleteConfirmIds !== null) void runDelete(deleteConfirmIds); }}
          onCancel={() => { if (!busy) setDeleteConfirmIds(null); }}
        />
      ) : null}
      {undoSnapshot !== null ? (
        <ActionUndoToast
          locale={locale}
          message={uiT(locale, "chains.deletedBanner", { count: undoSnapshot.deletedChains.length })}
          undoLabel={uiT(locale, "chains.undoDelete")}
          onUndo={() => void undoDelete()}
          onDismiss={() => setUndoSnapshot(null)}
          testId="chains-undo-banner"
          undoBtnTestId="chains-undo-delete-btn"
          dismissBtnTestId="chains-dismiss-toast-btn"
        />
      ) : null}
    </div>
  );
}