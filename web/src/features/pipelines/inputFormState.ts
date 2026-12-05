import type { InputField as PipelineInputField } from "@/api/types";
import { t } from "@/lib/i18n";

export type DynamicFormDraft = Record<string, string | string[] | boolean>;

export function createInitialFormDraft(fields: readonly PipelineInputField[]): DynamicFormDraft {
  const draft: DynamicFormDraft = {};
  for (const field of fields) {
    switch (field.type) {
      case "text":
      case "textarea":
        draft[field.name] = field.defaultValue ?? "";
        break;
      case "number":
        draft[field.name] = field.defaultValue !== undefined ? String(field.defaultValue) : "";
        break;
      case "boolean":
        draft[field.name] = field.defaultValue ?? false;
        break;
      case "select":
        draft[field.name] = field.defaultValue ?? "";
        break;
      case "multi_select":
        draft[field.name] = field.defaultValue ? [...field.defaultValue] : [];
        break;
    }
  }
  return draft;
}

export interface DynamicFormValidationResult {
  readonly values: Record<string, unknown>;
  readonly errors: Record<string, string>;
  readonly valid: boolean;
}

export function validateFormDraft(
  fields: readonly PipelineInputField[],
  draft: DynamicFormDraft,
): DynamicFormValidationResult {
  const values: Record<string, unknown> = {};
  const errors: Record<string, string> = {};

  for (const field of fields) {
    const required = field.required ?? true;
    const raw = draft[field.name];

    switch (field.type) {
      case "text":
      case "textarea": {
        const text = typeof raw === "string" ? raw : "";
        if (text.trim().length === 0) {
          if (required) errors[field.name] = t("pipelines.formRequired", { label: field.label });
        } else {
          values[field.name] = text;
        }
        break;
      }
      case "select": {
        const selected = typeof raw === "string" ? raw.trim() : "";
        if (selected.length === 0) {
          if (required) errors[field.name] = t("pipelines.formSelect", { label: field.label });
        } else if (!field.allowOther && !field.options.includes(selected)) {
          errors[field.name] = t("pipelines.formOneOf", { options: field.options.join(", ") });
        } else {
          values[field.name] = selected;
        }
        break;
      }
      case "multi_select": {
        const items = Array.isArray(raw) ? raw.filter((v) => v.trim().length > 0) : [];
        if (items.length === 0) {
          if (required) errors[field.name] = t("pipelines.formMultiSelect", { label: field.label });
          else values[field.name] = [];
        } else {
          const invalid = items.filter((item) => !field.options.includes(item));
          if (invalid.length > 0) {
            errors[field.name] = t("pipelines.formUnknownOptions", { options: invalid.join(", ") });
          } else {
            values[field.name] = items;
          }
        }
        break;
      }
      case "number": {
        const text = typeof raw === "string" ? raw.trim() : "";
        if (text.length === 0) {
          if (required) errors[field.name] = t("pipelines.formRequired", { label: field.label });
          break;
        }
        const parsed = Number(text);
        if (!Number.isFinite(parsed)) {
          errors[field.name] = t("pipelines.formValidNumber");
          break;
        }
        if (field.integer && !Number.isInteger(parsed)) {
          errors[field.name] = t("pipelines.formInteger");
          break;
        }
        if (field.min !== undefined && parsed < field.min) {
          errors[field.name] = t("pipelines.formMin", { min: field.min });
          break;
        }
        if (field.max !== undefined && parsed > field.max) {
          errors[field.name] = t("pipelines.formMax", { max: field.max });
          break;
        }
        values[field.name] = parsed;
        break;
      }
      case "boolean": {
        values[field.name] = Boolean(raw);
        break;
      }
    }
  }

  return {
    values,
    errors,
    valid: Object.keys(errors).length === 0,
  };
}
