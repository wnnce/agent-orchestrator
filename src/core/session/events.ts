import { randomUUID } from "node:crypto";
import { isTransientEvent } from "../../domain/events.ts";
import type { EventRecord, SessionRoute } from "../../domain/types.ts";
import {
  readEventCause,
  type EventPublisher,
  type NewDomainEvent,
  type SessionView,
} from "../events/index.ts";
import type { EventQuery, Store } from "../../platform/persistence/store.ts";
import type { SessionStream } from "./stream.ts";

const OUTPUT_PREVIEW_LENGTH = 500;

export function sessionView(route: SessionRoute): SessionView {
  return {
    sessionId: route.sessionId,
    ...(route.title ? { title: route.title } : {}),
    source: route.source ?? "api",
    status: route.status,
    ...(route.owner ? { owner: route.owner } : {}),
    ...(route.runtime ? { runtime: route.runtime } : {}),
  };
}

/**
 * Writes a session's event log. Events of one session are written one at a time and numbered in
 * order; transient events are published without being stored. The session's lifecycle events
 * (started, suspended, resumed, renamed, closed, archived, turn finished) are also published on the event bus, from here only.
 */
export class SessionEvents {
  private readonly writes = new Map<string, Promise<unknown>>();
  private readonly sequences = new Map<string, number>();
  /** Each session's latest agent message, for the preview of the turn it belongs to. */
  private readonly lastMessages = new Map<string, { turnId?: string; text: string }>();

  constructor(
    private readonly store: Store,
    private readonly stream: SessionStream,
    private readonly bus: EventPublisher,
  ) {}

  emit(
    session: SessionRoute,
    type: EventRecord["type"],
    runtime: EventRecord["runtime"],
    payload: unknown,
  ): Promise<EventRecord> {
    const previous = this.writes.get(session.sessionId) ?? Promise.resolve();
    const write = previous.then(() => this.write(session, type, runtime, payload));
    this.writes.set(
      session.sessionId,
      write.catch(() => {}),
    );
    return write;
  }

  /** A session's stored events, read once the events emitted so far have been written. */
  async list(sessionId: string, query: EventQuery = {}): Promise<EventRecord[]> {
    await this.writes.get(sessionId);
    return this.store.listEvents(sessionId, query);
  }

  /** The session's most recent stored event of one of `types`, read like `list`. */
  async latest(sessionId: string, types: readonly string[]): Promise<EventRecord | null> {
    await this.writes.get(sessionId);
    return this.store.latestEvent(sessionId, types);
  }

  /** Drops what is kept for a session that is gone. */
  forget(sessionId: string): void {
    this.writes.delete(sessionId);
    this.sequences.delete(sessionId);
    this.lastMessages.delete(sessionId);
  }

  private async write(
    session: SessionRoute,
    type: EventRecord["type"],
    runtime: EventRecord["runtime"],
    payload: unknown,
  ): Promise<EventRecord> {
    const { sessionId } = session;
    const sequence =
      (this.sequences.get(sessionId) ?? (await this.store.getLatestEventSequence(sessionId))) + 1;
    this.sequences.set(sessionId, sequence);
    const turnId = turnIdOf(payload);
    const record: EventRecord = {
      id: `evt_${randomUUID()}`,
      projectId: session.projectId,
      sessionId,
      sequence,
      type,
      runtime,
      ...(turnId ? { turnId } : {}),
      payload,
      createdAt: new Date().toISOString(),
      schemaVersion: 1,
    };
    if (!isTransientEvent(type)) await this.store.appendEvent(record);
    this.stream.publish(record);
    const event = this.domainEventFor(session, record);
    if (event) this.bus.publish(event);
    return record;
  }

  private domainEventFor(route: SessionRoute, record: EventRecord): NewDomainEvent | undefined {
    const payload = (record.payload ?? {}) as Record<string, unknown>;
    const session = sessionView(route);
    const cause = readEventCause(route.metadata?.cause);
    const base = { projectId: route.projectId, ...(cause ? { cause } : {}) };
    const sessionSubject = { kind: "session", id: route.sessionId } as const;
    switch (record.type) {
      case "agent.message.completed":
        if (typeof payload.text === "string") {
          this.lastMessages.set(route.sessionId, {
            ...(record.turnId ? { turnId: record.turnId } : {}),
            text: payload.text,
          });
        }
        return undefined;
      case "session.started":
        return { ...base, type: "session.created", subject: sessionSubject, data: { session } };
      case "session.suspended":
      case "session.resumed":
        return { ...base, type: "session.changed", subject: sessionSubject, data: { session } };
      case "session.renamed": {
        const title = typeof payload.title === "string" ? payload.title : session.title;
        return {
          ...base,
          type: "session.changed",
          subject: sessionSubject,
          data: { session: { ...session, ...(title ? { title } : {}) } },
        };
      }
      case "session.closed":
        return {
          ...base,
          type: "session.ended",
          subject: sessionSubject,
          data: { session, reason: "closed" },
        };
      case "session.archived":
        return {
          ...base,
          type: "session.ended",
          subject: sessionSubject,
          data: {
            session,
            reason: "archived",
            ...(typeof payload.reason === "string" ? { detail: payload.reason } : {}),
          },
        };
      case "turn.completed":
      case "turn.failed":
      case "turn.interrupted": {
        const turnId = record.turnId ?? "";
        const last = this.lastMessages.get(route.sessionId);
        this.lastMessages.delete(route.sessionId);
        const outputPreview =
          last && last.turnId === turnId ? last.text.slice(0, OUTPUT_PREVIEW_LENGTH) : undefined;
        return {
          ...base,
          type: "turn.finished",
          subject: { kind: "turn", id: turnId },
          data: {
            session,
            turnId,
            status: record.type.slice("turn.".length) as "completed" | "failed" | "interrupted",
            ...(typeof payload.error === "string" ? { error: payload.error } : {}),
            ...(outputPreview ? { outputPreview } : {}),
          },
        };
      }
      default:
        return undefined;
    }
  }
}

function turnIdOf(payload: unknown): string | undefined {
  if (typeof payload !== "object" || payload === null) return undefined;
  const { turnId } = payload as { turnId?: unknown };
  return typeof turnId === "string" ? turnId : undefined;
}
