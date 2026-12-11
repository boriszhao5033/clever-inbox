import { useMemo, useState } from "react";
import { Lock } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";
import { projectActions, type ProjectTableRow, type TrackedProject } from "../state/projectStore";

export interface ProjectComparisonTableProps {
  project: TrackedProject;
  locale: LocaleCode;
}

interface EditingCell { rowId: string; colKey: string; }

function cellText(row: ProjectTableRow, colKey: string): string {
  return row.cells[colKey] ?? "";
}

function rowTone(highlight: ProjectTableRow["highlight"]): string {
  if (highlight === "emerald") return "border-[var(--ci-success-border)] bg-[var(--ci-success-bg)]/60 /30";
  if (highlight === "amber") return "border-[var(--ci-warn-border)] bg-[var(--ci-warn-bg)] ";
  return "border-transparent";
}

export function ProjectComparisonTable({ project, locale }: ProjectComparisonTableProps) {
  const [editing, setEditing] = useState<EditingCell | null>(null);
  const [value, setValue] = useState("");
  const visibleColumns = project.columns.filter((column) => column.hidden !== true);

  const rows = useMemo(() => {
    const sorted = [...project.rows];
    const sort = project.sortBy;
    if (sort !== null) {
      sorted.sort((left, right) => {
        const result = cellText(left, sort.columnKey).localeCompare(cellText(right, sort.columnKey));
        return sort.direction === "asc" ? result : -result;
      });
    }
    return sorted;
  }, [project.rows, project.sortBy]);

  function beginEdit(row: ProjectTableRow, colKey: string): void {
    setEditing({ rowId: row.id, colKey });
    setValue(cellText(row, colKey));
  }

  function commitEdit(): void {
    if (editing === null) return;
    projectActions.updateCell(project.id, editing.rowId, editing.colKey, value);
    setEditing(null);
  }

  function toggleSort(colKey: string): void {
    const current = project.sortBy;
    const direction = current !== null && current.columnKey === colKey && current.direction === "asc" ? "desc" : "asc";
    projectActions.setSort(project.id, { columnKey: colKey, direction });
  }

  if (visibleColumns.length === 0) {
    return <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyTable")}</p>;
  }

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <p className="text-[11px] text-[var(--ci-text-muted)]">{uiT(locale, "projects.cellEditHint")} · {uiT(locale, "projects.cellLockedHint")}</p>
      <div className="overflow-x-auto border border-[var(--ci-border-default)]">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="bg-[var(--ci-bg-elevated)]">
              {visibleColumns.map((column) => {
                const active = project.sortBy?.columnKey === column.key;
                const direction = active ? project.sortBy?.direction : null;
                return (
                  <th key={column.key} className="border border-[var(--ci-border-default)] p-0 font-semibold dark:border-[var(--ci-border-default)]">
                    <button type="button" onClick={() => toggleSort(column.key)}
                      title={direction === "desc" ? uiT(locale, "projects.sortDesc") : uiT(locale, "projects.sortAsc")}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left hover:bg-[var(--ci-bg-active)] ">
                      <span className="truncate">{column.label}</span>
                      <span className="shrink-0 text-[10px] text-[var(--ci-text-muted)]">{direction === "asc" ? "↑" : direction === "desc" ? "↓" : ""}</span>
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={`border-l ${rowTone(row.highlight)}`}>
                {visibleColumns.map((column) => {
                  const isEditing = editing?.rowId === row.id && editing.colKey === column.key;
                  const locked = (row.manuallyEditedCells ?? []).includes(column.key);
                  return (
                    <td key={column.key} onClick={isEditing ? undefined : () => beginEdit(row, column.key)}
                      className="cursor-text border border-[var(--ci-border-default)] p-1 align-top dark:border-[var(--ci-border-default)]">
                      {isEditing ? (
                        <input autoFocus value={value}
                          onChange={(event) => setValue(event.target.value)}
                          onBlur={commitEdit}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") { event.preventDefault(); commitEdit(); }
                            if (event.key === "Escape") setEditing(null);
                          }}
                          className="w-full border border-[var(--ci-border-focus)] bg-[var(--ci-bg-canvas)] px-1 py-0.5 text-xs outline-none dark:border-[var(--ci-border-focus)] dark:bg-[var(--ci-bg-elevated)]" />
                      ) : (
                        <span className="flex min-h-[16px] items-center gap-1">
                          <span className="block min-w-0 flex-1 truncate">{cellText(row, column.key)}</span>
                          {locked ? (
                            <button
                              type="button"
                              title={uiT(locale, "projects.unlockCell")}
                              aria-label={uiT(locale, "projects.unlockCell")}
                              onClick={(event) => {
                                event.stopPropagation();
                                projectActions.unlockCell(project.id, row.id, column.key);
                              }}
                              className="ci-badge-warn shrink-0 px-1 py-0 text-[10px]"
                            >
                              <Lock size={10} />
                            </button>
                          ) : null}
                        </span>
                      )}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 ? (
        <p className="border border-[var(--ci-border-default)] p-4 text-xs text-[var(--ci-text-muted)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">{uiT(locale, "projects.emptyTable")}</p>
      ) : null}
    </div>
  );
}