import { useState } from "react";
import { uiT, type LocaleCode, type StoredEmail } from "../../index";
import { projectActions, type TrackedProject } from "../state/projectStore";
import { uiActions } from "../state/uiStore";

export interface ProjectManualAdjustDrawerProps {
  project: TrackedProject;
  emails: readonly StoredEmail[];
  linkedEmails: readonly StoredEmail[];
  locale: LocaleCode;
  open: boolean;
}

const BUTTON = "rounded-sm border border-[var(--ci-border-default)] px-2 py-0.5 text-[11px] text-[var(--ci-text-secondary)] hover:bg-[var(--ci-bg-hover)] disabled:cursor-not-allowed disabled:opacity-50 dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-secondary)] ";
const FIELD = "border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] px-2 py-1 text-xs text-[var(--ci-text-primary)] outline-none focus:border-[var(--ci-border-focus)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)] dark:text-[var(--ci-text-primary)] dark:focus:border-[var(--ci-border-focus)]";

export function ProjectManualAdjustDrawer({ project, emails, linkedEmails, locale, open }: ProjectManualAdjustDrawerProps) {
  const [mailId, setMailId] = useState("");
  const [newColumn, setNewColumn] = useState("");
  if (!open) return null;

  const linkedIds = new Set(linkedEmails.map((email) => email.id));
  const candidates = emails.filter((email) => !linkedIds.has(email.id));

  function addMail(): void {
    if (mailId.length === 0) return;
    projectActions.includeEmail(project.id, mailId);
    setMailId("");
  }

  function addColumn(): void {
    if (newColumn.trim().length === 0) return;
    projectActions.addColumn(project.id, newColumn);
    setNewColumn("");
  }

  return (
    <section className="border-b border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-4 py-3 dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)]">
      <div className="grid gap-4 lg:grid-cols-2">
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold">{uiT(locale, "projects.addMailLabel")}</h3>
          <div className="flex flex-wrap items-center gap-1">
            <select value={mailId} onChange={(event) => setMailId(event.target.value)} className={`${FIELD} max-w-[260px]`}>
              <option value="">{uiT(locale, "projects.addMailLabel")}</option>
              {candidates.map((email) => <option key={email.id} value={email.id}>{email.subject}</option>)}
            </select>
            <button type="button" onClick={addMail} disabled={mailId.length === 0} className={BUTTON}>{uiT(locale, "projects.addMailBtn")}</button>
          </div>
          <h3 className="mt-1 text-xs font-semibold">{uiT(locale, "projects.linkedMailsLabel", { count: linkedEmails.length })}</h3>
          <div className="max-h-40 overflow-y-auto border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)]">
            {linkedEmails.length === 0 ? (
              <p className="p-2 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyTimeline")}</p>
            ) : linkedEmails.map((email) => (
              <div key={email.id} className="flex items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-2 py-1 last:border-b-0 dark:border-[var(--ci-border-default)]">
                <span className="truncate text-[11px]">{email.subject}</span>
                <button type="button" onClick={() => projectActions.excludeEmail(project.id, email.id)} className={BUTTON}>{uiT(locale, "projects.removeMailBtn")}</button>
              </div>
            ))}
          </div>
        </div>
        <div className="flex flex-col gap-2">
          <h3 className="text-xs font-semibold">{uiT(locale, "projects.columnsLabel")}</h3>
          <div className="border border-[var(--ci-border-default)] bg-[var(--ci-bg-canvas)] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-canvas)]">
            {project.columns.length === 0 ? (
              <p className="p-2 text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyTable")}</p>
            ) : project.columns.map((column) => (
              <div key={column.key} className="flex flex-wrap items-center justify-between gap-1 border-b border-[var(--ci-border-default)] px-2 py-1 last:border-b-0 dark:border-[var(--ci-border-default)]">
                <span className="truncate text-[11px]">{column.label}{column.hidden === true ? " ·" : ""}</span>
                <span className="flex flex-wrap items-center gap-1">
                  <button type="button" onClick={() => projectActions.toggleColumnHidden(project.id, column.key)} className={BUTTON}>
                    {column.hidden === true ? uiT(locale, "projects.showColumn") : uiT(locale, "projects.hideColumn")}
                  </button>
                  <button type="button" onClick={() => projectActions.moveColumn(project.id, column.key, -1)} className={BUTTON}>{uiT(locale, "projects.moveLeft")}</button>
                  <button type="button" onClick={() => projectActions.moveColumn(project.id, column.key, 1)} className={BUTTON}>{uiT(locale, "projects.moveRight")}</button>
                </span>
              </div>
            ))}
          </div>
          <div className="flex flex-wrap items-center gap-1">
            <input value={newColumn} onChange={(event) => setNewColumn(event.target.value)} placeholder={uiT(locale, "projects.newColumnPlaceholder")} className={FIELD} />
            <button type="button" onClick={addColumn} disabled={newColumn.trim().length === 0} className={BUTTON}>{uiT(locale, "projects.addColumnBtn")}</button>
            <button type="button" onClick={() => projectActions.addRow(project.id)} className={BUTTON}>{uiT(locale, "projects.addRowBtn")}</button>
            <button type="button" onClick={() => uiActions.setActivePage("rules")} className={BUTTON}>{uiT(locale, "projects.jumpRules")}</button>
          </div>
        </div>
      </div>
    </section>
  );
}