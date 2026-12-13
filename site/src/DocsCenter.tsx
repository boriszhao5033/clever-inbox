import { useEffect, useMemo, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import { BookOpen, Check, Copy, ExternalLink, FileText, Settings2, Wrench } from "lucide-react";
import type { AnchorHTMLAttributes, HTMLAttributes, ImgHTMLAttributes, MouseEvent as ReactMouseEvent, ReactNode } from "react";
import type { SiteCopy } from "./i18n/siteCopy";
import type { SiteLocale } from "./lib/themeAndLocale";
import installZh from "../../docs/INSTALL_GUIDE.zh-CN.md?raw";
import installEn from "../../docs/INSTALL_GUIDE.en-US.md?raw";
import configZh from "../../docs/CONFIGURATION_GUIDE.zh-CN.md?raw";
import configEn from "../../docs/CONFIGURATION_GUIDE.en-US.md?raw";
import manualZh from "../../src/docs/MANUAL.zh-CN.md?raw";
import manualEn from "../../src/docs/MANUAL.en-US.md?raw";
import archZh from "../../docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md?raw";
import archEn from "../../docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md?raw";

type DocId = "install" | "config" | "manual" | "arch";

interface DocSource {
  zh: string;
  en: string;
  pathZh: string;
  pathEn: string;
}

const DOC_ORDER: readonly DocId[] = ["install", "config", "manual", "arch"];

const DOC_SOURCES: Record<DocId, DocSource> = {
  install: {
    zh: installZh,
    en: installEn,
    pathZh: "docs/INSTALL_GUIDE.zh-CN.md",
    pathEn: "docs/INSTALL_GUIDE.en-US.md",
  },
  config: {
    zh: configZh,
    en: configEn,
    pathZh: "docs/CONFIGURATION_GUIDE.zh-CN.md",
    pathEn: "docs/CONFIGURATION_GUIDE.en-US.md",
  },
  manual: {
    zh: manualZh,
    en: manualEn,
    pathZh: "src/docs/MANUAL.zh-CN.md",
    pathEn: "src/docs/MANUAL.en-US.md",
  },
  arch: {
    zh: archZh,
    en: archEn,
    pathZh: "docs/ARCHITECTURE_AND_MAINTENANCE.zh-CN.md",
    pathEn: "docs/ARCHITECTURE_AND_MAINTENANCE.en-US.md",
  },
};

const DOC_ICONS: Record<DocId, typeof BookOpen> = {
  install: Wrench,
  config: Settings2,
  manual: BookOpen,
  arch: FileText,
};

const GITHUB_BLOB_BASE = "https://github.com/Boriszhao5033/clever-inbox/blob/main/";

interface TocEntry {
  level: 2 | 3;
  text: string;
  id: string;
}

interface DocsCenterProps {
  copy: SiteCopy;
  locale: SiteLocale;
  onSelectLocale: (locale: SiteLocale) => void;
}

function flattenText(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map((child) => flattenText(child)).join("");
  if (typeof node === "object" && node !== null && "props" in node) {
    const props = (node as { props?: { children?: ReactNode } }).props;
    return flattenText(props?.children ?? "");
  }
  return "";
}

function cleanInlineMarkdown(text: string): string {
  return text
    .replace(/`([^`]*)`/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]+>/g, "")
    .trim();
}

function slugify(text: string): string {
  const cleaned = cleanInlineMarkdown(text)
    .toLowerCase()
    .replace(/&[a-z]+;/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  return cleaned.length > 0 ? cleaned.slice(0, 90) : "section";
}

function extractToc(markdown: string): TocEntry[] {
  const entries: TocEntry[] = [];
  let inFence = false;
  for (const line of markdown.split(/\r?\n/)) {
    if (line.trimStart().startsWith("```")) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^(##|###)\s+(.+?)\s*#*\s*$/.exec(line);
    if (match === null) continue;
    const marker = match[1];
    const rawText = match[2];
    if (marker === undefined || rawText === undefined) continue;
    const text = cleanInlineMarkdown(rawText);
    entries.push({ level: marker === "##" ? 2 : 3, text, id: slugify(text) });
  }
  return entries;
}

