import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { projectFileSchema } from "../src/domain/schemas.ts";
import { loadProjects } from "../src/platform/config/config.ts";

const SDK = path.resolve(import.meta.dir, "../src/sdk/index.ts");

const base = { displayName: "Project A", description: "A project" };

describe("project.ts settings", () => {
  test("fill in defaults: enabled, empty routing", () => {
    expect(projectFileSchema.parse(base)).toEqual({
      ...base,
      enabled: true,
      routing: { keywords: [], hints: [] },
    });
  });

  test("a repository needs a url, and its branch defaults to main", () => {
    expect(
      projectFileSchema.parse({ ...base, repository: { url: "git@github.com:org/a.git" } })
        .repository,
    ).toEqual({ url: "git@github.com:org/a.git", baseBranch: "main" });
    expect(() => projectFileSchema.parse({ ...base, repository: { url: "" } })).toThrow();
  });

  test("repository auth is a private key, a key file or a token", () => {
    const parse = (auth: unknown) =>
      projectFileSchema.parse({ ...base, repository: { url: "git@h:o/r.git", auth } });
    expect(parse({ type: "ssh-key", privateKey: "PEM" }).repository?.auth).toEqual({
      type: "ssh-key",
      privateKey: "PEM",
    });
    expect(parse({ type: "ssh-key", keyPath: "keys/id" }).repository?.auth?.type).toBe("ssh-key");
    expect(parse({ type: "token", token: "t" }).repository?.auth).toEqual({
      type: "token",
      token: "t",
    });
    expect(() => parse({ type: "ssh-key" })).toThrow("privateKey or keyPath");
    expect(() => parse({ type: "ssh-key", privateKey: "a", keyPath: "b" })).toThrow();
    expect(() => parse({ type: "ssh-key", keyEnv: "DEPLOY_KEY" })).toThrow();
    expect(() => parse({ type: "token", tokenEnv: "TOKEN" })).toThrow();
  });

  test("a project chooses only its runtime, model, reasoning effort and MCP servers", () => {
    const parsed = projectFileSchema.parse({
      ...base,
      runtime: {
        type: "claude",
        model: "claude-sonnet-5-5",
        reasoningEffort: "high",
        mcpServers: [{ name: "db", command: "mcp-server-postgres" }],
      },
    });
    expect(parsed.runtime?.model).toBe("claude-sonnet-5-5");
    for (const removed of [{ sandbox: "workspace-write" }, { reasoningEffort: "extreme" }]) {
      expect(() =>
        projectFileSchema.parse({ ...base, runtime: { type: "codex", ...removed } }),
      ).toThrow();
    }
    expect(() =>
      projectFileSchema.parse({ ...base, runtime: { mcpServers: [{ name: "invalid" }] } }),
    ).toThrow("MCP server needs url or command");
  });

  test("session lifecycle settings live in the session section", () => {
    expect(
      projectFileSchema.parse({ ...base, session: { idleTimeoutMs: 1000, archiveTimeoutMs: 2000 } })
        .session,
    ).toEqual({ idleTimeoutMs: 1000, archiveTimeoutMs: 2000 });
    expect(() => projectFileSchema.parse({ ...base, session: { idleTimeout: 1000 } })).toThrow();
  });

  test("fields that are gone are rejected", () => {
    for (const removed of [
      { id: "project-a" },
      { tags: ["a"] },
      { credentials: {} },
      { env: { A: "1" } },
      { revision: 2 },
      { project: { id: "project-a" } },
      { routing: { projectId: "project-a" } },
      { routing: { summary: "s" } },
      { runtime: { mcpServers: [{ name: "g", url: "https://x.dev", http_headers: {} }] } },
    ]) {
      expect(() => projectFileSchema.parse({ ...base, ...removed })).toThrow();
    }
  });
});

describe("loading projects", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "projects-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  async function project(id: string, source: string, env?: string): Promise<string> {
    const dir = path.join(root, id);
    await mkdir(dir, { recursive: true });
    await writeFile(
      path.join(dir, "project.ts"),
      `import { defineProject } from ${JSON.stringify(SDK)};\nexport default ${source};\n`,
    );
    if (env) await writeFile(path.join(dir, ".env"), env);
    return dir;
  }

  test("a project's id is its directory, and its .env is given to its settings", async () => {
    const dir = await project(
      "reports",
      `defineProject(({ env }) => ({
        displayName: "Reports",
        description: "Daily reports",
        runtime: {
          mcpServers: [
            { name: "github", url: "https://api.githubcopilot.com/mcp",
              headers: { Authorization: \`Bearer \${env.GITHUB_TOKEN}\` } },
          ],
        },
      }))`,
      'GITHUB_TOKEN="ghp_secret"\n',
    );
    const { projects, failures } = await loadProjects(root);
    expect(failures).toEqual([]);
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({
      id: "reports",
      projectDir: dir,
      displayName: "Reports",
      routing: { keywords: [], hints: [] },
      env: { GITHUB_TOKEN: "ghp_secret" },
    });
    expect(projects[0]!.runtime?.mcpServers?.[0]?.headers?.Authorization).toBe("Bearer ghp_secret");
    expect(projects[0]!.repository).toBeUndefined();
  });

  test("disabled projects and dot directories are left out", async () => {
    await project("off", `defineProject({ ...${JSON.stringify(base)}, enabled: false })`);
    await mkdir(path.join(root, ".skills"), { recursive: true });
    await mkdir(path.join(root, ".listeners"), { recursive: true });
    expect(await loadProjects(root)).toEqual({ projects: [], failures: [] });
  });

  test("a project that fails to load is reported and the others still load", async () => {
    await project("good", `defineProject(${JSON.stringify(base)})`);
    await project("bad", `defineProject({ displayName: "Bad" } as never)`);
    await mkdir(path.join(root, "empty"), { recursive: true });
    await project("noexport", `undefined`);
    const { projects, failures } = await loadProjects(root);
    expect(projects.map((p) => p.id)).toEqual(["good"]);
    expect(failures.map((f) => path.basename(f.projectDir))).toEqual(["bad", "empty", "noexport"]);
    expect(failures[0]!.error).toContain("description");
    expect(failures[1]!.error).toContain("has no project.ts");
    expect(failures[2]!.error).toContain("must export the project");
  });

  test("a missing projects directory has no projects", async () => {
    expect(await loadProjects(path.join(root, "missing"))).toEqual({ projects: [], failures: [] });
  });

  test("the example repository's projects load", async () => {
    const dir = path.resolve(import.meta.dir, "../example/projects");
    const { projects, failures } = await loadProjects(dir);
    expect(failures).toEqual([]);
    expect(projects.map((p) => p.id)).toEqual(["example"]);
  });
});
