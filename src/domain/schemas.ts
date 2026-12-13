import { z } from "zod";
import { NOTIFICATION_LEVELS } from "./notification.ts";
import { REASONING_EFFORTS } from "./types.ts";

export const gitIdentitySchema = z.strictObject({
  name: z.string().min(1).optional(),
  email: z.string().optional(),
});

/** SSH with a private key, given as PEM text (or base64 of it) or as a key file; or an HTTP token. */
export const repoAuthConfigSchema = z.discriminatedUnion("type", [
  z
    .strictObject({
      type: z.literal("ssh-key"),
      privateKey: z.string().trim().min(1).optional(),
      /** Relative to the project directory. */
      keyPath: z.string().trim().min(1).optional(),
    })
    .refine((auth) => (auth.privateKey === undefined) !== (auth.keyPath === undefined), {
      message: "ssh-key auth needs privateKey or keyPath, not both",
    }),
  z.strictObject({ type: z.literal("token"), token: z.string().trim().min(1) }),
]);

/** A project's repository: each session works in its own git worktree of it. */
export const repositoryConfigSchema = z.strictObject({
  url: z.string().trim().min(1),
  baseBranch: z.string().trim().min(1).default("main"),
  /** A local checkout to use as the base repository, relative to the project directory. */
  path: z.string().min(1).optional(),
  auth: repoAuthConfigSchema.optional(),
  committer: gitIdentitySchema.optional(),
});

export const mcpServerConfigSchema = z
  .strictObject({
    name: z.string().min(1),
    url: z.string().url().optional(),
    command: z.string().min(1).optional(),
    args: z.array(z.string()).optional(),
    auth: z.string().min(1).optional(),
    headers: z.record(z.string(), z.string()).optional(),
    required: z.boolean().optional(),
    startupTimeoutSec: z.number().positive().optional(),
    toolTimeoutSec: z.number().positive().optional(),
    enabledTools: z.array(z.string()).optional(),
    disabledTools: z.array(z.string()).optional(),
    approvalMode: z.enum(["auto", "prompt", "writes", "approve"]).optional(),
  })
  .superRefine((server, ctx) => {
    if (!server.url && !server.command) {
      ctx.addIssue({
        code: "custom",
        message: "MCP server needs url or command",
      });
    }
    if (server.url && server.command) {
      ctx.addIssue({
        code: "custom",
        message: "MCP server cannot use both url and command",
      });
    }
  });

/** An empty string, as an unset environment variable gives in a configuration, counts as unset. */
const unsetWhenEmpty = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === "" ? undefined : value), schema.optional());

export const notificationConfigSchema = z
  .strictObject({
    type: z.string().min(1),
    name: z.string().min(1),
    /** The webhook; for `telegram`, a Bot API base other than `https://api.telegram.org`. */
    url: unsetWhenEmpty(z.url()),
    /** Signs Feishu webhook requests; the bearer token of a generic `webhook`. */
    secret: unsetWhenEmpty(z.string()),
    botToken: unsetWhenEmpty(z.string()),
    chatId: unsetWhenEmpty(z.union([z.string(), z.number()]).transform((v) => String(v))),
    /** Only notifications of these levels go to this channel; all of them when absent. */
    levels: z.array(z.enum(NOTIFICATION_LEVELS)).min(1).optional(),
    enabled: z.boolean().optional(),
  })
  .superRefine((config, ctx) => {
    if (config.enabled === false) return;
    if (["webhook", "feishu", "wecom"].includes(config.type) && !config.url) {
      ctx.addIssue({ code: "custom", message: `${config.type} notification needs url` });
    }
    if (config.type === "telegram" && (!config.botToken || !config.chatId)) {
      ctx.addIssue({ code: "custom", message: "telegram notification needs botToken and chatId" });
    }
  });

/** What a project's `project.ts` declares; the project's id is the name of its directory. */
export const projectFileSchema = z.strictObject({
  displayName: z.string().trim().min(1),
  /** What the project is about; the router reads it to pick a project for a message. */
  description: z.string().trim().min(1),
  /** A disabled project is not loaded. */
  enabled: z.boolean().default(true),
  routing: z
    .strictObject({
      /** Words that route a message straight to this project. */
      keywords: z.array(z.string().trim().min(1)).default([]),
      /** More guidance for the model that picks a project. */
      hints: z.array(z.string().trim().min(1)).default([]),
    })
    .prefault({}),
  runtime: z
    .strictObject({
      /** Runtime adapter; defaults to the service's `defaultRuntime`. */
      type: z.string().min(1).optional(),
      /** Interpreted by the runtime; defaults to the runtime's own default model. */
      model: z.string().min(1).optional(),
      /** Runtimes ignore levels they do not support. */
      reasoningEffort: z.enum(REASONING_EFFORTS).optional(),
      /** Added to the MCP servers of the runtime's own configuration. */
      mcpServers: z.array(mcpServerConfigSchema).optional(),
    })
    .optional(),
  session: z
    .strictObject({
      /** Inactivity after which a session's runtime is released (default 30 minutes). */
      idleTimeoutMs: z.number().int().positive().optional(),
      /** Inactivity after which a session is archived and its workspace removed (default 1 hour). */
      archiveTimeoutMs: z.number().int().positive().optional(),
    })
    .optional(),
  vars: z
    .record(
      z.string().regex(/^[A-Za-z_][A-Za-z0-9_]*$/),
      z.union([z.string(), z.number(), z.boolean()]),
    )
    .optional(),
  /** Without one, each session and pipeline run gets an empty directory and no git. */
  repository: repositoryConfigSchema.optional(),
  notifications: z.array(notificationConfigSchema).optional(),
  extensions: z
    .record(
      z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/),
      z.looseObject({ enabled: z.boolean().optional() }),
    )
    .optional(),
});

/** A project id, which is the name of the project's directory. */
export const PROJECT_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
