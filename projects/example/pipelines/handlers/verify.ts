import { defineCleanup, defineHandler, field, z } from "../../../../src/pipeline/index.ts";

/**
 * A cleanup registered with `ctx.defer`: it runs once the run has ended, whether it completed,
 * was finished early or was cancelled. It runs at least once, so it must be idempotent.
 */
export const releaseVerifyEnv = defineCleanup({
  input: z.object({ envId: z.string() }),
  async run(ctx, data) {
    // Replace with releasing the real environment (e.g. deleting a preview deployment).
    ctx.logger.info("released verification environment", {
      envId: data.envId,
      outcome: ctx.outcome.kind,
    });
  },
});

/**
 * Reusable external TypeScript code-node handler created with `defineHandler`.
 * Declares its own strongly-typed `input` contract; `ctx.data` is statically typed
 * and runtime-validated before `run()` executes.
 */
export const verifyHandler = defineHandler({
  input: z.object({
    changedFiles: z
      .array(z.string())
      .default([])
      .describe("Optional list of modified files reported by the implementation stage"),
  }),
  async run(ctx) {
    // Nothing changed, so there is nothing to verify or approve: end the run here.
    if (ctx.data.changedFiles.length === 0) {
      return {
        action: "finish",
        summary: "Nothing to verify",
        reason: "The implementation stage reported no changed files",
      };
    }

    // Ask a person, durably: the node waits for the answer, then the handler replays and
    // `ctx.ask` returns the typed values. Side effects before it belong in `ctx.step`.
    const { checks } = await ctx.ask("verify-scope", {
      question: "Which checks should run against this change?",
      fields: {
        checks: field.multiSelect("Checks", ["unit", "e2e", "lint"], { defaultValue: ["unit"] }),
      },
    });

    const env = await ctx.step("create-env", () => ({ envId: `verify-${ctx.run.id}` }));
    await ctx.defer(releaseVerifyEnv, { envId: env.envId });

    const info = await ctx.step("collect-info", () => ({
      runId: ctx.run.id,
      branch: ctx.run.branchName ?? "unknown",
      changedFileCount: ctx.data.changedFiles.length,
      checks,
      checkedAt: new Date().toISOString(),
    }));

    // Replace with an actual external status check (e.g. CI job or deployment health).
    const ready = await ctx.waitUntil(
      "check-ready",
      { intervalMs: 30_000, summary: "Waiting for verification check" },
      () => true,
    );

    ctx.logger.info("verification completed", { ...info, ready });

    return {
      action: "next",
      summary: `Verification passed on ${info.branch} (${info.changedFileCount} changed files)`,
      content: `Verified run \`${info.runId}\` at ${info.checkedAt}.`,
      metadata: info,
    };
  },
});
