import { randomUUID } from "node:crypto";
import type { z } from "zod";
import { pipelineNextInput } from "./next-input.ts";
import type { PipelineCleanupOrigin, PipelineOrigin } from "../../domain/origin.ts";
import type { ProjectConfig, SessionRoute } from "../../domain/types.ts";
import type { ContextOptions, ScopedContext } from "../../core/context/index.ts";
import {
  readEventCause,
  type EventPublisher,
  type PipelineRunView,
} from "../../core/events/index.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import {
  activeTraceparent,
  detached,
  linksTo,
  withSpan,
} from "../../platform/observability/tracing.ts";
import type { PipelineStore } from "../../platform/persistence/types.ts";
import type { WorkspaceManager } from "../../platform/workspace/workspace.ts";
import {
  buildAgentNodePrompt,
  buildGlobalContext,
  getHistoryDetail,
  humanReplyMessage,
  listHistory,
  missingActionReminder,
} from "./context.ts";
import { PipelineConflictError, PipelineNotFoundError, PipelineValidationError } from "./errors.ts";
import { loadProjectPipelines, toNodesSnapshot } from "./loader.ts";
import {
  decide,
  planNewRun,
  type PipelineCommand,
  type PipelineEffect,
  type PipelineMachineState,
  type PipelineTransition,
} from "./machine.ts";
import { PipelineScheduler, type PipelineClaimResult } from "./scheduler.ts";
import { PipelineSettler } from "./settle.ts";
import { validateNodeInputData } from "./sdk.ts";
import { runTsNode } from "./ts-node.ts";
import { type PipelineDefinition, type PipelineNodeConfig } from "./types.ts";
import {
  type PipelineHistoryQuery,
  isFinal,
  type ListPipelineActionsFilter,
  type ListPipelineNodeLogsFilter,
  type ListPipelineRunsFilter,
  type NewPipelineNodeRun,
  type PipelineActionContextPayload,
  type PipelineActionName,
  type PipelineHistoryFilter,
  type PipelineActionRecord,
  type PipelineCleanupRecord,
  type PipelineFlowActionName,
  type PipelineGlobalContextView,
  type PipelineHistoryEntrySummary,
  type PipelineHumanReply,
  type PipelineNodeLogRecord,
  type PipelineNodeRunRecord,
  type PipelineNodeRuntimeConfig,
  type PipelineNodeSnapshot,
  type PipelineRevisionRecord,
  type PipelineRunRecord,
  type PipelineRunStatus,
  type PipelineSummaryWithVersions,
  type StartPipelineRunParams,
  type StartPipelineRunResult,
} from "../../domain/pipeline.ts";

/** The session operations the engine needs from the project runtime. */
export interface PipelineSessionPort {
  create(params: {
    readonly workspacePath: string;
    readonly title: string;
    /** The node run the session's agent works on. */
    readonly owner: PipelineOrigin;
    readonly runtimeOverride?: PipelineNodeRuntimeConfig | undefined;
  }): Promise<SessionRoute>;
  /** Queues a turn under the given id, so the engine can record it before the turn can finish. */
  runTurn(sessionId: string, input: string, turnId: string): Promise<void>;
  archive(sessionId: string): Promise<void>;
  interrupt(sessionId: string): Promise<void>;
}

export interface PipelineEngineDeps {
  readonly project: ProjectConfig;
  readonly store: PipelineStore;
  readonly workspaces: WorkspaceManager;
  /** Where the run and node events are published. */
  readonly events: EventPublisher;
  readonly logger: Logger;
  readonly sessions: PipelineSessionPort;
  /** The project's capabilities acting as one code node run or one cleanup. */
  readonly createContext: (
    origin: PipelineOrigin | PipelineCleanupOrigin,
    options: ContextOptions,
  ) => ScopedContext;
  /** Polls of waiting TS nodes are aligned to this window so nearby polls run together. */
  readonly minPollCoalesceMs?: number | undefined;
  /** The delay before a failed cleanup's first retry; default 30s. */
  readonly cleanupRetryBaseMs?: number | undefined;
}

/** How often a transition is recomputed when the run changed between reading and committing. */
const MAX_TRANSITION_ATTEMPTS = 5;

interface LoadedPipeline {
  readonly definition: PipelineDefinition;
  readonly version: number;
}

/**
 * Runs a project's pipelines. Every state change goes the same way: read the run, let the state
 * machine (`machine.ts`) decide, commit the result in one transaction that only succeeds if the
 * run did not change meanwhile, then carry out the effects (sessions, TS handlers, settling).
 * The engine holds no lock while it does that. A run whose
 * flow has ended is settled by `PipelineSettler`: its cleanups, then its workspace.
 */
export class PipelineEngine {
  private definitions = new Map<string, LoadedPipeline>();
  private startupDefinitions = new Map<string, LoadedPipeline>();
  private readonly runDefinitions = new Map<string, PipelineDefinition>();
  /** Revisions never change once written. */
  private readonly revisionNodes = new Map<string, readonly PipelineNodeSnapshot[]>();
  private readonly tsExecutions = new Map<string, AbortController>();
  private readonly inFlight = new Set<Promise<void>>();
  private readonly scheduler: PipelineScheduler;
  private readonly settler: PipelineSettler;
  private readonly minPollCoalesceMs: number;
  private started = false;

