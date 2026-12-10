import { useEffect, useMemo, useState, type SyntheticEvent } from "react";
import { uiT, type EmailTranslationDisplayMode, type EmailTranslationRecord, type LocaleCode } from "../../index";
import { applyHtmlDomTranslation } from "../services/htmlDomTranslation";

export type OriginalLayoutMode = "html" | "plain";

export interface EmailOriginalIframeProps {
  emailId?: string;
  bodyHtml: string;
  bodyPlain: string;
  cidMap?: Readonly<Record<string, string>>;
  locale: LocaleCode;
  layoutMode?: OriginalLayoutMode;
  onLayoutModeChange?: (mode: OriginalLayoutMode) => void;
  translationMode?: EmailTranslationDisplayMode;
  translationRecord?: EmailTranslationRecord | null;
}

const BASE_CSS =
  ":root { color-scheme: light; } html, body { background: #ffffff; color: #171717; margin: 0; padding: 12px; font-family: system-ui, -apple-system, sans-serif; font-size: 13px; line-height: 1.55; word-break: break-word; } img { max-width: 100%; height: auto; } table { max-width: 100%; }";
const CSP_BLOCKED = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:;";
const CSP_REMOTE = "default-src 'none'; style-src 'unsafe-inline'; img-src data: blob: https: http:; font-src data: https: http:;";
const BLOCKED_TAGS: readonly string[] = ["script", "object", "embed", "iframe", "base", "link"];
const BUTTON = "ci-seg-btn";
const ACTIVE = "ci-seg-btn ci-seg-btn-active";

