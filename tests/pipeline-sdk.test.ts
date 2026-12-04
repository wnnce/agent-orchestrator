import { afterEach, describe, expect, it } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { z } from "zod";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import {
  PipelineValidationError,
  compilePipelineBlueprint,
  defineHandler,
  definePipeline,
  node,
} from "../src/features/pipelines/index.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { ACPMcpBridge } from "../src/agents/acp/mcp-bridge.ts";
import { piToolsFor } from "../src/agents/pi/tools.ts";
import {
  FAKE_CAPABILITIES,
  type AgentRuntime,
  type ApprovalDecision,
  type RuntimeContext,
  type RuntimeSession,
  type RuntimeTurn,
  type SessionTools,
  type ToolCallResult,
} from "../src/agents/runtime.ts";
import type { PipelineOrigin, TaskOrigin } from "../src/domain/origin.ts";
import { toJsonSchema } from "../src/core/tools/index.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { testEventBus } from "./helpers/events.ts";
import type { TurnInput } from "../src/domain/turn.ts";

const tempDirs: string[] = [];
const SDK_PATH = path.resolve(import.meta.dir, "../src/sdk/index.ts");

async function makeTempDir(prefix: string): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

async function createTempGitRepo(rootDir: string): Promise<string> {
  const repoDir = path.join(rootDir, "origin-repo");
  await mkdir(repoDir, { recursive: true });
  const runGit = (...args: string[]) => {
    const proc = Bun.spawnSync(["git", ...args], { cwd: repoDir, stdout: "pipe", stderr: "pipe" });
    if (proc.exitCode !== 0) {
      throw new Error(`git ${args.join(" ")} failed: ${proc.stderr.toString()}`);
    }
  };
  runGit("init", "-b", "main");
  runGit("config", "user.email", "pipeline-sdk-test@example.com");
  runGit("config", "user.name", "Pipeline SDK Test");
  await writeFile(path.join(repoDir, "README.md"), "# SDK Test Repo\n", "utf8");
  runGit("add", "README.md");
  runGit("commit", "-m", "initial commit");
  return repoDir;
}

async function waitFor<T>(
  check: () => Promise<T | undefined | false> | T | undefined | false,
  timeoutMs = 5_000,
  intervalMs = 20,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await check();
    if (res) return res;
    await Bun.sleep(intervalMs);
  }
  throw new Error(`waitFor timed out after ${timeoutMs}ms`);
}

class InspectableScriptedRuntime implements AgentRuntime {
  readonly name = "fake";
  readonly type = "fake";
  readonly capabilities = FAKE_CAPABILITIES;

  readonly seenContexts: RuntimeContext[] = [];
  readonly seenPrompts: string[] = [];

  private readonly handlers: Array<
    (args: {
      input: string;
      context: RuntimeContext;
      callAction: (name: string, params: Record<string, unknown>) => Promise<ToolCallResult>;
    }) => Promise<string | void> | string | void
  > = [];

  enqueue(
    handler: (args: {
      input: string;
      context: RuntimeContext;
      callAction: (name: string, params: Record<string, unknown>) => Promise<ToolCallResult>;
    }) => Promise<string | void> | string | void,
  ): void {
    this.handlers.push(handler);
  }

  async startSession(context: RuntimeContext): Promise<RuntimeSession> {
    this.seenContexts.push(context);
    return { id: `rt_${crypto.randomUUID()}`, workspacePath: context.workspacePath };
  }
  async resumeSession(context: RuntimeContext, id: string): Promise<RuntimeSession> {
    this.seenContexts.push(context);
    return { id, workspacePath: context.workspacePath };
  }
  async startTurn(
    context: RuntimeContext,
    sessionId: string,
    turnId: string,
    turnInput: TurnInput,
  ): Promise<RuntimeTurn> {
    const input = turnInput.text;
    this.seenPrompts.push(input);
    const runtimeTurnId = `turn_${crypto.randomUUID()}`;
    const handler = this.handlers.shift();
    queueMicrotask(async () => {
      try {
        await context.onEvent({
          type: "turn.started",
          sessionId,
          turnId,
          payload: { runtimeTurnId },
        });
        let outputText = "ok";
        if (handler) {
          const maybe = await handler({
            input,
            context,
            callAction: async (name, params) => {
              if (!context.tools) throw new Error("the session has no tools");
              return context.tools.call(name, params);
            },
          });
          if (typeof maybe === "string") outputText = maybe;
        }
        await context.onEvent({
          type: "agent.message.completed",
          sessionId,
          turnId,
          payload: { text: outputText },
        });
        await context.onEvent({
          type: "turn.completed",
          sessionId,
          turnId,
          payload: { runtimeTurnId },
        });
      } catch (err) {
        await context.onEvent({
          type: "turn.failed",
          sessionId,
          turnId,
          payload: { runtimeTurnId, error: err instanceof Error ? err.message : String(err) },
        });
      }
    });
    return { id: runtimeTurnId };
  }
  async steerTurn(): Promise<void> {}
  async interruptTurn(): Promise<void> {}
  async compactSession(): Promise<void> {}
  async respondToApproval(
    _ctx: RuntimeContext,
    _req: string,
    _d: ApprovalDecision,
  ): Promise<void> {}
  async releaseSession(): Promise<void> {}
  async stop(): Promise<void> {}
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop()!;
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  }
});

