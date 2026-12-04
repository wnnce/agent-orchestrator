import { afterEach, describe, expect, test } from "bun:test";
import { InMemorySpanExporter, SimpleSpanProcessor } from "@opentelemetry/sdk-trace";
import {
  MemoryEventBus,
  matchesWhere,
  type DomainEvent,
  type NewDomainEvent,
  type PipelineRunView,
} from "../src/core/events/index.ts";
import { Logger } from "../src/platform/observability/logger.ts";
import { withSpan } from "../src/platform/observability/tracing.ts";
import { setupTracing, type TracingHandle } from "../src/platform/observability/tracing-setup.ts";

function bus(warnings: string[] = []): MemoryEventBus {
  return new MemoryEventBus(new Logger({ sink: (line) => warnings.push(line) }));
}

function run(overrides: Partial<PipelineRunView> = {}): PipelineRunView {
  return {
    runId: "run_1",
    pipelineId: "deliver",
    pipelineName: "Deliver",
    title: "Ship it",
    status: "running",
    currentNodeId: "build",
    createdBy: "api",
    data: {},
    metadata: {},
    ...overrides,
  };
}

function runChanged(projectId: string, view: PipelineRunView): NewDomainEvent {
  return {
    type: "pipeline.run.changed",
    projectId,
    subject: { kind: "pipeline_run", id: view.runId },
    data: { run: view },
  };
}

function taskFinished(projectId: string, status: "success" | "failed"): NewDomainEvent {
  return {
    type: "task.execution.finished",
    projectId,
    subject: { kind: "task_execution", id: `exec_${status}` },
    data: {
      taskId: "nightly",
      taskName: "Nightly",
      executionId: `exec_${status}`,
      status,
      durationMs: 5,
    },
  };
}

describe("EventBus publishing", () => {
  test("stamps events and delivers them to subscribers of their project and type", () => {
    const events = bus();
    const demo: DomainEvent[] = [];
    const other: DomainEvent[] = [];
    events.subscribe({ projectId: "demo", types: ["pipeline.run.changed"] }, (e) => demo.push(e));
    events.subscribe({ projectId: "other", types: ["pipeline.run.changed"] }, (e) => other.push(e));

    const published = events.publish(runChanged("demo", run()));
    events.publish(taskFinished("demo", "success"));

    expect(demo).toEqual([published]);
    expect(other).toEqual([]);
    expect(published.id).toMatch(/^evt_/);
    expect(Number.isNaN(Date.parse(published.at))).toBe(false);
  });

  test("delivers every project's events to an all-projects subscription", () => {
    const events = bus();
    const seen: string[] = [];
    events.subscribe({ projectId: "*", types: ["task.execution.finished"] }, (e) =>
      seen.push(e.projectId),
    );
    events.publish(taskFinished("a", "success"));
    events.publish(taskFinished("b", "failed"));
    expect(seen).toEqual(["a", "b"]);
  });

  test("selects events with where", () => {
    const events = bus();
    const failed: string[] = [];
    events.subscribe(
      {
        projectId: "demo",
        types: ["pipeline.run.changed", "task.execution.finished"],
        where: { status: ["failed", "waiting_human"] },
      },
      (e) => failed.push(e.type),
    );
    events.publish(runChanged("demo", run({ status: "running" })));
    events.publish(runChanged("demo", run({ status: "waiting_human" })));
    events.publish(taskFinished("demo", "success"));
    events.publish(taskFinished("demo", "failed"));
    expect(failed).toEqual(["pipeline.run.changed", "task.execution.finished"]);
  });

  test("where fails on a field the event does not have", () => {
    const event = { ...taskFinished("demo", "failed"), id: "evt", at: "now" } as DomainEvent;
    expect(matchesWhere(event, { pipelineId: "deliver" })).toBe(false);
    expect(matchesWhere(event, { taskId: "nightly", status: "failed" })).toBe(true);
  });

  test("a throwing subscriber is logged and does not stop the others or the publisher", () => {
    const warnings: string[] = [];
    const events = bus(warnings);
    const seen: string[] = [];
    events.subscribe({ projectId: "demo", types: ["pipeline.run.changed"] }, () => {
      throw new Error("boom");
    });
    events.subscribe({ projectId: "demo", types: ["pipeline.run.changed"] }, (e) =>
      seen.push(e.id),
    );
    expect(() => events.publish(runChanged("demo", run()))).not.toThrow();
    expect(seen).toHaveLength(1);
    expect(warnings.join("\n")).toContain("event subscriber failed");
  });

  test("unsubscribing stops delivery", () => {
    const events = bus();
    const seen: string[] = [];
    const stop = events.subscribe({ projectId: "demo", types: ["pipeline.run.changed"] }, (e) =>
      seen.push(e.id),
    );
    events.publish(runChanged("demo", run()));
    stop();
    events.publish(runChanged("demo", run()));
    expect(seen).toHaveLength(1);
  });
});

