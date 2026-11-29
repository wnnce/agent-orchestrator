import type { ContextOptions, ScopedContext } from "../context/index.ts";
import { untilAborted } from "../context/abort.ts";
import { originSpanAttributes, type ListenerOrigin } from "../domain/origin.ts";
import {
  STATE_EVENT_TYPES,
  type DomainEvent,
  type DomainEventType,
  type EventBus,
  type EventWhere,
  type Unsubscribe,
} from "../events/index.ts";
import type { Logger } from "../observability/logger.ts";
import { SpanKind, detached, linksTo, markSpanFailed, withSpan } from "../observability/tracing.ts";
import { loadListeners, type LoadedListener } from "./loader.ts";
import type { ListenerContext } from "./sdk.ts";

const DEFAULT_CONCURRENCY = 4;
const DEFAULT_TIMEOUT_MS = 30_000;
/** Events a listener may have waiting; beyond that new ones are dropped. */
const MAX_PENDING = 100;
/** Listeners reacting to what listeners caused: at most this many in a row. */
export const MAX_LISTENER_DEPTH = 3;
/** How long `stop` waits for handling that is already queued. */
const STOP_DRAIN_MS = 10_000;

export interface ListenerStats {
  readonly delivered: number;
  readonly failed: number;
  /** Events dropped because too many were waiting. */
  readonly dropped: number;
  /** Events not handled because too many listeners led to them. */
  readonly skipped: number;
  readonly lastDeliveredAt?: string | undefined;
  readonly lastError?: { readonly message: string; readonly at: string } | undefined;
}

/** A listener as listed: what it reacts to and how it has done. */
export interface ListenerSummary {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly on: readonly DomainEventType[];
  readonly where?: EventWhere | undefined;
  readonly stats: ListenerStats;
}

/** Builds the project context one event's handling acts through. */
export type ListenerContextFactory = (
  origin: ListenerOrigin,
  options: ContextOptions,
) => ScopedContext;

interface RunnerDeps {
  readonly createContext: ListenerContextFactory;
  readonly logger: Logger;
}

/**
 * Hands one listener its events. Events of the same subject are handled one after another in
 * the order they were published; different subjects are handled side by side, up to the
 * listener's concurrency. A state event still waiting replaces the older one of its subject.
 */
class ListenerRunner {
  /** Waiting events, per subject; a subject is here only while it has some. */
  private readonly pending = new Map<string, DomainEvent[]>();
  /** Subjects with waiting events and nobody handling them, oldest first. */
  private readonly ready: string[] = [];
  /** Subjects being handled now. */
  private readonly active = new Set<string>();
  private pendingCount = 0;
  private idleWaiters: Array<() => void> = [];
  private counts = { delivered: 0, failed: 0, dropped: 0, skipped: 0 };
  private lastDeliveredAt?: string;
  private lastError?: { message: string; at: string };

  constructor(
    readonly listener: LoadedListener,
    private readonly deps: RunnerDeps,
  ) {}

  get concurrency(): number {
    return this.listener.concurrency ?? DEFAULT_CONCURRENCY;
  }

