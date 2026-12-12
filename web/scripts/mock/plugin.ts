import type { IncomingMessage, ServerResponse } from "node:http";
import type { Plugin } from "vite";
import { MockApiStore } from "./store";

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return undefined;
  try {
    return JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function startSse(res: ServerResponse): ReturnType<typeof setInterval> {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache",
    Connection: "keep-alive",
  });
  res.write(": connected\n\n");
  return setInterval(() => {
    if (!res.writableEnded) res.write(": ping\n\n");
  }, 25_000);
}

/**
 * Standalone Vite dev middleware that serves the entire Web Studio API in memory without a backend.
 * Enabled only when `VITE_MOCK=1` (via `bun run dev:mock`); excluded from production builds.
 */
export function mockApiPlugin(): Plugin {
  const store = new MockApiStore();

  return {
    name: "agent-orchestrator-mock-api",
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const rawUrl = req.url ?? "/";
        const method = (req.method ?? "GET").toUpperCase();
        const url = new URL(rawUrl, "http://localhost");
        const pathname = url.pathname;
        const acceptsSse = (req.headers.accept ?? "").includes("text/event-stream");

        // SSE: project domain event stream
        if (method === "GET" && /^\/api\/v1\/projects\/[^/]+\/events$/.test(pathname)) {
          const timer = startSse(res);
          req.on("close", () => clearInterval(timer));
          return;
        }

        // SSE: session live event stream (JSON history without Accept: text/event-stream falls through)
        const sessionStreamMatch = pathname.match(/^\/api\/v1\/sessions\/([^/]+)\/events$/);
        if (method === "GET" && sessionStreamMatch && acceptsSse) {
          const sessionId = decodeURIComponent(sessionStreamMatch[1]!);
          const timer = startSse(res);
          const unsubscribe = store.subscribeSession(sessionId, (event) => {
            if (!res.writableEnded) {
              res.write(`data: ${JSON.stringify(event)}\n\n`);
            }
          });
          req.on("close", () => {
            clearInterval(timer);
            unsubscribe();
          });
          return;
        }

        if (pathname !== "/healthz" && !pathname.startsWith("/api/v1/")) {
          next();
          return;
        }

        void (async () => {
          const body =
            method === "POST" || method === "PATCH" || method === "PUT"
              ? await readJsonBody(req)
              : undefined;
          const result = store.handle(method, rawUrl, body);
          if (!result) {
            next();
            return;
          }
          res.statusCode = result.status;
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.end(JSON.stringify(result.body));
        })();
      });
    },
  };
}
