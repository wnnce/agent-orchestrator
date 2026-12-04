import {
  isEvent,
  type ContextBlockView,
  type RuntimeEvent,
  type RuntimePayloads,
  type TurnUsage,
} from "@/api/events";

export type PartStatus = "streaming" | "running" | "completed" | "failed";

export type MessagePart =
  | { id: string; type: "reasoning"; content: string; status: "streaming" | "completed" }
  | { id: string; type: "text"; content: string; status: "streaming" | "completed" }
  | {
      id: string;
      type: "command";
      command: string;
      output: string;
      exitCode?: number;
      status: "running" | "completed" | "failed";
    }
  | {
      id: string;
      type: "tool";
      toolName: string;
      serverName?: string;
      args?: Record<string, unknown>;
      result?: unknown;
      error?: string;
      status: "running" | "completed" | "failed";
    }
  | { id: string; type: "context"; blocks: ContextBlockView[] }
  | {
      id: string;
      type: "file";
      path: string;
      kind: "create" | "modify" | "delete";
      added?: number;
      removed?: number;
    };

export type ChatMessage =
  | { id: string; role: "user"; text: string; createdAt: string }
  | {
      id: string;
      role: "assistant";
      parts: MessagePart[];
      status: "streaming" | "completed" | "failed" | "interrupted";
      error?: string;
      usage?: TurnUsage;
      createdAt: string;
    };

export type AssistantMessage = Extract<ChatMessage, { role: "assistant" }>;

export type ApprovalRequest = RuntimePayloads["approval.requested"];

export interface SessionStreamState {
  phase: "loading" | "live" | "ended" | "error";
  /** Highest sequence applied; the stream resumes after it. */
  lastSequence: number;
  /** Stored events in order; transient deltas are folded into messages only. */
  events: RuntimeEvent[];
  messages: ChatMessage[];
  running: boolean;
  pendingApprovals: ApprovalRequest[];
}

export const initialSessionState: SessionStreamState = {
  phase: "loading",
  lastSequence: 0,
  events: [],
  messages: [],
  running: false,
  pendingApprovals: [],
};

const TRANSIENT = new Set(["agent.message.delta", "agent.reasoning.delta", "command.output"]);
const ENDING = new Set(["session.closed", "session.archived"]);

type Assistant = AssistantMessage;

function lastAssistantIndex(messages: readonly ChatMessage[]): number {
  return messages.findLastIndex((m) => m.role === "assistant");
}

/** Replaces the latest assistant message, starting one when the turn has none yet. */
function withAssistant(
  messages: ChatMessage[],
  event: RuntimeEvent,
  update: (message: Assistant) => Assistant,
): ChatMessage[] {
  const index = lastAssistantIndex(messages);
  const last = messages.at(-1);
  if (index === -1 || last?.role === "user") {
    const fresh: Assistant = {
      id: `asst_${event.turnId ?? event.sequence}`,
      role: "assistant",
      parts: [],
      status: "streaming",
      createdAt: event.createdAt,
    };
    return [...messages, update(fresh)];
  }
  const next = messages.slice();
  next[index] = update(messages[index] as Assistant);
  return next;
}

/** Replaces the part `match` finds, or appends `create()`; every other part keeps its object. */
function upsertPart<P extends MessagePart>(
  parts: MessagePart[],
  match: (part: MessagePart) => part is P,
  update: (part: P) => MessagePart,
  create: () => MessagePart | undefined,
): MessagePart[] {
  const index = parts.findLastIndex(match);
  if (index === -1) {
    const created = create();
    return created ? [...parts, created] : parts;
  }
  const next = parts.slice();
  next[index] = update(parts[index] as P);
  return next;
}

type Of<T extends MessagePart["type"]> = Extract<MessagePart, { type: T }>;

function streamingOf<T extends "reasoning" | "text">(type: T, itemId?: string) {
  return (part: MessagePart): part is Of<T> =>
    part.type === type &&
    (itemId ? part.id === itemId : (part as Of<"text">).status === "streaming");
}

function byId<T extends MessagePart["type"]>(type: T, id: string) {
  return (part: MessagePart): part is Of<T> => part.type === type && part.id === id;
}

