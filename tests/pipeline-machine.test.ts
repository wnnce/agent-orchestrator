import { describe, expect, it } from "bun:test";
import {
  PipelineConflictError,
  PipelineValidationError,
  decide,
  type PipelineCommand,
  type PipelineMachineState,
  type PipelineNodeRunRecord,
  type PipelineNodeSnapshot,
  type PipelineRunRecord,
} from "../src/pipeline/index.ts";

const NOW = "2026-11-26T10:00:00.000Z";
const ENV = { now: NOW, newRecordId: "pact_new", newNodeRunId: "pnr_new" };

function node(overrides: Partial<PipelineNodeSnapshot> & { id: string }): PipelineNodeSnapshot {
  return {
    name: overrides.id,
    executor: "agent",
    gate: "auto",
    allowPrev: false,
    prevTargets: [],
    maxLoops: 3,
    allowFinish: false,
    ...overrides,
  };
}

const NODES: readonly PipelineNodeSnapshot[] = [
  node({ id: "design", gate: "manual", allowFinish: true }),
  node({ id: "implement", allowPrev: true, prevTargets: ["design"], maxLoops: 2 }),
  node({ id: "ci", executor: "ts", allowFinish: true }),
];

function state(
  nodeId: string,
  status: PipelineNodeRunRecord["status"],
  overrides?: { run?: Partial<PipelineRunRecord>; nodeRun?: Partial<PipelineNodeRunRecord> },
): PipelineMachineState {
  const executor = NODES.find((n) => n.id === nodeId)!.executor;
  return {
    nodes: NODES,
    run: {
      runId: "prun_1",
      projectId: "p1",
      pipelineId: "delivery",
      pipelineVersion: 1,
      title: "Run",
      data: {},
      metadata: {},
      currentNodeId: nodeId,
      status,
      workspaceStatus: "active",
      loopCounts: {},
      activeNodeRunId: "pnr_1",
      latestNodeOutputs: {},
      createdBy: "api",
      stateVersion: 4,
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides?.run,
    },
    nodeRun: {
      nodeRunId: "pnr_1",
      runId: "prun_1",
      projectId: "p1",
      pipelineId: "delivery",
      nodeId,
      attempt: 1,
      sequence: 1,
      executorType: executor,
      status,
      inputContext: {},
      stepState: {},
      pollCount: 0,
      reminderSent: false,
      sessionId: "ses_1",
      agentTurnId: "turn_agent",
      startedAt: "2026-11-26T09:59:00.000Z",
      createdAt: NOW,
      updatedAt: NOW,
      ...overrides?.nodeRun,
    },
  };
}

function apply(s: PipelineMachineState, command: PipelineCommand) {
  return decide(s, command, ENV);
}

const next = {
  action: "pipeline_next" as const,
  context: { summary: "done", content: "work" },
};

