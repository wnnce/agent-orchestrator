import type { ReactNode } from "react";
import { type Components, Streamdown } from "streamdown";
import { cn } from "@/lib/cn";
import { t } from "@/lib/i18n";
import { CodeBlock } from "./CodeBlock";
import { Mermaid } from "./Mermaid";
import { ZoomableCanvas } from "./ZoomableCanvas";

function textOf(node: ReactNode): string {
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join("");
  if (node && typeof node === "object" && "props" in node) {
    return textOf((node.props as { children?: ReactNode }).children);
  }
  return "";
}

const inlineCode = "rounded-sm border border-border-subtle bg-muted px-1 py-0.5 font-mono";

const components: Components = {
  inlineCode: ({ children }) => <code className={inlineCode}>{children}</code>,
  code: ({ className, children }) => {
    const language =
      /language-([\w+-]+)/.exec(typeof className === "string" ? className : "")?.[1] ?? "";
    const code = textOf(children as ReactNode).replace(/\n$/, "");
    if (language === "mermaid") return <Mermaid code={code} />;
    if (language || code.includes("\n")) return <CodeBlock code={code} language={language} />;
    return <code className={inlineCode}>{children as ReactNode}</code>;
  },
  table: ({ children }) => (
    <div className="my-3 overflow-x-auto rounded-md border border-border-subtle">
      <table className="w-full border-collapse text-small">{children}</table>
    </div>
  ),
  thead: ({ children }) => <thead className="bg-muted">{children}</thead>,
  th: ({ children }) => (
    <th className="border-b border-border-subtle px-3 py-2 text-left font-semibold">{children}</th>
  ),
  td: ({ children }) => (
    <td className="border-t border-border-subtle px-3 py-2 align-top text-fg-muted">{children}</td>
  ),
  a: ({ href, children }) => (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium text-accent-text underline decoration-accent-line underline-offset-2"
    >
      {children}
    </a>
  ),
  blockquote: ({ children }) => (
    <blockquote className="my-2 border-l-2 border-border-strong pl-3 text-fg-muted">
      {children}
    </blockquote>
  ),
  ul: ({ children }) => <ul className="my-2 list-disc space-y-1 pl-5">{children}</ul>,
  ol: ({ children }) => <ol className="my-2 list-decimal space-y-1 pl-5">{children}</ol>,
  p: ({ children }) => <p className="my-2 first:mt-0 last:mb-0">{children}</p>,
  h1: ({ children }) => (
    <h1 className="mt-4 mb-2 text-heading font-semibold first:mt-0">{children}</h1>
  ),
  h2: ({ children }) => (
    <h2 className="mt-4 mb-2 text-title font-semibold first:mt-0">{children}</h2>
  ),
  h3: ({ children }) => (
    <h3 className="mt-3 mb-1 text-body font-semibold first:mt-0">{children}</h3>
  ),
  hr: () => <hr className="my-4 border-border-subtle" />,
  img: ({ src, alt }) => (
    <span className="my-3 block overflow-hidden rounded-md border border-border-subtle bg-muted">
      <ZoomableCanvas label={alt || t("ui.image")}>
        <img
          src={typeof src === "string" ? src : undefined}
          alt={alt}
          className="max-h-80 max-w-full object-contain"
        />
      </ZoomableCanvas>
    </span>
  ),
};

const componentsWithBreaks: Components = {
  ...components,
  p: ({ children }) => <p className="my-2 whitespace-pre-line first:mt-0 last:mb-0">{children}</p>,
  li: ({ children }) => <li className="whitespace-pre-line">{children}</li>,
};

/** Renders agent or user Markdown, including while it streams in. */
export function Markdown({
  content,
  className,
  preserveBreaks = false,
}: {
  content: string;
  className?: string;
  /** Keep single line breaks inside paragraphs and list items (for plain or mixed prompts). */
  preserveBreaks?: boolean;
}) {
  return (
    <div className={cn("min-w-0 text-body break-words text-fg", className)}>
      <Streamdown components={preserveBreaks ? componentsWithBreaks : components}>
        {content}
      </Streamdown>
    </div>
  );
}
