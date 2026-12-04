import { z } from "zod";
import { MEMORY_HASH_RE, MEMORY_LIMITS, type MemoryTree } from "../../../domain/memory.ts";
import { defineTool } from "../../tools/types.ts";
import { defineExtension } from "../sdk.ts";

const hash = z.string().regex(MEMORY_HASH_RE, "a memory hash is 7 lowercase hex digits");

const browseTool = defineTool({
  name: "memory_browse",
  description:
    "Browse the project memory directory. Without a name: the categories. With a category: its keywords. With a keyword: the titles of its memories (newest first) and the keywords that often go with it. Read a memory in full with memory_read.",
  input: z.object({
    name: z.string().min(1).optional().describe("A category or keyword name"),
  }),
  async run(input, ctx) {
    return ctx.memory.browse(input.name);
  },
});

const searchTool = defineTool({
  name: "memory_search",
  description:
    "Search the project memory by words (titles, keywords and bodies), best matches first. Returns titles, and a snippet when the body matched; read a memory in full with memory_read.",
  input: z.object({
    query: z
      .string()
      .min(1)
      .describe("What to look for, e.g. an error message or the task at hand"),
    keywords: z
      .array(z.string().min(1))
      .max(MEMORY_LIMITS.keywordsMax)
      .optional()
      .describe("Only memories under all of these keywords"),
    limit: z.number().int().min(1).max(20).optional().describe("At most this many (default 8)"),
  }),
  async run(input, ctx) {
    return {
      hits: ctx.memory.search(input.query, { keywords: input.keywords, limit: input.limit ?? 8 }),
    };
  },
});

const readTool = defineTool({
  name: "memory_read",
  description:
    "Read project memories in full: body, keywords, version (needed to update one) and the memories most related to each.",
  input: z.object({
    hashes: z.array(hash).min(1).max(5).describe("The hashes of the memories, e.g. a3f9c2e"),
  }),
  async run(input, ctx) {
    return { memories: ctx.memory.read(input.hashes) };
  },
});

const saveTool = defineTool({
  name: "memory_save",
  description: [
    "Save a lesson to the project memory, or update one.",
    "To create: give title, body and keywords. A keyword that does not exist yet must be declared in newKeywords with its category; a new category must be declared in newCategories with a description. Prefer existing keywords and categories.",
    "To update: memory_read it first, then give its hash and version with only the fields to change; keywords replaces the memory's keywords.",
    "On create, the result lists existing memories that look alike: if one is about the same thing, update it instead and forget the new one.",
  ].join(" "),
  input: z.object({
    hash: hash.optional().describe("The memory to update; omit to create one"),
    version: z.number().int().positive().optional().describe("Required with hash"),
    title: z
      .string()
      .min(MEMORY_LIMITS.titleMin)
      .max(MEMORY_LIMITS.titleMax)
      .optional()
      .describe("The conclusion itself, readable on its own; not a topic"),
    body: z
      .string()
      .min(1)
      .max(MEMORY_LIMITS.bodyMax)
      .optional()
      .describe("Markdown: the details, the why, how to apply it"),
    keywords: z
      .array(z.string().min(1))
      .min(MEMORY_LIMITS.keywordsMin)
      .max(MEMORY_LIMITS.keywordsMax)
      .optional()
      .describe("Keyword names (not categories)"),
    newKeywords: z
      .array(z.object({ name: z.string().min(1), category: z.string().min(1) }))
      .optional()
      .describe("Keywords to create, each in an existing category or one in newCategories"),
    newCategories: z
      .array(z.object({ name: z.string().min(1), description: z.string().min(1) }))
      .optional()
      .describe("Categories to create, each with a one-line description"),
  }),
  async run(input, ctx) {
    return ctx.memory.save(input);
  },
});

const forgetTool = defineTool({
  name: "memory_forget",
  description:
    "Retire a project memory that is wrong or no longer holds. It leaves search and recall; people can still see and restore it.",
  input: z.object({
    hash,
    version: z.number().int().positive(),
    reason: z.string().min(1).max(MEMORY_LIMITS.reasonMax).describe("Why it no longer holds"),
  }),
  async run(input, ctx) {
    return ctx.memory.forget(input);
  },
});

