import path from "node:path";
import type { ArtifactStore } from "../../platform/artifacts/store.ts";
import {
  createProjectContext,
  type ContextOptions,
  type ScopedContext,
  type StartSessionParams,
  type StartedSession,
} from "../../core/context/index.ts";
import type { Origin } from "../../domain/origin.ts";
import type { ProjectConfig, SessionRuntimeOverride } from "../../domain/types.ts";
import { MemorySessionStream, type SessionStream } from "../../core/session/stream.ts";
import { ProjectHooks } from "../../features/hooks/registry.ts";
import type { McpClientFactory } from "../../platform/mcp/index.ts";
import { NotificationHub, NotificationOutbox } from "../../platform/notifications/index.ts";
import { Logger } from "../../platform/observability/logger.ts";
import type { Store } from "../../platform/persistence/store.ts";
import { ALL_PROJECTS, listenerCause, type EventBus } from "../../core/events/index.ts";
import {
  builtinExtensions,
  ProjectExtensions,
  type DefinedExtension,
} from "../../core/extensions/index.ts";
import { ProjectListeners } from "../../features/listeners/index.ts";
import { MemoryPool, projectMemory } from "../../core/memory/index.ts";
import { PipelineEngine } from "../../features/pipelines/index.ts";
import type { AgentRuntime } from "../../agents/runtime.ts";
import { AgentRuntimes } from "../../core/session/agents.ts";
import { SessionEvents } from "../../core/session/events.ts";
import { SessionExtensions } from "../../core/session/extensions.ts";
import { SessionLifecycle } from "../../core/session/lifecycle.ts";
import { SessionManager } from "../../core/session/manager.ts";
import { ScheduledJobs } from "../../core/session/scheduled-jobs.ts";
import { SessionTurns, type TurnFinished } from "../../core/session/turns.ts";
import { SessionWorkspaces } from "../../core/session/workspaces.ts";
import { ProjectTasks } from "../../features/tasks/index.ts";
import { loadProjectTools, ToolRegistry, type ToolDefinition } from "../../core/tools/index.ts";
import type { WorkspaceManager } from "../../platform/workspace/workspace.ts";
import { AgentTools } from "../agent-tools/agent-tools.ts";
import { GLOBAL_PROJECT_ID } from "../../domain/ids.ts";
import { ProjectReload } from "./reload.ts";
import { SkillManager, type ProjectSkill } from "../../agents/skill-manager.ts";
import { builtinTools } from "../agent-tools/builtin/index.ts";

export interface ProjectRuntimeDeps {
  readonly project: ProjectConfig;
  readonly store: Store;
  /** The project's default agent runtime. */
  readonly agentRuntime: AgentRuntime;
  readonly workspaces: WorkspaceManager;
  readonly artifacts: ArtifactStore;
  readonly notifications?: NotificationOutbox | undefined;
  /** The service's `server.publicUrl`, which notifications link to. */
  readonly publicUrl?: string | undefined;
  readonly logger?: Logger | undefined;
  readonly sessionStream?: SessionStream | undefined;
  readonly sessionManager?: SessionManager | undefined;
  /** Creates the other runtimes a session may ask for by type. */
  readonly runtimeFactory?: ((runtimeType: string) => AgentRuntime) | undefined;
  /** The domain event bus, shared by all projects. */
  readonly eventBus: EventBus;
  /** Replaces how project contexts connect to MCP servers (tests). */
  readonly mcpClientFactory?: McpClientFactory | undefined;
  /** Replaces the tools the project's agents are offered (tests). */
  readonly tools?: readonly ToolDefinition[] | undefined;
  /** `projects/.extensions/`, the extensions every project runs. */
  readonly sharedExtensionsDir?: string | undefined;
  /** Replaces the built-in extensions (tests). */
  readonly builtinExtensions?: readonly DefinedExtension[] | undefined;
  readonly queueLimit?: number | undefined;
  readonly controlTimeoutMs?: number | undefined;
  readonly scheduledJobPollIntervalMs?: number | undefined;
}

const SWEEP_INTERVAL_MS = 60_000;
const SCHEDULED_JOB_POLL_INTERVAL_MS = 30_000;

/** A pipeline node's or task's runtime config, as a session asks for it. */
function runtimeRequest(config?: {
  readonly type?: string | undefined;
  readonly model?: string | undefined;
  readonly reasoningEffort?: string | undefined;
}): SessionRuntimeOverride | undefined {
  if (!config) return undefined;
  return { runtime: config.type, model: config.model, reasoningEffort: config.reasoningEffort };
}

