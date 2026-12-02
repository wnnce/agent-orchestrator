import { PipelineConflictError, PipelineValidationError } from "./errors.ts";
import {
  DEFAULT_REPLY_FIELDS,
  formatHumanResponseMessage,
  resolveInputFields,
  validateFieldValues,
  type PipelineInputField,
} from "./input-fields.ts";
import {
  isFlowOpen,
  type NewPipelineActionRecord,
  type NewPipelineNodeRun,
  type PipelineActionContextPayload,
  type PipelineActionName,
  type PipelineActorType,
  type PipelineAgentDecision,
  type PipelineFlowActionName,
  type PipelineHumanWait,
  type PipelineNodeRunPatch,
  type PipelineNodeRunRecord,
  type PipelineNodeRunStatus,
  type PipelineNodeSnapshot,
  type PipelineOutcomeKind,
  type PipelineRunOutcome,
  type PipelineRunRecord,
  type PipelineRunStatePatch,
  type PipelineRunStatus,
  type PipelineStepState,
  type PipelineTsResult,
} from "./types.ts";

/**
 * The pipeline state machine: given a run, its active node run and the revision the run is bound
 * to, it decides what a command changes. It does no IO. The engine stores the returned write in
 * one transaction and then carries out the returned effects.
 */

export interface PipelineMachineState {
  readonly run: PipelineRunRecord;
  /** The run's active node run. */
  readonly nodeRun: PipelineNodeRunRecord;
  /** The nodes of the revision the run is bound to. */
  readonly nodes: readonly PipelineNodeSnapshot[];
}

/** Values a transition needs from outside, passed in so that `decide` stays deterministic. */
export interface PipelineMachineEnv {
  readonly now: string;
  readonly newRecordId: string;
  readonly newNodeRunId: string;
  /**
   * Resolves and validates the target node's strong-typed `data` payload:
   * - `"advance"`: validates `rawData` against the target node's declared `input` schema (else `{}`).
   * - `"rework"`: inherits the target node's latest validated `data`, shallow-merges `rawData`,
   *   and validates against the target node's declared `input` schema (else `{}`).
   */
  readonly resolveNodeData?:
    | ((
        nodeId: string,
        rawData: Record<string, unknown> | undefined,
        mode: "advance" | "rework",
      ) => Record<string, unknown>)
    | undefined;
  /** Returns optional declared form fields for a `node.human` checkpoint. */
  readonly humanFieldsFor?:
    ((nodeId: string) => readonly PipelineInputField[] | undefined) | undefined;
}

export type PipelineCommand =
  /** The scheduler starts a queued node. */
  | { readonly kind: "claim" }
  /** A TS node's `waitUntil` condition is not met yet. */
  | {
      readonly kind: "suspend";
      readonly nextPollAt: string;
      readonly summary?: string | undefined;
      readonly stepState: PipelineStepState;
    }
  /** A TS node's `ctx.ask` needs structured input from a human before continuing. */
  | {
      readonly kind: "ask";
      readonly askKey: string;
      readonly summary: string;
      readonly question: string;
      readonly fields: readonly PipelineInputField[];
      readonly stepState: PipelineStepState;
    }
  /** A waiting TS node is due for another poll, or was signalled. */
  | { readonly kind: "wake"; readonly reason: "poll_due" | "signal" }
  /** An agent called a flow action; it is kept until the turn finishes. */
  | { readonly kind: "register_decision"; readonly decision: PipelineAgentDecision }
  /** A turn on the node's session finished. */
  | {
      readonly kind: "turn_finished";
      readonly turnId: string;
      readonly status: "completed" | "failed" | "interrupted";
      readonly output?: string | undefined;
      readonly error?: string | undefined;
    }
  /** A TS handler returned a flow result. */
  | { readonly kind: "ts_result"; readonly result: PipelineTsResult }
  /** The node's executor failed outside the agent's or handler's own decision. */
  | { readonly kind: "fail"; readonly actorType: "system" | "ts"; readonly reason: string }
  | {
      readonly kind: "approve";
      /** What the approved node hands to the next one. */
      readonly handoff: PipelineActionContextPayload;
      readonly humanNote?: string | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
      readonly actorId?: string | undefined;
    }
  /** A person answers a `needs_input` form or sends guidance on an agent `loop_breaker`. */
  | {
      readonly kind: "respond";
      readonly values: Record<string, unknown>;
      readonly actorId?: string | undefined;
    }
  | {
      readonly kind: "reject";
      readonly reason: string;
      readonly feedback: string;
      readonly targetNodeId?: string | undefined;
      readonly data?: Record<string, unknown> | undefined;
      readonly metadata?: Record<string, unknown> | undefined;
      readonly actorId?: string | undefined;
    }
  | {
      readonly kind: "retry";
      readonly preserveStepState: boolean;
      readonly actorId?: string | undefined;
    }
  /** A person ends the run: it has reached a conclusion, nothing is left to do. */
  | {
      readonly kind: "finish";
      readonly summary: string;
      readonly reason?: string | undefined;
      readonly actorId?: string | undefined;
    }
  /** A person gives the run up. */
  | { readonly kind: "cancel"; readonly reason: string; readonly actorId?: string | undefined }
  /** Every cleanup of a settling run has run (or given up) and its workspace is gone. */
  | {
      readonly kind: "settled";
      readonly cleanups: { readonly done: number; readonly failed: number };
    }
  /** The service restarted while the node was running. */
  | { readonly kind: "recover_after_restart" };

