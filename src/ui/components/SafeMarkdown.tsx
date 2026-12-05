import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { Components, UrlTransform } from "react-markdown";
import type { ComponentPropsWithoutRef } from "react";

export interface SafeMarkdownProps {
  content: string;
}

function safeUrl(value: string): string {
  const trimmed = value.trim();
  if (trimmed.startsWith("#")) return trimmed;
  const compact = trimmed.replace(/[\u0000-\u0020]+/g, "").toLowerCase();
  if (compact.startsWith("http://") || compact.startsWith("https://") || compact.startsWith("mailto:")) {
    return trimmed;
  }
  return "";
}

const linkClass = "text-[var(--ci-text-primary)] underline decoration-neutral-400 underline-offset-2 hover:decoration-neutral-900 dark:text-[var(--ci-text-primary)] dark:decoration-neutral-600 dark:hover:decoration-neutral-200";

function SafeLink({ href, children }: ComponentPropsWithoutRef<"a">) {
  const url = href === undefined ? "" : safeUrl(href);
  if (url === "") return <span>{children}</span>;
  if (url.startsWith("#")) return <a href={url} className={linkClass}>{children}</a>;
  return <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>{children}</a>;
}

function SafeImage({ src, alt }: ComponentPropsWithoutRef<"img">) {
  const url = src === undefined ? "" : safeUrl(src);
  if (url === "") return <span>{alt}</span>;
  return <img src={url} alt={alt ?? ""} className="max-w-full border border-[var(--ci-border-default)]" />;
}

const components: Components = {
  a: SafeLink,
  img: SafeImage,
  h1: ({ children }) => <h1 className="mb-2 mt-5 text-lg font-semibold tracking-tight first:mt-0">{children}</h1>,
  h2: ({ children }) => <h2 className="mb-2 mt-4 text-base font-semibold first:mt-0">{children}</h2>,
  h3: ({ children }) => <h3 className="mb-1 mt-3 text-sm font-semibold first:mt-0">{children}</h3>,
  h4: ({ children }) => <h4 className="mb-1 mt-3 text-xs font-semibold uppercase tracking-wide first:mt-0">{children}</h4>,
  p: ({ children }) => <p className="my-2 text-sm leading-6">{children}</p>,
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5 text-sm">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5 text-sm">{children}</ol>,
  li: ({ children }) => <li className="leading-6">{children}</li>,
  blockquote: ({ children }) => <blockquote className="my-3 border-l-2 border-[var(--ci-border-default)] pl-3 text-sm text-[var(--ci-text-secondary)] dark:border-[var(--ci-border-default)] dark:text-[var(--ci-text-muted)]">{children}</blockquote>,
  hr: () => <hr className="my-4 border-[var(--ci-border-default)]" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-[var(--ci-bg-elevated)]">{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr className="align-top">{children}</tr>,
  th: ({ children }) => <th className="border border-[var(--ci-border-default)] px-2 py-1 text-left font-semibold break-words align-top dark:border-[var(--ci-border-default)]">{children}</th>,
  td: ({ children }) => <td className="border border-[var(--ci-border-default)] px-2 py-1 break-words align-top dark:border-[var(--ci-border-default)]">{children}</td>,
  del: ({ children }) => <del className="text-[var(--ci-text-muted)] line-through dark:text-[var(--ci-text-muted)]">{children}</del>,
  pre: ({ children }) => <pre className="my-3 overflow-x-auto border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] p-3 text-xs leading-5 dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)]">{children}</pre>,
  code: ({ children }) => <code className="rounded-sm border border-[var(--ci-border-default)] bg-[var(--ci-bg-elevated)] px-1 py-0.5 font-mono text-[0.85em] dark:border-[var(--ci-border-default)] dark:bg-[var(--ci-bg-elevated)]">{children}</code>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
};

export function SafeMarkdown({ content }: SafeMarkdownProps) {
  return (
    <div className="text-[var(--ci-text-primary)]">
      <Markdown remarkPlugins={[remarkGfm]} urlTransform={safeUrl as UrlTransform} components={components} skipHtml>{content}</Markdown>
    </div>
  );
}