import type { RuntimeModelOverride } from "../platform/config/service.ts";
import type { RuntimeModelOption } from "./models.ts";
import type { RuntimeMetadata, RuntimeRegistry } from "./registry.ts";

/** Enriched runtime description returned by `GET /runtimes`. */
export interface RuntimeInfo extends RuntimeMetadata {
  readonly models: readonly RuntimeModelOption[];
}

export interface RuntimeModelCatalogOptions {
  /** Changes to the models each runtime reports, and models it does not, by runtime type. */
  readonly overrides?: Readonly<Record<string, readonly RuntimeModelOverride[]>> | undefined;
}

function mergeModels(
  base: readonly RuntimeModelOption[],
  overrides: readonly RuntimeModelOverride[] | undefined,
  fallbackEfforts: readonly string[],
): RuntimeModelOption[] {
  const byId = new Map<string, RuntimeModelOption>();
  for (const model of base) {
    byId.set(model.id, model);
  }

  for (const override of overrides ?? []) {
    if (override.disabled) {
      byId.delete(override.id);
      continue;
    }
    const existing = byId.get(override.id);
    if (existing) {
      byId.set(override.id, {
        id: existing.id,
        displayName: override.displayName ?? existing.displayName,
        reasoningEfforts: override.reasoningEfforts ?? existing.reasoningEfforts,
        ...(override.defaultReasoningEffort !== undefined
          ? { defaultReasoningEffort: override.defaultReasoningEffort }
          : existing.defaultReasoningEffort !== undefined
            ? { defaultReasoningEffort: existing.defaultReasoningEffort }
            : {}),
        ...(override.contextWindow !== undefined
          ? { contextWindow: override.contextWindow }
          : existing.contextWindow !== undefined
            ? { contextWindow: existing.contextWindow }
            : {}),
      });
    } else {
      byId.set(override.id, {
        id: override.id,
        displayName: override.displayName ?? override.id,
        reasoningEfforts: override.reasoningEfforts ?? [...fallbackEfforts],
        ...(override.defaultReasoningEffort !== undefined
          ? { defaultReasoningEffort: override.defaultReasoningEffort }
          : {}),
        ...(override.contextWindow !== undefined ? { contextWindow: override.contextWindow } : {}),
      });
    }
  }

  return [...byId.values()];
}

/**
 * Runtime-agnostic model catalog that merges models exposed by each registered runtime
 * (`RuntimeRegistry.listModels`) with the service configuration's `runtimeModels`.
 */
export class RuntimeModelCatalog {
  private readonly overrides: ReadonlyMap<string, readonly RuntimeModelOverride[]>;

  constructor(options: RuntimeModelCatalogOptions = {}) {
    this.overrides = new Map(
      Object.entries(options.overrides ?? {}).map(([type, models]) => [
        type.trim().toLowerCase(),
        models,
      ]),
    );
  }

  async listModels(registry: RuntimeRegistry, runtimeType: string): Promise<RuntimeModelOption[]> {
    const key = runtimeType.trim().toLowerCase();
    const meta = registry.listRuntimes().find((r) => r.type === key);
    const discovered = await registry.listModels(key);
    return mergeModels(discovered, this.overrides.get(key), meta?.defaultReasoningEfforts ?? []);
  }

  async listRuntimes(
    registry: RuntimeRegistry,
    options?: { readonly includeInternal?: boolean | undefined },
  ): Promise<RuntimeInfo[]> {
    const includeInternal = options?.includeInternal ?? true;
    const metas = registry.listRuntimes().filter((meta) => includeInternal || !meta.internal);

    return Promise.all(
      metas.map(async (meta) => {
        const discovered = await registry.listModels(meta.type);
        const models = mergeModels(
          discovered,
          this.overrides.get(meta.type),
          meta.defaultReasoningEfforts ?? [],
        );
        return {
          ...meta,
          models,
        };
      }),
    );
  }
}