export type PipelineEffect =
  /** Prepare the workspace and start the claimed node's agent session or TS handler. */
  | { readonly kind: "launch_node" }
  /** Ask the agent, once, to call a flow action it forgot. */
  | { readonly kind: "send_reminder"; readonly sessionId: string }
  /** Deliver a human's structured response or loop-breaker guidance as a new turn on the agent session. */
  | { readonly kind: "send_user_response"; readonly sessionId: string; readonly message: string }
  /** Abort a running TS handler or interrupt the node's agent turn. */
  | { readonly kind: "stop_node"; readonly nodeRunId: string; readonly sessionId?: string }
  /** Make a finished node's session read-only. The shared workspace stays. */
  | { readonly kind: "archive_session"; readonly sessionId: string }
  /**
   * Start settling the run now. Only a hint: a settling run is picked up again from the store
   * after a restart or when a cleanup retry is due.
   */
  | { readonly kind: "start_settle" };

export interface PipelineTransition {
  readonly runPatch: PipelineRunStatePatch;
  readonly nodeRunPatch?: PipelineNodeRunPatch | undefined;
  readonly newNodeRun?: NewPipelineNodeRun | undefined;
  readonly record?: NewPipelineActionRecord | undefined;
  readonly effects: readonly PipelineEffect[];
}

export const RUNTIME_RESTARTED = "runtime_restarted";

/** Decides a command. Returns null when it changes nothing; throws when the state forbids it. */
export function decide(
  state: PipelineMachineState,
  command: PipelineCommand,
  env: PipelineMachineEnv,
): PipelineTransition | null {
  const { run, nodeRun } = state;
  switch (command.kind) {
    case "claim":
      requireNodeStatus(nodeRun, ["queued"], "start");
      return {
        runPatch: { status: "running", clearStatusSummary: true },
        nodeRunPatch: { status: "running", startedAt: nodeRun.startedAt ?? env.now },
        effects: [{ kind: "launch_node" }],
      };

    case "suspend":
      requireNodeStatus(nodeRun, ["running"], "suspend");
      return {
        runPatch: {
          status: "waiting",
          statusSummary: command.summary ?? `Waiting until ${command.nextPollAt}`,
        },
        nodeRunPatch: {
          status: "waiting",
          nextPollAt: command.nextPollAt,
          pollCount: nodeRun.pollCount + 1,
          stepState: command.stepState,
        },
        effects: [],
      };

    case "ask": {
      requireNodeStatus(nodeRun, ["running"], "ask for input on");
      const fields = resolveInputFields(command.fields);
      const question = command.question.trim();
      const summary = command.summary.trim() || question;
      return park(
        state,
        "pipeline_request_input",
        "ts",
        { summary, question, fields },
        question,
        { kind: "needs_input", summary, question, fields, askKey: command.askKey },
        env,
        command.stepState,
      );
    }

    case "wake":
      requireNodeStatus(nodeRun, ["waiting"], "wake");
      return {
        runPatch: { status: "queued", clearStatusSummary: true },
        nodeRunPatch: { status: "queued", clearNextPollAt: true },
        effects: [],
      };

    case "register_decision": {
      requireNodeStatus(nodeRun, ["running", "waiting_confirmation"], "accept a flow action on");
      if (nodeRun.pendingDecision) {
        throw new PipelineConflictError(
          `A flow transition action (${nodeRun.pendingDecision.action}) has already been registered for this turn. Complete your response without calling another flow action.`,
        );
      }
      validateFlowAction(state, command.decision.action, command.decision.context, env);
      return {
        runPatch: {},
        nodeRunPatch: { pendingDecision: command.decision },
        effects: [],
      };
    }

    case "turn_finished":
      return decideTurnFinished(state, command, env);

    case "ts_result": {
      requireNodeStatus(nodeRun, ["running"], "apply a TS result to");
      const decision = tsResultToDecision(command.result);
      return applyFlowAction(state, "ts", decision.action, decision.context, env);
    }

    case "fail":
      requireNodeStatus(nodeRun, ["running"], "fail");
      return failNode(state, command.actorType, command.reason, env);

    case "approve": {
      requireRunStatus(run, "waiting_confirmation", "approve");
      if (nodeRun.humanWait?.kind !== "gate_approval") {
        const kind = nodeRun.humanWait?.kind ?? "unknown";
        throw new PipelineConflictError(
          `cannot approve pipeline run ${run.runId}: node "${nodeRun.nodeId}" is waiting for "${kind}", not "gate_approval"`,
        );
      }
      const validatedFields = nodeRun.humanWait.fields
        ? validateFieldValues(nodeRun.humanWait.fields, command.data ?? {})
        : undefined;
      const effectiveData =
        validatedFields !== undefined
          ? { ...(command.data ?? {}), ...validatedFields }
          : command.data;
      const mergedData =
        effectiveData !== undefined
          ? { ...(command.handoff.data ?? {}), ...effectiveData }
          : command.handoff.data;
      const mergedMetadata =
        command.metadata !== undefined
          ? { ...(command.handoff.metadata ?? {}), ...command.metadata }
          : command.handoff.metadata;
      const context: PipelineActionContextPayload = {
        ...command.handoff,
        summary:
          command.handoff.summary ||
          nodeRun.outputSummary ||
          `Approved at node "${currentNode(state).node.name}"`,
        ...(mergedData !== undefined ? { data: mergedData } : {}),
        ...(mergedMetadata !== undefined ? { metadata: mergedMetadata } : {}),
        ...(command.humanNote?.trim() ? { humanNote: command.humanNote.trim() } : {}),
      };
      return advance(state, "human_approve", "human", context, env, command.actorId);
    }

    case "respond":
      return respond(state, command, env);

    case "reject": {
      requireRunStatus(run, "waiting_confirmation", "reject");
      const wait = nodeRun.humanWait;
      if (wait?.kind !== "gate_approval" && wait?.kind !== "loop_breaker") {
        throw new PipelineConflictError(
          `cannot reject pipeline run ${run.runId}: node "${nodeRun.nodeId}" is waiting for "${wait?.kind ?? "unknown"}"; use respond, finish, or cancel instead`,
        );
      }
      const target = resolvePrevTarget(
        state,
        command.targetNodeId ?? (wait.kind === "loop_breaker" ? wait.targetNodeId : undefined),
      );
      const context: PipelineActionContextPayload = {
        reason: command.reason,
        feedback: command.feedback,
        targetNodeId: target.id,
        humanNote: command.feedback,
        ...(command.data !== undefined ? { data: command.data } : {}),
        ...(command.metadata !== undefined ? { metadata: command.metadata } : {}),
      };
      // A person's decision to send work back is never stopped by the loop breaker.
      return routeBack(state, target, "human_reject", "human", context, env, command.actorId);
    }

    case "retry":
      requireRunStatus(run, "failed", "retry");
      return retry(state, command.preserveStepState, env, command.actorId);

    case "finish":
      requireFlowOpen(run);
      return endFlow(
        state,
        {
          kind: "finished",
          action: "human_finish",
          actorType: "human",
          actorId: command.actorId,
          summary: command.summary,
          reason: command.reason,
        },
        {
          summary: command.summary,
          ...(command.reason ? { reason: command.reason } : {}),
        },
        env,
      );

    case "cancel":
      requireFlowOpen(run);
      return endFlow(
        state,
        {
          kind: "cancelled",
          action: "human_cancel",
          actorType: "human",
          actorId: command.actorId,
          summary: command.reason,
          reason: command.reason,
        },
        { reason: command.reason, summary: command.reason },
        env,
      );

    case "settled":
      requireRunStatus(run, "settling", "settle");
      return settled(state, command.cleanups, env);

    case "recover_after_restart":
      if (nodeRun.status !== "running") return null;
      // Whatever the node was doing may or may not have reached the outside world (a TS step can
      // finish its side effect before its result is saved), so a person decides whether to retry.
      return failNode(state, "system", RUNTIME_RESTARTED, env);
  }
}

