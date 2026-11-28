import path from "node:path";
import type { OpenAPIHono } from "@hono/zod-openapi";
import { serveStatic } from "hono/bun";

/** Prefixes the server answers itself; the web UI never handles them. */
const SERVER_PREFIXES = ["/api", "/hooks"] as const;

function isServerPath(requestPath: string): boolean {
  return SERVER_PREFIXES.some(
    (prefix) => requestPath === prefix || requestPath.startsWith(`${prefix}/`),
  );
}

/**
 * Serves the built web UI from `dir`: its files as they are, and `index.html` for any other page
 * path so the client-side router can render it. Server paths and missing files with an extension
 * fall through to the gateway's 404.
 */
export function mountWebUi(app: OpenAPIHono, dir: string): void {
  const files = serveStatic({ root: dir });
  const indexFile = path.join(dir, "index.html");

  app.get("*", (c, next) => (isServerPath(c.req.path) ? next() : files(c, next)));
  app.get("*", async (c, next) => {
    if (isServerPath(c.req.path) || path.extname(c.req.path)) return next();
    // Built through the context so headers set by middleware (the request ID) stay.
    return c.body(Bun.file(indexFile).stream(), 200, {
      "content-type": "text/html; charset=utf-8",
    });
  });
}
