import { setTimeout as sleep } from "node:timers/promises";
import { z } from "zod";
import { SpanKind, withSpan } from "../../../platform/observability/tracing.ts";

const envelope = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.int().optional(),
  description: z.string().optional(),
  parameters: z.object({ retry_after: z.int().positive().optional() }).optional(),
});

export type TelegramFetch = (url: string, init: RequestInit) => Promise<Response>;
export type Wait = (ms: number, signal: AbortSignal) => Promise<void>;
export const wait: Wait = (ms, signal) => sleep(ms, undefined, { signal });

export class TelegramApiError extends Error {
  constructor(
    readonly method: string,
    readonly status: number | undefined,
    readonly kind: "network" | "timeout" | "response" | "html" | "unsupported" | "http",
    readonly retryAfterSeconds?: number,
  ) {
    super(`Telegram ${method} failed (${kind}${status === undefined ? "" : ` ${status}`})`);
  }
}

export class TelegramClient {
  private readonly botUrl: string;

  constructor(
    config: { apiBaseUrl: string; botToken: string },
    private readonly fetch: TelegramFetch = globalThis.fetch,
  ) {
    this.botUrl = `${config.apiBaseUrl.replace(/\/+$/, "")}/bot${encodeURIComponent(config.botToken).replace(/%3A/g, ":")}`;
  }

  call(method: string, body: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
    return withSpan(
      `telegram ${method}`,
      { kind: SpanKind.CLIENT, attributes: { "rpc.method": method, "rpc.system": "telegram" } },
      () => this.request(method, body, signal),
    );
  }

  private async request(
    method: string,
    body: Record<string, unknown>,
    signal: AbortSignal,
  ): Promise<unknown> {
    const timeout = AbortSignal.timeout(method === "getUpdates" ? 40_000 : 8_000);
    const requestSignal = AbortSignal.any([signal, timeout]);
    let response: Response;
    try {
      requestSignal.throwIfAborted();
      response = await this.fetch(`${this.botUrl}/${method}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
        redirect: "error",
        signal: requestSignal,
      });
    } catch {
      // Fetch errors can include the request URL and its token.
      throw new TelegramApiError(method, undefined, timeout.aborted ? "timeout" : "network");
    }
    const data = envelope.safeParse(await response.json().catch(() => undefined)).data;
    if (requestSignal.aborted) {
      throw new TelegramApiError(method, undefined, timeout.aborted ? "timeout" : "network");
    }
    if (response.ok && data?.ok === true && data.result !== undefined) return data.result;

    const status = !response.ok ? response.status : data?.error_code;
    const description = data?.description ?? "";
    if (
      status === 400 &&
      /(?:can't parse entities|can't find end of|unsupported start tag)/i.test(description)
    ) {
      throw new TelegramApiError(method, status, "html");
    }
    if (
      method === "sendMessageDraft" &&
      (status === 404 ||
        status === 501 ||
        /(?:unknown|unsupported) method|method not found/i.test(description))
    ) {
      throw new TelegramApiError(method, status, "unsupported");
    }
    throw new TelegramApiError(
      method,
      status,
      status === undefined ? "response" : "http",
      data?.parameters?.retry_after,
    );
  }
}

export function apiErrorFields(error: unknown): Record<string, unknown> {
  return error instanceof TelegramApiError
    ? { method: error.method, status: error.status, kind: error.kind }
    : { kind: "unexpected" };
}
