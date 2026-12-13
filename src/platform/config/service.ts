import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { z } from "zod";
import { notificationConfigSchema } from "../../domain/schemas.ts";

/** The package's own directory: its database migrations and its built web UI live under it. */
export const PACKAGE_ROOT = path.resolve(import.meta.dir, "../../..");

/**
 * The running package's version. A release build carries the version of its tag; a source
 * checkout says `0.0.0-dev`.
 */
export const PACKAGE_VERSION = z
  .object({ version: z.string().min(1) })
  .parse(JSON.parse(readFileSync(path.join(PACKAGE_ROOT, "package.json"), "utf8"))).version;

const optionalText = z
  .string()
  .trim()
  .transform((value) => value || undefined)
  .optional();

export const serverConfigSchema = z.strictObject({
  host: z.string().trim().min(1).default("0.0.0.0"),
  /** 0 lets the OS pick a free port. */
  port: z.number().int().min(0).max(65535).default(7070),
  /** The built web UI; defaults to the package's `web/dist`. The API runs without it. */
  webDir: optionalText,
  /** Where people reach the service, e.g. `https://agents.example.com`; notifications link to it. */
  publicUrl: z
    .preprocess(
      (value) => (value === "" ? undefined : value),
      z.url({ protocol: /^https?$/ }).optional(),
    )
    .transform((value) => value?.replace(/\/+$/, "")),
});

export const loggingConfigSchema = z.strictObject({
  level: z.enum(["debug", "info", "warn", "error"]).default("info"),
});

/**
 * OpenTelemetry tracing. Fields left out fall back to the standard `OTEL_*` environment
 * variables (`OTEL_SERVICE_NAME`, `OTEL_EXPORTER_OTLP_ENDPOINT`, `OTEL_EXPORTER_OTLP_HEADERS`, ...),
 * which is also the place for exporter credentials.
 */
export const tracingConfigSchema = z.strictObject({
  enabled: z.boolean().default(false),
  serviceName: optionalText,
  environment: optionalText,
  /** OTLP/HTTP traces endpoint, e.g. `http://localhost:4318/v1/traces`. */
  endpoint: optionalText,
  headers: z.record(z.string(), z.string()).default({}),
  /** Share of new traces to record; a trace continued from a caller follows the caller's choice. */
  sampleRate: z.number().min(0).max(1).default(1),
});

/** Directories are relative to the configuration file. */
export const storageConfigSchema = z.strictObject({
  dataDir: z.string().trim().min(1).default(".data"),
  projectsDir: z.string().trim().min(1).default("projects"),
  /** Defaults to `artifacts` under `dataDir`. */
  artifactDir: optionalText,
  /** PostgreSQL; without it everything is kept in memory and lost on restart. */
  databaseUrl: optionalText,
});

export const authConfigSchema = z.strictObject({
  token: optionalText,
  allowUnauthenticated: z.boolean().default(true),
});

export const routerConfigSchema = z.strictObject({
  model: optionalText,
  apiKey: optionalText,
  baseUrl: z.url().default("https://api.openai.com/v1"),
});

/** OpenAI-compatible chat model that names sessions; without it titles use the first line. */
export const titlesConfigSchema = z.strictObject({
  model: optionalText,
  apiKey: optionalText,
  baseUrl: z.url().default("https://api.openai.com/v1"),
});

export const feishuConfigSchema = z
  .strictObject({
    enabled: z.boolean().default(false),
    appId: optionalText,
    appSecret: optionalText,
    apiBaseUrl: optionalText,
  })
  .refine((config) => !config.enabled || (!!config.appId && !!config.appSecret), {
    path: ["appId"],
    message: "appId and appSecret are required when Feishu is enabled",
  });

export const wecomConfigSchema = z
  .strictObject({
    enabled: z.boolean().default(false),
    botId: optionalText,
    secret: optionalText,
    wsUrl: optionalText,
  })
  .refine((config) => !config.enabled || (!!config.botId && !!config.secret), {
    path: ["botId"],
    message: "botId and secret are required when WeCom is enabled",
  });

const telegramId = z
  .union([z.string().trim().regex(/^\d+$/).transform(Number), z.number()])
  .pipe(z.int().positive())
  .transform(String);

const telegramConfigSchema = z
  .strictObject({
    enabled: z.boolean().default(false),
    botToken: optionalText,
    allowedUserIds: z.array(telegramId).default([]),
    allowedChatIds: z.array(telegramId).default([]),
    apiBaseUrl: z
      .url({ protocol: /^https?$/ })
      .refine((value) => {
        const url = URL.parse(value);
        return !!url && !url.search && !url.hash && !url.username && !url.password;
      }, "apiBaseUrl must be a Bot API base URL without credentials, query or fragment")
      .default("https://api.telegram.org"),
  })
  .refine((config) => !config.enabled || !!config.botToken, {
    path: ["botToken"],
    message: "botToken is required when Telegram is enabled",
  })
  .refine(
    (config) => !config.enabled || config.allowedUserIds.length + config.allowedChatIds.length > 0,
    {
      path: ["allowedUserIds"],
      message: "allowedUserIds or allowedChatIds must be non-empty when Telegram is enabled",
    },
  );

