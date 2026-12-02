import type { RuntimeEvent } from "@/api/events";
import type { EventStreamOptions } from "@/api/sse";
import { initialSessionState, reduceEvents, type SessionStreamState } from "./reducer";

const RELEASE_GRACE_MS = 3_000;
const KEEP_RELEASED = 5;
const HIDDEN_DISCONNECT_MS = 30_000;

export interface SessionStreamsDeps {
  loadHistory: (sessionId: string) => Promise<RuntimeEvent[]>;
  open: (options: EventStreamOptions) => () => void;
  streamUrl: (sessionId: string, after: number) => string;
  /** Runs `flush` before the next paint; tests flush by hand. */
  scheduleFrame?: (flush: () => void) => () => void;
  /** Side effects of new events beyond the stream state, e.g. refreshing artifacts. */
  onEvents?: (sessionId: string, events: readonly RuntimeEvent[]) => void;
  visibility?: Pick<Document, "visibilityState" | "addEventListener" | "removeEventListener">;
}

interface Entry {
  state: SessionStreamState;
  listeners: Set<() => void>;
  queue: RuntimeEvent[];
  close?: () => void;
  cancelFrame?: () => void;
  releaseTimer?: ReturnType<typeof setTimeout>;
  loading?: Promise<void>;
}

const frame = (flush: () => void) => {
  const handle = requestAnimationFrame(flush);
  return () => cancelAnimationFrame(handle);
};

/**
 * The live state of the sessions on screen, outside React. A session connects when its first
 * reader subscribes and disconnects a moment after its last one leaves; its state is kept for a
 * few sessions so coming back resumes after the last seen event instead of replaying history.
 */
export class SessionStreams {
  private readonly entries = new Map<string, Entry>();
  private hidden = false;
  private hiddenTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(private readonly deps: SessionStreamsDeps) {
    deps.visibility?.addEventListener("visibilitychange", this.onVisibility);
  }

  getState = (sessionId: string): SessionStreamState =>
    this.entries.get(sessionId)?.state ?? initialSessionState;

  subscribe(sessionId: string, listener: () => void): () => void {
    const entry = this.entry(sessionId);
    entry.listeners.add(listener);
    clearTimeout(entry.releaseTimer);
    entry.releaseTimer = undefined;
    if (entry.listeners.size === 1) this.start(sessionId, entry);
    return () => {
      entry.listeners.delete(listener);
      if (entry.listeners.size > 0) return;
      entry.releaseTimer = setTimeout(() => this.stop(sessionId, entry), RELEASE_GRACE_MS);
    };
  }

  dispose(): void {
    this.deps.visibility?.removeEventListener("visibilitychange", this.onVisibility);
    for (const [sessionId, entry] of this.entries) this.stop(sessionId, entry);
    this.entries.clear();
  }

  private entry(sessionId: string): Entry {
    let entry = this.entries.get(sessionId);
    if (!entry) {
      entry = { state: initialSessionState, listeners: new Set(), queue: [] };
      this.entries.set(sessionId, entry);
    }
    return entry;
  }

  private start(sessionId: string, entry: Entry): void {
    if (entry.state.phase === "loading" || entry.state.phase === "error") {
      entry.loading ??= this.load(sessionId, entry);
    } else {
      this.connect(sessionId, entry);
    }
  }

  private async load(sessionId: string, entry: Entry): Promise<void> {
    try {
      const history = await this.deps.loadHistory(sessionId);
      const replayed = reduceEvents(initialSessionState, history);
      this.set(entry, { ...replayed, phase: replayed.phase === "ended" ? "ended" : "live" });
      if (entry.listeners.size > 0) this.connect(sessionId, entry);
    } catch {
      this.set(entry, { ...entry.state, phase: "error" });
    } finally {
      entry.loading = undefined;
    }
  }

  private connect(sessionId: string, entry: Entry): void {
    if (entry.close || entry.state.phase === "ended" || this.hidden) return;
    entry.close = this.deps.open({
      url: () => this.deps.streamUrl(sessionId, entry.state.lastSequence),
      onMessage: (data) => {
        if (typeof data !== "object" || data === null) return;
        entry.queue.push(data as RuntimeEvent);
        entry.cancelFrame ??= (this.deps.scheduleFrame ?? frame)(() =>
          this.flush(sessionId, entry),
        );
      },
    });
  }

  private disconnect(entry: Entry): void {
    entry.close?.();
    entry.close = undefined;
  }

  private flush(sessionId: string, entry: Entry): void {
    entry.cancelFrame = undefined;
    const events = entry.queue;
    entry.queue = [];
    const next = reduceEvents(entry.state, events);
    if (next === entry.state) return;
    this.set(entry, next);
    this.deps.onEvents?.(sessionId, events);
    if (next.phase === "ended") this.disconnect(entry);
  }

  private set(entry: Entry, state: SessionStreamState): void {
    entry.state = state;
    for (const listener of [...entry.listeners]) listener();
  }

  private stop(sessionId: string, entry: Entry): void {
    clearTimeout(entry.releaseTimer);
    entry.releaseTimer = undefined;
    entry.cancelFrame?.();
    entry.cancelFrame = undefined;
    if (entry.queue.length > 0) {
      entry.state = reduceEvents(entry.state, entry.queue);
      entry.queue = [];
    }
    this.disconnect(entry);
    this.evict(sessionId);
  }

  /** Forgets the oldest released sessions beyond the ones kept for a quick return. */
  private evict(justReleased: string): void {
    const released = [...this.entries].filter(
      ([id, entry]) => entry.listeners.size === 0 && id !== justReleased,
    );
    for (const [id] of released.slice(0, Math.max(0, released.length - (KEEP_RELEASED - 1)))) {
      this.entries.delete(id);
    }
  }

  private readonly onVisibility = () => {
    if (this.deps.visibility?.visibilityState === "hidden") {
      this.hiddenTimer ??= setTimeout(() => {
        this.hiddenTimer = undefined;
        this.hidden = true;
        for (const entry of this.entries.values()) this.disconnect(entry);
      }, HIDDEN_DISCONNECT_MS);
      return;
    }
    clearTimeout(this.hiddenTimer);
    this.hiddenTimer = undefined;
    if (!this.hidden) return;
    this.hidden = false;
    for (const [sessionId, entry] of this.entries) {
      if (entry.listeners.size > 0) this.start(sessionId, entry);
    }
  };
}
