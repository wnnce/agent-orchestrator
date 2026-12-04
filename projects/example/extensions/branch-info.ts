import { z } from "../../../src/tools/index.ts";
import { defineExtension } from "../../../src/extensions/index.ts";

/** Runs git in the session's worktree and returns its output, or undefined when git fails. */
async function git(workspace: string, args: string[], signal: AbortSignal) {
  const proc = Bun.spawn(["git", ...args], {
    cwd: workspace,
    stdout: "pipe",
    stderr: "ignore",
    signal,
  });
  const output = await new Response(proc.stdout).text();
  return (await proc.exited) === 0 ? output.trim() : undefined;
}

/**
 * Example extension. Files under `projects/<projectId>/extensions/*.ts` take part in every turn
 * of the project's sessions; this one tells the agent which branch its worktree is on before each
 * turn, and with `includeStatus` which files it has changed so far.
 *
 * Settings come from `project.yaml`:
 *
 * ```yaml
 * extensions:
 *   branch-info:
 *     includeStatus: true
 * ```
 */
export default defineExtension({
  name: "Branch info",
  description: "Tells the agent which branch its worktree is on, and optionally what it changed",
  options: z.object({ includeStatus: z.boolean().default(false) }),
  async beforeTurn(ctx) {
    const { workspace } = ctx.session;
    const branch = await git(workspace, ["rev-parse", "--abbrev-ref", "HEAD"], ctx.signal);
    if (!branch) return undefined;
    const lines = [`Current branch: ${branch}`];
    if (ctx.extension.options.includeStatus) {
      const status = await git(workspace, ["status", "--short"], ctx.signal);
      lines.push(status ? `Uncommitted changes:\n${status}` : "No uncommitted changes.");
    }
    return { text: lines.join("\n"), summary: { branch } };
  },
});
