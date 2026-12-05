import { describe, expect, test } from "bun:test";
import type { MemoryTree } from "@/api/types";
import {
  allKeywords,
  buildMemoryListParams,
  categoryOfKeyword,
  filterTree,
  findSelectedNode,
  formatRate,
} from "./memoryModel";

const sampleTree: MemoryTree = {
  categories: [
    {
      name: "deploy",
      description: "Containers and proxies",
      memoryCount: 5,
      keywordCount: 2,
      aliases: ["ops"],
      keywords: [
        { name: "docker", description: "Docker builds", memoryCount: 3, aliases: ["container"] },
        { name: "nginx", description: null, memoryCount: 2, aliases: [] },
      ],
    },
    {
      name: "database",
      description: "PostgreSQL and migrations",
      memoryCount: 4,
      keywordCount: 1,
      aliases: [],
      keywords: [{ name: "postgres", description: null, memoryCount: 4, aliases: ["pg"] }],
    },
  ],
  memories: { active: 9, archived: 2 },
};

describe("memoryModel", () => {
  test("buildMemoryListParams maps tree selection and search cleanly", () => {
    expect(buildMemoryListParams({ kind: "all" }, "", 50)).toEqual({
      query: undefined,
      keyword: undefined,
      status: "active",
      limit: 50,
    });
    expect(buildMemoryListParams({ kind: "archived" }, "  ", 50)).toEqual({
      query: undefined,
      keyword: undefined,
      status: "archived",
      limit: 50,
    });
    expect(buildMemoryListParams({ kind: "category", name: "deploy" }, "bun cache", 100)).toEqual({
      query: "bun cache",
      keyword: "deploy",
      status: "active",
      limit: 100,
    });
    expect(
      buildMemoryListParams({ kind: "keyword", name: "docker", category: "deploy" }, "", 50),
    ).toEqual({
      query: undefined,
      keyword: "docker",
      status: "active",
      limit: 50,
    });
  });

  test("findSelectedNode resolves category and keyword metadata", () => {
    expect(findSelectedNode(sampleTree, { kind: "all" })).toBeUndefined();
    expect(findSelectedNode(sampleTree, { kind: "category", name: "deploy" })).toMatchObject({
      kind: "category",
      name: "deploy",
      category: null,
      keywordCount: 2,
      memoryCount: 5,
    });
    expect(
      findSelectedNode(sampleTree, { kind: "keyword", name: "postgres", category: "database" }),
    ).toMatchObject({
      kind: "keyword",
      name: "postgres",
      category: "database",
      aliases: ["pg"],
    });
  });

  test("filterTree matches category names, descriptions, keywords, and aliases", () => {
    expect(filterTree(sampleTree.categories, "")).toHaveLength(2);
    const byAlias = filterTree(sampleTree.categories, "pg");
    expect(byAlias).toHaveLength(1);
    expect(byAlias[0]?.category.name).toBe("database");
    expect(byAlias[0]?.keywords.map((k) => k.name)).toEqual(["postgres"]);

    const byCategory = filterTree(sampleTree.categories, "ops");
    expect(byCategory).toHaveLength(1);
    expect(byCategory[0]?.keywords).toHaveLength(2);
  });

  test("allKeywords, categoryOfKeyword, and formatRate behave as expected", () => {
    expect(allKeywords(sampleTree).map((k) => k.name)).toEqual(["docker", "nginx", "postgres"]);
    expect(categoryOfKeyword(sampleTree, "nginx")).toBe("deploy");
    expect(categoryOfKeyword(sampleTree, "missing")).toBeUndefined();
    expect(formatRate(null)).toBe("—");
    expect(formatRate(0.756)).toBe("76%");
  });
});
