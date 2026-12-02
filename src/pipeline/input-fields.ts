import { z } from "zod";
import { PipelineValidationError } from "./errors.ts";

const FIELD_NAME_RE = /^[a-zA-Z_][a-zA-Z0-9_]{0,63}$/;
const nonEmptyText = z.string().trim().min(1);

const baseFieldSchema = z.object({
  name: z
    .string()
    .regex(FIELD_NAME_RE, "field name must start with a letter or _ and contain only [a-zA-Z0-9_]"),
  label: nonEmptyText,
  description: z.string().trim().min(1).optional(),
  required: z.boolean().optional(),
});

const selectFieldSchema = baseFieldSchema.extend({
  type: z.literal("select"),
  options: z.array(nonEmptyText).min(1),
  allowOther: z.boolean().optional(),
  defaultValue: z.string().optional(),
});

const multiSelectFieldSchema = baseFieldSchema.extend({
  type: z.literal("multi_select"),
  options: z.array(nonEmptyText).min(1),
  defaultValue: z.array(nonEmptyText).optional(),
});

const textFieldSchema = baseFieldSchema.extend({
  type: z.literal("text"),
  placeholder: z.string().optional(),
  defaultValue: z.string().optional(),
});

const textareaFieldSchema = baseFieldSchema.extend({
  type: z.literal("textarea"),
  placeholder: z.string().optional(),
  defaultValue: z.string().optional(),
});

const numberFieldSchema = baseFieldSchema
  .extend({
    type: z.literal("number"),
    min: z.number().finite().optional(),
    max: z.number().finite().optional(),
    integer: z.boolean().optional(),
    placeholder: z.string().optional(),
    defaultValue: z.number().finite().optional(),
  })
  .superRefine((fieldSpec, ctx) => {
    if (
      fieldSpec.min !== undefined &&
      fieldSpec.max !== undefined &&
      fieldSpec.min > fieldSpec.max
    ) {
      ctx.addIssue({
        code: "custom",
        path: ["min"],
        message: "min must be less than or equal to max",
      });
    }
    if (fieldSpec.defaultValue !== undefined) {
      if (fieldSpec.integer && !Number.isInteger(fieldSpec.defaultValue)) {
        ctx.addIssue({
          code: "custom",
          path: ["defaultValue"],
          message: "defaultValue must be an integer",
        });
      }
      if (fieldSpec.min !== undefined && fieldSpec.defaultValue < fieldSpec.min) {
        ctx.addIssue({
          code: "custom",
          path: ["defaultValue"],
          message: `defaultValue must be >= ${fieldSpec.min}`,
        });
      }
      if (fieldSpec.max !== undefined && fieldSpec.defaultValue > fieldSpec.max) {
        ctx.addIssue({
          code: "custom",
          path: ["defaultValue"],
          message: `defaultValue must be <= ${fieldSpec.max}`,
        });
      }
    }
  });

const booleanFieldSchema = baseFieldSchema.extend({
  type: z.literal("boolean"),
  defaultValue: z.boolean().optional(),
});

export const pipelineInputFieldSchema = z.discriminatedUnion("type", [
  selectFieldSchema,
  multiSelectFieldSchema,
  textFieldSchema,
  textareaFieldSchema,
  numberFieldSchema,
  booleanFieldSchema,
]);

export const pipelineInputFieldsSchema = z
  .array(pipelineInputFieldSchema)
  .min(1)
  .max(20)
  .superRefine((fields, ctx) => {
    const seen = new Set<string>();
    for (let i = 0; i < fields.length; i += 1) {
      const f = fields[i]!;
      if (seen.has(f.name)) {
        ctx.addIssue({
          code: "custom",
          path: [i, "name"],
          message: `duplicate field name "${f.name}"`,
        });
      }
      seen.add(f.name);
    }
  });

export type PipelineInputField = z.infer<typeof pipelineInputFieldSchema>;

/** Fallback single-field form when an agent or system asks a free-form question. */
export const DEFAULT_REPLY_FIELDS: readonly PipelineInputField[] = [
  {
    name: "reply",
    label: "Reply",
    type: "textarea",
    required: true,
    placeholder: "Enter your response or guidance...",
  },
];

