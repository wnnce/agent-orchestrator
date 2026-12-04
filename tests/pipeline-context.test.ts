import { describe, expect, it } from "bun:test";
import { humanReplyMessage } from "../src/features/pipelines/context.ts";

describe("humanReplyMessage", () => {
  it("hands an agent the answer to its question as JSON", () => {
    const msg = humanReplyMessage({
      kind: "input",
      question: "Pick target branch",
      values: { branch: "main", retries: 2 },
    });
    expect(msg).toContain("[Human Response]");
    expect(msg).toContain("Question: Pick target branch");
    expect(msg).toContain('"branch": "main"');
    expect(msg).toContain('"retries": 2');
  });

  it("tells an agent which proposal a person sent back and why", () => {
    const next = humanReplyMessage({
      kind: "revise",
      proposal: { action: "next", recordId: "pact_1" },
      feedback: "Cover the error path too",
    });
    expect(next).toContain("did not approve it yet");
    expect(next).toContain("Cover the error path too");

    const prev = humanReplyMessage({
      kind: "revise",
      proposal: {
        action: "prev",
        recordId: "pact_2",
        targetNodeId: "implement",
        loop: { edge: "review->implement", count: 3, max: 3 },
      },
      feedback: "The remaining nit is fine, move on",
    });
    expect(prev).toContain('`pipeline_prev` to "implement" was stopped by the loop limit');
    expect(prev).toContain("review->implement: 3/3");
    expect(prev).toContain("The remaining nit is fine, move on");
  });
});
