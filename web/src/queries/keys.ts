/** Every query key, so invalidation and cache writes never spell one by hand. */
export const keys = {
  projects: () => ["projects"] as const,
  project: (projectId: string) => ["projects", projectId] as const,
  overview: (projectId: string) => ["projects", projectId, "overview"] as const,
  metrics: (projectId: string, range: string, tz: string) =>
    ["projects", projectId, "metrics", range, tz] as const,
  projectConfig: (projectId: string, kind: "skills" | "tools" | "hooks" | "listeners") =>
    ["projects", projectId, "config", kind] as const,
  runtimes: () => ["runtimes"] as const,

  sessions: (projectId: string) => ["projects", projectId, "sessions"] as const,
  session: (sessionId: string) => ["sessions", sessionId] as const,
  sessionArtifacts: (sessionId: string) => ["sessions", sessionId, "artifacts"] as const,
  sessionJobs: (sessionId: string) => ["sessions", sessionId, "jobs"] as const,

  jobs: (projectId: string, status?: number) =>
    status === undefined
      ? (["projects", projectId, "jobs"] as const)
      : (["projects", projectId, "jobs", status] as const),

  pipelines: (projectId: string) => ["projects", projectId, "pipelines"] as const,
  pipelineRuns: (projectId: string, pipelineId?: string, version?: number) =>
    ["projects", projectId, "pipeline-runs", pipelineId, version].filter(
      (part) => part !== undefined,
    ),
  run: (runId: string) => ["pipeline-runs", runId] as const,
  runActions: (runId: string) => ["pipeline-runs", runId, "actions"] as const,
  nodeLogs: (nodeRunId: string) => ["pipeline-node-runs", nodeRunId, "logs"] as const,

  tasks: (projectId: string) => ["projects", projectId, "tasks"] as const,
  taskExecutions: (projectId: string, taskKey?: string, status?: string) =>
    ["projects", projectId, "task-executions", taskKey, status].filter(
      (part) => part !== undefined,
    ),
  executionLogs: (executionId: string, level?: string) =>
    ["task-executions", executionId, "logs", level].filter((part) => part !== undefined),

  memory: (projectId: string) => ["projects", projectId, "memory"] as const,
  memoryTree: (projectId: string) => ["projects", projectId, "memory", "tree"] as const,
  memoryList: (
    projectId: string,
    filter: {
      query?: string | undefined;
      keyword?: string | undefined;
      status?: string | undefined;
      limit?: number | undefined;
    },
  ) => ["projects", projectId, "memory", "list", filter] as const,
  memoryDetail: (projectId: string, hash: string) =>
    ["projects", projectId, "memory", "detail", hash] as const,
  memoryRevisions: (projectId: string, hash: string) =>
    ["projects", projectId, "memory", "revisions", hash] as const,
  memoryMetrics: (projectId: string, days: number) =>
    ["projects", projectId, "memory", "metrics", days] as const,
};