  constructor(private readonly deps: PipelineEngineDeps) {
    this.minPollCoalesceMs = Math.max(10, deps.minPollCoalesceMs ?? 1000);
    this.settler = new PipelineSettler({
      projectId: deps.project.id,
      store: deps.store,
      logger: deps.logger,
      cleanupSpec: (run, name) => this.definitionForRun(run)?.cleanups[name],
      createContext: (origin, options) => deps.createContext(origin, options),
      removeWorkspace: async (run) => {
        await this.removeWorkspace(run);
      },
      settled: async (runId, cleanups) => {
        await this.transitionQuietlyForRun(runId, { kind: "settled", cleanups });
        this.runDefinitions.delete(runId);
      },
      cleanupFailed: (run, cleanup) => this.publishCleanupFailed(run, cleanup),
      retryScheduled: () => this.scheduler.refresh(),
      retryBaseMs: deps.cleanupRetryBaseMs,
    });
    this.scheduler = new PipelineScheduler({
      projectId: deps.project.id,
      store: deps.store,
      logger: deps.logger,
      capacityOf: (nodeRun) => this.capacityOf(nodeRun),
      claim: (nodeRun) => this.claim(nodeRun),
      wake: (nodeRun) =>
        this.transitionQuietly(nodeRun, { kind: "wake", reason: "poll_due" }).then(() => {}),
      settleDue: (asOf) => this.settler.settleDue(asOf),
    });
  }

  /** Loads the project's pipeline definitions, recovers work cut off by a restart, and starts. */
  async start(explicitDefinitions?: readonly PipelineDefinition[]): Promise<number> {
    const next = await this.prepareDefinitions(explicitDefinitions);
    const [running, settling] = await Promise.all([
      this.deps.store.listNodeRunsByStatus(this.deps.project.id, ["running"]),
      this.listRuns({ status: "settling", limit: 200 }),
    ]);
    for (const nodeRun of running) {
      await this.transitionQuietly(
        nodeRun,
        { kind: "recover_after_restart" },
        next.get(nodeRun.pipelineId)?.definition.name,
      );
    }

    this.definitions = next;
    this.startupDefinitions = next;
    // Runs whose flow ended before the restart still have to be settled.
    for (const run of settling) {
      this.track(this.settler.settle(run.runId));
    }
    this.scheduler.start();
    this.started = true;
    return next.size;
  }

  /** Reloads the definitions, including recovery if startup could not load the project. */
  reload(): Promise<number> {
    return this.started ? this.syncDefinitions() : this.start();
  }

  async stop(): Promise<void> {
    await this.scheduler.stop();
    await this.settler.stop();
    for (const controller of this.tsExecutions.values()) {
      controller.abort(new Error("pipeline engine stopping"));
    }
    await Promise.allSettled([...this.inFlight]);
  }

  async syncDefinitions(explicitDefinitions?: readonly PipelineDefinition[]): Promise<number> {
    const next = await this.prepareDefinitions(explicitDefinitions);
    this.definitions = next;
    this.scheduler.refresh();
    return next.size;
  }

  private async prepareDefinitions(
    explicitDefinitions?: readonly PipelineDefinition[],
  ): Promise<Map<string, LoadedPipeline>> {
    const { project, store, logger } = this.deps;
    const loaded =
      explicitDefinitions ??
      (project.projectDir
        ? await loadProjectPipelines({
            projectId: project.id,
            projectDir: project.projectDir,
            projectVars: project.vars,
            logger,
          })
        : []);

    const next = new Map<string, LoadedPipeline>();
    for (const def of loaded) {
      const latest = await store.getLatestRevision(project.id, def.id);
      if (latest?.topologyHash === def.topologyHash) {
        next.set(def.id, { definition: def, version: latest.version });
        continue;
      }
      const version = (latest?.version ?? 0) + 1;
      await store.createRevision({
        projectId: project.id,
        pipelineId: def.id,
        version,
        topologyHash: def.topologyHash,
        nodesSnapshot: toNodesSnapshot(def.nodes),
        createdAt: new Date().toISOString(),
      });
      next.set(def.id, { definition: def, version });
      logger.info("registered new pipeline topology revision", {
        projectId: project.id,
        pipelineId: def.id,
        version,
        topologyHash: def.topologyHash.slice(0, 12),
      });
    }
    return next;
  }

  getDefinition(pipelineId: string): PipelineDefinition | undefined {
    return this.definitions.get(pipelineId)?.definition;
  }

  listDefinitions(): PipelineDefinition[] {
    return [...this.definitions.values()].map(({ definition }) => definition);
  }

  getCurrentVersion(pipelineId: string): number | undefined {
    return this.definitions.get(pipelineId)?.version;
  }

  /** The `pipeline_next` input for an agent, using its run's next node's declared input. */
  pipelineNextInput(
    owner: Pick<PipelineOrigin, "runId" | "pipelineId" | "nodeId">,
  ): z.ZodObject | undefined {
    const def = this.definitionForRun(owner);
    const { nodeId } = owner;
    if (!def) return undefined;
    const index = def.nodes.findIndex((n) => n.id === nodeId);
    if (index < 0) return undefined;
    return pipelineNextInput(def.nodes[index + 1]?.inputSchema);
  }

  async listPipelinesWithVersions(): Promise<PipelineSummaryWithVersions[]> {
    const { project, store } = this.deps;
    const summaries: PipelineSummaryWithVersions[] = [];
    for (const { definition: def, version: currentVersion } of this.definitions.values()) {
      const [revisions, counts] = await Promise.all([
        store.listRevisions(project.id, def.id),
        store.countRunsByVersion(project.id, def.id),
      ]);
      const countsByVersion = new Map(counts.map((c) => [c.version, c]));
      summaries.push({
        id: def.id,
        name: def.name,
        ...(def.description !== undefined ? { description: def.description } : {}),
        enabled: def.enabled,
        currentVersion,
        currentTopologyHash: def.topologyHash,
        nodes: toNodesSnapshot(def.nodes),
        ...(def.nodes[0]?.inputJsonSchema
          ? { entryInputSchema: def.nodes[0].inputJsonSchema }
          : {}),
        activeVersions: revisions
          .filter((rev) => rev.version === currentVersion || countsByVersion.has(rev.version))
          .map((rev) => ({
            version: rev.version,
            activeRunCount: countsByVersion.get(rev.version)?.activeRunCount ?? 0,
            totalRunCount: countsByVersion.get(rev.version)?.totalRunCount ?? 0,
            nodes: rev.nodesSnapshot,
          })),
      });
    }
    return summaries;
  }

