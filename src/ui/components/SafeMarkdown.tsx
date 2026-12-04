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

const linkClass = "text-neutral-900 underline decoration-neutral-400 underline-offset-2 hover:decoration-neutral-900 dark:text-neutral-100 dark:decoration-neutral-600 dark:hover:decoration-neutral-200";

function SafeLink({ href, children }: ComponentPropsWithoutRef<"a">) {
  const url = href === undefined ? "" : safeUrl(href);
  if (url === "") return <span>{children}</span>;
  if (url.startsWith("#")) return <a href={url} className={linkClass}>{children}</a>;
  return <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>{children}</a>;
}

function SafeImage({ src, alt }: ComponentPropsWithoutRef<"img">) {
  const url = src === undefined ? "" : safeUrl(src);
  if (url === "") return <span>{alt}</span>;
  return <img src={url} alt={alt ?? ""} className="max-w-full border border-neutral-200 dark:border-neutral-800" />;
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
  blockquote: ({ children }) => <blockquote className="my-3 border-l-2 border-neutral-300 pl-3 text-sm text-neutral-600 dark:border-neutral-700 dark:text-neutral-400">{children}</blockquote>,
  hr: () => <hr className="my-4 border-neutral-200 dark:border-neutral-800" />,
  table: ({ children }) => (
    <div className="my-2 overflow-x-auto">
      <table className="min-w-full border-collapse text-left text-xs">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-neutral-50 dark:bg-neutral-900">{children}</thead>,
  tbody: ({ children }) => <tbody>{children}</tbody>,
  tr: ({ children }) => <tr className="align-top">{children}</tr>,
  th: ({ children }) => <th className="border border-neutral-200 px-2 py-1 text-left font-semibold break-words align-top dark:border-neutral-800">{children}</th>,
  td: ({ children }) => <td className="border border-neutral-200 px-2 py-1 break-words align-top dark:border-neutral-800">{children}</td>,
  del: ({ children }) => <del className="text-neutral-500 line-through dark:text-neutral-400">{children}</del>,
  pre: ({ children }) => <pre className="my-3 overflow-x-auto border border-neutral-200 bg-neutral-50 p-3 text-xs leading-5 dark:border-neutral-800 dark:bg-neutral-900">{children}</pre>,
  code: ({ children }) => <code className="rounded-sm border border-neutral-200 bg-neutral-50 px-1 py-0.5 font-mono text-[0.85em] dark:border-neutral-800 dark:bg-neutral-900">{children}</code>,
  strong: ({ children }) => <strong className="font-semibold">{children}</strong>,
  em: ({ children }) => <em className="italic">{children}</em>,
};

export function SafeMarkdown({ content }: SafeMarkdownProps) {
  return (
    <div className="text-neutral-900 dark:text-neutral-100">
      <Markdown remarkPlugins={[remarkGfm]} urlTransform={safeUrl as UrlTransform} components={components} skipHtml>{content}</Markdown>
    </div>
  );
}