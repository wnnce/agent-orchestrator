import { defineConfig } from "agent-orchestrator/sdk";

/**
 * The service configuration. Relative paths are relative to this file; secrets come from the
 * environment, which includes this directory's `.env`.
 */
export default defineConfig({
  server: { port: Number(process.env.PORT ?? 7070) },
  storage: {
    dataDir: ".data",
    projectsDir: "projects",
    databaseUrl: process.env.DATABASE_URL,
  },
  auth: { token: process.env.API_TOKEN, allowUnauthenticated: !process.env.API_TOKEN },
  notifications: [{ name: "log", type: "log" }],
});
