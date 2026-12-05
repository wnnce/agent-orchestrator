import { useState } from "react";
import { useNavigate } from "react-router";
import type { PipelineSummary } from "@/api/types";
import { paths } from "@/app/paths";
import { t, useI18n } from "@/lib/i18n";
import { useStartRun } from "@/queries/pipelines";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Field } from "@/ui/Field";
import { Input, Textarea } from "@/ui/Input";

function parseObject(raw: string): { value?: Record<string, unknown>; error?: string } {
  if (!raw.trim()) return {};
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed))
      return { error: t("pipelines.mustBeJsonObject") };
    return { value: parsed as Record<string, unknown> };
  } catch (error) {
    return { error: error instanceof Error ? error.message : t("pipelines.invalidJson") };
  }
}

/** The schema's top-level fields as a JSON skeleton to start from. */
function skeleton(schema: PipelineSummary["entryInputSchema"]): string {
  const properties = schema?.properties;
  if (!properties || typeof properties !== "object") return "";
  return JSON.stringify(
    Object.fromEntries(Object.keys(properties).map((key) => [key, null])),
    null,
    2,
  );
}

export function NewRunDialog({
  projectId,
  pipeline,
  onClose,
}: {
  projectId: string;
  pipeline: PipelineSummary;
  onClose: () => void;
}) {
  const { t: tr } = useI18n();
  const navigate = useNavigate();
  const start = useStartRun(projectId, pipeline.id);
  const [form, setForm] = useState({
    title: "",
    description: "",
    externalKey: "",
    externalUrl: "",
    data: skeleton(pipeline.entryInputSchema),
    metadata: "",
  });
  const [errors, setErrors] = useState<{ data?: string; metadata?: string }>({});
  const set = (key: keyof typeof form) => (e: { target: { value: string } }) =>
    setForm((f) => ({ ...f, [key]: e.target.value }));
  const required = Array.isArray(pipeline.entryInputSchema?.required)
    ? (pipeline.entryInputSchema.required as string[])
    : [];

  const submit = () => {
    const data = parseObject(form.data);
    const metadata = parseObject(form.metadata);
    setErrors({
      ...(data.error ? { data: data.error } : {}),
      ...(metadata.error ? { metadata: metadata.error } : {}),
    });
    if (data.error || metadata.error || !form.title.trim()) return;
    start.mutate(
      {
        title: form.title.trim(),
        ...(form.description.trim() ? { description: form.description.trim() } : {}),
        ...(form.externalKey.trim() ? { externalKey: form.externalKey.trim() } : {}),
        ...(form.externalUrl.trim() ? { externalUrl: form.externalUrl.trim() } : {}),
        ...(data.value ? { data: data.value } : {}),
        ...(metadata.value ? { metadata: metadata.value } : {}),
      },
      {
        onSuccess: ({ run }) => {
          onClose();
          navigate(paths.run(projectId, run.pipelineId, run.runId));
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={tr("pipelines.startRunTitle", { name: pipeline.name })}
      description={pipeline.description}
      footer={
        <>
          <Button onClick={onClose}>{tr("common.cancel")}</Button>
          <Button
            variant="primary"
            loading={start.isPending}
            disabled={!form.title.trim()}
            onClick={submit}
          >
            {tr("pipelines.startRun")}
          </Button>
        </>
      }
    >
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Field label={tr("memory.titleLabel")} required htmlFor="run-title">
          <Input id="run-title" autoFocus value={form.title} onChange={set("title")} />
        </Field>
        <Field label={tr("memory.descriptionLabel")} htmlFor="run-description">
          <Textarea id="run-description" value={form.description} onChange={set("description")} />
        </Field>
        <div className="grid gap-4 md:grid-cols-2">
          <Field
            label={tr("pipelines.externalKey")}
            hint={tr("pipelines.externalKeyHint")}
            htmlFor="run-key"
          >
            <Input
              id="run-key"
              value={form.externalKey}
              onChange={set("externalKey")}
              placeholder={tr("pipelines.externalKeyPlaceholder")}
            />
          </Field>
          <Field label={tr("pipelines.externalUrl")} htmlFor="run-url">
            <Input
              id="run-url"
              type="url"
              inputMode="url"
              value={form.externalUrl}
              onChange={set("externalUrl")}
            />
          </Field>
        </div>
        <Field
          label={tr("pipelines.entryDataJson")}
          hint={
            required.length > 0
              ? tr("pipelines.requiredFieldsHint", { fields: required.join(", ") })
              : tr("pipelines.entryDataHint")
          }
          error={errors.data}
          htmlFor="run-data"
        >
          <Textarea
            id="run-data"
            value={form.data}
            onChange={set("data")}
            className="font-mono"
            spellCheck={false}
          />
        </Field>
        <Field label={tr("pipelines.metadataJson")} error={errors.metadata} htmlFor="run-metadata">
          <Textarea
            id="run-metadata"
            value={form.metadata}
            onChange={set("metadata")}
            className="font-mono"
            spellCheck={false}
          />
        </Field>
      </form>
    </Dialog>
  );
}
