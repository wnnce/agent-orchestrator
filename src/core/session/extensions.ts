import type { ContextOptions, ScopedContext } from "../context/project-context.ts";
import { untilAborted } from "../context/abort.ts";
import { execute } from "../context/execution.ts";
import type { ExtensionOrigin, Origin } from "../../domain/origin.ts";
import type { ContextBlock, ContextStage, TurnInput, TurnOutcome } from "../../domain/turn.ts";
import type { EventRecord, SessionRoute, TurnRecord } from "../../domain/types.ts";
import type { ActiveExtension } from "../extensions/registry.ts";
import type { AfterTurnContext, BeforeTurnContext, ExtensionContext } from "../extensions/sdk.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import type { SessionEvents } from "./events.ts";

/** The events after which the agent no longer has the context it was given before. */
export const CONTEXT_EPOCH_BOUNDARIES = [
  "session.started",
  "session.runtime_reset",
  "compaction.completed",
] as const;

/** How much text one block may carry, by stage. */
const MAX_BLOCK_TEXT: Readonly<Record<ContextStage, number>> = {
  instructions: 4_000,
  beforeTurn: 2_000,
};

const TRUNCATED = "…(truncated)";

export interface SessionExtensionsDeps {
  /** The extensions that run, in order. */
  readonly extensions: { active(): readonly ActiveExtension[] };
  readonly events: SessionEvents;
  readonly createContext: (origin: Origin, options: ContextOptions) => ScopedContext;
  readonly logger: Logger;
}

/** The turn extensions are called for. */
export interface ExtensionTurn {
  readonly session: SessionRoute;
  readonly workspacePath: string;
  readonly turn: TurnRecord;
}

/** A turn's input, and every block contributed to it, delivered or not. */
export interface PreparedTurn {
  readonly input: TurnInput;
  readonly blocks: readonly ContextBlock[];
}

/** How a turn ended, as `afterTurn` sees it. */
export interface TurnResult {
  readonly status: TurnOutcome;
  readonly output?: string | undefined;
  readonly error?: string | undefined;
  readonly durationMs: number;
}

/**
 * Runs a project's extensions for the turns of its sessions. The extensions of one stage run at
 * the same time and their blocks are ordered as the extensions are. What the agent already has
 * is read from the session's events, so it holds across restarts and needs no bookkeeping.
 */
export class SessionExtensions {
  private readonly observing = new Set<Promise<void>>();

  constructor(private readonly deps: SessionExtensionsDeps) {}

  /**
   * Asks the extensions for the turn's context: instructions from those that have not given
   * them in the current context epoch, and every extension's context for this turn. Records the
   * blocks as `turn.context` and returns the turn's input.
   */
  async prepare(subject: ExtensionTurn, runtime: string): Promise<PreparedTurn> {
    const text = subject.turn.input;
    const extensions = this.deps.extensions.active();
    if (!extensions.some((extension) => extension.instructions || extension.beforeTurn)) {
      return { input: { blocks: [], text }, blocks: [] };
    }
    const epoch = await this.epoch(subject.session.sessionId);
    const instructed = new Set(
      epoch.filter((block) => block.stage === "instructions").map((block) => block.extension),
    );
    const [instructions, context] = await Promise.all([
      Promise.all(
        extensions
          .filter((extension) => extension.instructions && !instructed.has(extension.id))
          .map((extension) => this.instructionsOf(extension, subject)),
      ),
      Promise.all(
        extensions
          .filter((extension) => extension.beforeTurn)
          .map((extension) => this.contextOf(extension, subject, epoch)),
      ),
    ]);
    const blocks = [...instructions, ...context].filter(
      (block): block is ContextBlock => block !== undefined,
    );
    if (blocks.length > 0) {
      await this.deps.events.emit(subject.session, "turn.context", runtime, {
        turnId: subject.turn.id,
        blocks,
      });
    }
    return { input: { blocks: blocks.filter(isDelivered), text }, blocks };
  }

  /** Tells the extensions a turn has ended. Returns at once; the calls run on their own. */
  finished(subject: ExtensionTurn, blocks: readonly ContextBlock[], result: TurnResult): void {
    for (const extension of this.deps.extensions.active()) {
      if (!extension.afterTurn) continue;
      const call = this.observe(extension, subject, blocks, result).finally(() =>
        this.observing.delete(call),
      );
      this.observing.add(call);
    }
  }

  /** Waits for the `afterTurn` calls still running; each is bounded by its timeout. */
  async stop(): Promise<void> {
    await Promise.allSettled([...this.observing]);
  }

  /** The blocks given to the agent since its context last started anew. */
  private async epoch(sessionId: string): Promise<ContextBlock[]> {
    const { events } = this.deps;
    const boundary = await events.latest(sessionId, CONTEXT_EPOCH_BOUNDARIES);
    const records = await events.list(sessionId, {
      after: boundary?.sequence ?? 0,
      types: ["turn.context"],
    });
    return records.flatMap(blocksOf);
  }

  private instructionsOf(
    extension: ActiveExtension,
    subject: ExtensionTurn,
  ): Promise<ContextBlock | undefined> {
    return this.contribute(extension, "instructions", subject, async (ctx) => {
      const text = await extension.instructions?.(ctx);
      if (text === undefined) return undefined;
      if (typeof text !== "string") throw new Error("instructions must return a string");
      return { text };
    });
  }

