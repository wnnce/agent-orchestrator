import { ErrorCode, NotFoundError } from "../../domain/errors.ts";
import type { NotificationConfig, ProjectConfig } from "../../domain/types.ts";
import type { Store } from "../../platform/persistence/store.ts";
import { ArtifactStore } from "../../platform/artifacts/store.ts";
import { WorkspaceManager } from "../../platform/workspace/workspace.ts";
import { RuntimeRegistry, defaultRuntimeRegistry, type AgentRuntime } from "../../agents/index.ts";
import { ProjectRuntime } from "./runtime.ts";
import type { ProjectReloadKind } from "./reload.ts";
import type { AppConfig } from "../../platform/config/config.ts";
import path from "node:path";
import type { Logger } from "../../platform/observability/logger.ts";
import { NotificationHub, NotificationOutbox } from "../../platform/notifications/index.ts";
import { MemorySessionStream, type SessionStream } from "../../core/session/stream.ts";
import { SkillManager, type ProjectSkill } from "../../agents/skill-manager.ts";
import { createGlobalProjectConfig, ensureGlobalPrompt } from "./global.ts";
import { SessionManager } from "../../core/session/index.ts";
import { MemoryEventBus, type EventBus } from "../../core/events/index.ts";
import { GLOBAL_PROJECT_ID } from "../../domain/ids.ts";
import type { MemoryPool } from "../../core/memory/index.ts";

export class ProjectManager {
  private readonly runtimes = new Map<string, ProjectRuntime>();
  readonly sessionStream: SessionStream;
  /** The domain event bus: one for all projects, so streams and listeners can span them. */
  readonly eventBus: EventBus;
  private readonly globalProject: ProjectConfig;

  constructor(
    private readonly projects: ProjectConfig[],
    private readonly store: Store,
    private readonly config: AppConfig,
    private readonly logger: Logger,
    sessionStream?: SessionStream,
    readonly sessionManager: SessionManager = new SessionManager(store, logger),
    private readonly runtimeRegistry: RuntimeRegistry = defaultRuntimeRegistry,
  ) {
    this.sessionStream = sessionStream ?? new MemorySessionStream(store, sessionManager);
    this.eventBus = new MemoryEventBus(logger);
    const globalProjectsDir = path.resolve(process.cwd(), "projects");
    this.globalProject = createGlobalProjectConfig(globalProjectsDir, this.defaultRuntime);
  }

  private get defaultRuntime(): string {
    return this.config.defaultRuntime ?? "codex";
  }

  getDefaultRuntime(): string {
    return this.defaultRuntime;
  }

  getRuntimeRegistry(): RuntimeRegistry {
    return this.runtimeRegistry;
  }
  async start(): Promise<void> {
    const workspaceRoot = `${this.config.dataDir}/projects`;
    const baseRoot = `${this.config.dataDir}/bases`;
    const workspaces = new WorkspaceManager(workspaceRoot, baseRoot, undefined, this.logger);

    // Global listeners first, so they also see the events of the projects starting up.
    const globalDir = this.globalProject.projectDir;
    if (globalDir) {
      await ensureGlobalPrompt(globalDir);
      await this.get(GLOBAL_PROJECT_ID).listeners.load(path.join(globalDir, ".listeners"));
    }

    for (const project of this.projects) {
      try {
        await workspaces.syncBase(project);
      } catch (error) {
        this.logger.error("failed to sync base repository", {
          projectId: project.id,
          error: (error as Error).message,
        });
      }

      const runtimeType = project.runtime?.type ?? this.defaultRuntime;
      this.logger.info("starting project runtime", {
        projectId: project.id,
        runtime: runtimeType,
      });
      const runtime = this.createRuntime(project, workspaces);
      this.runtimes.set(project.id, runtime);
      await runtime.start();
    }
    this.logger.info("project runtimes started", {
      projectCount: this.projects.length,
    });
  }
  async stop(): Promise<void> {
    // The global runtime goes last, so global listeners still get the other projects' events.
    const global = this.runtimes.get(GLOBAL_PROJECT_ID);
    await Promise.all(
      [...this.runtimes.values()].filter((r) => r !== global).map((runtime) => runtime.stop()),
    );
    await global?.stop();
    this.logger.info("project runtimes stopped", {
      projectCount: this.runtimes.size,
    });
  }
  get(projectId: string): ProjectRuntime {
    let runtime = this.runtimes.get(projectId);
    if (!runtime && projectId === GLOBAL_PROJECT_ID) {
      runtime = this.createRuntime(this.globalProject);
      this.runtimes.set(GLOBAL_PROJECT_ID, runtime);
    }
    if (!runtime) {
      throw new NotFoundError(
        `project runtime not found: ${projectId}`,
        ErrorCode.PROJECT_NOT_FOUND,
      );
    }
    return runtime;
  }
  async reload(
    projectId: string,
    kind: ProjectReloadKind,
  ): Promise<{
    projectId: string;
    kind: ProjectReloadKind;
    loadedCount: number;
  }> {
    if (projectId === GLOBAL_PROJECT_ID) {
      throw new NotFoundError(`project not found: ${projectId}`, ErrorCode.PROJECT_NOT_FOUND);
    }
    const loadedCount = await this.get(projectId).reloads.reload(kind);
    return { projectId, kind, loadedCount };
  }

