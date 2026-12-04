/**
 * Event payloads the contract leaves open (`payload: unknown`), written by hand for the events
 * the Studio reads. Sources: `src/domain/events.ts` (session stream) and `src/events/types.ts`
 * (project domain events) in the backend.
 */
import type { EventRecord, PipelineRunStatus, SessionStatus } from "./types";

export interface TurnUsage {
  inputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
  outputTokens: number;
  reasoningTokens: number;
  totalTokens: number;
  model?: string;
  contextUsedTokens?: number;
  contextWindowTokens?: number;
}

/** A piece of context an extension added to a turn (`ContextBlock` in the backend). */
export interface ContextBlockView {
  extension: string;
  stage: "instructions" | "beforeTurn";
  text: string;
  status: "ok" | "truncated" | "failed" | "timeout";
  durationMs: number;
  summary?: unknown;
  error?: string;
}

/** Payloads of the session stream's events, by type. */
export interface RuntimePayloads {
  "agent.message.delta": { itemId?: string; delta?: string };
  "agent.message.completed": { itemId?: string; text?: string };
  "agent.reasoning.delta": { itemId?: string; delta?: string };
  "agent.reasoning.completed": { itemId?: string; text?: string; summary?: string };
  "command.started": { itemId: string; command: string; workdir?: string };
  "command.output": { itemId: string; delta: string };
  "command.completed": { itemId: string; command: string; exitCode: number; output: string };
  "file_change.completed": {
    itemId: string;
    path: string;
    kind: "create" | "modify" | "delete";
    totalLinesAdded?: number;
    totalLinesRemoved?: number;
  };
  "tool.call.started": { itemId: string; toolName: string; args: Record<string, unknown> };
  "tool.called": {
    itemId: string;
    toolName: string;
    args: Record<string, unknown>;
    status: "success" | "failure";
    result?: unknown;
    error?: string;
  };
  "mcp_call.started": {
    itemId: string;
    serverName: string;
    toolName: string;
    args: Record<string, unknown>;
  };
  "mcp_call.completed": {
    itemId: string;
    serverName: string;
    toolName: string;
    args: Record<string, unknown>;
    status: "success" | "failure";
    result?: unknown;
    error?: string;
  };
  "approval.requested": {
    requestId: string;
    actionType: "command" | "file_change" | "tool_call" | "custom";
    description: string;
    payload: Record<string, unknown>;
  };
  "approval.resolved": { requestId: string; decision: "approved" | "rejected"; reason?: string };
  "turn.queued": { turnId?: string; input?: string };
  "turn.started": { turnId?: string };
  "turn.context": { turnId: string; blocks: ContextBlockView[] };
  "turn.completed": TurnEndPayload;
  "turn.failed": TurnEndPayload;
  "turn.interrupted": TurnEndPayload;
  "session.renamed": { title: string };
  "session.runtime_reset": { reason: "not_found" | "runtime_changed"; runtime: string };
  "artifact.created": { artifactId: string; kind: string; path: string };
}

interface TurnEndPayload {
  turnId?: string;
  finalText?: string;
  error?: string;
  durationMs?: number;
  usage?: TurnUsage;
}

/** A session stream event; narrow it with `isEvent`. */
export type RuntimeEvent = EventRecord;

export function isEvent<T extends keyof RuntimePayloads>(
  event: RuntimeEvent,
  type: T,
): event is RuntimeEvent & { type: T; payload: RuntimePayloads[T] } {
  return event.type === type;
}

export interface SessionView {
  sessionId: string;
  title?: string;
  source: string;
  status: SessionStatus;
  runtime?: string;
}

export interface PipelineRunView {
  runId: string;
  pipelineId: string;
  pipelineName: string;
  title: string;
  status: PipelineRunStatus;
  currentNodeId: string;
  statusSummary?: string;
}

/** Data of the project stream's domain events, by type. */
export interface DomainEventData {
  "session.created": { session: SessionView };
  "session.changed": { session: SessionView };
  "session.ended": { session: SessionView; reason: "closed" | "archived" };
  "turn.finished": { session: SessionView; turnId: string; status: string };
  "pipeline.run.changed": { run: PipelineRunView; previousStatus?: PipelineRunStatus };
  "pipeline.node.finished": { run: PipelineRunView; nodeId: string; nodeRunId?: string };
  "pipeline.cleanup.failed": { run: PipelineRunView; cleanupName: string; error: string };
  "task.execution.finished": {
    taskId: string;
    taskName: string;
    executionId: string;
    status: "success" | "failed";
  };
}

export type DomainEventType = keyof DomainEventData;

export type DomainEvent = {
  [K in DomainEventType]: {
    id: string;
    type: K;
    at: string;
    projectId: string;
    subject: { kind: string; id: string };
    data: DomainEventData[K];
  };
}[DomainEventType];

export const DOMAIN_EVENT_TYPES: readonly DomainEventType[] = [
  "session.created",
  "session.changed",
  "session.ended",
  "turn.finished",
  "pipeline.run.changed",
  "pipeline.node.finished",
  "pipeline.cleanup.failed",
  "task.execution.finished",
];
