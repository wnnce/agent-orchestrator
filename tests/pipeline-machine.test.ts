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

      const waiting = state("design", "waiting_confirmation", {
        nodeRun: { humanWait: { kind: "gate_approval", summary: "looks good" } },
      });
      const t = apply(
        { ...waiting, nodes, nodeRun: { ...waiting.nodeRun, nodeId: "review" } },
        { kind: "approve", handoff: { summary: "looks good" } },
      )!;
      expect(t.runPatch).toMatchObject({
        status: "settling",
        outcome: { kind: "completed", nodeId: "review", action: "human_approve" },
      });
      expect(t.nodeRunPatch?.clearHumanWait).toBe(true);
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
        statusSummary: "not needed",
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
    expect(t.nodeRunPatch?.humanWait).toEqual({
      kind: "loop_breaker",
      summary: "Loop breaker tripped on implement->design (2/2)",
      edge: "implement->design",
      loopCount: 2,
      maxLoops: 2,
      targetNodeId: "design",
      originalFeedback: "add tests",
    });
  });

  it("lets a person send work back past the loop limit", () => {
    const s = state("implement", "waiting_confirmation", {
      run: { loopCounts: { "implement->design": 5 } },
      nodeRun: {
        humanWait: {
          kind: "loop_breaker",
          summary: "Loop breaker tripped",
          edge: "implement->design",
          loopCount: 5,
          maxLoops: 2,
          targetNodeId: "design",
          originalFeedback: "fix it",
        },
      },
    });
    const t = apply(s, { kind: "reject", reason: "r", feedback: "f" })!;
    expect(t.record?.action).toBe("human_reject");
    expect(t.runPatch).toMatchObject({ currentNodeId: "design", status: "queued" });
    expect(t.nodeRunPatch?.clearHumanWait).toBe(true);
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

  describe("human wait semantics (gate_approval, needs_input, loop_breaker)", () => {
    it("forbids approve and reject on needs_input, and resumes agent with JSON response via respond", () => {
      const fields = [
        { name: "choice", label: "Choice", type: "select" as const, options: ["A", "B"] },
        { name: "limit", label: "Limit", type: "number" as const, min: 1, max: 10, integer: true },
      ];
      const askDecision = {
        action: "pipeline_request_input" as const,
        context: {
          summary: "Need clarification",
          question: "Which option and limit?",
          fields,
        },
      };
      const parked = apply(
        state("implement", "running", { nodeRun: { pendingDecision: askDecision } }),
        { kind: "turn_finished", turnId: "turn_agent", status: "completed" },
      )!;
      expect(parked.runPatch.status).toBe("waiting_confirmation");
      expect(parked.nodeRunPatch?.humanWait).toEqual({
        kind: "needs_input",
        summary: "Need clarification",
        question: "Which option and limit?",
        fields,
      });

      const waiting = state("implement", "waiting_confirmation", {
        nodeRun: { humanWait: parked.nodeRunPatch!.humanWait },
      });
      expect(() => apply(waiting, { kind: "approve", handoff: {} })).toThrow(PipelineConflictError);
      expect(() => apply(waiting, { kind: "reject", reason: "r", feedback: "f" })).toThrow(
        PipelineConflictError,
      );

      expect(() => apply(waiting, { kind: "respond", values: { choice: "A", limit: 99 } })).toThrow(
        PipelineValidationError,
      );

      const resumed = apply(waiting, {
        kind: "respond",
        values: { choice: "B", limit: 5 },
        actorId: "alice",
      })!;
      expect(resumed.runPatch).toMatchObject({ status: "running", clearStatusSummary: true });
      expect(resumed.nodeRunPatch).toMatchObject({
        status: "running",
        reminderSent: false,
        clearHumanWait: true,
      });
      expect(resumed.record).toMatchObject({
        action: "human_respond",
        actorType: "human",
        actorId: "alice",
        context: { values: { choice: "B", limit: 5 } },
      });
      expect(resumed.effects).toHaveLength(1);
      expect(resumed.effects[0]?.kind).toBe("send_user_response");
      if (resumed.effects[0]?.kind === "send_user_response") {
        expect(resumed.effects[0].sessionId).toBe("ses_1");
        expect(resumed.effects[0].message).toContain('"choice": "B"');
        expect(resumed.effects[0].message).toContain('"limit": 5');
      }
    });

    it("suspends TS node on ask command and requeues with saved stepState.asks on respond", () => {
      const fields = [{ name: "title", label: "Title", type: "text" as const }];
      const parked = apply(state("ci", "running"), {
        kind: "ask",
        askKey: "release_meta",
        summary: "Need release title",
        question: "Enter release title",
        fields,
        stepState: { asks: { release_meta: { status: "waiting", startedAt: NOW } } },
      })!;
      expect(parked.nodeRunPatch?.humanWait).toEqual({
        kind: "needs_input",
        summary: "Need release title",
        question: "Enter release title",
        fields,
        askKey: "release_meta",
      });

      const waiting = state("ci", "waiting_confirmation", {
        nodeRun: {
          humanWait: parked.nodeRunPatch!.humanWait,
          stepState: parked.nodeRunPatch!.stepState!,
        },
      });
      const resumed = apply(waiting, {
        kind: "respond",
        values: { title: "v2.0.0" },
        actorId: "bob",
      })!;
      expect(resumed.runPatch).toMatchObject({ status: "queued", clearStatusSummary: true });
      expect(resumed.nodeRunPatch).toMatchObject({
        status: "queued",
        clearHumanWait: true,
        stepState: {
          asks: {
            release_meta: {
              status: "answered",
              startedAt: NOW,
              answeredAt: NOW,
              actorId: "bob",
              values: { title: "v2.0.0" },
            },
          },
        },
      });
      expect(resumed.effects).toEqual([]);
    });

    it("forbids respond on gate_approval and forbids approve on loop_breaker", () => {
      const gateWaiting = state("design", "waiting_confirmation", {
        nodeRun: { humanWait: { kind: "gate_approval", summary: "Ready" } },
      });
      expect(() => apply(gateWaiting, { kind: "respond", values: { reply: "hi" } })).toThrow(
        PipelineConflictError,
      );

      const loopWaiting = state("implement", "waiting_confirmation", {
        nodeRun: {
          humanWait: {
            kind: "loop_breaker",
            summary: "Cap hit",
            edge: "implement->design",
            loopCount: 2,
            maxLoops: 2,
            targetNodeId: "design",
          },
        },
      });
      expect(() => apply(loopWaiting, { kind: "approve", handoff: {} })).toThrow(
        PipelineConflictError,
      );

      const guided = apply(loopWaiting, {
        kind: "respond",
        values: { reply: "Reconsider and advance" },
      })!;
      expect(guided.runPatch.status).toBe("running");
      expect(guided.effects[0]?.kind).toBe("send_user_response");

      // TS loop_breaker has no sessionId -> respond is forbidden
      const tsLoopWaiting = state("ci", "waiting_confirmation", {
        nodeRun: {
          sessionId: undefined,
          humanWait: {
            kind: "loop_breaker",
            summary: "Cap hit",
            edge: "ci->implement",
            loopCount: 2,
            maxLoops: 2,
            targetNodeId: "implement",
          },
        },
      });
      expect(() => apply(tsLoopWaiting, { kind: "respond", values: { reply: "hi" } })).toThrow(
        PipelineConflictError,
      );
    });

    it("parks interrupted turns and system_fallback as needs_input", () => {
      const interrupted = apply(state("implement", "running"), {
        kind: "turn_finished",
        turnId: "turn_agent",
        status: "interrupted",
      })!;
      expect(interrupted.nodeRunPatch?.humanWait?.kind).toBe("needs_input");

      const fallback = apply(state("implement", "running", { nodeRun: { reminderSent: true } }), {
        kind: "turn_finished",
        turnId: "turn_agent",
        status: "completed",
        output: "forgot",
      })!;
      expect(fallback.nodeRunPatch?.humanWait?.kind).toBe("needs_input");
    });

    it("validates node.human fields on approve and merges them into handoff data", () => {
      const fields = [
        { name: "env", label: "Env", type: "select" as const, options: ["staging", "prod"] },
        {
          name: "replicas",
          label: "Replicas",
          type: "number" as const,
          min: 1,
          max: 5,
          integer: true,
        },
      ];
      const nodes = [
        node({ id: "approve", executor: "human", gate: "manual" }),
        node({ id: "deploy", executor: "ts" }),
      ];
      const base = state("design", "waiting_confirmation");
      const waiting: PipelineMachineState = {
        ...base,
        nodes,
        run: { ...base.run, currentNodeId: "approve" },
        nodeRun: {
          ...base.nodeRun,
          nodeId: "approve",
          executorType: "human",
          humanWait: { kind: "gate_approval", summary: "Approve deploy", fields },
        },
      };
      expect(() => apply(waiting, { kind: "approve", handoff: {}, data: { env: "prod" } })).toThrow(
        PipelineValidationError,
      );
      const approved = decide(
        waiting,
        { kind: "approve", handoff: {}, data: { env: "prod", replicas: 3 } },
        {
          now: NOW,
          newRecordId: "pact_1",
          newNodeRunId: "pnr_next",
          resolveNodeData: (_id, raw) => raw ?? {},
        },
      )!;
      expect(approved.newNodeRun?.inputContext).toEqual({ env: "prod", replicas: 3 });
    });

    it("enters a human node with the approval form from its snapshot", () => {
      const fields = [{ name: "env", label: "Env", type: "text" as const }];
      const nodes = [
        node({ id: "design", executor: "agent" }),
        node({ id: "approve", executor: "human", gate: "manual", fields }),
      ];
      const base = state("design", "running");
      const advanced = apply(
        { ...base, nodes },
        { kind: "ts_result", result: { action: "next", summary: "s", content: "c" } },
      )!;
      expect(advanced.newNodeRun?.humanWait).toEqual({
        kind: "gate_approval",
        summary: 'Waiting for human approval at "approve"',
        fields,
      });
    });
  });
});
