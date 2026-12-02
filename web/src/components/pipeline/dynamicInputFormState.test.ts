import { describe, expect, test } from "bun:test";
import type { PipelineInputField } from "../../types";
import { createInitialFormDraft, validateFormDraft } from "./dynamicInputFormState";

const ALL_FIELDS: readonly PipelineInputField[] = [
  { name: "title", label: "Title", type: "text", defaultValue: "Initial" },
  { name: "notes", label: "Notes", type: "textarea", required: false },
  {
    name: "priority",
    label: "Priority",
    type: "number",
    min: 1,
    max: 5,
    integer: true,
    defaultValue: 3,
  },
  { name: "ratio", label: "Ratio", type: "number", min: 0, max: 1, required: false },
  { name: "env", label: "Environment", type: "select", options: ["dev", "prod"] },
  {
    name: "channel",
    label: "Channel",
    type: "select",
    options: ["email", "slack"],
    allowOther: true,
  },
  { name: "tags", label: "Tags", type: "multi_select", options: ["a", "b", "c"] },
  { name: "notify", label: "Notify", type: "boolean", defaultValue: true },
];

describe("dynamicInputFormState", () => {
  test("initializes draft from field defaults", () => {
    expect(createInitialFormDraft(ALL_FIELDS)).toEqual({
      title: "Initial",
      notes: "",
      priority: "3",
      ratio: "",
      env: "",
      channel: "",
      tags: [],
      notify: true,
    });
  });

  test("validates all six field types and parses number values", () => {
    const draft = {
      ...createInitialFormDraft(ALL_FIELDS),
      title: "Release v2",
      priority: "4",
      ratio: "0.75",
      env: "prod",
      channel: "pagerduty",
      tags: ["a", "c"],
      notify: false,
    };

    const result = validateFormDraft(ALL_FIELDS, draft);
    expect(result.valid).toBe(true);
    expect(result.errors).toEqual({});
    expect(result.values).toEqual({
      title: "Release v2",
      priority: 4,
      ratio: 0.75,
      env: "prod",
      channel: "pagerduty",
      tags: ["a", "c"],
      notify: false,
    });
  });

  test("enforces required fields, number min/max/integer, and select options", () => {
    const draft = {
      ...createInitialFormDraft(ALL_FIELDS),
      title: "   ",
      priority: "2.5",
      ratio: "1.5",
      env: "staging",
      channel: "",
      tags: [],
    };

    const result = validateFormDraft(ALL_FIELDS, draft);
    expect(result.valid).toBe(false);
    expect(result.errors.title).toContain("required");
    expect(result.errors.priority).toContain("integer");
    expect(result.errors.ratio).toContain("<= 1");
    expect(result.errors.env).toContain("dev, prod");
    expect(result.errors.channel).toContain("select");
    expect(result.errors.tags).toContain("at least one");
  });

  test("rejects number below min", () => {
    const fields: readonly PipelineInputField[] = [
      { name: "count", label: "Count", type: "number", min: 10, max: 20 },
    ];
    const result = validateFormDraft(fields, { count: "5" });
    expect(result.valid).toBe(false);
    expect(result.errors.count).toContain(">= 10");
  });
});
