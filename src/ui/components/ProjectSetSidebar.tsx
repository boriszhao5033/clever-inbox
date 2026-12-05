import { useState } from "react";
import { uiT, type LocaleCode, type Rule } from "../../index";
import { projectActions, type NewProjectInput, type TrackedProject } from "../state/projectStore";

export interface ProjectSetSidebarProps {
  projects: readonly TrackedProject[];
  activeId: string | null;
  rules: readonly Rule[];
  locale: LocaleCode;
  onSelect: (projectId: string) => void;
}

const PRIMARY = "rounded-sm border border-[var(--ci-border-focus)] bg-[var(--ci-cta-bg)] px-2 py-1 text-[11px] text-[var(--ci-cta-text)] hover:bg-[var(--ci-cta-hover)] ci-active";
const BUTTON = "rounded-sm border border-[var(--ci-border-default)] px-2 py-0.5 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const FIELD = "w-full border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)] dark:focus:border-[var(--ci-border-focus)]";
const LABEL = "text-[11px] font-medium text-[var(--ci-text-secondary)]";

function ProjectRow({ project, active, locale, onSelect }: { project: TrackedProject; active: boolean; locale: LocaleCode; onSelect: (projectId: string) => void }) {
  return (
    <div className={`mb-1 flex items-center gap-1 border px-1 py-1 ${active ? "border-[var(--ci-border-default)]" : "border-[var(--ci-border-default)]"}`}>
      <button type="button" onClick={() => onSelect(project.id)} className="min-w-0 flex-1 truncate text-left text-xs">{project.name}</button>
      <button type="button" onClick={() => projectActions.deleteProject(project.id)} className="rounded-sm border border-[var(--ci-border-default)] px-1 py-0.5 text-[10px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ">{uiT(locale, "projects.deleteProject")}</button>
    </div>
  );
}

export function ProjectSetSidebar({ projects, activeId, rules, locale, onSelect }: ProjectSetSidebarProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [keywords, setKeywords] = useState("");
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

  function toggleSet(setNameValue: string): void {
    setCollapsedSets((current) => current.includes(setNameValue) ? current.filter((entry) => entry !== setNameValue) : [...current, setNameValue]);
  }
  function toggleRule(ruleId: string): void {
    setLinkedRules((current) => current.includes(ruleId) ? current.filter((entry) => entry !== ruleId) : [...current, ruleId]);
  }
  function resetForm(): void {
    setName(""); setDescription(""); setKeywords(""); setProjectSetInput(""); setLinkedRules([]); setCreating(false);
  }
  function create(): void {
    if (name.trim().length === 0) return;
    const input: NewProjectInput = {
      name, description, setName: projectSet.trim(), linkedRuleIds: linkedRules,
      keywordFilters: keywords.split(",").map((keyword) => keyword.trim()).filter((keyword) => keyword.length > 0),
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
              return (
                <div key={setNameValue} className="mb-2">
                  <button type="button" onClick={() => toggleSet(setNameValue)} className="flex w-full items-center gap-1 px-1 py-1 text-left text-[11px] font-semibold text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] dark:text-[var(--ci-text-primary)] ">
                    <span className="w-2 shrink-0">{expanded ? "−" : "+"}</span>
                    <span className="min-w-0 flex-1 truncate">{setNameValue}</span>
                    <span className="shrink-0 text-[var(--ci-text-muted)]">({entries.length})</span>
                  </button>
                  {expanded ? entries.map((project) => <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale} onSelect={onSelect} />) : null}
                </div>
              );
            })}
            {ungrouped.map((project) => (
              <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale} onSelect={onSelect} />
            ))}
            {ignoredProjects.length > 0 ? (
              <div className="mt-2 border-t border-[var(--ci-border-default)] pt-1 dark:border-[var(--ci-border-default)]">
                <button type="button" onClick={() => setIgnoredOpen((value) => !value)} className="flex w-full items-center gap-1 px-1 py-1 text-left text-[11px] text-[var(--ci-text-muted)] hover:bg-[var(--ci-bg-hover)] dark:text-[var(--ci-text-muted)] ">
                  <span className="w-2 shrink-0">{ignoredOpen ? "−" : "+"}</span>
                  {uiT(locale, "projects.ignoredGroup", { count: ignoredProjects.length })}
                </button>
                {ignoredOpen ? ignoredProjects.map((project) => <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale} onSelect={onSelect} />) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </div>
  );
}