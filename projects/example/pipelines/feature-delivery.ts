import { definePipeline, field, node } from "../../../src/pipeline/index.ts";
import { releaseVerifyEnv, verifyHandler } from "./handlers/verify.ts";

const designPrompt = await Bun.file(new URL("./prompts/design.md", import.meta.url)).text();
const implementPrompt = await Bun.file(new URL("./prompts/implement.md", import.meta.url)).text();

/**
 * Example TypeScript Pipeline Template.
 * Demonstrates `definePipeline`, `defineHandler`, `defineCleanup` and the three `node.*`
 * constructors: `node.agent`, `node.code` and `node.human`. The run completes when the last node
 * (`approve`) is approved, or earlier when a node finishes it; either way the cleanups it
 * registered run before the run takes its final status.
 */
export default definePipeline({
  id: "feature-delivery",
  name: "Feature Delivery",
  description:
    "Minimal example pipeline showing design, implementation, typed TS verification, human approval, and completion.",
  enabled: true,
  cleanups: { releaseVerifyEnv },
  nodes: [
    node.agent({
      id: "design",
      name: "Design",
      prompt: designPrompt,
      gate: "manual",
      concurrency: 2,
    }),
    node.agent({
      id: "implement",
      name: "Implement",
      prompt: implementPrompt,
      gate: "auto",
      concurrency: 2,
      allowPrev: true,
      prevTargets: ["design"],
    }),
    node.code({
      id: "verify",
      name: "Verify",
      handler: verifyHandler,
      concurrency: 4,
      allowPrev: true,
      prevTargets: ["implement"],
    }),
    node.human({
      id: "approve",
      name: "Approve",
      // Filled in when approving, and merged into the data the node hands on
      fields: {
        rollout: field.select("Rollout", ["canary", "full"], { defaultValue: "canary" }),
      },
      allowPrev: true,
      prevTargets: ["implement"],
    }),
  ],
});
