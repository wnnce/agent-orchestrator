import { describe, expect, test } from "bun:test";
import { subjectProblem } from "../scripts/check-commit-message.ts";

describe("commit message convention", () => {
  test("accepts a label and a title, with or without the pull request number", () => {
    expect(
      subjectProblem("feat: serve project hooks at /hooks/:projectId/:hookId"),
    ).toBeUndefined();
    expect(subjectProblem("refactor: split session execution (#26)")).toBeUndefined();
  });

  test("rejects a missing or unknown label, a missing space, and a trailing period", () => {
    expect(subjectProblem("Add project hooks")).toContain("<label>: <title>");
    expect(subjectProblem("feature: add project hooks")).toContain("<label>: <title>");
    expect(subjectProblem("feat:add project hooks")).toContain("<label>: <title>");
    expect(subjectProblem("feat: ")).toContain("<label>: <title>");
    expect(subjectProblem("Merge pull request #3 from owner/branch")).toContain("<label>: <title>");
    expect(subjectProblem("fix: run each due job once.")).toContain("period");
  });
});
