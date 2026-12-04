import { describe, expect, test } from "bun:test";
import type { ContextBlockView, RuntimeEvent } from "@/api/events";
import { type AssistantMessage, initialSessionState, reduceEvents } from "./reducer";

let sequence = 0;
function event(type: string, payload: Record<string, unknown> = {}): RuntimeEvent {
  sequence += 1;
  return {
    id: `evt_${sequence}`,
    projectId: "demo",
    sessionId: "ses_1",
    sequence,
    type,
    runtime: "fake",
    payload,
    createdAt: new Date(1_700_000_000_000 + sequence * 1000).toISOString(),
    schemaVersion: 1,
  };
}

function turn(): RuntimeEvent[] {
  sequence = 0;
  return [
    event("turn.queued", { turnId: "turn_1", input: "hello" }),
    event("turn.started", { turnId: "turn_1" }),
    event("agent.reasoning.delta", { itemId: "r1", delta: "think" }),
    event("agent.reasoning.delta", { itemId: "r1", delta: "ing" }),
    event("agent.reasoning.completed", { itemId: "r1", text: "thinking" }),
    event("command.started", { itemId: "c1", command: "ls" }),
    event("command.output", { itemId: "c1", delta: "a\n" }),
    event("command.completed", { itemId: "c1", command: "ls", exitCode: 0, output: "a\nb\n" }),
    event("tool.call.started", { itemId: "t1", toolName: "notify", args: { to: "me" } }),
    event("tool.called", {
      itemId: "t1",
      toolName: "notify",
      args: {},
      status: "failure",
      error: "no",
    }),
    event("approval.requested", {
      requestId: "ap1",
      actionType: "command",
      description: "rm",
      payload: {},
    }),
    event("approval.resolved", { requestId: "ap1", decision: "approved" }),
    event("agent.message.delta", { itemId: "m1", delta: "Hel" }),
    event("agent.message.delta", { itemId: "m1", delta: "lo" }),
    event("agent.message.completed", { itemId: "m1", text: "Hello!" }),
    event("turn.completed", {
      turnId: "turn_1",
      usage: {
        inputTokens: 1,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        outputTokens: 2,
        reasoningTokens: 0,
        totalTokens: 3,
      },
    }),
  ];
}

describe("reduceEvents", () => {
  test("folds a turn into a user message and an assistant timeline", () => {
    const state = reduceEvents(initialSessionState, turn());
    expect(state.running).toBe(false);
    expect(state.lastSequence).toBe(16);
    expect(state.pendingApprovals).toEqual([]);
    expect(state.messages[0]).toMatchObject({ role: "user", text: "hello", id: "turn_1" });
    const assistant = state.messages[1] as AssistantMessage;
    expect(assistant.status).toBe("completed");
    expect(assistant.usage?.totalTokens).toBe(3);
    expect(assistant.parts).toMatchObject([
      { type: "reasoning", content: "thinking", status: "completed" },
      { type: "command", output: "a\nb\n", exitCode: 0, status: "completed" },
      { type: "tool", toolName: "notify", status: "failed", error: "no" },
      { type: "text", content: "Hello!", status: "completed" },
    ]);
  });

  test("keeps only stored events in the event list", () => {
    const state = reduceEvents(initialSessionState, turn());
    expect(state.events.map((e) => e.type)).not.toContain("agent.message.delta");
    expect(state.events.map((e) => e.type)).not.toContain("command.output");
    expect(state.events).toHaveLength(11);
  });

  test("replaying everything equals replaying a prefix and streaming the rest", () => {
    const events = turn();
    const whole = reduceEvents(initialSessionState, events);
    let streamed = reduceEvents(initialSessionState, events.slice(0, 5));
    for (const e of events.slice(5)) streamed = reduceEvents(streamed, [e]);
    expect(streamed).toEqual(whole);
  });

  test("never modifies its input and keeps untouched messages' objects", () => {
    const events = turn();
    const before = reduceEvents(initialSessionState, events.slice(0, 13));
    const snapshot = structuredClone(before);
    const after = reduceEvents(before, [events[13]!]);
    expect(before).toEqual(snapshot);
    expect(after.messages[0]).toBe(before.messages[0]);
    const [oldAssistant, newAssistant] = [
      before.messages[1],
      after.messages[1],
    ] as AssistantMessage[];
    expect(newAssistant).not.toBe(oldAssistant);
    expect(newAssistant!.parts[0]).toBe(oldAssistant!.parts[0]);
    expect(newAssistant!.parts.at(-1)).toMatchObject({ content: "Hello", status: "streaming" });
  });

  test("shows the context extensions added to a turn at the start of its reply", () => {
    sequence = 0;
    const blocks: ContextBlockView[] = [
      { extension: "rules", stage: "instructions", text: "Be brief.", status: "ok", durationMs: 3 },
      { extension: "slow", stage: "beforeTurn", text: "", status: "timeout", durationMs: 2000 },
    ];
    const state = reduceEvents(initialSessionState, [
      event("turn.queued", { turnId: "turn_1", input: "hello" }),
      event("turn.started", { turnId: "turn_1" }),
      event("turn.context", { turnId: "turn_1", blocks }),
      event("agent.message.completed", { itemId: "m1", text: "Hi" }),
    ]);
    const reply = state.messages.at(-1) as AssistantMessage;
    expect(reply.parts.map((part) => part.type)).toEqual(["context", "text"]);
    expect(reply.parts[0]).toEqual({ id: "context_turn_1", type: "context", blocks });
  });

  test("ignores events at or below the last sequence", () => {
    const events = turn();
    const state = reduceEvents(initialSessionState, events);
    expect(reduceEvents(state, events.slice(10))).toBe(state);
  });

  test("tracks open approvals and the end of the session", () => {
    sequence = 0;
    const state = reduceEvents(initialSessionState, [
      event("approval.requested", {
        requestId: "a",
        actionType: "tool_call",
        description: "x",
        payload: {},
      }),
      event("session.archived", {}),
    ]);
    expect(state.pendingApprovals.map((a) => a.requestId)).toEqual(["a"]);
    expect(state.phase).toBe("ended");
  });

  test("a failed turn fails what is still running and keeps the error", () => {
    sequence = 0;
    const state = reduceEvents(initialSessionState, [
      event("turn.started", { turnId: "t" }),
      event("command.started", { itemId: "c", command: "sleep" }),
      event("turn.failed", { turnId: "t", error: "boom" }),
    ]);
    const assistant = state.messages[0] as AssistantMessage;
    expect(assistant).toMatchObject({ status: "failed", error: "boom" });
    expect(assistant.parts[0]).toMatchObject({ status: "failed" });
  });
});
