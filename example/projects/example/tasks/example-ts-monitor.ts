import { defineTask } from "agent-orchestrator/sdk";

/**
 * Example TypeScript task module.
 *
 * Contract:
 * 1. Default-export `defineTask({ ... })`, or an array of them.
 * 2. When a file exports several tasks, every task must specify a unique `id`.
 * 3. `run(ctx)` gets the project context acting as this execution: `ctx.project.env` / `vars`,
 *    `ctx.notify`, `ctx.artifacts`, `ctx.mcp`, `ctx.sessions`, `ctx.pipelines`, `ctx.memory`,
 *    `ctx.render`.
 * 4. `ctx.state` holds the task's state between executions; it is saved when `run` succeeds.
 *    An object `run` returns is recorded as the execution's summary.
 * 5. Helper files starting with `_` (e.g. `_helpers.ts`) are ignored by the task loader.
 */

interface PollState {
  lastCheckedAt?: string;
  lastDispatchedCount?: number;
}

interface HeartbeatState {
  runCount?: number;
  lastArtifactId?: string;
}

export default [
  // Zero-token deterministic polling -> start an agent session only when needed.
  defineTask<PollState>({
    id: "example-issue-poll",
    name: "Example TS Issue Poll",
    cron: "*/10 * * * *",
    timezone: "Asia/Shanghai",
    enabled: false,
    timeoutMs: 30_000,
    description:
      "Polls GitHub issues with zero LLM tokens and starts a project-default agent session only when actionable issues arrive.",
    async run(ctx) {
      // Values from the project's `.env`.
      const repo = ctx.project.env.GITHUB_REPO ?? "example/example-service";
      const token = ctx.project.env.GITHUB_TOKEN;
      if (!token) {
        ctx.logger.warn("GITHUB_TOKEN is not configured; skipping poll", { repo });
        return { skipped: true, reason: "missing_github_token" };
      }

      const since = ctx.state.get().lastCheckedAt;
      const now = new Date().toISOString();
      const query = new URLSearchParams({
        state: "open",
        labels: "issue:ready",
        ...(since ? { since } : {}),
      });

      // `ctx.http` traces the request as part of this execution, aborts with `ctx.signal` and
      // throws an `HttpError` on a status outside 2xx.
      const issues = await ctx.http.json<
        Array<{ number: number; title: string; html_url: string; pull_request?: unknown }>
      >(`https://api.github.com/repos/${repo}/issues?${query}`, {
        operation: "github.list_issues",
        headers: {
          Accept: "application/vnd.github+json",
          Authorization: `Bearer ${token}`,
        },
      });
      const actionable = issues.filter((item) => !item.pull_request);

      const startedSessions: string[] = [];
      for (const issue of actionable) {
        // Sessions use the project's runtime and model unless `runtime` / `model` are given.
        const started = await ctx.sessions.start({
          title: `dev(issue-#${issue.number}): ${issue.title}`,
          prompt: `Please investigate and resolve GitHub Issue #${issue.number} (${issue.html_url}):\n\n${issue.title}`,
          metadata: { issueNumber: issue.number, issueUrl: issue.html_url },
        });
        startedSessions.push(started.sessionId);
      }

      if (startedSessions.length > 0) {
        await ctx.notify({
          title: `${repo}：已为 ${startedSessions.length} 个 Issue 启动会话`,
          fields: [{ label: "检查起点", value: since ?? "首次检查" }],
          links: startedSessions.flatMap((sessionId) => {
            const url = ctx.studio.sessionUrl(sessionId);
            return url ? [{ label: sessionId, url }] : [];
          }),
        });
      }

      ctx.state.set({ lastCheckedAt: now, lastDispatchedCount: startedSessions.length });
      return {
        repo,
        checkedSince: since ?? null,
        startedCount: startedSessions.length,
        startedSessions,
      };
    },
  }),

  // Lightweight scheduled digest that persists an artifact and sends a notification.
  defineTask<HeartbeatState>({
    id: "example-daily-heartbeat",
    name: "Example TS Daily Heartbeat",
    cron: "0 10 * * 1-5",
    timezone: "Asia/Shanghai",
    enabled: false,
    description: "Writes a daily status artifact and posts a concise notification.",
    async run(ctx) {
      const runCount = (ctx.state.get().runCount ?? 0) + 1;
      // What the project's agents have saved to the project memory so far.
      const { memories } = ctx.memory.tree();
      const report = ctx.render(
        [
          "# Daily Heartbeat (#{{ runCount }})",
          "- Project: {{ project.id }}",
          "- Time: {{ now.local }}",
          "- Memories: {{ memories }} active",
        ].join("\n"),
        { runCount, memories: memories.active },
      );

      const artifact = await ctx.artifacts.create({
        kind: "daily-heartbeat",
        content: report,
        contentType: "text/markdown; charset=utf-8",
      });

      await ctx.notify({
        title: `${ctx.project.id} 每日心跳 #${runCount}`,
        fields: [
          { label: "记忆", value: `${memories.active} 条` },
          { label: "产物", value: artifact.id },
        ],
        body: report,
      });

      ctx.state.set({ runCount, lastArtifactId: artifact.id });
      return { runCount, artifactId: artifact.id };
    },
  }),
];
