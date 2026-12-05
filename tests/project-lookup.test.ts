import { afterAll, beforeAll, describe, expect, it } from "bun:test";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import type { AppConfig } from "../src/platform/config/config.ts";
import { ErrorCode, NotFoundError } from "../src/domain/errors.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { fetchPage } from "../src/platform/persistence/pagination.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectManager } from "../src/application/project/manager.ts";
import { testConfig } from "./helpers/config.ts";

const project: ProjectConfig = {
  id: "lookup-proj",
  projectDir: EMPTY_PROJECT_DIR,
  displayName: "Lookup",
  description: "",
  runtime: { type: "fake" },
};

const config = testConfig({
  storage: {
    dataDir: "/tmp/project-lookup-test-data",
    artifactDir: "/tmp/project-lookup-test-artifacts",
  },
});

describe("ProjectManager lookups", () => {
  const store = new MemoryStore();
  const manager = new ProjectManager([project], store, config, new Logger({ level: "error" }));
  beforeAll(() => manager.start());
  afterAll(() => manager.stop());

  it("finds the runtime of the project that owns a session", async () => {
    const session = await manager.get(project.id).sessions.create();
    const runtime = await manager.runtimeForSession(session.sessionId);
    expect(runtime.project.id).toBe(project.id);
  });

  it("reports unknown sessions, pipeline runs and node runs as not found", async () => {
    const missingSession = manager.runtimeForSession("ses_missing");
    await expect(missingSession).rejects.toBeInstanceOf(NotFoundError);
    await expect(missingSession).rejects.toMatchObject({ code: ErrorCode.SESSION_NOT_FOUND });
    await expect(manager.runtimeForPipelineRun("run_missing")).rejects.toBeInstanceOf(
      NotFoundError,
    );
    await expect(manager.runtimeForNodeRun("node_missing")).rejects.toBeInstanceOf(NotFoundError);
  });

  it("announces an artifact created for a session to the session's watchers", async () => {
    const runtime = manager.get(project.id);
    const session = await runtime.sessions.create();
    const { context } = runtime.createContext(
      { kind: "session", sessionId: session.sessionId },
      { signal: new AbortController().signal },
    );
    const created = await context.artifacts.create({ kind: "report", content: "# ok" });

    expect((await runtime.sessions.artifacts(session.sessionId)).map((a) => a.id)).toEqual([
      created.id,
    ]);
    const events = await store.listEvents(session.sessionId);
    expect(events.find((event) => event.type === "artifact.created")?.payload).toMatchObject({
      artifactId: created.id,
      kind: "report",
    });
  });
});

describe("fetchPage", () => {
  const rows = [5, 4, 3, 2, 1];
  const load = async (limit: number) => rows.slice(0, limit);

  it("returns a full page and reports more rows", async () => {
    expect(await fetchPage(2, load)).toEqual({ items: [5, 4], hasMore: true });
  });

  it("reports no more rows when the page is the last one", async () => {
    expect(await fetchPage(5, load)).toEqual({ items: rows, hasMore: false });
    expect(await fetchPage(10, load)).toEqual({ items: rows, hasMore: false });
  });
});