  private contextOf(
    extension: ActiveExtension,
    subject: ExtensionTurn,
    epoch: readonly ContextBlock[],
  ): Promise<ContextBlock | undefined> {
    const own = epoch.filter((block) => block.extension === extension.id && isDelivered(block));
    return this.contribute(extension, "beforeTurn", subject, async (base) => {
      const ctx: BeforeTurnContext = {
        ...base,
        turn: { id: subject.turn.id, input: subject.turn.input },
        epoch: { fresh: epoch.length === 0, blocks: own },
      };
      const contribution = await extension.beforeTurn?.(ctx);
      if (contribution === undefined) return undefined;
      if (
        typeof contribution !== "object" ||
        contribution === null ||
        typeof (contribution as { text?: unknown }).text !== "string"
      ) {
        throw new Error("beforeTurn must return { text, summary? } or undefined");
      }
      return contribution as { text: string; summary?: unknown };
    });
  }

  /** Calls one stage of an extension and turns what it returns, or how it failed, into a block. */
  private async contribute(
    extension: ActiveExtension,
    stage: ContextStage,
    subject: ExtensionTurn,
    run: (ctx: ExtensionContext) => Promise<{ text: string; summary?: unknown } | undefined>,
  ): Promise<ContextBlock | undefined> {
    const startedAt = performance.now();
    const block = { extension: extension.id, stage };
    try {
      const result = await this.call(extension, stage, subject, run);
      const durationMs = Math.round(performance.now() - startedAt);
      if (!result || !result.text.trim()) return undefined;
      const max = MAX_BLOCK_TEXT[stage];
      const truncated = result.text.length > max;
      return {
        ...block,
        text: truncated ? result.text.slice(0, max) + TRUNCATED : result.text,
        status: truncated ? "truncated" : "ok",
        durationMs,
        ...(result.summary !== undefined ? { summary: result.summary } : {}),
      };
    } catch (error) {
      const timedOut = error instanceof ExtensionTimeoutError;
      this.deps.logger.warn(`extension ${stage} ${timedOut ? "timed out" : "failed"}`, {
        projectId: subject.session.projectId,
        sessionId: subject.session.sessionId,
        turnId: subject.turn.id,
        extensionId: extension.id,
        error: (error as Error).message,
      });
      return {
        ...block,
        text: "",
        status: timedOut ? "timeout" : "failed",
        durationMs: Math.round(performance.now() - startedAt),
        error: (error as Error).message,
      };
    }
  }

  private async observe(
    extension: ActiveExtension,
    subject: ExtensionTurn,
    blocks: readonly ContextBlock[],
    result: TurnResult,
  ): Promise<void> {
    try {
      await this.call(extension, "afterTurn", subject, async (base) => {
        const ctx: AfterTurnContext = {
          ...base,
          turn: { id: subject.turn.id, input: subject.turn.input, ...result },
          blocks: blocks.filter((block) => block.extension === extension.id),
        };
        await extension.afterTurn?.(ctx);
      });
    } catch (error) {
      this.deps.logger.warn("extension afterTurn failed", {
        projectId: subject.session.projectId,
        sessionId: subject.session.sessionId,
        turnId: subject.turn.id,
        extensionId: extension.id,
        error: (error as Error).message,
      });
    }
  }

  /** Runs `run` with the extension's context for `stage`, within the extension's timeout. */
  private async call<T>(
    extension: ActiveExtension,
    stage: ExtensionOrigin["stage"],
    subject: ExtensionTurn,
    run: (ctx: ExtensionContext) => Promise<T>,
  ): Promise<T> {
    const { session, turn, workspacePath } = subject;
    const origin: ExtensionOrigin = {
      kind: "extension",
      extensionId: extension.id,
      stage,
      sessionId: session.sessionId,
      turnId: turn.id,
    };
    return execute(
      origin,
      {
        projectId: session.projectId,
        timeoutMs: extension.timeoutMs,
        timeoutError: () => new ExtensionTimeoutError(extension.timeoutMs),
      },
      async ({ signal }) => {
        const scoped = this.deps.createContext(origin, { signal });
        const ctx: ExtensionContext = {
          ...scoped.context,
          origin,
          extension: { id: extension.id, name: extension.name, options: extension.options },
          session: {
            id: session.sessionId,
            ...(session.source ? { source: session.source } : {}),
            ...(session.owner ? { owner: session.owner } : {}),
            workspace: workspacePath,
          },
        };
        try {
          return await untilAborted(
            Promise.resolve().then(() => run(ctx)),
            signal,
          );
        } finally {
          await scoped.dispose().catch(() => {});
        }
      },
    );
  }
}

class ExtensionTimeoutError extends Error {
  constructor(timeoutMs: number) {
    super(`timed out after ${timeoutMs}ms`);
    this.name = "ExtensionTimeoutError";
  }
}

function isDelivered(block: ContextBlock): boolean {
  return block.status === "ok" || block.status === "truncated";
}

/** The blocks a stored `turn.context` event carries. */
function blocksOf(record: EventRecord): ContextBlock[] {
  const blocks = (record.payload as { blocks?: unknown } | null)?.blocks;
  return Array.isArray(blocks) ? (blocks as ContextBlock[]) : [];
}
