import { defineConfig } from "agent-orchestrator/sdk";

/**
 * The service configuration. Relative paths are relative to this file; secrets come from the
 * environment, which includes this directory's `.env`.
 */
export default defineConfig({
  // `publicUrl` is where people open the Studio; notifications link to runs and sessions there.
  server: { port: Number(process.env.PORT ?? 7070), publicUrl: process.env.PUBLIC_URL },
  storage: {
    dataDir: ".data",
    projectsDir: "projects",
    databaseUrl: process.env.DATABASE_URL,
  },
  auth: { token: process.env.API_TOKEN, allowUnauthenticated: !process.env.API_TOKEN },
  // Every project's channels; `levels` keeps a channel to some of them, e.g. errors to Telegram:
  // { name: "tg", type: "telegram", botToken: process.env.TG_TOKEN, chatId: "-100…", levels: ["error"] }
  notifications: [{ name: "log", type: "log" }],
});