function resolveRelativePath(sourcePath: string, href: string): string {
  const [pathPartRaw, hashPart] = href.split("#");
  const pathPart = pathPartRaw ?? "";
  const segments = sourcePath.split("/");
  segments.pop();
  for (const segment of pathPart.split("/")) {
    if (segment === "" || segment === ".") continue;
    if (segment === "..") segments.pop();
    else segments.push(segment);
  }
  const resolved = segments.join("/");
  return hashPart !== undefined ? `${resolved}#${hashPart}` : resolved;
}

function githubUrl(path: string): string {
  const [pathPart, hashPart] = path.split("#");
  const encoded = (pathPart ?? "")
    .split("/")
    .map((segment) => encodeURIComponent(segment))
    .join("/");
  return `${GITHUB_BLOB_BASE}${encoded}${hashPart !== undefined ? `#${hashPart}` : ""}`;
}

function detectDocTarget(href: string): { doc: DocId; locale: SiteLocale } | null {
  const withoutHash = (href.split("#")[0] ?? "").split("?")[0] ?? "";
  const fileName = withoutHash.split("/").pop() ?? withoutHash;
  const locale: SiteLocale = fileName.includes(".en-US.") ? "en-US" : "zh-CN";
  if (fileName.startsWith("INSTALL_GUIDE.")) return { doc: "install", locale };
  if (fileName.startsWith("CONFIGURATION_GUIDE.")) return { doc: "config", locale };
  if (fileName.startsWith("MANUAL.")) return { doc: "manual", locale };
  if (fileName.startsWith("ARCHITECTURE_AND_MAINTENANCE.")) return { doc: "arch", locale };
  return null;
}

