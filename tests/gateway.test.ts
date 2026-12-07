import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import { mkdir, mkdtemp, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createGateway } from "./helpers/gateway.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectManager } from "../src/application/project/manager.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import type { OrchestratorConfig } from "../src/platform/config/config.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { testConfig } from "./helpers/config.ts";

const sampleProject: ProjectConfig = {
  id: "test-proj",
  projectDir: EMPTY_PROJECT_DIR,
  displayName: "Test Project",
  description: "Test Project Description",
  routing: { keywords: ["test", "sample"] },
  runtime: {
    type: "fake",
  },
};

function createTestGateway(customConfig?: OrchestratorConfig, project = sampleProject) {
  const config = testConfig({
    server: { port: 7070, host: "127.0.0.1" },
    storage: {
      dataDir: "/tmp/gateway-test-data",
      artifactDir: "/tmp/gateway-test-artifacts",
      projectsDir: "/tmp/gateway-test-projects",
    },
    auth: { allowUnauthenticated: true },
    router: { model: "gpt-4o", baseUrl: "http://localhost:8317/v1" },
    logging: { level: "info" },
    channels: { feishu: { enabled: false } },
    ...customConfig,
  });
  const store = new MemoryStore();
  const logger = new Logger();
  const projectManager = new ProjectManager([project], store, config, logger);
  const gateway = createGateway(config, store, projectManager, logger);
  return { gateway, projectManager, store };
}