  // =====================================================================
  // Runs
  // =====================================================================

  async startRun(params: StartPipelineRunParams): Promise<StartPipelineRunResult> {
    const { project, store } = this.deps;
    const loaded = this.definitions.get(params.pipelineId);
    if (!loaded) {
      throw new PipelineNotFoundError(`pipeline not found: ${project.id}/${params.pipelineId}`);
    }
    const { definition: def, version } = loaded;
    if (!def.enabled) throw new PipelineConflictError(`pipeline "${def.id}" is disabled`);

    const externalKey = params.externalKey?.trim() || undefined;
    const findExisting = () =>
      externalKey ? store.findRunByExternalKey(project.id, def.id, externalKey) : null;
    const existing = await findExisting();
    if (existing) return { created: false, run: existing };

    const nodes = await this.nodesOf(def.id, version);
    const firstNodeCfg = def.nodes[0];
    const validatedData = validateNodeInputData(
      firstNodeCfg?.id ?? nodes[0]!.id,
      firstNodeCfg?.inputSchema,
      params.data,
    );
    const now = new Date().toISOString();
    const planned = planNewRun({
      run: {
        runId: `prun_${randomUUID()}`,
        projectId: project.id,
        pipelineId: def.id,
        pipelineVersion: version,
        ...(externalKey ? { externalKey } : {}),
        ...(params.externalUrl ? { externalUrl: params.externalUrl } : {}),
        title: params.title.trim(),
        ...(params.description !== undefined ? { description: params.description } : {}),
        data: validatedData,
        metadata: params.metadata ?? {},
        createdBy: params.createdBy?.trim() || "api",
        createdAt: now,
        updatedAt: now,
      },
      firstNode: nodes[0]!,
      nodeRunId: `pnr_${randomUUID()}`,
    });

    let run: PipelineRunRecord;
    // A scheduler pass may see the run as soon as the store commits it.
    this.runDefinitions.set(planned.run.runId, def);
    try {
      run = await store.createRun(planned.run, withTraceparent(planned.firstNodeRun));
    } catch (error) {
      this.runDefinitions.delete(planned.run.runId);
      // Another caller created the run for this externalKey first.
      const raced = await findExisting();
      if (raced) return { created: false, run: raced };
      throw error;
    }
    this.publishRunChanged(run);
    this.scheduler.refresh();
    return { created: true, run };
  }

  /** The project's runs, newest first; across all pipelines unless `filter.pipelineId` is set. */
  async listRuns(
    filter: Omit<ListPipelineRunsFilter, "projectId"> = {},
  ): Promise<PipelineRunRecord[]> {
    return this.deps.store.listRuns({ ...filter, projectId: this.deps.project.id });
  }

  async getRun(runId: string): Promise<PipelineRunRecord> {
    return this.requireRun(runId);
  }

  async getRunDetail(runId: string): Promise<{
    run: PipelineRunRecord;
    revision: PipelineRevisionRecord | null;
    nodeRuns: PipelineNodeRunRecord[];
    cleanups: PipelineCleanupRecord[];
    actionCount: number;
  }> {
    const { store } = this.deps;
    const run = await this.requireRun(runId);
    const [revision, nodeRuns, cleanups, actionCount] = await Promise.all([
      store.getRevision(run.projectId, run.pipelineId, run.pipelineVersion),
      store.listNodeRuns(run.runId),
      store.listCleanups(run.runId),
      store.getLatestActionSequence(run.runId),
    ]);
    return { run, revision, nodeRuns, cleanups, actionCount };
  }

  /** The cleanups registered on a run, in the order they were first registered. */
  async listCleanups(runId: string): Promise<PipelineCleanupRecord[]> {
    await this.requireRun(runId);
    return this.deps.store.listCleanups(runId);
  }

  async listRunActions(
    runId: string,
    filter?: ListPipelineActionsFilter,
  ): Promise<PipelineActionRecord[]> {
    await this.requireRun(runId);
    return this.deps.store.listActionRecords(runId, filter);
  }

  async listNodeRunLogs(
    nodeRunId: string,
    filter?: ListPipelineNodeLogsFilter,
  ): Promise<PipelineNodeLogRecord[]> {
    const nodeRun = await this.deps.store.getNodeRun(nodeRunId);
    if (nodeRun?.projectId !== this.deps.project.id) {
      throw new PipelineNotFoundError(`pipeline node run not found: ${nodeRunId}`);
    }
    return this.deps.store.listNodeLogs(nodeRunId, filter);
  }

  // =====================================================================
  // Agent sessions
  // =====================================================================

  async getContextForNodeRun(nodeRunId: string): Promise<PipelineGlobalContextView> {
    const nodeRun = await this.requireNodeRun(nodeRunId);
    const run = await this.requireRun(nodeRun.runId);
    return buildGlobalContext(this.deps.store, run, await this.nodesOfRun(run), nodeRun);
  }

  async listHistory(
    runId: string,
    filter?: PipelineHistoryFilter,
  ): Promise<PipelineHistoryEntrySummary[]> {
    await this.requireRun(runId);
    return listHistory(this.deps.store, runId, filter);
  }