export const channelsConfigSchema = z.strictObject({
  feishu: feishuConfigSchema.prefault({}),
  wecom: wecomConfigSchema.prefault({}),
  telegram: telegramConfigSchema.prefault({}),
});

/** A change to a model a runtime offers, or a model it does not report itself. */
export const runtimeModelOverrideSchema = z.strictObject({
  id: z.string().trim().min(1),
  displayName: z.string().trim().min(1).optional(),
  reasoningEfforts: z.array(z.string().trim().min(1)).optional(),
  defaultReasoningEffort: z.string().trim().min(1).optional(),
  contextWindow: z.int().positive().optional(),
  /** Hides a model the runtime reports. */
  disabled: z.boolean().optional(),
});

export const appConfigSchema = z.strictObject({
  /** Runtime for the global project and for projects that do not set runtime.type. */
  defaultRuntime: z.string().min(1).default("codex"),
  server: serverConfigSchema.prefault({}),
  logging: loggingConfigSchema.prefault({}),
  tracing: tracingConfigSchema.prefault({}),
  storage: storageConfigSchema.prefault({}),
  auth: authConfigSchema.prefault({}),
  router: routerConfigSchema.prefault({}),
  titles: titlesConfigSchema.prefault({}),
  channels: channelsConfigSchema.prefault({}),
  notifications: z.array(notificationConfigSchema).default([]),
  /** Model overrides, by runtime type. */
  runtimeModels: z.record(z.string(), z.array(runtimeModelOverrideSchema)).default({}),
});

/** What `orchestrator.config.ts` exports. */
export type OrchestratorConfig = z.input<typeof appConfigSchema>;

type ParsedConfig = z.output<typeof appConfigSchema>;
export type LoggingConfig = ParsedConfig["logging"];
export type TracingConfig = ParsedConfig["tracing"];
export type AuthConfig = ParsedConfig["auth"];
export type RouterConfig = ParsedConfig["router"];
export type TitlesConfig = ParsedConfig["titles"];
export type FeishuConfig = ParsedConfig["channels"]["feishu"];
export type WeComConfig = ParsedConfig["channels"]["wecom"];
export type TelegramConfig = ParsedConfig["channels"]["telegram"];
export type RuntimeModelOverride = z.output<typeof runtimeModelOverrideSchema>;

/** The service configuration, checked, with defaults filled in and every path absolute. */
export interface AppConfig extends Omit<ParsedConfig, "server" | "storage"> {
  readonly server: {
    readonly host: string;
    readonly port: number;
    readonly webDir: string;
    readonly publicUrl?: string | undefined;
  };
  readonly storage: {
    readonly dataDir: string;
    readonly projectsDir: string;
    readonly artifactDir: string;
    readonly databaseUrl?: string | undefined;
  };
}

/** Declares the service configuration in `orchestrator.config.ts`. */
export function defineConfig(config: OrchestratorConfig): OrchestratorConfig {
  return config;
}

/** Checks a configuration and resolves its paths against `baseDir`. */
export function parseConfig(input: unknown, baseDir: string): AppConfig {
  const result = appConfigSchema.safeParse(input);
  if (!result.success) {
    // Issues name the fields only: values may be credentials.
    const issues = result.error.issues.map(
      (issue) => `${issue.path.join(".") || "config"}: ${issue.message}`,
    );
    throw new Error(`invalid service configuration: ${issues.join("; ")}`);
  }
  const { server, storage, ...rest } = result.data;
  const dataDir = path.resolve(baseDir, storage.dataDir);
  return {
    ...rest,
    server: {
      host: server.host,
      port: server.port,
      webDir: server.webDir
        ? path.resolve(baseDir, server.webDir)
        : path.join(PACKAGE_ROOT, "web", "dist"),
      ...(server.publicUrl ? { publicUrl: server.publicUrl } : {}),
    },
    storage: {
      dataDir,
      projectsDir: path.resolve(baseDir, storage.projectsDir),
      artifactDir: storage.artifactDir
        ? path.resolve(baseDir, storage.artifactDir)
        : path.join(dataDir, "artifacts"),
      ...(storage.databaseUrl ? { databaseUrl: storage.databaseUrl } : {}),
    },
  };
}

/** Loads the configuration a TS file exports by default, e.g. `orchestrator.config.ts`. */
export async function loadConfig(file: string): Promise<AppConfig> {
  const filePath = path.resolve(file);
  if (!existsSync(filePath)) throw new Error(`service configuration not found: ${filePath}`);
  const module = (await import(pathToFileURL(filePath).href)) as { default?: unknown };
  if (module.default === undefined) {
    throw new Error(
      `${filePath} must export its configuration: export default defineConfig({...})`,
    );
  }
  return parseConfig(module.default, path.dirname(filePath));
}
