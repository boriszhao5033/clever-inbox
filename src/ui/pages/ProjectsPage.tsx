import { useEffect, useState } from "react";
import { useLiveQuery } from "dexie-react-hooks";
import { uiT, type ExtractedItem, type LocaleCode, type StoredEmail } from "../../index";
import { ProjectComparisonTable } from "../components/ProjectComparisonTable";
import { ProjectManualAdjustDrawer } from "../components/ProjectManualAdjustDrawer";
import { ProjectSetSidebar } from "../components/ProjectSetSidebar";
import { ResizablePane } from "../components/ResizablePane";
import { TagBadgeGroup } from "../components/TagBadgeGroup";
import { VerifiedFieldPill } from "../components/VerifiedFieldPill";
import { queries } from "../services/runtime";
import { mergeEmailItemsWithOverride, useManualOverrides } from "../state/manualOverrideStore";
import { projectActions, resolveProjectEmails, useProjectState } from "../state/projectStore";
import { uiActions, useUiState } from "../state/uiStore";

type ProjectView = "timeline" | "comparison";
export interface ProjectsPageProps { locale: LocaleCode; }
const BUTTON = "rounded-sm border border-[var(--ci-border-default)] px-2 py-1 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const FIELD = "border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)] dark:focus:border-[var(--ci-border-focus)]";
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
  const [showAdjust, setShowAdjust] = useState(false);
  const [setDraft, setSetDraft] = useState("");

  useEffect(() => {
    if (activeId !== null && projects.some((project) => project.id === activeId)) return;
    setActiveId(projects[0]?.id ?? null);
  }, [activeId, projects]);
  useEffect(() => { uiActions.setViewportContext({ active_project_id: activeId }); }, [activeId]);
  useEffect(() => {
    const active = projects.find((entry) => entry.id === activeId);
    setSetDraft(active?.setName ?? "");
  }, [activeId, projects]);

  if (emails === undefined || items === undefined || config === undefined) {
    return <main className="flex h-full items-center justify-center bg-[var(--ci-bg-canvas)] text-xs text-[var(--ci-text-muted)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "common.loading")}</main>;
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
  const setNames = [...new Set(projects.map((entry) => entry.setName?.trim() ?? "").filter((value) => value.length > 0))].sort();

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

  return (
    <main className="flex h-full min-h-0 bg-[var(--ci-bg-canvas)] text-[var(--ci-text-primary)] dark:bg-[var(--ci-bg-canvas)] dark:text-[var(--ci-text-primary)]">
      <ResizablePane storageKey="ci.pane.projects" side="left" defaultWidth={240} minWidth={200} maxWidth={360} locale={locale} title={uiT(locale, "projects.listTitle")}>
        <ProjectSetSidebar projects={projects} activeId={activeId} rules={rules} locale={locale} onSelect={setActiveId} />
      </ResizablePane>
      <div className="flex min-w-0 flex-1 flex-col">
        {project === null ? (
          <div className="p-6 text-xs text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyProjects")}</div>
        ) : (
          <>
            <header className="flex shrink-0 flex-col gap-2 border-b border-[var(--ci-border-default)] px-4 py-2 dark:border-[var(--ci-border-default)]">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <h1 className="truncate text-sm font-semibold tracking-tight">{project.name}</h1>
                  <p className="mt-0.5 truncate text-[11px] text-[var(--ci-text-muted)]">{project.description || uiT(locale, "projects.descPlaceholder")}</p>
                </div>
                <div className="flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => setView("timeline")} className={`${TAB} ${view === "timeline" ? "ci-active" : "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]"}`}>{uiT(locale, "projects.timeline")}</button>
                  <button type="button" onClick={() => setView("comparison")} className={`${TAB} ${view === "comparison" ? "ci-active" : "border-[var(--ci-border-default)] text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)]"}`}>{uiT(locale, "projects.comparison")}</button>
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
                <button type="button" onClick={() => projectActions.setProjectIgnored(project.id, project.isIgnored !== true)} className={BUTTON}>{uiT(locale, project.isIgnored === true ? "projects.restoreProject" : "projects.ignoreProject")}</button>
              </div>
            </header>
            <ProjectManualAdjustDrawer project={project} emails={emails} linkedEmails={linkedEmails} locale={locale} open={showAdjust} />
            <div className="min-h-0 flex-1 overflow-y-auto p-4">
              {view === "comparison" ? <ProjectComparisonTable project={project} locale={locale} /> : (
                linkedEmails.length === 0 ? (
                  <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyTimeline")}</p>
                ) : (
                  <div className="flex flex-col gap-2">
                    {linkedEmails.map((email) => {
                      const emailItems = itemsByEmail.get(email.id) ?? [];
                      const primary = emailItems[0];
                      const date = new Date(email.receivedAt).toLocaleDateString(locale);
                      return (
                        <article key={email.id} className="border border-[var(--ci-border-default)] p-3 dark:border-[var(--ci-border-default)]">
                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--ci-text-muted)]">
                            <span>{date}</span>
                            <span className="truncate">{email.sender}</span>
                          </div>
                          <h2 className="mt-1 text-xs font-semibold">{email.subject}</h2>
                          <p className="mt-1 text-[11px] leading-5 text-[var(--ci-text-secondary)]">{primary?.summary ?? email.cleanMarkdown.slice(0, 180)}</p>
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