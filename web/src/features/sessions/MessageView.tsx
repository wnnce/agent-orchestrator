import {
  AlertCircle,
  CheckCircle2,
  FileDiff,
  Loader2,
  Puzzle,
  Sparkles,
  Terminal,
  User,
  Wrench,
  XCircle,
} from "lucide-react";
import { cn } from "@/lib/cn";
import { cacheHitRate, formatTokenCount } from "@/lib/formatters";
import { type MessageKey, useI18n } from "@/lib/i18n";
import { usePreferences } from "@/lib/preferences";
import type { ContextBlockView } from "@/api/events";
import type { AssistantMessage, ChatMessage, MessagePart } from "@/live/session";
import { Collapsible } from "@/ui/Collapsible";
import { CopyButton } from "@/ui/CopyButton";
import { Markdown } from "@/ui/Markdown";

function formatClock(iso: string): string {
  const time = Date.parse(iso);
  if (!Number.isFinite(time)) return "";
  return new Date(time).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
}

function MessageHeader({ sender, createdAt }: { sender: "user" | "assistant"; createdAt: string }) {
  const { t } = useI18n();
  const time = formatClock(createdAt);
  const isUser = sender === "user";
  return (
    <div className="flex items-center gap-2 font-mono text-micro text-fg-faint select-none">
      <span
        className={cn(
          "inline-flex size-5 shrink-0 items-center justify-center rounded-full",
          isUser
            ? "border border-border bg-surface-elevated text-fg-muted"
            : "bg-accent text-on-accent",
        )}
      >
        {isUser ? <User className="size-3" /> : <Sparkles className="size-3 fill-current" />}
      </span>
      <span className="font-sans text-caption font-semibold text-fg">
        {isUser ? t("sessions.senderYou") : t("executor.agent")}
      </span>
      {time && (
        <>
          <span>·</span>
          <span className="tabular-nums">{time}</span>
        </>
      )}
    </div>
  );
}