  async getHistoryDetail(
    runId: string,
    query: PipelineHistoryQuery,
  ): Promise<PipelineActionRecord | null> {
    await this.requireRun(runId);
    return getHistoryDetail(this.deps.store, runId, query);
  }

  /**
   * Records a flow action an agent called. It is checked now, so the model can correct an invalid
   * call within the same turn, and applied when the turn finishes.
   */
  async registerAgentDecision(params: {
    readonly nodeRunId: string;
    readonly turnId?: string | undefined;
    readonly action: PipelineFlowActionName;
    readonly context: PipelineActionContextPayload;
  }): Promise<Record<string, unknown>> {
    const nodeRun = await this.requireNodeRun(params.nodeRunId);
    await this.transition(nodeRun.runId, {
      nodeRunId: nodeRun.nodeRunId,
      command: {
        kind: "register_decision",
        decision: {
          action: params.action,
          context: params.context,
          ...(params.turnId ? { turnId: params.turnId } : {}),
        },
      },
    });
    return {
      accepted: true,
      action: params.action,
      runId: nodeRun.runId,
      nodeId: nodeRun.nodeId,
      deferredUntilTurnComplete: true,
    };
  }

  /** Called by the project runtime after any turn of a pipeline session has finished. */
  async onSessionTurnFinished(params: {
    readonly sessionId: string;
    readonly turnId: string;
    readonly status: "completed" | "failed" | "interrupted";
    readonly output?: string | undefined;
    readonly error?: string | undefined;
  }): Promise<void> {
    const nodeRun = await this.deps.store.findNodeRunBySession(params.sessionId);
    if (!nodeRun) return;
    await this.transitionQuietly(nodeRun, {
      kind: "turn_finished",
      turnId: params.turnId,
      status: params.status,
      ...(params.output !== undefined ? { output: params.output } : {}),
      ...(params.error !== undefined ? { error: params.error } : {}),
    });
  }

  // =====================================================================
  // Human operations
  // =====================================================================

  async approveRun(
    runId: string,
    options?: {
      readonly humanNote?: string | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
      readonly actorId?: string | undefined;
    },
  ): Promise<PipelineRunRecord> {
    return this.transition(runId, {
      command: async (state) => ({
        kind: "approve",
        handoff: await this.proposalHandoff(state.nodeRun),
        humanNote: options?.humanNote,
        data: options?.data,
        metadata: options?.metadata,
        actorId: options?.actorId,
      }),
    });
  }

  async respondToRun(
    runId: string,
    params: {
      readonly values: Record<string, unknown>;
      readonly actorId?: string | undefined;
    },
  ): Promise<PipelineRunRecord> {
    return this.transition(runId, {
      command: {
        kind: "respond",
        values: params.values,
        actorId: params.actorId,
      },
    });
  }

  async reviseRun(
    runId: string,
    params: { readonly feedback: string; readonly actorId?: string | undefined },
  ): Promise<PipelineRunRecord> {
    return this.transition(runId, {
      command: { kind: "revise", feedback: params.feedback, actorId: params.actorId },
    });
  }

  async rejectRun(
    runId: string,
    params: {
      readonly reason: string;
      readonly feedback: string;
      readonly targetNodeId?: string | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
      readonly actorId?: string | undefined;
    },
  ): Promise<PipelineRunRecord> {
    const reason = params.reason.trim();
    const feedback = params.feedback.trim();
    if (!reason || !feedback) {
      throw new PipelineValidationError(
        "reason and feedback are required to reject a pipeline run",
      );
    }
    return this.transition(runId, {
      command: {
        kind: "reject",
        reason,
        feedback,
        targetNodeId: params.targetNodeId,
        data: params.data,
        metadata: params.metadata,
        actorId: params.actorId,
      },
    });
  }

  async retryRun(
    runId: string,
    options?: {
      readonly preserveStepState?: boolean | undefined;
      readonly actorId?: string | undefined;
    },
  ): Promise<PipelineRunRecord> {
    return this.transition(runId, {
      command: {
        kind: "retry",
        preserveStepState: options?.preserveStepState ?? false,
        actorId: options?.actorId,
      },
    });
  }

  /**
   * Ends the run: it has reached its conclusion and nothing is left to do. Stops its node, then
   * settles it like any ended run.
   */
  async finishRun(
    runId: string,
    params: {
      readonly summary: string;
      readonly reason?: string | undefined;
      readonly actorId?: string | undefined;
    },
  ): Promise<PipelineRunRecord> {
    const summary = params.summary.trim();
    if (!summary) throw new PipelineValidationError("summary is required to finish a pipeline run");
    return this.transition(runId, {
      command: {
        kind: "finish",
        summary,
        reason: params.reason?.trim() || undefined,
        actorId: params.actorId,
      },
    });
  }

  /** Gives up on the run: stops its node, then settles it like any ended run. */
  async cancelRun(
    runId: string,
    options?: { readonly reason?: string | undefined; readonly actorId?: string | undefined },
  ): Promise<PipelineRunRecord> {
    return this.transition(runId, {
      command: {
        kind: "cancel",
        reason: options?.reason?.trim() || "Terminated by human",
        actorId: options?.actorId,
      },
    });
  }

  /**
   * Runs the run's failed cleanups again, each with a fresh set of attempts, in the background.
   * The run must have ended; its status does not change.
   */
  retryCleanups(runId: string): Promise<{ retried: number; run: PipelineRunRecord }> {
    const definitions = this.definitions;
    return this.settler.retryFailed(
      runId,
      (pipelineId) => definitions.get(pipelineId)?.definition.cleanups,
    );
  }