  get stats(): ListenerStats {
    return {
      ...this.counts,
      ...(this.lastDeliveredAt ? { lastDeliveredAt: this.lastDeliveredAt } : {}),
      ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  /** Takes an event the bus matched. Only memory work: handling happens later. */
  offer(event: DomainEvent): void {
    const { listener, deps } = this;
    if (!this.passesFilter(event)) return;
    if ((event.cause?.depth ?? 0) >= MAX_LISTENER_DEPTH) {
      this.counts.skipped++;
      deps.logger.warn("listener skipped an event caused by too many listeners", {
        listenerId: listener.id,
        eventId: event.id,
        eventType: event.type,
        depth: event.cause?.depth,
      });
      return;
    }

    const key = `${event.subject.kind}:${event.subject.id}`;
    const queue = this.pending.get(key);
    if (queue && STATE_EVENT_TYPES.has(event.type)) {
      const stale = queue.findIndex((waiting) => waiting.type === event.type);
      if (stale >= 0) {
        queue[stale] = event;
        return;
      }
    }
    if (this.pendingCount >= MAX_PENDING) {
      this.counts.dropped++;
      deps.logger.warn("listener dropped an event; too many are waiting", {
        listenerId: listener.id,
        eventId: event.id,
        eventType: event.type,
      });
      return;
    }
    if (queue) queue.push(event);
    else {
      this.pending.set(key, [event]);
      if (!this.active.has(key)) this.ready.push(key);
    }
    this.pendingCount++;
    this.pump();
  }

  /** Resolves once nothing is waiting or being handled. */
  idle(): Promise<void> {
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.idleWaiters.push(resolve));
  }

  /** Forgets what is still waiting; handling in progress continues. */
  discardPending(): void {
    this.pending.clear();
    this.ready.length = 0;
    this.pendingCount = 0;
    this.notifyIfIdle();
  }

  private passesFilter(event: DomainEvent): boolean {
    if (!this.listener.filter) return true;
    try {
      return this.listener.filter(event);
    } catch (error) {
      this.deps.logger.warn("listener filter failed", {
        listenerId: this.listener.id,
        eventId: event.id,
        error,
      });
      return false;
    }
  }

  private pump(): void {
    while (this.active.size < this.concurrency) {
      const key = this.ready.shift();
      if (!key) return;
      this.active.add(key);
      // Handling runs outside the publisher's trace; its span links back to it instead.
      void detached(() => this.handleSubject(key));
    }
  }

  private async handleSubject(key: string): Promise<void> {
    try {
      for (;;) {
        const queue = this.pending.get(key);
        const event = queue?.shift();
        if (!event) break;
        if (queue!.length === 0) this.pending.delete(key);
        this.pendingCount--;
        try {
          await this.handle(event);
        } catch (error) {
          // `handle` records the handler's own failures; this is a failure around it.
          this.counts.failed++;
          this.deps.logger.error("listener could not handle an event", {
            listenerId: this.listener.id,
            eventId: event.id,
            error,
          });
        }
      }
    } finally {
      this.active.delete(key);
      this.pump();
      this.notifyIfIdle();
    }
  }

  private async handle(event: DomainEvent): Promise<void> {
    const { listener, deps } = this;
    const origin: ListenerOrigin = {
      kind: "listener",
      listenerId: listener.id,
      eventId: event.id,
      depth: (event.cause?.depth ?? 0) + 1,
    };
    await withSpan(
      `listener ${listener.id}`,
      {
        root: true,
        kind: SpanKind.CONSUMER,
        links: linksTo(event.traceparent),
        attributes: {
          "project.id": event.projectId,
          "event.type": event.type,
          ...originSpanAttributes(origin),
        },
      },
      async (span) => {
        const signal = AbortSignal.timeout(listener.timeoutMs ?? DEFAULT_TIMEOUT_MS);
        const scoped = deps.createContext(origin, { signal });
        const ctx: ListenerContext = {
          ...scoped.context,
          origin,
          listener: { id: listener.id, name: listener.name },
        };
        try {
          await untilAborted(Promise.resolve(listener.handle(event, ctx)), signal);
          this.counts.delivered++;
          this.lastDeliveredAt = new Date().toISOString();
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          this.counts.failed++;
          this.lastError = { message, at: new Date().toISOString() };
          markSpanFailed(span, error);
          ctx.logger.error("listener failed", { eventType: event.type, error });
        } finally {
          await scoped.dispose();
        }
      },
    );
  }

  private isIdle(): boolean {
    return this.active.size === 0 && this.pendingCount === 0;
  }

  private notifyIfIdle(): void {
    if (!this.isIdle()) return;
    for (const resolve of this.idleWaiters.splice(0)) resolve();
  }
}

export interface ProjectListenersDeps {
  /** The project whose events the listeners get, or `"*"` for every project's. */
  readonly scope: string;
  readonly bus: EventBus;
  readonly createContext: ListenerContextFactory;
  readonly logger: Logger;
}

/**
 * The listeners of one project (`projects/<id>/listeners/`) or the global ones
 * (`projects/.listeners/`), subscribed to the event bus once loaded.
 */
export class ProjectListeners {
  private runners: ListenerRunner[] = [];
  private subscriptions: Unsubscribe[] = [];

  constructor(private readonly deps: ProjectListenersDeps) {}

  /** Loads the listeners in `dir` and subscribes them. */
  async load(dir: string): Promise<void> {
    const { scope, logger } = this.deps;
    const listeners = await loadListeners(dir, logger);
    for (const listener of listeners) this.add(listener);
    if (listeners.length > 0) {
      logger.info("listeners loaded", {
        scope,
        listeners: listeners.map((listener) => listener.id),
      });
    }
  }

  /** Subscribes one listener. */
  add(listener: LoadedListener): void {
    const runner = new ListenerRunner(listener, this.deps);
    this.runners.push(runner);
    const { scope, bus } = this.deps;
    this.subscriptions.push(
      bus.subscribe({ projectId: scope, types: listener.types, where: listener.where }, (event) =>
        runner.offer(event),
      ),
    );
  }

  list(): ListenerSummary[] {
    return this.runners.map(({ listener, stats }) => ({
      id: listener.id,
      name: listener.name,
      ...(listener.description ? { description: listener.description } : {}),
      on: listener.types,
      ...(listener.where ? { where: listener.where } : {}),
      stats,
    }));
  }

  /**
   * Unsubscribes, then waits up to 10s for the handling already queued, so events from a
   * shutting-down project are still handled. What is left after that is dropped.
   */
  async stop(): Promise<void> {
    for (const unsubscribe of this.subscriptions.splice(0)) unsubscribe();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), STOP_DRAIN_MS);
    });
    const outcome = await Promise.race([
      Promise.all(this.runners.map((runner) => runner.idle())),
      timedOut,
    ]);
    clearTimeout(timer);
    if (outcome === "timeout") {
      this.deps.logger.warn("listeners did not finish in time; dropping what is left", {
        scope: this.deps.scope,
      });
      for (const runner of this.runners) runner.discardPending();
    }
  }
}