function applyContent(message: Assistant, event: RuntimeEvent): Assistant {
  const parts = message.parts;
  const fallbackId = (prefix: string) => `${prefix}_${event.sequence}`;
  let next = parts;

  if (isEvent(event, "agent.reasoning.delta") || isEvent(event, "agent.message.delta")) {
    const type = event.type === "agent.reasoning.delta" ? "reasoning" : "text";
    const delta = event.payload.delta ?? "";
    if (!delta) return message;
    next = upsertPart(
      parts,
      streamingOf(type, event.payload.itemId),
      (part) => ({ ...part, content: part.content + delta, status: "streaming" }),
      () => ({
        id: event.payload.itemId ?? fallbackId(type),
        type,
        content: delta,
        status: "streaming",
      }),
    );
  } else if (
    isEvent(event, "agent.reasoning.completed") ||
    isEvent(event, "agent.message.completed")
  ) {
    const type = event.type === "agent.reasoning.completed" ? "reasoning" : "text";
    const text = event.payload.text ?? "";
    next = upsertPart(
      parts,
      streamingOf(type, event.payload.itemId),
      (part) => ({ ...part, content: text || part.content, status: "completed" }),
      () =>
        text
          ? {
              id: event.payload.itemId ?? fallbackId(type),
              type,
              content: text,
              status: "completed",
            }
          : undefined,
    );
  } else if (isEvent(event, "command.started")) {
    const { itemId, command } = event.payload;
    next = upsertPart(
      parts,
      byId("command", itemId),
      (part) => part,
      () => ({ id: itemId, type: "command", command, output: "", status: "running" }),
    );
  } else if (isEvent(event, "command.output")) {
    const { itemId, delta } = event.payload;
    next = upsertPart(
      parts,
      byId("command", itemId),
      (part) => ({ ...part, output: part.output + delta }),
      () => undefined,
    );
  } else if (isEvent(event, "command.completed")) {
    const { itemId, command, exitCode, output } = event.payload;
    const status = exitCode === 0 ? "completed" : "failed";
    next = upsertPart(
      parts,
      byId("command", itemId),
      (part) => ({ ...part, output: output || part.output, exitCode, status }),
      () => ({ id: itemId, type: "command", command, output, exitCode, status }),
    );
  } else if (isEvent(event, "tool.call.started") || isEvent(event, "mcp_call.started")) {
    const { itemId, toolName, args } = event.payload;
    const serverName = "serverName" in event.payload ? event.payload.serverName : undefined;
    next = upsertPart(
      parts,
      byId("tool", itemId),
      (part) => part,
      () => ({
        id: itemId,
        type: "tool",
        toolName,
        args,
        status: "running",
        ...(serverName ? { serverName } : {}),
      }),
    );
  } else if (isEvent(event, "tool.called") || isEvent(event, "mcp_call.completed")) {
    const { itemId, toolName, args, result, error } = event.payload;
    const serverName = "serverName" in event.payload ? event.payload.serverName : undefined;
    const status = event.payload.status === "failure" || error ? "failed" : "completed";
    const outcome = {
      status,
      ...(result === undefined ? {} : { result }),
      ...(error ? { error } : {}),
    } as const;
    next = upsertPart(
      parts,
      byId("tool", itemId),
      (part) => ({ ...part, ...outcome }),
      () => ({
        id: itemId,
        type: "tool",
        toolName,
        args,
        ...outcome,
        ...(serverName ? { serverName } : {}),
      }),
    );
  } else if (isEvent(event, "turn.context")) {
    const id = `context_${event.payload.turnId}`;
    const blocks = event.payload.blocks;
    next = upsertPart(
      parts,
      byId("context", id),
      (part) => ({ ...part, blocks }),
      () => ({ id, type: "context", blocks }),
    );
  } else if (isEvent(event, "file_change.completed")) {
    const { itemId, path, kind, totalLinesAdded, totalLinesRemoved } = event.payload;
    next = upsertPart(
      parts,
      byId("file", itemId),
      (part) => part,
      () => ({
        id: itemId,
        type: "file",
        path,
        kind,
        ...(totalLinesAdded === undefined ? {} : { added: totalLinesAdded }),
        ...(totalLinesRemoved === undefined ? {} : { removed: totalLinesRemoved }),
      }),
    );
  } else {
    return message;
  }
  return next === parts ? message : { ...message, parts: next };
}

