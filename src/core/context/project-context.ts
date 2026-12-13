import { randomUUID } from "node:crypto";
import type { ArtifactRecord, ProjectConfig } from "../../domain/types.ts";
import { type Origin, originLabel, originLogFields, originRef } from "../../domain/origin.ts";
import { CUSTOM_EVENT_TYPE_RE, listenerCause, type EventPublisher } from "../events/index.ts";
import type { ArtifactStore } from "../../platform/artifacts/store.ts";
import { type McpClientFactory, ProjectMcpClientPool } from "../../platform/mcp/index.ts";
import type { NotificationOutbox } from "../../platform/notifications/index.ts";
import { httpClient } from "../../platform/http/client.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type {
  PipelineCleanupRecord,
  PipelineHistoryEntrySummary,
  PipelineRunRecord,
  PipelineSummaryWithVersions,
  StartPipelineRunParams,
  StartPipelineRunResult,
} from "../../domain/pipeline.ts";
import {
  buildNowPromptScope,
  buildProjectPromptScope,
  renderPromptTemplate,
} from "../prompt/template.ts";
import type {
  PipelineRunsFilter,
  ProjectContext,
  ProjectMemory,
  StartSessionParams,
  StartedSession,
  StudioLinks,
} from "./types.ts";

/** The project services a context is built from. `ProjectRuntime` provides the real ones. */
export interface ProjectContextServices {
  readonly project: ProjectConfig;
  readonly logger: Logger;
  readonly notifications: Pick<NotificationOutbox, "queue">;
  /** Where people reach the Web Studio, e.g. `https://agents.example.com`. */
  readonly publicUrl?: string | undefined;
  readonly artifacts: Pick<ArtifactStore, "write">;
  readonly sessions: {
    start(params: StartSessionParams, origin: Origin): Promise<StartedSession>;
    /** Tells a session's watchers about an artifact created on its behalf. */
    announceArtifact(sessionId: string, artifact: ArtifactRecord): Promise<void>;
  };
  readonly pipelines: {
    start(params: StartPipelineRunParams): Promise<StartPipelineRunResult>;
    find(pipelineId: string, externalKey: string): Promise<PipelineRunRecord | null>;
    /** Throws when the project has no such run. */
    getRun(runId: string): Promise<PipelineRunRecord>;
    listHistory(runId: string): Promise<PipelineHistoryEntrySummary[]>;
    listCleanups(runId: string): Promise<PipelineCleanupRecord[]>;
    listRuns(filter: PipelineRunsFilter): Promise<PipelineRunRecord[]>;
    list(): Promise<PipelineSummaryWithVersions[]>;
    signal(runId: string): Promise<{ woken: boolean }>;
  };
  /** Where the project's custom events are published. */
  readonly events: EventPublisher;
  /** The project's memory as `origin` uses it. */
  readonly memory: (origin: Origin) => ProjectMemory;
  readonly mcpClientFactory?: McpClientFactory | undefined;
}

export interface ContextOptions {
  readonly signal: AbortSignal;
  /** Replaces the project logger, e.g. with one that also records a task execution's logs. */
  readonly logger?: Logger | undefined;
  /** The origin's own template variables, read at render time (e.g. a task's current state). */
  readonly renderScopes?: (() => Readonly<Record<string, unknown>>) | undefined;
  /** Time zone of the `now` template variable; UTC by default. */
  readonly timezone?: string | undefined;
}

/** A context together with the release of what it opened, such as MCP connections. */
export interface ScopedContext {
  readonly context: ProjectContext;
  dispose(): Promise<void>;
}

function studioLinks(publicUrl: string | undefined, projectId: string): StudioLinks {
  const url = (path: string): string | undefined =>
    publicUrl
      ? `${publicUrl.replace(/\/+$/, "")}/${encodeURIComponent(projectId)}/${path}`
      : undefined;
  return {
    pipelineRunUrl: (pipelineId, runId) =>
      url(`pipelines/${encodeURIComponent(pipelineId)}/runs/${encodeURIComponent(runId)}`),
    sessionUrl: (sessionId) => url(`sessions/${encodeURIComponent(sessionId)}`),
  };
}