  /** Wakes a waiting TS node now instead of at its next poll. */
  async signalRun(runId: string): Promise<{ woken: boolean; run: PipelineRunRecord }> {
    const run = await this.transition(runId, { command: { kind: "wake", reason: "signal" } });
    return { woken: true, run };
  }

  // =====================================================================
  // Transitions
  // =====================================================================

  /**
   * Applies a command to a run and returns the run afterwards. `nodeRunId` names the node run the
   * command is about; the command is refused when that node run is no longer the active one.
   */
  private async transition(
    runId: string,
    request: {
      readonly nodeRunId?: string | undefined;
      readonly command:
        | PipelineCommand
        | ((state: PipelineMachineState) => Promise<PipelineCommand> | PipelineCommand);
      readonly capacity?: number | undefined;
      readonly recoveryName?: string | undefined;
    },
  ): Promise<PipelineRunRecord> {
    for (let attempt = 0; attempt < MAX_TRANSITION_ATTEMPTS; attempt += 1) {
      const state = await this.loadState(runId);
      if (request.nodeRunId && state.nodeRun.nodeRunId !== request.nodeRunId) {
        throw new PipelineConflictError(
          `node run ${request.nodeRunId} is no longer the active node of run ${runId}`,
        );
      }
      const command =
        typeof request.command === "function" ? await request.command(state) : request.command;
      const def = this.definitionForRun(state.run);
      const nodeRuns = await this.deps.store.listNodeRuns(runId);
      const latestDataByNodeId = new Map<string, Record<string, unknown>>();
      for (const nr of nodeRuns) {
        latestDataByNodeId.set(nr.nodeId, nr.inputContext);
      }
      const resolveNodeData = (
        targetNodeId: string,
        rawData: Record<string, unknown> | undefined,
        mode: "advance" | "rework",
      ): Record<string, unknown> => {
        const nodeCfg = def?.nodes.find((n) => n.id === targetNodeId);
        if (!nodeCfg?.inputSchema) return {};
        const candidate =
          mode === "rework"
            ? { ...(latestDataByNodeId.get(targetNodeId) ?? {}), ...(rawData ?? {}) }
            : rawData;
        return validateNodeInputData(targetNodeId, nodeCfg.inputSchema, candidate);
      };
      const now = new Date().toISOString();
      const transition = decide(state, command, {
        now,
        newRecordId: `pact_${randomUUID()}`,
        newNodeRunId: `pnr_${randomUUID()}`,
        resolveNodeData,
      });
      if (!transition) return state.run;

      const result = await this.deps.store.commitTransition({
        runId,
        expectedStateVersion: state.run.stateVersion,
        runPatch: transition.runPatch,
        ...(transition.nodeRunPatch
          ? { nodeRunPatch: { nodeRunId: state.nodeRun.nodeRunId, patch: transition.nodeRunPatch } }
          : {}),
        ...(transition.newNodeRun ? { newNodeRun: withTraceparent(transition.newNodeRun) } : {}),
        ...(transition.record ? { record: transition.record } : {}),
        ...(request.capacity !== undefined
          ? {
              capacity: {
                projectId: state.run.projectId,
                pipelineId: state.run.pipelineId,
                nodeId: state.nodeRun.nodeId,
                limit: request.capacity,
              },
            }
          : {}),
      });
      if (result.status === "conflict") continue;
      if (result.status === "no_capacity") return state.run;

      if (result.record) this.publishNodeFinished(result.run, result.record, request.recoveryName);
      this.publishRunChanged(result.run, state.run.status, request.recoveryName);
      await this.runEffects(state, result.run, transition.effects);
      if (changesSchedule(transition)) this.scheduler.refresh();
      return result.run;
    }
    throw new PipelineConflictError(`pipeline run ${runId} kept changing; try again`);
  }

  /** Like `transitionQuietly`, for a command about the run rather than one of its node runs. */
  private async transitionQuietlyForRun(runId: string, command: PipelineCommand): Promise<void> {
    try {
      await this.transition(runId, { command });
    } catch (error) {
      if (!(error instanceof PipelineConflictError)) throw error;
      this.deps.logger.debug("pipeline transition no longer applies", {
        projectId: this.deps.project.id,
        runId,
        command: command.kind,
        reason: error.message,
      });
    }
  }

  /**
   * A transition the engine starts on its own (a turn finished, a handler returned, a poll is due).
   * When the run has moved on in the meantime, there is nothing left to do.
   */
  private async transitionQuietly(
    nodeRun: Pick<PipelineNodeRunRecord, "runId" | "nodeRunId">,
    command: PipelineCommand,
    recoveryName?: string,
  ): Promise<void> {
    try {
      await this.transition(nodeRun.runId, {
        nodeRunId: nodeRun.nodeRunId,
        command,
        recoveryName,
      });
    } catch (error) {
      if (!(error instanceof PipelineConflictError)) throw error;
      this.deps.logger.debug("pipeline transition no longer applies", {
        projectId: this.deps.project.id,
        runId: nodeRun.runId,
        nodeRunId: nodeRun.nodeRunId,
        command: command.kind,
        reason: error.message,
      });
    }
  }

  private capacityOf(nodeRun: PipelineNodeRunRecord): number {
    return this.nodeConfig(nodeRun)?.concurrency ?? 1;
  }

  /** Starts a queued node run if its node has a free slot. */
  private async claim(nodeRun: PipelineNodeRunRecord): Promise<PipelineClaimResult> {
    try {
      const run = await this.transition(nodeRun.runId, {
        nodeRunId: nodeRun.nodeRunId,
        command: { kind: "claim" },
        capacity: this.capacityOf(nodeRun),
      });
      // A refused claim leaves the run as it was: still queued on this node run.
      return run.status === "running" ? "started" : "no_capacity";
    } catch (error) {
      if (!(error instanceof PipelineConflictError)) throw error;
      return "skipped";
    }
  }

