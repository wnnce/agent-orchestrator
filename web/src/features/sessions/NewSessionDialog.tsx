import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { useNavigate } from "react-router";
import type { ProjectSummary, ReasoningEffort, RuntimeCatalogEntry } from "@/api/types";
import { paths } from "@/app/paths";
import { projectQueries } from "@/queries/projects";
import { useCreateSession } from "@/queries/sessions";
import { Button } from "@/ui/Button";
import { Field } from "@/ui/Field";
import { Dialog } from "@/ui/Dialog";
import { Loading } from "@/ui/EmptyState";
import { Select } from "@/ui/Input";

interface Choice {
  runtime: string;
  model: string;
  effort: string;
}

function effortsOf(runtime: RuntimeCatalogEntry | undefined, model: string): string[] {
  const entry = runtime?.models?.find((m) => m.id === model);
  return entry?.reasoningEfforts ?? runtime?.defaultReasoningEfforts ?? [];
}

/** The project's configured runtime, model and effort where the catalog offers them. */
function defaultsFor(
  project: ProjectSummary,
  runtimes: RuntimeCatalogEntry[],
  runtimeType: string,
): Choice {
  const runtime = runtimes.find((r) => r.type === runtimeType);
  const own = project.runtime.type === runtimeType;
  const modelIds = runtime?.models?.map((m) => m.id) ?? [];
  const model =
    own && project.runtime.model && modelIds.includes(project.runtime.model)
      ? project.runtime.model
      : (runtime?.defaultModel ?? modelIds[0] ?? "");
  const efforts = effortsOf(runtime, model);
  const preferred = own
    ? project.runtime.reasoningEffort
    : runtime?.models?.find((m) => m.id === model)?.defaultReasoningEffort;
  return {
    runtime: runtimeType,
    model,
    effort: preferred && efforts.includes(preferred) ? preferred : "",
  };
}

function NewSessionForm({
  project,
  runtimes,
  onClose,
}: {
  project: ProjectSummary;
  runtimes: RuntimeCatalogEntry[];
  onClose: () => void;
}) {
  const navigate = useNavigate();
  const create = useCreateSession(project.projectId);
  const initialRuntime = runtimes.some((r) => r.type === project.runtime.type)
    ? project.runtime.type
    : (runtimes[0]?.type ?? "");
  const [choice, setChoice] = useState(() => defaultsFor(project, runtimes, initialRuntime));
  const runtime = runtimes.find((r) => r.type === choice.runtime);
  const efforts = effortsOf(runtime, choice.model);

  const submit = () =>
    create.mutate(
      {
        ...(choice.runtime ? { runtime: choice.runtime } : {}),
        ...(choice.model ? { model: choice.model } : {}),
        ...(choice.effort ? { reasoningEffort: choice.effort as ReasoningEffort } : {}),
      },
      {
        onSuccess: ({ session }) => {
          onClose();
          navigate(paths.session(project.projectId, session.sessionId));
        },
      },
    );

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New session"
      description="Start a conversation with the project's agent in its own worktree."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={create.isPending} onClick={submit}>
            Create
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Runtime" htmlFor="new-runtime">
          <Select
            id="new-runtime"
            value={choice.runtime}
            onChange={(e) => setChoice(defaultsFor(project, runtimes, e.target.value))}
          >
            {runtimes.map((r) => (
              <option key={r.type} value={r.type}>
                {r.displayName || r.name || r.type}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Model" htmlFor="new-model">
          <Select
            id="new-model"
            value={choice.model}
            onChange={(e) => {
              const model = e.target.value;
              const next = effortsOf(runtime, model);
              setChoice((c) => ({ ...c, model, effort: next.includes(c.effort) ? c.effort : "" }));
            }}
          >
            <option value="">Runtime default</option>
            {runtime?.models?.map((m) => (
              <option key={m.id} value={m.id}>
                {m.displayName || m.id}
              </option>
            ))}
          </Select>
        </Field>
        <Field
          label="Reasoning effort"
          htmlFor="new-effort"
          hint={efforts.length === 0 ? "This model has no effort setting." : undefined}
        >
          <Select
            id="new-effort"
            value={choice.effort}
            disabled={efforts.length === 0}
            onChange={(e) => setChoice((c) => ({ ...c, effort: e.target.value }))}
          >
            <option value="">Default</option>
            {efforts.map((effort) => (
              <option key={effort} value={effort}>
                {effort}
              </option>
            ))}
          </Select>
        </Field>
      </div>
    </Dialog>
  );
}

export function NewSessionDialog({
  project,
  onClose,
}: {
  project: ProjectSummary;
  onClose: () => void;
}) {
  const { data: runtimes } = useQuery(projectQueries.runtimes());
  if (!runtimes) {
    return (
      <Dialog open onOpenChange={(open) => !open && onClose()} title="New session">
        <Loading />
      </Dialog>
    );
  }
  return (
    <NewSessionForm
      project={project}
      runtimes={runtimes.filter((r) => !r.internal)}
      onClose={onClose}
    />
  );
}
