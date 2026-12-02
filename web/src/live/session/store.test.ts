import { afterEach, beforeEach, describe, expect, setSystemTime, test } from "bun:test";
import type { RuntimeEvent } from "@/api/events";
import type { EventStreamOptions } from "@/api/sse";
import { SessionStreams } from "./store";

function event(
  sequence: number,
  type: string,
  payload: Record<string, unknown> = {},
): RuntimeEvent {
  return {
    id: `evt_${sequence}`,
    projectId: "demo",
    sessionId: "ses",
    sequence,
    type,
    runtime: "fake",
    payload,
    createdAt: "2026-01-01T00:00:00Z",
    schemaVersion: 1,
  };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("SessionStreams", () => {
  let streams: SessionStreams;
  let opened: { options: EventStreamOptions; closed: boolean }[];
  let frames: (() => void)[];
  let notified: number[];

  beforeEach(() => {
    opened = [];
    frames = [];
    notified = [];
    streams = new SessionStreams({
      loadHistory: async () => [
        event(1, "turn.queued", { turnId: "t", input: "hi" }),
        event(2, "turn.started", { turnId: "t" }),
      ],
      open: (options) => {
        const stream = { options, closed: false };
        opened.push(stream);
        return () => {
          stream.closed = true;
        };
      },
      streamUrl: (id, after) => `/sessions/${id}/events?after=${after}`,
      scheduleFrame: (flush) => {
        frames.push(flush);
        return () => {};
      },
      onEvents: (_id, events) => notified.push(events.length),
    });
  });
  afterEach(() => streams.dispose());

  test("replays history, then follows the stream after its last sequence", async () => {
    const release = streams.subscribe("ses", () => {});
    await tick();
    expect(streams.getState("ses")).toMatchObject({
      phase: "live",
      running: true,
      lastSequence: 2,
    });
    expect(opened).toHaveLength(1);
    expect(opened[0]!.options.url()).toBe("/sessions/ses/events?after=2");
    release();
  });

  test("applies a frame's events at once and notifies readers once", async () => {
    let renders = 0;
    const release = streams.subscribe("ses", () => {
      renders += 1;
    });
    await tick();
    renders = 0;
    const { onMessage } = opened[0]!.options;
    onMessage(event(3, "agent.message.delta", { itemId: "m", delta: "a" }), "message");
    onMessage(event(4, "agent.message.delta", { itemId: "m", delta: "b" }), "message");
    onMessage(event(4, "agent.message.delta", { itemId: "m", delta: "b" }), "message");
    expect(frames).toHaveLength(1);
    frames[0]!();
    expect(renders).toBe(1);
    expect(notified).toEqual([3]);
    expect(streams.getState("ses").lastSequence).toBe(4);
    const assistant = streams.getState("ses").messages[1];
    expect(assistant?.role === "assistant" && assistant.parts[0]).toMatchObject({ content: "ab" });
    release();
  });

  test("disconnects after the last reader leaves and resumes without replaying", async () => {
    setSystemTime(new Date("2026-01-01T00:00:00Z"));
    const release = streams.subscribe("ses", () => {});
    await tick();
    release();
    expect(opened[0]!.closed).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 3_100));
    expect(opened[0]!.closed).toBe(true);

    const again = streams.subscribe("ses", () => {});
    expect(opened).toHaveLength(2);
    expect(opened[1]!.options.url()).toBe("/sessions/ses/events?after=2");
    again();
    setSystemTime();
  }, 10_000);

  test("stops following a session that ended", async () => {
    const release = streams.subscribe("ses", () => {});
    await tick();
    opened[0]!.options.onMessage(event(3, "session.closed"), "message");
    frames[0]!();
    expect(streams.getState("ses").phase).toBe("ended");
    expect(opened[0]!.closed).toBe(true);
    release();
  });
});
