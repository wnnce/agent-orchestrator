import { z } from "zod";
import type { PipelineInputSchema } from "./types.ts";

const nonEmptyText = z.string().trim().min(1);
const metadataSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .describe("Optional free-form metadata passed along without schema restrictions");

/**
 * Builds the session-specific parameter schema for `pipeline_next`.
 * - When the next node declares an `input` schema, `data` is required and typed directly to it.
 * - When the next node declares no `input` schema (or is terminal), `data` is omitted completely.
 */
export function pipelineNextInput(
  nextInputSchema?: PipelineInputSchema,
): z.ZodObject<z.ZodRawShape> {
  const base = {
    summary: nonEmptyText.describe("Concise conclusion summary of this node's work"),
    content: nonEmptyText.describe(
      "Full Markdown output or deliverable to hand off to the next node",
    ),
    artifacts: z
      .array(nonEmptyText)
      .optional()
      .describe("Optional list of relevant file paths or artifact references"),
    metadata: metadataSchema,
  };
  if (nextInputSchema) {
    return z.object({
      ...base,
      data: nextInputSchema.describe(
        "Required structured data matching the next node's declared input schema",
      ),
    });
  }
  return z.object(base);
}