/** What a session started by `origin` records about where it came from. */
function sessionSourceMetadata(origin: Origin): Record<string, string> {
  switch (origin.kind) {
    case "session":
      return { sourceSessionId: origin.sessionId };
    case "task":
      return { sourceTaskId: origin.taskId, sourceTaskExecutionId: origin.executionId };
    case "pipeline":
      return { sourcePipelineRunId: origin.runId, sourcePipelineNodeId: origin.nodeId };
    case "pipeline_cleanup":
      return { sourcePipelineRunId: origin.runId, sourcePipelineCleanupKey: origin.key };
    case "hook":
      return {
        sourceHookId: origin.hookId,
        ...(origin.deliveryId ? { sourceHookDeliveryId: origin.deliveryId } : {}),
      };
    case "listener":
      return { sourceListenerId: origin.listenerId, sourceEventId: origin.eventId };
    case "extension":
      return { sourceExtensionId: origin.extensionId, sourceSessionId: origin.sessionId };
  }
}

/**
 * One project at run time. It puts the project's parts together and starts and stops them; the
 * parts do the work:
 *
 * - `sessions`: creating, reading and ending sessions;
 * - `turns`: running the sessions' turns on their agent runtimes;
 * - `scheduledJobs`: the wake-ups agents schedule for their sessions;
 * - `tasks`, `pipelines`, `hooks`, `listeners`: the project's tasks, pipelines, HTTP hooks and
 *   event listeners;
 * - `tools`, `agentTools`: the tools the project's agents are offered;
 * - `memory`: what the project's agents learned, for its later sessions.
 */
export class ProjectRuntime {
  readonly project: ProjectConfig;
  readonly sessionManager: SessionManager;
  readonly sessions: SessionLifecycle;
  readonly turns: SessionTurns;
  readonly scheduledJobs: ScheduledJobs;
  readonly tasks: ProjectTasks;
  readonly pipelines: PipelineEngine;
  readonly hooks: ProjectHooks;
  /** The project's listeners; for the global project, those of every project. */
  readonly listeners: ProjectListeners;
  readonly reloads: ProjectReload;
  /** The extensions that take part in the turns of this project's sessions. */
  readonly extensions: ProjectExtensions;
  /** The tools this project's agents are offered. */
  readonly tools: ToolRegistry;
  /** The same tools, bound to the session calling them. */
  readonly agentTools: AgentTools;
  /** The project's memory; the global project has none. */
  readonly memory: MemoryPool;

  private readonly store: Store;
  private readonly logger: Logger;
  private readonly notifications: NotificationOutbox;
  private readonly publicUrl: string | undefined;
  private readonly artifacts: ArtifactStore;
  private readonly timers: ReturnType<typeof setInterval>[] = [];

