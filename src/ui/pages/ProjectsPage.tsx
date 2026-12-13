import { useEffect, useRef, useState } from "react";
import {
  CANONICAL_EVENT_STAGES,
  computeProjectEffectiveStatus,
  defaultStageLabel,
  sortPartitionedChains,
  uiT,
  type CanonicalEventStage,
  type EventChainRecord,
  type EventChainGenerationMode,
  type EventChainSortMode,
  type EventNodeRecord,
  type ExtractedItem,
  type LocaleCode,
  type ProjectEffectiveStatus,
  type Rule,
  type StoredEmail,
} from "../../index";
import { EventChainListPanel } from "../components/EventChainListPanel";
import { EventChainStatusBadge } from "../components/EventChainStatusBadge";
import { ProjectComparisonTable } from "../components/ProjectComparisonTable";
import { ProjectManualAdjustDrawer } from "../components/ProjectManualAdjustDrawer";
import { ProjectSetSidebar } from "../components/ProjectSetSidebar";
import { ResizablePane } from "../components/ResizablePane";
import { TagBadgeGroup } from "../components/TagBadgeGroup";
import { TagColorPicker } from "../components/TagColorPicker";
import { VerifiedFieldPill } from "../components/VerifiedFieldPill";
import {
  addStandaloneEventNode,
  cleanJunkEventChains,
  createEventChain,
  previewJunkEventChains,
  solidifyChainSort,
  sortEventNodesChronologically,
  type JunkEventChainPreview,
} from "../services/eventChainService";
import { store, updateGlobalPreferences } from "../services/runtime";
import { projectActions, resolveProjectEmails, useProjectState } from "../state/projectStore";
import { forceRefreshWorkspace, useMergedWorkspaceItems, useWorkspaceLiveData } from "../state/workspaceLiveStore";
import { uiActions, useUiState } from "../state/uiStore";
export { CHAINS_PAGE_CHUNK_SIZE } from "../components/EventChainListPanel";

type ProjectView = "chains" | "timeline" | "comparison";
export interface ProjectsPageProps { locale: LocaleCode; }
const BUTTON = "ci-btn ci-btn-xs";
const FIELD = "border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)] dark:focus:border-[var(--ci-border-focus)]";
const TAB = "ci-seg-btn";
const FREE_CHAINS_ID = "__free_chains__";

