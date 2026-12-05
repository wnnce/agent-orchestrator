import { useState } from "react";
import type { InputField } from "@/api/types";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { Checkbox, Switch } from "@/ui/Checkbox";
import { Field } from "@/ui/Field";
import { Input, Textarea } from "@/ui/Input";
import { Select } from "@/ui/Select";
import { createInitialFormDraft, type DynamicFormDraft, validateFormDraft } from "./inputFormState";

/** The draft and errors of a set of input fields; `validate` returns the values or null. */
export function useInputForm(fields: readonly InputField[]) {
  const [draft, setDraft] = useState<DynamicFormDraft>(() => createInitialFormDraft(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});
  return {
    draft,
    errors,
    change: (name: string, value: DynamicFormDraft[string]) => {
      setDraft((d) => ({ ...d, [name]: value }));
      setErrors(({ [name]: _, ...rest }) => rest);
    },
    validate: (): Record<string, unknown> | null => {
      const result = validateFormDraft(fields, draft);
      setErrors(result.errors);
      return result.valid ? result.values : null;
    },
  };
}

function FieldControl({
  field,
  value,
  onChange,
  invalid,
}: {
  field: InputField;
  value: DynamicFormDraft[string] | undefined;
  onChange: (value: DynamicFormDraft[string]) => void;
  invalid: boolean;
}) {
  const { t } = useI18n();
  const id = `field-${field.name}`;
  switch (field.type) {
    case "text":
      return (
        <Input
          id={id}
          aria-invalid={invalid}
          value={String(value ?? "")}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "textarea":
      return (
        <Textarea
          id={id}
          aria-invalid={invalid}
          value={String(value ?? "")}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "number":
      return (
        <Input
          id={id}
          type="number"
          inputMode={field.integer ? "numeric" : "decimal"}
          aria-invalid={invalid}
          value={String(value ?? "")}
          min={field.min}
          max={field.max}
          step={field.integer ? 1 : "any"}
          placeholder={field.placeholder}
          onChange={(e) => onChange(e.target.value)}
        />
      );
    case "boolean":
      return (
        <label className="flex min-h-control items-center gap-3">
          <Switch id={id} checked={Boolean(value)} onCheckedChange={onChange} />
          <span className="text-body text-fg-muted">
            {value ? t("pipelines.yes") : t("pipelines.no")}
          </span>
        </label>
      );
    case "select":
      return field.allowOther ? (
        <>
          <Input
            id={id}
            list={`${id}-options`}
            aria-invalid={invalid}
            value={String(value ?? "")}
            onChange={(e) => onChange(e.target.value)}
          />
          <datalist id={`${id}-options`}>
            {field.options.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </>
      ) : (
        <Select
          id={id}
          aria-invalid={invalid}
          value={String(value ?? "")}
          placeholder={t("pipelines.choosePlaceholder")}
          onValueChange={onChange}
          options={[
            ...(field.required ? [] : [{ value: "", label: t("common.none") }]),
            ...field.options.map((o) => ({ value: o, label: o })),
          ]}
        />
      );
    case "multi_select": {
      const selected = Array.isArray(value) ? value : [];
      return (
        <div className="flex flex-col gap-1">
          {field.options.map((o) => (
            <label
              key={o}
              className={cn(
                "flex min-h-control-sm cursor-pointer items-center gap-3 rounded-md px-1",
              )}
            >
              <Checkbox
                checked={selected.includes(o)}
                onCheckedChange={(checked) =>
                  onChange(checked ? [...selected, o] : selected.filter((s) => s !== o))
                }
              />
              <span className="text-body">{o}</span>
            </label>
          ))}
        </div>
      );
    }
  }
}

/** The fields a pipeline asks a person to fill in. */
export function InputFields({
  fields,
  form,
}: {
  fields: readonly InputField[];
  form: ReturnType<typeof useInputForm>;
}) {
  return (
    <div className="flex flex-col gap-4">
      {fields.map((field) => (
        <Field
          key={field.name}
          label={field.label}
          required={field.required ?? true}
          hint={field.description}
          error={form.errors[field.name]}
          htmlFor={`field-${field.name}`}
        >
          <FieldControl
            field={field}
            value={form.draft[field.name]}
            invalid={Boolean(form.errors[field.name])}
            onChange={(value) => form.change(field.name, value)}
          />
        </Field>
      ))}
    </div>
  );
}
