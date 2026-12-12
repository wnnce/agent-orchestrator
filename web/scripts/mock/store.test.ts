import { describe, expect, test } from "bun:test";
import { MockApiStore } from "./store";

describe("MockApiStore", () => {
  test("serves projects, pipelines, runs, and overview without a backend", () => {
    const store = new MockApiStore();

    const projects = store.handle("GET", "/api/v1/projects");
    expect(projects?.status).toBe(200);
    expect((projects?.body as { projects: unknown[] }).projects).toHaveLength(1);

    const overview = store.handle("GET", "/api/v1/projects/demo-studio/overview");
    expect(overview?.status).toBe(200);
    expect(
      (overview?.body as { attention: { waitingHumanRuns: unknown[] } }).attention.waitingHumanRuns
        .length,
    ).toBeGreaterThanOrEqual(4);

    const run = store.handle("GET", "/api/v1/pipeline-runs/mock-agent-input");
    expect(run?.status).toBe(200);
    const detail = run?.body as {
      run: { status: string };
      nodeRuns: { humanWait?: { kind: string; question?: string } }[];
    };
    expect(detail.run.status).toBe("waiting_human");
    expect(detail.nodeRuns[0]?.humanWait?.kind).toBe("input");
    expect(detail.nodeRuns[0]?.humanWait?.question).toContain("\n");
  });

  test("handles pipeline respond and approve mutations in memory and resets cleanly", () => {
    const store = new MockApiStore();

    const respond = store.handle("POST", "/api/v1/pipeline-runs/mock-agent-input/respond", {
      values: { compatMode: "双写兼容 14 天", targets: ["staging-cn"] },
    });
    expect(respond?.status).toBe(200);
    const afterRespond = store.handle("GET", "/api/v1/pipeline-runs/mock-agent-input");
    expect((afterRespond?.body as { run: { status: string } }).run.status).toBe("running");

    const approve = store.handle("POST", "/api/v1/pipeline-runs/mock-human-node/approve", {
      data: { rollout: "canary (10%)" },
      humanNote: "Ship it",
    });
    expect(approve?.status).toBe(200);
    const afterApprove = store.handle("GET", "/api/v1/pipeline-runs/mock-human-node");
    expect((afterApprove?.body as { run: { status: string } }).run.status).toBe("completed");

    store.handle("POST", "/api/v1/__mock/reset");
    const resetRun = store.handle("GET", "/api/v1/pipeline-runs/mock-human-node");
    expect((resetRun?.body as { run: { status: string } }).run.status).toBe("waiting_human");
  });
});