export function ProjectsPage({ locale }: ProjectsPageProps) {
  const workspace = useWorkspaceLiveData();
  const { itemsByEmail } = useMergedWorkspaceItems();
  const projects = useProjectState();
  const uiState = useUiState();
  const [view, setView] = useState<ProjectView>("chains");
  const [activeId, setActiveId] = useState<string | null>(() => uiState.viewportContext.active_project_id);
  const [showAdjust, setShowAdjust] = useState(false);
  const [setDraft, setSetDraft] = useState("");
  const [sortMode, setSortMode] = useState<EventChainSortMode>("manual");
  const [creatingChain, setCreatingChain] = useState(false);
  const [newChainTitle, setNewChainTitle] = useState("");
  const [quickAddOpen, setQuickAddOpen] = useState(false);
  const [quickChainId, setQuickChainId] = useState("");
  const [quickTitle, setQuickTitle] = useState("");
  const [quickNote, setQuickNote] = useState("");
  const [junkPreview, setJunkPreview] = useState<JunkEventChainPreview[] | null>(null);
  const [, setRevision] = useState(0);
  const onChanged = (): void => {
    setRevision((value) => value + 1);
    void forceRefreshWorkspace();
  };

  useEffect(() => {
    if (activeId === FREE_CHAINS_ID) return;
    if (activeId !== null && projects.some((project) => project.id === activeId)) return;
    setActiveId(projects[0]?.id ?? FREE_CHAINS_ID);
  }, [activeId, projects]);
  useEffect(() => {
    uiActions.setViewportContext({ active_project_id: activeId === FREE_CHAINS_ID ? null : activeId });
  }, [activeId]);
  useEffect(() => {
    const active = projects.find((entry) => entry.id === activeId);
    setSetDraft(active?.setName ?? "");
  }, [activeId, projects]);
  useEffect(() => {
    const chainIds = new Set((workspace?.eventChains ?? []).map((chain) => chain.id));
    if (quickChainId.length > 0 && !chainIds.has(quickChainId)) setQuickChainId("");
    if (junkPreview !== null) {
      const filtered = junkPreview.filter((entry) => chainIds.has(entry.chain.id));
      if (filtered.length !== junkPreview.length) setJunkPreview(filtered.length === 0 ? null : filtered);
    }
  }, [workspace, quickChainId, junkPreview]);

  if (workspace === undefined) {
    return <main className="flex h-full items-center justify-center bg-[var(--ci-bg-canvas)] text-xs text-[var(--ci-text-muted)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "common.loading")}</main>;
  }

  const emails = workspace.emails;
  const items = workspace.items;
  const config = workspace.config;
  const chainRows = workspace.eventChains;
  const nodeRows = workspace.eventNodes;
  if (config === undefined) {
    return <main className="flex h-full items-center justify-center bg-[var(--ci-bg-canvas)] text-xs text-[var(--ci-text-muted)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "common.loading")}</main>;
  }
  const outputLanguage = config.global.output_language;
  const emailsById = new Map<string, StoredEmail>();
  for (const email of emails) emailsById.set(email.id, email);
  const rules = config.rules;
  const project = projects.find((entry) => entry.id === activeId) ?? null;
  const linkedEmails: StoredEmail[] = project === null ? [] : resolveProjectEmails(project, emails, itemsByEmail);
  const setNames = [...new Set(projects.map((entry) => entry.setName?.trim() ?? "").filter((value) => value.length > 0))].sort();

  const visibleChains: EventChainRecord[] = chainRows.filter((chain) => chain.isArchived !== true);
  const nodesByChain = new Map<string, EventNodeRecord[]>();
  for (const node of nodeRows) {
    const bucket = nodesByChain.get(node.chainId);
    if (bucket === undefined) nodesByChain.set(node.chainId, [node]); else bucket.push(node);
  }
  for (const [chainId, chainNodes] of nodesByChain) nodesByChain.set(chainId, sortEventNodesChronologically(chainNodes, "asc"));
  const projectStatuses = new Map<string, ProjectEffectiveStatus>();
  for (const entry of projects) {
    projectStatuses.set(entry.id, computeProjectEffectiveStatus(
      entry,
      visibleChains.filter((chain) => chain.projectId === entry.id),
      locale,
    ));
  }
  const freeChains = sortPartitionedChains(visibleChains.filter((chain) => chain.projectId === null), sortMode);
  const projectChains = project === null ? [] : sortPartitionedChains(visibleChains.filter((chain) => chain.projectId === project.id), sortMode);
  const currentChains = activeId === FREE_CHAINS_ID ? freeChains : projectChains;
  const archivedChainRows = chainRows.filter((chain) => chain.isArchived === true);
  const freeArchivedChains = sortPartitionedChains(archivedChainRows.filter((chain) => chain.projectId === null), sortMode);
  const projectArchivedChains = project === null ? [] : sortPartitionedChains(archivedChainRows.filter((chain) => chain.projectId === project.id), sortMode);

  function saveSetName(): void {
    if (project === null) return;
    projectActions.setProjectSet(project.id, setDraft.trim());
  }
  function openCopilotTable(): void {
    const prompt = project === null ? "Organize the active project comparison table." : `Organize the comparison table for project: ${project.name}`;
    window.dispatchEvent(new CustomEvent("ci:copilot-prefill", { detail: { prompt } }));
  }
  function viewInInbox(emailId: string): void {
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: emailId });
  }
  async function createChain(): Promise<void> {
    const title = newChainTitle.trim();
    if (title.length === 0) return;
    await createEventChain(store, {
      title,
      projectId: activeId === FREE_CHAINS_ID ? null : activeId,
      outputLanguage: outputLanguage,
    });
    setNewChainTitle("");
    setCreatingChain(false);
    onChanged();
  }
  async function quickAdd(): Promise<void> {
    const title = quickTitle.trim();
    if (title.length === 0) return;
    if (quickChainId.length > 0) {
      await addStandaloneEventNode(store, {
        chainId: quickChainId,
        title,
        note: quickNote,
        source: "manual",
        outputLanguage: outputLanguage,
      });
    } else {
      await addStandaloneEventNode(store, {
        title,
        note: quickNote,
        chainTitle: title,
        projectId: activeId === FREE_CHAINS_ID ? null : activeId,
        source: "manual",
        outputLanguage: outputLanguage,
      });
    }
    setQuickTitle("");
    setQuickNote("");
    setQuickAddOpen(false);
    onChanged();
  }
  async function applySort(): Promise<void> {
    await solidifyChainSort(store, sortMode);
    onChanged();
  }

  async function openJunkPreview(): Promise<void> {
    const preview = await previewJunkEventChains(store);
    setJunkPreview(preview);
  }
  async function confirmJunkCleanup(): Promise<void> {
    await cleanJunkEventChains(store);
    setJunkPreview(null);
    onChanged();
  }
  function setChainMode(mode: EventChainGenerationMode): void {
    void updateGlobalPreferences({ event_chain_mode: mode });
  }
  function renderModeToolbar(prefix: "settings" | "projects"): JSX.Element {
    const value: EventChainGenerationMode = config?.global.event_chain_mode ?? "auto";
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "chains.modeLabel")}</span>
        <select
          data-testid={prefix === "settings" ? "settings-event-chain-mode-select" : "projects-event-chain-mode-select"}
          value={value}
          onChange={(event) => setChainMode(event.target.value === "update_only" ? "update_only" : "auto")}
          className={FIELD}
        >
          <option value="auto">{uiT(locale, "chains.modeAuto")}</option>
          <option value="update_only">{uiT(locale, "chains.modeUpdateOnly")}</option>
        </select>
        <button type="button" data-testid="clean-junk-chains-btn" className={BUTTON} onClick={() => void openJunkPreview()}>{uiT(locale, "chains.cleanJunk")}</button>
      </div>
    );
  }
  function renderSortToolbar(): JSX.Element {
    return (
      <div className="flex flex-wrap items-center gap-1">
        <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "chains.sortMode")}</span>
        <select data-testid="chains-sort-mode-select" value={sortMode} onChange={(event) => setSortMode(event.target.value as EventChainSortMode)} className={FIELD}>
          <option value="manual">{uiT(locale, "chains.sortManual")}</option>
          <option value="urgency">{uiT(locale, "chains.sortUrgency")}</option>
          <option value="recent">{uiT(locale, "chains.sortRecent")}</option>
        </select>
        <button type="button" data-testid="chains-apply-sort-btn" className={BUTTON} onClick={() => void applySort()}>{uiT(locale, "chains.applySort")}</button>
      </div>
    );
  }
  function renderChainForms(): JSX.Element {
    return (
      <>
        {creatingChain ? (
          <div className="flex flex-wrap items-center gap-1">
            <input value={newChainTitle} onChange={(event) => setNewChainTitle(event.target.value)} placeholder={uiT(locale, "chains.chainTitlePlaceholder")} className={`${FIELD} min-w-0 flex-1`} />
            <button type="button" className={BUTTON} onClick={() => void createChain()}>{uiT(locale, "chains.create")}</button>
            <button type="button" className={BUTTON} onClick={() => setCreatingChain(false)}>{uiT(locale, "chains.cancel")}</button>
          </div>
        ) : null}
        {quickAddOpen ? (
          <div className="flex flex-col gap-1 border border-[var(--ci-border-default)] p-2">
            <select value={quickChainId} onChange={(event) => setQuickChainId(event.target.value)} className={FIELD}>
              <option value="">{uiT(locale, "chains.newChainTitle")}</option>
              {currentChains.map((chain) => <option key={chain.id} value={chain.id}>{chain.title}</option>)}
            </select>
            <input value={quickTitle} onChange={(event) => setQuickTitle(event.target.value)} placeholder={uiT(locale, "chains.standaloneTitlePlaceholder")} className={FIELD} />
            <input value={quickNote} onChange={(event) => setQuickNote(event.target.value)} placeholder={uiT(locale, "chains.standaloneNotePlaceholder")} className={FIELD} />
            <div className="flex gap-1">
              <button type="button" className="ci-btn ci-btn-primary ci-btn-sm" onClick={() => void quickAdd()}>{uiT(locale, "chains.add")}</button>
              <button type="button" className={BUTTON} onClick={() => setQuickAddOpen(false)}>{uiT(locale, "chains.cancel")}</button>
            </div>
          </div>
        ) : null}
      </>
    );
  }

  return (
    <main className="flex h-full min-h-0 bg-[var(--ci-bg-app)] text-[var(--ci-text-primary)]">
      <ResizablePane storageKey="ci.pane.projects" side="left" defaultWidth={240} minWidth={200} maxWidth={360} locale={locale} title={uiT(locale, "projects.listTitle")}>
        <ProjectSetSidebar
          projects={projects}
          activeId={activeId}
          rules={rules}
          locale={locale}
          onSelect={setActiveId}
          onSelectFree={() => setActiveId(FREE_CHAINS_ID)}
          freeChainCount={freeChains.length}
          projectStatuses={projectStatuses}
          sortMode={sortMode}
        />
      </ResizablePane>
      <div className="flex min-w-0 flex-1 flex-col">
        {activeId === FREE_CHAINS_ID ? (
          <>
            <header className="flex shrink-0 flex-col gap-2 border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-4 py-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h1 className="truncate text-sm font-semibold tracking-tight">{uiT(locale, "chains.freeEventChains")}</h1>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" data-testid="new-event-chain-btn" className={BUTTON} onClick={() => setCreatingChain((value) => !value)}>{uiT(locale, "chains.newChain")}</button>
                  <button type="button" className={BUTTON} onClick={() => setQuickAddOpen((value) => !value)}>{uiT(locale, "chains.addStandalone")}</button>
                  {renderModeToolbar("projects")}
                  {renderSortToolbar()}
                </div>
              </div>
              {renderChainForms()}
            </header>
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              <EventChainListPanel
                locale={locale}
                chains={freeChains}
                archivedChains={freeArchivedChains}
                nodesByChain={nodesByChain}
                projects={projects}
                allChains={visibleChains}
                emailsById={emailsById}
                sortMode={sortMode}
                viewProjectId={null}
                chainMode={config.global.event_chain_mode}
                onChanged={onChanged}
              />
            </div>
          </>
        ) : project === null ? (
          <div className="p-6 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyProjects")}</div>
        ) : (
          <>
            <header className="flex shrink-0 flex-col gap-2 border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-header)] px-4 py-2">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h1 className="flex items-center gap-2 truncate text-sm font-semibold tracking-tight">
                    <span className="truncate">{project.name}</span>
                    <EventChainStatusBadge
                      locale={locale}
                      stage={project.manualStage ?? projectStatuses.get(project.id)?.stage ?? "planning"}
                      label={project.manualStage !== null && project.manualStage !== undefined ? project.manualStatusLabel : projectStatuses.get(project.id)?.label}
                      testId="project-header-status-badge"
                      title={uiT(locale, "chains.projectBadgeHint")}
                    />
                  </h1>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--ci-text-muted)]">{project.description || uiT(locale, "projects.descPlaceholder")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <div className="ci-seg-group" role="group">
                    <button type="button" onClick={() => setView("chains")} className={`${TAB} ${view === "chains" ? "ci-seg-btn-active" : ""}`}>{uiT(locale, "chains.chainsView")}</button>
                    <button type="button" onClick={() => setView("timeline")} className={`${TAB} ${view === "timeline" ? "ci-seg-btn-active" : ""}`}>{uiT(locale, "projects.timeline")}</button>
                    <button type="button" onClick={() => setView("comparison")} className={`${TAB} ${view === "comparison" ? "ci-seg-btn-active" : ""}`}>{uiT(locale, "projects.comparison")}</button>
                  </div>
                  <button type="button" onClick={openCopilotTable} className={BUTTON}>{uiT(locale, "projects.askCopilotTable")}</button>
                  <button type="button" onClick={() => setShowAdjust((value) => !value)} aria-pressed={showAdjust} className={BUTTON}>{uiT(locale, "projects.manualAdjust")}</button>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <input value={setDraft} onChange={(event) => setSetDraft(event.target.value)} placeholder={uiT(locale, "projects.setPlaceholder")} list="ci-project-sets-edit" className={`${FIELD} min-w-0 flex-1`} />
                <datalist id="ci-project-sets-edit">
                  {setNames.map((entry) => <option key={entry} value={entry} />)}
                </datalist>
                <button type="button" onClick={saveSetName} className={BUTTON}>{uiT(locale, "projects.setSave")}</button>
                <div className="flex items-center gap-1">
                  <span className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "projects.tagColor")}</span>
                  <TagColorPicker
                    locale={locale}
                    value={project.color ?? ""}
                    onChange={(next) => { projectActions.updateProject(project.id, { color: next.length > 0 ? next : undefined }); }}
                    allowClear
                  />
                </div>
                <button type="button" onClick={() => { projectActions.setProjectIgnored(project.id, project.isIgnored !== true); void forceRefreshWorkspace(); }} className={BUTTON}>{uiT(locale, project.isIgnored === true ? "projects.restoreProject" : "projects.ignoreProject")}</button>
              </div>
              {view === "chains" ? (
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" data-testid="new-event-chain-btn" className={BUTTON} onClick={() => setCreatingChain((value) => !value)}>{uiT(locale, "chains.newChain")}</button>
                  <button type="button" className={BUTTON} onClick={() => setQuickAddOpen((value) => !value)}>{uiT(locale, "chains.addStandalone")}</button>
                  {renderModeToolbar("projects")}
                  {renderSortToolbar()}
                </div>
              ) : null}
              {view === "chains" ? renderChainForms() : null}
            </header>
            <ProjectManualAdjustDrawer project={project} emails={emails} linkedEmails={linkedEmails} locale={locale} open={showAdjust} />
            <div className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
              {view === "comparison" ? <ProjectComparisonTable project={project} locale={locale} /> : view === "chains" ? (
                <EventChainListPanel
                  locale={locale}
                  chains={projectChains}
                  archivedChains={projectArchivedChains}
                  nodesByChain={nodesByChain}
                  projects={projects}
                  allChains={visibleChains}
                  emailsById={emailsById}
                  sortMode={sortMode}
                  viewProjectId={project.id}
                  outputLanguage={outputLanguage}
                  chainMode={config.global.event_chain_mode}
                  onChanged={onChanged}
                />
              ) : (
                linkedEmails.length === 0 ? (
                  <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyTimeline")}</p>
                ) : (
                  <ProjectTimeline
                    locale={locale}
                    emails={linkedEmails}
                    itemsByEmail={itemsByEmail}
                    rules={rules}
                    onInspect={viewInInbox}
                  />
                )
              )}
            </div>
          </>
        )}
      </div>
      {junkPreview !== null ? (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/30 p-3" role="dialog" aria-modal="true">
          <div data-testid="junk-chains-cleanup-modal" className="flex max-h-[80vh] w-full max-w-xl flex-col overflow-hidden border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)]">
            <header className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-3 py-2">
              <h2 className="text-sm font-semibold">{uiT(locale, "chains.cleanJunkTitle")}</h2>
              <span className="text-[11px] ci-text-muted">{uiT(locale, "chains.cleanJunkPreview", { count: junkPreview.length })}</span>
            </header>
            <div className="min-h-0 flex-1 space-y-1 overflow-y-auto ci-scroll p-3 text-[11px]">
              {junkPreview.length === 0 ? <p className="ci-text-muted">{uiT(locale, "chains.cleanJunkEmpty")}</p> : null}
              {junkPreview.map((entry) => {
                const reason = entry.reason === "empty_ghost"
                  ? uiT(locale, "chains.cleanJunkReasonEmpty")
                  : entry.reason === "duplicate_shell"
                    ? uiT(locale, "chains.cleanJunkReasonDuplicate")
                    : uiT(locale, "chains.cleanJunkReasonSingle");
                return (
                  <div key={entry.chain.id} className="flex items-center justify-between gap-2 border border-[var(--ci-border-subtle)] p-1">
                    <span className="min-w-0 truncate font-medium">{entry.chain.title}</span>
                    <span className="shrink-0 ci-text-muted">{reason}</span>
                  </div>
                );
              })}
              <p className="mt-2 ci-text-muted">{uiT(locale, "chains.cleanJunkSafety")}</p>
            </div>
            <footer className="flex shrink-0 justify-end gap-1 border-t border-[var(--ci-border-default)] px-3 py-2">
              <button type="button" className={BUTTON} onClick={() => setJunkPreview(null)}>{uiT(locale, "chains.cancel")}</button>
              <button type="button" data-testid="confirm-clean-junk-chains-btn" className="ci-btn ci-btn-danger ci-btn-sm" disabled={junkPreview.length === 0} onClick={() => void confirmJunkCleanup()}>{uiT(locale, "chains.confirmCleanJunk")}</button>
            </footer>
          </div>
        </div>
      ) : null}
    </main>
  );
}
const TIMELINE_PAGE_CHUNK_SIZE = 35;

