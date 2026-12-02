import createClient from "openapi-fetch";
import type { paths } from "./schema.gen";

export const API_PREFIX = "/api/v1";

/** A failed API call: the HTTP status and the gateway's error code. */
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

/** The typed API client; paths, parameters and bodies come from the gateway's OpenAPI contract. */
export const api = createClient<paths>({ baseUrl: "" });

type Data<R> = R extends { data?: infer D } ? Exclude<D, undefined> : never;

/** Awaits a client call and returns its data, throwing `ApiError` for a non-2xx response. */
export async function unwrap<R extends { data?: unknown; error?: unknown; response: Response }>(
  call: Promise<R>,
): Promise<Data<R>> {
  const { data, error, response } = await call;
  if (error !== undefined || !response.ok) {
    const body = (error ?? {}) as { error?: string; message?: string };
    throw new ApiError(
      body.message || body.error || `Request failed (${response.status})`,
      response.status,
      body.error,
    );
  }
  return data as Data<R>;
}

/** An absolute-path URL under the API prefix, for links and event streams. */
export function apiUrl(path: string, query?: Record<string, string | number | undefined>): string {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== "") params.set(key, String(value));
  }
  const qs = params.toString();
  return `${API_PREFIX}${path}${qs ? `?${qs}` : ""}`;
}
