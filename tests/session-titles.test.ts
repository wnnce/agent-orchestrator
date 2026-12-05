import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { HttpClient } from "../src/platform/http/client.ts";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import { mkdtemp, rm } from "node:fs/promises";
import path from "node:path";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { SessionTitleGenerator } from "../src/application/services/titles.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { FakeRuntime } from "../src/agents/runtime.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { testEventBus } from "./helpers/events.ts";

const quiet = new Logger({ sink: () => {} });

describe("SessionTitleGenerator", () => {
  const config = { model: "chat-model", apiKey: "key", baseUrl: "https://llm.example.com/v1/" };

  test("uses the configured chat model and cleans its answer", async () => {
    let calledUrl = "";
    const fetchFn = (async (url: string) => {
      calledUrl = url;
      return Response.json({ choices: [{ message: { content: '"修复登录问题"。' } }] });
    }) as unknown as typeof fetch;
    const generator = new SessionTitleGenerator(
      config,
      quiet,
      new HttpClient({ transport: fetchFn }),
    );
    expect(await generator.generate("登录页面点击没反应")).toBe("修复登录问题");
    expect(calledUrl).toBe("https://llm.example.com/v1/chat/completions");
  });

  test("falls back to the first line without a model or when the model fails", async () => {
    expect(await new SessionTitleGenerator(undefined, quiet).generate("# Fix CI\nmore")).toBe(
      "Fix CI",
    );
    const failing = (async () => new Response("busy", { status: 503 })) as unknown as typeof fetch;
    expect(
      await new SessionTitleGenerator(
        config,
        quiet,
        new HttpClient({ transport: failing }),
      ).generate("Deploy v2"),
    ).toBe("Deploy v2");
    expect(await new SessionTitleGenerator(undefined, quiet).generate("   ")).toBeUndefined();
  });
});

describe("session titles", () => {
  let root: string;
  let store: MemoryStore;
  let runtime: ProjectRuntime;

  beforeEach(async () => {
    root = await mkdtemp("/tmp/session-titles-");
    store = new MemoryStore();
    const project: ProjectConfig = {
      id: "titles",
      projectDir: EMPTY_PROJECT_DIR,
      displayName: "Titles",
      description: "test",
      runtime: { type: "fake" },
    };
    runtime = new ProjectRuntime({
      eventBus: testEventBus(),
      project,
      store,
      agentRuntime: new FakeRuntime(),
      workspaces: new WorkspaceManager(path.join(root, "workspaces")),
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger: quiet,
    });
  });

  afterEach(async () => {
    await runtime.stop();
    await rm(root, { recursive: true, force: true });
  });

  test("a new session has no title until one is generated", async () => {
    const session = await runtime.sessions.create();
    expect(session.title).toBeUndefined();
    await runtime.sessions.setGeneratedTitle(session.sessionId, "Generated");
    expect((await store.getSession(session.sessionId))?.title).toBe("Generated");
  });

  test("a generated title never replaces one the user chose", async () => {
    const session = await runtime.sessions.create();
    await runtime.sessions.rename(session.sessionId, "Mine");
    await runtime.sessions.setGeneratedTitle(session.sessionId, "Generated");
    expect((await store.getSession(session.sessionId))?.title).toBe("Mine");
    const renamed = (await runtime.sessions.events(session.sessionId)).filter(
      (e) => e.type === "session.renamed",
    );
    expect(renamed).toHaveLength(1);
  });

  test("saving session state does not touch the title", async () => {
    const session = await runtime.sessions.create();
    await store.updateSessionTitle(session.sessionId, "Set elsewhere");
    await runtime.turns.submit(session.sessionId, "hello");
    await runtime.turns.waitForIdle(session.sessionId);
    expect((await store.getSession(session.sessionId))?.title).toBe("Set elsewhere");
  });
});
