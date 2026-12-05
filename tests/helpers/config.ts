import os from "node:os";
import {
  parseConfig,
  type AppConfig,
  type OrchestratorConfig,
} from "../../src/platform/config/config.ts";

/**
 * The service configuration `orchestrator.config.ts` would give, checked and with defaults:
 * relative paths are relative to the OS temp directory.
 */
export function testConfig(config: OrchestratorConfig = {}): AppConfig {
  return parseConfig(config, os.tmpdir());
}