/** Builds the one implementation of the project capabilities, attributed to `origin`. */
export function createProjectContext(
  services: ProjectContextServices,
  origin: Origin,
  options: ContextOptions,
): ScopedContext {
  const { project } = services;
  const { signal } = options;
  const logger = (options.logger ?? services.logger).child({
    projectId: project.id,
    ...originLogFields(origin),
  });
  const env = Object.freeze({ ...(project.env ?? {}) });
  const vars = Object.freeze({ ...(project.vars ?? {}) });
  const dir = project.projectDir;
  const ref = originRef(origin);

  let mcpPool: ProjectMcpClientPool | undefined;
  const mcp = (): ProjectMcpClientPool => {
    mcpPool ??= new ProjectMcpClientPool({
      servers: project.runtime?.mcpServers ?? [],
      workdir: dir,
      env,
      signal,
      logger,
      ...(services.mcpClientFactory ? { clientFactory: services.mcpClientFactory } : {}),
    });
    return mcpPool;
  };

  const context: ProjectContext = {
    project: { id: project.id, dir, env, vars },
    origin,
    logger,
    signal,

    async notify(message, notifyOptions) {
      signal.throwIfAborted();
      return services.notifications.queue(
        project.id,
        ref,
        project.notifications,
        message,
        notifyOptions,
      );
    },

    studio: studioLinks(services.publicUrl, project.id),

    http: httpClient.withSignal(signal),

    artifacts: {
      async create(params) {
        signal.throwIfAborted();
        const turnId =
          origin.kind === "session" || origin.kind === "extension" ? origin.turnId : undefined;
        const artifact = await services.artifacts.write(
          project.id,
          ref,
          turnId,
          params.kind,
          params.content,
          params.contentType ?? "text/plain",
        );
        // An artifact that belongs to a session shows up there as it is created.
        if (ref.kind === "session") await services.sessions.announceArtifact(ref.id, artifact);
        return artifact;
      },
    },

    mcp: {
      async call(server, tool, args, callOptions) {
        signal.throwIfAborted();
        return mcp().callTool(server, tool, args, callOptions);
      },
      async list(server, callOptions) {
        signal.throwIfAborted();
        return mcp().listTools(server, callOptions);
      },
    },

    sessions: {
      async start(params) {
        signal.throwIfAborted();
        return services.sessions.start(params, origin);
      },
    },

    events: {
      publish(type, data, subject) {
        signal.throwIfAborted();
        if (!CUSTOM_EVENT_TYPE_RE.test(type)) {
          throw new Error(`invalid custom event type "${type}"; expected x.<name>`);
        }
        const cause = listenerCause(origin);
        services.events.publish({
          type,
          projectId: project.id,
          subject: { kind: "custom", id: subject?.id ?? `evs_${randomUUID()}` },
          ...(cause ? { cause } : {}),
          data,
        });
      },
    },

    memory: services.memory(origin),

    pipelines: {
      async start(params) {
        signal.throwIfAborted();
        const cause = listenerCause(origin);
        return services.pipelines.start({
          ...params,
          createdBy: params.createdBy ?? originLabel(origin),
          ...(cause ? { metadata: { ...params.metadata, cause } } : {}),
        });
      },
      async find(query) {
        signal.throwIfAborted();
        return services.pipelines.find(query.pipelineId, query.externalKey);
      },
      async get(runId) {
        signal.throwIfAborted();
        const run = await services.pipelines.getRun(runId);
        const [history, cleanups] = await Promise.all([
          services.pipelines.listHistory(runId),
          services.pipelines.listCleanups(runId),
        ]);
        return { run, history, cleanups };
      },
      async listRuns(filter) {
        signal.throwIfAborted();
        return services.pipelines.listRuns(filter ?? {});
      },
      async list() {
        signal.throwIfAborted();
        return services.pipelines.list();
      },
      async signal(query) {
        signal.throwIfAborted();
        if ("runId" in query) return services.pipelines.signal(query.runId);
        const run = await services.pipelines.find(query.pipelineId, query.externalKey);
        if (!run) return { woken: false };
        return services.pipelines.signal(run.runId);
      },
    },

    render(template, extra) {
      return renderPromptTemplate(template, {
        project: buildProjectPromptScope(project),
        vars,
        now: buildNowPromptScope(options.timezone),
        ...(options.renderScopes?.() ?? {}),
        ...(extra ?? {}),
      }).rendered;
    },
  };

  return {
    context,
    async dispose() {
      await mcpPool?.close();
    },
  };
}
