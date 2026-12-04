import { randomUUID } from "node:crypto";
import type { Logger } from "../../platform/observability/logger.ts";
import { activeTraceparent } from "../../platform/observability/tracing.ts";
import {
  STATE_EVENT_TYPES,
  type DomainEvent,
  type DomainEventType,
  type NewDomainEvent,
  type Unsubscribe,
} from "./types.ts";

/** Fields an event can be selected by, without a function. */
export const EVENT_WHERE_KEYS = [
  "pipelineId",
  "runId",
  "nodeId",
  "status",
  "action",
  "source",
  "taskId",
] as const;
export type EventWhereKey = (typeof EVENT_WHERE_KEYS)[number];

/** Each listed field must equal the value, or one of the values. */
export type EventWhere = Readonly<Partial<Record<EventWhereKey, string | readonly string[]>>>;

export interface Subscription<T extends DomainEventType = DomainEventType> {
  /** One project, or `"*"` for every project. */
  readonly projectId: string;
  readonly types: readonly T[];
  readonly where?: EventWhere | undefined;
}

export const ALL_PROJECTS = "*";

export interface StreamOptions {
  readonly signal: AbortSignal;
  /** Events held for a slow reader before the stream ends; 256 by default. */
  readonly bufferSize?: number | undefined;
}

export interface EventBus {
  /**
   * Stamps the event with an id, a time and the active trace, and hands it to each matching
   * subscriber before returning. Only memory work: subscribers queue the event and return.
   */
  publish<T extends DomainEventType>(event: NewDomainEvent<T>): DomainEvent<T>;
  subscribe<T extends DomainEventType>(
    subscription: Subscription<T>,
    handler: (event: DomainEvent<T>) => void,
  ): Unsubscribe;
  /**
   * The matching events as they are published. A reader that falls behind gets only the newest
   * state event of each subject; one that falls further behind than `bufferSize` sees the stream
   * end, and reconnects.
   */
  stream<T extends DomainEventType>(
    subscription: Subscription<T>,
    options: StreamOptions,
  ): AsyncIterable<DomainEvent<T>>;
}

/** What producers need of the bus. */
export type EventPublisher = Pick<EventBus, "publish">;

/** The value of `key` on an event, or undefined when the event has no such field. */
function fieldOf(event: DomainEvent, key: EventWhereKey): string | undefined {
  switch (event.type) {
    case "session.created":
    case "session.changed":
    case "session.ended":
      if (key === "source") return event.data.session.source;
      return key === "status" ? event.data.session.status : undefined;
    case "turn.finished":
      if (key === "source") return event.data.session.source;
      return key === "status" ? event.data.status : undefined;
    case "pipeline.run.changed":
    case "pipeline.node.finished": {
      const { run } = event.data;
      if (key === "pipelineId") return run.pipelineId;
      if (key === "runId") return run.runId;
      if (key === "status") return run.status;
      if (event.type === "pipeline.node.finished") {
        if (key === "nodeId") return event.data.nodeId;
        if (key === "action") return event.data.action;
        return undefined;
      }
      return key === "nodeId" ? run.currentNodeId : undefined;
    }
    case "pipeline.cleanup.failed": {
      const { run } = event.data;
      if (key === "pipelineId") return run.pipelineId;
      return key === "runId" ? run.runId : undefined;
    }
    case "task.execution.finished":
      if (key === "taskId") return event.data.taskId;
      return key === "status" ? event.data.status : undefined;
    default:
      // Custom events carry the project's own data, which none of these fields describe.
      return undefined;
  }
}

export function matchesWhere(event: DomainEvent, where: EventWhere | undefined): boolean {
  if (!where) return true;
  for (const [key, expected] of Object.entries(where) as [EventWhereKey, string | string[]][]) {
    const actual = fieldOf(event, key);
    if (actual === undefined) return false;
    if (Array.isArray(expected) ? !expected.includes(actual) : actual !== expected) return false;
  }
  return true;
}

interface Entry {
  readonly where?: EventWhere | undefined;
  readonly handler: (event: DomainEvent) => void;
}

/** The in-process `EventBus`. Subscriptions are indexed by project, then by event type. */
export class MemoryEventBus implements EventBus {
  private readonly entries = new Map<string, Map<DomainEventType, Set<Entry>>>();

  constructor(private readonly logger: Logger) {}

  publish<T extends DomainEventType>(input: NewDomainEvent<T>): DomainEvent<T> {
    const traceparent = activeTraceparent();
    const event = {
      ...input,
      id: `evt_${randomUUID()}`,
      at: new Date().toISOString(),
      ...(traceparent ? { traceparent } : {}),
    } as DomainEvent;
    for (const projectId of [event.projectId, ALL_PROJECTS]) {
      for (const entry of this.entries.get(projectId)?.get(event.type) ?? []) {
        if (!matchesWhere(event, entry.where)) continue;
        try {
          entry.handler(event);
        } catch (error) {
          this.logger.warn("event subscriber failed", {
            eventType: event.type,
            projectId: event.projectId,
            error,
          });
        }
      }
    }
    return event as DomainEvent<T>;
  }

  subscribe<T extends DomainEventType>(
    subscription: Subscription<T>,
    handler: (event: DomainEvent<T>) => void,
  ): Unsubscribe {
    const entry: Entry = {
      where: subscription.where,
      handler: handler as (event: DomainEvent) => void,
    };
    let byType = this.entries.get(subscription.projectId);
    if (!byType) {
      byType = new Map();
      this.entries.set(subscription.projectId, byType);
    }
    for (const type of subscription.types) {
      let entries = byType.get(type);
      if (!entries) {
        entries = new Set();
        byType.set(type, entries);
      }
      entries.add(entry);
    }
    return () => {
      for (const type of subscription.types) {
        const entries = byType.get(type);
        entries?.delete(entry);
        if (entries?.size === 0) byType.delete(type);
      }
      if (byType.size === 0) this.entries.delete(subscription.projectId);
    };
  }

  async *stream<T extends DomainEventType>(
    subscription: Subscription<T>,
    options: StreamOptions,
  ): AsyncIterable<DomainEvent<T>> {
    const { signal, bufferSize = 256 } = options;
    if (signal.aborted) return;
    const buffer: DomainEvent[] = [];
    let overflowed = false;
    let wake: (() => void) | undefined;
    const notify = () => {
      const resolve = wake;
      wake = undefined;
      resolve?.();
    };

    const unsubscribe = this.subscribe<DomainEventType>(subscription, (event) => {
      if (STATE_EVENT_TYPES.has(event.type)) {
        const stale = buffer.findIndex(
          (queued) => queued.type === event.type && queued.subject.id === event.subject.id,
        );
        if (stale >= 0) {
          buffer[stale] = event;
          return;
        }
      }
      if (buffer.length >= bufferSize) overflowed = true;
      else buffer.push(event);
      notify();
    });
    signal.addEventListener("abort", notify, { once: true });

    try {
      while (!signal.aborted && !overflowed) {
        const next = buffer.shift();
        if (next) {
          yield next as DomainEvent<T>;
          continue;
        }
        await new Promise<void>((resolve) => {
          wake = resolve;
        });
      }
    } finally {
      unsubscribe();
      signal.removeEventListener("abort", notify);
    }
  }
}