/** Initial records of a new run: the first node is entered right away. */
export function planNewRun(params: {
  readonly run: Omit<
    PipelineRunRecord,
    | "currentNodeId"
    | "status"
    | "activeNodeRunId"
    | "statusSummary"
    | "workspaceStatus"
    | "loopCounts"
    | "latestNodeOutputs"
    | "stateVersion"
  >;
  readonly firstNode: PipelineNodeSnapshot;
  readonly firstNodeHumanFields?: readonly PipelineInputField[] | undefined;
  readonly nodeRunId: string;
}): { readonly run: PipelineRunRecord; readonly firstNodeRun: NewPipelineNodeRun } {
  const { run, firstNode, firstNodeHumanFields, nodeRunId } = params;
  const entered = enterNode(
    { runId: run.runId, projectId: run.projectId, pipelineId: run.pipelineId },
    firstNode,
    nodeRunId,
    { inputContext: { ...run.data }, humanFields: firstNodeHumanFields },
    run.createdAt,
  );
  return {
    run: {
      ...run,
      currentNodeId: firstNode.id,
      status: entered.runStatus,
      ...(entered.statusSummary ? { statusSummary: entered.statusSummary } : {}),
      activeNodeRunId: nodeRunId,
      workspaceStatus: "none",
      loopCounts: {},
      latestNodeOutputs: {},
      stateVersion: 0,
    },
    firstNodeRun: entered.nodeRun,
  };
}

function decideTurnFinished(
  state: PipelineMachineState,
  command: Extract<PipelineCommand, { kind: "turn_finished" }>,
  env: PipelineMachineEnv,
): PipelineTransition | null {
  const { nodeRun } = state;
  if (nodeRun.status !== "running" && nodeRun.status !== "waiting_confirmation") return null;

  const pending = nodeRun.pendingDecision;
  const decision =
    pending && (!pending.turnId || pending.turnId === command.turnId) ? pending : undefined;
  if (command.status === "completed" && decision) {
    return applyFlowAction(state, "agent", decision.action, decision.context, env);
  }

  // Only the turns the engine started drive the node. A person's follow-up chat changes nothing,
  // except that a flow action registered in a turn that did not complete is dropped.
  const isAgentTurn = command.turnId === nodeRun.agentTurnId;
  if (nodeRun.status !== "running" || !isAgentTurn) {
    return decision
      ? { runPatch: {}, nodeRunPatch: { clearPendingDecision: true }, effects: [] }
      : null;
  }

  if (command.status === "failed") {
    return failNode(state, "system", command.error ?? "Agent turn failed", env);
  }
  if (command.status === "interrupted") {
    const summary = "Turn interrupted; awaiting user input or action";
    const question =
      "The agent turn was interrupted before completing this node. Send instructions to continue.";
    return {
      runPatch: {
        status: "waiting_confirmation",
        statusSummary: summary,
      },
      nodeRunPatch: {
        status: "waiting_confirmation",
        clearPendingDecision: true,
        humanWait: {
          kind: "needs_input",
          summary,
          question,
          fields: DEFAULT_REPLY_FIELDS,
        },
      },
      effects: [],
    };
  }
  if (!nodeRun.reminderSent && nodeRun.sessionId) {
    return {
      runPatch: {},
      nodeRunPatch: { reminderSent: true },
      effects: [{ kind: "send_reminder", sessionId: nodeRun.sessionId }],
    };
  }
  const summary =
    command.output?.trim().slice(0, 400) || "Agent finished without invoking a pipeline action.";
  const question =
    "The agent finished without invoking a pipeline flow action. Send instructions so it can complete this node.";
  return park(
    state,
    "system_fallback",
    "system",
    {
      summary,
      question,
      fields: DEFAULT_REPLY_FIELDS,
      ...(command.output ? { content: command.output } : {}),
      reason: "missing_pipeline_action",
    },
    "Agent did not invoke a pipeline action; awaiting human input",
    {
      kind: "needs_input",
      summary,
      question,
      fields: DEFAULT_REPLY_FIELDS,
    },
    env,
  );
}

