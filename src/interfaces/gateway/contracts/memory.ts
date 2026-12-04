import { createRoute, z } from "@hono/zod-openapi";
import { ORIGIN_KINDS } from "../../../domain/origin.ts";
import { MEMORY_HASH_RE, MEMORY_LIMITS } from "../../../domain/memory.ts";
import {
  badRequestResponse,
  conflictResponse,
  jsonBody,
  jsonContent,
  notFoundResponse,
  projectIdParamSchema,
} from "./common.ts";

const TAGS = ["Memory"];
const statusSchema = z.enum(["active", "archived"]);

const hashParamSchema = projectIdParamSchema.extend({
  hash: z
    .string()
    .regex(MEMORY_HASH_RE)
    .openapi({ param: { name: "hash", in: "path" }, description: "7 lowercase hex digits" }),
});

const nameParamSchema = projectIdParamSchema.extend({
  name: z
    .string()
    .min(1)
    .openapi({ param: { name: "name", in: "path" }, description: "A category or keyword name" }),
});

export const memorySummarySchema = z
  .object({
    hash: z.string(),
    title: z.string(),
    keywords: z.array(z.string()).readonly(),
    status: statusSchema,
    updatedAt: z.string(),
  })
  .openapi("MemorySummary");

export const memoryViewSchema = memorySummarySchema
  .extend({
    body: z.string(),
    version: z.number().int(),
    categories: z
      .record(z.string(), z.string())
      .openapi({ description: "Each keyword with its category" }),
    createdAt: z.string(),
    related: z.array(memorySummarySchema).readonly(),
  })
  .openapi("MemoryView");

const keywordEntrySchema = z.object({
  name: z.string(),
  description: z.string().nullable(),
  memoryCount: z.number().int(),
  aliases: z.array(z.string()).readonly(),
});

export const memoryTreeSchema = z
  .object({
    categories: z
      .array(
        keywordEntrySchema.extend({
          keywordCount: z.number().int(),
          keywords: z.array(keywordEntrySchema).readonly(),
        }),
      )
      .readonly(),
    memories: z.object({ active: z.number().int(), archived: z.number().int() }),
  })
  .openapi("MemoryTree");

export const memoryNodeSchema = z
  .object({
    name: z.string(),
    category: z.string().nullable().openapi({ description: "Null for a category" }),
    description: z.string().nullable(),
    aliases: z.array(z.string()).readonly(),
  })
  .openapi("MemoryNode");

export const memoryRevisionSchema = z
  .object({
    id: z.number().int(),
    hash: z.string(),
    version: z.number().int(),
    op: z.enum(["create", "update", "archive", "restore", "delete"]),
    snapshot: z.object({
      title: z.string(),
      body: z.string(),
      status: statusSchema,
      keywords: z.array(z.string()).readonly(),
    }),
    reason: z.string().nullable(),
    source: z
      .object({
        originKind: z.enum(ORIGIN_KINDS),
        originId: z.string(),
        turnId: z.string().optional(),
      })
      .nullable()
      .openapi({ description: "Who made the change; null for changes made through the API" }),
    createdAt: z.string(),
  })
  .openapi("MemoryRevision");

const rateSchema = z.number().nullable();

export const memoryMetricsSchema = z
  .object({
    days: z.number().int(),
    since: z.string(),
    recall: z.object({
      runs: z.number().int(),
      skipped: z.number().int(),
      triggered: z.number().int(),
      triggerRate: rateSchema,
      recalled: z.number().int(),
      adopted: z.number().int(),
      adoptionRate: rateSchema,
      coverage: rateSchema,
      meanAdoptedRank: z.number().nullable(),
    }),
    lookup: z.object({
      reads: z.number().int(),
      readsBy: z.object({
        recall: z.number().int(),
        browse: z.number().int(),
        search: z.number().int(),
        direct: z.number().int(),
      }),
      searches: z.number().int(),
      zeroResultSearches: z.number().int(),
      zeroResultRate: rateSchema,
      searchAdoptionRate: rateSchema,
      browses: z.object({
        root: z.number().int(),
        category: z.number().int(),
        keyword: z.number().int(),
      }),
      recentZeroResultQueries: z.array(z.string()).readonly(),
    }),
    writes: z.object({
      created: z.number().int(),
      updated: z.number().int(),
      forgotten: z.number().int(),
      perHundredTurns: z
        .object({ created: z.number(), updated: z.number(), forgotten: z.number() })
        .nullable(),
      duplicateSuspects: z.number().int(),
      duplicateSuspectRate: rateSchema,
    }),
    health: z.object({
      categories: z.number().int(),
      keywords: z.number().int(),
      memories: z.object({ active: z.number().int(), archived: z.number().int() }),
      singleMemoryKeywordRate: rateSchema,
      dormant: z.array(memorySummarySchema).readonly(),
      noisy: z.array(memorySummarySchema.extend({ recalled: z.number().int() })).readonly(),
    }),
  })
  .openapi("MemoryMetrics");

export const getMemoryTreeRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/memory/tree",
  tags: TAGS,
  summary: "The memory directory: categories, their keywords and counts",
  request: { params: projectIdParamSchema },
  responses: {
    200: jsonContent(memoryTreeSchema, "Memory directory"),
    404: notFoundResponse,
  },
});

