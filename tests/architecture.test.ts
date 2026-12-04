import { afterEach, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  describeViolations,
  projectViolations,
  sourceViolations,
  type Violation,
} from "./helpers/architecture.ts";

const ROOT = path.resolve(import.meta.dir, "..");

const cleanups: Array<() => Promise<unknown>> = [];
afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

/** A throwaway repository with the given files, each importing what it lists. */
async function tree(files: Record<string, readonly string[]>): Promise<string> {
  const root = await mkdtemp(path.join(os.tmpdir(), "architecture-"));
  cleanups.push(() => rm(root, { recursive: true, force: true }));
  for (const [file, imports] of Object.entries(files)) {
    const full = path.join(root, file);
    await mkdir(path.dirname(full), { recursive: true });
    const lines = imports.map((target) => {
      let spec = path.relative(path.dirname(full), path.join(root, target));
      if (!spec.startsWith(".")) spec = `./${spec}`;
      return `import { x } from "${spec}";`;
    });
    await writeFile(full, `${lines.join("\n")}\nexport const x = 1;\n`);
  }
  return root;
}

const rules = (violations: readonly Violation[]) => violations.map((v) => v.rule);

describe("source layers", () => {
  test("src/ keeps its layers", async () => {
    const violations = await sourceViolations(ROOT);
    expect(violations, describeViolations(violations)).toEqual([]);
  });

  test("the example project imports the orchestrator only through the sdk", async () => {
    const violations = await projectViolations(ROOT, path.join(ROOT, "projects", "example"));
    expect(violations, describeViolations(violations)).toEqual([]);
  });
});

describe("layer checks", () => {
  test("a layer may import its own and lower layers", async () => {
    const root = await tree({
      "src/domain/ids.ts": [],
      "src/platform/config/config.ts": ["src/domain/ids.ts"],
      "src/platform/persistence/store.ts": ["src/platform/config/config.ts"],
      "src/core/session/turns.ts": ["src/platform/persistence/store.ts", "src/domain/ids.ts"],
      "src/features/tasks/engine.ts": ["src/core/session/turns.ts"],
      "src/application/project/runtime.ts": ["src/features/tasks/engine.ts"],
      "src/interfaces/gateway/app.ts": ["src/application/project/runtime.ts"],
      "src/main.ts": ["src/interfaces/gateway/app.ts"],
      "src/sdk/index.ts": ["src/features/tasks/engine.ts", "src/core/session/turns.ts"],
    });
    expect(await sourceViolations(root)).toEqual([]);
  });

  test("a lower layer importing a higher one is reported", async () => {
    const root = await tree({
      "src/core/session/turns.ts": [],
      "src/platform/persistence/store.ts": ["src/core/session/turns.ts"],
    });
    expect(await sourceViolations(root)).toEqual([
      {
        file: "src/platform/persistence/store.ts",
        specifier: "../../core/session/turns.ts",
        rule: "platform must not import core",
      },
    ]);
  });

  test("feature modules importing each other are reported", async () => {
    const root = await tree({
      "src/features/tasks/engine.ts": [],
      "src/features/pipelines/engine.ts": ["src/features/tasks/engine.ts"],
    });
    expect(rules(await sourceViolations(root))).toEqual([
      "feature modules must not import each other",
    ]);
  });

  test("src importing the sdk, and the sdk importing above the features, are reported", async () => {
    const root = await tree({
      "src/sdk/index.ts": ["src/application/project/runtime.ts"],
      "src/application/project/runtime.ts": [],
      "src/core/tools/types.ts": ["src/sdk/index.ts"],
    });
    expect(rules(await sourceViolations(root)).sort()).toEqual([
      "only project code imports src/sdk",
      "src/sdk imports only up to features",
    ]);
  });

  test("modules depending on each other in a cycle are reported once", async () => {
    const root = await tree({
      "src/core/session/turns.ts": ["src/core/tools/registry.ts"],
      "src/core/tools/registry.ts": ["src/core/context/types.ts"],
      "src/core/context/types.ts": ["src/core/session/turns.ts"],
    });
    const violations = await sourceViolations(root);
    expect(violations.map((v) => v.specifier)).toEqual([
      "core/context -> core/session -> core/tools -> core/context",
    ]);
  });

  test("project code reaching into src/ past the sdk is reported", async () => {
    const root = await tree({
      "src/sdk/index.ts": [],
      "src/features/tasks/sdk.ts": [],
      "projects/demo/tasks/ok.ts": ["src/sdk/index.ts"],
      "projects/demo/tasks/bad.ts": ["src/features/tasks/sdk.ts"],
    });
    const violations = await projectViolations(root, path.join(root, "projects", "demo"));
    expect(violations.map((v) => v.file)).toEqual(["projects/demo/tasks/bad.ts"]);
  });
});
