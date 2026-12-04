import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, realpath, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import {
  importDefault,
  isModuleFile,
  listModuleFiles,
  loadModules,
} from "../src/core/modules/index.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { defineTask } from "../src/features/tasks/sdk.ts";

const dirs: string[] = [];
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true });
});

async function tempDir(): Promise<string> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "modules-"));
  dirs.push(dir);
  return dir;
}

function collectingLogger(): { logger: Logger; lines: Array<Record<string, unknown>> } {
  const lines: Array<Record<string, unknown>> = [];
  return {
    lines,
    logger: new Logger({ sink: (line) => lines.push(JSON.parse(line) as Record<string, unknown>) }),
  };
}

describe("module files", () => {
  test("are .ts files that are not helpers, declarations or tests", () => {
    expect(isModuleFile("deploy.ts")).toBe(true);
    for (const name of ["_shared.ts", "types.d.ts", "deploy.test.ts", "deploy.spec.ts", "a.md"]) {
      expect(isModuleFile(name)).toBe(false);
    }
  });

  test("are listed by file name, without subdirectories; a missing directory has none", async () => {
    const dir = await tempDir();
    for (const name of ["b.ts", "a.ts", "_c.ts", "notes.md"])
      await writeFile(path.join(dir, name), "");
    await mkdir(path.join(dir, "nested.ts"));
    expect(await listModuleFiles(dir)).toEqual([path.join(dir, "a.ts"), path.join(dir, "b.ts")]);
    expect(await listModuleFiles(path.join(dir, "missing"))).toEqual([]);
  });
});

describe("importDefault", () => {
  test("evaluates a new snapshot even when the entry file is unchanged", async () => {
    const file = path.join(await tempDir(), "value.ts");
    await writeFile(file, "export default { n: 1 };\n");
    const first = await importDefault(file);
    const second = await importDefault(file);
    expect(second).toEqual(first);
    expect(second).not.toBe(first);

    await writeFile(file, "export default { n: 2 };\n");
    expect(await importDefault(file)).toEqual({ n: 2 });
  });

  test("bundles helpers through a symlinked root and shares external modules", async () => {
    const dir = await tempDir();
    const project = path.join(dir, "project");
    const linked = path.join(dir, "linked");
    await mkdir(path.join(project, "helpers"), { recursive: true });
    await symlink(project, linked);
    await symlink(path.resolve(import.meta.dir, "../node_modules"), path.join(dir, "node_modules"));
    await writeFile(path.join(project, "helpers", "prompt.md"), "original");
    await writeFile(
      path.join(project, "helpers", "_prompt.ts"),
      `export const prompt = await Bun.file(new URL("./prompt.md", import.meta.url)).text();`,
    );
    const sdk = path.resolve(import.meta.dir, "../src/sdk/index.ts");
    await symlink(sdk, path.join(dir, "sdk.ts"));
    await writeFile(
      path.join(project, "main.ts"),
      `import { z } from "zod";
import { defineTask } from "../sdk";
import { prompt } from "./helpers/_prompt.ts";
export default { z, defineTask, prompt };`,
    );
    const entry = path.join(linked, "main.ts");
    expect(await importDefault(entry, { rootDir: linked })).toEqual({
      z,
      defineTask,
      prompt: "original",
    });
    await writeFile(path.join(project, "helpers", "prompt.md"), "updated");
    const loaded = await importDefault(entry, { rootDir: linked });
    expect(loaded).toMatchObject({ prompt: "updated" });
    expect(loaded).toHaveProperty("z", z);
    expect(loaded).toHaveProperty("defineTask", defineTask);
  });

  test("fails when a module's top-level code takes too long", async () => {
    const file = path.join(await tempDir(), "slow.ts");
    await writeFile(file, "await new Promise((r) => setTimeout(r, 1_000));\nexport default 1;\n");
    await expect(importDefault(file, { timeoutMs: 20 })).rejects.toThrow("timed out after 20ms");
  });

  test("preserves the source location of a bundled helper", async () => {
    const dir = await realpath(await tempDir());
    const helpers = path.join(dir, "helpers");
    const helper = path.join(helpers, "_location.ts");
    const entry = path.join(dir, "main.ts");
    await mkdir(helpers);
    await writeFile(
      helper,
      `export default {
  url: import.meta.url,
  dir: import.meta.dir,
  path: import.meta.path,
  dirname: import.meta.dirname,
  filename: import.meta.filename,
};`,
    );
    await writeFile(entry, `export { default } from "./helpers/_location.ts";`);

    expect(await importDefault(entry)).toEqual({
      url: pathToFileURL(helper).href,
      dir: helpers,
      path: helper,
      dirname: helpers,
      filename: helper,
    });
  });
});

describe("loadModules", () => {
  test("loads every file's items in order, skipping broken files and duplicate ids", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "a.ts"), `export default [{ id: "x" }, { id: "y" }];\n`);
    await writeFile(path.join(dir, "b.ts"), `export default { id: "broken" };\n`);
    await writeFile(path.join(dir, "c.ts"), `export default { id: "x", again: true };\n`);
    await writeFile(path.join(dir, "d.ts"), `export default { id: "z" };\n`);
    const { logger, lines } = collectingLogger();

    const items = await loadModules<{ id: string }>(dir, {
      kind: "widget",
      logger,
      logFields: { projectId: "demo" },
      toItems: async (exported) => {
        const item = exported as { id: string } | Array<{ id: string }>;
        if (!Array.isArray(item) && item.id === "broken") throw new Error("not a widget");
        return item;
      },
      idOf: (item) => item.id,
    });

    expect(items).toEqual([{ id: "x" }, { id: "y" }, { id: "z" }]);
    expect(lines).toMatchObject([
      {
        level: "error",
        message: "failed to load widget",
        projectId: "demo",
        filePath: path.join(dir, "b.ts"),
        error: "not a widget",
      },
      {
        level: "warn",
        message: "duplicate widget skipped",
        projectId: "demo",
        id: "x",
        existingFile: path.join(dir, "a.ts"),
        skippedFile: path.join(dir, "c.ts"),
      },
    ]);
  });

  test("a file that fails to import is skipped like one that fails validation", async () => {
    const dir = await tempDir();
    await writeFile(path.join(dir, "a.ts"), "throw new Error('cannot start');\n");
    await writeFile(path.join(dir, "b.ts"), "export default { id: 'ok' };\n");
    await writeFile(path.join(dir, "c.ts"), "import './missing.ts'; export default {};\n");
    const { logger, lines } = collectingLogger();
    const items = await loadModules<{ id: string }>(dir, {
      kind: "widget",
      logger,
      toItems: (exported) => exported as { id: string },
      idOf: (item) => item.id,
    });
    expect(items).toEqual([{ id: "ok" }]);
    expect(lines[0]).toMatchObject({ message: "failed to load widget", error: "cannot start" });
    expect(lines[1]).toMatchObject({
      message: "failed to load widget",
      error: expect.stringContaining("missing.ts"),
    });
  });
});