function tsResultToDecision(result: PipelineTsResult): {
  action: PipelineFlowActionName;
  context: PipelineActionContextPayload;
} {
  const data = "data" in result && result.data ? { data: result.data } : {};
  const metadata = result.metadata ? { metadata: result.metadata } : {};
  switch (result.action) {
    case "next":
      return {
        action: "pipeline_next",
        context: {
          summary: result.summary.trim(),
          content: result.content.trim(),
          ...(result.artifacts ? { artifacts: result.artifacts } : {}),
          ...data,
          ...metadata,
        },
      };
    case "prev":
      return {
        action: "pipeline_prev",
        context: {
          reason: result.reason.trim(),
          feedback: result.feedback.trim(),
          ...(result.targetNodeId ? { targetNodeId: result.targetNodeId } : {}),
          ...data,
          ...metadata,
        },
      };
    case "fail":
      return {
        action: "pipeline_fail",
        context: {
          reason: result.reason.trim(),
          ...(result.summary !== undefined ? { summary: result.summary } : {}),
          ...data,
          ...metadata,
        },
      };
    case "finish":
      return {
        action: "pipeline_finish",
        context: {
          summary: result.summary.trim(),
          ...(result.reason !== undefined ? { reason: result.reason.trim() } : {}),
          ...(result.content !== undefined ? { content: result.content } : {}),
          ...metadata,
        },
      };
  }
}

function resolveTargetData(
  env: PipelineMachineEnv,
  targetNodeId: string,
  rawData: Record<string, unknown> | undefined,
  mode: "advance" | "rework",
): Record<string, unknown> {
  return env.resolveNodeData ? env.resolveNodeData(targetNodeId, rawData, mode) : {};
}

function withResolvedData(
  context: PipelineActionContextPayload,
  resolvedData: Record<string, unknown>,
): PipelineActionContextPayload {
  const { data: _ignored, ...rest } = context;
  return Object.keys(resolvedData).length > 0 ? { ...rest, data: resolvedData } : rest;
}

/** Checks what can be checked before the flow action is applied, so a model can correct itself. */
function validateFlowAction(
  state: PipelineMachineState,
  action: PipelineFlowActionName,
  context: PipelineActionContextPayload,
  env: PipelineMachineEnv,
): void {
  if (action === "pipeline_next") {
    // On the last node `next` ends the run, so there is no input to check.
    const nextNode = state.nodes[currentNode(state).index + 1];
    if (nextNode) resolveTargetData(env, nextNode.id, context.data, "advance");
  } else if (action === "pipeline_prev") {
    const target = resolvePrevTarget(state, context.targetNodeId);
    resolveTargetData(env, target.id, context.data, "rework");
  } else if (action === "pipeline_request_input") {
    if (!context.question?.trim()) {
      throw new PipelineValidationError("pipeline_request_input requires a non-empty question");
    }
    resolveInputFields(context.fields);
  } else if (action === "pipeline_finish") {
    const { node } = currentNode(state);
    if (!node.allowFinish) {
      throw new PipelineValidationError(`node "${node.id}" does not allow finishing the run`);
    }
  }
}

function applyFlowAction(
  state: PipelineMachineState,
  actorType: "agent" | "ts",
  action: PipelineFlowActionName,
  context: PipelineActionContextPayload,
  env: PipelineMachineEnv,
): PipelineTransition {
  validateFlowAction(state, action, context, env);
  const { node } = currentNode(state);
  switch (action) {
    case "pipeline_next":
      if (node.gate === "manual") {
        const summary = context.summary ?? `Ready for manual confirmation at "${node.name}"`;
        return park(
          state,
          action,
          actorType,
          context,
          summary,
          { kind: "gate_approval", summary },
          env,
        );
      }
      return advance(state, action, actorType, context, env);
    case "pipeline_prev": {
      const target = resolvePrevTarget(state, context.targetNodeId);
      return routeBack(
        state,
        target,
        action,
        actorType,
        { ...context, targetNodeId: target.id },
        env,
      );
    }
    case "pipeline_request_input": {
      const fields = resolveInputFields(context.fields);
      const question =
        context.question?.trim() ||
        context.summary?.trim() ||
        `Awaiting human input at "${node.name}"`;
      const summary = context.summary?.trim() || question;
      return park(
        state,
        action,
        actorType,
        { ...context, summary, question, fields },
        question,
        { kind: "needs_input", summary, question, fields },
        env,
      );
    }
    case "pipeline_fail":
      return failNode(state, actorType, context.reason ?? "Node declared failure", env, context);
    // Finishing ends the run, so there is nothing downstream for a manual gate to protect.
    case "pipeline_finish":
      return endFlow(
        state,
        {
          kind: "finished",
          action,
          actorType,
          summary: context.summary ?? `Finished at "${node.name}"`,
          reason: context.reason,
        },
        context,
        env,
      );
  }
}

