import { useRef, useState } from "react";
import type { DragEvent } from "react";
import { Download, Upload } from "lucide-react";
import { uiT, type LocaleCode, type ModelSlotConfig } from "../../index";
import {
  buildBlankKeyTemplate,
  importKeyFileText,
  KEY_TEMPLATE_FILENAME,
} from "../services/keyFile";
import { store } from "../services/runtime";

export interface KeyFileDropzoneProps {
  locale: LocaleCode;
  onImported?: (info: { importedCount: number; transientPrimary?: ModelSlotConfig }) => void;
}

type ImportStatus =
  | { kind: "idle" }
  | { kind: "ok"; count: number }
  | { kind: "error" };

const idleZone =
  "border-neutral-300 hover:bg-[var(--ci-bg-hover)] dark:border-neutral-700 dark:hover:bg-neutral-900";
const activeZone = "border-neutral-900 bg-neutral-50 dark:border-neutral-100 dark:bg-[var(--ci-bg-elevated)]";

export function KeyFileDropzone({ locale, onImported }: KeyFileDropzoneProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [status, setStatus] = useState<ImportStatus>({ kind: "idle" });
  const [dragging, setDragging] = useState(false);

  function downloadTemplate(): void {
    const blob = new Blob([buildBlankKeyTemplate()], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = KEY_TEMPLATE_FILENAME;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleFile(file: File): Promise<void> {
    try {
      const info = await importKeyFileText(await file.text(), store);
      setStatus({ kind: "ok", count: info.importedCount });
      onImported?.(info);
    } catch {
      setStatus({ kind: "error" });
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>): void {
    event.preventDefault();
    setDragging(false);
    const file = event.dataTransfer.files[0];
    if (file !== undefined) void handleFile(file);
  }

  return (
    <section className="border border-[var(--ci-border-default)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-200 px-3 py-2 dark:border-neutral-800">
        <span className="text-xs font-semibold uppercase tracking-wide">
          {uiT(locale, "keyfile.title")}
        </span>
        <button
          type="button"
          onClick={downloadTemplate}
          className="flex items-center gap-1 rounded-sm border border-neutral-300 px-2 py-1 text-[11px] text-neutral-700 hover:bg-[var(--ci-bg-hover)] dark:border-neutral-700 dark:text-neutral-300 dark:hover:bg-neutral-900"
        >
          <Download size={12} />
          {uiT(locale, "keyfile.download")}
        </button>
      </div>
      <div
        role="button"
        tabIndex={0}
        onClick={() => inputRef.current?.click()}
        onKeyDown={(event) => {
          if (event.key === "Enter" || event.key === " ") inputRef.current?.click();
        }}
        onDragOver={(event) => {
          event.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={handleDrop}
        className={`m-3 flex flex-col items-center gap-1 border border-dashed px-3 py-5 text-center outline-none transition-colors ${dragging ? activeZone : idleZone}`}
      >
        <Upload size={16} className="text-[var(--ci-text-muted)]" />
        <span className="text-xs text-[var(--ci-text-secondary)]">
          {uiT(locale, "keyfile.drop")}
        </span>
        <span className="text-[11px] text-[var(--ci-text-muted)]">
          {uiT(locale, "keyfile.support")}
        </span>
      </div>
      <input
        ref={inputRef}
        type="file"
        accept=".json,.txt,application/json,text/plain"
        className="hidden"
        onChange={(event) => {
          const file = event.target.files?.[0];
          if (file !== undefined) void handleFile(file);
          event.target.value = "";
        }}
      />
      {status.kind === "ok" ? (
        <p className="border-t border-neutral-200 px-3 py-2 text-[11px] text-emerald-700 dark:border-neutral-800 text-[var(--ci-success-text)]">
          {uiT(locale, "keyfile.imported", { count: status.count })}
        </p>
      ) : null}
      {status.kind === "error" ? (
        <p className="border-t border-neutral-200 px-3 py-2 text-[11px] text-red-600 dark:border-neutral-800 text-[var(--ci-danger-text)]">
          {uiT(locale, "keyfile.invalid")}
        </p>
      ) : null}
    </section>
  );
}