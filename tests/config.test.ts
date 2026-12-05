import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  defineConfig,
  loadConfig,
  PACKAGE_ROOT,
  parseConfig,
} from "../src/platform/config/config.ts";

const ROOT = path.resolve(import.meta.dir, "..");

describe("service configuration", () => {
  test("fills in defaults, resolves paths against the base directory and derives artifacts", () => {
    const config = parseConfig({}, "/srv/app");
    expect(config).toMatchObject({
      defaultRuntime: "codex",
      server: { host: "0.0.0.0", port: 7070, webDir: path.join(PACKAGE_ROOT, "web", "dist") },
      logging: { level: "info" },
      storage: {
        dataDir: "/srv/app/.data",
        projectsDir: "/srv/app/projects",
        artifactDir: "/srv/app/.data/artifacts",
      },
      auth: { allowUnauthenticated: true },
      notifications: [],
      runtimeModels: {},
    });
    expect(config.storage.databaseUrl).toBeUndefined();
    expect(config.channels.telegram.enabled).toBe(false);
  });

  test("keeps every section as declared, with its paths made absolute", () => {
    const config = parseConfig(
      {
        defaultRuntime: "claude",
        server: { host: "127.0.0.1", port: 8090, webDir: "ui/build" },
        logging: { level: "warn" },
        storage: {
          dataDir: "var/data",
          projectsDir: "var/projects",
          artifactDir: "var/artifacts",
          databaseUrl: "postgres://db.internal:5432/app",
        },
        auth: { token: "secret-bearer-token", allowUnauthenticated: false },
        router: { model: "gpt-4o-mini", apiKey: "router-api-key", baseUrl: "https://r.ai/v1" },
        channels: { feishu: { enabled: true, appId: "app-id", appSecret: "app-secret" } },
        notifications: [{ name: "ops", type: "feishu", url: "https://open.feishu.cn/hook/1" }],
      },
      "/srv/app",
    );
    expect(config.defaultRuntime).toBe("claude");
    expect(config.server).toEqual({ host: "127.0.0.1", port: 8090, webDir: "/srv/app/ui/build" });
    expect(config.storage).toEqual({
      dataDir: "/srv/app/var/data",
      projectsDir: "/srv/app/var/projects",
      artifactDir: "/srv/app/var/artifacts",
      databaseUrl: "postgres://db.internal:5432/app",
    });
    expect(config.auth).toEqual({ token: "secret-bearer-token", allowUnauthenticated: false });
    expect(config.router).toEqual({
      model: "gpt-4o-mini",
      apiKey: "router-api-key",
      baseUrl: "https://r.ai/v1",
    });
    expect(config.channels.feishu).toEqual({
      enabled: true,
      appId: "app-id",
      appSecret: "app-secret",
    });
    expect(config.notifications).toEqual([
      { name: "ops", type: "feishu", url: "https://open.feishu.cn/hook/1" },
    ]);
  });

  test("an empty value read from the environment counts as unset", () => {
    const config = parseConfig(
      {
        storage: { databaseUrl: "" },
        auth: { token: " " },
        notifications: [
          { name: "tg", type: "telegram", enabled: false, botToken: "", chatId: "" },
          { name: "hook", type: "feishu", enabled: false, url: "", secret: "" },
        ],
      },
      "/srv/app",
    );
    expect(config.storage.databaseUrl).toBeUndefined();
    expect(config.auth.token).toBeUndefined();
    expect(config.notifications).toEqual([
      { name: "tg", type: "telegram", enabled: false },
      { name: "hook", type: "feishu", enabled: false },
    ]);
  });

  test("normalizes Telegram allowlist IDs and accepts a proxy base URL", () => {
    const config = parseConfig(
      {
        channels: {
          telegram: {
            enabled: true,
            botToken: "123:test",
            allowedUserIds: ["42", 7],
            apiBaseUrl: "https://telegram-proxy.example.com/bot-api",
          },
        },
      },
      "/srv/app",
    );
    expect(config.channels.telegram).toMatchObject({
      allowedUserIds: ["42", "7"],
      allowedChatIds: [],
      apiBaseUrl: "https://telegram-proxy.example.com/bot-api",
    });
  });

  test("takes model overrides by runtime type", () => {
    const config = parseConfig(
      { runtimeModels: { codex: [{ id: "gpt-5", reasoningEfforts: ["low", "high"] }] } },
      "/srv/app",
    );
    expect(config.runtimeModels).toEqual({
      codex: [{ id: "gpt-5", reasoningEfforts: ["low", "high"] }],
    });
  });

  test.each([
    [{ server: { port: "7070" } }, "server.port"],
    [{ server: { port: 70000 } }, "server.port"],
    [{ auth: { allowUnauthenticated: "false" } }, "auth.allowUnauthenticated"],
    [{ logging: { level: "verbose" } }, "logging.level"],
    [{ channels: { feishu: { enabled: true } } }, "channels.feishu.appId"],
    [
      { channels: { telegram: { enabled: true, botToken: "  ", allowedUserIds: [1] } } },
      "channels.telegram.botToken",
    ],
    [
      { channels: { telegram: { enabled: true, botToken: "123:test" } } },
      "channels.telegram.allowedUserIds",
    ],
    [{ runtimeModels: { codex: [{ id: "m", contextWindow: -1 }] } }, "runtimeModels.codex.0"],
    [{ unknownOption: true }, "Unrecognized key"],
    // The fields of the flat configuration of old are not read any more.
    [{ port: 7070 }, "Unrecognized key"],
    [{ databaseUrl: "postgres://localhost/db" }, "Unrecognized key"],
  ])("rejects an invalid configuration: %j", (input, field) => {
    expect(() => parseConfig(input, "/srv/app")).toThrow(field);
  });

  test("names the field, not the value, of what is invalid", () => {
    try {
      parseConfig({ auth: { token: 42 } }, "/srv/app");
      throw new Error("expected the configuration to be rejected");
    } catch (error) {
      expect(String(error)).toContain("auth.token");
      expect(String(error)).not.toContain("42");
    }
  });
});

describe("loading orchestrator.config.ts", () => {
  let root: string;
  beforeEach(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "orchestrator-config-"));
  });
  afterEach(async () => {
    await rm(root, { recursive: true, force: true });
  });

  test("loads the default export and resolves paths from the file's directory", async () => {
    const file = path.join(root, "orchestrator.config.ts");
    const sdk = path.join(ROOT, "src", "sdk", "index.ts");
    await writeFile(
      file,
      `import { defineConfig } from ${JSON.stringify(sdk)};
export default defineConfig({ server: { port: 8088 }, storage: { dataDir: "runtime" } });
`,
    );
    const config = await loadConfig(file);
    expect(config.server.port).toBe(8088);
    expect(config.storage.dataDir).toBe(path.join(root, "runtime"));
    expect(config.storage.projectsDir).toBe(path.join(root, "projects"));
  });

  test("a missing file or a missing default export is an error", async () => {
    await expect(loadConfig(path.join(root, "nope.ts"))).rejects.toThrow(
      "service configuration not found",
    );
    const file = path.join(root, "orchestrator.config.ts");
    await writeFile(file, "export const config = {};\n");
    await expect(loadConfig(file)).rejects.toThrow("must export its configuration");
  });

  test("defineConfig gives back what it is given", () => {
    const input = { server: { port: 1234 } };
    expect(defineConfig(input)).toBe(input);
  });

  test("the example repository's configuration loads", async () => {
    const config = await loadConfig(path.join(ROOT, "example", "orchestrator.config.ts"));
    expect(config.storage.projectsDir).toBe(path.join(ROOT, "example", "projects"));
  });
});