function advance(
  state: PipelineMachineState,
  action: PipelineActionName,
  actorType: PipelineActorType,
  context: PipelineActionContextPayload,
  env: PipelineMachineEnv,
  actorId?: string,
): PipelineTransition {
  const { run, nodeRun } = state;
  const { node, index } = currentNode(state);
  const nextNode = state.nodes[index + 1];
  if (!nextNode) {
    const summary = context.summary ?? nodeRun.outputSummary ?? `Completed ${node.name}`;
    return endFlow(
      state,
      { kind: "completed", action, actorType, actorId, summary },
      withResolvedData(context, {}),
      env,
    );
  }

  const nextNodeData = resolveTargetData(env, nextNode.id, context.data, "advance");
  const recordContext = withResolvedData(context, nextNodeData);
  const entered = enterNode(
    run,
    nextNode,
    env.newNodeRunId,
    {
      triggeredByRecordId: env.newRecordId,
      inputContext: nextNodeData,
      humanFields: env.humanFieldsFor?.(nextNode.id),
    },
    env.now,
  );
  const summary = recordContext.summary ?? nodeRun.outputSummary ?? `Completed ${node.name}`;
  return {
    runPatch: {
      currentNodeId: nextNode.id,
      status: entered.runStatus,
      activeNodeRunId: env.newNodeRunId,
      latestNodeOutputs: withNodeOutput(state, action, summary, env),
      ...(entered.statusSummary
        ? { statusSummary: entered.statusSummary }
        : { clearStatusSummary: true }),
    },
    nodeRunPatch: finishNodeRun(nodeRun, "completed", action, summary, env),
    newNodeRun: entered.nodeRun,
    record: actionRecord(state, env, {
      action,
      actorType,
      actorId,
      toNodeId: nextNode.id,
      toStatus: entered.runStatus,
      context: recordContext,
      result: { nextNodeId: nextNode.id },
    }),
    effects: archiveSession(nodeRun),
  };
}

function routeBack(
  state: PipelineMachineState,
  target: PipelineNodeSnapshot,
  action: PipelineActionName,
  actorType: PipelineActorType,
  context: PipelineActionContextPayload,
  env: PipelineMachineEnv,
  actorId?: string,
): PipelineTransition {
  const { run, nodeRun } = state;
  const { node } = currentNode(state);
  const edge = `${node.id}->${target.id}`;
  const loopCount = (run.loopCounts[edge] ?? 0) + 1;
  const loopCounts = { ...run.loopCounts, [edge]: loopCount };

  // Only agents and handlers are stopped from bouncing work back and forth forever.
  if (actorType !== "human" && loopCount >= node.maxLoops) {
    const summary = `Loop breaker tripped on ${edge} (${loopCount}/${node.maxLoops})`;
    const transition = park(
      state,
      "system_loop_breaker",
      "system",
      { ...context, summary },
      `Loop limit reached (${edge}: ${loopCount}/${node.maxLoops}); awaiting human decision`,
      {
        kind: "loop_breaker",
        summary,
        edge,
        loopCount,
        maxLoops: node.maxLoops,
        targetNodeId: target.id,
        ...(context.feedback ? { originalFeedback: context.feedback } : {}),
      },
      env,
    );
    return { ...transition, runPatch: { ...transition.runPatch, loopCounts } };
  }

  const targetNodeData = resolveTargetData(env, target.id, context.data, "rework");
  const recordContext = withResolvedData(context, targetNodeData);
  const entered = enterNode(
    run,
    target,
    env.newNodeRunId,
    {
      triggeredByRecordId: env.newRecordId,
      inputContext: targetNodeData,
      humanFields: env.humanFieldsFor?.(target.id),
    },
    env.now,
  );
  const summary = recordContext.reason ?? recordContext.summary ?? `Returned to ${target.name}`;
  return {
    runPatch: {
      currentNodeId: target.id,
      status: entered.runStatus,
      activeNodeRunId: env.newNodeRunId,
      loopCounts,
      latestNodeOutputs: withNodeOutput(state, action, summary, env),
      ...(entered.statusSummary
        ? { statusSummary: entered.statusSummary }
        : { clearStatusSummary: true }),
    },
    nodeRunPatch: finishNodeRun(nodeRun, "completed", action, summary, env),
    newNodeRun: entered.nodeRun,
    record: actionRecord(state, env, {
      action,
      actorType,
      actorId,
      toNodeId: target.id,
      toStatus: entered.runStatus,
      context: recordContext,
      result: { targetNodeId: target.id, loopCount },
    }),
    effects: archiveSession(nodeRun),
  };
}

