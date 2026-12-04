import path from "node:path";
import type { DomainEvent, DomainEventType, EventWhere } from "../../core/events/index.ts";
import { loadModules } from "../../core/modules/index.ts";
import type { Logger } from "../../platform/observability/logger.ts";
import {
  LISTENER_ID_RE,
  isDefinedListener,
  listenerSpecSchema,
  type ListenerContext,
} from "./sdk.ts";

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

/**
 * Loads the listeners in `dir`, in file name order. A file that fails to load is logged and
 * skipped; when two files declare the same id, the first one is kept.
 */
export function loadListeners(
  dir: string,
  logger: Logger,
  rootDir = dir,
): Promise<LoadedListener[]> {
  return loadModules(dir, {
    rootDir,
    kind: "listener",
    logger,
    toItems: toLoadedListener,
    idOf: (listener) => listener.id,
  });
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
