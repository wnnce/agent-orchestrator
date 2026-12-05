import { describe, expect, it } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import type { AppConfig } from "../src/platform/config/config.ts";
import { buildContractDocument } from "../src/interfaces/gateway/openapi-document.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { MemoryStore } from "../src/platform/persistence/store.ts";
import { ProjectManager } from "../src/application/project/manager.ts";
import { OPENAPI_FILE, serializeDocument } from "../scripts/generate-openapi.ts";
import { createGateway } from "./helpers/gateway.ts";
import { testConfig } from "./helpers/config.ts";

describe("OpenAPI document", () => {
  it("built from the contracts matches what the gateway serves", async () => {
    const dir = await mkdtemp(path.join(os.tmpdir(), "openapi-doc-"));
    try {
      const config = testConfig({
        storage: { dataDir: path.join(dir, "data"), artifactDir: path.join(dir, "artifacts") },
        server: { port: 0, host: "localhost" },
      });
      const store = new MemoryStore();
      const logger = new Logger({ level: "error" });
      const gateway = createGateway(
        config,
        store,
        new ProjectManager([], store, config, logger),
        logger,
      );

      const res = await gateway.handle(new Request("http://localhost/openapi.json"));
      expect(res.status).toBe(200);
      expect(buildContractDocument()).toEqual(await res.json());
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("is up to date in web/openapi.json (run `bun run generate:openapi`)", async () => {
    expect(await Bun.file(OPENAPI_FILE).text()).toBe(serializeDocument());
  });
});