function respond(
  state: PipelineMachineState,
  command: Extract<PipelineCommand, { kind: "respond" }>,
  env: PipelineMachineEnv,
): PipelineTransition {
  const { run, nodeRun } = state;
  requireRunStatus(run, "waiting_confirmation", "respond to");
  const wait = nodeRun.humanWait;
  if (!wait) {
    throw new PipelineConflictError(
      `cannot respond to pipeline run ${run.runId}: node "${nodeRun.nodeId}" has no structured human wait context`,
    );
  }
  if (wait.kind === "gate_approval") {
    throw new PipelineConflictError(
      `cannot respond to pipeline run ${run.runId}: node "${nodeRun.nodeId}" is waiting for "gate_approval"; use approve or reject instead`,
    );
  }

  if (wait.kind === "needs_input") {
    const values = validateFieldValues(wait.fields, command.values);
    const summary = `Human responded to "${wait.question.slice(0, 120)}"`;
    if (wait.askKey) {
      const existingAsk = nodeRun.stepState.asks?.[wait.askKey];
      const nextStepState: PipelineStepState = {
        ...nodeRun.stepState,
        asks: {
          ...nodeRun.stepState.asks,
          [wait.askKey]: {
            status: "answered",
            startedAt: existingAsk?.startedAt ?? env.now,
            answeredAt: env.now,
            ...(command.actorId ? { actorId: command.actorId } : {}),
            values,
          },
        },
      };
      return {
        runPatch: { status: "queued", clearStatusSummary: true },
        nodeRunPatch: {
          status: "queued",
          stepState: nextStepState,
          clearHumanWait: true,
          clearPendingDecision: true,
        },
        record: actionRecord(state, env, {
          action: "human_respond",
          actorType: "human",
          actorId: command.actorId,
          toNodeId: nodeRun.nodeId,
          toStatus: "queued",
          context: { summary, question: wait.question, values },
          result: { resumed: "ts", askKey: wait.askKey },
        }),
        effects: [],
      };
    }
    if (!nodeRun.sessionId) {
      throw new PipelineConflictError(
        `cannot respond to pipeline run ${run.runId}: node "${nodeRun.nodeId}" has no active agent session`,
      );
    }
    const message = formatHumanResponseMessage(wait.question, values);
    return {
      runPatch: { status: "running", clearStatusSummary: true },
      nodeRunPatch: {
        status: "running",
        reminderSent: false,
        clearHumanWait: true,
        clearPendingDecision: true,
      },
      record: actionRecord(state, env, {
        action: "human_respond",
        actorType: "human",
        actorId: command.actorId,
        toNodeId: nodeRun.nodeId,
        toStatus: "running",
        context: { summary, question: wait.question, values },
        result: { resumed: "agent" },
      }),
      effects: [{ kind: "send_user_response", sessionId: nodeRun.sessionId, message }],
    };
  }

  // loop_breaker
  if (!nodeRun.sessionId) {
    throw new PipelineConflictError(
      `cannot respond to loop breaker on non-agent node "${nodeRun.nodeId}"; use reject, finish, or cancel instead`,
    );
  }
  const values = validateFieldValues(DEFAULT_REPLY_FIELDS, command.values);
  const guidance = String(values.reply ?? "").trim();
  const message = [
    `[Human Guidance — Loop Breaker (${wait.edge}, ${wait.loopCount}/${wait.maxLoops})]`,
    `Your previous rejection to "${wait.targetNodeId}" tripped the loop limit.`,
    "Human guidance:",
    guidance,
    "",
    "Please re-evaluate this node and invoke the appropriate pipeline flow action (`pipeline_next`, `pipeline_prev`, `pipeline_request_input`, `pipeline_finish`, or `pipeline_fail`).",
  ].join("\n");
  const summary = `Human guided agent to reconsider after loop breaker on ${wait.edge}`;
  return {
    runPatch: { status: "running", clearStatusSummary: true },
    nodeRunPatch: {
      status: "running",
      reminderSent: false,
      clearHumanWait: true,
      clearPendingDecision: true,
    },
    record: actionRecord(state, env, {
      action: "human_respond",
      actorType: "human",
      actorId: command.actorId,
      toNodeId: nodeRun.nodeId,
      toStatus: "running",
      context: { summary, values },
      result: { resumed: "agent", loopBreakerEdge: wait.edge },
    }),
    effects: [{ kind: "send_user_response", sessionId: nodeRun.sessionId, message }],
  };
}

/** Keeps the node and its session, waiting for a person to act based on `humanWait.kind`. */
function park(
  state: PipelineMachineState,
  action: PipelineActionName,
  actorType: PipelineActorType,
  context: PipelineActionContextPayload,
  statusSummary: string,
  humanWait: PipelineHumanWait,
  env: PipelineMachineEnv,
  stepState?: PipelineStepState,
): PipelineTransition {
  const summary = context.summary ?? statusSummary;
  return {
    runPatch: {
      status: "waiting_confirmation",
      statusSummary,
      latestNodeOutputs: withNodeOutput(state, action, summary, env),
    },
    nodeRunPatch: {
      status: "waiting_confirmation",
      finalAction: action,
      outputSummary: summary,
      humanWait,
      ...(stepState !== undefined ? { stepState } : {}),
      clearNextPollAt: true,
      clearPendingDecision: true,
    },
    record: actionRecord(state, env, {
      action,
      actorType,
      toNodeId: state.nodeRun.nodeId,
      toStatus: "waiting_confirmation",
      context,
      result: { waitingConfirmation: true, humanWaitKind: humanWait.kind },
    }),
    effects: [],
  };
}

function failNode(
  state: PipelineMachineState,
  actorType: PipelineActorType,
  reason: string,
  env: PipelineMachineEnv,
  context?: PipelineActionContextPayload,
): PipelineTransition {
  const { nodeRun } = state;
  const summary = context?.summary ?? reason;
  return {
    runPatch: { status: "failed", statusSummary: reason },
    nodeRunPatch: {
      ...finishNodeRun(nodeRun, "failed", "pipeline_fail", summary, env),
      errorMessage: reason,
    },
    record: actionRecord(state, env, {
      action: "pipeline_fail",
      actorType,
      toStatus: "failed",
      context: {
        reason,
        ...(context?.summary !== undefined ? { summary: context.summary } : {}),
        ...(context?.data ? { data: context.data } : {}),
        ...(context?.metadata ? { metadata: context.metadata } : {}),
      },
      result: { failed: true },
    }),
    effects: archiveSession(nodeRun),
  };
}

