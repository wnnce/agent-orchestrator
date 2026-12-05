import { measure } from "../observability/telemetry.ts";
import type { Store } from "./types.ts";

/** Stores within the store, measured under their own prefix. */
const SUB_STORES = new Set(["pipelines", "agentMemory"]);
/** Not an operation worth measuring. */
const UNMEASURED = new Set(["close", "constructor"]);

/**
 * The store with each of its operations measured: `store.appendEvent`,
 * `store.pipelines.claimNodeRun`. A method added to the store is measured without further work.
 * Like the SQL beneath it, an operation is recorded only within a trace.
 */
export function traceStore(store: Store): Store {
  return traced(store, "store");
}

function traced<T extends object>(target: T, prefix: string): T {
  const wrapped = new Map<PropertyKey, unknown>();
  return new Proxy(target, {
    get(object, property, receiver) {
      const value = Reflect.get(object, property, receiver);
      if (typeof property !== "string" || UNMEASURED.has(property)) return value;
      if (wrapped.has(property)) return wrapped.get(property);

      let replacement: unknown = value;
      if (SUB_STORES.has(property) && value && typeof value === "object") {
        replacement = traced(value, `${prefix}.${property}`);
      } else if (typeof value === "function") {
        const name = `${prefix}.${property}`;
        replacement = (...args: unknown[]) =>
          measure(
            { name, category: "db.operation", attributes: { "db.operation.name": name } },
            () => (value as (...a: unknown[]) => unknown).apply(object, args),
            { onlyInTrace: true },
          );
      } else {
        return value;
      }
      wrapped.set(property, replacement);
      return replacement;
    },
  });
}
