import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { parseDotenv } from "../src/platform/config/config.ts";
import { resolveCommitter, WorkspaceManager } from "../src/platform/workspace/workspace.ts";
import type { ProjectConfig } from "../src/domain/types.ts";
import { mkdir, writeFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import os from "node:os";

describe("Dotenv parser", () => {
  test("parseDotenv parses standard, quoted, multiline, and escaped variables", () => {
    const dotenvContent = `
# Comment line
PLAIN_KEY=hello_world
QUOTED_KEY="hello with spaces"
SINGLE_QUOTED='single value'
ESCAPED_KEY="line1\\nline2\\nline3"
MULTILINE_KEY="-----BEGIN OPENSSH PRIVATE KEY-----
b3BlbnNzaC1rZXktdjEAAAA...
-----END OPENSSH PRIVATE KEY-----"
EMPTY_KEY=
WITH_INLINE_COMMENT=foo # comment here
`;
    const parsed = parseDotenv(dotenvContent);
    expect(parsed.PLAIN_KEY).toBe("hello_world");
    expect(parsed.QUOTED_KEY).toBe("hello with spaces");
    expect(parsed.SINGLE_QUOTED).toBe("single value");
    expect(parsed.ESCAPED_KEY).toBe("line1\nline2\nline3");
    expect(parsed.MULTILINE_KEY).toContain("-----BEGIN OPENSSH PRIVATE KEY-----");
    expect(parsed.MULTILINE_KEY).toContain("-----END OPENSSH PRIVATE KEY-----");
    expect(parsed.EMPTY_KEY).toBe("");
    expect(parsed.WITH_INLINE_COMMENT).toBe("foo");
  });
});

describe("Committer", () => {
  test("uses the repository committer", () => {
    const committer = resolveCommitter({
      url: "git@github.com:org/repo.git",
      baseBranch: "main",
      committer: { name: "Repo Committer", email: "repo@example.com" },
    });
    expect(committer).toEqual({ name: "Repo Committer", email: "repo@example.com" });
  });

  test("falls back to the default committer", () => {
    expect(resolveCommitter({ url: "git@github.com:org/repo.git", baseBranch: "main" })).toEqual({
      name: "Agent Orchestrator",
      email: "agent-orchestrator@localhost",
    });
  });
});

describe("SSH Key Materialization & Git Worktree Config", () => {
  let tempDir: string;
  let sessionDir: string;
  let baseDir: string;
  let secretsDir: string;
  let manager: WorkspaceManager;

  beforeEach(async () => {
    tempDir = path.join(
      os.tmpdir(),
      `agent-orch-auth-test-${Date.now()}-${Math.random().toString(36).slice(2)}`,
    );
    sessionDir = path.join(tempDir, "sessions");
    baseDir = path.join(tempDir, "bases");
    secretsDir = path.join(tempDir, "secrets");
    await mkdir(sessionDir, { recursive: true });
    await mkdir(baseDir, { recursive: true });
    await mkdir(secretsDir, { recursive: true });
    manager = new WorkspaceManager(sessionDir, baseDir, secretsDir);
  });

  afterEach(async () => {
    await rm(tempDir, { recursive: true, force: true });
  });

  test("materializes raw PEM deploy key with 0600 permissions", async () => {
    const rawKey = `-----BEGIN OPENSSH PRIVATE KEY-----
fake-test-key-content
-----END OPENSSH PRIVATE KEY-----`;

    const project: ProjectConfig = {
      id: "sec-proj",
      displayName: "Secure Project",
      description: "Project with secret key",
      projectDir: tempDir,
      repository: {
        url: "git@github.com:org/repo.git",
        baseBranch: "main",
        auth: {
          type: "ssh-key",
          privateKey: rawKey,
        },
      },
    };

    const keyInfo = await manager.ensureAuthKeyFile(project, project.repository!.auth!);
    expect(keyInfo).toBeDefined();
    expect(keyInfo!.keyPath).toContain("sec-proj.id_key");

    // Check file content
    const saved = await Bun.file(keyInfo!.keyPath).text();
    expect(saved).toBe(rawKey + "\n");

    // Check file permissions mode 0600
    const stats = await stat(keyInfo!.keyPath);
    // On POSIX, mode & 0o777 should be 0o600
    expect(stats.mode & 0o777).toBe(0o600);
  });

  test("materializes Base64 encoded deploy key", async () => {
    const rawKey = `-----BEGIN OPENSSH PRIVATE KEY-----\nb3BlbnNzaA==\n-----END OPENSSH PRIVATE KEY-----`;
    const base64Key = Buffer.from(rawKey).toString("base64");

    const project: ProjectConfig = {
      id: "b64-proj",
      displayName: "Base64 Project",
      description: "Project with base64 key",
      projectDir: tempDir,
      repository: {
        url: "git@github.com:org/repo.git",
        baseBranch: "main",
        auth: {
          type: "ssh-key",
          privateKey: base64Key,
        },
      },
    };

    const keyInfo = await manager.ensureAuthKeyFile(project, project.repository!.auth!);
    expect(keyInfo).toBeDefined();

    const saved = await Bun.file(keyInfo!.keyPath).text();
    expect(saved).toContain("-----BEGIN OPENSSH PRIVATE KEY-----");
  });

  test("uses a key file, relative to the project directory", async () => {
    const project: ProjectConfig = {
      id: "file-key-proj",
      displayName: "Key File",
      description: "Project with a key file",
      projectDir: tempDir,
      repository: {
        url: "git@github.com:org/repo.git",
        baseBranch: "main",
        auth: { type: "ssh-key", keyPath: "keys/id_ed25519" },
      },
    };

    const keyInfo = await manager.ensureAuthKeyFile(project, project.repository!.auth!);
    expect(keyInfo?.keyPath).toBe(path.join(tempDir, "keys/id_ed25519"));
    expect(keyInfo?.sshCommand).toContain(path.join(tempDir, "keys/id_ed25519"));
  });
});
