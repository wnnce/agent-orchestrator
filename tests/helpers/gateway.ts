import { createAppServices } from "../../src/application/services/index.ts";
import type { AppConfig } from "../../src/platform/config/config.ts";
import { Gateway } from "../../src/interfaces/gateway/server.ts";
import type { Logger } from "../../src/platform/observability/logger.ts";
import type { Store } from "../../src/platform/persistence/store.ts";
import type { ProjectManager } from "../../src/application/project/manager.ts";

/** A gateway wired the way `src/orchestrator.ts` wires it, without chat channels. */
export function createGateway(
  config: AppConfig,
  store: Store,
  projects: ProjectManager,
  logger: Logger,
): Gateway {
  const { sessions, inbound } = createAppServices({ config, store, projects, logger });
  return new Gateway({ config, logger, store, projects, sessions, inbound });
}
