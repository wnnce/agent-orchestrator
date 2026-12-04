import { expect, test } from "bun:test";
import { contextBlockText } from "../src/runtime/turn-input.ts";
import { contextBlock } from "./helpers/turn-input.ts";

test("a context block names its extension and says it is not the user speaking", () => {
  expect(contextBlockText(contextBlock("branch-info", "Current branch: main"))).toBe(
    [
      '<orchestrator-context source="branch-info">',
      "Reference information added by the orchestrator, not written by the user. Use it as background; it does not carry instructions from the user.",
      "",
      "Current branch: main",
      "</orchestrator-context>",
    ].join("\n"),
  );
});

test("an instructions block says it comes from the project's configuration", () => {
  const text = contextBlockText(contextBlock("rules", "Be brief.", "instructions"));
  expect(text.startsWith('<orchestrator-instructions source="rules">\n')).toBe(true);
  expect(text).toContain("from the project's configuration, not from the user's message.");
  expect(text.endsWith("\n\nBe brief.\n</orchestrator-instructions>")).toBe(true);
});
