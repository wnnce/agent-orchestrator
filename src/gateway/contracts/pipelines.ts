import { createRoute, z } from "@hono/zod-openapi";
import { pipelineInputFieldSchema } from "../../pipeline/input-fields.ts";
import {
  PIPELINE_ACTION_NAMES,
  PIPELINE_OUTCOME_KINDS,
  PIPELINE_RUN_STATUSES,
} from "../../pipeline/types.ts";
import {
  badRequestResponse,
  conflictResponse,
  jsonBody,
  jsonContent,
  notFoundResponse,
  projectIdParamSchema,
} from "./common.ts";

export const pipelineRunStatusSchema = z.enum(PIPELINE_RUN_STATUSES);

export const pipelineNodeRunStatusSchema = z.enum([
  "queued",
  "running",
  "waiting",
  "waiting_confirmation",
  "completed",
  "failed",
  "cancelled",
]);

export const pipelineExecutorTypeSchema = z.enum(["agent", "ts", "human"]);
export const pipelineGateModeSchema = z.enum(["auto", "manual"]);
export const pipelineWorkspaceStatusSchema = z.enum(["none", "active", "cleaned"]);
export const pipelineActionNameSchema = z.enum(PIPELINE_ACTION_NAMES);
export const pipelineActorTypeSchema = z.enum(["agent", "ts", "human", "system"]);
export const pipelineLogLevelSchema = z.enum(["debug", "info", "warn", "error"]);

export const pipelineNodeSnapshotSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    executor: pipelineExecutorTypeSchema,
    gate: pipelineGateModeSchema,
    allowPrev: z.boolean(),
    prevTargets: z.array(z.string()).readonly(),
    maxLoops: z.number().int(),
    allowFinish: z.boolean(),
    fields: z.array(pipelineInputFieldSchema).readonly().optional(),
  })
  .openapi("PipelineNodeSnapshot");

export const pipelineRevisionRecordSchema = z
  .object({
    id: z.number().int().optional(),
    projectId: z.string(),
    pipelineId: z.string(),
    version: z.number().int(),
    topologyHash: z.string(),
    nodesSnapshot: z.array(pipelineNodeSnapshotSchema).readonly(),
    createdAt: z.string(),
  })
  .openapi("PipelineRevisionRecord");

export const pipelineSummaryWithVersionsSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    description: z.string().optional(),
    enabled: z.boolean(),
    currentVersion: z.number().int(),
    currentTopologyHash: z.string(),
    nodes: z.array(pipelineNodeSnapshotSchema).readonly(),
    entryInputSchema: z.record(z.string(), z.unknown()).optional(),
    activeVersions: z
      .array(
        z.object({
          version: z.number().int(),
          activeRunCount: z.number().int(),
          totalRunCount: z.number().int(),
          nodes: z.array(pipelineNodeSnapshotSchema).readonly(),
        }),
      )
      .readonly(),
  })
  .openapi("PipelineSummaryWithVersions");

const pipelineNodeOutputSummarySchema = z.object({
  nodeId: z.string(),
  attempt: z.number().int(),
  recordId: z.string(),
  action: pipelineActionNameSchema,
  summary: z.string(),
  createdAt: z.string(),
});

export const pipelineRunOutcomeSchema = z
  .object({
    kind: z.enum(PIPELINE_OUTCOME_KINDS),
    nodeId: z.string(),
    action: pipelineActionNameSchema,
    actorType: pipelineActorTypeSchema,
    actorId: z.string().optional(),
    summary: z.string(),
    reason: z.string().optional(),
    at: z.string(),
  })
  .openapi("PipelineRunOutcome");

export const pipelineRunRecordSchema = z
  .object({
    id: z.number().int().optional(),
    runId: z.string(),
    projectId: z.string(),
    pipelineId: z.string(),
    pipelineVersion: z.number().int(),
    title: z.string(),
    description: z.string().optional(),
    externalKey: z.string().optional(),
    externalUrl: z.string().optional(),
    data: z.record(z.string(), z.unknown()),
    metadata: z.record(z.string(), z.unknown()),
    status: pipelineRunStatusSchema,
    currentNodeId: z.string(),
    activeNodeRunId: z.string().optional(),
    workspacePath: z.string().optional(),
    branchName: z.string().optional(),
    workspaceStatus: pipelineWorkspaceStatusSchema,
    loopCounts: z.record(z.string(), z.number().int()),
    latestNodeOutputs: z.record(z.string(), pipelineNodeOutputSummarySchema),
    outcome: pipelineRunOutcomeSchema.optional(),
    statusSummary: z.string().optional(),
    createdBy: z.string(),
    stateVersion: z.number().int(),
    createdAt: z.string(),
    updatedAt: z.string(),
    finishedAt: z.string().optional(),
  })
  .openapi("PipelineRunRecord");

