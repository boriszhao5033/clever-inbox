import { useMemo, useState } from "react";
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
  if (highlight === "emerald") return "border-emerald-600 bg-emerald-50/60 dark:bg-emerald-950/30";
  if (highlight === "amber") return "border-amber-500 bg-amber-50/60 dark:bg-amber-950/30";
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
    return <p className="border border-neutral-200 p-4 text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">{uiT(locale, "projects.emptyTable")}</p>;
  }

  return (
    <div className="flex min-h-0 flex-col gap-2">
      <p className="text-[11px] text-neutral-500 dark:text-neutral-400">{uiT(locale, "projects.cellEditHint")}</p>
      <div className="overflow-x-auto border border-neutral-200 dark:border-neutral-800">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="bg-neutral-50 dark:bg-neutral-900">
              {visibleColumns.map((column) => {
                const active = project.sortBy?.columnKey === column.key;
                const direction = active ? project.sortBy?.direction : null;
                return (
                  <th key={column.key} className="border border-neutral-200 p-0 font-semibold dark:border-neutral-800">
                    <button type="button" onClick={() => toggleSort(column.key)}
                      title={direction === "desc" ? uiT(locale, "projects.sortDesc") : uiT(locale, "projects.sortAsc")}
                      className="flex w-full items-center justify-between gap-2 px-2 py-1 text-left hover:bg-neutral-100 dark:hover:bg-neutral-800">
                      <span className="truncate">{column.label}</span>
                      <span className="shrink-0 text-[10px] text-neutral-500 dark:text-neutral-400">{direction === "asc" ? "↑" : direction === "desc" ? "↓" : ""}</span>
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
                  return (
                    <td key={column.key} onClick={isEditing ? undefined : () => beginEdit(row, column.key)}
                      className="cursor-text border border-neutral-200 p-1 align-top dark:border-neutral-800">
                      {isEditing ? (
                        <input autoFocus value={value}
                          onChange={(event) => setValue(event.target.value)}
                          onBlur={commitEdit}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") { event.preventDefault(); commitEdit(); }
                            if (event.key === "Escape") setEditing(null);
                          }}
                          className="w-full border border-neutral-900 bg-white px-1 py-0.5 text-xs outline-none dark:border-neutral-100 dark:bg-neutral-900" />
                      ) : (
                        <span className="block min-h-[16px] truncate">{cellText(row, column.key)}</span>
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
        <p className="border border-neutral-200 p-4 text-xs text-neutral-500 dark:border-neutral-800 dark:text-neutral-400">{uiT(locale, "projects.emptyTable")}</p>
      ) : null}
    </div>
  );
}