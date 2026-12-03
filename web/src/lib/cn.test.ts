import { describe, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { cn, FONT_SIZES, SPACINGS } from "./cn";

const tokens = readFileSync(join(import.meta.dir, "../styles/tokens.css"), "utf8");
const themeNames = (prefix: string) => [
  ...new Set(
    [...tokens.matchAll(new RegExp(`--${prefix}-([a-z]+(?:-[a-z]+)*):`, "g"))].map((m) => m[1]),
  ),
];

/** Order-insensitive, since the Tailwind Prettier plugin sorts class strings. */
const classes = (value: string) => value.split(" ").toSorted();

describe("cn", () => {
  test("registers every font size and spacing token from tokens.css", () => {
    expect(FONT_SIZES.toSorted()).toEqual(themeNames("text").toSorted());
    expect(SPACINGS.toSorted()).toEqual(themeNames("spacing").toSorted());
  });

  test("keeps a font size next to a text color", () => {
    expect(classes(cn("bg-accent text-on-accent", "text-body"))).toEqual(
      classes("bg-accent text-on-accent text-body"),
    );
    expect(classes(cn("text-caption", "text-accent-text"))).toEqual(
      classes("text-caption text-accent-text"),
    );
  });

  test("lets a later token of the same kind win", () => {
    expect(classes(cn("text-body text-fg", "text-small"))).toEqual(classes("text-fg text-small"));
    expect(classes(cn("text-body text-fg", "text-danger-text"))).toEqual(
      classes("text-body text-danger-text"),
    );
    expect(classes(cn("h-control px-3", "h-control-sm"))).toEqual(classes("px-3 h-control-sm"));
  });
});