const RULES = `You have a project memory: lessons earlier sessions of this project saved for later ones. Memories hang under keywords, and keywords under categories; the directory below lists them with how many memories each has.

Using it:
- Before starting on a task, look for memories about it: memory_browse a keyword from the directory, or memory_search with the words of the task. When memory titles come with a turn, read those that bear on your work with memory_read.
- A memory says what was true when it was saved. If one turns out wrong or stale, fix it with memory_save or retire it with memory_forget.

Saving:
- Save what a later session would otherwise have to find out again: a pitfall and how you got past it, a convention the repository does not write down, a procedure you worked out.
- Do not save what the code or docs already say plainly, the progress of the current task, or temporary state.
- One memory, one thing. Its title is the conclusion itself, readable on its own (e.g. "bun install in the container needs ~/.bun mounted, or it downloads everything each time"), not a topic like "bun cache".
- Prefer updating an existing memory (memory_read it, then memory_save with its hash and version) to adding a near-duplicate, and existing keywords to new ones.`;

/** How much of the instructions block the directory may take. */
const DIRECTORY_BUDGET = 4_000 - RULES.length - 200;
/** How many keywords a category shows when the full directory does not fit. */
const COMPACT_KEYWORDS = 3;

const options = z
  .object({
    recall: z
      .object({
        enabled: z.boolean().default(true),
        limit: z.number().int().min(1).max(10).default(3),
      })
      .strict()
      .default({ enabled: true, limit: 3 }),
  })
  .strict();

/**
 * The project memory: its rules and directory once per context epoch, the titles of memories
 * that look relevant before each turn, and the tools to browse, search, read, save and forget.
 */
export const memoryExtension = defineExtension({
  id: "memory",
  name: "Project memory",
  description: "Lessons the project's agents saved, offered to its later sessions",
  options,
  tools: [browseTool, searchTool, readTool, saveTool, forgetTool],
  instructions(ctx) {
    return `${RULES}\n\n${directory(ctx.memory.tree())}`;
  },
  beforeTurn(ctx) {
    const { recall } = ctx.extension.options;
    if (!recall.enabled) return undefined;
    const exclude = ctx.epoch.blocks.flatMap((block) => recalledHashes(block.summary));
    const hits = ctx.memory.recall(ctx.turn.input, { limit: recall.limit, exclude });
    if (hits.length === 0) return undefined;
    const lines = hits.map((hit) => `- [${hit.hash}] ${hit.title} (${hit.keywords.join(", ")})`);
    return {
      text: `Project memories that may be relevant (titles only; read the full text with memory_read):\n${lines.join("\n")}`,
      summary: { recalled: hits.map(({ hash, score }) => ({ hash, score })) },
    };
  },
});

/** The directory as the agent sees it: each category with its keywords, most used first. */
function directory(tree: MemoryTree): string {
  if (tree.memories.active === 0) {
    return "The memory is empty so far; save the first lessons as you learn them.";
  }
  const categories = [...tree.categories]
    .filter((category) => category.memoryCount > 0)
    .sort((a, b) => b.memoryCount - a.memoryCount);
  const line = (category: (typeof categories)[number], limit: number) => {
    const keywords = [...category.keywords]
      .filter((keyword) => keyword.memoryCount > 0)
      .sort((a, b) => b.memoryCount - a.memoryCount);
    const shown = keywords.slice(0, limit).map((k) => `${k.name}(${k.memoryCount})`);
    const more = keywords.length - shown.length;
    return `${category.name}(${category.memoryCount}): ${shown.join(" ")}${more > 0 ? ` +${more} more` : ""}`;
  };
  const header = "Directory, as category(memories): keyword(memories) ...";
  let lines = categories.map((category) => line(category, Number.POSITIVE_INFINITY));
  if (lines.join("\n").length > DIRECTORY_BUDGET) {
    lines = categories.map((category) => line(category, COMPACT_KEYWORDS));
  }
  const kept: string[] = [];
  let length = header.length;
  for (const text of lines) {
    if (length + text.length + 1 > DIRECTORY_BUDGET) break;
    kept.push(text);
    length += text.length + 1;
  }
  const rest = lines.length - kept.length;
  if (rest > 0) kept.push(`... ${rest} more categories; see memory_browse`);
  return [header, ...kept].join("\n");
}

/** The hashes a block of this extension recalled, from its summary. */
function recalledHashes(summary: unknown): string[] {
  if (typeof summary !== "object" || summary === null) return [];
  const recalled = (summary as { recalled?: unknown }).recalled;
  if (!Array.isArray(recalled)) return [];
  return recalled.flatMap((entry) =>
    typeof entry === "object" && entry !== null && typeof entry.hash === "string"
      ? [entry.hash as string]
      : [],
  );
}
