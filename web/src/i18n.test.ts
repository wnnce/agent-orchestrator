/**
 * i18n guardrails:
 * 1. Dictionary parity & placeholder consistency between `en` and `zh`.
 * 2. Runtime locale persistence & interpolation behavior.
 * 3. TypeScript AST scan enforcing that no visible static UI text is hardcoded outside `lib/i18n/`.
 *    Use `/* i18n-ignore *\/` or `// i18n-ignore` only for genuinely non-translatable literals
 *    (such as brand names or protocol tokens).
 */
import { GlobalRegistrator } from "@happy-dom/global-registrator";
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import path from "node:path";
import ts from "typescript";
import { getLocale, LOCALE_KEY, reloadLocale, setLocale, t, tFor } from "./lib/i18n";
import { en, type MessageKey } from "./lib/i18n/en";
import { zh } from "./lib/i18n/zh";

const SRC = import.meta.dir;
const HAS_LETTER = /\p{L}/u;

const VISIBLE_JSX_PROPS = new Set([
  "title",
  "label",
  "description",
  "placeholder",
  "aria-label",
  "alt",
  "confirmLabel",
  "cancelLabel",
  "emptyTitle",
  "emptyDescription",
  "hint",
  "error",
  "tooltip",
  "content",
  "meta",
  "heading",
  "subheading",
]);

const VISIBLE_OBJECT_PROPS = new Set([
  "label",
  "title",
  "description",
  "confirmLabel",
  "cancelLabel",
  "placeholder",
  "emptyTitle",
  "emptyDescription",
]);

const MESSAGE_KEY_OBJECT_PROPS = new Set(["errorTitle", "successMessage"]);

const VISIBLE_PARAM_DEFAULTS = new Set([
  "label",
  "title",
  "description",
  "placeholder",
  "emptyText",
  "emptyTitle",
  "emptyDescription",
  "confirmLabel",
  "cancelLabel",
]);

const TOAST_METHODS = new Set(["info", "success", "error", "warning", "message", "loading"]);

function hasIgnoreComment(sourceFile: ts.SourceFile, node: ts.Node): boolean {
  const fullText = sourceFile.getFullText();
  const checkNode = (n: ts.Node | undefined): boolean => {
    if (!n) return false;
    const leading = ts.getLeadingCommentRanges(fullText, n.getFullStart()) ?? [];
    const trailing = ts.getTrailingCommentRanges(fullText, n.getEnd()) ?? [];
    for (const r of [...leading, ...trailing]) {
      if (fullText.slice(r.pos, r.end).includes("i18n-ignore")) return true;
    }
    // Also check same line after node end (e.g. `foo="Bar" /* i18n-ignore */` or `// i18n-ignore`)
    const { line } = sourceFile.getLineAndCharacterOfPosition(n.getStart(sourceFile));
    const lineStart = sourceFile.getPositionOfLineAndCharacter(line, 0);
    const nextLineStart =
      line + 1 < sourceFile.getLineStarts().length
        ? sourceFile.getPositionOfLineAndCharacter(line + 1, 0)
        : fullText.length;
    if (fullText.slice(lineStart, nextLineStart).includes("i18n-ignore")) return true;
    return false;
  };
  return checkNode(node) || checkNode(node.parent);
}

function lineOf(sourceFile: ts.SourceFile, node: ts.Node): number {
  return sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;
}

/**
 * Extracts hardcoded human-readable string literals from an expression that is known to render
 * user-visible text. Ignores dynamic identifiers, `t(...)` / `tFor(...)` calls, and pure symbols.
 */
