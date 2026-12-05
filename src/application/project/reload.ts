import { ServiceUnavailableError } from "../../domain/errors.ts";

export const PROJECT_RELOAD_KINDS = [
  "tasks",
  "hooks",
  "listeners",
  "pipelines",
  "extensions",
  "memory",
] as const;
export type ProjectReloadKind = (typeof PROJECT_RELOAD_KINDS)[number];

/** Serializes reloads for one project and shares pending work of the same kind. */
export class ProjectReload {
  private readonly pending = new Map<ProjectReloadKind, Promise<number>>();
  private tail: Promise<void> = Promise.resolve();
  private accepting = false;

  constructor(
    private readonly projectId: string,
    private readonly loaders: Readonly<Record<ProjectReloadKind, () => Promise<number>>>,
  ) {}

  start(): void {
    this.accepting = true;
  }

  reload(kind: ProjectReloadKind): Promise<number> {
    if (!this.accepting) {
      return Promise.reject(
        new ServiceUnavailableError(`project ${this.projectId} is not accepting reloads`),
      );
    }

    const existing = this.pending.get(kind);
    if (existing) return existing;

    const reload = this.tail.then(this.loaders[kind]).finally(() => this.pending.delete(kind));
    this.pending.set(kind, reload);
    // Each caller still receives the original result. The queue continues after a failure.
    this.tail = reload.then(
      () => {},
      () => {},
    );
    return reload;
  }

  async stop(): Promise<void> {
    this.accepting = false;
    await this.tail;
  }
}
