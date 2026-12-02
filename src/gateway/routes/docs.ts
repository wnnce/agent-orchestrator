import type { OpenAPIHono } from "@hono/zod-openapi";
import { Scalar } from "@scalar/hono-api-reference";
import { createOpenAPIApp } from "../openapi.ts";
import { openAPIDocument, registerSharedComponents } from "../openapi-document.ts";

/** Serves the OpenAPI document of `app` at `/openapi.json` and its reference page at `/docs`. */
export function createDocsRouter(app: OpenAPIHono): OpenAPIHono {
  const router = createOpenAPIApp();
  registerSharedComponents(app.openAPIRegistry);

  router.get("/openapi.json", (c) => c.json(openAPIDocument(app)));
  router.get(
    "/docs",
    Scalar({ url: "/openapi.json", pageTitle: "Agent Orchestrator Gateway API - Docs" }),
  );

  return router;
}