describe("pipeline state machine", () => {
  describe("a failed run", () => {
    const failed = state("implement", "failed");

    it("refuses flow actions, so chatting with its session cannot move it", () => {
      expect(() => apply(failed, { kind: "register_decision", decision: next })).toThrow(
        PipelineConflictError,
      );
      expect(
        apply(failed, { kind: "turn_finished", turnId: "turn_user", status: "completed" }),
      ).toBeNull();
      expect(() => apply(failed, { kind: "approve", handoff: {} })).toThrow(PipelineConflictError);
    });

    it("can be retried as a new attempt of the same node", () => {
      const t = apply(failed, { kind: "retry", preserveStepState: false })!;
      expect(t.runPatch).toMatchObject({ status: "queued", activeNodeRunId: "pnr_new" });
      expect(t.newNodeRun).toMatchObject({ nodeId: "implement", status: "queued" });
      expect(t.record?.action).toBe("human_retry");
    });
  });

  it("applies an agent's next on a manual gate as a wait for confirmation", () => {
    const s = state("design", "running", { nodeRun: { pendingDecision: next } });
    const t = apply(s, { kind: "turn_finished", turnId: "turn_agent", status: "completed" })!;
    expect(t.runPatch.status).toBe("waiting_confirmation");
    expect(t.nodeRunPatch).toMatchObject({
      status: "waiting_confirmation",
      clearPendingDecision: true,
    });
    expect(t.record).toMatchObject({ action: "pipeline_next", toNodeId: "design" });
    expect(t.newNodeRun).toBeUndefined();
  });

  it("advances an auto node, archives its session and hands its context on", () => {
    const s = state("implement", "running", { nodeRun: { pendingDecision: next } });
    const t = apply(s, { kind: "turn_finished", turnId: "turn_agent", status: "completed" })!;
    expect(t.runPatch).toMatchObject({ currentNodeId: "ci", status: "queued" });
    expect(t.newNodeRun).toMatchObject({
      nodeId: "ci",
      triggeredByRecordId: "pact_new",
      inputContext: {},
    });
    expect(t.record?.context).toEqual(next.context);
    expect(t.effects).toEqual([{ kind: "archive_session", sessionId: "ses_1" }]);
  });

  describe("ending the flow", () => {
    it("ends it when the last node goes on, and settles the run", () => {
      const t = apply(state("ci", "running"), {
        kind: "ts_result",
        result: { action: "next", summary: "green", content: "ok" },
      })!;
      expect(t.runPatch).toMatchObject({
        status: "settling",
        statusSummary: "green",
        outcome: { kind: "completed", nodeId: "ci", action: "pipeline_next", actorType: "ts" },
      });
      expect(t.runPatch.finishedAt).toBeUndefined();
      expect(t.newNodeRun).toBeUndefined();
      expect(t.nodeRunPatch).toMatchObject({ status: "completed", finalAction: "pipeline_next" });
      expect(t.record).toMatchObject({ action: "pipeline_next", toStatus: "settling" });
      expect(t.effects).toEqual([
        { kind: "archive_session", sessionId: "ses_1" },
        { kind: "start_settle" },
      ]);
    });

    it("ends it when a code node finishes, without going on", () => {
      const t = apply(state("ci", "running"), {
        kind: "ts_result",
        result: { action: "finish", summary: "nothing to do", reason: "already fixed" },
      })!;
      expect(t.runPatch).toMatchObject({
        status: "settling",
        outcome: { kind: "finished", nodeId: "ci", reason: "already fixed", actorType: "ts" },
      });
      expect(t.record).toMatchObject({ action: "pipeline_finish", toStatus: "settling" });
    });

    it("lets an agent finish only on a node that allows it, regardless of a manual gate", () => {
      const finish = {
        action: "pipeline_finish" as const,
        context: { summary: "no change needed", reason: "duplicate" },
      };
      expect(() =>
        apply(state("implement", "running"), { kind: "register_decision", decision: finish }),
      ).toThrow(PipelineValidationError);

      const s = state("design", "running", { nodeRun: { pendingDecision: finish } });
      const t = apply(s, { kind: "turn_finished", turnId: "turn_agent", status: "completed" })!;
      expect(t.runPatch).toMatchObject({
        status: "settling",
        outcome: { kind: "finished", actorType: "agent" },
      });
      expect(t.effects).toEqual([
        { kind: "archive_session", sessionId: "ses_1" },
        { kind: "start_settle" },
      ]);
    });

    it("ends it on approval when the last node has a manual gate", () => {
      const nodes = [node({ id: "design" }), node({ id: "review", gate: "manual" })];
      const parked = apply(
        {
          ...state("design", "running"),
          nodes,
          nodeRun: {
            ...state("design", "running").nodeRun,
            nodeId: "review",
            pendingDecision: next,
          },
        },
        { kind: "turn_finished", turnId: "turn_agent", status: "completed" },
      )!;
      expect(parked.runPatch.status).toBe("waiting_confirmation");

      const waiting = state("design", "waiting_confirmation");
      const t = apply(
        { ...waiting, nodes, nodeRun: { ...waiting.nodeRun, nodeId: "review" } },
        { kind: "approve", handoff: { summary: "looks good" } },
      )!;
      expect(t.runPatch).toMatchObject({
        status: "settling",
        outcome: { kind: "completed", nodeId: "review", action: "human_approve" },
      });
    });

    it("lets a person finish or cancel from any open state, stopping the node", () => {
      const finished = apply(state("ci", "running"), {
        kind: "finish",
        summary: "done by hand",
        actorId: "alice",
      })!;
      expect(finished.runPatch).toMatchObject({
        status: "settling",
        outcome: { kind: "finished", action: "human_finish", actorId: "alice" },
      });
      expect(finished.runPatch.latestNodeOutputs).toBeUndefined();
      expect(finished.effects).toContainEqual({
        kind: "stop_node",
        nodeRunId: "pnr_1",
        sessionId: "ses_1",
      });

      const cancelled = apply(state("ci", "waiting"), { kind: "cancel", reason: "not needed" })!;
      expect(cancelled.runPatch).toMatchObject({
        status: "settling",
        outcome: { kind: "cancelled", action: "human_cancel", summary: "not needed" },
      });
      expect(cancelled.nodeRunPatch).toMatchObject({ status: "cancelled" });
      expect(cancelled.effects).toContainEqual({ kind: "start_settle" });

      const fromFailed = apply(state("implement", "failed"), { kind: "finish", summary: "skip" })!;
      expect(fromFailed.nodeRunPatch).toBeUndefined();
      expect(fromFailed.runPatch.status).toBe("settling");
    });

    it("refuses flow commands once the flow has ended", () => {
      const settling = state("ci", "completed", { run: { status: "settling" } });
      for (const command of [
        { kind: "cancel", reason: "x" },
        { kind: "finish", summary: "x" },
        { kind: "approve", handoff: {} },
        { kind: "retry", preserveStepState: false },
      ] as const) {
        expect(() => apply(settling, command)).toThrow(PipelineConflictError);
      }
      expect(() =>
        apply(state("ci", "completed", { run: { status: "completed" } }), {
          kind: "cancel",
          reason: "x",
        }),
      ).toThrow(PipelineConflictError);
    });

    it("moves a settled run to the final status its outcome calls for", () => {
      const outcome = {
        nodeId: "ci",
        action: "human_cancel" as const,
        actorType: "human" as const,
        summary: "not needed",
        at: NOW,
      };
      const cancelled = apply(
        state("ci", "cancelled", {
          run: { status: "settling", outcome: { ...outcome, kind: "cancelled" } },
        }),
        { kind: "settled", cleanups: { done: 1, failed: 1 } },
      )!;
      expect(cancelled.runPatch).toEqual({
        status: "cancelled",
        statusSummary: "not needed (1 cleanup failed)",
        finishedAt: NOW,
      });
      expect(cancelled.record).toMatchObject({ action: "system_settled", toStatus: "cancelled" });

      const finished = apply(
        state("ci", "completed", {
          run: { status: "settling", outcome: { ...outcome, kind: "finished" } },
        }),
        { kind: "settled", cleanups: { done: 0, failed: 0 } },
      )!;
      expect(finished.runPatch).toMatchObject({ status: "completed", statusSummary: "not needed" });
      expect(() =>
        apply(state("ci", "running"), { kind: "settled", cleanups: { done: 0, failed: 0 } }),
      ).toThrow(PipelineConflictError);
    });
  });

  it("stops an agent from sending work back more often than maxLoops", () => {
    const prev = {
      action: "pipeline_prev" as const,
      context: { reason: "missing tests", feedback: "add tests" },
    };
    const s = state("implement", "running", {
      run: { loopCounts: { "implement->design": 1 } },
      nodeRun: { pendingDecision: prev },
    });
    const t = apply(s, { kind: "turn_finished", turnId: "turn_agent", status: "completed" })!;
    expect(t.record?.action).toBe("system_loop_breaker");
    expect(t.runPatch).toMatchObject({
      status: "waiting_confirmation",
      loopCounts: { "implement->design": 2 },
    });
  });

  it("lets a person send work back past the loop limit", () => {
    const s = state("implement", "waiting_confirmation", {
      run: { loopCounts: { "implement->design": 5 } },
    });
    const t = apply(s, { kind: "reject", reason: "r", feedback: "f" })!;
    expect(t.record?.action).toBe("human_reject");
    expect(t.runPatch).toMatchObject({ currentNodeId: "design", status: "queued" });
  });

  it("rejects an invalid flow action when it is registered", () => {
    expect(() =>
      apply(state("design", "running"), {
        kind: "register_decision",
        decision: { action: "pipeline_prev", context: { reason: "r", feedback: "f" } },
      }),
    ).toThrow(PipelineValidationError);
  });

  it("accepts one flow action per turn", () => {
    const s = state("implement", "running", { nodeRun: { pendingDecision: next } });
    expect(() => apply(s, { kind: "register_decision", decision: next })).toThrow(
      "already been registered",
    );
  });

  describe("a finished turn without a flow action", () => {
    it("is ignored when a person was chatting", () => {
      const s = state("design", "waiting_confirmation");
      expect(
        apply(s, { kind: "turn_finished", turnId: "turn_user", status: "completed" }),
      ).toBeNull();
    });

    it("drops a flow action registered in a turn that failed", () => {
      const s = state("design", "waiting_confirmation", {
        nodeRun: { pendingDecision: { ...next, turnId: "turn_user" } },
      });
      const t = apply(s, { kind: "turn_finished", turnId: "turn_user", status: "failed" })!;
      expect(t.nodeRunPatch).toEqual({ clearPendingDecision: true });
      expect(t.runPatch).toEqual({});
    });

    it("reminds the agent once, then waits for a person", () => {
      const first = apply(state("implement", "running"), {
        kind: "turn_finished",
        turnId: "turn_agent",
        status: "completed",
      })!;
      expect(first.nodeRunPatch).toEqual({ reminderSent: true });
      expect(first.effects).toEqual([{ kind: "send_reminder", sessionId: "ses_1" }]);

      const reminded = state("implement", "running", { nodeRun: { reminderSent: true } });
      const second = apply(reminded, {
        kind: "turn_finished",
        turnId: "turn_agent",
        status: "completed",
        output: "forgot",
      })!;
      expect(second.record).toMatchObject({
        action: "system_fallback",
        context: { content: "forgot" },
      });
      expect(second.runPatch.status).toBe("waiting_confirmation");
    });
  });

  it("fails a node that was running when the service restarted", () => {
    for (const nodeId of ["ci", "implement"]) {
      const t = apply(state(nodeId, "running"), { kind: "recover_after_restart" })!;
      expect(t.runPatch).toMatchObject({ status: "failed", statusSummary: "runtime_restarted" });
      expect(t.nodeRunPatch?.errorMessage).toBe("runtime_restarted");
    }
    expect(apply(state("ci", "waiting"), { kind: "recover_after_restart" })).toBeNull();
  });

  it("only claims queued nodes", () => {
    expect(apply(state("ci", "queued"), { kind: "claim" })?.effects).toEqual([
      { kind: "launch_node" },
    ]);
    expect(() => apply(state("ci", "running"), { kind: "claim" })).toThrow(PipelineConflictError);
  });
});