  private async loadState(runId: string): Promise<PipelineMachineState> {
    const run = await this.requireRun(runId);
    const nodeRun = run.activeNodeRunId
      ? await this.deps.store.getNodeRun(run.activeNodeRunId)
      : null;
    if (!nodeRun) {
      throw new PipelineNotFoundError(`active node run of pipeline run ${runId} not found`);
    }
    return { run, nodeRun, nodes: await this.nodesOfRun(run) };
  }

  // =====================================================================
  // Effects
  // =====================================================================

  private async runEffects(
    state: PipelineMachineState,
    run: PipelineRunRecord,
    effects: readonly PipelineEffect[],
  ): Promise<void> {
    for (const effect of effects) {
      try {
        switch (effect.kind) {
          case "launch_node":
            // The launch runs in the background, outside the trace of this transition.
            this.track(detached(() => this.launchNode(run.runId, state.nodeRun.nodeRunId)));
            break;
          case "send_reminder":
            await this.sendReminder(state, effect.sessionId);
            break;
          case "resume_agent":
            await this.resumeAgent(state.nodeRun, effect.sessionId, effect.reply);
            break;
          case "stop_node":
            this.tsExecutions.get(effect.nodeRunId)?.abort(new Error("pipeline run ended"));
            if (effect.sessionId) await this.deps.sessions.interrupt(effect.sessionId);
            break;
          case "archive_session":
            await this.deps.sessions.archive(effect.sessionId);
            break;
          case "start_settle":
            this.track(this.settler.settle(run.runId));
            break;
        }
      } catch (error) {
        this.deps.logger.warn("pipeline effect failed", {
          projectId: run.projectId,
          runId: run.runId,
          effect: effect.kind,
          error: (error as Error).message,
        });
      }
    }
  }

  /** Prepares the shared workspace, then starts the claimed node's agent or TS handler. */
  private async launchNode(runId: string, nodeRunId: string): Promise<void> {
    try {
      const state = await this.loadState(runId);
      if (state.nodeRun.nodeRunId !== nodeRunId || state.nodeRun.status !== "running") return;
      const node = this.nodeConfig(state.nodeRun);
      if (!node) {
        throw new Error(`node "${state.nodeRun.nodeId}" is not defined in pipeline "${runId}"`);
      }

      // A run can last days and wait on people, so each launch is a trace of its own, linked to
      // the operation that created the node run; `pipeline.run_id` gathers a run's traces.
      await withSpan(
        `pipeline.node ${node.id}`,
        {
          root: true,
          links: linksTo(state.nodeRun.traceparent),
          attributes: {
            "project.id": state.run.projectId,
            "pipeline.id": state.run.pipelineId,
            "pipeline.version": state.run.pipelineVersion,
            "pipeline.run_id": runId,
            "pipeline.node_id": node.id,
            "pipeline.node_run_id": nodeRunId,
            "pipeline.node.executor": node.executor,
            "pipeline.node.attempt": state.nodeRun.attempt,
          },
        },
        () => this.startNode(state, node),
      );
    } catch (error) {
      await this.transitionQuietly(
        { runId, nodeRunId },
        { kind: "fail", actorType: "system", reason: (error as Error).message },
      );
    }
  }

  private async startNode(state: PipelineMachineState, node: PipelineNodeConfig): Promise<void> {
    const run = await withSpan("workspace.prepare", {}, () => this.ensureWorkspace(state.run));
    if (!(await this.isRunning(state.nodeRun))) {
      // The run ended while its workspace was being prepared. A settling run removes the
      // workspace itself once its cleanups have run; one already settled does not come back.
      const latest = await this.requireRun(run.runId);
      if (isFinal(latest.status)) await this.removeWorkspace(latest);
      return;
    }
    if (node.executor === "agent") {
      await this.startAgentNode(run, state, node);
    } else {
      await this.executeTsNode(run, state, node);
    }
  }

  private async startAgentNode(
    run: PipelineRunRecord,
    state: PipelineMachineState,
    node: PipelineNodeConfig,
  ): Promise<void> {
    const { store, sessions } = this.deps;
    const session = await sessions.create({
      workspacePath: run.workspacePath!,
      title: `[${run.pipelineId}/${node.name}] ${run.title}`,
      owner: {
        kind: "pipeline",
        pipelineId: run.pipelineId,
        runId: run.runId,
        nodeId: node.id,
        nodeRunId: state.nodeRun.nodeRunId,
      },
      ...(node.runtime ? { runtimeOverride: node.runtime } : {}),
    });
    await store.updateNodeRunProgress(state.nodeRun.nodeRunId, { sessionId: session.sessionId });
    if (!(await this.isRunning(state.nodeRun))) {
      await sessions.archive(session.sessionId);
      return;
    }

    const nodeRun = { ...state.nodeRun, sessionId: session.sessionId };
    const defNodes = this.definitionForRun(run)?.nodes;
    const defIndex = defNodes ? defNodes.findIndex((n) => n.id === node.id) : -1;
    const nextNode = defIndex >= 0 ? defNodes?.[defIndex + 1] : undefined;
    const prompt = await buildAgentNodePrompt({
      store,
      project: this.deps.project,
      run,
      nodes: state.nodes,
      nodeRun,
      node,
      nextNode,
    });
    await this.startAgentTurn(nodeRun, session.sessionId, prompt);
  }