function hasRemoteImages(html: string): boolean {
  const markup = /<img\b[^>]*\b(?:src|srcset)\s*=\s*["']?\s*https?:\/\//i;
  const styles = /url\(\s*["']?\s*https?:\/\//i;
  return markup.test(html) || styles.test(html);
}

export function stripUnsafe(doc: Document): void {
  for (const tag of BLOCKED_TAGS) {
    for (const node of Array.from(doc.getElementsByTagName(tag))) node.remove();
  }
  for (const node of Array.from(doc.getElementsByTagName("meta"))) {
    if ((node.getAttribute("http-equiv") ?? "").toLowerCase() === "refresh") node.remove();
  }
  for (const element of Array.from(doc.querySelectorAll("*"))) {
    for (const attribute of Array.from(element.attributes)) {
      if (attribute.name.toLowerCase().startsWith("on")) element.removeAttribute(attribute.name);
    }
  }
}

function wrapDocument(html: string, csp: string): string {
  return `<!DOCTYPE html><html><head><meta http-equiv="Content-Security-Policy" content="${csp}" /><style>${BASE_CSS}</style></head><body>${html}</body></html>`;
}

export function buildSrcDoc(html: string, allowRemote: boolean): string {
  const csp = allowRemote ? CSP_REMOTE : CSP_BLOCKED;
  try {
    if (typeof DOMParser === "undefined") return wrapDocument(html, csp);
    const doc = new DOMParser().parseFromString(html, "text/html");
    stripUnsafe(doc);
    const meta = doc.createElement("meta");
    meta.setAttribute("http-equiv", "Content-Security-Policy");
    meta.setAttribute("content", csp);
    doc.head.insertBefore(meta, doc.head.firstChild);
    const style = doc.createElement("style");
    style.textContent = BASE_CSS;
    doc.head.appendChild(style);
    return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
  } catch {
    return wrapDocument(html, csp);
  }
}

function dataUrlToBlobUrl(dataUrl: string): string | null {
  try {
    if (typeof Blob === "undefined" || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
      return null;
    }
    const match = /^data:([^;,]*)(;base64)?,([\s\S]*)$/i.exec(dataUrl);
    if (match === null) return null;
    const mime = match[1] ?? "";
    const encoded = match[3] ?? "";
    const raw = match[2] === undefined ? decodeURIComponent(encoded) : atob(encoded.replace(/\s+/g, ""));
    const bytes = new Uint8Array(raw.length);
    for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
    const type = mime.length > 0 ? mime : "application/octet-stream";
    return URL.createObjectURL(new Blob([bytes], { type }));
  } catch {
    return null;
  }
}

function replaceCids(html: string, overrides: Readonly<Record<string, string>>): string {
  let result = html;
  for (const key of Object.keys(overrides)) {
    const url = overrides[key];
    if (url !== undefined) result = result.split(`cid:${key}`).join(url);
  }
  return result;
}

function estimateHeight(html: string, plain: string): number {
  const stripped = html.replace(/<[^>]*>/g, " ");
  const source = stripped.trim().length > 0 ? stripped : plain;
  const lines = source.split(/\r?\n/).length + Math.ceil(source.length / 90);
  return Math.max(320, Math.min(960, 260 + lines * 14));
}

export function EmailOriginalIframe(props: EmailOriginalIframeProps) {
  const { emailId, bodyHtml, bodyPlain, cidMap, locale, layoutMode, onLayoutModeChange, translationMode, translationRecord } = props;
  const hasHtml = bodyHtml.trim().length > 0;
  const [innerLayout, setInnerLayout] = useState<OriginalLayoutMode>(hasHtml ? "html" : "plain");
  const [showRemoteImages, setShowRemoteImages] = useState(false);
  const [cidOverrides, setCidOverrides] = useState<Record<string, string>>({});
  const [height, setHeight] = useState(() => estimateHeight(bodyHtml, bodyPlain));
  const remoteDetected = useMemo(() => hasRemoteImages(bodyHtml), [bodyHtml]);
  const effectiveLayoutMode: OriginalLayoutMode = layoutMode ?? innerLayout;

  useEffect(() => {
    setInnerLayout(bodyHtml.trim().length > 0 ? "html" : "plain");
    setShowRemoteImages(false);
    setHeight(estimateHeight(bodyHtml, bodyPlain));
  }, [emailId, bodyHtml, bodyPlain]);

  useEffect(() => {
    const source = cidMap ?? {};
    const referenced = Object.keys(source).filter((key) => bodyHtml.includes(`cid:${key}`));
    const overrides: Record<string, string> = {};
    const created: string[] = [];
    for (const key of referenced) {
      const value = source[key];
      if (value === undefined) continue;
      const blobUrl = value.startsWith("data:") ? dataUrlToBlobUrl(value) : null;
      if (blobUrl !== null) {
        overrides[key] = blobUrl;
        created.push(blobUrl);
      } else {
        overrides[key] = value;
      }
    }
    setCidOverrides(overrides);
    return () => {
      for (const url of created) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          continue;
        }
      }
    };
  }, [bodyHtml, cidMap]);

  const processed = useMemo(() => replaceCids(bodyHtml, cidOverrides), [bodyHtml, cidOverrides]);
  const translationActive = translationRecord !== null
    && translationRecord !== undefined
    && (translationMode === "translated" || translationMode === "bilingual");
  const srcDoc = useMemo(() => {
    if (translationActive && translationRecord !== null && translationRecord !== undefined
      && (translationMode === "translated" || translationMode === "bilingual")) {
      return applyHtmlDomTranslation({
        html: processed,
        segments: translationRecord.segments,
        mode: translationMode,
        allowRemoteImages: showRemoteImages,
        baseCss: BASE_CSS,
        cspBlocked: CSP_BLOCKED,
        cspRemote: CSP_REMOTE,
      });
    }
    return buildSrcDoc(processed, showRemoteImages);
  }, [processed, showRemoteImages, translationActive, translationMode, translationRecord]);

  function changeLayout(next: OriginalLayoutMode): void {
    if (layoutMode === undefined) setInnerLayout(next);
    onLayoutModeChange?.(next);
  }

  function handleLoad(event: SyntheticEvent<HTMLIFrameElement>): void {
    try {
      const scrollHeight = event.currentTarget.contentDocument?.documentElement?.scrollHeight ?? 0;
      if (scrollHeight > 0) setHeight(Math.max(320, scrollHeight + 24));
    } catch {
      return;
    }
  }

  const webLabel = uiT(locale, "detail.webLayout");
  const plainLabel = uiT(locale, "detail.plainLayout");
  const remoteLabel = uiT(locale, showRemoteImages ? "detail.hideRemoteImages" : "detail.showRemoteImages");

  const plainMode: EmailTranslationDisplayMode = translationRecord === null || translationRecord === undefined
    ? "original"
    : (translationMode ?? "original");

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-[var(--ci-border-default)] px-2 py-1 dark:border-[var(--ci-border-default)]">
        <div className="min-w-0">
          {remoteDetected && effectiveLayoutMode === "html" ? (
            <button
              type="button"
              onClick={() => setShowRemoteImages((value) => !value)}
              aria-pressed={showRemoteImages}
              className={BUTTON}
            >
              {remoteLabel}
            </button>
          ) : null}
        </div>
        {hasHtml ? (
          <div className="ci-seg-group" role="group">
            <button type="button" onClick={() => changeLayout("html")} aria-pressed={effectiveLayoutMode === "html"} className={effectiveLayoutMode === "html" ? ACTIVE : BUTTON}>
              {webLabel}
            </button>
            <button type="button" onClick={() => changeLayout("plain")} aria-pressed={effectiveLayoutMode === "plain"} className={effectiveLayoutMode === "plain" ? ACTIVE : BUTTON}>
              {plainLabel}
            </button>
          </div>
        ) : null}
      </div>
      {effectiveLayoutMode === "html" && hasHtml ? (
        <iframe
          sandbox=""
          referrerPolicy="no-referrer"
          srcDoc={srcDoc}
          title={uiT(locale, "detail.originalFrameTitle")}
          onLoad={handleLoad}
          style={{ minHeight: `${height}px` }}
          className="ci-sandbox-frame flex-1 w-full bg-white"
        />
      ) : plainMode === "translated" && translationRecord !== null && translationRecord !== undefined ? (
        <pre data-testid="email-plain-translated-view" className="whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ci-text-secondary)]">{translationRecord.translatedMarkdown}</pre>
      ) : plainMode === "bilingual" && translationRecord !== null && translationRecord !== undefined ? (
        <div data-testid="email-bilingual-view" className="space-y-2">
          {translationRecord.segments.map((segment, index) => (
            <div key={index} className="space-y-1">
              <pre className="whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ci-text-secondary)]">{segment.source}</pre>
              <pre className="whitespace-pre-wrap break-words border-l-2 border-[var(--accent-border)] pl-2 text-xs leading-5 text-[var(--ci-text-primary)]">{segment.translated}</pre>
            </div>
          ))}
        </div>
      ) : (
        <pre className="whitespace-pre-wrap break-words text-xs leading-5 text-[var(--ci-text-secondary)]">{bodyPlain}</pre>
      )}
    </div>
  );
}