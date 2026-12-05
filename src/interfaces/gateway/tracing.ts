import type { MiddlewareHandler } from "hono";
import { routePath } from "hono/route";
import {
  activeTraceIds,
  measure,
  traceFromHeaders,
} from "../../platform/observability/telemetry.ts";

/**
 * One server operation per request, continuing the caller's trace when it sends a `traceparent`.
 * The span is named after the matched route template so names stay few, and it ends when the
 * handler returns its response: a streaming response such as SSE does not keep it open.
 * `x-trace-id` lets a client report the trace of a failed request.
 */
export function httpTracing(): MiddlewareHandler {
  return async (c, next) => {
    const method = c.req.method;
    await measure(
      {
        name: method,
        category: "http.server",
        attributes: { "http.request.method": method, "url.path": c.req.path },
      },
      async (scope) => {
        const traceIds = activeTraceIds();
        if (traceIds) c.header("x-trace-id", traceIds.traceId);
        await next();

        const route = routePath(c);
        scope.setName(`${method} ${route}`);
        scope.setAttributes({ "http.route": route, "http.response.status_code": c.res.status });
        if (c.res.status >= 500) scope.fail(c.error);
      },
      // Without a caller's trace, a request starts one of its own.
      { parent: traceFromHeaders(c.req.raw.headers) ?? null },
    );
  };
}