export function resolveInputFields(
  fields: readonly PipelineInputField[] | undefined,
): readonly PipelineInputField[] {
  if (!fields || fields.length === 0) return DEFAULT_REPLY_FIELDS;
  const parsed = pipelineInputFieldsSchema.safeParse(fields);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".") || "fields"}: ${issue.message}`)
      .join("; ");
    throw new PipelineValidationError(`Invalid input fields: ${details}`);
  }
  return parsed.data;
}

/** Validates human-submitted JSON values against a declared field list. */
export function validateFieldValues(
  fields: readonly PipelineInputField[],
  raw: unknown,
): Record<string, unknown> {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new PipelineValidationError("Response values must be a JSON object");
  }
  const input = raw as Record<string, unknown>;
  const result: Record<string, unknown> = {};
  const errors: string[] = [];

  for (const spec of fields) {
    const required = spec.required ?? true;
    const rawValue = input[spec.name] === undefined ? spec.defaultValue : input[spec.name];

    if (rawValue === undefined || rawValue === null) {
      if (required) errors.push(`${spec.name}: required`);
      continue;
    }

    switch (spec.type) {
      case "text":
      case "textarea": {
        if (typeof rawValue !== "string") {
          errors.push(`${spec.name}: expected a string`);
          continue;
        }
        const trimmed = rawValue.trim();
        if (trimmed.length === 0) {
          if (required) errors.push(`${spec.name}: required`);
          continue;
        }
        result[spec.name] = rawValue;
        break;
      }
      case "select": {
        if (typeof rawValue !== "string") {
          errors.push(`${spec.name}: expected a string`);
          continue;
        }
        const trimmed = rawValue.trim();
        if (trimmed.length === 0) {
          if (required) errors.push(`${spec.name}: required`);
          continue;
        }
        if (!spec.allowOther && !spec.options.includes(trimmed)) {
          errors.push(`${spec.name}: must be one of [${spec.options.join(", ")}]`);
          continue;
        }
        result[spec.name] = trimmed;
        break;
      }
      case "multi_select": {
        if (!Array.isArray(rawValue) || !rawValue.every((item) => typeof item === "string")) {
          errors.push(`${spec.name}: expected an array of strings`);
          continue;
        }
        const cleaned = [...new Set(rawValue.map((item) => item.trim()).filter(Boolean))];
        if (cleaned.length === 0) {
          if (required) errors.push(`${spec.name}: select at least one option`);
          else result[spec.name] = [];
          continue;
        }
        const invalid = cleaned.filter((item) => !spec.options.includes(item));
        if (invalid.length > 0) {
          errors.push(`${spec.name}: unknown option(s) [${invalid.join(", ")}]`);
          continue;
        }
        result[spec.name] = cleaned;
        break;
      }
      case "number": {
        if (typeof rawValue !== "number" || !Number.isFinite(rawValue)) {
          errors.push(`${spec.name}: expected a finite number`);
          continue;
        }
        if (spec.integer && !Number.isInteger(rawValue)) {
          errors.push(`${spec.name}: must be an integer`);
          continue;
        }
        if (spec.min !== undefined && rawValue < spec.min) {
          errors.push(`${spec.name}: must be >= ${spec.min}`);
          continue;
        }
        if (spec.max !== undefined && rawValue > spec.max) {
          errors.push(`${spec.name}: must be <= ${spec.max}`);
          continue;
        }
        result[spec.name] = rawValue;
        break;
      }
      case "boolean": {
        if (typeof rawValue !== "boolean") {
          errors.push(`${spec.name}: expected a boolean`);
          continue;
        }
        result[spec.name] = rawValue;
        break;
      }
    }
  }

  if (errors.length > 0) {
    throw new PipelineValidationError(`Invalid response values: ${errors.join("; ")}`);
  }
  return result;
}

// =====================================================================
// Typed TS field builders for `ctx.ask(key, { fields: { ... } })`
// =====================================================================

export interface FieldBuilder<TValue, TRequired extends boolean = true> {
  readonly __value?: TValue;
  readonly __required?: TRequired;
  readonly toField: (name: string) => PipelineInputField;
}

export type FieldBuilderMap = Readonly<Record<string, FieldBuilder<unknown, boolean>>>;

export type InferFieldValues<TFields extends FieldBuilderMap> = {
  readonly [K in keyof TFields]: TFields[K] extends FieldBuilder<infer V, false>
    ? V | undefined
    : TFields[K] extends FieldBuilder<infer V, true>
      ? V
      : unknown;
};

type RequiredFlag<TOpts extends { readonly required?: boolean | undefined } | undefined> =
  TOpts extends { readonly required: false } ? false : true;

interface CommonFieldOptions {
  readonly description?: string | undefined;
  readonly required?: boolean | undefined;
}

function commonFields(opts?: CommonFieldOptions) {
  return {
    ...(opts?.description !== undefined ? { description: opts.description } : {}),
    ...(opts?.required !== undefined ? { required: opts.required } : {}),
  };
}

/** Strongly-typed field constructors for `ctx.ask` and `node.human`. */
export const field = {
  text<
    TOpts extends CommonFieldOptions & {
      readonly placeholder?: string | undefined;
      readonly defaultValue?: string | undefined;
    } = CommonFieldOptions,
  >(label: string, options?: TOpts): FieldBuilder<string, RequiredFlag<TOpts>> {
    return {
      toField: (name) => ({
        name,
        label,
        type: "text",
        ...commonFields(options),
        ...(options?.placeholder !== undefined ? { placeholder: options.placeholder } : {}),
        ...(options?.defaultValue !== undefined ? { defaultValue: options.defaultValue } : {}),
      }),
    };
  },

  textarea<
    TOpts extends CommonFieldOptions & {
      readonly placeholder?: string | undefined;
      readonly defaultValue?: string | undefined;
    } = CommonFieldOptions,
  >(label: string, options?: TOpts): FieldBuilder<string, RequiredFlag<TOpts>> {
    return {
      toField: (name) => ({
        name,
        label,
        type: "textarea",
        ...commonFields(options),
        ...(options?.placeholder !== undefined ? { placeholder: options.placeholder } : {}),
        ...(options?.defaultValue !== undefined ? { defaultValue: options.defaultValue } : {}),
      }),
    };
  },

  number<
    TOpts extends CommonFieldOptions & {
      readonly min?: number | undefined;
      readonly max?: number | undefined;
      readonly integer?: boolean | undefined;
      readonly placeholder?: string | undefined;
      readonly defaultValue?: number | undefined;
    } = CommonFieldOptions,
  >(label: string, options?: TOpts): FieldBuilder<number, RequiredFlag<TOpts>> {
    return {
      toField: (name) => ({
        name,
        label,
        type: "number",
        ...commonFields(options),
        ...(options?.min !== undefined ? { min: options.min } : {}),
        ...(options?.max !== undefined ? { max: options.max } : {}),
        ...(options?.integer !== undefined ? { integer: options.integer } : {}),
        ...(options?.placeholder !== undefined ? { placeholder: options.placeholder } : {}),
        ...(options?.defaultValue !== undefined ? { defaultValue: options.defaultValue } : {}),
      }),
    };
  },

  boolean<
    TOpts extends CommonFieldOptions & {
      readonly defaultValue?: boolean | undefined;
    } = CommonFieldOptions,
  >(label: string, options?: TOpts): FieldBuilder<boolean, RequiredFlag<TOpts>> {
    return {
      toField: (name) => ({
        name,
        label,
        type: "boolean",
        ...commonFields(options),
        ...(options?.defaultValue !== undefined ? { defaultValue: options.defaultValue } : {}),
      }),
    };
  },

  select<
    const TOptions extends readonly [string, ...string[]],
    TOpts extends CommonFieldOptions & {
      readonly allowOther?: boolean | undefined;
      readonly defaultValue?: string | undefined;
    } = CommonFieldOptions,
  >(
    label: string,
    options: TOptions,
    config?: TOpts,
  ): FieldBuilder<
    TOpts extends { readonly allowOther: true } ? string : TOptions[number],
    RequiredFlag<TOpts>
  > {
    return {
      toField: (name) => ({
        name,
        label,
        type: "select",
        options: [...options],
        ...commonFields(config),
        ...(config?.allowOther !== undefined ? { allowOther: config.allowOther } : {}),
        ...(config?.defaultValue !== undefined ? { defaultValue: config.defaultValue } : {}),
      }),
    };
  },

  multiSelect<
    const TOptions extends readonly [string, ...string[]],
    TOpts extends CommonFieldOptions & {
      readonly defaultValue?: readonly string[] | undefined;
    } = CommonFieldOptions,
  >(
    label: string,
    options: TOptions,
    config?: TOpts,
  ): FieldBuilder<readonly TOptions[number][], RequiredFlag<TOpts>> {
    return {
      toField: (name) => ({
        name,
        label,
        type: "multi_select",
        options: [...options],
        ...commonFields(config),
        ...(config?.defaultValue !== undefined ? { defaultValue: [...config.defaultValue] } : {}),
      }),
    };
  },
} as const;

export function buildFieldsFromMap(map: FieldBuilderMap): readonly PipelineInputField[] {
  const fields = Object.entries(map).map(([name, builder]) => builder.toField(name));
  return resolveInputFields(fields);
}

/** Formats a human form submission into a clear JSON message for an agent turn. */
export function formatHumanResponseMessage(
  question: string,
  values: Readonly<Record<string, unknown>>,
): string {
  return [
    "[Human Response]",
    `Question: ${question}`,
    "Response (JSON):",
    "```json",
    JSON.stringify(values, null, 2),
    "```",
    "Please continue completing this node and invoke the appropriate pipeline flow action when done.",
  ].join("\n");
}