function extractVisibleLiterals(
  sourceFile: ts.SourceFile,
  expr: ts.Expression,
): { node: ts.Node; text: string }[] {
  if (hasIgnoreComment(sourceFile, expr)) return [];

  if (
    ts.isParenthesizedExpression(expr) ||
    ts.isAsExpression(expr) ||
    ts.isSatisfiesExpression(expr)
  ) {
    return extractVisibleLiterals(sourceFile, expr.expression);
  }

  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    return HAS_LETTER.test(expr.text) ? [{ node: expr, text: expr.text }] : [];
  }

  if (ts.isTemplateExpression(expr)) {
    const parts = [expr.head.text, ...expr.templateSpans.map((s) => s.literal.text)];
    if (parts.some((p) => HAS_LETTER.test(p))) {
      return [{ node: expr, text: expr.getText(sourceFile) }];
    }
    return [];
  }

  if (ts.isConditionalExpression(expr)) {
    return [
      ...extractVisibleLiterals(sourceFile, expr.whenTrue),
      ...extractVisibleLiterals(sourceFile, expr.whenFalse),
    ];
  }

  if (ts.isBinaryExpression(expr)) {
    const op = expr.operatorToken.kind;
    if (
      op === ts.SyntaxKind.QuestionQuestionToken ||
      op === ts.SyntaxKind.BarBarToken ||
      op === ts.SyntaxKind.PlusToken
    ) {
      return [
        ...extractVisibleLiterals(sourceFile, expr.left),
        ...extractVisibleLiterals(sourceFile, expr.right),
      ];
    }
    if (op === ts.SyntaxKind.AmpersandAmpersandToken) {
      return extractVisibleLiterals(sourceFile, expr.right);
    }
  }

  return [];
}

function getPropertyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name) || ts.isStringLiteral(name)) return name.text;
  return null;
}

