import type { OpenAPIHono } from "@hono/zod-openapi";
import type { ProjectManager } from "../../../application/project/manager.ts";
import {
  approvePipelineRunRoute,
  cancelPipelineRunRoute,
  finishPipelineRunRoute,
  getPipelineRunDetailRoute,
  listPipelineNodeLogsRoute,
  listPipelineRunActionsRoute,
  listPipelineRunsRoute,
  listProjectPipelinesRoute,
  rejectPipelineRunRoute,
  respondPipelineRunRoute,
  revisePipelineRunRoute,
  retryPipelineCleanupsRoute,
  retryPipelineRunRoute,
  signalPipelineRunRoute,
  startPipelineRunRoute,
} from "../contracts/pipelines.ts";
import { createOpenAPIApp } from "../openapi.ts";

export interface PipelinesRouteDeps {
  readonly projects: ProjectManager;
}

export function createPipelinesRouter(deps: PipelinesRouteDeps): OpenAPIHono {
  const router = createOpenAPIApp();

  // 1. Project-scoped Pipeline Definitions & Run Creation / Listing
  router.openapi(listProjectPipelinesRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const runtime = deps.projects.get(projectId);
    const pipelines = await runtime.pipelines.listPipelinesWithVersions();
    return c.json({ projectId, pipelines }, 200);
  });

  router.openapi(listPipelineRunsRoute, async (c) => {
    const { projectId, pipelineId } = c.req.valid("param");
    const runtime = deps.projects.get(projectId);
    const runs = await runtime.pipelines.listRuns({ ...c.req.valid("query"), pipelineId });
    return c.json({ projectId, pipelineId, runs }, 200);
  });

  router.openapi(startPipelineRunRoute, async (c) => {
    const { projectId, pipelineId } = c.req.valid("param");
    const runtime = deps.projects.get(projectId);
    const body = c.req.valid("json");
    const result = await runtime.pipelines.startRun({
      pipelineId,
      ...body,
      createdBy: body.createdBy ?? "api",
    });
    return result.created ? c.json(result, 201) : c.json(result, 200);
  });

  // 2. Pipeline Run Resources (addressed by globally unique runId)
  router.openapi(getPipelineRunDetailRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const detail = await runtime.pipelines.getRunDetail(runId);
    return c.json(detail, 200);
  });

  router.openapi(listPipelineRunActionsRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const { afterSeq, ...query } = c.req.valid("query");
    const actions = await runtime.pipelines.listRunActions(runId, {
      ...query,
      ...(afterSeq !== undefined ? { afterSequence: afterSeq } : {}),
    });
    return c.json({ runId, actions }, 200);
  });

  router.openapi(approvePipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.approveRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(respondPipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.respondToRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(revisePipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.reviseRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(rejectPipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.rejectRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(retryPipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.retryRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(finishPipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.finishRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(retryPipelineCleanupsRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const result = await runtime.pipelines.retryCleanups(runId);
    return c.json(result, 200);
  });

  router.openapi(cancelPipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const run = await runtime.pipelines.cancelRun(runId, c.req.valid("json"));
    return c.json({ run }, 200);
  });

  router.openapi(signalPipelineRunRoute, async (c) => {
    const { runId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForPipelineRun(runId);
    const result = await runtime.pipelines.signalRun(runId);
    return c.json(result, 200);
  });

  // 3. Pipeline Node Run Resources (addressed by globally unique nodeRunId)
  router.openapi(listPipelineNodeLogsRoute, async (c) => {
    const { nodeRunId } = c.req.valid("param");
    const runtime = await deps.projects.runtimeForNodeRun(nodeRunId);
    const { afterSeq, ...query } = c.req.valid("query");
    const logs = await runtime.pipelines.listNodeRunLogs(nodeRunId, {
      ...query,
      ...(afterSeq !== undefined ? { afterSequence: afterSeq } : {}),
    });
    return c.json({ nodeRunId, logs }, 200);
  });

  return router;
}
