import type { ContextBlock, ContextStage, TurnInput } from "../../src/domain/turn-input.ts";

/** A turn input with no context blocks. */
export function textInput(text: string): TurnInput {
  return { blocks: [], text };
}

/** A delivered context block. */
export function contextBlock(
  extension: string,
  text: string,
  stage: ContextStage = "beforeTurn",
): ContextBlock {
  return { extension, stage, text, status: "ok", durationMs: 1 };
}