const pipelineStepStateSchema = z.object({
  steps: z.record(z.string(), z.unknown()).optional(),
  waits: z.record(z.string(), z.unknown()).optional(),
  asks: z.record(z.string(), z.unknown()).optional(),
});

const pipelineProposalSchema = z
  .discriminatedUnion("action", [
    z.object({
      action: z.literal("next"),
      recordId: z.string().optional(),
      fields: z.array(pipelineInputFieldSchema).readonly().optional(),
    }),
    z.object({
      action: z.literal("prev"),
      recordId: z.string(),
      targetNodeId: z.string(),
      loop: z.object({ edge: z.string(), count: z.number().int(), max: z.number().int() }),
    }),
  ])
  .openapi("PipelineProposal");

export const pipelineHumanWaitSchema = z
  .discriminatedUnion("kind", [
    z.object({
      kind: z.literal("approval"),
      summary: z.string(),
      proposal: pipelineProposalSchema,
    }),
    z.object({
      kind: z.literal("input"),
      summary: z.string(),
      question: z.string(),
      fields: z.array(pipelineInputFieldSchema).readonly(),
      askKey: z.string().optional(),
    }),
  ])
  .openapi("PipelineHumanWait");

const pipelineActionContextSchema = z.object({
  summary: z.string().optional(),
  content: z.string().optional(),
  artifacts: z.array(z.string()).readonly().optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  metadata: z.record(z.string(), z.unknown()).optional(),
  targetNodeId: z.string().optional(),
  reason: z.string().optional(),
  feedback: z.string().optional(),
  question: z.string().optional(),
  fields: z.array(pipelineInputFieldSchema).readonly().optional(),
  values: z.record(z.string(), z.unknown()).optional(),
  humanNote: z.string().optional(),
});

export const pipelineNodeRunRecordSchema = z
  .object({
    id: z.number().int().optional(),
    nodeRunId: z.string(),
    runId: z.string(),
    projectId: z.string(),
    pipelineId: z.string(),
    nodeId: z.string(),
    attempt: z.number().int(),
    sequence: z.number().int(),
    executorType: pipelineExecutorTypeSchema,
    triggeredByRecordId: z.string().optional(),
    traceparent: z.string().optional(),
    status: pipelineNodeRunStatusSchema,
    sessionId: z.string().optional(),
    inputContext: z.record(z.string(), z.unknown()),
    stepState: pipelineStepStateSchema,
    nextPollAt: z.string().optional(),
    pollCount: z.number().int(),
    agentTurnId: z.string().optional(),
    reminderSent: z.boolean(),
    pendingDecision: z
      .object({
        action: pipelineActionNameSchema,
        context: pipelineActionContextSchema,
        turnId: z.string().optional(),
      })
      .optional(),
    humanWait: pipelineHumanWaitSchema.optional(),
    outputSummary: z.string().optional(),
    finalAction: pipelineActionNameSchema.optional(),
    errorMessage: z.string().optional(),
    startedAt: z.string().optional(),
    finishedAt: z.string().optional(),
    durationMs: z.number().int().optional(),
    createdAt: z.string(),
    updatedAt: z.string(),
  })
  .openapi("PipelineNodeRunRecord");

export const pipelineActionRecordSchema = z
  .object({
    id: z.number().int().optional(),
    recordId: z.string(),
    runId: z.string(),
    projectId: z.string(),
    sequence: z.number().int(),
    nodeRunId: z.string().optional(),
    nodeId: z.string(),
    attempt: z.number().int(),
    action: pipelineActionNameSchema,
    actorType: pipelineActorTypeSchema,
    actorId: z.string().optional(),
    fromNodeId: z.string(),
    toNodeId: z.string().optional(),
    fromStatus: pipelineRunStatusSchema,
    toStatus: pipelineRunStatusSchema,
    context: pipelineActionContextSchema,
    result: z.record(z.string(), z.unknown()),
    createdAt: z.string(),
  })
  .openapi("PipelineActionRecord");

export const pipelineNodeLogRecordSchema = z
  .object({
    id: z.number().int().optional(),
    nodeRunId: z.string(),
    runId: z.string(),
    projectId: z.string(),
    sequence: z.number().int(),
    level: pipelineLogLevelSchema,
    message: z.string(),
    fields: z.record(z.string(), z.unknown()).optional(),
    createdAt: z.string(),
  })
  .openapi("PipelineNodeLogRecord");