export function findHardcodedText(file: string, source: string): string[] {
  const kind = file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, kind);
  const violations: string[] = [];

  const report = (node: ts.Node, kindLabel: string, snippet: string) => {
    violations.push(`${file}:${lineOf(sf, node)} ${kindLabel}: ${snippet}`);
  };

  function visit(node: ts.Node) {
    // 1. Direct JSX text: <Button>Save</Button>
    if (ts.isJsxText(node) && !node.containsOnlyTriviaWhiteSpaces) {
      const trimmed = node.text.trim();
      if (HAS_LETTER.test(trimmed) && !hasIgnoreComment(sf, node)) {
        report(node, "hardcoded JSX text", JSON.stringify(trimmed));
      }
      return;
    }

    // 2. JSX expression child: <span>{"Save"}</span> or <span>{ok ? "Done" : "Failed"}</span>
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      if (!hasIgnoreComment(sf, node)) {
        for (const hit of extractVisibleLiterals(sf, node.expression)) {
          report(hit.node, "hardcoded JSX expression text", JSON.stringify(hit.text));
        }
      }
      ts.forEachChild(node, visit);
      return;
    }

    // 3. Visible JSX attributes: placeholder="Search...", title={"Runs"}, items={[["Status", v]]}
    if (ts.isJsxAttribute(node)) {
      const attrName = node.name.getText(sf);
      if (VISIBLE_JSX_PROPS.has(attrName) && node.initializer && !hasIgnoreComment(sf, node)) {
        if (ts.isStringLiteral(node.initializer)) {
          if (HAS_LETTER.test(node.initializer.text)) {
            report(
              node.initializer,
              `hardcoded JSX prop "${attrName}"`,
              JSON.stringify(node.initializer.text),
            );
          }
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          for (const hit of extractVisibleLiterals(sf, node.initializer.expression)) {
            report(hit.node, `hardcoded JSX prop "${attrName}"`, JSON.stringify(hit.text));
          }
        }
      }

      // KeyValue tuple labels: <KeyValue items={[["Created", ...], ["Status", ...]]} />
      if (
        attrName === "items" &&
        node.initializer &&
        ts.isJsxExpression(node.initializer) &&
        node.initializer.expression &&
        ts.isArrayLiteralExpression(node.initializer.expression) &&
        !hasIgnoreComment(sf, node)
      ) {
        const tag =
          ts.isJsxAttributes(node.parent) &&
          (ts.isJsxOpeningElement(node.parent.parent) ||
            ts.isJsxSelfClosingElement(node.parent.parent))
            ? node.parent.parent.tagName.getText(sf)
            : "";
        if (tag === "KeyValue") {
          for (const elem of node.initializer.expression.elements) {
            if (ts.isArrayLiteralExpression(elem) && elem.elements[0]) {
              for (const hit of extractVisibleLiterals(sf, elem.elements[0])) {
                report(hit.node, "hardcoded KeyValue label", JSON.stringify(hit.text));
              }
            }
          }
        }
      }

      ts.forEachChild(node, visit);
      return;
    }

    // 4. Visible object literal properties: { label: "All" }, confirm({ title: "Delete?" })
    if (ts.isPropertyAssignment(node)) {
      const propName = getPropertyName(node.name);
      if (propName && VISIBLE_OBJECT_PROPS.has(propName) && !hasIgnoreComment(sf, node)) {
        for (const hit of extractVisibleLiterals(sf, node.initializer)) {
          report(hit.node, `hardcoded "${propName}" property`, JSON.stringify(hit.text));
        }
      } else if (
        propName &&
        MESSAGE_KEY_OBJECT_PROPS.has(propName) &&
        !hasIgnoreComment(sf, node)
      ) {
        for (const hit of extractVisibleLiterals(sf, node.initializer)) {
          if (!(hit.text in en)) {
            report(hit.node, `non-i18n "${propName}" property`, JSON.stringify(hit.text));
          }
        }
      }
    }

    // 4b. Default prop values in destructured component parameters: ({ label = "Copy" })
    if (
      ts.isBindingElement(node) &&
      node.initializer &&
      ts.isIdentifier(node.name) &&
      VISIBLE_PARAM_DEFAULTS.has(node.name.text) &&
      !hasIgnoreComment(sf, node)
    ) {
      for (const hit of extractVisibleLiterals(sf, node.initializer)) {
        report(hit.node, `hardcoded default prop "${node.name.text}"`, JSON.stringify(hit.text));
      }
    }

    // 5. Direct toast.*("...") calls
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ts.isIdentifier(node.expression.expression) &&
      node.expression.expression.text === "toast" &&
      TOAST_METHODS.has(node.expression.name.text) &&
      !hasIgnoreComment(sf, node)
    ) {
      const firstArg = node.arguments[0];
      if (firstArg) {
        for (const hit of extractVisibleLiterals(sf, firstArg)) {
          report(hit.node, "hardcoded toast message", JSON.stringify(hit.text));
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return violations;
}

function placeholders(template: string): string[] {
  return [...new Set(Array.from(template.matchAll(/\{(\w+)\}/g), (m) => m[1]!))].sort();
}

describe("i18n dictionaries", () => {
  test("en and zh have identical keys, non-empty values, and matching placeholders", () => {
    const enKeys = Object.keys(en).sort();
    const zhKeys = Object.keys(zh).sort();
    expect(zhKeys).toEqual(enKeys);

    const mismatches: string[] = [];
    for (const key of enKeys as MessageKey[]) {
      if (!en[key].trim()) mismatches.push(`en.${key} is empty`);
      if (!zh[key].trim()) mismatches.push(`zh.${key} is empty`);
      const enVars = placeholders(en[key]);
      const zhVars = placeholders(zh[key]);
      if (enVars.join(",") !== zhVars.join(",")) {
        mismatches.push(
          `${key}: en placeholders [${enVars.join(", ")}] !== zh placeholders [${zhVars.join(", ")}]`,
        );
      }
    }
    expect(mismatches).toEqual([]);
  });

  test("every translation key in en.ts is used in web/src", async () => {
    const allSources: string[] = [];
    for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(SRC)) {
      if (file.endsWith(".test.ts") || file.endsWith(".gen.ts")) continue;
      if (file.startsWith("lib/i18n/")) continue;
      allSources.push(await Bun.file(path.join(SRC, file)).text());
    }
    const combined = allSources.join("\n");
    const unused = (Object.keys(en) as MessageKey[]).filter(
      (key) => !combined.includes(`"${key}"`) && !combined.includes(`'${key}'`),
    );
    expect(unused).toEqual([]);
  });
});

describe("i18n runtime & persistence", () => {
  beforeEach(() => {
    GlobalRegistrator.register();
    localStorage.clear();
    reloadLocale();
  });

  afterEach(async () => {
    localStorage.clear();
    setLocale("en");
    await GlobalRegistrator.unregister();
  });

  test("persists locale changes to localStorage and restores on reload", () => {
    setLocale("zh");
    expect(getLocale()).toBe("zh");
    expect(localStorage.getItem(`ao:${LOCALE_KEY}`)).toBe('"zh"');
    expect(document.documentElement.lang).toBe("zh");
    expect(t("settings.title")).toBe(zh["settings.title"]);

    expect(reloadLocale()).toBe("zh");
    expect(t("settings.title")).toBe(zh["settings.title"]);
  });

  test("interpolates named parameters", () => {
    expect(tFor("en", "time.minutesAgo", { count: 5 })).toBe("5m ago");
    expect(tFor("zh", "time.minutesAgo", { count: 5 })).toBe("5 分钟前");
  });
});

describe("no hardcoded visible UI text", () => {
  test("AST scanner catches hardcoded copy and ignores valid patterns", () => {
    expect(findHardcodedText("a.tsx", "<Button>Save</Button>")).toHaveLength(1);
    expect(findHardcodedText("a.tsx", "<span>保存</span>")).toHaveLength(1);
    expect(findHardcodedText("a.tsx", '<span>{ok ? "Done" : "Failed"}</span>')).toHaveLength(2);
    expect(findHardcodedText("a.tsx", '<Input placeholder="Search..." />')).toHaveLength(1);
    expect(findHardcodedText("a.tsx", '<IconButton label="Close" />')).toHaveLength(1);
    expect(
      findHardcodedText("a.tsx", '<EmptyState title="Empty" description="None" />'),
    ).toHaveLength(2);
    expect(findHardcodedText("a.tsx", 'const x = [{ value: "all", label: "All" }];')).toHaveLength(
      1,
    );
    expect(
      findHardcodedText("a.tsx", 'confirm({ title: "Delete?", confirmLabel: "Delete" });'),
    ).toHaveLength(2);
    expect(findHardcodedText("a.tsx", 'toast.success("Copied!");')).toHaveLength(1);
    expect(findHardcodedText("a.tsx", '<KeyValue items={[["Status", s]]} />')).toHaveLength(1);
    expect(
      findHardcodedText("a.tsx", 'function Foo({ label = "Copy" }) { return null; }'),
    ).toHaveLength(1);
    expect(findHardcodedText("a.ts", 'const m = { errorTitle: "Raw error" };')).toHaveLength(1);
    expect(findHardcodedText("a.ts", 'const m = { errorTitle: "query.loadFailed" };')).toHaveLength(
      0,
    );

    // Valid i18n usages & non-visible literals
    expect(findHardcodedText("a.tsx", '<Button>{t("common.save")}</Button>')).toHaveLength(0);
    expect(findHardcodedText("a.tsx", '<Input placeholder={t("common.search")} />')).toHaveLength(
      0,
    );
    expect(findHardcodedText("a.tsx", "<span>·</span><span>99+</span>")).toHaveLength(0);
    expect(
      findHardcodedText("a.tsx", '<div className="flex gap-2" data-id="abc" variant="ghost" />'),
    ).toHaveLength(0);
    expect(findHardcodedText("a.tsx", "<Markdown content={body} />")).toHaveLength(0);
    expect(
      findHardcodedText("a.tsx", '<Tooltip content="Agent Orchestrator" /* i18n-ignore */ />'),
    ).toHaveLength(0);
    expect(findHardcodedText("a.tsx", "<span>JSON</span> // i18n-ignore")).toHaveLength(0);
  });

  test("all frontend source files use i18n for visible text", async () => {
    const found: string[] = [];
    for await (const file of new Bun.Glob("**/*.{ts,tsx}").scan(SRC)) {
      if (file.endsWith(".test.ts") || file.endsWith(".gen.ts")) continue;
      if (file.startsWith("lib/i18n/")) continue;
      if (file === "conventions.test.ts") continue;
      const source = await Bun.file(path.join(SRC, file)).text();
      found.push(...findHardcodedText(file, source));
    }
    expect(found).toEqual([]);
  });
});
