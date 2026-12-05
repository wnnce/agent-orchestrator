import path from "node:path";

/** The layers of `src/`, lowest first. A file may import from its own layer or a lower one. */
export const LAYERS = [
  "domain",
  "platform",
  "agents",
  "core",
  "features",
  "application",
  "interfaces",
] as const;

/** Generated code follows its generator's layout and is not checked. */
const SKIPPED = ["agents/codex/generated/"];

export interface Violation {
  readonly file: string;
  readonly specifier: string;
  readonly rule: string;
}

const IMPORT_RE = /(?:from\s+|import\s*\(\s*)"(\.{1,2}\/[^"]+)"/g;

async function tsFiles(dir: string): Promise<string[]> {
  const glob = new Bun.Glob("**/*.ts");
  const files: string[] = [];
  for await (const file of glob.scan({ cwd: dir, onlyFiles: true })) files.push(file);
  return files.sort();
}

async function importsOf(file: string): Promise<string[]> {
  const text = await Bun.file(file).text();
  return [...text.matchAll(IMPORT_RE)].map((match) => match[1] as string);
}

/**
 * The rank of a path inside `src/`: a layer's index; the files at the top (`cli.ts`,
 * `orchestrator.ts`), which put the service together, rank above every layer.
 */
function rank(rel: string): number {
  if (!rel.includes("/")) return LAYERS.length;
  return LAYERS.indexOf(rel.split("/")[0] as (typeof LAYERS)[number]);
}

/** The unit cycles are checked between: `domain`, `sdk`, a top file, or `<layer>/<module>`. */
function unitOf(rel: string): string {
  const [top, second] = rel.split("/");
  return top === "domain" || top === "sdk" || !second ? (top as string) : `${top}/${second}`;
}

/**
 * The imports inside `<root>/src` that break the layering: a lower layer importing a higher one,
 * two feature modules importing each other, anything importing the SDK entry, the SDK importing
 * above the features, and modules depending on each other in a cycle.
 */
export async function sourceViolations(root: string): Promise<Violation[]> {
  const src = path.join(root, "src");
  const violations: Violation[] = [];
  const edges = new Map<string, Set<string>>();
  for (const rel of await tsFiles(src)) {
    if (SKIPPED.some((prefix) => rel.startsWith(prefix))) continue;
    const from = rel.split(path.sep).join("/");
    for (const specifier of await importsOf(path.join(src, rel))) {
      const target = path.relative(src, path.resolve(path.dirname(path.join(src, rel)), specifier));
      if (target.startsWith("..")) continue;
      const to = target.split(path.sep).join("/");
      const report = (rule: string) => violations.push({ file: `src/${from}`, specifier, rule });
      const [fromTop, fromModule] = from.split("/");
      const [toTop, toModule] = to.split("/");
      if (toTop === "sdk" && fromTop !== "sdk") {
        report("only project code imports src/sdk");
      } else if (fromTop === "sdk") {
        if (rank(to) > LAYERS.indexOf("features")) report("src/sdk imports only up to features");
      } else if (rank(to) > rank(from)) {
        report(`${fromTop} must not import ${toTop}`);
      } else if (fromTop === "features" && toTop === "features" && fromModule !== toModule) {
        report("feature modules must not import each other");
      }
      const a = unitOf(from);
      const b = unitOf(to);
      if (a !== b) {
        const targets = edges.get(a) ?? new Set<string>();
        targets.add(b);
        edges.set(a, targets);
      }
    }
  }
  for (const cycle of cyclesOf(edges)) {
    violations.push({
      file: `src/${cycle[0]}`,
      specifier: cycle.join(" -> "),
      rule: "modules must not depend on each other in a cycle",
    });
  }
  return violations;
}

const ANY_IMPORT_RE = /(?:from\s+|import\s*\(\s*)"([^"]+)"/g;