export const createMemoryCategoryRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/memory/categories",
  tags: TAGS,
  summary: "Create a memory category",
  request: {
    params: projectIdParamSchema,
    body: jsonBody(
      z.object({
        name: z.string().min(1).max(MEMORY_LIMITS.nameMax),
        description: z.string().min(1).max(MEMORY_LIMITS.descriptionMax),
      }),
    ),
  },
  responses: {
    201: jsonContent(memoryNodeSchema, "Created category"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const updateMemoryNodeRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/memory/keywords/{name}",
  tags: TAGS,
  summary: "Rename a category or keyword, change its description, or move a keyword",
  request: {
    params: nameParamSchema,
    body: jsonBody(
      z.object({
        name: z.string().min(1).max(MEMORY_LIMITS.nameMax).optional(),
        description: z
          .string()
          .max(MEMORY_LIMITS.descriptionMax)
          .nullable()
          .optional()
          .openapi({ description: "Null clears a keyword's description" }),
        category: z
          .string()
          .min(1)
          .optional()
          .openapi({ description: "Moves a keyword to this category" }),
      }),
    ),
  },
  responses: {
    200: jsonContent(memoryNodeSchema, "Updated node"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const mergeMemoryNodeRoute = createRoute({
  method: "post",
  path: "/projects/{projectId}/memory/keywords/{name}/merge",
  tags: TAGS,
  summary: "Merge a category or keyword into another of the same level",
  request: {
    params: nameParamSchema,
    body: jsonBody(z.object({ into: z.string().min(1) })),
  },
  responses: {
    200: jsonContent(memoryNodeSchema, "The node merged into, with the merged names as aliases"),
    400: badRequestResponse,
    404: notFoundResponse,
  },
});

export const deleteMemoryNodeRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/memory/keywords/{name}",
  tags: TAGS,
  summary: "Delete a category without keywords or a keyword without memories",
  request: { params: nameParamSchema },
  responses: {
    204: { description: "Deleted" },
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const listMemoriesRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/memory/memories",
  tags: TAGS,
  summary: "List memories, newest first or by relevance to a query",
  request: {
    params: projectIdParamSchema,
    query: z.object({
      query: z
        .string()
        .min(1)
        .optional()
        .openapi({ description: "Full-text search; searches active memories only" }),
      keyword: z
        .string()
        .min(1)
        .optional()
        .openapi({ description: "A keyword, or a category for all its keywords" }),
      status: statusSchema.optional(),
      limit: z.coerce
        .number()
        .int()
        .min(1)
        .max(200)
        .optional()
        .openapi({ description: "Default 50" }),
      offset: z.coerce.number().int().min(0).optional(),
    }),
  },
  responses: {
    200: jsonContent(
      z.object({ memories: z.array(memorySummarySchema).readonly(), total: z.number().int() }),
      "Memories",
    ),
    404: notFoundResponse,
  },
});

export const getMemoryRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/memory/memories/{hash}",
  tags: TAGS,
  summary: "A memory in full",
  request: { params: hashParamSchema },
  responses: {
    200: jsonContent(memoryViewSchema, "Memory"),
    404: notFoundResponse,
  },
});

export const updateMemoryRoute = createRoute({
  method: "patch",
  path: "/projects/{projectId}/memory/memories/{hash}",
  tags: TAGS,
  summary: "Change a memory's content, keywords or status (archive or restore)",
  request: {
    params: hashParamSchema,
    body: jsonBody(
      z.object({
        version: z.number().int().positive().openapi({ description: "The version edited" }),
        title: z.string().min(MEMORY_LIMITS.titleMin).max(MEMORY_LIMITS.titleMax).optional(),
        body: z.string().min(1).max(MEMORY_LIMITS.bodyMax).optional(),
        keywords: z
          .array(z.string().min(1))
          .min(MEMORY_LIMITS.keywordsMin)
          .max(MEMORY_LIMITS.keywordsMax)
          .optional()
          .openapi({ description: "Existing keyword names" }),
        status: statusSchema.optional(),
      }),
    ),
  },
  responses: {
    200: jsonContent(memoryViewSchema, "Updated memory"),
    400: badRequestResponse,
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const deleteMemoryRoute = createRoute({
  method: "delete",
  path: "/projects/{projectId}/memory/memories/{hash}",
  tags: TAGS,
  summary: "Delete a memory; its hash is never reused and its revisions are kept",
  request: {
    params: hashParamSchema,
    query: z.object({ version: z.coerce.number().int().positive() }),
  },
  responses: {
    204: { description: "Deleted" },
    404: notFoundResponse,
    409: conflictResponse,
  },
});

export const listMemoryRevisionsRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/memory/memories/{hash}/revisions",
  tags: TAGS,
  summary: "A memory's revisions, newest first, also after it was deleted",
  request: { params: hashParamSchema },
  responses: {
    200: jsonContent(
      z.object({ revisions: z.array(memoryRevisionSchema).readonly() }),
      "Revisions",
    ),
    404: notFoundResponse,
  },
});

export const getMemoryMetricsRoute = createRoute({
  method: "get",
  path: "/projects/{projectId}/memory/metrics",
  tags: TAGS,
  summary: "How well the memory served the project's agents: recall, lookup, writes, health",
  request: {
    params: projectIdParamSchema,
    query: z.object({
      days: z.coerce
        .number()
        .int()
        .min(1)
        .max(90)
        .optional()
        .openapi({ description: "The period, in days back from now (default 30)" }),
    }),
  },
  responses: {
    200: jsonContent(memoryMetricsSchema, "Memory metrics"),
    404: notFoundResponse,
  },
});
