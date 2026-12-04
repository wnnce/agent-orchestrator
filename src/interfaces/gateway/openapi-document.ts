import { OpenAPIHono, type RouteConfig } from "@hono/zod-openapi";
import * as contracts from "./contracts/index.ts";
import { errorResponseSchema } from "./contracts/common.ts";

export const API_V1_PREFIX = "/api/v1";

/** Routes served at the root instead of under `/api/v1`. */
const ROOT_ROUTES: ReadonlySet<RouteConfig> = new Set([
  contracts.healthzRoute,
  contracts.readyzRoute,
]);

type OpenAPIRegistry = OpenAPIHono["openAPIRegistry"];
export type OpenAPIDocument = ReturnType<OpenAPIHono["getOpenAPI31Document"]>;

const errorResponseRef = {
  "application/json": {
    schema: { $ref: "#/components/schemas/ErrorResponse" },
  },
};

/** Registers the components every route refers to: the error body, auth and error responses. */
export function registerSharedComponents(registry: OpenAPIRegistry): void {
  registry.register("ErrorResponse", errorResponseSchema);
  registry.registerComponent("securitySchemes", "bearerAuth", {
    type: "http",
    scheme: "bearer",
    description:
      "Bearer API token configured via `apiToken` (ignored when `allowUnauthenticated` is enabled).",
  });
  const responses = {
    BadRequest: "Invalid request parameters or payload",
    Unauthorized: "Missing or invalid Bearer API token",
    Forbidden: "Operation not permitted on this resource",
    NotFound: "Requested resource was not found",
    Conflict: "Operation conflicts with current resource state",
  };
  for (const [name, description] of Object.entries(responses)) {
    registry.registerComponent("responses", name, { description, content: errorResponseRef });
  }
}

/** The OpenAPI document of an app whose routes and shared components are registered. */
export function openAPIDocument(app: OpenAPIHono): OpenAPIDocument {
  return app.getOpenAPI31Document({
    openapi: "3.1.0",
    info: {
      title: "Agent Orchestrator Gateway API",
      version: "0.1.0",
      description:
        "HTTP and SSE gateway API for coordinating agent runtimes, sessions, scheduled tasks, tools, and webhooks.",
    },
    servers: [{ url: "/", description: "Current Gateway Server" }],
    security: [{ bearerAuth: [] }],
  });
}

function isRouteConfig(value: unknown): value is RouteConfig {
  if (typeof value !== "object" || value === null) return false;
  const route = value as Partial<RouteConfig>;
  return (
    typeof route.method === "string" &&
    typeof route.path === "string" &&
    typeof route.responses === "object"
  );
}

/**
 * Builds the gateway's OpenAPI document straight from the route contracts, without wiring the
 * gateway or its dependencies. It matches what a running gateway serves at `/openapi.json`.
 */
export function buildContractDocument(): OpenAPIDocument {
  const app = new OpenAPIHono();
  registerSharedComponents(app.openAPIRegistry);
  for (const value of Object.values(contracts)) {
    if (!isRouteConfig(value)) continue;
    const prefix = ROOT_ROUTES.has(value) ? "" : API_V1_PREFIX;
    app.openAPIRegistry.registerPath({ ...value, path: `${prefix}${value.path}` });
  }
  return openAPIDocument(app);
}
