import type { TurnOutcome } from "../../domain/turn.ts";
import type { TurnUsage } from "../../domain/types.ts";
import {
  begin,
  type OperationHandle,
  type TraceRef,
} from "../../platform/observability/telemetry.ts";
import type { RuntimeEvent } from "../../agents/runtime.ts";

/** The MCP server through which Claude and ACP agents reach the orchestrator's own tools. */
const ORCHESTRATOR_MCP_SERVER = "orchestrator";

const OUTCOMES = { completed: "ok", failed: "error", interrupted: "aborted" } as const;

/**
 * The trace of one agent turn: an `invoke_agent` operation with one for each native tool call, MCP
 * call and shell command the agent runs, following the OpenTelemetry GenAI conventions. A call
 * of one of the orchestrator's own tools is measured where it runs instead (`tool <name>`), so it
 * is not measured here a second time.
 *
 * Command lines, tool arguments and outputs are not recorded, since they can hold credentials;
 * `runtime.item_id` points to the full record in the session's event log.
 */
export class TurnTrace {
  private readonly turn: OperationHandle;
  /** Operations still open, by the runtime's item ID. */
  private readonly items = new Map<string, OperationHandle>();
  private orchestratorTools: ReadonlySet<string> = new Set();
  private outputStarted = false;

  constructor(
    parent: TraceRef | undefined,
    turn: {
      readonly projectId: string;
      readonly sessionId: string;
      readonly turnId: string;
      readonly source: string | undefined;
    },
  ) {
    this.turn = begin(
      {
        name: "invoke_agent",
        category: "agent.turn",
        attributes: {
          "gen_ai.operation.name": "invoke_agent",
          "gen_ai.conversation.id": turn.sessionId,
          "project.id": turn.projectId,
          "session.id": turn.sessionId,
          ...(turn.source ? { "session.source": turn.source } : {}),
          "turn.id": turn.turnId,
        },
      },
      // Without a queuing trace the turn starts one of its own.
      { parent: parent ?? null },
    );
  }

  /** The turn, as the parent of the work done on its behalf. */
  get ref(): TraceRef | undefined {
    return this.turn.ref;
  }

  /** Called once the turn's session is bound to an agent runtime that offers `tools`. */
  bindRuntime(runtime: string, model: string | undefined, tools: readonly string[]): void {
    this.orchestratorTools = new Set(tools);
    this.turn.setName(`invoke_agent ${runtime}`);
    this.turn.setAttributes({
      "agent.runtime": runtime,
      ...(model ? { "gen_ai.request.model": model } : {}),
    });
  }

  /** Measures what one of the turn's runtime events starts or ends. */
  record(event: RuntimeEvent): void {
    switch (event.type) {
      case "agent.message.delta":
        if (!this.outputStarted) {
          this.outputStarted = true;
          this.turn.addEvent("first_output");
        }
        return;
      case "tool.call.started":
        if (this.orchestratorTools.has(event.payload.toolName)) return;
        this.open(event.payload.itemId, event.payload.toolName);
        return;
      case "tool.called":
        this.close(event.payload.itemId, toolFailure(event.payload));
        return;
      case "mcp_call.started": {
        const { itemId, serverName, toolName } = event.payload;
        if (serverName === ORCHESTRATOR_MCP_SERVER) return;
        this.open(itemId, `${serverName}.${toolName}`, {
          "mcp.server": serverName,
          "mcp.tool": toolName,
        });
        return;
      }
      case "mcp_call.completed":
        this.close(event.payload.itemId, toolFailure(event.payload));
        return;
      case "command.started":
        this.items.set(
          event.payload.itemId,
          begin(
            {
              name: "command",
              category: "agent.item",
              attributes: { "runtime.item_id": event.payload.itemId },
            },
            { parent: this.ref ?? null },
          ),
        );
        return;
      case "command.completed": {
        const { itemId, exitCode } = event.payload;
        this.items.get(itemId)?.setAttributes({ "process.exit.code": exitCode });
        this.close(itemId, exitCode === 0 ? undefined : `exit code ${exitCode}`);
        return;
      }
      default:
        return;
    }
  }

  finish(outcome: TurnOutcome, usage: TurnUsage | undefined, error: string | undefined): void {
    // Items the runtime never reported as finished, e.g. when the turn was interrupted.
    for (const item of this.items.values()) item.end("aborted");
    this.items.clear();

    this.turn.setAttributes({ "turn.status": outcome });
    if (usage) {
      this.turn.setAttributes({
        ...(usage.model ? { "gen_ai.response.model": usage.model } : {}),
        // The conventions count cached input tokens as part of the input.
        "gen_ai.usage.input_tokens":
          usage.inputTokens + usage.cacheReadTokens + usage.cacheWriteTokens,
        "gen_ai.usage.cache_read.input_tokens": usage.cacheReadTokens,
        "gen_ai.usage.cache_creation.input_tokens": usage.cacheWriteTokens,
        "gen_ai.usage.output_tokens": usage.outputTokens,
      });
    }
    this.turn.end(OUTCOMES[outcome], outcome === "failed" && error ? new Error(error) : undefined);
  }

  private open(itemId: string, toolName: string, attributes: Record<string, string> = {}): void {
    this.items.set(
      itemId,
      begin(
        {
          name: `execute_tool ${toolName}`,
          category: "agent.item",
          attributes: {
            "gen_ai.operation.name": "execute_tool",
            "gen_ai.tool.name": toolName,
            "gen_ai.tool.call.id": itemId,
            "runtime.item_id": itemId,
            ...attributes,
          },
        },
        { parent: this.ref ?? null },
      ),
    );
  }

  private close(itemId: string, failure: string | undefined): void {
    const item = this.items.get(itemId);
    if (!item) return;
    this.items.delete(itemId);
    if (failure) item.end("error", new Error(failure));
    else item.end();
  }
}

function toolFailure(payload: {
  readonly status: "success" | "failure";
  readonly error?: string | undefined;
}): string | undefined {
  return payload.status === "failure" ? (payload.error ?? "tool call failed") : undefined;
}
