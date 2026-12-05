import { highlightHTML, type ShjLanguage } from "@speed-highlight/core";
import { useEffect, useState } from "react";
import { cn } from "@/lib/cn";
import { CopyButton } from "./CopyButton";

/** Common names and aliases mapped to the languages @speed-highlight/core ships. */
const LANGUAGE_ALIASES: Record<string, ShjLanguage> = {
  javascript: "js",
  js: "js",
  jsx: "js",
  mjs: "js",
  cjs: "js",
  typescript: "ts",
  ts: "ts",
  tsx: "ts",
  mts: "ts",
  cts: "ts",
  html: "html",
  htm: "html",
  xhtml: "html",
  css: "css",
  scss: "css",
  less: "css",
  python: "py",
  py: "py",
  python3: "py",
  py3: "py",
  go: "go",
  golang: "go",
  rust: "rs",
  rs: "rs",
  c: "c",
  cpp: "c",
  "c++": "c",
  cc: "c",
  cxx: "c",
  h: "c",
  hpp: "c",
  java: "java",
  lua: "lua",
  perl: "pl",
  pl: "pl",
  asm: "asm",
  assembly: "asm",
  sh: "bash",
  bash: "bash",
  shell: "bash",
  zsh: "bash",
  fish: "bash",
  docker: "docker",
  dockerfile: "docker",
  make: "make",
  makefile: "make",
  git: "git",
  log: "log",
  json: "json",
  jsonc: "json",
  json5: "json",
  yaml: "yaml",
  yml: "yaml",
  toml: "toml",
  ini: "ini",
  conf: "ini",
  properties: "ini",
  xml: "xml",
  svg: "xml",
  sql: "sql",
  mysql: "sql",
  postgres: "sql",
  postgresql: "sql",
  sqlite: "sql",
  csv: "csv",
  markdown: "md",
  md: "md",
  diff: "diff",
  patch: "diff",
  http: "http",
  regex: "regex",
  regexp: "regex",
  uri: "uri",
  url: "uri",
  todo: "todo",
  bf: "bf",
  brainfuck: "bf",
  text: "plain",
  txt: "plain",
  plain: "plain",
};

function useHighlighted(code: string, language: string): string | null {
  const [html, setHtml] = useState<{ key: string; html: string } | null>(null);
  const key = `${language}\n${code}`;

  useEffect(() => {
    let cancelled = false;
    highlightHTML(code, language)
      .catch(() => highlightHTML(code, "plain"))
      .then((result) => {
        if (!cancelled) setHtml({ key, html: result });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [code, language, key]);

  return html?.key === key ? html.html : null;
}

function Highlighted({ html }: { html: string }) {
  // biome-ignore lint/security/noDangerouslySetInnerHtml: the highlighter escapes the code it wraps
  return <div className="shj-lang whitespace-pre" dangerouslySetInnerHTML={{ __html: html }} />;
}

export function CodeBlock({
  code,
  language = "",
  className,
}: {
  code: string;
  language?: string;
  className?: string;
}) {
  const name = language
    .toLowerCase()
    .trim()
    .replace(/^language-/, "");
  const highlighted = useHighlighted(code, LANGUAGE_ALIASES[name] ?? (name || "plain"));

  return (
    <div
      className={cn(
        "my-3 overflow-hidden rounded-md border border-border-subtle bg-muted",
        className,
      )}
    >
      <div className="flex h-8 items-center justify-between border-b border-border-subtle pr-1 pl-3 text-caption text-fg-muted">
        <span className="font-mono">{name || /* i18n-ignore */ "text"}</span>
        <CopyButton text={code} />
      </div>
      <div className="overflow-x-auto p-3 font-mono text-small">
        {highlighted ? (
          <Highlighted html={highlighted} />
        ) : (
          <pre className="whitespace-pre">{code}</pre>
        )}
      </div>
    </div>
  );
}
