import type { ProjectSummary, TaskDefinition } from "@/api/types";

export function taskType(task: TaskDefinition): string {
  return (task.type ?? "agent").toLowerCase();
}

/** The runtime an agent task runs with: its own override over the project's default. */
export function effectiveRuntime(
  task: TaskDefinition,
  project: ProjectSummary,
): { label: string; overridden: boolean } {
  const own = task.runtime;
  const overridden = Boolean(own?.type || own?.model || own?.reasoningEffort);
  const type = own?.type ?? project.runtime.type;
  const sameRuntime = !own?.type || own.type.toLowerCase() === project.runtime.type.toLowerCase();
  const model = own?.model ?? (sameRuntime ? project.runtime.model : undefined);
  const effort =
    own?.reasoningEffort ?? (sameRuntime ? project.runtime.reasoningEffort : undefined);
  return { label: [type, model, effort].filter(Boolean).join(" · "), overridden };
}
