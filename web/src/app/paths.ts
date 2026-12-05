const enc = encodeURIComponent;

/** Every in-app URL, built in one place. */
export const paths = {
  overview: (projectId: string) => `/${enc(projectId)}/project`,
  sessions: (projectId: string) => `/${enc(projectId)}/sessions`,
  session: (projectId: string, sessionId: string) =>
    `/${enc(projectId)}/sessions/${enc(sessionId)}`,
  pipelines: (projectId: string) => `/${enc(projectId)}/pipelines`,
  pipeline: (projectId: string, pipelineId: string, version?: number) =>
    `/${enc(projectId)}/pipelines/${enc(pipelineId)}${version === undefined ? "" : `?version=${version}`}`,
  run: (projectId: string, pipelineId: string, runId: string, nodeRunId?: string) =>
    `/${enc(projectId)}/pipelines/${enc(pipelineId)}/runs/${enc(runId)}${nodeRunId ? `?node=${enc(nodeRunId)}` : ""}`,
  tasks: (projectId: string) => `/${enc(projectId)}/tasks`,
  task: (projectId: string, taskId: string) => `/${enc(projectId)}/tasks/${enc(taskId)}`,
  execution: (projectId: string, taskId: string, executionId: string) =>
    `/${enc(projectId)}/tasks/${enc(taskId)}/${enc(executionId)}`,
  memory: (projectId: string, hash?: string) =>
    hash ? `/${enc(projectId)}/memory/${enc(hash)}` : `/${enc(projectId)}/memory`,
  jobs: (projectId: string) => `/${enc(projectId)}/jobs`,
};

export type Tab = "overview" | "pipelines" | "sessions" | "tasks" | "jobs" | "memory";

/** What a route tells the shell: which tab it belongs to and whether it is a top-level page. */
export interface RouteHandle {
  tab: Tab;
  /** Top-level pages show the tab bar on phones; detail pages show a back arrow instead. */
  depth: "root" | "detail";
}

export const TAB_PATH: Record<Tab, (projectId: string) => string> = {
  overview: paths.overview,
  pipelines: paths.pipelines,
  sessions: paths.sessions,
  tasks: paths.tasks,
  jobs: paths.jobs,
  memory: (projectId) => paths.memory(projectId),
};
