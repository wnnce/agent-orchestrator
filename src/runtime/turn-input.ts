import type { ContextBlock } from "../domain/turn-input.ts";

/**
 * The text an agent sees for one context block: the block wrapped in a tag that names the
 * extension, so the model can tell it apart from what the user wrote. Runtimes send each block
 * as its own part of the turn's input.
 */
export function contextBlockText(block: ContextBlock): string {
  const kind = block.stage === "instructions" ? "instructions" : "context";
  return `<extension id="${block.extension}" kind="${kind}">\n${block.text}\n</extension>`;
}
