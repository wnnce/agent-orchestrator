import type { Origin, SessionOwner } from "../../domain/origin.ts";
import type { SessionStatus } from "../../domain/types.ts";
import type {
  PipelineActionName,
  PipelineRunOutcome,
  PipelineRunStatus,
} from "../../domain/pipeline.ts";

/**
 * Domain events: the discrete state changes of sessions, turns, pipeline runs and task
 * executions, published on the `EventBus` for whatever reacts to them (pipeline SSE, listeners).
 * A session's high-frequency stream (message deltas, command output) is not among them; it stays
 * on the session's `SessionStream`.
 */

export type Unsubscribe = () => void;

/** The entity an event is about. Ordering, merging and de-duplication go by it. */
export interface EventSubject {
  readonly kind: "session" | "turn" | "pipeline_run" | "task_execution" | "custom";
  readonly id: string;
}

/** Set on events that a listener's actions caused: which listener, handling which event. */
export interface EventCause {
  readonly listenerId: string;
  readonly eventId: string;
  /** 1 for events a listener caused directly; one more for each listener in between. */
  readonly depth: number;
}

export interface SessionView {
  readonly sessionId: string;
  readonly title?: string | undefined;
  /** api, dispatch, pipeline, task, or the chat channel the session came from. */
  readonly source: string;
  readonly status: SessionStatus;
  readonly owner?: SessionOwner | undefined;
  readonly runtime?: string | undefined;
}

export interface PipelineRunView {
  readonly runId: string;
  readonly pipelineId: string;
  readonly pipelineName: string;
  readonly title: string;
  readonly status: PipelineRunStatus;
  readonly currentNodeId: string;
  readonly statusSummary?: string | undefined;
  readonly externalKey?: string | undefined;
  readonly externalUrl?: string | undefined;
  /** How the flow ended; set from `settling` on. */
  readonly outcome?: PipelineRunOutcome | undefined;
  readonly createdBy: string;
  readonly data: Readonly<Record<string, unknown>>;
  readonly metadata: Readonly<Record<string, unknown>>;
}

export type TurnStatus = "completed" | "failed" | "interrupted";

/** What each event type carries. */
export interface DomainEventData {
  "session.created": { readonly session: SessionView };
  /** The session was suspended, resumed or renamed; carries its whole current view. */
  "session.changed": { readonly session: SessionView };
  "session.ended": {
    readonly session: SessionView;
    readonly reason: "closed" | "archived";
    /** Why an archived session was archived. */
    readonly detail?: string | undefined;
  };
  "turn.finished": {
    readonly session: SessionView;
    readonly turnId: string;
    readonly status: TurnStatus;
    readonly error?: string | undefined;
    /** The start of the agent's last message in the turn. */
    readonly outputPreview?: string | undefined;
  };
  "pipeline.run.changed": {
    readonly run: PipelineRunView;
    /** Absent when the run was just created. */
    readonly previousStatus?: PipelineRunStatus | undefined;
  };
  "pipeline.node.finished": {
    readonly run: PipelineRunView;
    readonly nodeId: string;
    readonly nodeRunId?: string | undefined;
    readonly action: PipelineActionName;
    readonly summary?: string | undefined;
    readonly data?: Readonly<Record<string, unknown>> | undefined;
    readonly metadata?: Readonly<Record<string, unknown>> | undefined;
  };
  /** A cleanup of an ended run gave up after its last attempt. */
  "pipeline.cleanup.failed": {
    readonly run: PipelineRunView;
    readonly key: string;
    readonly cleanupName: string;
    readonly attempts: number;
    readonly error: string;
  };
  "task.execution.finished": {
    readonly taskId: string;
    readonly taskName: string;
    readonly executionId: string;
    readonly status: "success" | "failed";
    readonly durationMs: number;
    readonly error?: string | undefined;
    readonly sessionId?: string | undefined;
  };
}

/** The events the orchestrator itself publishes. */
export type BuiltinEventType = keyof DomainEventData;

/** Events project code publishes with `ctx.events.publish`; their data is the project's own. */
export type CustomEventType = `x.${string}`;

/** `x.` followed by letters, digits, `.`, `_` or `-`, e.g. `x.github.issue_ready`. */
export const CUSTOM_EVENT_TYPE_RE = /^x\.[a-zA-Z0-9][a-zA-Z0-9._-]*$/;

export type DomainEventType = BuiltinEventType | CustomEventType;

type DataOf<T extends DomainEventType> = T extends BuiltinEventType ? DomainEventData[T] : unknown;

/** Every built-in event type. */
export const DOMAIN_EVENT_TYPES = [
  "session.created",
  "session.changed",
  "session.ended",
  "turn.finished",
  "pipeline.run.changed",
  "pipeline.node.finished",
  "pipeline.cleanup.failed",
  "task.execution.finished",
] as const satisfies readonly BuiltinEventType[];

/**
 * Events that carry their subject's whole current state, so a newer one makes an older one of
 * the same subject redundant. Every other event stands on its own.
 */
export const STATE_EVENT_TYPES: ReadonlySet<DomainEventType> = new Set([
  "session.changed",
  "pipeline.run.changed",
]);

interface Envelope<T extends DomainEventType> {
  readonly id: string;
  readonly type: T;
  readonly at: string;
  readonly projectId: string;
  readonly subject: EventSubject;
  readonly cause?: EventCause | undefined;
  /** The span that published the event (a W3C traceparent); a listener continues its trace. */
  readonly traceparent?: string | undefined;
  readonly data: DataOf<T>;
}

/** An event of one of the types `T`; a union over `T`, so `event.type` narrows `event.data`. */
export type DomainEvent<T extends DomainEventType = DomainEventType> = {
  readonly [K in T]: Envelope<K>;
}[T];

/** An event as a producer hands it over; the bus adds its id, time and trace. */
export type NewDomainEvent<T extends DomainEventType = DomainEventType> = {
  readonly [K in T]: Omit<Envelope<K>, "id" | "at" | "traceparent">;
}[T];

/**
 * The cause a listener's actions carry: stored in the metadata of the sessions and pipeline runs
 * it starts, and set on the events it publishes. Other origins cause nothing.
 */
export function listenerCause(origin: Origin): EventCause | undefined {
  if (origin.kind !== "listener") return undefined;
  return { listenerId: origin.listenerId, eventId: origin.eventId, depth: origin.depth };
}

/** Reads the cause a listener left in an entity's metadata, if it is one. */
export function readEventCause(value: unknown): EventCause | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const { listenerId, eventId, depth } = value as Record<string, unknown>;
  if (typeof listenerId !== "string" || typeof eventId !== "string") return undefined;
  if (typeof depth !== "number" || !Number.isInteger(depth) || depth < 1) return undefined;
  return { listenerId, eventId, depth };
}