function retry(
  state: PipelineMachineState,
  preserveStepState: boolean,
  env: PipelineMachineEnv,
  actorId?: string,
): PipelineTransition {
  const { run, nodeRun } = state;
  const { node } = currentNode(state);
  const entered = enterNode(
    run,
    node,
    env.newNodeRunId,
    {
      // The retry keeps what the failed attempt was handed.
      triggeredByRecordId: nodeRun.triggeredByRecordId ?? env.newRecordId,
      inputContext: nodeRun.inputContext,
      stepState: preserveStepState && node.executor === "ts" ? nodeRun.stepState : {},
      humanFields: env.humanFieldsFor?.(node.id),
    },
    env.now,
  );
  return {
    runPatch: {
      status: entered.runStatus,
      activeNodeRunId: env.newNodeRunId,
      ...(entered.statusSummary
        ? { statusSummary: entered.statusSummary }
        : { clearStatusSummary: true }),
    },
    newNodeRun: entered.nodeRun,
    record: actionRecord(state, env, {
      action: "human_retry",
      actorType: "human",
      actorId,
      toNodeId: node.id,
      toStatus: entered.runStatus,
      context: {
        summary: `Retrying node "${node.name}"`,
        metadata: { preserveStepState },
      },
      result: { nextNodeRunId: env.newNodeRunId },
    }),
    effects: [],
  };
}

/**
 * Ends the flow: records how it ended and hands the run to its cleanups (`settling`). Every way a
 * run ends comes through here: its last node going on, a node or a person finishing it, a person
 * cancelling it.
 */
function endFlow(
  state: PipelineMachineState,
  ending: {
    readonly kind: PipelineOutcomeKind;
    readonly action: PipelineActionName;
    readonly actorType: PipelineActorType;
    readonly actorId?: string | undefined;
    readonly summary: string;
    readonly reason?: string | undefined;
  },
  context: PipelineActionContextPayload,
  env: PipelineMachineEnv,
): PipelineTransition {
  const { nodeRun } = state;
  const outcome: PipelineRunOutcome = {
    kind: ending.kind,
    nodeId: nodeRun.nodeId,
    action: ending.action,
    actorType: ending.actorType,
    ...(ending.actorId ? { actorId: ending.actorId } : {}),
    summary: ending.summary,
    ...(ending.reason ? { reason: ending.reason } : {}),
    at: env.now,
  };
  const nodeIsLive =
    nodeRun.status !== "completed" && nodeRun.status !== "failed" && nodeRun.status !== "cancelled";
  // A person ending the run stops whatever the node is doing; a node ending it has stopped itself.
  const endedByPerson = ending.action === "human_cancel" || ending.action === "human_finish";
  return {
    runPatch: {
      status: "settling",
      statusSummary: ending.summary,
      outcome,
      ...(endedByPerson
        ? {}
        : { latestNodeOutputs: withNodeOutput(state, ending.action, ending.summary, env) }),
    },
    ...(nodeIsLive
      ? {
          nodeRunPatch: finishNodeRun(
            nodeRun,
            ending.kind === "cancelled" ? "cancelled" : "completed",
            ending.action,
            ending.summary,
            env,
          ),
        }
      : {}),
    record: actionRecord(state, env, {
      action: ending.action,
      actorType: ending.actorType,
      actorId: ending.actorId,
      toStatus: "settling",
      context,
      result: { outcome: ending.kind },
    }),
    effects: [
      ...(nodeIsLive && endedByPerson
        ? [
            {
              kind: "stop_node",
              nodeRunId: nodeRun.nodeRunId,
              ...(nodeRun.sessionId ? { sessionId: nodeRun.sessionId } : {}),
            } as const,
          ]
        : []),
      ...archiveSession(nodeRun),
      { kind: "start_settle" },
    ],
  };
}

/** The run's cleanups are done: it takes the final status its outcome calls for. */
function settled(
  state: PipelineMachineState,
  cleanups: { readonly done: number; readonly failed: number },
  env: PipelineMachineEnv,
): PipelineTransition {
  const { run } = state;
  const outcome = run.outcome;
  if (!outcome) {
    throw new PipelineConflictError(`settling pipeline run ${run.runId} has no outcome`);
  }
  const status: PipelineRunStatus = outcome.kind === "cancelled" ? "cancelled" : "completed";
  // Failed cleanups show in the run's cleanups, which a retry can still change; the summary
  // of a final run cannot change, so it does not count them.
  return {
    runPatch: { status, statusSummary: outcome.summary, finishedAt: env.now },
    record: actionRecord(state, env, {
      action: "system_settled",
      actorType: "system",
      toStatus: status,
      context: { summary: outcome.summary },
      result: { cleanups },
    }),
    effects: [],
  };
}

/** A new node run for `node`: human nodes wait for a person, the others are queued. */
function enterNode(
  run: Pick<PipelineRunRecord, "runId" | "projectId" | "pipelineId">,
  node: PipelineNodeSnapshot,
  nodeRunId: string,
  input: {
    readonly triggeredByRecordId?: string | undefined;
    readonly inputContext: Record<string, unknown>;
    readonly stepState?: PipelineStepState | undefined;
    readonly humanFields?: readonly PipelineInputField[] | undefined;
  },
  now: string,
): {
  readonly nodeRun: NewPipelineNodeRun;
  readonly runStatus: PipelineRunStatus;
  readonly statusSummary?: string | undefined;
} {
  const status: PipelineNodeRunStatus =
    node.executor === "human" ? "waiting_confirmation" : "queued";
  const statusSummary =
    node.executor === "human" ? `Waiting for human approval at "${node.name}"` : undefined;
  const humanWait: PipelineHumanWait | undefined =
    node.executor === "human"
      ? {
          kind: "gate_approval",
          summary: statusSummary!,
          ...(input.humanFields && input.humanFields.length > 0
            ? { fields: input.humanFields }
            : {}),
        }
      : undefined;
  return {
    nodeRun: {
      nodeRunId,
      runId: run.runId,
      projectId: run.projectId,
      pipelineId: run.pipelineId,
      nodeId: node.id,
      executorType: node.executor,
      ...(input.triggeredByRecordId ? { triggeredByRecordId: input.triggeredByRecordId } : {}),
      status,
      inputContext: input.inputContext,
      stepState: input.stepState ?? {},
      pollCount: 0,
      reminderSent: false,
      ...(humanWait ? { humanWait } : {}),
      ...(status !== "queued" ? { startedAt: now } : {}),
      createdAt: now,
      updatedAt: now,
    },
    runStatus: status,
    ...(statusSummary ? { statusSummary } : {}),
  };
}