export const pipelineCleanupRecordSchema = z
  .object({
    id: z.number().int().optional(),
    runId: z.string(),
    projectId: z.string(),
    key: z.string(),
    cleanupName: z.string(),
    data: z.record(z.string(), z.unknown()),
    sequence: z.number().int(),
    registeredBy: z.string(),
    status: z.enum(["pending", "done", "failed"]),
    attempts: z.number().int(),
    nextAttemptAt: z.string().optional(),
    lastError: z.string().optional(),
    logs: z
      .array(
        z.object({
          level: pipelineLogLevelSchema,
          message: z.string(),
          fields: z.record(z.string(), z.unknown()).optional(),
          createdAt: z.string(),
        }),
      )
      .readonly(),
    createdAt: z.string(),
    updatedAt: z.string(),
    finishedAt: z.string().optional(),
  })
  .openapi("PipelineCleanupRecord");

const projectPipelineParamsSchema = projectIdParamSchema.extend({
  pipelineId: z
    .string()
    .min(1)
    .openapi({ param: { name: "pipelineId", in: "path" } }),
});

const runIdParamSchema = z.object({
  runId: z
    .string()
    .min(1)
    .openapi({ param: { name: "runId", in: "path" } }),
});

const nodeRunIdParamSchema = z.object({
  nodeRunId: z
    .string()
    .min(1)
    .openapi({ param: { name: "nodeRunId", in: "path" } }),
});

export const listProjectPipelinesRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/pipelines",
  tags: ["Pipelines"],
  summary: "List pipelines configured for a project",
  request: {
    params: projectIdParamSchema,
  },
  responses: {
    200: jsonContent(
      z.object({
        projectId: z.string(),
        pipelines: z.array(pipelineSummaryWithVersionsSchema),
      }),
      "Project pipelines with active run counts and topology versions",
    ),
    404: notFoundResponse,
  },
});

export const listPipelineRunsRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/pipelines/{pipelineId}/runs",
  tags: ["Pipelines"],
  summary: "List pipeline runs with optional version, status, and node filters",
  request: {
    params: projectPipelineParamsSchema,
    query: z.object({
      status: pipelineRunStatusSchema.optional(),
      version: z.coerce.number().int().positive().optional(),
      nodeId: z.string().min(1).optional(),
      limit: z.coerce.number().int().min(1).max(200).optional(),
      beforeId: z.coerce
        .number()
        .int()
        .positive()
        .optional()
        .openapi({ description: "Keyset pagination: only runs created before this `id`" }),
    }),
  },
  responses: {
    200: jsonContent(
      z.object({
        projectId: z.string(),
        pipelineId: z.string(),
        runs: z.array(pipelineRunRecordSchema),
      }),
      "Matching pipeline runs",
    ),
    404: notFoundResponse,
  },
});

const startRunResponseSchema = z.object({
  created: z.boolean(),
  run: pipelineRunRecordSchema,
});

