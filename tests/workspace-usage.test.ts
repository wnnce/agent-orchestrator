import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { EMPTY_PROJECT_DIR } from "./helpers/project.ts";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { ArtifactStore } from "../src/platform/artifacts/store.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectRuntime } from "../src/application/project/runtime.ts";
import { FakeRuntime } from "../src/agents/runtime.ts";
import { WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import { testEventBus } from "./helpers/events.ts";

/** Counts the calls that sync base repositories and create worktrees. */
class CountingWorkspaces extends WorkspaceManager {
  prepared = 0;
  override async ensureSessionWorkspace(project: ProjectConfig, sessionId: string) {
    this.prepared++;
    return super.ensureSessionWorkspace(project, sessionId);
  }
}

describe("session workspace usage", () => {
  let root: string;
  let store: MemoryStore;
  let workspaces: CountingWorkspaces;
  let runtime: ProjectRuntime;

  beforeEach(async () => {
    root = await mkdtemp("/tmp/workspace-usage-");
    const remote = path.join(root, "remote");
    await mkdir(remote, { recursive: true });
    await Bun.$`git init -q -b main ${remote}`.quiet();
    await writeFile(path.join(remote, "README.md"), "# remote");
    await Bun.$`git -C ${remote} add . && git -C ${remote} -c user.name=t -c user.email=t@t commit -qm init`.quiet();

    const project: ProjectConfig = {
      id: "usage",
      projectDir: EMPTY_PROJECT_DIR,
      displayName: "Usage",
      description: "test",
      repository: { url: remote, baseBranch: "main" },
      runtime: { type: "fake" },
    };
    store = new MemoryStore();
    workspaces = new CountingWorkspaces(
      path.join(root, "workspaces"),
      path.join(root, "bases"),
      undefined,
      new Logger({ sink: () => {} }),
    );
    runtime = new ProjectRuntime({
      eventBus: testEventBus(),
      project,
      store,
      agentRuntime: new FakeRuntime(),
      workspaces,
      artifacts: new ArtifactStore(path.join(root, "artifacts"), store),
      logger: new Logger({ sink: () => {} }),
    });
  });

  afterEach(async () => {
    await runtime.stop();
    await rm(root, { recursive: true, force: true });
  });

  test("only session creation prepares the workspace", async () => {
    const session = await runtime.sessions.create();
    expect(workspaces.prepared).toBe(1);
    expect(session.workspacePath).toBe(path.join(root, "workspaces", "usage", session.sessionId));

    await runtime.turns.submit(session.sessionId, "first");
    await runtime.turns.submit(session.sessionId, "second");
    await runtime.turns.waitForIdle(session.sessionId);
    await runtime.turns.compact(session.sessionId);
    await runtime.turns.interrupt(session.sessionId);
    expect(workspaces.prepared).toBe(1);
  });

  test("a missing worktree is recreated before the next turn", async () => {
    const session = await runtime.sessions.create();
    await workspaces.removeSession(runtime.project, session.sessionId);
    expect(existsSync(session.workspacePath!)).toBe(false);

    await runtime.turns.submit(session.sessionId, "after cleanup");
    await runtime.turns.waitForIdle(session.sessionId);
    expect(workspaces.prepared).toBe(2);
    expect(existsSync(path.join(session.workspacePath!, ".git"))).toBe(true);
  });

  test("a session from before single-repo projects keeps its worktree one level down", async () => {
    const session = await runtime.sessions.create();
    const sessionDir = session.workspacePath!;
    const legacyDir = path.join(sessionDir, "main");
    // Move the worktree into the old <session>/<repositoryId> layout.
    const base = path.join(root, "bases", "usage");
    await Bun.$`git -C ${base} worktree move ${sessionDir} ${sessionDir}-tmp`.quiet();
    await mkdir(sessionDir);
    await Bun.$`git -C ${base} worktree move ${sessionDir}-tmp ${legacyDir}`.quiet();

    expect(workspaces.sessionPath(runtime.project, session.sessionId)).toBe(legacyDir);
    expect(workspaces.isSessionReady(runtime.project, session.sessionId)).toBe(true);
    await workspaces.removeSession(runtime.project, session.sessionId);
    expect(existsSync(sessionDir)).toBe(false);
  });

  test("closing a session whose worktree is gone does not recreate it", async () => {
    const session = await runtime.sessions.create();
    await workspaces.removeSession(runtime.project, session.sessionId);
    await runtime.sessions.close(session.sessionId);
    expect(workspaces.prepared).toBe(1);
    expect(existsSync(session.workspacePath!)).toBe(false);
  });
});