  /** A project's memory; the global project has none. */
  memory(projectId: string): MemoryPool {
    if (projectId === GLOBAL_PROJECT_ID) {
      throw new NotFoundError("the global project has no memory", ErrorCode.PROJECT_NOT_FOUND);
    }
    return this.get(projectId).memory;
  }

  /** The runtime of the project that owns `sessionId`. */
  async runtimeForSession(sessionId: string): Promise<ProjectRuntime> {
    const route = await this.store.getSession(sessionId);
    if (!route) {
      throw new NotFoundError(`Session ${sessionId} not found`, ErrorCode.SESSION_NOT_FOUND);
    }
    return this.get(route.projectId);
  }
  /** The runtime of the project that owns pipeline run `runId`. */
  async runtimeForPipelineRun(runId: string): Promise<ProjectRuntime> {
    const run = await this.store.pipelines.getRun(runId);
    if (!run) throw new NotFoundError(`pipeline run not found: ${runId}`);
    return this.get(run.projectId);
  }
  /** The runtime of the project that owns pipeline node run `nodeRunId`. */
  async runtimeForNodeRun(nodeRunId: string): Promise<ProjectRuntime> {
    const nodeRun = await this.store.pipelines.getNodeRun(nodeRunId);
    if (!nodeRun) throw new NotFoundError(`pipeline node run not found: ${nodeRunId}`);
    return this.get(nodeRun.projectId);
  }
  getGlobalProject(): ProjectConfig {
    return this.globalProject;
  }
  list(): ProjectConfig[] {
    return this.projects;
  }
  async listSkills(projectId: string): Promise<ProjectSkill[]> {
    const project = this.projects.find((p) => p.id === projectId);
    if (!project) {
      throw new NotFoundError(`project not found: ${projectId}`, ErrorCode.PROJECT_NOT_FOUND);
    }
    return SkillManager.listProjectSkills(project);
  }
  private createRuntime(
    project: ProjectConfig,
    sharedWorkspaces?: WorkspaceManager,
  ): ProjectRuntime {
    const runtimeType = project.runtime?.type ?? this.defaultRuntime;
    const effective: ProjectConfig = {
      ...project,
      runtime: { ...project.runtime, type: runtimeType },
      notifications: mergeNotifications(this.config.notifications ?? [], project.notifications),
    };
    const workspaceRoot = `${this.config.dataDir}/projects`;
    const baseRoot = `${this.config.dataDir}/bases`;
    const workspaces =
      sharedWorkspaces ?? new WorkspaceManager(workspaceRoot, baseRoot, undefined, this.logger);
    const artifacts = new ArtifactStore(this.config.artifactDir, this.store);

    const createAgentRuntime = (type: string): AgentRuntime =>
      this.runtimeRegistry.create(type, {
        project: { ...effective, runtime: { ...effective.runtime, type } },
        logger: this.logger.child({ projectId: project.id }),
        config: this.config,
        globalProject: project.id === GLOBAL_PROJECT_ID ? undefined : this.globalProject,
      });

    const runtime = createAgentRuntime(runtimeType);
    return new ProjectRuntime({
      project: effective,
      store: this.store,
      agentRuntime: runtime,
      workspaces,
      artifacts,
      notifications: new NotificationOutbox(
        this.store,
        new NotificationHub(this.logger),
        this.logger,
      ),
      logger: this.logger,
      sessionStream: this.sessionStream,
      sessionManager: this.sessionManager,
      runtimeFactory: createAgentRuntime,
      eventBus: this.eventBus,
      ...(this.globalProject.projectDir
        ? { sharedExtensionsDir: path.join(this.globalProject.projectDir, ".extensions") }
        : {}),
    });
  }
}

export function mergeNotifications(
  globalConfigs: NotificationConfig[] = [],
  projectConfigs?: NotificationConfig[],
): NotificationConfig[] {
  const merged = new Map<string, NotificationConfig>();
  for (const cfg of globalConfigs) {
    merged.set(cfg.name.toLowerCase(), cfg);
  }
  for (const cfg of projectConfigs ?? []) {
    merged.set(cfg.name.toLowerCase(), cfg);
  }
  return [...merged.values()];
}