function finishTurn(message: Assistant, event: RuntimeEvent): Assistant {
  const payload = (event.payload ?? {}) as RuntimePayloads["turn.completed"];
  const outcome =
    event.type === "turn.completed"
      ? "completed"
      : event.type === "turn.interrupted"
        ? "interrupted"
        : "failed";
  let parts = message.parts.map((part): MessagePart => {
    if ((part.type === "text" || part.type === "reasoning") && part.status === "streaming") {
      return { ...part, status: "completed" };
    }
    if ((part.type === "command" || part.type === "tool") && part.status === "running") {
      return { ...part, status: outcome === "completed" ? "completed" : "failed" };
    }
    return part;
  });
  const finalText = payload.finalText?.trim();
  if (finalText) {
    const last = parts.at(-1);
    parts =
      last?.type === "text"
        ? [...parts.slice(0, -1), { ...last, content: finalText, status: "completed" }]
        : [
            ...parts,
            {
              id: `final_${event.sequence}`,
              type: "text",
              content: finalText,
              status: "completed",
            },
          ];
  }
  const error = payload.error?.trim();
  const usage = payload.usage && payload.usage.totalTokens > 0 ? payload.usage : undefined;
  return {
    ...message,
    parts,
    status: outcome,
    ...(error ? { error } : {}),
    ...(usage ? { usage } : {}),
  };
}

function applyEvent(state: SessionStreamState, event: RuntimeEvent): SessionStreamState {
  if (event.sequence <= state.lastSequence) return state;
  let { messages, running, pendingApprovals, phase } = state;

  if (isEvent(event, "turn.queued")) {
    const input = event.payload.input?.trim();
    const id = event.payload.turnId ?? `user_${event.sequence}`;
    if (input && !messages.some((m) => m.id === id)) {
      messages = [...messages, { id, role: "user", text: input, createdAt: event.createdAt }];
    }
  } else if (isEvent(event, "turn.started")) {
    running = true;
    const last = messages.at(-1);
    if (!(last?.role === "assistant" && last.status === "streaming")) {
      messages = [
        ...messages,
        {
          id: `asst_${event.payload.turnId ?? event.sequence}`,
          role: "assistant",
          parts: [],
          status: "streaming",
          createdAt: event.createdAt,
        },
      ];
    }
  } else if (
    event.type === "turn.completed" ||
    event.type === "turn.failed" ||
    event.type === "turn.interrupted"
  ) {
    running = false;
    if (lastAssistantIndex(messages) !== -1) {
      messages = withAssistant(messages, event, (m) => finishTurn(m, event));
    }
  } else if (isEvent(event, "approval.requested")) {
    if (!pendingApprovals.some((a) => a.requestId === event.payload.requestId)) {
      pendingApprovals = [...pendingApprovals, event.payload];
    }
  } else if (isEvent(event, "approval.resolved")) {
    pendingApprovals = pendingApprovals.filter((a) => a.requestId !== event.payload.requestId);
  } else if (ENDING.has(event.type)) {
    phase = "ended";
    running = false;
  } else {
    const updated = withAssistant(messages, event, (m) => applyContent(m, event));
    // A content event that changed nothing must not leave an empty message behind.
    const added = updated.at(-1);
    if (
      updated.length === messages.length ||
      (added?.role === "assistant" && added.parts.length > 0)
    ) {
      messages = updated;
    }
  }

  return {
    ...state,
    phase,
    lastSequence: event.sequence,
    messages,
    running,
    pendingApprovals,
  };
}

/**
 * Applies events in order. Replaying a session's history and following its live stream both go
 * through here, so they cannot disagree. The input state is never modified, and messages an event
 * does not touch keep their objects, so their rendering can be skipped.
 */
export function reduceEvents(
  state: SessionStreamState,
  events: readonly RuntimeEvent[],
): SessionStreamState {
  let next = state;
  const stored: RuntimeEvent[] = [];
  for (const event of events) {
    const applied = applyEvent(next, event);
    if (applied !== next && !TRANSIENT.has(event.type)) stored.push(event);
    next = applied;
  }
  return stored.length > 0 ? { ...next, events: state.events.concat(stored) } : next;
}