  constructor(private readonly deps: ProjectRuntimeDeps) {
    const { project, store } = deps;
    const logger = deps.logger ?? new Logger();
    const isGlobal = project.id === GLOBAL_PROJECT_ID;
    this.project = project;
    this.store = store;
    this.logger = logger;
    this.artifacts = deps.artifacts;
    this.notifications = deps.notifications ?? new NotificationOutbox(store, new NotificationHub());
    this.publicUrl = deps.publicUrl;
    this.sessionManager = deps.sessionManager ?? new SessionManager(store);
    this.memory = new MemoryPool({ projectId: project.id, store: store.agentMemory, logger });
    // The global project only reads; its agents get no tools that act on projects.
    this.tools = new ToolRegistry(deps.tools ?? (isGlobal ? [] : builtinTools), logger, (record) =>
      store.recordToolExecution(record),
    );

    // The global project only reads and runs no extensions.
    this.extensions = new ProjectExtensions({
      project,
      builtin: isGlobal ? [] : (deps.builtinExtensions ?? builtinExtensions),
      sharedDir: isGlobal ? undefined : deps.sharedExtensionsDir,
      projectDir: isGlobal ? undefined : project.projectDir,
      tools: this.tools,
      logger,
    });

    const events = new SessionEvents(
      store,
      deps.sessionStream ?? new MemorySessionStream(store),
      deps.eventBus,
    );
    const workspaces = new SessionWorkspaces(project, deps.workspaces, logger);
    const agents = new AgentRuntimes({
      project,
      defaultRuntime: deps.agentRuntime,
      runtimeFactory: deps.runtimeFactory,
      readOnly: isGlobal,
      events,
      logger,
      toolsFor: (sessionId, workspacePath, owner) =>
        this.agentTools.forSession(sessionId, workspacePath, owner),
      onEvent: (sessionId, event) => this.turns.handleRuntimeEvent(sessionId, event),
    });
    this.turns = new SessionTurns({
      project,
      store,
      sessions: this.sessionManager,
      agents,
      workspaces,
      events,
      extensions: new SessionExtensions({
        extensions: this.extensions,
        events,
        createContext: (origin, options) => this.createContext(origin, options),
        logger,
      }),
      logger,
      queueLimit: deps.queueLimit,
      controlTimeoutMs: deps.controlTimeoutMs,
      onTurnFinished: (finished) => this.reportTurnFinished(finished),
    });
    this.scheduledJobs = new ScheduledJobs({
      projectId: project.id,
      store,
      turns: this.turns,
      logger,
    });
    this.sessions = new SessionLifecycle({
      project,
      store,
      sessions: this.sessionManager,
      agents,
      turns: this.turns,
      workspaces,
      events,
      artifacts: deps.artifacts,
      logger,
      hasPendingJobs: (sessionId) => this.scheduledJobs.hasPending(sessionId),
    });
    this.tasks = new ProjectTasks({
      project,
      store,
      logger,
      events: deps.eventBus,
      createContext: (origin, options) => this.createContext(origin, options),
      sessions: {
        createSession: async (task, executionId) => {
          const session = await this.sessions.create({
            title: `Task: ${task.name}`,
            source: "task",
            runtime: runtimeRequest(task.runtime),
            owner: { kind: "task", taskId: task.taskId, taskKey: task.taskKey, executionId },
          });
          return { sessionId: session.sessionId };
        },
        runTurn: async (sessionId, input) => {
          const queued = await this.turns.submit(sessionId, input);
          await this.turns.waitForIdle(sessionId);
          const turn = await store.getTurn(queued.id);
          return {
            turnId: queued.id,
            status: turn?.status ?? "completed",
            ...(turn?.error !== undefined ? { error: turn.error } : {}),
          };
        },
        cleanupSession: (sessionId) => this.sessions.close(sessionId, { retain: true }),
      },
    });
    this.pipelines = new PipelineEngine({
      project,
      store: store.pipelines,
      workspaces: deps.workspaces,
      events: deps.eventBus,
      logger,
      createContext: (origin, options) => this.createContext(origin, options),
      sessions: {
        create: ({ workspacePath, title, owner, runtimeOverride }) =>
          this.sessions.create({
            title,
            source: "pipeline",
            runtime: runtimeRequest(runtimeOverride),
            owner,
            workspacePath,
          }),
        runTurn: async (sessionId, input, turnId) => {
          await this.turns.submit(sessionId, input, { turnId });
        },
        archive: (sessionId) => this.sessions.archive(sessionId, "pipeline_node_completed"),
        interrupt: async (sessionId) => {
          await this.turns.interrupt(sessionId);
        },
      },
    });
    this.hooks = new ProjectHooks(
      project.id,
      (origin, options) => this.createContext(origin, options),
      logger,
    );
    this.listeners = new ProjectListeners({
      scope: isGlobal ? ALL_PROJECTS : project.id,
      bus: deps.eventBus,
      createContext: (origin, options) => this.createContext(origin, options),
      logger,
    });
    const { projectDir } = project;
    this.reloads = new ProjectReload(project.id, {
      tasks: () => this.tasks.reload(),
      hooks: async () => (projectDir ? this.hooks.load(projectDir) : 0),
      listeners: async () =>
        projectDir ? this.listeners.load(path.join(projectDir, "listeners"), projectDir) : 0,
      pipelines: () => this.pipelines.reload(),
      extensions: () => this.extensions.load(),
      memory: () => this.memory.reload(),
    });
    this.agentTools = new AgentTools({
      projectId: this.project.id,
      registry: this.tools,
      createContext: (origin, options) => this.createContext(origin, options),
      turns: this.turns,
      scheduledJobs: this.scheduledJobs,
      taskEngine: this.tasks.engine,
      pipelineEngine: this.pipelines,
    });
  }

  /**
   * The project's capabilities acting as `origin`. Every task, pipeline node, agent tool and hook
   * context is built on one of these.
   */
  createContext(origin: Origin, options: ContextOptions): ScopedContext {
    return createProjectContext(
      {
        project: this.project,
        logger: this.logger,
        notifications: this.notifications,
        publicUrl: this.publicUrl,
        artifacts: this.artifacts,
        sessions: {
          start: (params, from) => this.startSessionFor(params, from),
          announceArtifact: (sessionId, artifact) =>
            this.sessions.announceArtifact(sessionId, artifact),
        },
        pipelines: {
          start: (params) => this.pipelines.startRun(params),
          find: (pipelineId, externalKey) =>
            this.store.pipelines.findRunByExternalKey(this.project.id, pipelineId, externalKey),
          getRun: (runId) => this.pipelines.getRun(runId),
          listHistory: (runId) => this.pipelines.listHistory(runId),
          listCleanups: (runId) => this.pipelines.listCleanups(runId),
          listRuns: (filter) => this.pipelines.listRuns(filter),
          signal: (runId) => this.pipelines.signalRun(runId),
          list: () => this.pipelines.listPipelinesWithVersions(),
        },
        events: this.deps.eventBus,
        memory: (origin) => projectMemory(this.memory, origin),
        mcpClientFactory: this.deps.mcpClientFactory,
      },
      origin,
      options,
    );
  }

