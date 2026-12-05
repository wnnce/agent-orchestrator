import { measure, traceHeaders } from "../observability/telemetry.ts";

/** The shape of `fetch` that SDKs accepting a custom one expect, e.g. MCP's HTTP transport. */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>;

/** Sends one request; a fake one replaces the network in tests. */
export type HttpTransport = (url: string, init: RequestInit) => Promise<Response>;

export interface HttpRequestInit extends RequestInit {
  /** What the request does, named for its span: `router.classify`, `notify.feishu`. */
  readonly operation?: string | undefined;
  /** Aborts the request after this long; 30 seconds by default, 0 for none. */
  readonly timeoutMs?: number | undefined;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const ERROR_BODY_LIMIT = 500;

/** A response outside 2xx, from `HttpClient.json`. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly operation: string,
    readonly body: string,
  ) {
    super(`${operation} failed with HTTP ${status}${body ? `: ${body}` : ""}`);
    this.name = "HttpError";
  }
}

export interface HttpClientOptions {
  readonly transport?: HttpTransport | undefined;
  /** Aborts every request of this client, e.g. the project context's signal. */
  readonly signal?: AbortSignal | undefined;
}

/**
 * The one way the service sends HTTP requests. Each request is a client operation in the active
 * trace, carries that trace to the server in `traceparent`, and times out unless told otherwise.
 *
 * Spans record the method and the server, never the path, query or headers: a Telegram bot
 * token travels in the path and a webhook URL is itself a credential.
 */
export class HttpClient {
  private readonly transport: HttpTransport;
  private readonly signal: AbortSignal | undefined;

  constructor(options: HttpClientOptions = {}) {
    // Looked up per request, so code that replaces the global `fetch` is honoured.
    this.transport = options.transport ?? ((url, init) => globalThis.fetch(url, init));
    this.signal = options.signal;
  }

  /** The same client, with every request also aborted by `signal`. */
  withSignal(signal: AbortSignal): HttpClient {
    return new HttpClient({ transport: this.transport, signal: this.combine(signal) });
  }

  /** Sends a request; the caller reads the status. */
  async request(url: string | URL, init: HttpRequestInit = {}): Promise<Response> {
    const { operation, timeoutMs = DEFAULT_TIMEOUT_MS, ...requestInit } = init;
    const target = new URL(url);
    const method = (requestInit.method ?? "GET").toUpperCase();
    return measure(
      {
        name: operation ?? `HTTP ${method}`,
        category: "http.client",
        attributes: {
          "http.request.method": method,
          "server.address": target.hostname,
          ...(target.port ? { "server.port": Number(target.port) } : {}),
        },
      },
      async (scope) => {
        const headers = new Headers(requestInit.headers);
        for (const [name, value] of Object.entries(traceHeaders())) {
          if (!headers.has(name)) headers.set(name, value);
        }
        const signal = this.combine(
          requestInit.signal ?? undefined,
          timeoutMs > 0 ? AbortSignal.timeout(timeoutMs) : undefined,
        );
        const response = await this.transport(target.toString(), {
          ...requestInit,
          method,
          headers,
          ...(signal ? { signal } : {}),
        });
        scope.setAttributes({ "http.response.status_code": response.status });
        if (response.status >= 400) {
          scope.fail(new HttpError(response.status, operation ?? `HTTP ${method}`, ""));
        }
        return response;
      },
      // A request made outside any trace, e.g. a long poll, is not worth a trace of its own.
      { onlyInTrace: true },
    );
  }

  /** Sends a request and parses its JSON body; a response outside 2xx is an `HttpError`. */
  async json<T>(url: string | URL, init: HttpRequestInit = {}): Promise<T> {
    const response = await this.request(url, init);
    if (!response.ok) {
      const body = (await response.text().catch(() => "")).slice(0, ERROR_BODY_LIMIT);
      throw new HttpError(response.status, init.operation ?? `HTTP ${init.method ?? "GET"}`, body);
    }
    return (await response.json()) as T;
  }

  /**
   * This client as a `fetch`, for SDKs that take one. They manage their own timeouts and may hold
   * a response open as a stream, so no timeout is added.
   */
  readonly fetch: FetchLike = (input, init) => {
    if (input instanceof Request) {
      return this.request(input.url, {
        method: input.method,
        headers: input.headers,
        ...(input.body ? { body: input.body, duplex: "half" } : {}),
        signal: input.signal,
        ...init,
        timeoutMs: 0,
      } as HttpRequestInit);
    }
    return this.request(input, { ...init, timeoutMs: 0 });
  };

  private combine(...signals: (AbortSignal | undefined)[]): AbortSignal | undefined {
    const present = [this.signal, ...signals].filter((s): s is AbortSignal => s !== undefined);
    if (present.length === 0) return undefined;
    return present.length === 1 ? present[0] : AbortSignal.any(present);
  }
}

/** The client every outbound request goes through unless a test hands in another. */
export const httpClient = new HttpClient();