describe("Typed Pipeline SDK (`definePipeline`, `defineHandler`, `node.*`)", () => {
  it("supports inline and external `node.code`, and rejects mixing `handler` with `input` or `run`", () => {
    const ext = defineHandler({
      input: z.object({ prNumber: z.number().int().positive() }),
      async run(ctx) {
        return { action: "next", summary: `PR #${ctx.data.prNumber}`, content: "ok" };
      },
    });

    const inlineNode = node.code({
      id: "inline",
      name: "Inline",
      input: z.object({ tag: z.string() }),
      async run(ctx) {
        return { action: "next", summary: ctx.data.tag, content: "ok" };
      },
    });
    const externalNode = node.code({ id: "external", name: "External", handler: ext });

    expect(inlineNode.executor).toBe("ts");
    expect(externalNode.executor).toBe("ts");
    expect(externalNode.input).toBe(ext.input);

    expect(() =>
      // Runtime guard against JS callers mixing handler + input
      (node.code as unknown as (cfg: Record<string, unknown>) => unknown)({
        id: "bad1",
        name: "Bad 1",
        handler: ext,
        input: z.object({ other: z.string() }),
      }),
    ).toThrow(PipelineValidationError);

    expect(() =>
      (node.code as unknown as (cfg: Record<string, unknown>) => unknown)({
        id: "bad2",
        name: "Bad 2",
        handler: ext,
        run: async () => ({ action: "next", summary: "x", content: "y" }),
      }),
    ).toThrow(PipelineValidationError);
  });

  it("statically validates `{{ data.xxx }}` prompt refs against declared node `input` at load time", async () => {
    const projectDir = await makeTempDir("ao-pipe-static-");

    // 1. Valid refs (declared field + fallback default for undeclared)
    const valid = definePipeline({
      id: "valid",
      name: "Valid",
      nodes: [
        node.agent({
          id: "design",
          name: "Design",
          input: z.object({ repo: z.string(), issueNumber: z.number() }),
          prompt: "Repo: {{ data.repo }} #{{ data.issueNumber }} ({{ data.optionalNote | none }})",
        }),
      ],
    });
    const compiled = await compilePipelineBlueprint(valid, {
      projectId: "p1",
      projectDir,
      filePath: path.join(projectDir, "pipelines", "valid.ts"),
    });
    expect(compiled.nodes[0]?.inputJsonSchema).toBeDefined();

    // 2. Undeclared data field without default -> fails fast!
    const missingField = definePipeline({
      id: "missing-field",
      name: "Missing Field",
      nodes: [
        node.agent({
          id: "design",
          name: "Design",
          input: z.object({ repo: z.string() }),
          prompt: "Issue: {{ data.issueNumber }}",
        }),
      ],
    });
    await expect(
      compilePipelineBlueprint(missingField, {
        projectId: "p1",
        projectDir,
        filePath: path.join(projectDir, "pipelines", "missing-field.ts"),
      }),
    ).rejects.toThrow("undeclared data fields");

    // 3. No input schema declared at all, yet prompt references {{ data.repo }} -> fails fast!
    const noSchema = definePipeline({
      id: "no-schema",
      name: "No Schema",
      nodes: [
        node.agent({
          id: "design",
          name: "Design",
          prompt: "Repo: {{ data.repo }}",
        }),
      ],
    });
    await expect(
      compilePipelineBlueprint(noSchema, {
        projectId: "p1",
        projectDir,
        filePath: path.join(projectDir, "pipelines", "no-schema.ts"),
      }),
    ).rejects.toThrow("undeclared data fields");
  });

  it("rejects fields definePipeline does not take, such as the removed notifyOn", async () => {
    const projectDir = await makeTempDir("ao-pipe-fields-");
    const stale = {
      ...definePipeline({
        id: "stale",
        name: "Stale",
        nodes: [node.agent({ id: "design", name: "Design", prompt: "Design it" })],
      }),
      notifyOn: ["failed"],
    };
    await expect(
      compilePipelineBlueprint(stale, {
        projectId: "p1",
        projectDir,
        filePath: path.join(projectDir, "pipelines", "stale.ts"),
      }),
    ).rejects.toThrow('Pipeline "stale" has unknown fields: notifyOn');
  });

  it("keeps topologyHash stable when only a node's `input` schema changes", async () => {
    const projectDir = await makeTempDir("ao-pipe-hash-");
    const opts = {
      projectId: "p1",
      projectDir,
      filePath: path.join(projectDir, "pipelines", "ver.ts"),
    };

    const v1 = await compilePipelineBlueprint(
      definePipeline({
        id: "ver",
        name: "Ver",
        nodes: [
          node.agent({ id: "a", name: "A", prompt: "hi", input: z.object({ issue: z.number() }) }),
        ],
      }),
      opts,
    );
    const v2 = await compilePipelineBlueprint(
      definePipeline({
        id: "ver",
        name: "Ver",
        nodes: [
          node.agent({
            id: "a",
            name: "A",
            prompt: "hi",
            input: z.object({ issue: z.number(), repo: z.string() }),
          }),
        ],
      }),
      opts,
    );
    expect(v1.topologyHash).toBe(v2.topologyHash);
  });

  it("enforces dynamic per-session `pipeline_next` schemas, `{{ data.xxx }}` rendering, free `metadata`, and rework data inheritance end-to-end", async () => {
    const rootDir = await makeTempDir("ao-pipe-sdk-e2e-");
    const repoDir = await createTempGitRepo(rootDir);
    const projectDir = path.join(rootDir, "project");
    const dataDir = path.join(rootDir, "data");
    const artifactDir = path.join(rootDir, "artifacts");
    const observedFile = path.join(rootDir, "observed.json");

    await mkdir(path.join(projectDir, "pipelines"), { recursive: true });
    await writeFile(
      path.join(projectDir, "pipelines", "typed-flow.ts"),
      `import { readFile, writeFile } from "node:fs/promises";
import { defineHandler, definePipeline, node, z } from ${JSON.stringify(SDK_PATH)};

const observedFile = ${JSON.stringify(observedFile)};

const watchPr = defineHandler({
  input: z.object({
    prNumber: z.number().int().positive(),
    branch: z.string().min(1),
  }),
  async run(ctx) {
    const log = JSON.parse(await readFile(observedFile, "utf8").catch(() => "[]"));
    log.push({
      node: ctx.node.id,
      attempt: ctx.node.attempt,
      data: ctx.data,
      metadata: ctx.metadata,
      rework: ctx.rework ?? null,
    });
    await writeFile(observedFile, JSON.stringify(log), "utf8");

    if (ctx.node.attempt === 1) {
      return {
        action: "prev",
        targetNodeId: "implement",
        reason: "Needs lint fix",
        feedback: "Fix formatting on PR #" + ctx.data.prNumber,
        metadata: { reviewRound: 1 },
      };
    }

    return {
      action: "next",
      summary: "Merged PR #" + ctx.data.prNumber,
      content: "Branch " + ctx.data.branch + " merged.",
      metadata: { merged: true },
    };
  },
});

export default definePipeline({
  id: "typed-flow",
  name: "Typed Flow",
  nodes: [
    node.agent({
      id: "design",
      name: "Design",
      input: z.object({
        issueNumber: z.number().int().positive(),
        repo: z.string().default("acme/demo"),
      }),
      prompt: "Design for {{ data.repo }}#{{ data.issueNumber }} (source={{ metadata.source | unknown }})",
    }),
    node.agent({
      id: "implement",
      name: "Implement",
      input: z.object({
        suggestedBranch: z.string().min(1),
      }),
      prompt: "Implement on branch {{ data.suggestedBranch }}",
      allowPrev: true,
      prevTargets: ["design"],
    }),
    node.code({
      id: "untyped_step",
      name: "Untyped Step",
      async run(ctx) {
        const log = JSON.parse(await readFile(observedFile, "utf8").catch(() => "[]"));
        log.push({
          node: ctx.node.id,
          attempt: ctx.node.attempt,
          data: ctx.data,
          metadata: ctx.metadata,
        });
        await writeFile(observedFile, JSON.stringify(log), "utf8");
        return {
          action: "next",
          summary: "Opened PR",
          content: "Created PR #99",
          data: { prNumber: 99, branch: "feat/issue-42" },
          metadata: { prUrl: "https://github.com/acme/demo/pull/99" },
        };
      },
    }),
    node.code({
      id: "watch_pr",
      name: "Watch PR",
      handler: watchPr,
      allowPrev: true,
      prevTargets: ["implement"],
    }),
  ],
});
`,
      "utf8",
    );

    const store = new MemoryStore();
    const logger = new Logger({ level: "error" });

    const project: ProjectConfig = {
      id: "sdk-demo",
      displayName: "SDK Demo",
      description: "SDK Demo",
      routing: {
        projectId: "sdk-demo",
        displayName: "SDK Demo",
        summary: "SDK Demo",
        keywords: [],
      },
      projectDir,
      repository: { url: repoDir, baseBranch: "main" },
      runtime: { type: "fake" },
    };

    const workspaces = new WorkspaceManager(
      path.join(dataDir, "projects"),
      path.join(dataDir, "bases"),
      path.join(dataDir, "secrets"),
      logger,
      path.join(dataDir, "pipelines"),
    );
    await workspaces.syncBase(project);

    const runtime = new InspectableScriptedRuntime();
    const artifacts = new ArtifactStore(artifactDir, store);
    const projectRuntime = new ProjectRuntime({
      eventBus: testEventBus(),
      project,
      store,
      agentRuntime: runtime,
      workspaces,
      artifacts,
      logger,
    });
    await projectRuntime.start();

    try {
      const engine = projectRuntime.pipelines;

      // 1. startRun validates first node's declared `input` schema
      await expect(
        engine.startRun({
          pipelineId: "typed-flow",
          title: "Missing issueNumber",
          data: {},
        }),
      ).rejects.toBeInstanceOf(PipelineValidationError);

      // 2. Each runtime offers pipeline_next with the data the next node declares
      const nodeOwner = (nodeId: string): PipelineOrigin => ({
        kind: "pipeline",
        pipelineId: "typed-flow",
        runId: "run_x",
        nodeId,
        nodeRunId: `pnr_${nodeId}`,
      });
      const sessionToolsAt = (nodeId: string): SessionTools =>
        projectRuntime.agentTools.forSession(`ses_${nodeId}`, "/tmp", nodeOwner(nodeId));

      const designNext = sessionToolsAt("design").specs.find((t) => t.name === "pipeline_next")!;
      const designNextJson = designNext.inputSchema as {
        properties?: Record<string, unknown>;
        required?: string[];
      };
      expect(designNextJson.required).toContain("data");
      expect(designNextJson.properties?.data).toMatchObject({
        type: "object",
        required: ["suggestedBranch"],
      });
      expect(toJsonSchema(engine.pipelineNextInput(nodeOwner("design"))!)).toEqual(designNextJson);

      // For `implement` -> next node is `untyped_step` (no input schema) -> `data` is omitted!
      const piImplTools = piToolsFor(sessionToolsAt("implement"));
      const piNextParams = piImplTools.find((t) => t.name === "pipeline_next")!
        .parameters as unknown as {
        properties?: Record<string, unknown>;
        required?: string[];
      };
      expect(piNextParams.properties?.data).toBeUndefined();
      expect(piNextParams.properties?.metadata).toBeDefined();

      // The ACP MCP bridge lists the same per-session schema on tools/list
      const acpBridge = new ACPMcpBridge();
      const designTools = sessionToolsAt("design");
      acpBridge.registerSession("bridge-design", () => designTools);
      const mcpServer = acpBridge.mcpServerForSession("bridge-design", designTools);
      expect(mcpServer && "type" in mcpServer ? mcpServer.type : undefined).toBe("http");
      if (mcpServer && "type" in mcpServer && mcpServer.type === "http") {
        const res = await fetch(mcpServer.url, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            Authorization: mcpServer.headers[0]!.value,
          },
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
        });
        const body = (await res.json()) as {
          result: { tools: Array<{ name: string; inputSchema: { required?: string[] } }> };
        };
        const nextTool = body.result.tools.find((t) => t.name === "pipeline_next");
        expect(nextTool?.inputSchema.required).toContain("data");
      }
      acpBridge.stop();

      // 3. Script the full run:
      //    Turn 1 (design): receives rendered {{ data.repo }}#42 (default applied!) + metadata,
      //    fails first pipeline_next missing `data.suggestedBranch`, then succeeds with valid `data`.
      runtime.enqueue(async ({ input, callAction }) => {
        expect(input).toContain("Design for acme/demo#42 (source=github-webhook)");

        const rejected = await callAction("pipeline_next", {
          summary: "missing data",
          content: "forgot data",
        });
        expect(rejected.ok).toBe(false);

        const accepted = await callAction("pipeline_next", {
          summary: "Design ready",
          content: "Use feat/issue-42",
          data: { suggestedBranch: "feat/issue-42" },
          metadata: { designTag: "v1" },
        });
        expect(accepted.ok).toBe(true);
      });

      //    Turn 2 (implement attempt #1): receives {{ data.suggestedBranch }}, advances to untyped_step
      runtime.enqueue(async ({ input, callAction }) => {
        expect(input).toContain("Implement on branch feat/issue-42");
        const ok = await callAction("pipeline_next", {
          summary: "Implemented v1",
          content: "Code done",
          metadata: { commitSha: "abc123" },
        });
        expect(ok.ok).toBe(true);
      });

      //    Turn 3 (implement attempt #2 after watch_pr prev rework):
      //    watch_pr did NOT pass `suggestedBranch`, yet implement AUTOMATICALLY INHERITED it!
      runtime.enqueue(async ({ input, callAction }) => {
        expect(input).toContain("Implement on branch feat/issue-42");
        expect(input).toContain("Fix formatting on PR #99");
        const ok = await callAction("pipeline_next", {
          summary: "Implemented v2",
          content: "Lint fixed",
          metadata: { commitSha: "def456" },
        });
        expect(ok.ok).toBe(true);
      });

      const started = await engine.startRun({
        pipelineId: "typed-flow",
        title: "Issue #42",
        data: { issueNumber: 42 },
        metadata: { source: "github-webhook" },
      });
      expect(started.created).toBe(true);
      expect(started.run.data).toEqual({ issueNumber: 42, repo: "acme/demo" });
      expect(started.run.metadata).toEqual({ source: "github-webhook" });

      const completed = await waitFor(async () => {
        const r = await store.pipelines.getRun(started.run.runId);
        return r?.status === "completed" ? r : undefined;
      });
      expect(completed.currentNodeId).toBe("watch_pr");

      const observed = JSON.parse(await Bun.file(observedFile).text()) as Array<{
        node: string;
        attempt: number;
        data: Record<string, unknown>;
        metadata: Record<string, unknown>;
      }>;
      // untyped_step declared NO input -> its ctx.data MUST be strictly {} while metadata passes through!
      const untyped1 = observed.find((e) => e.node === "untyped_step" && e.attempt === 1)!;
      expect(untyped1.data).toEqual({});
      expect(untyped1.metadata).toMatchObject({ source: "github-webhook", commitSha: "abc123" });

      // watch_pr declared input { prNumber, branch } -> received strongly-typed data + merged metadata!
      const watch1 = observed.find((e) => e.node === "watch_pr" && e.attempt === 1)!;
      expect(watch1.data).toEqual({ prNumber: 99, branch: "feat/issue-42" });
      expect(watch1.metadata).toMatchObject({
        source: "github-webhook",
        prUrl: "https://github.com/acme/demo/pull/99",
      });
    } finally {
      await projectRuntime.stop();
    }
  });

  it("exposes the pipeline dispatch and run query tools to conversation/task scopes with schema validation, idempotency and project scoping", async () => {
    const rootDir = await makeTempDir("ao-pipe-dispatch-action-");
    const repoDir = await createTempGitRepo(rootDir);
    const projectDir = path.join(rootDir, "project");
    const dataDir = path.join(rootDir, "data");
    const artifactDir = path.join(rootDir, "artifacts");

    await mkdir(path.join(projectDir, "pipelines"), { recursive: true });
    await writeFile(
      path.join(projectDir, "pipelines", "release.ts"),
      `import { definePipeline, node, z } from ${JSON.stringify(SDK_PATH)};
export default definePipeline({
  id: "release",
  name: "Release Flow",
  description: "Human-gated release pipeline",
  nodes: [
    node.human({
      id: "approve",
      name: "Approve",
      input: z.object({
        version: z.string().min(1).describe("Release semver"),
        dryRun: z.boolean().default(false),
      }),
    }),
  ],
});
`,
      "utf8",
    );
    await writeFile(
      path.join(projectDir, "pipelines", "paused.ts"),
      `import { definePipeline, node } from ${JSON.stringify(SDK_PATH)};
export default definePipeline({
  id: "paused",
  name: "Paused Flow",
  enabled: false,
  nodes: [
    node.human({ id: "wait", name: "Wait" }),
  ],
});
`,
      "utf8",
    );

    const store = new MemoryStore();
    const logger = new Logger({ level: "error" });

    const project: ProjectConfig = {
      id: "dispatch-demo",
      displayName: "Dispatch Demo",
      description: "Dispatch Demo",
      routing: {
        projectId: "dispatch-demo",
        displayName: "Dispatch Demo",
        summary: "Dispatch Demo",
        keywords: [],
      },
      projectDir,
      repository: { url: repoDir, baseBranch: "main" },
      runtime: { type: "fake" },
    };

    const workspaces = new WorkspaceManager(
      path.join(dataDir, "projects"),
      path.join(dataDir, "bases"),
      path.join(dataDir, "secrets"),
      logger,
      path.join(dataDir, "pipelines"),
    );
    await workspaces.syncBase(project);

    const runtime = new InspectableScriptedRuntime();
    const artifacts = new ArtifactStore(artifactDir, store);
    const projectRuntime = new ProjectRuntime({
      eventBus: testEventBus(),
      project,
      store,
      agentRuntime: runtime,
      workspaces,
      artifacts,
      logger,
    });
    await projectRuntime.start();

    try {
      const chat: SessionTools = projectRuntime.agentTools.forSession(
        "ses_chat_1",
        repoDir,
        undefined,
      );
      type Listed = {
        pipelines: Array<{ id: string; entryInputSchema?: { required?: string[] } }>;
      };
      type Dispatched = { created: boolean; runId: string; status: string; currentNodeId: string };

      // 1. list_project_pipelines hides disabled by default and exposes entryInputSchema
      const listEnabled = await chat.call("list_project_pipelines", {});
      expect(listEnabled.ok).toBe(true);
      const enabled = listEnabled.data as Listed;
      expect(enabled.pipelines.map((p) => p.id)).toEqual(["release"]);
      expect(enabled.pipelines[0]?.entryInputSchema?.required).toContain("version");

      const listAll = await chat.call("list_project_pipelines", { includeDisabled: true });
      expect(listAll.ok).toBe(true);
      expect((listAll.data as Listed).pipelines.map((p) => p.id).sort()).toEqual([
        "paused",
        "release",
      ]);

      // 2. dispatch_pipeline_run fails with clear validation error when entry `data` is missing
      const invalidDispatch = await chat.call("dispatch_pipeline_run", {
        pipelineId: "release",
        title: "Bad Release",
        data: {},
      });
      expect(invalidDispatch.ok).toBe(false);
      expect(invalidDispatch.error).toContain("version");

      // 3. Valid dispatch creates run, applies defaults, stores metadata, and sets createdBy
      const first = await chat.call("dispatch_pipeline_run", {
        pipelineId: "release",
        title: "Release v1.2.0",
        externalKey: "rel:1.2.0",
        data: { version: "1.2.0" },
        metadata: { requestedBy: "alice" },
      });
      expect(first.ok).toBe(true);
      const firstRun = first.data as Dispatched;
      expect(firstRun.created).toBe(true);
      expect(firstRun.status).toBe("waiting_human");
      expect(firstRun.currentNodeId).toBe("approve");

      const storedRun = await store.pipelines.getRun(firstRun.runId);
      expect(storedRun?.data).toEqual({ version: "1.2.0", dryRun: false });
      expect(storedRun?.metadata).toEqual({ requestedBy: "alice" });
      expect(storedRun?.createdBy).toBe("session:ses_chat_1");

      // 4. Duplicate externalKey returns existing run idempotently
      const dup = await chat.call("dispatch_pipeline_run", {
        pipelineId: "release",
        title: "Release v1.2.0 dup",
        externalKey: "rel:1.2.0",
        data: { version: "1.2.0" },
      });
      expect(dup.ok).toBe(true);
      expect(dup.data).toMatchObject({ created: false, runId: firstRun.runId });

      // 5. A task's session also starts runs; the run is created by that session
      const nightly: TaskOrigin = {
        kind: "task",
        taskId: "nightly",
        taskKey: "dispatch-demo:nightly",
        executionId: "exec_1",
      };
      const taskSession: SessionTools = projectRuntime.agentTools.forSession(
        "ses_task_1",
        repoDir,
        nightly,
      );
      const fromTask = await taskSession.call("dispatch_pipeline_run", {
        pipelineId: "release",
        title: "Nightly Release",
        data: { version: "1.2.1-nightly", dryRun: true },
      });
      expect(fromTask.ok).toBe(true);
      const taskRun = await store.pipelines.getRun((fromTask.data as Dispatched).runId);
      expect(taskRun?.createdBy).toBe("session:ses_task_1");

      // 6. list_pipeline_runs lists the project's runs newest first, filtered or by externalKey
      type Listing = { runs: Array<{ runId: string; status: string }> };
      const all = await chat.call("list_pipeline_runs", {});
      expect((all.data as Listing).runs.map((r) => r.runId)).toEqual([
        taskRun!.runId,
        firstRun.runId,
      ]);
      const limited = await chat.call("list_pipeline_runs", { limit: 1 });
      expect((limited.data as Listing).runs.map((r) => r.runId)).toEqual([taskRun!.runId]);
      const byKey = await chat.call("list_pipeline_runs", {
        pipelineId: "release",
        externalKey: "rel:1.2.0",
      });
      expect((byKey.data as Listing).runs).toEqual([
        expect.objectContaining({
          runId: firstRun.runId,
          status: "waiting_human",
          externalKey: "rel:1.2.0",
        }),
      ]);
      const keyWithoutPipeline = await chat.call("list_pipeline_runs", {
        externalKey: "rel:1.2.0",
      });
      expect(keyWithoutPipeline.ok).toBe(false);
      expect(keyWithoutPipeline.error).toContain("requires pipelineId");

      // 7. get_pipeline_run shows where a run is and how it got there
      // Approving the last node ends the flow; the run completes once it has settled
      await projectRuntime.pipelines.approveRun(firstRun.runId, { humanNote: "ship it" });
      await waitFor(async () => {
        const r = await store.pipelines.getRun(firstRun.runId);
        return r?.status === "completed" ? r : undefined;
      });
      const completed = await chat.call("list_pipeline_runs", { status: "completed" });
      expect((completed.data as Listing).runs.map((r) => r.runId)).toEqual([firstRun.runId]);
      const detail = await chat.call("get_pipeline_run", { runId: firstRun.runId });
      expect(detail.ok).toBe(true);
      expect(detail.data).toMatchObject({
        runId: firstRun.runId,
        status: "completed",
        currentNodeId: "approve",
        outcome: expect.objectContaining({ kind: "completed", action: "human_approve" }),
        cleanups: [],
        nodeOutputs: [expect.objectContaining({ nodeId: "approve", action: "human_approve" })],
        history: expect.arrayContaining([
          expect.objectContaining({ fromNodeId: "approve", action: "human_approve" }),
        ]),
      });

      // 8. A run is only visible to its own project
      const missing = await chat.call("get_pipeline_run", { runId: "prun_missing" });
      expect(missing.ok).toBe(false);
      expect(missing.error).toContain("not found");
      const foreignRunId = "prun_foreign";
      const {
        id: _id,
        attempt: _attempt,
        sequence: _sequence,
        ...nodeRun
      } = (await store.pipelines.listNodeRuns(taskRun!.runId))[0]!;
      await store.pipelines.createRun(
        { ...taskRun!, runId: foreignRunId, projectId: "other", externalKey: undefined },
        { ...nodeRun, runId: foreignRunId, nodeRunId: "pnr_foreign", projectId: "other" },
      );
      const foreign = await chat.call("get_pipeline_run", { runId: foreignRunId });
      expect(foreign.ok).toBe(false);
      expect(foreign.error).toContain("not found");
      const stillOwn = await chat.call("list_pipeline_runs", {});
      expect((stillOwn.data as Listing).runs.map((r) => r.runId)).not.toContain(foreignRunId);
    } finally {
      await projectRuntime.stop();
    }
  });
});
