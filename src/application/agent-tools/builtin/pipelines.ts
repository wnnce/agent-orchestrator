import { z } from "zod";
import { PIPELINE_RUN_STATUSES, type PipelineRunRecord } from "../../../domain/pipeline.ts";
import { defineTool, type ToolSite } from "../../../core/tools/types.ts";

const nonEmptyText = z.string().trim().min(1);

const DEFAULT_RUN_LIST_LIMIT = 10;
const RUN_HISTORY_LIMIT = 20;

export const listProjectPipelinesParams = z.object({
  includeDisabled: z
    .boolean()
    .optional()
    .describe("Include disabled pipelines in the result (default: false)"),
});

export const dispatchPipelineRunParams = z.object({
  pipelineId: nonEmptyText.describe(
    "Target pipeline ID in the current project (use list_project_pipelines to discover IDs and entryInputSchema)",
  ),
  title: nonEmptyText.describe("Concise title for the new pipeline run"),
  description: z.string().optional().describe("Optional Markdown description or context"),
  externalKey: nonEmptyText
    .optional()
    .describe(
      "Optional idempotency key (e.g. github:owner/repo#42); matching an existing run returns it without creating a duplicate",
    ),
  externalUrl: nonEmptyText
    .optional()
    .describe("Optional external reference URL (e.g. GitHub Issue or ticket URL)"),
  data: z
    .record(z.string(), z.unknown())
    .optional()
    .describe(
      "Structured entry data matching the pipeline's entryInputSchema (omit when entryInputSchema is absent)",
    ),
  metadata: z
    .record(z.string(), z.unknown())
    .optional()
    .describe("Optional free-form metadata attached to the run"),
});

export const listPipelineRunsParams = z.object({
  pipelineId: nonEmptyText.optional().describe("Only runs of this pipeline"),
  status: z.enum(PIPELINE_RUN_STATUSES).optional().describe("Only runs in this status"),
  externalKey: nonEmptyText
    .optional()
    .describe("The run started with this externalKey; requires pipelineId"),
  limit: z
    .number()
    .int()
    .min(1)
    .max(50)
    .optional()
    .describe(`Maximum number of runs, newest first (default: ${DEFAULT_RUN_LIST_LIMIT})`),
});

export const getPipelineRunParams = z.object({
  runId: nonEmptyText.describe("Run ID from dispatch_pipeline_run or list_pipeline_runs"),
});

/** What an agent needs to know about a run at a glance. */
function runSummary(run: PipelineRunRecord) {
  return {
    runId: run.runId,
    pipelineId: run.pipelineId,
    pipelineVersion: run.pipelineVersion,
    title: run.title,
    status: run.status,
    currentNodeId: run.currentNodeId,
    ...(run.statusSummary !== undefined ? { statusSummary: run.statusSummary } : {}),
    ...(run.externalKey !== undefined ? { externalKey: run.externalKey } : {}),
    ...(run.externalUrl !== undefined ? { externalUrl: run.externalUrl } : {}),
    ...(run.outcome !== undefined ? { outcome: run.outcome } : {}),
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
    ...(run.finishedAt !== undefined ? { finishedAt: run.finishedAt } : {}),
  };
}

/** A pipeline node's agent works within its run; starting other runs is left to people and tasks. */
const outsidePipelines = (site: ToolSite): boolean => site.owner?.kind !== "pipeline";

export const listProjectPipelinesTool = defineTool({
  name: "list_project_pipelines",
  description:
    "List pipelines configured in the current project, including their stages and the entry node's JSON Schema (entryInputSchema) required for dispatch_pipeline_run.",
  input: listProjectPipelinesParams,
  when: outsidePipelines,
  async run(input, ctx) {
    const all = await ctx.pipelines.list();
    const visible = input.includeDisabled ? all : all.filter((p) => p.enabled);
    return {
      projectId: ctx.project.id,
      pipelines: visible.map((p) => ({
        id: p.id,
        name: p.name,
        ...(p.description !== undefined ? { description: p.description } : {}),
        enabled: p.enabled,
        currentVersion: p.currentVersion,
        nodes: p.nodes.map((n) => ({
          id: n.id,
          name: n.name,
          executor: n.executor,
          allowFinish: n.allowFinish,
        })),
        ...(p.entryInputSchema !== undefined ? { entryInputSchema: p.entryInputSchema } : {}),
      })),
    };
  },
});

export const dispatchPipelineRunTool = defineTool({
  name: "dispatch_pipeline_run",
  description:
    "Start a new pipeline run in the current project (idempotent when externalKey is provided). Validate `data` against the pipeline's entryInputSchema from list_project_pipelines.",
  input: dispatchPipelineRunParams,
  when: outsidePipelines,
  async run(input, ctx) {
    const { created, run } = await ctx.pipelines.start({
      pipelineId: input.pipelineId,
      title: input.title,
      ...(input.description !== undefined ? { description: input.description } : {}),
      ...(input.externalKey !== undefined ? { externalKey: input.externalKey } : {}),
      ...(input.externalUrl !== undefined ? { externalUrl: input.externalUrl } : {}),
      ...(input.data !== undefined ? { data: input.data } : {}),
      ...(input.metadata !== undefined ? { metadata: input.metadata } : {}),
    });
    return { created, ...runSummary(run) };
  },
});

export const listPipelineRunsTool = defineTool({
  name: "list_pipeline_runs",
  description:
    "List the current project's pipeline runs, newest first, with each run's status, current node and status summary. Filter by pipelineId and status, or find the run started with an externalKey.",
  input: listPipelineRunsParams,
  when: outsidePipelines,
  async run(input, ctx) {
    if (input.externalKey !== undefined) {
      if (input.pipelineId === undefined) {
        throw new Error(
          "externalKey requires pipelineId: an externalKey is unique within one pipeline",
        );
      }
      const run = await ctx.pipelines.find({
        pipelineId: input.pipelineId,
        externalKey: input.externalKey,
      });
      const matches = run !== null && (input.status === undefined || run.status === input.status);
      return { runs: matches ? [runSummary(run)] : [] };
    }
    const runs = await ctx.pipelines.listRuns({
      pipelineId: input.pipelineId,
      status: input.status,
      limit: input.limit ?? DEFAULT_RUN_LIST_LIMIT,
    });
    return { runs: runs.map(runSummary) };
  },
});

export const getPipelineRunTool = defineTool({
  name: "get_pipeline_run",
  description: `Read one pipeline run of the current project: its status and outcome, each node's latest output summary, rework loop counts, its cleanups, and its latest ${RUN_HISTORY_LIMIT} recorded actions (who moved it, where, and why).`,
  input: getPipelineRunParams,
  when: outsidePipelines,
  async run(input, ctx) {
    const { run, history, cleanups } = await ctx.pipelines.get(input.runId);
    return {
      ...runSummary(run),
      ...(run.branchName !== undefined ? { branchName: run.branchName } : {}),
      loopCounts: run.loopCounts,
      nodeOutputs: Object.values(run.latestNodeOutputs),
      cleanups: cleanups.map((c) => ({
        key: c.key,
        cleanupName: c.cleanupName,
        status: c.status,
        attempts: c.attempts,
        ...(c.lastError !== undefined ? { lastError: c.lastError } : {}),
      })),
      historyCount: history.length,
      history: history.slice(-RUN_HISTORY_LIMIT),
    };
  },
});