describe("Gateway with Hono", () => {
  it("responds to /healthz and /readyz", async () => {
    const { gateway } = createTestGateway();
    const resHealth = await gateway.handle(new Request("http://localhost/healthz"));
    expect(resHealth.status).toBe(200);
    // The version comes from the package's own package.json, which a release build rewrites.
    const { version } = (await Bun.file(path.join(import.meta.dir, "../package.json")).json()) as {
      version: string;
    };
    expect(await resHealth.json()).toEqual({ status: "ok", version });

    const resReady = await gateway.handle(new Request("http://localhost/readyz"));
    expect(resReady.status).toBe(200);
    expect(await resReady.json()).toEqual({ status: "ready" });
  });

  it("lists projects via GET /api/v1/projects", async () => {
    const { gateway } = createTestGateway();
    const res = await gateway.handle(new Request("http://localhost/api/v1/projects"));
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.projects).toHaveLength(1);
    expect(body.projects[0].projectId).toBe("test-proj");
  });

  it("lists a project's listeners and answers 404 for an unknown project", async () => {
    const { gateway, projectManager } = createTestGateway();
    await projectManager.start();
    try {
      const res = await gateway.handle(
        new Request("http://localhost/api/v1/projects/test-proj/listeners"),
      );
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ projectId: "test-proj", listeners: [] });
      const unknown = await gateway.handle(
        new Request("http://localhost/api/v1/projects/nope/listeners"),
      );
      expect(unknown.status).toBe(404);
    } finally {
      await projectManager.stop();
    }
  });

  it("reloads all four project module kinds through the authenticated API", async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), "ao-reload-api-"));
    const { gateway, projectManager } = createTestGateway(
      {
        auth: { allowUnauthenticated: false, token: "reload-test-token" },
        storage: { dataDir: path.join(projectDir, "data") },
      },
      { ...sampleProject, projectDir },
    );
    const base = "/api/v1/projects/test-proj";
    const headers = { authorization: "Bearer reload-test-token" };
    const reload = (kind: string, prefix = base) =>
      gateway.app.request(`${prefix}/reload/${kind}`, { method: "POST", headers });
    const get = (kind: string) => gateway.app.request(`${base}/${kind}`, { headers });
    const sdk = JSON.stringify(path.resolve(import.meta.dir, "../src/sdk/index.ts"));
    const files = {
      tasks: ["daily.md", '---\nname: Daily\ncron: "0 9 * * *"\n---\nCheck updates.'],
      hooks: [
        "ping.ts",
        `import { defineHook } from ${sdk};
        export default defineHook({ name: "Ping", handle: () => new Response("pong") });`,
      ],
      listeners: [
        "watch.ts",
        `import { defineListener } from ${sdk};
        export default defineListener({ name: "Watch", on: "turn.finished", handle() {} });`,
      ],
      pipelines: [
        "review.ts",
        `import { definePipeline, node } from ${sdk};
        export default definePipeline({ name: "Review", nodes: [node.human({ id: "check", name: "Check" })] });`,
      ],
    } as const;
    try {
      await projectManager.start();
      const unauthorized = await gateway.app.request(`${base}/reload/hooks`, { method: "POST" });
      expect(unauthorized.status).toBe(401);
      const invalid = await reload("tools");
      expect(invalid.status).toBe(400);
      expect(await invalid.json()).toMatchObject({ error: "validation_error" });
      for (const id of ["missing", "_global_"]) {
        const unknown = await reload("tasks", `/api/v1/projects/${id}`);
        expect(unknown.status).toBe(404);
        expect(await unknown.json()).toMatchObject({ error: "project_not_found" });
      }

      for (const [kind, [file, body]] of Object.entries(files)) {
        const dir = path.join(projectDir, kind);
        await mkdir(dir);
        await writeFile(path.join(dir, file), body);
        expect(await (await get(kind)).json()).toMatchObject({ [kind]: [] });

        const response = await reload(kind);
        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ projectId: "test-proj", kind, loadedCount: 1 });
        const listed = await get(kind);
        expect(listed.status).toBe(200);
        expect(await listed.json()).toMatchObject({ [kind]: [expect.any(Object)] });
      }

      const hooksDir = path.join(projectDir, "hooks");
      await rename(hooksDir, path.join(projectDir, "previous-hooks"));
      await writeFile(hooksDir, "a file cannot be scanned as a directory");
      const failed = await reload("hooks");
      expect(failed.status).toBe(500);
      expect(await failed.json()).toMatchObject({ error: "internal_error" });
      expect(await (await get("hooks")).json()).toMatchObject({ hooks: [{ id: "ping" }] });
      expect(await (await gateway.app.request("/hooks/test-proj/ping")).text()).toBe("pong");

      await rm(hooksDir);
      expect(await (await reload("hooks")).json()).toMatchObject({ loadedCount: 0 });
      expect((await gateway.app.request("/hooks/test-proj/ping")).status).toBe(404);
    } finally {
      await projectManager.stop();
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it("starts scheduling pipelines after reloading a directory that failed at startup", async () => {
    const projectDir = await mkdtemp(path.join(os.tmpdir(), "ao-reload-recovery-"));
    const { gateway, projectManager } = createTestGateway(
      { storage: { dataDir: path.join(projectDir, "data") } },
      { ...sampleProject, projectDir },
    );
    const pipelines = path.join(projectDir, "pipelines");
    const base = "/api/v1/projects/test-proj";
    try {
      await writeFile(pipelines, "unreadable as a directory");
      await projectManager.start();
      await rm(pipelines);
      await mkdir(pipelines);
      const sdk = JSON.stringify(path.resolve(import.meta.dir, "../src/sdk/index.ts"));
      await writeFile(
        path.join(pipelines, "review.ts"),
        `
        import { definePipeline, node } from ${sdk};
        export default definePipeline({
          name: "Review",
          nodes: [node.human({ id: "review", name: "Review" })],
        });
      `,
      );

      const response = await gateway.app.request(`${base}/reload/pipelines`, { method: "POST" });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ loadedCount: 1 });

      const engine = projectManager.get("test-proj").pipelines;
      const { run } = await engine.startRun({ pipelineId: "review", title: "After reload" });
      for (let i = 0; i < 100 && (await engine.getRun(run.runId)).status === "queued"; i++) {
        await Bun.sleep(5);
      }
      expect((await engine.getRun(run.runId)).status).toBe("waiting_human");
    } finally {
      await projectManager.stop();
      await rm(projectDir, { recursive: true, force: true });
    }
  });

  it("enforces authentication when configured", async () => {
    const { gateway } = createTestGateway({
      auth: { allowUnauthenticated: false, token: "super-secret-token" },
    });

    // Unauthenticated request should be rejected
    const unauthRes = await gateway.handle(new Request("http://localhost/api/v1/projects"));
    expect(unauthRes.status).toBe(401);
    expect(await unauthRes.json()).toEqual({
      error: "unauthorized",
      message: "Missing or invalid Bearer API token",
    });

    // Authenticated request should succeed
    const authRes = await gateway.handle(
      new Request("http://localhost/api/v1/projects", {
        headers: { authorization: "Bearer super-secret-token" },
      }),
    );
    expect(authRes.status).toBe(200);
  });

  it("creates session, executes turns, and retrieves session & events", async () => {
    const { gateway, projectManager } = createTestGateway();
    await projectManager.start();

    try {
      // Create session
      const createRes = await gateway.handle(
        new Request("http://localhost/api/v1/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            projectId: "test-proj",
            query: "Hello from Hono gateway test!",
          }),
        }),
      );
      expect(createRes.status).toBe(201);
      const createBody = (await createRes.json()) as any;
      const sessionId = createBody.session.sessionId;
      expect(sessionId).toBeDefined();
      expect(createBody.routedProject).toBe("test-proj");

      // Retrieve session details
      const getSessionRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}`),
      );
      expect(getSessionRes.status).toBe(200);
      const sessionBody = (await getSessionRes.json()) as any;
      expect(sessionBody.session.sessionId).toBe(sessionId);

      // Post another turn
      const turnRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}/turns`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: "Second turn input" }),
        }),
      );
      expect(turnRes.status).toBe(202);

      // Check events as JSON
      const eventsRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}/events`),
      );
      expect(eventsRes.status).toBe(200);
      const eventsBody = (await eventsRes.json()) as any;
      expect(Array.isArray(eventsBody.events)).toBe(true);
      expect(eventsBody.events.length).toBeGreaterThan(0);

      // Rename session via PATCH
      const patchRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}`, {
          method: "PATCH",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ title: "修改后的标题" }),
        }),
      );
      expect(patchRes.status).toBe(200);
      const patchBody = (await patchRes.json()) as any;
      expect(patchBody.title).toBe("修改后的标题");

      // Verify title updated
      const getRenamedRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}`),
      );
      const renamedBody = (await getRenamedRes.json()) as any;
      expect(renamedBody.session.title).toBe("修改后的标题");

      // Create session with explicit title directly
      const explicitTitleRes = await gateway.handle(
        new Request("http://localhost/api/v1/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            projectId: "test-proj",
            title: "Explicit Title On Creation",
            query: "Do something with title",
          }),
        }),
      );
      expect(explicitTitleRes.status).toBe(201);
      const explicitTitleBody = (await explicitTitleRes.json()) as any;
      expect(explicitTitleBody.session.title).toBe("Explicit Title On Creation");

      // Check GET /api/v1/sessions hides scheduled-task sessions but lists dispatched ones
      const projectRuntime = projectManager.get("test-proj");
      const taskSession = await projectRuntime.sessions.create({
        source: "task",
        metadata: { taskKey: "test-proj:cron-test" },
      });
      const dispatchedSession = await projectRuntime.sessions.create({
        source: "dispatch",
        metadata: { sourceSessionId: sessionId, dispatch: { taskKey: "spoofed" } },
      });
      const listSessionsRes = await gateway.handle(
        new Request("http://localhost/api/v1/sessions?projectId=test-proj"),
      );
      expect(listSessionsRes.status).toBe(200);
      const listSessionsBody = (await listSessionsRes.json()) as any;
      const returnedIds = listSessionsBody.sessions.map((s: any) => s.sessionId);
      expect(returnedIds).toContain(sessionId);
      expect(returnedIds).toContain(explicitTitleBody.session.sessionId);
      expect(returnedIds).not.toContain(taskSession.sessionId);
      expect(returnedIds).toContain(dispatchedSession.sessionId);

      // Delete session
      const deleteRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}`, { method: "DELETE" }),
      );
      expect(deleteRes.status).toBe(200);
      const deleteBody = (await deleteRes.json()) as any;
      expect(deleteBody.status).toBe("deleted");
      expect(deleteBody.sessionId).toBe(sessionId);

      // Session should now return 404
      const getDeletedRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${sessionId}`),
      );
      expect(getDeletedRes.status).toBe(404);
    } finally {
      await projectManager.stop();
    }
  });

  it("returns 404 for non-existent session or route", async () => {
    const { gateway } = createTestGateway();
    const notFoundRes = await gateway.handle(
      new Request("http://localhost/api/v1/sessions/ses_non_existent"),
    );
    expect(notFoundRes.status).toBe(404);

    const unknownRes = await gateway.handle(
      new Request("http://localhost/unknown_route", { method: "POST" }),
    );
    expect(unknownRes.status).toBe(404);
  });

  it("streams events via text/event-stream using SessionStream", async () => {
    const { gateway, projectManager } = createTestGateway();
    await projectManager.start();

    try {
      const createRes = await gateway.handle(
        new Request("http://localhost/api/v1/sessions", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ projectId: "test-proj", query: "Initial query" }),
        }),
      );
      const { session } = (await createRes.json()) as any;

      const sseRes = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${session.sessionId}/events`, {
          headers: { accept: "text/event-stream" },
        }),
      );
      expect(sseRes.status).toBe(200);
      expect(sseRes.headers.get("content-type")).toContain("text/event-stream");

      const reader = sseRes.body?.getReader();
      expect(reader).toBeDefined();

      const { value } = await reader!.read();
      const text = new TextDecoder().decode(value);
      expect(text).toContain("data:");
      await reader!.cancel();
    } finally {
      await projectManager.stop();
    }
  });

  it("resumes SSE by source and lets an explicit after override the saved cursor", async () => {
    const { gateway, projectManager, store } = createTestGateway();
    await projectManager.start();
    try {
      const session = await projectManager.get("test-proj").sessions.create();
      for (const sequence of [2, 3]) {
        await store.appendEvent({
          id: `source-event-${sequence}`,
          projectId: session.projectId,
          sessionId: session.sessionId,
          sequence,
          type: "agent.message.delta",
          runtime: "fake",
          payload: { text: `message-${sequence}` },
          createdAt: new Date().toISOString(),
          schemaVersion: 1,
        });
      }
      const entity = projectManager.sessionManager.get(session.sessionId)!;
      entity.ack("console", 2);
      entity.ack("feishu", 1);
      const response = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${session.sessionId}/events?source=console`, {
          headers: { accept: "text/event-stream" },
        }),
      );
      const reader = response.body!.getReader();
      try {
        const chunk = new TextDecoder().decode((await reader.read()).value);
        expect(chunk).toContain("id: 3");
        expect(entity.getCursor("console")).toBe(3);
        expect(entity.getCursor("feishu")).toBe(1);
      } finally {
        await reader.cancel();
      }
      const replay = await gateway.handle(
        new Request(
          `http://localhost/api/v1/sessions/${session.sessionId}/events?source=console&after=0`,
          {
            headers: { accept: "text/event-stream" },
          },
        ),
      );
      const replayReader = replay.body!.getReader();
      try {
        const chunk = new TextDecoder().decode((await replayReader.read()).value);
        expect(chunk).toContain("id: 1");
      } finally {
        await replayReader.cancel();
      }
    } finally {
      await projectManager.stop();
    }
  });

  it("releases failed inbound claims so the same message can be retried", async () => {
    const { gateway, projectManager, store } = createTestGateway();
    await projectManager.start();
    try {
      const project = projectManager.get("test-proj");
      const turn = project.turns.submit.bind(project.turns);
      let attempts = 0;
      project.turns.submit = async (sessionId, input) => {
        if (++attempts === 1) throw new Error("temporary admission failure");
        return turn(sessionId, input);
      };
      const request = () =>
        new Request("http://localhost/api/v1/webhooks/test-proj", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            messageId: "retry-message",
            conversationId: "retry-chat",
            input: "test",
          }),
        });
      expect((await gateway.handle(request())).status).toBe(500);
      expect(store.inboundMessages.has("retry-message")).toBe(false);
      const retry = await gateway.handle(request());
      expect(retry.status).toBe(202);
      expect(attempts).toBe(2);
      expect(store.inboundMessages.has("retry-message")).toBe(true);
      const duplicate = await gateway.handle(request());
      expect(duplicate.status).toBe(202);
      expect(((await duplicate.json()) as any).duplicate).toBe(true);
      expect(attempts).toBe(2);
    } finally {
      await projectManager.stop();
    }
  });

  it("refuses manual turns in task sessions from both the session API and webhooks", async () => {
    const { gateway, projectManager } = createTestGateway();
    await projectManager.start();
    try {
      const session = await projectManager.get("test-proj").sessions.create({ source: "task" });
      const viaSessionApi = await gateway.handle(
        new Request(`http://localhost/api/v1/sessions/${session.sessionId}/turns`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: "hi" }),
        }),
      );
      const viaWebhook = await gateway.handle(
        new Request("http://localhost/api/v1/webhooks/test-proj", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ sessionId: session.sessionId, input: "hi" }),
        }),
      );
      for (const response of [viaSessionApi, viaWebhook]) {
        expect(response.status).toBe(403);
        expect(((await response.json()) as { error: string }).error).toBe("task_session_read_only");
      }
    } finally {
      await projectManager.stop();
    }
  });

  it("lists tool executions via GET /api/v1/tool-executions", async () => {
    const { gateway, store } = createTestGateway();

    await store.recordToolExecution({
      executionId: "tex_test_gw_1",
      projectId: "test-proj",
      sessionId: "ses_gw_1",
      ownerKind: "task",
      ownerId: "exec_1",
      toolName: "send_notification",
      parameters: { title: "Test Alert" },
      status: "success",
      result: { sent: 1 },
      durationMs: 42,
    });

    const res = await gateway.handle(
      new Request("http://localhost/api/v1/tool-executions?projectId=test-proj&ownerKind=task"),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as any;
    expect(body.executions).toHaveLength(1);
    expect(body.executions[0].executionId).toBe("tex_test_gw_1");
    expect(body.executions[0].toolName).toBe("send_notification");
    expect(body.executions[0].ownerId).toBe("exec_1");
    expect(body.executions[0].durationMs).toBe(42);
  });
});

