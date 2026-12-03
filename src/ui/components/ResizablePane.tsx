import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent, ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { uiT, type LocaleCode } from "../../index";

interface StoredPaneState {
  width: number;
  collapsed: boolean;
}

export interface ResizablePaneProps {
  storageKey: string;
  side: "left" | "right";
  defaultWidth: number;
  minWidth: number;
  maxWidth: number;
  collapsedWidth?: number;
  collapsed?: boolean;
  onCollapsedChange?: (next: boolean) => void;
  locale: LocaleCode;
  title?: string;
  collapsedContent?: ReactNode;
  children: ReactNode;
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function readStoredState(key: string, fallbackWidth: number): StoredPaneState {
  try {
    if (typeof localStorage === "undefined") return { width: fallbackWidth, collapsed: false };
    const raw = localStorage.getItem(key);
    if (raw === null) return { width: fallbackWidth, collapsed: false };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed !== "object" || parsed === null) return { width: fallbackWidth, collapsed: false };
    const record = parsed as Record<string, unknown>;
    const storedWidth = record["width"];
    const width = typeof storedWidth === "number" && Number.isFinite(storedWidth) ? storedWidth : fallbackWidth;
    return { width, collapsed: record["collapsed"] === true };
  } catch {
    return { width: fallbackWidth, collapsed: false };
  }
}

export function ResizablePane({
  storageKey,
  side,
  defaultWidth,
  minWidth,
  maxWidth,
  collapsedWidth = 40,
  collapsed,
  onCollapsedChange,
  locale,
  title,
  collapsedContent,
  children,
}: ResizablePaneProps) {
  const [initial] = useState(() => readStoredState(storageKey, defaultWidth));
  const [width, setWidth] = useState(() => clamp(initial.width, minWidth, maxWidth));
  const [innerCollapsed, setInnerCollapsed] = useState(initial.collapsed);
  const dragRef = useRef<{ startX: number; startWidth: number } | null>(null);
  const controlled = collapsed !== undefined;
  const isCollapsed = controlled ? collapsed : innerCollapsed;

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, JSON.stringify({ width, collapsed: isCollapsed }));
    } catch {
      return;
    }
  }, [storageKey, width, isCollapsed]);

  useEffect(() => {
    function handleMove(event: MouseEvent): void {
      const drag = dragRef.current;
      if (drag === null) return;
      const delta = side === "left" ? event.clientX - drag.startX : drag.startX - event.clientX;
      setWidth(clamp(drag.startWidth + delta, minWidth, maxWidth));
    }
    function handleUp(): void {
      if (dragRef.current === null) return;
      dragRef.current = null;
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    }
    window.addEventListener("mousemove", handleMove);
    window.addEventListener("mouseup", handleUp);
    return () => {
      window.removeEventListener("mousemove", handleMove);
      window.removeEventListener("mouseup", handleUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, [side, minWidth, maxWidth]);

  function updateCollapsed(next: boolean): void {
    if (!controlled) setInnerCollapsed(next);
    onCollapsedChange?.(next);
  }

  function handleMouseDown(event: ReactMouseEvent<HTMLDivElement>): void {
    if (isCollapsed) return;
    event.preventDefault();
    dragRef.current = { startX: event.clientX, startWidth: width };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
  }

  const edgeClass = side === "left" ? "border-r" : "border-l";
  const handlePosition = side === "left" ? "right-0" : "left-0";
  const linePosition = side === "left" ? "right-0" : "left-0";
  const collapseIcon = side === "left" ? <ChevronLeft size={14} /> : <ChevronRight size={14} />;
  const expandIcon = side === "left" ? <ChevronRight size={14} /> : <ChevronLeft size={14} />;
  const toggleClass = "rounded-sm border border-neutral-200 p-1 text-neutral-600 hover:bg-neutral-50 dark:border-neutral-800 dark:text-neutral-300 dark:hover:bg-neutral-900";
  const collapseLabel = uiT(locale, "pane.collapse");
  const expandLabel = uiT(locale, "pane.expand");
  const dragLabel = uiT(locale, "pane.dragHint");

  return (
    <div
      data-pane-side={side}
      className={`relative flex h-full shrink-0 flex-col overflow-hidden border-neutral-200 bg-white dark:border-neutral-800 dark:bg-neutral-950 ${edgeClass}`}
      style={{ width: isCollapsed ? collapsedWidth : width }}
    >
      {isCollapsed ? (
        <div className={`flex h-full flex-col items-center gap-1 py-2 ${collapsedContent === undefined ? "justify-center" : ""}`}>
          <button type="button" onClick={() => updateCollapsed(false)} aria-label={expandLabel} title={expandLabel} className={toggleClass}>
            {expandIcon}
          </button>
          {collapsedContent !== undefined ? <div className="min-h-0 w-full flex-1 overflow-hidden">{collapsedContent}</div> : null}
        </div>
      ) : (
        <>
          {title !== undefined ? (
            <div className="flex h-8 shrink-0 items-center justify-between border-b border-neutral-200 px-2 dark:border-neutral-800">
              <span className="truncate text-xs font-semibold">{title}</span>
              <button type="button" onClick={() => updateCollapsed(true)} aria-label={collapseLabel} title={collapseLabel} className={toggleClass}>
                {collapseIcon}
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => updateCollapsed(true)}
              aria-label={collapseLabel}
              title={collapseLabel}
              className={`absolute top-1 z-10 bg-white dark:bg-neutral-950 ${toggleClass} ${side === "left" ? "right-2" : "left-2"}`}
            >
              {collapseIcon}
            </button>
          )}
          <div className="min-h-0 flex-1 overflow-hidden">{children}</div>
        </>
      )}
      {isCollapsed ? null : (
        <div
          role="separator"
          aria-orientation="vertical"
          aria-label={dragLabel}
          title={dragLabel}
          onMouseDown={handleMouseDown}
          className={`group absolute inset-y-0 z-20 w-1 cursor-col-resize ${handlePosition}`}
        >
          <span className={`absolute inset-y-0 w-px bg-neutral-200 transition-colors group-hover:bg-neutral-500 dark:bg-neutral-800 dark:group-hover:bg-neutral-500 ${linePosition}`} />
        </div>
      )}
    </div>
  );
}
