import React, { useEffect, useMemo, useState } from "react";
import { useInfiniteQuery } from "@tanstack/react-query";
import { m } from "motion/react";
import { toast } from "sonner";
import { AlertCircle, Check, Clock, Copy, Database, Terminal } from "lucide-react";
import { tasksApi } from "../../api";
import { queryKeys } from "../../queries";
import type {
  TaskDefinition,
  TaskExecutionLogLevel,
  TaskExecutionLogRecord,
  TaskExecutionRecord,
} from "../../types";
import { copyToClipboard } from "../../utils/clipboard";
import { formatDateTime } from "../../utils/formatters";
import { EASE_OUT_EXPO } from "../../utils/motion";
import { LiveDuration } from "../common/LiveTime";
import { LogViewer, type LogEntry } from "../common/LogViewer";

export interface TaskExecutionDetailProps {
  execution: TaskExecutionRecord;
  task?: TaskDefinition | null;
}

export function TaskExecutionDetail({ execution, task }: TaskExecutionDetailProps) {
  const [activeTab, setActiveTab] = useState<"logs" | "state">("logs");
  const [level, setLevel] = useState<TaskExecutionLogLevel | "all">("all");
  const [copiedId, setCopiedId] = useState(false);

  const taskType = (task?.type ?? "ts").toLowerCase();
  const summary = execution.actionsSummary ?? {};
  const isScriptOutput =
    taskType === "script" ||
    (typeof summary.command === "string" &&
      ("stdout" in summary || "stderr" in summary || "exitCode" in summary));
  const isActionOutput =
    taskType === "action" || (typeof summary.action === "string" && "result" in summary);

  useEffect(() => {
    setLevel("all");
    setActiveTab("logs");
  }, [execution.executionId]);

  const logsEnabled = !isScriptOutput && !isActionOutput;
  const isFinishedExecution = execution.status === "success" || execution.status === "failed";

  const logsQuery = useInfiniteQuery({
    queryKey: queryKeys.taskExecutionLogsFiltered(execution.executionId, level),
    queryFn: ({ pageParam }) =>
      tasksApi.listExecutionLogs(execution.executionId, {
        ...(pageParam > 0 ? { afterSeq: pageParam } : {}),
        ...(level !== "all" ? { level } : {}),
        limit: 200,
      }),
    initialPageParam: 0,
    getNextPageParam: (lastPage) => (lastPage.hasMore ? lastPage.nextAfterSeq : undefined),
    enabled: logsEnabled,
    staleTime: isFinishedExecution ? Infinity : 10_000,
  });

  useEffect(() => {
    if (logsQuery.error) {
      console.error("Failed to fetch execution logs:", logsQuery.error);
      toast.error("加载任务日志失败");
    }
  }, [logsQuery.error]);

  const logs = useMemo(() => {
    const pages = logsQuery.data?.pages ?? [];
    const merged: TaskExecutionLogRecord[] = [];
    for (const page of pages) {
      merged.push(...page.logs);
    }
    return merged;
  }, [logsQuery.data]);

  const hasMore = Boolean(logsQuery.hasNextPage);
  const loadingMore = logsQuery.isFetchingNextPage;
  const isLoadingInitialLogs = logsEnabled && logsQuery.isPending;

  const logEntries: LogEntry[] = useMemo(
    () =>
      logs.map((entry) => ({
        key: `${entry.executionId}:${entry.sequence}`,
        sequence: entry.sequence,
        level: entry.level,
        message: entry.message,
        fields: entry.fields,
        createdAt: entry.createdAt,
      })),
    [logs],
  );

  const handleCopyExecutionId = async () => {
    const ok = await copyToClipboard(execution.executionId);
    if (ok) {
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1600);
      toast.success("已复制 Execution ID");
    }
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 min-w-0 overflow-hidden bg-[var(--bg-canvas)] select-text">
      {/* Compact Run Meta + Sub-tabs Bar (matches embedded Agent run 1:1) */}
      <div className="px-6 py-2.5 border-b border-[var(--border-default)] bg-[var(--bg-surface)] shrink-0">
        <div className="max-w-4xl mx-auto w-full space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs">
            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <span
                className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-[var(--radius-xs)] text-[10px] font-semibold border uppercase ${
                  execution.status === "success"
                    ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                    : "text-red-600 dark:text-red-400 bg-red-500/10 border-red-500/20"
                }`}
              >
                <span
                  className={`w-1.5 h-1.5 rounded-full ${
                    execution.status === "success" ? "bg-emerald-500" : "bg-red-500"
                  }`}
                />
                {execution.status}
              </span>

              <button
                type="button"
                onClick={handleCopyExecutionId}
                title={`点击复制 ${execution.executionId}`}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-[var(--radius-xs)] bg-[var(--bg-canvas)] border border-[var(--border-default)] text-[10.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:border-[var(--border-strong)] transition-colors cursor-pointer"
              >
                <span>{execution.executionId.slice(0, 18)}...</span>
                {copiedId ? (
                  <Check className="w-3 h-3 text-emerald-500" />
                ) : (
                  <Copy className="w-3 h-3 opacity-60" />
                )}
              </button>

              <span className="inline-flex items-center gap-1 text-[10.5px] text-[var(--text-muted)]">
                <Clock className="w-3 h-3" />
                <LiveDuration
                  startedAt={execution.startedAt}
                  finishedAt={execution.finishedAt}
                  durationMs={execution.durationMs}
                />
              </span>

              {execution.startedAt && (
                <span className="text-[10.5px] text-[var(--text-muted)] hidden lg:inline">
                  {formatDateTime(execution.startedAt)}
                </span>
              )}
            </div>

            <div className="flex items-center gap-0.5 bg-[var(--bg-canvas)] p-0.5 rounded-[var(--radius-sm)] border border-[var(--border-default)] text-[10.5px]">
              <button
                type="button"
                onClick={() => setActiveTab("logs")}
                className={`px-2 py-0.5 rounded-[var(--radius-xs)] transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  activeTab === "logs"
                    ? "bg-[var(--primary)] text-[var(--text-inverted)] font-medium"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Terminal className="w-3 h-3" />
                <span>
                  日志
                  {!isScriptOutput && !isActionOutput
                    ? ` (${logs.length}${hasMore ? "+" : ""})`
                    : ""}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setActiveTab("state")}
                className={`px-2 py-0.5 rounded-[var(--radius-xs)] transition-colors cursor-pointer inline-flex items-center gap-1 ${
                  activeTab === "state"
                    ? "bg-[var(--primary)] text-[var(--text-inverted)] font-medium"
                    : "text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                }`}
              >
                <Database className="w-3 h-3" />
                <span>状态与输出</span>
              </button>
            </div>
          </div>

          {execution.errorMessage && (
            <div className="flex items-start gap-2 px-3 py-1.5 rounded-[var(--radius-sm)] border border-red-500/30 bg-red-500/10 text-[11px] text-red-600 dark:text-red-400 font-mono">
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-500" />
              <span className="break-words leading-relaxed">{execution.errorMessage}</span>
            </div>
          )}
        </div>
      </div>

      {/* Tab Body */}
      <m.div
        key={`${execution.executionId}:${activeTab}`}
        initial={{ opacity: 0, y: 4 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.14, ease: EASE_OUT_EXPO }}
        className="flex-1 flex flex-col min-h-0 overflow-hidden bg-[var(--bg-canvas)]"
      >
        {activeTab === "logs" ? (
          isScriptOutput ? (
            <div className="flex-1 overflow-y-auto px-6 py-5 font-mono text-xs">
              <div className="max-w-4xl mx-auto w-full space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 p-4 rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                  <div className="min-w-0">
                    <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">
                      Command
                    </div>
                    <code className="text-[var(--text-primary)] break-all">
                      {String(summary.command ?? "")}
                    </code>
                  </div>
                  {"exitCode" in summary && (
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-[var(--radius-xs)] border shrink-0 ${
                        summary.exitCode === 0
                          ? "text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 border-emerald-500/20"
                          : "text-red-600 dark:text-red-400 bg-red-500/10 border-red-500/20"
                      }`}
                    >
                      exit {String(summary.exitCode)}
                    </span>
                  )}
                </div>

                <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="px-4 py-2 border-b border-[var(--border-default)] bg-[var(--bg-table-header)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    stdout
                  </div>
                  <pre className="p-4 bg-[var(--bg-code)] text-[11.5px] text-[var(--text-code)] whitespace-pre-wrap overflow-x-auto leading-relaxed">
                    {typeof summary.stdout === "string" && summary.stdout.length > 0
                      ? summary.stdout
                      : "(empty)"}
                  </pre>
                </div>

                {typeof summary.stderr === "string" && summary.stderr.length > 0 && (
                  <div className="rounded-[var(--radius-md)] border border-red-500/25 bg-[var(--bg-surface)] overflow-hidden">
                    <div className="px-4 py-2 border-b border-red-500/20 bg-red-500/10 text-[10.5px] font-semibold uppercase tracking-wider text-red-600 dark:text-red-400">
                      stderr
                    </div>
                    <pre className="p-4 bg-red-500/5 text-[11.5px] text-red-600 dark:text-red-400 whitespace-pre-wrap overflow-x-auto leading-relaxed">
                      {summary.stderr}
                    </pre>
                  </div>
                )}
              </div>
            </div>
          ) : isActionOutput ? (
            <div className="flex-1 overflow-y-auto px-6 py-5 font-mono text-xs">
              <div className="max-w-4xl mx-auto w-full space-y-4">
                <div className="p-4 rounded-[var(--radius-md)] bg-[var(--bg-surface)] border border-[var(--border-default)]">
                  <div className="text-[10px] uppercase tracking-wider text-[var(--text-muted)] mb-1">
                    Action
                  </div>
                  <div className="text-[var(--text-primary)] font-semibold">
                    {String(summary.action ?? "")}
                  </div>
                </div>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="px-4 py-2 border-b border-[var(--border-default)] bg-[var(--bg-table-header)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    Result
                  </div>
                  <pre className="p-4 bg-[var(--bg-code)] text-[11.5px] text-[var(--text-code)] overflow-x-auto leading-relaxed">
                    {JSON.stringify(summary.result ?? null, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          ) : (
            <div className="flex-1 flex flex-col min-h-0 px-6 py-5">
              <div className="max-w-4xl mx-auto w-full flex-1 flex flex-col min-h-0">
                <LogViewer
                  logs={logEntries}
                  loading={isLoadingInitialLogs}
                  emptyText="本次执行无日志输出"
                  level={level}
                  onLevelChange={(nextLevel) => setLevel(nextLevel)}
                  onRefresh={() => void logsQuery.refetch()}
                  hasMore={hasMore}
                  loadingMore={loadingMore}
                  onLoadMore={() => void logsQuery.fetchNextPage()}
                  fillHeight
                />
              </div>
            </div>
          )
        ) : (
          <div className="flex-1 overflow-y-auto px-6 py-5 font-mono text-xs">
            <div className="max-w-4xl mx-auto w-full space-y-4">
              {execution.actionsSummary && Object.keys(execution.actionsSummary).length > 0 && (
                <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="px-4 py-2 border-b border-[var(--border-default)] bg-[var(--bg-table-header)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    actionsSummary
                  </div>
                  <pre className="p-4 bg-[var(--bg-code)] text-[11.5px] text-[var(--text-code)] overflow-x-auto max-h-60 leading-relaxed">
                    {JSON.stringify(execution.actionsSummary, null, 2)}
                  </pre>
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="px-4 py-2 border-b border-[var(--border-default)] bg-[var(--bg-table-header)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    stateBefore
                  </div>
                  <pre className="p-4 bg-[var(--bg-code)] text-[11.5px] text-[var(--text-code)] overflow-x-auto max-h-72 leading-relaxed">
                    {JSON.stringify(execution.stateBefore || {}, null, 2)}
                  </pre>
                </div>
                <div className="rounded-[var(--radius-md)] border border-[var(--border-default)] bg-[var(--bg-surface)] overflow-hidden">
                  <div className="px-4 py-2 border-b border-[var(--border-default)] bg-[var(--bg-table-header)] text-[10.5px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                    stateAfter
                  </div>
                  <pre className="p-4 bg-[var(--bg-code)] text-[11.5px] text-[var(--text-code)] overflow-x-auto max-h-72 leading-relaxed">
                    {JSON.stringify(execution.stateAfter || {}, null, 2)}
                  </pre>
                </div>
              </div>
            </div>
          </div>
        )}
      </m.div>
    </div>
  );
}