async function expectJsonNotFound(res: Response, method: string, route: string): Promise<void> {
  expect(res.status).toBe(404);
  expect(res.headers.get("content-type")).toContain("application/json");
  expect(await res.json()).toEqual({
    error: "not_found",
    message: `No route for ${method} ${route}`,
  });
}

describe("Gateway without a web UI", () => {
  it("answers unknown paths with the API's JSON 404", async () => {
    const { gateway } = createTestGateway({ server: { webDir: "/nonexistent/web/dist" } });
    for (const route of ["/api/v1/nonexistent-endpoint", "/hooks/demo", "/projects/x/sessions"]) {
      await expectJsonNotFound(
        await gateway.handle(new Request(`http://localhost${route}`)),
        "GET",
        route,
      );
    }
  });

  it("serves the API when the configured web directory has no build", async () => {
    const { gateway } = createTestGateway({ server: { webDir: "/nonexistent/web/dist" } });
    expect((await gateway.handle(new Request("http://localhost/healthz"))).status).toBe(200);
    await expectJsonNotFound(await gateway.handle(new Request("http://localhost/")), "GET", "/");
  });
});

describe("Gateway with a web UI", () => {
  let webDir: string;
  beforeAll(async () => {
    webDir = await mkdtemp(path.join(os.tmpdir(), "gateway-web-"));
    await mkdir(path.join(webDir, "assets"));
    await writeFile(path.join(webDir, "index.html"), "<html>studio</html>");
    await writeFile(path.join(webDir, "assets", "app.js"), "console.log('studio')");
  });
  afterAll(async () => {
    await rm(webDir, { recursive: true, force: true });
  });

  it("serves built files and the app shell for client-side routes", async () => {
    const { gateway } = createTestGateway({ server: { webDir } });
    const asset = await gateway.handle(new Request("http://localhost/assets/app.js"));
    expect(asset.status).toBe(200);
    expect(await asset.text()).toBe("console.log('studio')");

    for (const page of ["/", "/projects/test-proj/sessions"]) {
      const res = await gateway.handle(new Request(`http://localhost${page}`));
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toContain("text/html");
      expect(res.headers.get("x-request-id")).toBeTruthy();
      expect(await res.text()).toBe("<html>studio</html>");
    }
  });

  it("keeps the API's JSON 404 for server paths and missing files", async () => {
    const { gateway } = createTestGateway({ server: { webDir } });
    for (const route of ["/api/v1/nonexistent-endpoint", "/hooks/demo", "/assets/missing.js"]) {
      await expectJsonNotFound(
        await gateway.handle(new Request(`http://localhost${route}`)),
        "GET",
        route,
      );
    }
  });
});
