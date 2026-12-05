import { Code2, Eye } from "lucide-react";
import { useState } from "react";
import type { ProjectSummary, TaskDefinition } from "@/api/types";
import { useI18n } from "@/lib/i18n";
import { Badge, StatusDot } from "@/ui/Badge";
import { SectionLabel } from "@/ui/Card";
import { CodeBlock } from "@/ui/CodeBlock";
import { CopyButton } from "@/ui/CopyButton";
import { KeyValue } from "@/ui/KeyValue";
import { Markdown } from "@/ui/Markdown";
import { LiveCountdown } from "@/ui/Time";
import { effectiveRuntime, taskType } from "./taskInfo";

/** Editorial task overview: schedule, runtime metadata, and Markdown/raw prompt view. */
export function TaskOverview({ task, project }: { task: TaskDefinition; project: ProjectSummary }) {
  const { t } = useI18n();
  const runtime = effectiveRuntime(task, project);
  const type = taskType(task);
  const isCodePrompt = task.sourceFormat === "typescript";
  const [showRaw, setShowRaw] = useState(false);

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-3 border-b border-border-subtle pb-5">
        <div className="flex flex-wrap items-center gap-2">
          <Badge tone={type === "agent" ? "accent" : "neutral"} className="font-mono">
            {type}
          </Badge>
          <span className="inline-flex items-center gap-1.5 text-caption text-fg-muted">
            <StatusDot
              look={
                task.enabled
                  ? { labelKey: "tasks.enabled", tone: "success" }
                  : { labelKey: "tasks.disabled", tone: "neutral" }
              }
            />
            {task.enabled ? t("tasks.enabled") : t("tasks.disabled")}
          </span>
          <span className="font-mono text-caption text-fg-muted">
            · {task.isScheduled ? task.cron : t("tasks.manualOnly")}
          </span>
          {task.isScheduled && task.nextRun && (
            <span className="font-mono text-caption text-fg-faint">
              · {t("tasks.nextPrefix")} <LiveCountdown targetAt={task.nextRun} unit="minutes" />
            </span>
          )}
        </div>

        {task.description && (
          <p className="text-body leading-relaxed text-fg">{task.description}</p>
        )}

        <KeyValue
          items={[
            ...(type === "agent"
              ? ([
                  [
                    t("sessions.runtime"),
                    <span key="rt" className="font-mono">
                      {runtime.label}
                      {runtime.overridden ? t("tasks.runtimeOverrideSuffix") : ""}
                    </span>,
                  ],
                ] as const)
              : []),
            ...(task.timezone ? ([[t("tasks.timeZone"), task.timezone]] as const) : []),
            ...(task.timeoutMs
              ? ([[t("tasks.timeout"), `${Math.round(task.timeoutMs / 1000)}s`]] as const)
              : []),
            [
              t("tasks.file"),
              <span key="f" className="font-mono text-caption break-all">
                {task.filePath}
              </span>,
            ],
          ]}
        />
      </header>

      {task.promptTemplate && (
        <section className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <SectionLabel className="px-0">{t("jobs.prompt")}</SectionLabel>
            <div className="flex items-center gap-1">
              {!isCodePrompt && (
                <button
                  type="button"
                  onClick={() => setShowRaw((v) => !v)}
                  className="inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-caption text-fg-muted transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
                >
                  {showRaw ? <Eye className="size-3.5" /> : <Code2 className="size-3.5" />}
                  <span>{showRaw ? t("tasks.preview") : t("tasks.raw")}</span>
                </button>
              )}
              <CopyButton text={task.promptTemplate} label={t("jobs.copyPrompt")} />
            </div>
          </div>
          {isCodePrompt || showRaw ? (
            <CodeBlock
              code={task.promptTemplate}
              language={isCodePrompt ? "ts" : "md"}
              className="my-0"
            />
          ) : (
            <Markdown content={task.promptTemplate} className="leading-relaxed" />
          )}
        </section>
      )}
    </div>
  );
}
