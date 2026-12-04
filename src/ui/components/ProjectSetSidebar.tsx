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

const PRIMARY = "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const BUTTON = "rounded-sm border border-neutral-300 px-2 py-0.5 text-[11px] text-neutral-700 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const FIELD = "w-full border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:border-neutral-100";
const LABEL = "text-[11px] font-medium text-neutral-600 dark:text-neutral-300";

function ProjectRow({ project, active, locale, onSelect }: { project: TrackedProject; active: boolean; locale: LocaleCode; onSelect: (projectId: string) => void }) {
  return (
    <div className={`mb-1 flex items-center gap-1 border px-1 py-1 ${active ? "border-neutral-900 dark:border-neutral-100" : "border-neutral-200 dark:border-neutral-800"}`}>
      <button type="button" onClick={() => onSelect(project.id)} className="min-w-0 flex-1 truncate text-left text-xs">{project.name}</button>
      <button type="button" onClick={() => projectActions.deleteProject(project.id)} className="rounded-sm border border-neutral-300 px-1 py-0.5 text-[10px] text-neutral-600 hover:bg-neutral-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900">{uiT(locale, "projects.deleteProject")}</button>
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
        <div className="shrink-0 border-y border-neutral-200 p-2 dark:border-neutral-800">
          <div className="flex flex-col gap-1">
            <input value={name} onChange={(event) => setName(event.target.value)} placeholder={uiT(locale, "projects.namePlaceholder")} className={FIELD} />
            <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder={uiT(locale, "projects.descPlaceholder")} className={FIELD} />
            <input value={keywords} onChange={(event) => setKeywords(event.target.value)} placeholder={uiT(locale, "projects.keywordsPlaceholder")} className={FIELD} />
            <input value={projectSet} onChange={(event) => setProjectSetInput(event.target.value)} placeholder={uiT(locale, "projects.setPlaceholder")} list="ci-project-sets" className={FIELD} />
            <datalist id="ci-project-sets">
              {setNames.map((entry) => <option key={entry} value={entry} />)}
            </datalist>
            <span className={LABEL}>{uiT(locale, "projects.linkedCategories")}</span>
            <div className="max-h-20 overflow-y-auto border border-neutral-200 p-1 dark:border-neutral-800">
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
          <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "projects.emptyProjects")}</p>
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
                  <button type="button" onClick={() => toggleSet(setNameValue)} className="flex w-full items-center gap-1 px-1 py-1 text-left text-[11px] font-semibold text-neutral-700 hover:bg-neutral-50 dark:text-neutral-200 dark:hover:bg-neutral-900">
                    <span className="w-2 shrink-0">{expanded ? "−" : "+"}</span>
                    <span className="min-w-0 flex-1 truncate">{setNameValue}</span>
                    <span className="shrink-0 text-neutral-400">({entries.length})</span>
                  </button>
                  {expanded ? entries.map((project) => <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale} onSelect={onSelect} />) : null}
                </div>
              );
            })}
            {ungrouped.map((project) => (
              <ProjectRow key={project.id} project={project} active={project.id === activeId} locale={locale} onSelect={onSelect} />
            ))}
            {ignoredProjects.length > 0 ? (
              <div className="mt-2 border-t border-neutral-200 pt-1 dark:border-neutral-800">
                <button type="button" onClick={() => setIgnoredOpen((value) => !value)} className="flex w-full items-center gap-1 px-1 py-1 text-left text-[11px] text-neutral-500 hover:bg-neutral-50 dark:text-neutral-400 dark:hover:bg-neutral-900">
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