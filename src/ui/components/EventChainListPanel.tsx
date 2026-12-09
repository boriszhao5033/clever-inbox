import { useState } from "react";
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
  EventChainRecord,
  EventChainSortMode,
  EventNodeRecord,
  LocaleCode,
  StoredEmail,
} from "../../index";
import {
  addStandaloneEventNode,
  archiveEventChain,
  deleteStandaloneNode,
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
import { EventChainStatusBadge } from "./EventChainStatusBadge";
import { EventChainManageModal } from "./EventChainManageModal";

export interface EventChainListPanelProps {
  locale: LocaleCode;
  chains: readonly EventChainRecord[];
  nodesByChain: ReadonlyMap<string, readonly EventNodeRecord[]>;
  projects: readonly TrackedProject[];
  allChains: readonly EventChainRecord[];
  emailsById: ReadonlyMap<string, StoredEmail>;
  sortMode: EventChainSortMode;
  viewProjectId: string | null;
  onChanged: () => void;
  outputLanguage?: string;
}

const BUTTON = "ci-btn ci-btn-xs";
const FIELD = "w-full border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)]";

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
}

function formatDate(ts: number): string {
  return new Date(ts).toLocaleString();
}

function ChainCard({ chain, nodes, locale, projects, allChains, emailsById, onChanged, onMove, nodeTimeOrder, outputLanguage }: ChainCardProps) {
  const [manageOpen, setManageOpen] = useState(false);
  const orderedNodes = sortEventNodesChronologically(nodes, nodeTimeOrder);
  const [expanded, setExpanded] = useState(false);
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
  async function archive(): Promise<void> {
    await archiveEventChain(store, chain.id, true);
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
            <button type="button" className={BUTTON} onClick={() => void archive()}>{uiT(locale, "chains.archiveChain")}</button>
          </div>
        </div>
      ) : null}
      <EventChainManageModal
        locale={locale}
        chain={chain}
        nodes={nodes}
        allChains={allChains}
        projects={projects}
        outputLanguage={outputLanguage}
        open={manageOpen}
        onClose={() => setManageOpen(false)}
        onChanged={onChanged}
      />
    </article>
  );
}

export function EventChainListPanel({
  locale,
  chains,
  nodesByChain,
  projects,
  allChains,
  emailsById,
  sortMode,
  viewProjectId,
  onChanged,
  outputLanguage = "en-US",
}: EventChainListPanelProps) {
  const [nodeTimeOrder, setNodeTimeOrder] = useState<"asc" | "desc">("asc");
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
  if (chains.length === 0) {
    return <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)]">{viewProjectId === null ? uiT(locale, "chains.emptyFree") : uiT(locale, "chains.emptyProject")}</p>;
  }
  const ordered = [...chains];
  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-center justify-end">
        <button
          type="button"
          data-testid="chain-node-time-order-btn"
          title={uiT(locale, "chains.nodeTimeOrderHint")}
          className={BUTTON}
          onClick={() => setNodeTimeOrder((value) => value === "asc" ? "desc" : "asc")}
        >
          {uiT(locale, nodeTimeOrder === "asc" ? "chains.nodeTimeOrderAsc" : "chains.nodeTimeOrderDesc")}
        </button>
      </div>
      {sortPartitionedChains(ordered, sortMode).map((chain) => (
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
        />
      ))}
    </div>
  );
}
