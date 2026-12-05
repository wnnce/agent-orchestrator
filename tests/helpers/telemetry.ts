import {
  InMemorySpanExporter,
  SimpleSpanProcessor,
  type ReadableSpan,
} from "@opentelemetry/sdk-trace";
import { setupTelemetry, type TelemetryHandle } from "../../src/platform/observability/setup.ts";
import { measure } from "../../src/platform/observability/telemetry.ts";

/** Telemetry switched on, with every finished span kept in memory. */
export interface RecordedTelemetry {
  readonly exporter: InMemorySpanExporter;
  shutdown(): Promise<void>;
  /** The finished spans called `name`, or matching it. */
  spans(name: string | RegExp): ReadableSpan[];
}

export function recordTelemetry(): RecordedTelemetry {
  const exporter = new InMemorySpanExporter();
  const handle: TelemetryHandle = setupTelemetry(
    { enabled: true, headers: {}, sampleRate: 1 },
    { spanProcessor: new SimpleSpanProcessor({ exporter }) },
  );
  return {
    exporter,
    shutdown: () => handle.shutdown(),
    spans: (name) =>
      exporter
        .getFinishedSpans()
        .filter((span) => (typeof name === "string" ? span.name === name : name.test(span.name))),
  };
}

/** Runs `fn` inside a span called `name`, standing in for whatever starts work in a test. */
export function within<T>(name: string, fn: () => Promise<T> | T): Promise<T> {
  return measure({ name, category: "internal" }, fn);
}

/** Whether `child` is a direct child of `parent` in the same trace. */
export function isChild(child: ReadableSpan, parent: ReadableSpan): boolean {
  return (
    child.spanContext().traceId === parent.spanContext().traceId &&
    child.parentSpanContext?.spanId === parent.spanContext().spanId
  );
}
