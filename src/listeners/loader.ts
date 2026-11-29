import { existsSync } from "node:fs";
import { readdir } from "node:fs/promises";
import path from "node:path";
import type { DomainEvent, DomainEventType, EventWhere } from "../events/index.ts";
import type { Logger } from "../observability/logger.ts";
import {
  LISTENER_ID_RE,
  isDefinedListener,
  listenerSpecSchema,
  type ListenerContext,
} from "./sdk.ts";

const LOAD_TIMEOUT_MS = 10_000;

/** A listener as loaded: its id resolved and its event types as a list. */
export interface LoadedListener {
  readonly id: string;
  readonly name: string;
  readonly description?: string | undefined;
  readonly types: readonly DomainEventType[];
  readonly where?: EventWhere | undefined;
  readonly filter?: ((event: DomainEvent) => boolean) | undefined;
  readonly concurrency?: number | undefined;
  readonly timeoutMs?: number | undefined;
  readonly handle: (event: DomainEvent, ctx: ListenerContext) => Promise<void> | void;
  readonly filePath: string;
}

/** Underscore-prefixed files are helpers shared between listeners; declarations and tests too. */
export function isListenerFile(fileName: string): boolean {
  return (
    fileName.endsWith(".ts") &&
    !fileName.startsWith("_") &&
    !fileName.endsWith(".d.ts") &&
    !fileName.endsWith(".test.ts") &&
    !fileName.endsWith(".spec.ts")
  );
}

/**
 * Loads the listeners in `dir`, in file name order. A file that fails to load is logged and
 * skipped; when two files declare the same id, the first one is kept.
 */
export async function loadListeners(dir: string, logger: Logger): Promise<LoadedListener[]> {
  if (!existsSync(dir)) return [];
  const files = (await readdir(dir, { withFileTypes: true }))
    .filter((entry) => entry.isFile() && isListenerFile(entry.name))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const listeners = new Map<string, LoadedListener>();
  for (const fileName of files) {
    const filePath = path.join(dir, fileName);
    try {
      const listener = await loadListenerFile(filePath);
      const existing = listeners.get(listener.id);
      if (existing) {
        logger.warn("duplicate listener skipped", {
          listenerId: listener.id,
          existingFile: existing.filePath,
          skippedFile: filePath,
        });
        continue;
      }
      listeners.set(listener.id, listener);
    } catch (error) {
      logger.error("failed to load listener", {
        filePath,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return [...listeners.values()];
}

async function loadListenerFile(filePath: string): Promise<LoadedListener> {
  const module = (await withTimeout(import(filePath), LOAD_TIMEOUT_MS, filePath)) as {
    default?: unknown;
  };
  return toLoadedListener(module.default, filePath);
}

/** Checks that `exported` is a listener `defineListener` made, and resolves its id from the file. */
export function toLoadedListener(exported: unknown, filePath: string): LoadedListener {
  if (!isDefinedListener(exported)) {
    throw new Error("expected a default export created with defineListener(...)");
  }
  const parsed = listenerSpecSchema.safeParse(exported);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => issue.message).join("; "));
  }
  const id = exported.id ?? path.basename(filePath, ".ts");
  if (!LISTENER_ID_RE.test(id)) {
    throw new Error(`invalid listener id "${id}"; declare an id matching ${LISTENER_ID_RE}`);
  }
  // The schema checked the shape; the handler's event type is the one `on` declared.
  const spec = exported as unknown as Omit<LoadedListener, "id" | "types" | "filePath"> & {
    readonly on: DomainEventType | readonly DomainEventType[];
  };
  return {
    id,
    name: spec.name,
    ...(spec.description ? { description: spec.description } : {}),
    types: typeof spec.on === "string" ? [spec.on] : [...spec.on],
    ...(spec.where ? { where: spec.where } : {}),
    ...(spec.filter ? { filter: spec.filter } : {}),
    ...(spec.concurrency ? { concurrency: spec.concurrency } : {}),
    ...(spec.timeoutMs ? { timeoutMs: spec.timeoutMs } : {}),
    handle: spec.handle,
    filePath,
  };
}

async function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  filePath: string,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`loading ${filePath} timed out after ${timeoutMs}ms`)),
          timeoutMs,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
