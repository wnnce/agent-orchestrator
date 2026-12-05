import { defineProject } from "agent-orchestrator/sdk";

/**
 * The example project. Its id is the name of this directory; `env` is this directory's `.env`.
 * It has no repository, so each session and pipeline run works in an empty directory of its own.
 * A project that works on code names its repository:
 *
 *   repository: {
 *     url: "git@github.com:example/example-service.git",
 *     baseBranch: "main",
 *     committer: { name: "orchestrator-bot", email: "bot@example.com" },
 *     auth: { type: "ssh-key", privateKey: env.DEPLOY_KEY! },
 *   },
 */
export default defineProject(({ env }) => ({
  displayName: "Example Service",
  description:
    "Example project demonstrating the orchestrator's tasks, pipelines, tools and hooks.",
  routing: { keywords: ["example", "demo", "template"] },

  runtime: {
    type: "codex",
    reasoningEffort: "high",
    // An MCP server only when there is a token for it.
    ...(env.GITHUB_TOKEN
      ? {
          mcpServers: [
            {
              name: "github",
              url: "https://api.githubcopilot.com/mcp",
              headers: { Authorization: `Bearer ${env.GITHUB_TOKEN}` },
            },
          ],
        }
      : {}),
  },

  // Settings of the extensions that take part in the project's turns, by extension id.
  // `enabled: false` turns a built-in or shared extension off for this project.
  extensions: {
    "branch-info": { includeStatus: true },
  },
}));