function stateIcon(status: "running" | "completed" | "failed" | "streaming") {
  if (status === "running" || status === "streaming")
    return <Loader2 className="size-3.5 animate-spin text-accent-text" />;
  if (status === "failed") return <XCircle className="size-3.5 text-danger-text" />;
  return <CheckCircle2 className="size-3.5 text-success-text" />;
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
  const { t } = useI18n();
  const { preferences } = usePreferences();
  switch (part.type) {
    case "text":
      return <Markdown content={part.content} />;
    case "reasoning":
      return (
        <Collapsible
          defaultOpen={preferences.expandReasoning}
          icon={<span className="text-micro">✦</span>}
          title={
            <span className={cn(part.status === "streaming" && "shimmer-text")}>
              {part.status === "streaming" ? t("sessions.thinking") : t("sessions.thought")}
            </span>
          }
          bodyClassName="bg-canvas/40"
        >
          <div className="relative">
            {part.content && (
              <div className="absolute top-0 right-0">
                <CopyButton text={part.content} label={t("sessions.copyThought")} />
              </div>
            )}
            <div className="max-h-72 overflow-y-auto pr-8 text-small leading-relaxed whitespace-pre-wrap text-fg-muted">
              {part.content || (part.status === "streaming" ? t("sessions.thinking") : "")}
            </div>
          </div>
        </Collapsible>
      );
    case "command":
      return (
        <Collapsible
          icon={<Terminal />}
          title={<code className="font-mono text-fg">{part.command}</code>}
          trailing={
            <span className="flex shrink-0 items-center gap-1.5">
              {part.exitCode !== undefined && part.exitCode !== 0 && (
                <span className="font-mono text-micro text-danger-text">
                  {t("sessions.exitCode", { code: part.exitCode })}
                </span>
              )}
              {stateIcon(part.status)}
            </span>
          }
          bodyClassName="bg-canvas/40"
        >
          <div className="relative">
            {part.output && (
              <div className="absolute top-0 right-0">
                <CopyButton text={part.output} label={t("sessions.copyOutput")} />
              </div>
            )}
            <pre className="max-h-80 overflow-auto pr-8 font-mono text-caption leading-relaxed whitespace-pre-wrap text-fg-muted">
              {part.output || t("sessions.noOutput")}
            </pre>
          </div>
        </Collapsible>
      );
    case "tool": {
      const hasArgs = Boolean(part.args && Object.keys(part.args).length > 0);
      const hasResult = part.result !== undefined || Boolean(part.error);
      const formattedArgs = hasArgs ? json(part.args) : "";
      const formattedResult = part.error ?? (part.result !== undefined ? json(part.result) : "");
      return (
        <Collapsible
          icon={<Wrench />}
          title={
            <span className="font-mono text-fg">
              {part.serverName ? `${part.serverName} · ` : ""}
              {part.toolName}
            </span>
          }
          trailing={stateIcon(part.status)}
          bodyClassName="bg-canvas/40"
        >
          <div className="flex flex-col gap-3 font-mono text-caption">
            {hasArgs && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-micro font-semibold tracking-wider text-fg-faint uppercase select-none">
                    {t("sessions.parameters")}
                  </span>
                  <CopyButton text={formattedArgs} label={t("sessions.copyParameters")} />
                </div>
                <pre className="max-h-60 overflow-auto rounded-sm border border-border-subtle bg-surface p-2.5 leading-relaxed whitespace-pre-wrap text-fg-muted">
                  {formattedArgs}
                </pre>
              </div>
            )}
            {hasResult && (
              <div className="flex flex-col gap-1">
                <div className="flex items-center justify-between">
                  <span className="text-micro font-semibold tracking-wider text-fg-faint uppercase select-none">
                    {part.error ? t("common.error") : t("sessions.result")}
                  </span>
                  <CopyButton text={formattedResult} label={t("sessions.copyResult")} />
                </div>
                <pre
                  className={cn(
                    "max-h-60 overflow-auto rounded-sm border border-border-subtle bg-surface p-2.5 leading-relaxed whitespace-pre-wrap",
                    part.error ? "text-danger-text" : "text-fg",
                  )}
                >
                  {formattedResult}
                </pre>
              </div>
            )}
            {!hasArgs && !hasResult && (
              <span className="text-fg-faint italic">
                {part.status === "running" ? t("sessions.invokingTool") : t("sessions.noOutput")}
              </span>
            )}
          </div>
        </Collapsible>
      );
    }
    case "context":
      return <ContextView blocks={part.blocks} />;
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

const CONTEXT_STATUS_KEY: Record<ContextBlockView["status"], MessageKey> = {
  ok: "sessions.contextStatusOk",
  truncated: "sessions.contextStatusTruncated",
  failed: "sessions.contextStatusFailed",
  timeout: "sessions.contextStatusTimeout",
};

/** What the project's extensions added to the turn before the agent saw it. */
function ContextView({ blocks }: { blocks: ContextBlockView[] }) {
  const { t } = useI18n();
  const problems = blocks.filter(
    (block) => block.status === "failed" || block.status === "timeout",
  );
  return (
    <Collapsible
      icon={<Puzzle />}
      title={<span className="text-fg-muted">{t("sessions.contextFromExtensions")}</span>}
      trailing={
        <span className="flex shrink-0 items-center gap-1.5 font-mono text-micro text-fg-faint">
          {blocks.length}
          {problems.length > 0 && <AlertCircle className="size-3.5 text-warning-text" />}
        </span>
      }
      bodyClassName="bg-canvas/40"
    >
      <div className="flex flex-col gap-3">
        {blocks.map((block) => (
          <div key={`${block.extension}:${block.stage}`} className="flex flex-col gap-1">
            <div className="flex flex-wrap items-center gap-x-2 font-mono text-micro text-fg-faint">
              <span className="font-semibold text-fg-muted">{block.extension}</span>
              <span>
                {block.stage === "instructions"
                  ? t("sessions.contextStageInstructions")
                  : t("sessions.contextStageContext")}
              </span>
              <span
                className={cn(
                  block.status === "failed" || block.status === "timeout"
                    ? "text-danger-text"
                    : block.status === "truncated"
                      ? "text-warning-text"
                      : undefined,
                )}
              >
                {t(CONTEXT_STATUS_KEY[block.status])}
              </span>
              {block.text && (
                <span>
                  {t("sessions.charsCount", { count: block.text.length.toLocaleString() })}
                </span>
              )}
              <span className="tabular-nums">
                {t("sessions.durationMs", { ms: block.durationMs })}
              </span>
            </div>
            {block.error && <span className="text-caption text-danger-text">{block.error}</span>}
            {block.text && (
              <pre className="max-h-60 overflow-auto rounded-sm border border-border-subtle bg-surface p-2.5 font-mono text-caption leading-relaxed whitespace-pre-wrap text-fg-muted">
                {block.text}
              </pre>
            )}
          </div>
        ))}
      </div>
    </Collapsible>
  );
}

function UsageLine({ usage }: { usage: NonNullable<AssistantMessage["usage"]> }) {
  const { t } = useI18n();
  const hit = cacheHitRate(usage);
  const ctxPct =
    usage.contextUsedTokens !== undefined &&
    usage.contextWindowTokens !== undefined &&
    usage.contextWindowTokens > 0
      ? Math.round((usage.contextUsedTokens / usage.contextWindowTokens) * 100)
      : null;

  return (
    <div
      title={t("sessions.usageTooltip", {
        input: usage.inputTokens.toLocaleString(),
        cacheRead: usage.cacheReadTokens.toLocaleString(),
        cacheWrite: usage.cacheWriteTokens.toLocaleString(),
        output: usage.outputTokens.toLocaleString(),
        reasoning: usage.reasoningTokens.toLocaleString(),
        total: usage.totalTokens.toLocaleString(),
      })}
      className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-micro text-fg-faint tabular-nums select-none"
    >
      {usage.model && <span className="font-medium text-fg-muted">{usage.model}</span>}
      <span>{t("sessions.usageIn", { count: formatTokenCount(usage.inputTokens) })}</span>
      {usage.cacheReadTokens > 0 && (
        <span className="text-success-text">
          {t("sessions.usageCache", { count: formatTokenCount(usage.cacheReadTokens) })}
          {hit !== null ? ` (${hit}%)` : ""}
        </span>
      )}
      {usage.cacheWriteTokens > 0 && (
        <span>{t("sessions.usageWrite", { count: formatTokenCount(usage.cacheWriteTokens) })}</span>
      )}
      <span>{t("sessions.usageOut", { count: formatTokenCount(usage.outputTokens) })}</span>
      {usage.reasoningTokens > 0 && (
        <span>{t("sessions.usageThink", { count: formatTokenCount(usage.reasoningTokens) })}</span>
      )}
      <span>{t("sessions.usageTotal", { count: formatTokenCount(usage.totalTokens) })}</span>
      {ctxPct !== null && (
        <span>
          {t("sessions.usageCtx", {
            used: formatTokenCount(usage.contextUsedTokens),
            total: formatTokenCount(usage.contextWindowTokens),
            pct: ctxPct,
          })}
        </span>
      )}
    </div>
  );
}

/** One message of the conversation. Untouched messages keep their objects, so they skip rendering. */
export function MessageView({ message }: { message: ChatMessage }) {
  const { t } = useI18n();
  if (message.role === "user") {
    return (
      <div className="flex flex-col gap-1.5 select-text">
        <MessageHeader sender="user" createdAt={message.createdAt} />
        <Markdown content={message.text} />
      </div>
    );
  }
  const working = message.status === "streaming";
  return (
    <div className="flex flex-col gap-1.5 select-text">
      <MessageHeader sender="assistant" createdAt={message.createdAt} />
      {message.parts.map((part) => (
        <PartView key={part.id} part={part} />
      ))}
      {working && message.parts.length === 0 && (
        <span className="shimmer-text text-small">{t("sessions.working")}</span>
      )}
      {message.error && (
        <div className="flex items-start gap-2 rounded-md border border-danger-line/50 bg-danger-soft px-3 py-2 text-small text-danger-text">
          <AlertCircle className="mt-0.5 size-4 shrink-0" />
          <span className="min-w-0 break-words">{message.error}</span>
        </div>
      )}
      {!working && (message.usage || message.status === "interrupted") && (
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 pt-0.5 font-mono text-micro text-fg-faint">
          {message.status === "interrupted" && (
            <span className="text-warning-text">{t("sessions.stopped")}</span>
          )}
          {message.usage && <UsageLine usage={message.usage} />}
        </div>
      )}
    </div>
  );
}
