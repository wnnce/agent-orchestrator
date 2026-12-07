import { mkdir } from "node:fs/promises";
import { ProjectManager } from "./application/project/manager.ts";
import { createAppServices } from "./application/services/index.ts";
import { SessionManager } from "./core/session/index.ts";
import { MemorySessionStream } from "./core/session/stream.ts";
import { createChannels } from "./interfaces/channels/index.ts";
import { Gateway } from "./interfaces/gateway/server.ts";
import { loadProjects, type AppConfig } from "./platform/config/config.ts";
import { PACKAGE_VERSION } from "./platform/config/service.ts";
import { Logger } from "./platform/observability/logger.ts";
import { setupTelemetry } from "./platform/observability/setup.ts";
import {
  MemoryStore,
  PostgresStore,
  traceStore,
  type Store,
} from "./platform/persistence/store.ts";

export { loadConfig, type AppConfig } from "./platform/config/config.ts";

/** A running service. */
export interface Orchestrator {
  /** Stops taking requests and messages, lets the work under way finish, and closes everything. */
  stop(): Promise<void>;
}

/**
 * Starts the service the configuration describes: loads its projects, starts them, the HTTP
 * gateway and the chat channels.
 */
export async function startOrchestrator(config: AppConfig): Promise<Orchestrator> {
  const logger = new Logger({ level: config.logging.level });
  const telemetry = setupTelemetry(config.tracing, { logger });
  const { storage, server } = config;
  logger.info("service bootstrap started", {
    version: PACKAGE_VERSION,
    host: server.host,
    port: server.port,
    database: storage.databaseUrl ? "postgres" : "memory",
  });
  await mkdir(storage.dataDir, { recursive: true });
  await mkdir(storage.artifactDir, { recursive: true });

  const { projects, failures } = await loadProjects(storage.projectsDir);
  for (const failure of failures) logger.error("project not loaded", { ...failure });
  logger.info("project configuration loaded", {
    projectsDir: storage.projectsDir,
    projectCount: projects.length,
  });

  const store: Store = traceStore(
    storage.databaseUrl ? PostgresStore.fromUrl(storage.databaseUrl) : new MemoryStore(),
  );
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
  const gateway = new Gateway({
    config,
    logger,
    store,
    projects: projectManager,
    sessions,
    inbound,
  });
  const listener = gateway.listen();
  logger.info("gateway listening", { host: server.host, port: server.port });
  for (const channel of channels) await channel.start((envelope) => inbound.accept(envelope));

  return {
    async stop() {
      logger.info("service shutdown started");
      listener.stop(true);
      // Draining the inbox may still stream replies, so channels stop after it.
      await inbound.stop();
      await Promise.all(channels.map((channel) => channel.stop()));
      await projectManager.stop();
      await store.close();
      await telemetry.shutdown();
      logger.info("service shutdown completed");
    },
  };
}
