import {
  DiagLogLevel,
  context,
  diag,
  propagation,
  trace,
  type DiagLogger,
} from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { detectResources, envDetector, resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchSpanProcessor,
  ParentBasedSampler,
  TraceIdRatioBasedSampler,
  TracerProvider,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace";
import { PACKAGE_VERSION, type TracingConfig } from "../config/service.ts";
import type { Logger } from "./logger.ts";

const DEFAULT_SERVICE_NAME = "agent-orchestrator";

/** What `setupTelemetry` registered; it will hold the meter provider too once there are metrics. */
export interface TelemetryHandle {
  /** Exports the spans still buffered and unregisters the provider. */
  shutdown(): Promise<void>;
}

const DISABLED: TelemetryHandle = { shutdown: async () => {} };

/**
 * Registers the global tracer provider, context manager and W3C propagator. When tracing is
 * disabled nothing is registered, so every operation measured in `telemetry.ts` stays a no-op.
 *
 * `spanProcessor` replaces the OTLP exporter, e.g. with an in-memory exporter in tests.
 */
export function setupTelemetry(
  config: TracingConfig | undefined,
  options: { readonly logger?: Logger | undefined; readonly spanProcessor?: SpanProcessor } = {},
): TelemetryHandle {
  if (!config?.enabled) return DISABLED;

  // Later sources win: built-in default, then OTEL_SERVICE_NAME / OTEL_RESOURCE_ATTRIBUTES,
  // then the service configuration.
  const resource = resourceFromAttributes({
    "service.name": DEFAULT_SERVICE_NAME,
    "service.version": PACKAGE_VERSION,
  })
    .merge(detectResources({ detectors: [envDetector] }))
    .merge(
      resourceFromAttributes({
        ...(config.serviceName ? { "service.name": config.serviceName } : {}),
        ...(config.environment ? { "deployment.environment.name": config.environment } : {}),
      }),
    );
  const provider = new TracerProvider({
    resource,
    sampler: new ParentBasedSampler({ root: new TraceIdRatioBasedSampler(config.sampleRate) }),
    spanProcessors: [options.spanProcessor ?? otlpProcessor(config)],
  });

  // Export failures are reported through `diag`; without a logger they would go unnoticed.
  if (options.logger) diag.setLogger(diagLogger(options.logger), DiagLogLevel.WARN);
  const contextManager = new AsyncLocalStorageContextManager().enable();
  context.setGlobalContextManager(contextManager);
  propagation.setGlobalPropagator(new W3CTraceContextPropagator());
  trace.setGlobalTracerProvider(provider);

  options.logger?.info("tracing enabled", {
    serviceName: resource.attributes["service.name"],
    sampleRate: config.sampleRate,
  });

  return {
    async shutdown() {
      try {
        await provider.shutdown();
      } catch (error) {
        // Losing the last spans must not stop the service from shutting down.
        options.logger?.warn("tracing shutdown could not export the remaining spans", { error });
      } finally {
        trace.disable();
        propagation.disable();
        context.disable();
        diag.disable();
      }
    },
  };
}

/** Endpoint and headers left out of the config are read by the exporter from `OTEL_*`. */
function otlpProcessor(config: TracingConfig): SpanProcessor {
  const exporter = new OTLPTraceExporter({
    ...(config.endpoint ? { url: config.endpoint } : {}),
    ...(Object.keys(config.headers).length > 0 ? { headers: config.headers } : {}),
  });
  return new BatchSpanProcessor({ exporter });
}

/** Routes the SDK's own warnings and errors, such as failed exports, to the service log. */
function diagLogger(logger: Logger): DiagLogger {
  const ignore = () => {};
  return {
    error: (message, ...details) => logger.error(`opentelemetry: ${message}`, { details }),
    warn: (message, ...details) => logger.warn(`opentelemetry: ${message}`, { details }),
    info: ignore,
    debug: ignore,
    verbose: ignore,
  };
}
