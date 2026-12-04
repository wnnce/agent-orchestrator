/** How a turn ended. */
export type TurnOutcome = "completed" | "failed" | "interrupted";

/** The stage of a turn an extension contributes a context block in. */
export type ContextStage = "instructions" | "beforeTurn";

/** How an extension's contribution to a turn went. */
export type ContextBlockStatus = "ok" | "truncated" | "failed" | "timeout";

/**
 * A piece of context an extension adds to a turn, kept apart from what the user wrote. Failed
 * and timed-out blocks carry no text and are recorded but never sent to the agent.
 */
export interface ContextBlock {
  /** The id of the extension that contributed the block. */
  readonly extension: string;
  readonly stage: ContextStage;
  readonly text: string;
  readonly status: ContextBlockStatus;
  readonly durationMs: number;
  /** The extension's own structured account of the block, for the event log and the web app. */
  readonly summary?: unknown;
  readonly error?: string | undefined;
}

/** What an agent runtime receives for a turn: extension context first, then the user's words. */
export interface TurnInput {
  /** Delivered blocks only (`ok` or `truncated`), in order: instructions, then context. */
  readonly blocks: readonly ContextBlock[];
  /** What the user (or whoever submitted the turn) wrote, never rewritten. */
  readonly text: string;
}
