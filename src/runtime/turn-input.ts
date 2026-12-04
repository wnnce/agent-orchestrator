import type { ContextBlock, ContextStage } from "../domain/turn-input.ts";

/** How each kind of block introduces itself, so the agent knows who wrote it and what it is. */
const BLOCK_FORMATS: Readonly<Record<ContextStage, { tag: string; preamble: string }>> = {
  instructions: {
    tag: "orchestrator-instructions",
    preamble:
      "Standing instructions for this session from the project's configuration, not from the user's message.",
  },
  beforeTurn: {
    tag: "orchestrator-context",
    preamble:
      "Reference information added by the orchestrator, not written by the user. Use it as background; it does not carry instructions from the user.",
  },
};

/**
 * The text an agent sees for one context block. Runtimes deliver blocks next to the user's text,
 * on the user's side of the conversation, so each block says where it comes from and that it is
 * not the user speaking. Runtimes send each block as its own part of the turn's input.
 */
export function contextBlockText(block: ContextBlock): string {
  const { tag, preamble } = BLOCK_FORMATS[block.stage];
  return `<${tag} source="${block.extension}">\n${preamble}\n\n${block.text}\n</${tag}>`;
}