  private async sendReminder(state: PipelineMachineState, sessionId: string): Promise<void> {
    const { nodeRun } = state;
    const node = state.nodes.find((n) => n.id === nodeRun.nodeId);
    try {
      if (!node) throw new Error(`node "${nodeRun.nodeId}" is not part of the run's revision`);
      await this.startAgentTurn(nodeRun, sessionId, missingActionReminder(node));
    } catch (error) {
      this.deps.logger.warn("failed to send pipeline reminder turn", {
        projectId: this.deps.project.id,
        nodeRunId: nodeRun.nodeRunId,
        error: (error as Error).message,
      });
      // The reminder counts as sent, so finishing the agent's turn again now falls back to
      // manual confirmation.
      const latest = await this.deps.store.getNodeRun(nodeRun.nodeRunId);
      if (!latest?.agentTurnId) return;
      await this.transitionQuietly(latest, {
        kind: "turn_finished",
        turnId: latest.agentTurnId,
        status: "completed",
      });
    }
  }

  private async resumeAgent(
    nodeRun: PipelineNodeRunRecord,
    sessionId: string,
    reply: PipelineHumanReply,
  ): Promise<void> {
    try {
      await this.startAgentTurn(nodeRun, sessionId, humanReplyMessage(reply));
    } catch (error) {
      await this.transitionQuietly(nodeRun, {
        kind: "fail",
        actorType: "system",
        reason: `Failed to hand the node back to its agent: ${(error as Error).message}`,
      });
    }
  }

  /** Records the turn as the engine's own before queueing it, so it cannot finish unrecognized. */
  private async startAgentTurn(
    nodeRun: PipelineNodeRunRecord,
    sessionId: string,
    input: string,
  ): Promise<void> {
    const turnId = `turn_${randomUUID()}`;
    await this.deps.store.updateNodeRunProgress(nodeRun.nodeRunId, { agentTurnId: turnId });
    await this.deps.sessions.runTurn(sessionId, input, turnId);
  }

  private async executeTsNode(
    run: PipelineRunRecord,
    state: PipelineMachineState,
    node: PipelineNodeConfig,
  ): Promise<void> {
    const controller = new AbortController();
    this.tsExecutions.set(state.nodeRun.nodeRunId, controller);
    try {
      const outcome = await runTsNode({
        store: this.deps.store,
        run,
        nodes: state.nodes,
        nodeRun: state.nodeRun,
        node,
        cleanups: this.definitionForRun(run)?.cleanups ?? {},
        workspacePath: run.workspacePath!,
        signal: controller.signal,
        logger: this.deps.logger,
        createContext: this.deps.createContext,
      });
      switch (outcome.kind) {
        case "result":
          try {
            await this.transitionQuietly(state.nodeRun, {
              kind: "ts_result",
              result: outcome.result,
            });
          } catch (error) {
            if (!(error instanceof PipelineValidationError)) throw error;
            // The handler asked for a transition its node does not allow.
            await this.transitionQuietly(state.nodeRun, {
              kind: "fail",
              actorType: "ts",
              reason: error.message,
            });
          }
          break;
        case "suspend":
          await this.transitionQuietly(state.nodeRun, {
            kind: "suspend",
            nextPollAt: this.nextPollAt(outcome.intervalMs),
            summary: outcome.summary,
            stepState: outcome.stepState,
          });
          break;
        case "ask":
          await this.transitionQuietly(state.nodeRun, {
            kind: "ask",
            askKey: outcome.askKey,
            summary: outcome.summary,
            question: outcome.question,
            fields: outcome.fields,
            stepState: outcome.stepState,
          });
          break;
        case "failed":
          await this.transitionQuietly(state.nodeRun, {
            kind: "fail",
            actorType: "ts",
            reason: outcome.reason,
          });
          break;
        case "aborted":
          break;
      }
    } finally {
      this.tsExecutions.delete(state.nodeRun.nodeRunId);
    }
  }

  private async ensureWorkspace(run: PipelineRunRecord): Promise<PipelineRunRecord> {
    if (run.workspaceStatus === "active" && run.workspacePath) return run;
    const { workspacePath, branchName } = await this.deps.workspaces.ensurePipelineWorkspace(
      this.deps.project,
      run.runId,
    );
    const patch = {
      workspacePath,
      ...(branchName ? { branchName } : {}),
      workspaceStatus: "active" as const,
    };
    await this.deps.store.updateRunWorkspace(run.runId, patch);
    return { ...run, ...patch };
  }

  private async removeWorkspace(run: PipelineRunRecord): Promise<PipelineRunRecord> {
    if (run.workspaceStatus !== "active") return run;
    await this.deps.workspaces.removePipelineWorkspace(this.deps.project, run.runId);
    await this.deps.store.updateRunWorkspace(run.runId, { workspaceStatus: "cleaned" });
    return { ...run, workspaceStatus: "cleaned" };
  }

  private async isRunning(nodeRun: PipelineNodeRunRecord): Promise<boolean> {
    const latest = await this.deps.store.getNodeRun(nodeRun.nodeRunId);
    return latest?.status === "running";
  }

  /** Aligns polls to the coalescing window so nearby waits wake up in one batch. */
  private nextPollAt(intervalMs: number): string {
    const window = this.minPollCoalesceMs;
    const target = Date.now() + Math.max(window, intervalMs);
    return new Date(Math.ceil(target / window) * window).toISOString();
  }

  /** Runs work in the background; `stop()` waits for it. */
  private track(task: Promise<void>): void {
    const tracked = task
      .catch((error) =>
        this.deps.logger.error("pipeline background work failed", {
          projectId: this.deps.project.id,
          error: (error as Error).message,
        }),
      )
      .finally(() => this.inFlight.delete(tracked));
    this.inFlight.add(tracked);
  }

  // =====================================================================
  // Helpers
  // =====================================================================