describe("EventBus tracing", () => {
  let tracing: TracingHandle | undefined;
  afterEach(async () => {
    await tracing?.shutdown();
    tracing = undefined;
  });

  test("records the traceparent active when an event is published", async () => {
    tracing = setupTracing(
      { enabled: true, headers: {}, sampleRate: 1 },
      { spanProcessor: new SimpleSpanProcessor({ exporter: new InMemorySpanExporter() }) },
    );
    const events = bus();
    const outside = events.publish(runChanged("demo", run()));
    const inside = await withSpan("work", {}, async () =>
      events.publish(runChanged("demo", run())),
    );
    expect(outside.traceparent).toBeUndefined();
    expect(inside.traceparent).toMatch(/^00-[0-9a-f]{32}-[0-9a-f]{16}-0[01]$/);
  });
});

describe("EventBus streams", () => {
  async function collect(
    stream: AsyncIterable<DomainEvent>,
    count: number,
  ): Promise<DomainEvent[]> {
    const out: DomainEvent[] = [];
    for await (const event of stream) {
      out.push(event);
      if (out.length === count) break;
    }
    return out;
  }

  test("yields matching events and unsubscribes when the reader stops", async () => {
    const events = bus();
    const ac = new AbortController();
    const stream = events.stream(
      { projectId: "demo", types: ["pipeline.run.changed"], where: { runId: "run_2" } },
      { signal: ac.signal },
    );
    const reading = collect(stream, 1);
    await Bun.sleep(0);
    events.publish(runChanged("demo", run({ runId: "run_1" })));
    events.publish(runChanged("demo", run({ runId: "run_2" })));
    const [event] = await reading;
    expect(event?.subject.id).toBe("run_2");
    expect(() => events.publish(runChanged("demo", run({ runId: "run_2" })))).not.toThrow();
  });

  test("ends when aborted", async () => {
    const events = bus();
    const ac = new AbortController();
    const reading = collect(
      events.stream({ projectId: "demo", types: ["pipeline.run.changed"] }, { signal: ac.signal }),
      10,
    );
    await Bun.sleep(0);
    ac.abort();
    expect(await reading).toEqual([]);
  });

  test("keeps only the newest state event of a subject for a slow reader", async () => {
    const events = bus();
    const ac = new AbortController();
    const iterator = events
      .stream({ projectId: "demo", types: ["pipeline.run.changed"] }, { signal: ac.signal })
      [Symbol.asyncIterator]();
    const first = iterator.next();
    await Bun.sleep(0);
    events.publish(runChanged("demo", run({ status: "running" })));
    // While the first event is being read, two more of the same run arrive.
    await first;
    events.publish(runChanged("demo", run({ status: "waiting_human" })));
    events.publish(runChanged("demo", run({ status: "completed" })));
    events.publish(runChanged("demo", run({ runId: "run_other", status: "failed" })));

    const second = (await iterator.next()).value as DomainEvent;
    const third = (await iterator.next()).value as DomainEvent;
    expect(second.type === "pipeline.run.changed" && second.data.run.status).toBe("completed");
    expect(third.subject.id).toBe("run_other");
    ac.abort();
    await iterator.return?.();
  });

  test("ends a stream whose reader falls further behind than its buffer", async () => {
    const events = bus();
    const ac = new AbortController();
    const stream = events.stream(
      { projectId: "demo", types: ["task.execution.finished"] },
      { signal: ac.signal, bufferSize: 2 },
    );
    const iterator = stream[Symbol.asyncIterator]();
    const first = iterator.next();
    await Bun.sleep(0);
    for (let i = 0; i < 5; i++) events.publish(taskFinished("demo", "success"));
    await first;
    const rest: unknown[] = [];
    for (let next = await iterator.next(); !next.done; next = await iterator.next()) {
      rest.push(next.value);
    }
    expect(rest.length).toBeLessThan(4);
  });
});
