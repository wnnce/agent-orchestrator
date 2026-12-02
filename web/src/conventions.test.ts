/**
 * The few source rules that keep the design system whole: font sizes and colors come from the
 * tokens, and only `ui/` builds overlays. Everything else is a convention (see Design 22).
 */
import { describe, expect, test } from "bun:test";
import path from "node:path";

const SRC = import.meta.dir;

interface Rule {
  name: string;
  pattern: RegExp;
  /** Source paths, relative to src/, where the pattern is allowed. */
  allowedIn?: string[];
}

export const RULES: Rule[] = [
  { name: "arbitrary font size", pattern: /\btext-\[\d*\.?\d+(px|rem|em)\]/ },
  {
    name: "arbitrary color",
    pattern:
      /\b(bg|text|border|ring|fill|stroke|from|to|via|outline|divide|decoration|shadow)-\[(#|rgb|hsl|oklch|var\()/,
    allowedIn: ["styles/"],
  },
  { name: "hand-made overlay", pattern: /\bfixed inset-0\b/, allowedIn: ["ui/"] },
];

export function violations(file: string, source: string): string[] {
  const found: string[] = [];
  for (const rule of RULES) {
    if (rule.allowedIn?.some((dir) => file.startsWith(dir))) continue;
    source.split("\n").forEach((line, index) => {
      if (rule.pattern.test(line)) found.push(`${file}:${index + 1} ${rule.name}: ${line.trim()}`);
    });
  }
  return found;
}

describe("source conventions", () => {
  test("every rule catches what it is for", () => {
    expect(violations("features/x.tsx", '<p className="text-[11px]" />')).toHaveLength(1);
    expect(violations("features/x.tsx", '<p className="bg-[#fff]" />')).toHaveLength(1);
    expect(violations("features/x.tsx", '<p className="text-[var(--x)]" />')).toHaveLength(1);
    expect(violations("features/x.tsx", '<div className="fixed inset-0" />')).toHaveLength(1);
    expect(violations("ui/Dialog.tsx", '<div className="fixed inset-0" />')).toHaveLength(0);
    expect(
      violations("features/x.tsx", '<div className="max-w-[60ch] grid-cols-[auto_1fr]" />'),
    ).toHaveLength(0);
  });

  test("the source follows them", async () => {
    const found: string[] = [];
    for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(SRC)) {
      if (file.endsWith(".test.ts") || file.endsWith(".gen.ts")) continue;
      found.push(...violations(file, await Bun.file(path.join(SRC, file)).text()));
    }
    expect(found).toEqual([]);
  });
});
