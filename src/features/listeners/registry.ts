import type { ContextOptions, ScopedContext } from "../../core/context/index.ts";
import { untilAborted } from "../../core/context/abort.ts";
import { originSpanAttributes, type ListenerOrigin } from "../../domain/origin.ts";
import {
  STATE_EVENT_TYPES,
  type DomainEvent,
  type DomainEventType,
  type EventBus,
  type EventWhere,
  type Unsubscribe,
} from "../../core/events/index.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import {
  SpanKind,
  detached,
  linksTo,
  markSpanFailed,
  withSpan,
} from "../../platform/observability/tracing.ts";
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

interface ListenerDelivery {
  readonly event: DomainEvent;
  readonly listener: LoadedListener;
}

/**
 * Hands one listener its events. Events of the same subject are handled one after another in
 * the order they were published; different subjects are handled side by side, up to the
 * listener's concurrency. A state event still waiting replaces the older one of its subject.
 */
class ListenerRunner {
  /** Waiting events, per subject; a subject is here only while it has some. */
  private readonly pending = new Map<string, ListenerDelivery[]>();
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
    public listener: LoadedListener,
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
    if (!this.passesFilter(listener, event)) return;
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
    const delivery = { event, listener };
    if (queue && STATE_EVENT_TYPES.has(event.type)) {
      const stale = queue.findIndex(
        (waiting) => waiting.listener === listener && waiting.event.type === event.type,
      );
      if (stale >= 0) {
        queue[stale] = delivery;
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
    if (queue) queue.push(delivery);
    else {
      this.pending.set(key, [delivery]);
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

  private passesFilter(listener: LoadedListener, event: DomainEvent): boolean {
    if (!listener.filter) return true;
    try {
      return listener.filter(event);
    } catch (error) {
      this.deps.logger.warn("listener filter failed", {
        listenerId: listener.id,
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
        const delivery = queue?.shift();
        if (!delivery) break;
        if (queue!.length === 0) this.pending.delete(key);
        this.pendingCount--;
        try {
          await this.handle(delivery);
        } catch (error) {
          // `handle` records the handler's own failures; this is a failure around it.
          this.counts.failed++;
          this.deps.logger.error("listener could not handle an event", {
            listenerId: delivery.listener.id,
            eventId: delivery.event.id,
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

  private async handle({ event, listener }: ListenerDelivery): Promise<void> {
    const { deps } = this;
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

interface ListenerSubscription {
  readonly runner: ListenerRunner;
  unsubscribe: Unsubscribe | undefined;
}

/**
 * The listeners of one project (`projects/<id>/listeners/`) or the global ones
 * (`projects/.listeners/`), subscribed to the event bus once loaded.
 */
export class ProjectListeners {
  private subscriptions = new Map<string, ListenerSubscription>();
  private readonly retiring = new Map<string, ListenerRunner>();

  constructor(private readonly deps: ProjectListenersDeps) {}

  /** Replaces subscriptions after the full directory has been read. */
  async load(dir: string, rootDir = dir): Promise<number> {
    const { scope, logger } = this.deps;
    const listeners = await loadListeners(dir, logger, rootDir);
    const previous = this.subscriptions;
    this.subscriptions = new Map();
    for (const subscription of previous.values()) subscription.unsubscribe?.();
    for (const listener of listeners) {
      this.subscribe(listener, previous.get(listener.id)?.runner);
      previous.delete(listener.id);
    }
    for (const [id, { runner }] of previous) this.retire(id, runner);
    if (listeners.length > 0) {
      logger.info("listeners loaded", {
        scope,
        listeners: listeners.map((listener) => listener.id),
      });
    }
    return listeners.length;
  }

  /** Subscribes one listener, replacing its subscription if already present. */
  add(listener: LoadedListener): void {
    const previous = this.subscriptions.get(listener.id);
    previous?.unsubscribe?.();
    this.subscribe(listener, previous?.runner);
  }

  private subscribe(listener: LoadedListener, existing?: ListenerRunner): void {
    const runner =
      existing ?? this.retiring.get(listener.id) ?? new ListenerRunner(listener, this.deps);
    this.retiring.delete(listener.id);
    runner.listener = listener;
    const { scope, bus } = this.deps;
    const unsubscribe = bus.subscribe(
      { projectId: scope, types: listener.types, where: listener.where },
      (event) => runner.offer(event),
    );
    this.subscriptions.set(listener.id, { runner, unsubscribe });
  }

  private retire(id: string, runner: ListenerRunner): void {
    this.retiring.set(id, runner);
    void runner.idle().then(() => {
      if (this.retiring.get(id) === runner) this.retiring.delete(id);
    });
  }

  list(): ListenerSummary[] {
    return [...this.subscriptions.values()].map(({ runner: { listener, stats } }) => ({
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
    const runners = [...this.retiring.values()];
    for (const subscription of this.subscriptions.values()) {
      subscription.unsubscribe?.();
      subscription.unsubscribe = undefined;
      runners.push(subscription.runner);
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    const timedOut = new Promise<"timeout">((resolve) => {
      timer = setTimeout(() => resolve("timeout"), STOP_DRAIN_MS);
    });
    const outcome = await Promise.race([
      Promise.all(runners.map((runner) => runner.idle())),
      timedOut,
    ]);
    clearTimeout(timer);
    if (outcome === "timeout") {
      this.deps.logger.warn("listeners did not finish in time; dropping what is left", {
        scope: this.deps.scope,
      });
      for (const runner of runners) runner.discardPending();
    }
  }
}
