import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type ExtractedItem, type LocaleCode, type StoredEmail } from "../../index";
import { ProjectComparisonTable } from "../components/ProjectComparisonTable";
import { ProjectManualAdjustDrawer } from "../components/ProjectManualAdjustDrawer";
import { ResizablePane } from "../components/ResizablePane";
import { TagBadgeGroup } from "../components/TagBadgeGroup";
import { VerifiedFieldPill } from "../components/VerifiedFieldPill";
import { queries } from "../services/runtime";
import { mergeEmailItemsWithOverride, useManualOverrides } from "../state/manualOverrideStore";
import { projectActions, resolveProjectEmails, useProjectState } from "../state/projectStore";
import { uiActions, useUiState } from "../state/uiStore";

type ProjectView = "timeline" | "comparison";
export interface ProjectsPageProps { locale: LocaleCode; }
const BUTTON = "rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-50 dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900";
const PRIMARY = "rounded-sm border border-neutral-900 bg-neutral-900 px-2 py-1 text-[11px] text-white hover:bg-neutral-800 dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900";
const FIELD = "w-full border border-neutral-300 bg-white px-2 py-1 text-xs text-neutral-900 outline-none focus:border-neutral-900 dark:border-neutral-700 dark:bg-neutral-900 dark:text-neutral-100 dark:focus:border-neutral-100";
const TAB = "rounded-sm border px-3 py-1 text-xs";



