import { useState } from "react";
import {
  CANONICAL_EVENT_STAGES,
  defaultStageLabel,
  sortPartitionedProjects,
  uiT,
} from "../../index";
import type { CanonicalEventStage, EventChainSortMode, LocaleCode, ProjectEffectiveStatus, Rule } from "../../index";
import { EventChainStatusBadge } from "./EventChainStatusBadge";
import { TagColorPicker } from "./TagColorPicker";
import { projectActions, type NewProjectInput, type TrackedProject } from "../state/projectStore";

export interface ProjectSetSidebarProps {
  projects: readonly TrackedProject[];
  activeId: string | null;
  rules: readonly Rule[];
  locale: LocaleCode;
  onSelect: (projectId: string) => void;
  onSelectFree: () => void;
  freeChainCount: number;
  projectStatuses: ReadonlyMap<string, ProjectEffectiveStatus>;
  sortMode: EventChainSortMode;
}

const PRIMARY = "ci-btn ci-btn-primary ci-btn-sm";
const BUTTON = "ci-btn ci-btn-xs";
const FIELD = "w-full border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)] dark:focus:border-[var(--ci-border-focus)]";
const LABEL = "text-[11px] font-medium text-[var(--ci-text-secondary)]";

function ProjectRow({ project, active, locale, status, onSelect }: { project: TrackedProject; active: boolean; locale: LocaleCode; status: ProjectEffectiveStatus; onSelect: (projectId: string) => void }) {
  const [editing, setEditing] = useState(false);
  const [stage, setStage] = useState<CanonicalEventStage>(project.manualStage ?? status.stage);
  const [label, setLabel] = useState(project.manualStatusLabel ?? status.label);
  function saveStatus(): void {
    projectActions.setProjectStatus(project.id, stage, label);
    setEditing(false);
  }
  return (
    <div className="mb-1">
      <div className={`flex items-center gap-1 rounded px-1 py-1 ${active ? "ci-row-selected" : ""}`}>
        <span className="ci-chain-handle shrink-0 text-[10px]" draggable title={uiT(locale, "chains.moveUp")}>⋮⋮</span>
        <button type="button" onClick={() => onSelect(project.id)} className="min-w-0 flex-1 truncate text-left text-xs">{project.name}</button>
        <EventChainStatusBadge
          locale={locale}
          stage={project.manualStage ?? status.stage}
          label={project.manualStage !== null && project.manualStage !== undefined ? project.manualStatusLabel : status.label}
          onClick={() => setEditing((value) => !value)}
          testId={`project-status-badge-${project.id}`}
          title={uiT(locale, "chains.projectBadgeHint")}
        />
        <button type="button" onClick={() => projectActions.deleteProject(project.id)} className={BUTTON}>{uiT(locale, "projects.deleteProject")}</button>
      </div>
      {editing ? (
        <div className="mb-1 flex flex-col gap-1 border border-[var(--ci-border-default)] p-1">
          <select value={stage} onChange={(event) => setStage(event.target.value as CanonicalEventStage)} className={FIELD}>
            {CANONICAL_EVENT_STAGES.map((entry) => <option key={entry} value={entry}>{defaultStageLabel(entry, locale)}</option>)}
          </select>
          <input value={label} onChange={(event) => setLabel(event.target.value)} placeholder={uiT(locale, "chains.statusLabelPlaceholder")} className={FIELD} />
          <div className="flex gap-1">
            <button type="button" className="ci-btn ci-btn-primary ci-btn-sm" onClick={saveStatus}>{uiT(locale, "chains.saveStatus")}</button>
            <button type="button" className={BUTTON} onClick={() => setEditing(false)}>{uiT(locale, "chains.cancel")}</button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function ProjectSetSidebar({ projects, activeId, rules, locale, onSelect, onSelectFree, freeChainCount, projectStatuses, sortMode }: ProjectSetSidebarProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [keywords, setKeywords] = useState("");
  const [color, setColor] = useState("");
  const [projectSet, setProjectSetInput] = useState("");
  const [linkedRules, setLinkedRules] = useState<string[]>([]);
  const [collapsedSets, setCollapsedSets] = useState<readonly string[]>([]);
  const [ignoredOpen, setIgnoredOpen] = useState(false);

  const activeProjects = projects.filter((project) => project.isIgnored !== true);
  const ignoredProjects = projects.filter((project) => project.isIgnored === true);
  const setNames = [...new Set(projects.map((project) => project.setName?.trim() ?? "").filter((value) => value.length > 0))].sort();
  const groups = new Map<string, TrackedProject[]>();
  const ungrouped: TrackedProject[] = [];
  for (const project of activeProjects) {
    const setNameValue = project.setName?.trim() ?? "";
    if (setNameValue.length === 0) { ungrouped.push(project); continue; }
    const bucket = groups.get(setNameValue);
    if (bucket === undefined) groups.set(setNameValue, [project]); else bucket.push(project);
  }
  const statusOf = (project: TrackedProject): CanonicalEventStage => project.manualStage ?? projectStatuses.get(project.id)?.stage ?? "planning";
  const orderedUngrouped = sortPartitionedProjects(ungrouped, statusOf, sortMode, (project) => project.manualRank ?? 0, (project) => project.updatedAt);

  function toggleSet(setNameValue: string): void {
    setCollapsedSets((current) => current.includes(setNameValue) ? current.filter((entry) => entry !== setNameValue) : [...current, setNameValue]);
  }
  function toggleRule(ruleId: string): void {
    setLinkedRules((current) => current.includes(ruleId) ? current.filter((entry) => entry !== ruleId) : [...current, ruleId]);
  }
  function resetForm(): void {
    setName(""); setDescription(""); setKeywords(""); setColor(""); setProjectSetInput(""); setLinkedRules([]); setCreating(false);
  }
  function create(): void {
    if (name.trim().length === 0) return;
    const input: NewProjectInput = {
      name, description, setName: projectSet.trim(), linkedRuleIds: linkedRules,
      keywordFilters: keywords.split(",").map((keyword) => keyword.trim()).filter((keyword) => keyword.length > 0),
      color,
    };
    const created = projectActions.createProject(input);
    onSelect(created.id);
    resetForm();
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 p-2">
        <button type="button" onClick={() => setCreating((value) => !value)} className={`${PRIMARY} w-full`}>{uiT(locale, "projects.newProject")}</button>
      </div>
      {creating ? (
        <div className="shrink-0 border-y border-[var(--ci-border-default)] p-2 dark:border-[var(--ci-border-default)]">
          <div className="flex flex-col gap-1">
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder={uiT(locale, "projects.namePlaceholder")} className={FIELD} />
            <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder={uiT(locale, "projects.descPlaceholder")} className={FIELD} />
            <input value={keywords} onChange={(event) => setKeywords(event.target.value)} placeholder={uiT(locale, "projects.keywordsPlaceholder")} className={FIELD} />
            <input value={projectSet} onChange={(event) => setProjectSetInput(event.target.value)} placeholder={uiT(locale, "projects.setPlaceholder")} list="ci-project-sets" className={FIELD} />
            <span className={LABEL}>{uiT(locale, "projects.tagColor")}</span>
            <TagColorPicker locale={locale} value={color} onChange={setColor} allowClear />
            <datalist id="ci-project-sets">
              {setNames.map((entry) => <option key={entry} value={entry} />)}
            </datalist>
            <span className={LABEL}>{uiT(locale, "projects.linkedCategories")}</span>
            <div className="max-h-20 overflow-y-auto border border-[var(--ci-border-default)] p-1 dark:border-[var(--ci-border-default)]">
              {rules.map((rule) => (
                <label key={rule.id} className="flex items-center gap-1 text-[11px]">
                  <input type="checkbox" checked={linkedRules.includes(rule.id)} onChange={() => toggleRule(rule.id)} />
                  <span className="truncate">{rule.name}</span>
                </label>
              ))}
            </div>
            <button type="button" onClick={create} disabled={name.trim().length === 0} className={PRIMARY}>{uiT(locale, "projects.createBtn")}</button>
          </div>
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        <button type="button" data-testid="nav-free-event-chains" onClick={onSelectFree}
          className={`mb-2 flex w-full items-center gap-1 rounded px-1 py-1 text-left text-xs ${activeId === "__free_chains__" ? "ci-row-selected" : "hover:bg-[var(--ci-bg-hover)]"}`}>
          <span className="min-w-0 flex-1 truncate">{uiT(locale, "chains.freeEventChains")}</span>
          <span className="shrink-0 text-[10px] text-[var(--ci-text-muted)]">({freeChainCount})</span>
        </button>
        {projects.length === 0 ? (
          <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyProjects")}</p>
        ) : (
          <>
            <div className="mb-1 flex items-center justify-between gap-1">
              <span className={LABEL}>{uiT(locale, "projects.listTitle")}</span>
              <span className="flex gap-1">
                <button type="button" onClick={() => setCollapsedSets([])} className={BUTTON}>{uiT(locale, "projects.expandAll")}</button>
                <button type="button" onClick={() => setCollapsedSets(setNames)} className={BUTTON}>{uiT(locale, "projects.collapseAll")}</button>
              </span>
            </div>
            {[...groups.entries()].map(([setNameValue, entries]) => {
              const expanded = !collapsedSets.includes(setNameValue);
              const ordered = sortPartitionedProjects(entries, statusOf, sortMode, (project) => project.manualRank ?? 0, (project) => project.updatedAt);
              return (
                <div key={setNameValue} className="mb-2">
                  <button type="button" onClick={() => toggleSet(setNameValue)} className="flex w-full items-center gap-1 px-1 py-1 text-left text-[11px] font-semibold text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:text-[var(--ci-text-primary)] ">
                    <span className="w-2 shrink-0">{expanded ? "−" : "+"}</span>
                    <span className="min-w-0 flex-1 truncate">{setNameValue}</span>
                    <span className="shrink-0 text-[var(--ci-text-muted)]">({entries.length})</span>
                  </button>
                  {expanded ? ordered.map((project) => (
                    <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale}
                      status={projectStatuses.get(project.id) ?? { stage: "planning", label: defaultStageLabel("planning", locale), isManual: false }}
                      onSelect={onSelect} />
                  )) : null}
                </div>
              );
            })}
            {orderedUngrouped.map((project) => (
              <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale}
                status={projectStatuses.get(project.id) ?? { stage: "planning", label: defaultStageLabel("planning", locale), isManual: false }}
                onSelect={onSelect} />
            ))}
            {ignoredProjects.length > 0 ? (
              <div className="mt-2 border-t border-[var(--ci-border-default)] pt-1 dark:border-[var(--ci-border-default)]">
                <button type="button" onClick={() => setIgnoredOpen((value) => !value)} className="flex w-full items-center gap-1 px-1 py-1 text-left text-[11px] text-[var(--ci-text-muted)] hover:bg-[var(--ci-bg-hover)] dark:text-[var(--ci-text-muted)] ">
                  <span className="w-2 shrink-0">{ignoredOpen ? "−" : "+"}</span>
                  {uiT(locale, "projects.ignoredGroup", { count: ignoredProjects.length })}
                </button>
                {ignoredOpen ? ignoredProjects.map((project) => (
                  <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale}
                    status={projectStatuses.get(project.id) ?? { stage: "planning", label: defaultStageLabel("planning", locale), isManual: false }}
                    onSelect={onSelect} />
                )) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}