function finishNodeRun(
  nodeRun: PipelineNodeRunRecord,
  status: PipelineNodeRunStatus,
  action: PipelineActionName,
  summary: string,
  env: PipelineMachineEnv,
): PipelineNodeRunPatch {
  const startedMs = nodeRun.startedAt ? Date.parse(nodeRun.startedAt) : Number.NaN;
  const durationMs = Number.isFinite(startedMs)
    ? Math.max(0, Date.parse(env.now) - startedMs)
    : undefined;
  return {
    status,
    finalAction: action,
    outputSummary: summary,
    finishedAt: env.now,
    ...(durationMs !== undefined ? { durationMs } : {}),
    clearNextPollAt: true,
    clearPendingDecision: true,
    clearHumanWait: true,
  };
}

function withNodeOutput(
  state: PipelineMachineState,
  action: PipelineActionName,
  summary: string,
  env: PipelineMachineEnv,
): PipelineRunRecord["latestNodeOutputs"] {
  const { run, nodeRun } = state;
  return {
    ...run.latestNodeOutputs,
    [nodeRun.nodeId]: {
      nodeId: nodeRun.nodeId,
      attempt: nodeRun.attempt,
      recordId: env.newRecordId,
      action,
      summary,
      createdAt: env.now,
    },
  };
}

function actionRecord(
  state: PipelineMachineState,
  env: PipelineMachineEnv,
  params: {
    readonly action: PipelineActionName;
    readonly actorType: PipelineActorType;
    readonly actorId?: string | undefined;
    readonly toNodeId?: string | undefined;
    readonly toStatus: PipelineRunStatus;
    readonly context: PipelineActionContextPayload;
    readonly result: Record<string, unknown>;
  },
): NewPipelineActionRecord {
  const { run, nodeRun } = state;
  return {
    recordId: env.newRecordId,
    runId: run.runId,
    projectId: run.projectId,
    nodeRunId: nodeRun.nodeRunId,
    nodeId: nodeRun.nodeId,
    attempt: nodeRun.attempt,
    action: params.action,
    actorType: params.actorType,
    ...(params.actorId ? { actorId: params.actorId } : {}),
    fromNodeId: nodeRun.nodeId,
    ...(params.toNodeId ? { toNodeId: params.toNodeId } : {}),
    fromStatus: run.status,
    toStatus: params.toStatus,
    context: params.context,
    result: params.result,
    createdAt: env.now,
  };
}

function archiveSession(nodeRun: PipelineNodeRunRecord): PipelineEffect[] {
  return nodeRun.sessionId ? [{ kind: "archive_session", sessionId: nodeRun.sessionId }] : [];
}

function currentNode(state: PipelineMachineState): {
  node: PipelineNodeSnapshot;
  index: number;
} {
  const index = state.nodes.findIndex((n) => n.id === state.nodeRun.nodeId);
  if (index === -1) {
    throw new PipelineConflictError(
      `node "${state.nodeRun.nodeId}" is not part of pipeline ${state.run.pipelineId}@v${state.run.pipelineVersion}`,
    );
  }
  return { node: state.nodes[index]!, index };
}

function resolvePrevTarget(
  state: PipelineMachineState,
  requestedTargetId: string | undefined,
): PipelineNodeSnapshot {
  const { node, index } = currentNode(state);
  if (!node.allowPrev || node.prevTargets.length === 0) {
    throw new PipelineValidationError(`node "${node.id}" does not allow returning upstream`);
  }
  const targetId = requestedTargetId?.trim() || singleTarget(node);
  if (!node.prevTargets.includes(targetId)) {
    throw new PipelineValidationError(
      `targetNodeId "${targetId}" is not in allowed prevTargets [${node.prevTargets.join(", ")}] for node "${node.id}"`,
    );
  }
  const targetIndex = state.nodes.findIndex((n) => n.id === targetId);
  if (targetIndex === -1 || targetIndex >= index) {
    throw new PipelineValidationError(
      `targetNodeId "${targetId}" must strictly precede node "${node.id}"`,
    );
  }
  return state.nodes[targetIndex]!;
}

function singleTarget(node: PipelineNodeSnapshot): string {
  if (node.prevTargets.length === 1) return node.prevTargets[0]!;
  throw new PipelineValidationError(
    `node "${node.id}" has multiple prevTargets (${node.prevTargets.join(", ")}); targetNodeId is required`,
  );
}

function requireFlowOpen(run: PipelineRunRecord): void {
  if (!isFlowOpen(run.status)) {
    throw new PipelineConflictError(`pipeline run ${run.runId} is already ${run.status}`);
  }
}

function requireRunStatus(run: PipelineRunRecord, status: PipelineRunStatus, verb: string): void {
  if (run.status !== status) {
    throw new PipelineConflictError(
      `cannot ${verb} pipeline run ${run.runId} in status "${run.status}" (expected "${status}")`,
    );
  }
}

function requireNodeStatus(
  nodeRun: PipelineNodeRunRecord,
  statuses: readonly PipelineNodeRunStatus[],
  verb: string,
): void {
  if (!statuses.includes(nodeRun.status)) {
    throw new PipelineConflictError(
      `cannot ${verb} node run ${nodeRun.nodeRunId} in status "${nodeRun.status}"`,
    );
  }
}