  /** The context approving hands on: that of the record the node's proposal names. */
  private async proposalHandoff(
    nodeRun: PipelineNodeRunRecord,
  ): Promise<PipelineActionContextPayload> {
    const wait = nodeRun.humanWait;
    const recordId = wait?.kind === "approval" ? wait.proposal.recordId : undefined;
    if (!recordId) return {};
    return (await this.deps.store.getActionRecord(recordId))?.context ?? {};
  }

  private definitionForRun(run: {
    runId: string;
    pipelineId: string;
  }): PipelineDefinition | undefined {
    return (
      this.runDefinitions.get(run.runId) ?? this.startupDefinitions.get(run.pipelineId)?.definition
    );
  }

  private nodeConfig(nodeRun: PipelineNodeRunRecord): PipelineNodeConfig | undefined {
    return this.definitionForRun(nodeRun)?.nodes.find((n) => n.id === nodeRun.nodeId);
  }

  private async nodesOfRun(run: PipelineRunRecord): Promise<readonly PipelineNodeSnapshot[]> {
    return this.nodesOf(run.pipelineId, run.pipelineVersion);
  }

  private async nodesOf(
    pipelineId: string,
    version: number,
  ): Promise<readonly PipelineNodeSnapshot[]> {
    const key = `${pipelineId}@${version}`;
    const cached = this.revisionNodes.get(key);
    if (cached) return cached;
    const revision = await this.deps.store.getRevision(this.deps.project.id, pipelineId, version);
    if (!revision) throw new PipelineNotFoundError(`pipeline revision not found: ${key}`);
    this.revisionNodes.set(key, revision.nodesSnapshot);
    return revision.nodesSnapshot;
  }

  private async requireRun(runId: string): Promise<PipelineRunRecord> {
    const run = await this.deps.store.getRun(runId);
    if (run?.projectId !== this.deps.project.id) {
      throw new PipelineNotFoundError(`pipeline run not found: ${runId}`);
    }
    return run;
  }

  private async requireNodeRun(nodeRunId: string): Promise<PipelineNodeRunRecord> {
    const nodeRun = await this.deps.store.getNodeRun(nodeRunId);
    if (nodeRun?.projectId !== this.deps.project.id) {
      throw new PipelineNotFoundError(`pipeline node run not found: ${nodeRunId}`);
    }
    return nodeRun;
  }

  private runView(run: PipelineRunRecord, recoveryName?: string): PipelineRunView {
    return {
      runId: run.runId,
      pipelineId: run.pipelineId,
      pipelineName:
        this.definitionForRun(run)?.name ??
        recoveryName ??
        this.getDefinition(run.pipelineId)?.name ??
        run.pipelineId,
      title: run.title,
      status: run.status,
      currentNodeId: run.currentNodeId,
      ...(run.statusSummary ? { statusSummary: run.statusSummary } : {}),
      ...(run.externalKey ? { externalKey: run.externalKey } : {}),
      ...(run.externalUrl ? { externalUrl: run.externalUrl } : {}),
      ...(run.outcome ? { outcome: run.outcome } : {}),
      createdBy: run.createdBy,
      data: run.data,
      metadata: run.metadata,
    };
  }

  private publishCleanupFailed(run: PipelineRunRecord, cleanup: PipelineCleanupRecord): void {
    const cause = readEventCause(run.metadata.cause);
    this.deps.events.publish({
      type: "pipeline.cleanup.failed",
      projectId: run.projectId,
      subject: { kind: "pipeline_run", id: run.runId },
      ...(cause ? { cause } : {}),
      data: {
        run: this.runView(run),
        key: cleanup.key,
        cleanupName: cleanup.cleanupName,
        attempts: cleanup.attempts,
        error: cleanup.lastError ?? "unknown error",
      },
    });
  }

  private publishRunChanged(
    run: PipelineRunRecord,
    previousStatus?: PipelineRunStatus,
    recoveryName?: string,
  ): void {
    const cause = readEventCause(run.metadata.cause);
    this.deps.events.publish({
      type: "pipeline.run.changed",
      projectId: run.projectId,
      subject: { kind: "pipeline_run", id: run.runId },
      ...(cause ? { cause } : {}),
      data: { run: this.runView(run, recoveryName), ...(previousStatus ? { previousStatus } : {}) },
    });
  }

  private publishNodeFinished(
    run: PipelineRunRecord,
    record: PipelineActionRecord,
    recoveryName?: string,
  ): void {
    const cause = readEventCause(run.metadata.cause);
    const { summary, data, metadata } = record.context;
    this.deps.events.publish({
      type: "pipeline.node.finished",
      projectId: run.projectId,
      subject: { kind: "pipeline_run", id: run.runId },
      ...(cause ? { cause } : {}),
      data: {
        run: this.runView(run, recoveryName),
        nodeId: record.nodeId,
        ...(record.nodeRunId ? { nodeRunId: record.nodeRunId } : {}),
        action: record.action,
        ...(summary ? { summary } : {}),
        ...(data ? { data } : {}),
        ...(metadata ? { metadata } : {}),
      },
    });
  }
}

/**
 * Whether the scheduler has something new to look at: queued work appeared, a node left `running`
 * and freed its slot, or a poll time changed. Starting a node, registering a flow action or
 * sending a reminder does none of that.
 */
function changesSchedule(transition: PipelineTransition): boolean {
  const status = transition.nodeRunPatch?.status;
  return transition.newNodeRun !== undefined || (status !== undefined && status !== "running");
}

/** Stamps a new node run with the active trace, so launching it can link back to its cause. */
function withTraceparent(nodeRun: NewPipelineNodeRun): NewPipelineNodeRun {
  const traceparent = activeTraceparent();
  return traceparent ? { ...nodeRun, traceparent } : nodeRun;
}