export function ProjectsPage({ locale }: ProjectsPageProps) {
  const emails = useLiveQuery(() => queries.listEmails({ filters: { excludeIgnored: false } }), []);
  const items = useLiveQuery(() => queries.listItems({ filters: { excludeIgnored: false } }), []);
  const config = useLiveQuery(() => queries.getConfig(), []);
  const projects = useProjectState();
  const uiState = useUiState();
  const overrides = useManualOverrides();
  const [view, setView] = useState<ProjectView>("timeline");
  const [activeId, setActiveId] = useState<string | null>(() => uiState.viewportContext.active_project_id);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [keywords, setKeywords] = useState("");
  const [linkedRules, setLinkedRules] = useState<string[]>([]);
  const [showAdjust, setShowAdjust] = useState(false);

  useEffect(() => {
    if (activeId !== null && projects.some((project) => project.id === activeId)) return;
    setActiveId(projects[0]?.id ?? null);
  }, [activeId, projects]);
  useEffect(() => { uiActions.setViewportContext({ active_project_id: activeId }); }, [activeId]);

  if (emails === undefined || items === undefined || config === undefined) {
    return <main className="flex h-full items-center justify-center bg-white text-xs text-neutral-500 dark:bg-neutral-950 dark:text-neutral-400">{uiT(locale, "common.loading")}</main>;
  }

  const rawByEmail = new Map<string, ExtractedItem[]>();
  for (const item of items) {
    const existing = rawByEmail.get(item.emailId);
    if (existing === undefined) rawByEmail.set(item.emailId, [item]); else existing.push(item);
  }
  const itemsByEmail = new Map<string, ExtractedItem[]>();
  for (const email of emails) itemsByEmail.set(email.id, mergeEmailItemsWithOverride(email, rawByEmail.get(email.id) ?? [], overrides[email.id]));
  const rules = config.rules;
  const project = projects.find((entry) => entry.id === activeId) ?? null;
  const linkedEmails: StoredEmail[] = project === null ? [] : resolveProjectEmails(project, emails, itemsByEmail);

  function toggleLinkedRule(ruleId: string): void {
    setLinkedRules((current) => current.includes(ruleId) ? current.filter((id) => id !== ruleId) : [...current, ruleId]);
  }

  function create(): void {
    if (name.trim().length === 0) return;
    const created = projectActions.createProject({
      name,
      description,
      keywordFilters: keywords.split(",").map((keyword) => keyword.trim()).filter((keyword) => keyword.length > 0),
      linkedRuleIds: linkedRules,
    });
    setActiveId(created.id);
    setName(""); setDescription(""); setKeywords(""); setLinkedRules([]); setCreating(false);
  }

  function openCopilotTable(): void {
    const prompt = project === null ? "Organize the active project comparison table." : `Organize the comparison table for project: ${project.name}`;
    window.dispatchEvent(new CustomEvent("ci:copilot-prefill", { detail: { prompt } }));
  }

  function viewInInbox(emailId: string): void {
    uiActions.setActivePage("home");
    uiActions.setViewportContext({ selected_email_id: emailId });
  }

  return (
    <main className="flex h-full min-h-0 bg-white text-neutral-900 dark:bg-neutral-950 dark:text-neutral-100">
      <ResizablePane storageKey="ci.pane.projects" side="left" defaultWidth={240} minWidth={200} maxWidth={360} locale={locale} title={uiT(locale, "projects.listTitle")}>
        <div className="flex h-full flex-col">
          <div className="shrink-0 p-2">
            <button type="button" onClick={() => setCreating((value) => !value)} className={`${PRIMARY} w-full`}>{uiT(locale, "projects.newProject")}</button>
          </div>
          {creating ? (
            <div className="shrink-0 border-y border-neutral-200 p-2 dark:border-neutral-800">
              <div className="flex flex-col gap-1">
                <input value={name} onChange={(event) => setName(event.target.value)} placeholder={uiT(locale, "projects.namePlaceholder")} className={FIELD} />
                <input value={description} onChange={(event) => setDescription(event.target.value)} placeholder={uiT(locale, "projects.descPlaceholder")} className={FIELD} />
                <input value={keywords} onChange={(event) => setKeywords(event.target.value)} placeholder={uiT(locale, "projects.keywordsPlaceholder")} className={FIELD} />
                <span className="text-[11px] font-medium text-neutral-600 dark:text-neutral-300">{uiT(locale, "projects.linkedCategories")}</span>
                <div className="max-h-24 overflow-y-auto border border-neutral-200 p-1 dark:border-neutral-800">
                  {rules.map((rule) => (
                    <label key={rule.id} className="flex items-center gap-1 text-[11px]">
                      <input type="checkbox" checked={linkedRules.includes(rule.id)} onChange={() => toggleLinkedRule(rule.id)} />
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
            ) : projects.map((entry) => (
              <div key={entry.id} className={`mb-1 flex items-center gap-1 border px-1 py-1 ${entry.id === activeId ? "border-neutral-900 dark:border-neutral-100" : "border-neutral-200 dark:border-neutral-800"}`}>
                <button type="button" onClick={() => setActiveId(entry.id)} className="min-w-0 flex-1 truncate text-left text-xs">{entry.name}</button>
                <button type="button" onClick={() => projectActions.deleteProject(entry.id)} className={BUTTON}>{uiT(locale, "projects.deleteProject")}</button>
              </div>
            ))}
          </div>
        </div>
      </ResizablePane>
      <div className="flex min-w-0 flex-1 flex-col">
        {project === null ? (
          <div className="p-6 text-xs text-neutral-500 dark:text-neutral-400">{uiT(locale, "projects.emptyProjects")}</div>
        ) : (
          <>
            <header className="flex shrink-0 flex-wrap items-start justify-between gap-2 border-b border-neutral-200 px-4 py-2 dark:border-neutral-800">
              <div className="min-w-0">
                <h1 className="truncate text-sm font-semibold tracking-tight">{project.name}</h1>
                <p className="mt-0.5 truncate text-[11px] text-neutral-500 dark:text-neutral-400">{project.description || uiT(locale, "projects.descPlaceholder")}</p>
              </div>
              <div className="flex flex-wrap items-center gap-1">
                <button type="button" onClick={() => setView("timeline")} className={`${TAB} ${view === "timeline" ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900" : "border-neutral-200 text-neutral-600 dark:border-neutral-800 dark:text-neutral-300"}`}>{uiT(locale, "projects.timeline")}</button>
                <button type="button" onClick={() => setView("comparison")} className={`${TAB} ${view === "comparison" ? "border-neutral-900 bg-neutral-900 text-white dark:border-neutral-100 dark:bg-neutral-100 dark:text-neutral-900" : "border-neutral-200 text-neutral-600 dark:border-neutral-800 dark:text-neutral-300"}`}>{uiT(locale, "projects.comparison")}</button>
                <button type="button" onClick={openCopilotTable} className={BUTTON}>{uiT(locale, "projects.askCopilotTable")}</button>
                <button type="button" onClick={() => setShowAdjust((value) => !value)} aria-pressed={showAdjust} className={BUTTON}>{uiT(locale, "projects.manualAdjust")}</button>
              </div>
            </header>
            <ProjectManualAdjustDrawer project={project} emails={emails} linkedEmails={linkedEmails} locale={locale} open={showAdjust} />
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {view === "comparison" ? <ProjectComparisonTable project={project} locale={locale} /> : (
                linkedEmails.length === 0 ? (
                  <p className="border border-neutral-200 p-4 text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">{uiT(locale, "projects.emptyTimeline")}</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {linkedEmails.map((email) => {
                      const emailItems = itemsByEmail.get(email.id) ?? [];
                      const primary = emailItems[0];
                      const date = new Date(email.receivedAt).toLocaleDateString(locale);
                      return (
                        <article key={email.id} className="border border-neutral-200 p-3 dark:border-neutral-800">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500 dark:text-neutral-400">
                            <span>{date}</span>
                            <span className="truncate">{email.sender}</span>
                          </div>
                          <h2 className="mt-1 text-xs font-semibold">{email.subject}</h2>
                          <p className="mt-1 text-[11px] leading-5 text-neutral-600 dark:text-neutral-300">{primary?.summary ?? email.cleanMarkdown.slice(0, 180)}</p>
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
                            <button type="button" onClick={() => viewInInbox(email.id)} className={BUTTON}>{uiT(locale, "rules.inspectInInbox")}</button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                )
              )}
            </div>
          </>
        )}
      </div>
    </main>
  );
}