interface ProjectTimelineProps {
  locale: LocaleCode;
  emails: readonly StoredEmail[];
  itemsByEmail: ReadonlyMap<string, readonly ExtractedItem[]>;
  rules: readonly Rule[];
  onInspect: (emailId: string) => void;
}

function ProjectTimeline({ locale, emails, itemsByEmail, rules, onInspect }: ProjectTimelineProps) {
  const [limit, setLimit] = useState(TIMELINE_PAGE_CHUNK_SIZE);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const signature = emails.length === 0 ? "" : `${emails[0]?.id ?? ""}|${emails[emails.length - 1]?.id ?? ""}|${emails.length}`;
  const loadMore = (): void => {
    setLimit((current) => (current >= emails.length ? current : Math.min(current + TIMELINE_PAGE_CHUNK_SIZE, emails.length)));
  };
  useEffect(() => {
    setLimit(TIMELINE_PAGE_CHUNK_SIZE);
    const root = rootRef.current;
    let node: HTMLElement | null = root?.parentElement ?? null;
    while (node !== null) {
      const overflow = window.getComputedStyle(node).overflowY;
      if (overflow === "auto" || overflow === "scroll" || node.className.includes("overflow-y-auto") || node.className.includes("overflow-auto")) break;
      node = node.parentElement;
    }
    if (node !== null) node.scrollTop = 0;
  }, [signature]);
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (sentinel === null || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting)) loadMore();
    }, { rootMargin: "0px 0px 200px 0px" });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, [signature, emails.length]);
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
  }, [signature, emails.length]);
  const visible = emails.slice(0, limit);
  return (
    <div ref={rootRef} className="flex flex-col gap-2">
      {visible.map((email) => {
        const emailItems = itemsByEmail.get(email.id) ?? [];
        const primary = emailItems[0];
        const date = new Date(email.receivedAt).toLocaleDateString(locale);
        return (
          <article key={email.id} data-testid="project-timeline-mail-row" className="border border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)]">
            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ci-text-muted)]">
              <span>{date}</span>
              <span className="truncate">{email.sender}</span>
            </div>
            <h2 className="mt-1 text-xs font-semibold">{email.subject}</h2>
            <p className="mt-1 text-[11px] leading-5 text-[var(--ci-text-secondary)]">{primary?.summary ?? ""}</p>
            <div className="mt-2 flex flex-wrap items-center gap-1">
              <TagBadgeGroup rules={rules} ruleIds={emailItems.map((item) => item.ruleId)} extraTags={[]} locale={locale} />
            </div>
            {emailItems.slice(0, 1).map((item) => (
              <div key={item.id} className="mt-2 flex flex-wrap gap-1">
                {Object.entries(item.fields).slice(0, 4).map(([key, value]) => (
                  <VerifiedFieldPill key={`${item.id}:${key}`} fieldKey={key} label={key} value={value} status={item.verifyMap[key]} locale={locale} />
                ))}
              </div>
            ))}
            <div className="mt-2">
              <button type="button" onClick={() => onInspect(email.id)} className={BUTTON}>{uiT(locale, "rules.inspectInInbox")}</button>
            </div>
          </article>
        );
      })}
      {visible.length < emails.length ? <div ref={sentinelRef} data-testid="project-timeline-load-more-sentinel" className="h-px w-full" /> : null}
    </div>
  );
}