  listSkills(): Promise<ProjectSkill[]> {
    return SkillManager.listProjectSkills(this.project);
  }

  async start(): Promise<void> {
    const { project, logger } = this;
    logger.info("project runtime started", {
      projectId: project.id,
      runtime: this.deps.agentRuntime.type,
    });
    await this.sessions.reconcile();
    this.timers.push(
      setInterval(() => void this.sessions.sweepIdle(), SWEEP_INTERVAL_MS),
      setInterval(
        () => void this.scheduledJobs.poll(),
        this.deps.scheduledJobPollIntervalMs ?? SCHEDULED_JOB_POLL_INTERVAL_MS,
      ),
    );

    const isGlobal = project.id === GLOBAL_PROJECT_ID;
    if (!isGlobal) await this.memory.open();
    if (project.projectDir && !isGlobal) {
      if (!this.deps.tools) await this.loadProjectTools(project.projectDir);
      await this.hooks.load(project.projectDir);
    }
    // After the project's tools, so an extension cannot take a name they use.
    if (!isGlobal) await this.extensions.load();
    if (project.projectDir) {
      await this.tasks.reload().catch((err) => {
        logger.warn("failed to load and schedule project tasks on start", {
          projectId: project.id,
          error: (err as Error).message,
        });
      });
    }
    if (!isGlobal) {
      await this.pipelines.start().catch((err) => {
        logger.warn("failed to start pipeline engine", {
          projectId: project.id,
          error: (err as Error).message,
        });
      });
      if (project.projectDir) {
        await this.listeners.load(path.join(project.projectDir, "listeners"), project.projectDir);
      }
      this.reloads.start();
    }
  }

  /**
   * Stops the project. Running turns may finish while tasks and pipelines wind down; after that
   * the agent runtimes are stopped and the turns still running fail.
   */
  async stop(): Promise<void> {
    await this.reloads.stop();
    for (const timer of this.timers) clearInterval(timer);
    this.turns.stopAccepting();
    await this.pipelines.stop().catch(() => {});
    await this.tasks.stop();
    try {
      await this.turns.stop();
      await this.scheduledJobs.stop();
    } finally {
      // Listeners handle the events of the shutdown above, then their notifications go out.
      await this.listeners.stop();
      await this.notifications.drain().catch(() => {});
      await this.memory.stop();
    }
    this.logger.info("project runtime stopped", { projectId: this.project.id });
  }

  private async loadProjectTools(projectDir: string): Promise<void> {
    const tools = await loadProjectTools(projectDir, this.project.id, this.logger);
    if (tools.length === 0) return;
    this.tools.register(tools, { override: true });
    this.logger.info("project custom tools loaded", {
      projectId: this.project.id,
      tools: tools.map((tool) => tool.name),
    });
  }

  /**
   * A session started by project code or an agent tool. It is an ordinary session that remembers
   * where it came from; unless told otherwise it uses the project's runtime and model.
   */
  private async startSessionFor(
    params: StartSessionParams,
    origin: Origin,
  ): Promise<StartedSession> {
    const cause = listenerCause(origin);
    const session = await this.sessions.create({
      title: params.title,
      source: "dispatch",
      runtime: {
        runtime: params.runtime,
        model: params.model,
        reasoningEffort: params.reasoningEffort,
      },
      metadata: {
        ...sessionSourceMetadata(origin),
        ...(cause ? { cause } : {}),
        ...(params.metadata ? { dispatch: params.metadata } : {}),
      },
    });
    const turn = await this.turns.submit(session.sessionId, params.prompt);
    return { sessionId: session.sessionId, turnId: turn.id };
  }

  /** A pipeline session's turn moves its node run on. */
  private reportTurnFinished(finished: TurnFinished): void {
    if (finished.session.source !== "pipeline") return;
    const { session, ...result } = finished;
    void this.pipelines
      .onSessionTurnFinished({ sessionId: session.sessionId, ...result })
      .catch((err) => {
        this.logger.error("pipeline turn completion hook failed", {
          projectId: this.project.id,
          sessionId: session.sessionId,
          turnId: finished.turnId,
          error: (err as Error).message,
        });
      });
  }
}