/** Code that measures work itself: the telemetry module, the mechanisms and the entry points. */
const MEASURING = [
  "platform/",
  "core/",
  "agents/",
  "interfaces/",
  "application/services/inbound.ts",
  "orchestrator.ts",
  "cli.ts",
];
const TELEMETRY_MODULES = [
  "platform/observability/telemetry.ts",
  "platform/observability/setup.ts",
];
const FETCH_CALL_RE = /(?:^|[^.\w$])fetch\s*\(/m;

/**
 * Telemetry rules for `<root>/src`: only `platform/observability` uses OpenTelemetry; feature and
 * application code measures work through `core/context` (`execute`) instead of the telemetry
 * module; and outbound HTTP goes through `platform/http`, never the global `fetch`.
 */
export async function telemetryViolations(root: string): Promise<Violation[]> {
  const src = path.join(root, "src");
  const violations: Violation[] = [];
  for (const rel of await tsFiles(src)) {
    if (SKIPPED.some((prefix) => rel.startsWith(prefix))) continue;
    const from = rel.split(path.sep).join("/");
    const file = `src/${from}`;
    const text = await Bun.file(path.join(src, rel)).text();
    for (const [, specifier] of text.matchAll(ANY_IMPORT_RE)) {
      if (!specifier) continue;
      if (specifier.startsWith("@opentelemetry/") && !from.startsWith("platform/observability/")) {
        violations.push({
          file,
          specifier,
          rule: "only platform/observability uses OpenTelemetry",
        });
      }
      if (!specifier.startsWith(".")) continue;
      const target = path
        .relative(src, path.resolve(path.dirname(path.join(src, rel)), specifier))
        .split(path.sep)
        .join("/");
      if (TELEMETRY_MODULES.includes(target) && !MEASURING.some((p) => from.startsWith(p))) {
        violations.push({
          file,
          specifier,
          rule: "feature and application code measures work through core/context",
        });
      }
    }
    if (!from.startsWith("platform/http/") && FETCH_CALL_RE.test(text)) {
      violations.push({
        file,
        specifier: "fetch(",
        rule: "outbound HTTP goes through platform/http",
      });
    }
  }
  return violations;
}

/**
 * The imports in a project repository that use the orchestrator other than through
 * `agent-orchestrator/sdk`, or that leave the repository by a relative path.
 */
export async function projectViolations(root: string, repoDir: string): Promise<Violation[]> {
  const violations: Violation[] = [];
  for (const rel of await tsFiles(repoDir)) {
    if (rel.split(path.sep).includes("node_modules")) continue;
    const file = path.join(repoDir, rel);
    const text = await Bun.file(file).text();
    for (const [, specifier] of text.matchAll(ANY_IMPORT_RE)) {
      if (!specifier) continue;
      const report = (rule: string) =>
        violations.push({ file: path.relative(root, file), specifier, rule });
      if (specifier.startsWith(".")) {
        const target = path.resolve(path.dirname(file), specifier);
        if (!target.startsWith(repoDir + path.sep))
          report("relative imports stay in the repository");
      } else if (
        (specifier === "agent-orchestrator" || specifier.startsWith("agent-orchestrator/")) &&
        specifier !== "agent-orchestrator/sdk"
      ) {
        report("project code imports the orchestrator only as agent-orchestrator/sdk");
      }
    }
  }
  return violations;
}

/** Each cycle in a directed graph once, starting from its smallest node. */
function cyclesOf(edges: ReadonlyMap<string, ReadonlySet<string>>): string[][] {
  const found = new Map<string, string[]>();
  const visit = (node: string, trail: string[]) => {
    for (const next of edges.get(node) ?? []) {
      const at = trail.indexOf(next);
      if (at >= 0) {
        const cycle = trail.slice(at);
        const start = cycle.indexOf([...cycle].sort()[0] as string);
        const ordered = [...cycle.slice(start), ...cycle.slice(0, start)];
        found.set(ordered.join(">"), [...ordered, ordered[0] as string]);
      } else if (trail.length < 32) {
        visit(next, [...trail, next]);
      }
    }
  };
  for (const node of edges.keys()) visit(node, [node]);
  return [...found.values()];
}

/** One line per violation, for test failure messages. */
export function describeViolations(violations: readonly Violation[]): string {
  return violations.map((v) => `${v.file}: "${v.specifier}" (${v.rule})`).join("\n");
}
