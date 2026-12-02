import {
  AlertCircle,
  CheckCircle2,
  ChevronRight,
  FileDiff,
  Loader2,
  Terminal,
  Wrench,
  XCircle,
} from "lucide-react";
import type { ReactNode } from "react";
import type { AssistantMessage, ChatMessage, MessagePart } from "@/live/session";
import { cn } from "@/lib/cn";
import { cacheHitRate, formatTokenCount } from "@/lib/formatters";
import { Markdown } from "@/ui/Markdown";

function stateIcon(status: "running" | "completed" | "failed" | "streaming") {
  if (status === "running" || status === "streaming")
    return <Loader2 className="size-3.5 animate-spin text-accent-text" />;
  if (status === "failed") return <XCircle className="size-3.5 text-danger-text" />;
  return <CheckCircle2 className="size-3.5 text-success-text" />;
}

/** A collapsible step of the agent's work: thinking, a command, a tool call. */
function Step({
  icon,
  title,
  status,
  children,
}: {
  icon: ReactNode;
  title: ReactNode;
  status?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <details className="group/step rounded-md border border-border-subtle bg-surface [&[open]>summary_.chev]:rotate-90">
      <summary className="flex min-h-10 cursor-pointer list-none items-center gap-2 px-3 py-2 text-small text-fg-muted select-none [&::-webkit-details-marker]:hidden">
        <ChevronRight className="chev size-3.5 shrink-0 transition-transform" />
        <span className="shrink-0 [&_svg]:size-3.5">{icon}</span>
        <span className="min-w-0 flex-1 truncate">{title}</span>
        {status}
      </summary>
      {children && <div className="border-t border-border-subtle px-3 py-2">{children}</div>}
    </details>
  );
}

function json(value: unknown): string {
  if (typeof value === "string") return value;
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function PartView({ part }: { part: MessagePart }) {
  switch (part.type) {
    case "text":
      return <Markdown content={part.content} />;
    case "reasoning":
      return (
        <Step
          icon={<span className="text-caption">✦</span>}
          title={
            <span className={cn(part.status === "streaming" && "shimmer-text")}>
              {part.status === "streaming" ? "Thinking…" : "Thought"}
            </span>
          }
        >
          <div className="text-small whitespace-pre-wrap text-fg-muted">{part.content}</div>
        </Step>
      );
    case "command":
      return (
        <Step
          icon={<Terminal />}
          title={<code className="font-mono text-fg">{part.command}</code>}
          status={
            <span className="flex shrink-0 items-center gap-1.5">
              {part.exitCode !== undefined && part.exitCode !== 0 && (
                <span className="text-caption text-danger-text">exit {part.exitCode}</span>
              )}
              {stateIcon(part.status)}
            </span>
          }
        >
          <pre className="max-h-80 overflow-auto font-mono text-caption whitespace-pre-wrap text-fg-muted">
            {part.output || "(no output)"}
          </pre>
        </Step>
      );
    case "tool":
      return (
        <Step
          icon={<Wrench />}
          title={
            <span className="font-mono text-fg">
              {part.serverName ? `${part.serverName} · ` : ""}
              {part.toolName}
            </span>
          }
          status={stateIcon(part.status)}
        >
          <div className="flex flex-col gap-2 font-mono text-caption">
            {part.args && Object.keys(part.args).length > 0 && (
              <pre className="max-h-60 overflow-auto whitespace-pre-wrap text-fg-muted">
                {json(part.args)}
              </pre>
            )}
            {(part.result !== undefined || part.error) && (
              <pre
                className={cn(
                  "max-h-60 overflow-auto border-t border-border-subtle pt-2 whitespace-pre-wrap",
                  part.error ? "text-danger-text" : "text-fg",
                )}
              >
                {part.error ?? json(part.result)}
              </pre>
            )}
          </div>
        </Step>
      );
    case "file":
      return (
        <div className="flex items-center gap-2 px-1 text-small text-fg-muted">
          <FileDiff className="size-3.5 shrink-0" />
          <span className="min-w-0 truncate font-mono">{part.path}</span>
          {part.added !== undefined && <span className="text-success-text">+{part.added}</span>}
          {part.removed !== undefined && <span className="text-danger-text">−{part.removed}</span>}
        </div>
      );
  }
}

function UsageLine({ usage }: { usage: NonNullable<AssistantMessage["usage"]> }) {
  const hit = cacheHitRate(usage);
  return (
    <span
      title={`in ${usage.inputTokens} · cached ${usage.cacheReadTokens} · out ${usage.outputTokens}`}
    >
      {formatTokenCount(usage.totalTokens)} tokens{hit !== null ? ` · ${hit}% cached` : ""}
      {usage.model ? ` · ${usage.model}` : ""}
    </span>
  );
}

/** One message of the conversation. Untouched messages keep their objects, so they skip rendering. */
export function MessageView({ message }: { message: ChatMessage }) {
  if (message.role === "user") {
    return (
      <div className="flex justify-end pl-10">
        <div className="max-w-full rounded-xl rounded-br-sm bg-accent-soft px-4 py-2.5 text-body whitespace-pre-wrap text-fg select-text">
          {message.text}
        </div>
      </div>
    );
  }
  const working = message.status === "streaming";
  return (
    <div className="flex flex-col gap-2 select-text">
      {message.parts.map((part) => (
        <PartView key={part.id} part={part} />
      ))}
      {working && message.parts.length === 0 && (
        <span className="shimmer-text text-small">Working…</span>
      )}
      {message.error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-line/50 bg-danger-soft px-3 py-2 text-small text-danger-text">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{message.error}</span>
        </div>
      )}
      {!working && (message.usage || message.status === "interrupted") && (
        <div className="text-caption text-fg-faint">
          {message.status === "interrupted" && "Stopped · "}
          {message.usage && <UsageLine usage={message.usage} />}
        </div>
      )}
    </div>
  );
}
