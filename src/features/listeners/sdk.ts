import { z } from "zod";
import type { ProjectContext } from "../../core/context/types.ts";
import type { ListenerOrigin } from "../../domain/origin.ts";
import {
  CUSTOM_EVENT_TYPE_RE,
  DOMAIN_EVENT_TYPES,
  EVENT_WHERE_KEYS,
  type DomainEvent,
  type DomainEventType,
  type EventWhere,
} from "../../core/events/index.ts";

/** What a listener's `handle` receives: the project context acting as this event's handling. */
export interface ListenerContext extends ProjectContext {
  readonly origin: ListenerOrigin;
  readonly listener: { readonly id: string; readonly name: string };
}

export interface ListenerSpec<T extends DomainEventType = DomainEventType> {
  /** Unique within the project (or among global listeners). Defaults to the file name. */
  readonly id?: string | undefined;
  /** A name for people, shown in logs and listener listings. */
  readonly name: string;
  readonly description?: string | undefined;
  /** The event types to handle; `handle` gets events of exactly these types. */
  readonly on: T | readonly [T, ...T[]];
  /** Field conditions the event bus checks before the listener sees an event. */
  readonly where?: EventWhere | undefined;
  /**
   * A further check, for what `where` cannot say. It runs synchronously for each event that
   * matched `where`, so it must be quick and must not have side effects.
   */
  readonly filter?: ((event: DomainEvent<T>) => boolean) | undefined;
  /**
   * How many subjects (sessions, runs, executions) are handled at the same time; 4 by default.
   * Events of one subject are always handled one after another, in order.
   */
  readonly concurrency?: number | undefined;
  /** How long one event's handling may take before `ctx.signal` aborts; 30s by default. */
  readonly timeoutMs?: number | undefined;
  readonly handle: (event: DomainEvent<T>, ctx: ListenerContext) => Promise<void> | void;
}

const LISTENER_BRAND = "AgentOrchestratorListener" as const;

/** A listener as `defineListener` returns it; the loader accepts nothing else. */
export type DefinedListener<T extends DomainEventType = DomainEventType> = ListenerSpec<T> & {
  readonly __brand: typeof LISTENER_BRAND;
};

/**
 * Declares a listener. A file under `projects/<id>/listeners/` (or `projects/.listeners/` for
 * every project) default-exports one, and it is called for each event it selects:
 *
 * ```ts
 * export default defineListener({
 *   name: "Failed runs",
 *   on: "pipeline.run.changed",
 *   where: { status: "failed" },
 *   async handle(event, ctx) {
 *     await ctx.notify({ title: `${event.data.run.title} failed`, text: event.data.run.statusSummary ?? "" });
 *   },
 * });
 * ```
 */
export function defineListener<const T extends DomainEventType>(
  spec: ListenerSpec<T>,
): DefinedListener<T> {
  return { ...spec, __brand: LISTENER_BRAND };
}

export function isDefinedListener(value: unknown): value is DefinedListener {
  return (
    typeof value === "object" &&
    value !== null &&
    (value as { __brand?: unknown }).__brand === LISTENER_BRAND
  );
}

export const LISTENER_ID_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/;

const eventType = z.union([
  z.enum(DOMAIN_EVENT_TYPES),
  z.string().regex(CUSTOM_EVENT_TYPE_RE, "unknown event type"),
]);
const isFunction = (value: unknown) => typeof value === "function";

/** Validates what `defineListener` was given. */
export const listenerSpecSchema = z
  .object({
    __brand: z.literal(LISTENER_BRAND),
    id: z.string().regex(LISTENER_ID_RE, "invalid listener id").optional(),
    name: z.string().trim().min(1),
    description: z.string().optional(),
    on: z.union([eventType, z.array(eventType).min(1)]),
    where: z
      .partialRecord(z.enum(EVENT_WHERE_KEYS), z.union([z.string(), z.array(z.string()).min(1)]))
      .optional(),
    filter: z.custom((value) => isFunction(value), "filter must be a function").optional(),
    concurrency: z.number().int().min(1).max(32).optional(),
    timeoutMs: z.number().positive().optional(),
    handle: z.custom((value) => isFunction(value), "handle must be a function"),
  })
  .strict();