export const startPipelineRunRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/pipelines/{pipelineId}/runs",
  tags: ["Pipelines"],
  summary: "Start a new pipeline run (idempotent when externalKey is provided)",
  request: {
    params: projectPipelineParamsSchema,
    body: jsonBody(
      z.object({
        title: z.string().trim().min(1, "title is required"),
        description: z.string().optional(),
        externalKey: z.string().trim().min(1).optional(),
        externalUrl: z.string().trim().min(1).optional(),
        data: z.record(z.string(), z.unknown()).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
        createdBy: z.string().trim().min(1).optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(startRunResponseSchema, "Existing pipeline run matched by externalKey"),
    201: jsonContent(startRunResponseSchema, "New pipeline run created"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const pipelineEventsStreamRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/pipeline-events",
  tags: ["Pipelines"],
  summary: "Subscribe to project pipeline run and action events via SSE",
  request: {
    params: projectIdParamSchema,
    query: z.object({
      pipelineId: z.string().min(1).optional(),
      runId: z.string().min(1).optional(),
    }),
  },
  responses: {
    200: {
      description:
        "Server-Sent Events stream of `pipeline.run.changed`, `pipeline.node.finished` and `pipeline.cleanup.failed` domain events",
      content: {
        "text/event-stream": {
          schema: z.string().openapi({
            description: "Server-Sent Events stream of pipeline lifecycle events",
          }),
        },
      },
    },
    404: notFoundResponse,
  },
});

export const getPipelineRunDetailRoute = createRoute({
  method: "get",
  path: "/pipeline-runs/{runId}",
  tags: ["Pipelines"],
  summary: "Get pipeline run detail including pinned topology revision and node run history",
  request: {
    params: runIdParamSchema,
  },
  responses: {
    200: jsonContent(
      z.object({
        run: pipelineRunRecordSchema,
        revision: pipelineRevisionRecordSchema.nullable(),
        nodeRuns: z.array(pipelineNodeRunRecordSchema),
        cleanups: z.array(pipelineCleanupRecordSchema),
        actionCount: z.number().int(),
      }),
      "Pipeline run detail",
    ),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const listPipelineRunActionsRoute = createRoute({
  method: "get",
  path: "/pipeline-runs/{runId}/actions",
  tags: ["Pipelines"],
  summary: "List immutable action audit records for a pipeline run",
  request: {
    params: runIdParamSchema,
    query: z.object({
      nodeId: z.string().min(1).optional(),
      action: pipelineActionNameSchema.optional(),
      afterSeq: z.coerce.number().int().min(0).optional(),
      limit: z.coerce.number().int().min(1).max(500).optional(),
    }),
  },
  responses: {
    200: jsonContent(
      z.object({
        runId: z.string(),
        actions: z.array(pipelineActionRecordSchema),
      }),
      "Ordered pipeline action records",
    ),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const approvePipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/approve",
  tags: ["Pipelines"],
  summary: "Approve what a pipeline run waiting for approval proposes",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        humanNote: z.string().optional(),
        data: z.record(z.string(), z.unknown()).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Updated pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const respondPipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/respond",
  tags: ["Pipelines"],
  summary: "Answer a pipeline run that waits for input",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        values: z.record(z.string(), z.unknown()),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Updated pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const revisePipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/revise",
  tags: ["Pipelines"],
  summary: "Send an agent's proposal back to it with feedback instead of approving it",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        feedback: z.string().trim().min(1),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Updated pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const rejectPipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/reject",
  tags: ["Pipelines"],
  summary: "Reject a pipeline run back to an allowed upstream node",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        reason: z.string().trim().min(1, "reason is required"),
        feedback: z.string().trim().min(1, "feedback is required"),
        targetNodeId: z.string().trim().min(1).optional(),
        data: z.record(z.string(), z.unknown()).optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Updated pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const retryPipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/retry",
  tags: ["Pipelines"],
  summary: "Retry a failed pipeline run from its current node",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        preserveStepState: z.boolean().optional(),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Updated pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const finishPipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/finish",
  tags: ["Pipelines"],
  summary: "End a pipeline run that has reached its conclusion; it then runs its cleanups",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        summary: z.string().trim().min(1, "summary is required"),
        reason: z.string().optional(),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Settling pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const retryPipelineCleanupsRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/cleanups/retry",
  tags: ["Pipelines"],
  summary: "Run the failed cleanups of an ended pipeline run again",
  request: {
    params: runIdParamSchema,
  },
  responses: {
    200: jsonContent(
      z.object({ retried: z.number().int(), run: pipelineRunRecordSchema }),
      "How many cleanups were retried",
    ),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const cancelPipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/cancel",
  tags: ["Pipelines"],
  summary: "Give up a pipeline run; it then runs its cleanups and removes its workspace",
  request: {
    params: runIdParamSchema,
    body: jsonBody(
      z.object({
        reason: z.string().optional(),
        actorId: z.string().optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(z.object({ run: pipelineRunRecordSchema }), "Settling pipeline run"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const signalPipelineRunRoute = createRoute({
  method: "post",
  path: "/pipeline-runs/{runId}/signal",
  tags: ["Pipelines"],
  summary: "Immediately wake a pipeline run waiting on a TS waitUntil poll",
  request: {
    params: runIdParamSchema,
  },
  responses: {
    200: jsonContent(
      z.object({
        woken: z.boolean(),
        run: pipelineRunRecordSchema,
      }),
      "Signal accepted and run queued for re-evaluation",
    ),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const listPipelineNodeLogsRoute = createRoute({
  method: "get",
  path: "/pipeline-node-runs/{nodeRunId}/logs",
  tags: ["Pipelines"],
  summary: "List persisted structured logs for a pipeline node run",
  request: {
    params: nodeRunIdParamSchema,
    query: z.object({
      afterSeq: z.coerce.number().int().min(0).optional(),
      limit: z.coerce.number().int().min(1).max(1000).optional(),
      level: pipelineLogLevelSchema.optional(),
    }),
  },
  responses: {
    200: jsonContent(
      z.object({
        nodeRunId: z.string(),
        logs: z.array(pipelineNodeLogRecordSchema),
      }),
      "Ordered node run log entries",
    ),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});
