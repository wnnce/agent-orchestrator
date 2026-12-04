import {
  configPathFromArgs,
  loadConfig,
  loadProjects,
  prepareDirectories,
} from "./platform/config/config.ts";
import { MemoryStore, PostgresStore, type Store } from "./platform/persistence/store.ts";
import { ProjectManager } from "./application/project/manager.ts";
import { createAppServices } from "./application/services/index.ts";
import { createChannels } from "./interfaces/channels/index.ts";
import { Gateway } from "./interfaces/gateway/server.ts";
import { Logger } from "./platform/observability/logger.ts";
import { setupTracing } from "./platform/observability/tracing-setup.ts";
import { MemorySessionStream } from "./core/session/stream.ts";
import { SessionManager } from "./core/session/index.ts";

const config = await loadConfig(configPathFromArgs(process.argv.slice(2)));
const logger = new Logger({ level: config.logLevel });
const tracing = setupTracing(config.tracing, { logger });
logger.info("service bootstrap started", {
  host: config.host,
  port: config.port,
  database: config.databaseUrl ? "postgres" : "memory",
});
await prepareDirectories(config);
const projects = await loadProjects(config.projectConfigPath);
logger.info("project configuration loaded", { projectCount: projects.length });
let store: Store;
if (config.databaseUrl) store = PostgresStore.fromUrl(config.databaseUrl);
else store = new MemoryStore();
const sessionManager = new SessionManager(store);
const sessionStream = new MemorySessionStream(store, sessionManager);
const projectManager = new ProjectManager(
  projects,
  store,
  config,
  logger,
  sessionStream,
  sessionManager,
);
await projectManager.start();
const channels = createChannels(config, { sessionStream, sessionManager, logger });
const { sessions, inbound } = createAppServices({
  config,
  store,
  projects: projectManager,
  logger,
  channels,
});
const gateway = new Gateway({ config, logger, store, projects: projectManager, sessions, inbound });
const server = gateway.listen();
logger.info("gateway listening", { host: config.host, port: config.port });
for (const channel of channels) await channel.start((envelope) => inbound.accept(envelope));

const shutdown = async () => {
  logger.info("service shutdown started");
  server.stop(true);
  // Draining the inbox may still stream replies, so channels stop after it.
  await inbound.stop();
  await Promise.all(channels.map((channel) => channel.stop()));
  await projectManager.stop();
  await store.close();
  await tracing.shutdown();
  logger.info("service shutdown completed");
  process.exit(0);
};
process.once("SIGINT", () => void shutdown());
process.once("SIGTERM", () => void shutdown());
