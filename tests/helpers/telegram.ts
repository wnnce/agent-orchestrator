import { expect } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { HttpClient, type HttpTransport } from "../../src/platform/http/client.ts";

export const telegramConfig = {
  enabled: true,
  botToken: "42:test-token",
  apiBaseUrl: "https://telegram.example.test/relay/",
  allowedUserIds: ["12"],
  allowedChatIds: ["34"],
};

export function ok(result: unknown = true): Response {
  return Response.json({ ok: true, result });
}

export function update(id: number, text: unknown = "hi", thread?: number): object {
  return {
    update_id: id,
    message: {
      chat: { id: 34, type: "private" },
      from: { id: 12, is_bot: false },
      message_thread_id: thread,
      text,
    },
  };
}

export interface TelegramRequest {
  method: string;
  url: string;
  body: Record<string, unknown>;
  signal: AbortSignal;
}

export class FakeTelegram {
  readonly requests: TelegramRequest[] = [];
  readonly polls: Array<{
    respond: (response: Response) => void;
    reject: (reason: unknown) => void;
  }> = [];
  respond: (request: TelegramRequest) => Response | Promise<Response> = () => ok();

  readonly fetch: HttpTransport = async (url, init) => {
    const method = new URL(url).pathname.split("/").at(-1)!;
    const signal = init.signal!;
    const body = JSON.parse(String(init.body));
    const request = { method, url, body, signal };
    this.requests.push(request);
    if (method === "getMe") return ok({ id: 42, username: "OrchestratorBot" });
    if (method === "getUpdates") {
      return new Promise<Response>((resolve, reject) => {
        const abort = () => reject(signal.reason);
        signal.addEventListener("abort", abort, { once: true });
        this.polls.push({
          respond: (response) => {
            signal.removeEventListener("abort", abort);
            resolve(response);
          },
          reject: (reason) => {
            signal.removeEventListener("abort", abort);
            reject(reason);
          },
        });
      });
    }
    return this.respond(request);
  };

  /** The fake as the client the channel sends its requests through. */
  readonly http = new HttpClient({ transport: this.fetch });

  async batch(pollIndex: number, ...updates: object[]): Promise<void> {
    await until(() => this.polls.length > pollIndex);
    this.polls[pollIndex]!.respond(ok(updates));
    await until(() => this.polls.length > pollIndex + 1);
  }

  calls(method: string): TelegramRequest[] {
    return this.requests.filter((request) => request.method === method);
  }
}

export async function until(condition: () => boolean): Promise<void> {
  const deadline = performance.now() + 1_000;
  while (!condition() && performance.now() < deadline) await sleep(1);
  expect(condition()).toBe(true);
}
