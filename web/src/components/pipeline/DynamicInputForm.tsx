import React, { useEffect, useState } from "react";
import { Check, Loader2, Send } from "lucide-react";
import type { PipelineInputField } from "../../types";
import {
  createInitialFormDraft,
  validateFormDraft,
  type DynamicFormDraft,
} from "./dynamicInputFormState";

interface DynamicInputFieldsProps {
  fields: readonly PipelineInputField[];
  draft: DynamicFormDraft;
  errors?: Record<string, string>;
  disabled?: boolean;
  onChange: (name: string, value: string | string[] | boolean) => void;
}

export function DynamicInputFields({
  fields,
  draft,
  errors = {},
  disabled = false,
  onChange,
}: DynamicInputFieldsProps) {
  const [otherActive, setOtherActive] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-3.5">
      {fields.map((field, index) => {
        const required = field.required ?? true;
        const err = errors[field.name];
        const value = draft[field.name];

        return (
          <div key={field.name} className="space-y-1.5">
            {field.type !== "boolean" && (
              <div className="flex items-baseline justify-between gap-2">
                <label className="text-xs font-medium text-[var(--text-primary)]">
                  {field.label}
                  {required && <span className="text-red-500 ml-0.5">*</span>}
                </label>
                {field.type === "number" &&
                  (field.min !== undefined || field.max !== undefined || field.integer) && (
                    <span className="text-[10.5px] font-mono text-[var(--text-muted)]">
                      {[
                        field.min !== undefined && field.max !== undefined
                          ? `${field.min} – ${field.max}`
                          : field.min !== undefined
                            ? `>= ${field.min}`
                            : field.max !== undefined
                              ? `<= ${field.max}`
                              : null,
                        field.integer ? "integer" : null,
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  )}
              </div>
            )}

            {field.type !== "boolean" && field.description && (
              <p className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                {field.description}
              </p>
            )}

            {field.type === "text" && (
              <input
                type="text"
                value={typeof value === "string" ? value : ""}
                onChange={(e) => onChange(field.name, e.target.value)}
                placeholder={field.placeholder}
                disabled={disabled}
                autoFocus={index === 0}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors disabled:opacity-50"
              />
            )}

            {field.type === "textarea" && (
              <textarea
                rows={3}
                value={typeof value === "string" ? value : ""}
                onChange={(e) => onChange(field.name, e.target.value)}
                placeholder={field.placeholder}
                disabled={disabled}
                autoFocus={index === 0}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors resize-y disabled:opacity-50"
              />
            )}

            {field.type === "number" && (
              <input
                type="number"
                value={typeof value === "string" ? value : ""}
                onChange={(e) => onChange(field.name, e.target.value)}
                min={field.min}
                max={field.max}
                step={field.integer ? "1" : "any"}
                placeholder={field.placeholder}
                disabled={disabled}
                autoFocus={index === 0}
                className="w-full px-3 py-2 rounded-[var(--radius-sm)] text-xs font-mono bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors disabled:opacity-50"
              />
            )}

            {field.type === "boolean" && (
              <label className="flex items-start gap-2.5 p-2.5 rounded-[var(--radius-sm)] bg-[var(--bg-card)] border border-[var(--border-default)] cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={Boolean(value)}
                  onChange={(e) => onChange(field.name, e.target.checked)}
                  disabled={disabled}
                  className="mt-0.5 accent-[var(--primary)] cursor-pointer"
                />
                <div className="space-y-0.5">
                  <div className="text-xs font-medium text-[var(--text-primary)]">
                    {field.label}
                  </div>
                  {field.description && (
                    <div className="text-[11px] text-[var(--text-muted)] leading-relaxed">
                      {field.description}
                    </div>
                  )}
                </div>
              </label>
            )}

            {field.type === "select" && (
              <div className="space-y-2">
                <div className="flex flex-wrap gap-1.5">
                  {field.options.map((option) => {
                    const selected =
                      !otherActive[field.name] && typeof value === "string" && value === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        disabled={disabled}
                        onClick={() => {
                          setOtherActive((prev) => ({ ...prev, [field.name]: false }));
                          onChange(field.name, option);
                        }}
                        className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs border transition-colors cursor-pointer disabled:opacity-50 ${
                          selected
                            ? "bg-indigo-500/12 border-indigo-500/45 text-indigo-700 dark:text-indigo-300 font-medium"
                            : "bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {selected && <Check className="w-3 h-3 shrink-0" />}
                        <span>{option}</span>
                      </button>
                    );
                  })}
                  {field.allowOther && (
                    <button
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        setOtherActive((prev) => ({ ...prev, [field.name]: true }));
                        if (typeof value === "string" && field.options.includes(value)) {
                          onChange(field.name, "");
                        }
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs border transition-colors cursor-pointer disabled:opacity-50 ${
                        otherActive[field.name]
                          ? "bg-indigo-500/12 border-indigo-500/45 text-indigo-700 dark:text-indigo-300 font-medium"
                          : "bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span>Other...</span>
                    </button>
                  )}
                </div>
                {field.allowOther && otherActive[field.name] && (
                  <input
                    type="text"
                    value={typeof value === "string" ? value : ""}
                    onChange={(e) => onChange(field.name, e.target.value)}
                    placeholder="Enter custom value..."
                    disabled={disabled}
                    autoFocus
                    className="w-full px-3 py-1.5 rounded-[var(--radius-sm)] text-xs bg-[var(--bg-input)] border border-[var(--border-default)] focus:border-[var(--border-focus)] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] outline-none transition-colors"
                  />
                )}
              </div>
            )}

            {field.type === "multi_select" && (
              <div className="flex flex-wrap gap-1.5">
                {field.options.map((option) => {
                  const selectedList = Array.isArray(value) ? value : [];
                  const selected = selectedList.includes(option);
                  return (
                    <button
                      key={option}
                      type="button"
                      disabled={disabled}
                      onClick={() => {
                        const next = selected
                          ? selectedList.filter((item) => item !== option)
                          : [...selectedList, option];
                        onChange(field.name, next);
                      }}
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-[var(--radius-sm)] text-xs border transition-colors cursor-pointer disabled:opacity-50 ${
                        selected
                          ? "bg-indigo-500/12 border-indigo-500/45 text-indigo-700 dark:text-indigo-300 font-medium"
                          : "bg-[var(--bg-card)] border-[var(--border-default)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <span
                        className={`w-3.5 h-3.5 rounded-[3px] border flex items-center justify-center shrink-0 ${
                          selected
                            ? "bg-indigo-600 border-indigo-600 text-white"
                            : "border-[var(--border-strong)]"
                        }`}
                      >
                        {selected && <Check className="w-2.5 h-2.5" />}
                      </span>
                      <span>{option}</span>
                    </button>
                  );
                })}
              </div>
            )}

            {err && <p className="text-[11px] text-red-600 dark:text-red-400">{err}</p>}
          </div>
        );
      })}
    </div>
  );
}

interface DynamicInputFormProps {
  fields: readonly PipelineInputField[];
  submitLabel?: string;
  submitting?: boolean;
  onSubmit: (values: Record<string, unknown>) => Promise<void> | void;
}

export function DynamicInputForm({
  fields,
  submitLabel = "Submit Response",
  submitting = false,
  onSubmit,
}: DynamicInputFormProps) {
  const fieldsKey = JSON.stringify(fields);
  const [draft, setDraft] = useState<DynamicFormDraft>(() => createInitialFormDraft(fields));
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    setDraft(createInitialFormDraft(fields));
    setErrors({});
  }, [fieldsKey]);

  const handleFieldChange = (name: string, value: string | string[] | boolean) => {
    setDraft((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => {
      if (!prev[name]) return prev;
      const next = { ...prev };
      delete next[name];
      return next;
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    const result = validateFormDraft(fields, draft);
    if (!result.valid) {
      setErrors(result.errors);
      return;
    }
    setErrors({});
    void onSubmit(result.values);
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <DynamicInputFields
        fields={fields}
        draft={draft}
        errors={errors}
        disabled={submitting}
        onChange={handleFieldChange}
      />
      <div className="flex items-center justify-end">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-[var(--radius-sm)] text-xs font-medium bg-indigo-600 text-white hover:bg-indigo-700 disabled:opacity-45 transition-colors cursor-pointer"
        >
          {submitting ? (
            <Loader2 className="w-3.5 h-3.5 animate-spin" />
          ) : (
            <Send className="w-3.5 h-3.5" />
          )}
          <span>{submitLabel}</span>
        </button>
      </div>
    </form>
  );
}
