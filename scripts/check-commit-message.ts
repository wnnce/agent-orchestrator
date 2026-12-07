/**
 * Checks that commit subjects and pull request titles follow `label: title` (see AGENTS.md).
 *
 *   bun scripts/check-commit-message.ts title "<pull request title>"
 *   bun scripts/check-commit-message.ts commits <base> <head>
 *
 * `commits` checks every non-merge commit after `base` up to `head`. When `base` is empty, all
 * zeros (a new branch) or unknown (a force push), only `head` itself is checked.
 */
import { $ } from "bun";

const LABELS = ["feat", "fix", "refactor", "test", "docs", "build", "ci", "chore"] as const;
const PATTERN = new RegExp(`^(${LABELS.join("|")}): \\S`);

/** Why `subject` breaks the convention, or undefined when it follows it. */
export function subjectProblem(subject: string): string | undefined {
  if (!PATTERN.test(subject))
    return `expected "<label>: <title>" with a label in ${LABELS.join(", ")}`;
  if (subject.endsWith(".")) return "the title must not end with a period";
  return undefined;
}

async function commitExists(rev: string): Promise<boolean> {
  if (!rev || /^0+$/.test(rev)) return false;
  const result = await $`git cat-file -e ${`${rev}^{commit}`}`.nothrow().quiet();
  return result.exitCode === 0;
}

async function commitSubjects(base: string, head: string): Promise<string[]> {
  const range = (await commitExists(base)) ? [`${base}..${head}`] : ["-1", head];
  const output = await $`git log --no-merges --format=%h%x09%s ${range}`.text();
  return output.split("\n").filter(Boolean);
}

async function main(args: string[]): Promise<number> {
  const [command, ...rest] = args;
  let entries: Array<{ name: string; subject: string }>;
  if (command === "title" && rest.length === 1) {
    entries = [{ name: "pull request title", subject: rest[0]! }];
  } else if (command === "commits" && rest.length === 2) {
    const lines = await commitSubjects(rest[0]!, rest[1]!);
    entries = lines.map((line) => {
      const [hash, ...subject] = line.split("\t");
      return { name: `commit ${hash}`, subject: subject.join("\t") };
    });
  } else {
    console.error("usage: check-commit-message.ts title <title> | commits <base> <head>");
    return 2;
  }

  let failed = 0;
  for (const { name, subject } of entries) {
    const problem = subjectProblem(subject);
    if (!problem) continue;
    failed++;
    console.error(`${name}: ${JSON.stringify(subject)}: ${problem}`);
  }
  console.log(`checked ${entries.length}, ${failed} not following "label: title"`);
  return failed === 0 ? 0 : 1;
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
