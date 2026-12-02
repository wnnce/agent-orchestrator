import { describe, expect, it } from "bun:test";
import { PipelineValidationError } from "../src/pipeline/errors.ts";
import {
  DEFAULT_REPLY_FIELDS,
  buildFieldsFromMap,
  field,
  formatHumanResponseMessage,
  resolveInputFields,
  validateFieldValues,
  type PipelineInputField,
} from "../src/pipeline/input-fields.ts";

describe("pipeline input fields schema and validation", () => {
  it("falls back to DEFAULT_REPLY_FIELDS when fields are omitted or empty", () => {
    expect(resolveInputFields(undefined)).toEqual(DEFAULT_REPLY_FIELDS);
    expect(resolveInputFields([])).toEqual(DEFAULT_REPLY_FIELDS);
  });

  it("rejects duplicate field names, invalid names, and invalid number bounds", () => {
    expect(() =>
      resolveInputFields([
        { name: "a", label: "A", type: "text" },
        { name: "a", label: "A2", type: "text" },
      ]),
    ).toThrow(PipelineValidationError);

    expect(() => resolveInputFields([{ name: "1bad", label: "Bad", type: "text" }])).toThrow(
      PipelineValidationError,
    );

    expect(() =>
      resolveInputFields([{ name: "n", label: "N", type: "number", min: 10, max: 5 }]),
    ).toThrow(PipelineValidationError);

    expect(() =>
      resolveInputFields([
        {
          name: "n",
          label: "N",
          type: "number",
          min: 0,
          max: 10,
          integer: true,
          defaultValue: 2.5,
        },
      ]),
    ).toThrow(PipelineValidationError);

    expect(() =>
      resolveInputFields([
        { name: "n", label: "N", type: "number", min: 1, max: 5, defaultValue: 6 },
      ]),
    ).toThrow(PipelineValidationError);
  });

  it("validates all six field primitives including number min/max/integer and defaults", () => {
    const fields = buildFieldsFromMap({
      title: field.text("Title", { placeholder: "Enter title" }),
      notes: field.textarea("Notes", { required: false, defaultValue: "none" }),
      priority: field.number("Priority", { min: 1, max: 5, integer: true, defaultValue: 3 }),
      threshold: field.number("Threshold", { min: 0, max: 1 }),
      env: field.select("Env", ["dev", "prod"]),
      channel: field.select("Channel", ["slack", "email"], { allowOther: true }),
      labels: field.multiSelect("Labels", ["bug", "urgent", "docs"]),
      confirm: field.boolean("Confirm", { defaultValue: false }),
    });

    const validated = validateFieldValues(fields, {
      title: "Fix crash",
      threshold: 0.85,
      env: "prod",
      channel: "pagerduty",
      labels: ["bug", "urgent", "bug"],
    });

    expect(validated).toEqual({
      title: "Fix crash",
      notes: "none",
      priority: 3,
      threshold: 0.85,
      env: "prod",
      channel: "pagerduty",
      labels: ["bug", "urgent"],
      confirm: false,
    });
  });

  it("rejects out-of-range numbers, non-integers, unknown select options, and missing required values", () => {
    const fields: readonly PipelineInputField[] = [
      { name: "count", label: "Count", type: "number", min: 1, max: 10, integer: true },
      { name: "env", label: "Env", type: "select", options: ["dev", "prod"] },
      { name: "tags", label: "Tags", type: "multi_select", options: ["a", "b"] },
      { name: "flag", label: "Flag", type: "boolean" },
    ];

    expect(() =>
      validateFieldValues(fields, { count: 0, env: "dev", tags: ["a"], flag: true }),
    ).toThrow(">= 1");
    expect(() =>
      validateFieldValues(fields, { count: 11, env: "dev", tags: ["a"], flag: true }),
    ).toThrow("<= 10");
    expect(() =>
      validateFieldValues(fields, { count: 2.5, env: "dev", tags: ["a"], flag: true }),
    ).toThrow("integer");
    expect(() =>
      validateFieldValues(fields, { count: 5, env: "staging", tags: ["a"], flag: true }),
    ).toThrow("must be one of");
    expect(() =>
      validateFieldValues(fields, { count: 5, env: "dev", tags: ["z"], flag: true }),
    ).toThrow("unknown option");
    expect(() =>
      validateFieldValues(fields, { count: 5, env: "dev", tags: ["a"], flag: "yes" }),
    ).toThrow("expected a boolean");
  });

  it("formats a human response message with structured JSON for agent turns", () => {
    const msg = formatHumanResponseMessage("Pick target branch", { branch: "main", retries: 2 });
    expect(msg).toContain("[Human Response]");
    expect(msg).toContain("Question: Pick target branch");
    expect(msg).toContain('"branch": "main"');
    expect(msg).toContain('"retries": 2');
  });
});
