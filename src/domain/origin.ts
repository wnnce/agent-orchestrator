/**
 * Who is acting on behalf of a project: an agent session, a task execution, a pipeline node, a
 * pipeline run's cleanup, an HTTP hook delivery, a listener handling an event or an extension
 * taking part in a turn. Attribution,
 * audit, notification sources, artifact owners, `createdBy` labels, log fields and span
 * attributes all follow from it.
 */
export type Origin =
  | SessionOrigin
  | TaskOrigin
  | PipelineOrigin
  | PipelineCleanupOrigin
  | HookOrigin
  | ListenerOrigin
  | ExtensionOrigin;

export interface SessionOrigin {
  readonly kind: "session";
  readonly sessionId: string;
  readonly turnId?: string | undefined;
}

export interface TaskOrigin {
  readonly kind: "task";
  readonly taskId: string;
  /** `<projectId>:<taskId>`, the key the task engine stores state under. */
  readonly taskKey: string;
  readonly executionId: string;
}

export interface PipelineOrigin {
  readonly kind: "pipeline";
  readonly pipelineId: string;
  readonly runId: string;
  readonly nodeId: string;
  readonly nodeRunId: string;
}

/** A cleanup a pipeline run executes once its flow has ended. */
export interface PipelineCleanupOrigin {
  readonly kind: "pipeline_cleanup";
  readonly pipelineId: string;
  readonly runId: string;
  /** The cleanup's name in the pipeline definition. */
  readonly cleanup: string;
  /** The key the cleanup was registered under, e.g. `preview:<envId>`. */
  readonly key: string;
}

export interface HookOrigin {
  readonly kind: "hook";
  readonly hookId: string;
  readonly deliveryId?: string | undefined;
}

/** A listener handling one domain event. */
export interface ListenerOrigin {
  readonly kind: "listener";
  readonly listenerId: string;
  readonly eventId: string;
  /** How many listeners led here: 1 when the event was not itself caused by a listener. */
  readonly depth: number;
}

/**
 * An extension taking part in one turn of a session. What it does belongs to the session, so it
 * shows up there; its label, log fields and span attributes name the extension.
 */
export interface ExtensionOrigin {
  readonly kind: "extension";
  readonly extensionId: string;
  readonly stage: "instructions" | "beforeTurn" | "afterTurn";
  readonly sessionId: string;
  readonly turnId: string;
}

export const ORIGIN_KINDS = [
  "session",
  "task",
  "pipeline",
  "pipeline_cleanup",
  "hook",
  "listener",
  "extension",
] as const;

export type OriginKind = Origin["kind"];

/** The task execution or pipeline node a session works for. Ordinary sessions have none. */
export type SessionOwner = TaskOrigin | PipelineOrigin;

/** How a record stores its origin: the kind and the most specific identifier of that kind. */
export interface OriginRef {
  readonly kind: OriginKind;
  readonly id: string;
}

export function originRef(origin: Origin): OriginRef {
  switch (origin.kind) {
    case "session":
      return { kind: "session", id: origin.sessionId };
    case "task":
      return { kind: "task", id: origin.executionId };
    case "pipeline":
      return { kind: "pipeline", id: origin.nodeRunId };
    case "pipeline_cleanup":
      return { kind: "pipeline_cleanup", id: `${origin.runId}:${origin.key}` };
    case "hook":
      return { kind: "hook", id: origin.deliveryId ?? origin.hookId };
    case "listener":
      return { kind: "listener", id: origin.eventId };
    case "extension":
      return { kind: "session", id: origin.sessionId };
  }
}

/** The `createdBy` label of things an origin starts, e.g. `task:nightly`. */
export function originLabel(origin: Origin): string {
  switch (origin.kind) {
    case "session":
      return `session:${origin.sessionId}`;
    case "task":
      return `task:${origin.taskId}`;
    case "pipeline":
    case "pipeline_cleanup":
      return `pipeline:${origin.runId}`;
    case "hook":
      return `hook:${origin.hookId}`;
    case "listener":
      return `listener:${origin.listenerId}`;
    case "extension":
      return `extension:${origin.extensionId}`;
  }
}

/** Log fields describing an origin. */
export function originLogFields(origin: Origin): Record<string, string> {
  switch (origin.kind) {
    case "session":
      return { sessionId: origin.sessionId, ...(origin.turnId ? { turnId: origin.turnId } : {}) };
    case "task":
      return { taskId: origin.taskId, executionId: origin.executionId };
    case "pipeline":
      return {
        pipelineId: origin.pipelineId,
        runId: origin.runId,
        nodeId: origin.nodeId,
        nodeRunId: origin.nodeRunId,
      };
    case "pipeline_cleanup":
      return { pipelineId: origin.pipelineId, runId: origin.runId, cleanupKey: origin.key };
    case "hook":
      return {
        hookId: origin.hookId,
        ...(origin.deliveryId ? { deliveryId: origin.deliveryId } : {}),
      };
    case "listener":
      return { listenerId: origin.listenerId, eventId: origin.eventId };
    case "extension":
      return {
        extensionId: origin.extensionId,
        extensionStage: origin.stage,
        sessionId: origin.sessionId,
        turnId: origin.turnId,
      };
  }
}

/**
 * The span name of work done for an origin. Names stay few: they use definition IDs, never the
 * IDs of executions, runs or sessions, which go into the attributes.
 */
export function originSpanName(origin: Origin): string {
  switch (origin.kind) {
    case "session":
      return "session";
    case "task":
      return `task ${origin.taskId}`;
    case "pipeline":
      return `pipeline.node ${origin.nodeId}`;
    case "pipeline_cleanup":
      return `pipeline.cleanup ${origin.cleanup}`;
    case "hook":
      return `hook ${origin.hookId}`;
    case "listener":
      return `listener ${origin.listenerId}`;
    case "extension":
      return `extension ${origin.extensionId} ${origin.stage}`;
  }
}

/** Span attributes describing an origin. */
export function originSpanAttributes(origin: Origin): Record<string, string> {
  switch (origin.kind) {
    case "session":
      return {
        "session.id": origin.sessionId,
        ...(origin.turnId ? { "turn.id": origin.turnId } : {}),
      };
    case "task":
      return { "task.id": origin.taskId, "task.execution_id": origin.executionId };
    case "pipeline":
      return {
        "pipeline.id": origin.pipelineId,
        "pipeline.run_id": origin.runId,
        "pipeline.node_id": origin.nodeId,
        "pipeline.node_run_id": origin.nodeRunId,
      };
    case "pipeline_cleanup":
      return {
        "pipeline.id": origin.pipelineId,
        "pipeline.run_id": origin.runId,
        "pipeline.cleanup": origin.cleanup,
        "pipeline.cleanup_key": origin.key,
      };
    case "hook":
      return {
        "hook.id": origin.hookId,
        ...(origin.deliveryId ? { "hook.delivery_id": origin.deliveryId } : {}),
      };
    case "listener":
      return { "listener.id": origin.listenerId, "event.id": origin.eventId };
    case "extension":
      return {
        "extension.id": origin.extensionId,
        "extension.stage": origin.stage,
        "session.id": origin.sessionId,
        "turn.id": origin.turnId,
      };
  }
}