export function DocsCenter({ copy, locale, onSelectLocale }: DocsCenterProps): JSX.Element {
  const [activeDoc, setActiveDoc] = useState<DocId>("install");
  const [copiedCode, setCopiedCode] = useState<string | null>(null);
  const source = DOC_SOURCES[activeDoc];
  const markdown = locale === "zh-CN" ? source.zh : source.en;
  const sourcePath = locale === "zh-CN" ? source.pathZh : source.pathEn;
  const toc = useMemo(() => extractToc(markdown), [markdown]);

  useEffect(() => {
    if (copiedCode === null) return undefined;
    const timer = window.setTimeout(() => setCopiedCode(null), 1800);
    return () => window.clearTimeout(timer);
  }, [copiedCode]);

  async function copyCode(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(text);
    } catch {
      setCopiedCode(null);
    }
  }

  function handleDocLink(href: string): { href: string; external: boolean; switchTo?: DocId; switchLocale?: SiteLocale } {
    if (href.startsWith("#")) return { href, external: false };
    if (/^(https?:|mailto:|tel:)/i.test(href)) return { href, external: true };
    const target = detectDocTarget(href);
    if (target !== null) {
      return { href: "#docs", external: false, switchTo: target.doc, switchLocale: target.locale };
    }
    return { href: githubUrl(resolveRelativePath(sourcePath, href)), external: true };
  }

  function handleTocClick(event: ReactMouseEvent<HTMLAnchorElement>, id: string): void {
    event.preventDefault();
    const target = document.getElementById(id);
    if (target !== null) {
      target.scrollIntoView({ behavior: "smooth", block: "start" });
      window.history.replaceState(null, "", `#${id}`);
    }
  }

  const components = {
    h1: ({ children, ...props }: HTMLAttributes<HTMLHeadingElement>) => <h1 {...props}>{children}</h1>,
    h2: ({ children, ...props }: HTMLAttributes<HTMLHeadingElement>) => (
      <h2 {...props} id={slugify(flattenText(children))}>
        {children}
      </h2>
    ),
    h3: ({ children, ...props }: HTMLAttributes<HTMLHeadingElement>) => (
      <h3 {...props} id={slugify(flattenText(children))}>
        {children}
      </h3>
    ),
    a: ({ href, children, ...props }: AnchorHTMLAttributes<HTMLAnchorElement>) => {
      if (href === undefined) return <a {...props}>{children}</a>;
      const resolved = handleDocLink(href);
      if (resolved.external) {
        return (
          <a {...props} href={resolved.href} target="_blank" rel="noopener noreferrer">
            {children}
          </a>
        );
      }
      return (
        <a
          {...props}
          href={resolved.href}
          onClick={(event) => {
            if (resolved.switchTo !== undefined) {
              event.preventDefault();
              setActiveDoc(resolved.switchTo);
              if (resolved.switchLocale !== undefined && resolved.switchLocale !== locale) {
                onSelectLocale(resolved.switchLocale);
              }
              return;
            }
            if (href.startsWith("#")) {
              event.preventDefault();
              const target = document.getElementById(href.slice(1));
              if (target !== null) target.scrollIntoView({ behavior: "smooth", block: "start" });
            }
          }}
        >
          {children}
        </a>
      );
    },
    pre: ({ children, ...props }: HTMLAttributes<HTMLPreElement>) => {
      const plain = flattenText(children).replace(/\n$/, "");
      return (
        <div className="ci-code-block">
          <pre {...props}>{children}</pre>
          <button
            type="button"
            className="ci-code-copy"
            onClick={() => void copyCode(plain)}
            aria-label={copiedCode === plain ? copy.docs.copiedCode : copy.docs.copyCode}
          >
            {copiedCode === plain ? <Check size={10} aria-hidden="true" /> : <Copy size={10} aria-hidden="true" />}
            {copiedCode === plain ? copy.docs.copiedCode : copy.docs.copyCode}
          </button>
        </div>
      );
    },
    img: ({ src, alt, ...props }: ImgHTMLAttributes<HTMLImageElement>) => {
      const sourceValue = typeof src === "string" ? src : "";
      const resolved =
        sourceValue.length > 0 && !/^(https?:|data:)/i.test(sourceValue)
          ? `https://raw.githubusercontent.com/Boriszhao5033/clever-inbox/main/${resolveRelativePath(sourcePath, sourceValue)}`
          : sourceValue;
      return <img {...props} src={resolved} alt={alt ?? ""} loading="lazy" />;
    },
  };

  const githubSource = githubUrl(sourcePath);

  return (
    <section className="ci-section" id="docs">
      <div className="ci-shell">
        <div className="ci-section-head">
          <span className="ci-eyebrow">{copy.docs.eyebrow}</span>
          <h2 className="ci-section-title">{copy.docs.title}</h2>
          <p className="ci-section-sub">{copy.docs.subtitle}</p>
        </div>
        <div className="ci-docs-shell">
          <aside className="ci-docs-side">
            <div className="ci-docs-side-inner">
              <div className="ci-docs-tab-list" role="tablist" aria-label={copy.docs.eyebrow}>
                {DOC_ORDER.map((docId) => {
                  const Icon = DOC_ICONS[docId];
                  const testIds: Record<DocId, string> = {
                    install: "doc-tab-install",
                    config: "doc-tab-config",
                    manual: "doc-tab-manual",
                    arch: "doc-tab-arch",
                  };
                  return (
                    <button
                      key={docId}
                      type="button"
                      role="tab"
                      aria-selected={activeDoc === docId}
                      className="ci-docs-tab"
                      data-testid={testIds[docId]}
                      onClick={() => setActiveDoc(docId)}
                    >
                      <Icon size={13} aria-hidden="true" />
                      {copy.docs.tabs[docId]}
                    </button>
                  );
                })}
              </div>
              <div className="ci-toc-title">{copy.docs.tocTitle}</div>
              {toc.length === 0 ? (
                <div className="ci-toc-empty">{copy.docs.emptyToc}</div>
              ) : (
                <nav className="ci-toc" aria-label={copy.docs.tocTitle}>
                  {toc.map((entry, entryIndex) => (
                    <a
                      key={`${entry.id}-${entry.level}-${entryIndex}`}
                      href={`#${entry.id}`}
                      data-level={entry.level}
                      onClick={(event) => handleTocClick(event, entry.id)}
                    >
                      {entry.text}
                    </a>
                  ))}
                </nav>
              )}
            </div>
          </aside>
          <div className="ci-docs-main">
            <div className="ci-docs-head">
              <h3>{copy.docs.tabs[activeDoc]}</h3>
              <a
                className="ci-link ci-gh-link"
                href={githubSource}
                target="_blank"
                rel="noopener noreferrer"
                style={{ fontSize: 10.5, color: "var(--accent)", display: "inline-flex", alignItems: "center", gap: 4 }}
              >
                {copy.docs.openOnGithub}
                <ExternalLink size={11} aria-hidden="true" />
              </a>
              <p>{copy.docs.hints[activeDoc]}</p>
            </div>
            <article className="ci-prose">
              <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>
                {markdown}
              </ReactMarkdown>
            </article>
          </div>
        </div>
      </div>
    </section>
  );
}