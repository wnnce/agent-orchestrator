import type {
  MemoryCategoryEntry,
  MemoryKeywordEntry,
  MemoryStatus,
  MemoryTree,
} from "@/api/types";
import type { MemoryListParams } from "@/queries/memory";

/** What the left directory tree currently filters by. */
export type TreeSelection =
  | { readonly kind: "all" }
  | { readonly kind: "archived" }
  | { readonly kind: "category"; readonly name: string }
  | { readonly kind: "keyword"; readonly name: string; readonly category: string };

export interface SelectedNodeInfo {
  readonly kind: "category" | "keyword";
  readonly name: string;
  readonly category: string | null;
  readonly description: string | null;
  readonly aliases: readonly string[];
  readonly memoryCount: number;
  readonly keywordCount?: number | undefined;
}

export interface KeywordOption {
  readonly name: string;
  readonly category: string;
  readonly memoryCount: number;
}

/** Builds API query params from the active tree selection, search text, and page limit. */
export function buildMemoryListParams(
  selection: TreeSelection,
  search: string,
  limit: number,
): MemoryListParams {
  const query = search.trim() || undefined;
  const keyword =
    selection.kind === "category" || selection.kind === "keyword" ? selection.name : undefined;
  const status: MemoryStatus = selection.kind === "archived" ? "archived" : "active";
  return { query, keyword, status, limit };
}

/** Looks up the selected category or keyword entry inside `tree`. */
export function findSelectedNode(
  tree: MemoryTree | undefined,
  selection: TreeSelection,
): SelectedNodeInfo | undefined {
  if (!tree) return undefined;
  if (selection.kind === "category") {
    const cat = tree.categories.find((c) => c.name === selection.name);
    if (!cat) return undefined;
    return {
      kind: "category",
      name: cat.name,
      category: null,
      description: cat.description,
      aliases: cat.aliases,
      memoryCount: cat.memoryCount,
      keywordCount: cat.keywordCount,
    };
  }
  if (selection.kind === "keyword") {
    for (const cat of tree.categories) {
      const kw = cat.keywords.find((k) => k.name === selection.name);
      if (kw) {
        return {
          kind: "keyword",
          name: kw.name,
          category: cat.name,
          description: kw.description,
          aliases: kw.aliases,
          memoryCount: kw.memoryCount,
        };
      }
    }
  }
  return undefined;
}

/** Returns all keywords across categories, sorted by category name then keyword count descending. */
export function allKeywords(tree: MemoryTree | undefined): KeywordOption[] {
  if (!tree) return [];
  const items: KeywordOption[] = [];
  for (const cat of tree.categories) {
    for (const kw of cat.keywords) {
      items.push({ name: kw.name, category: cat.name, memoryCount: kw.memoryCount });
    }
  }
  return items;
}

/** Filters categories and keywords by a quick sidebar query. */
export function filterTree(
  categories: readonly MemoryCategoryEntry[],
  filter: string,
): {
  category: MemoryCategoryEntry;
  keywords: readonly MemoryKeywordEntry[];
  matchedSelf: boolean;
}[] {
  const q = filter.trim().toLowerCase();
  if (!q) {
    return categories.map((category) => ({
      category,
      keywords: category.keywords,
      matchedSelf: false,
    }));
  }
  const result: {
    category: MemoryCategoryEntry;
    keywords: readonly MemoryKeywordEntry[];
    matchedSelf: boolean;
  }[] = [];
  for (const category of categories) {
    const catHit =
      category.name.toLowerCase().includes(q) ||
      (category.description?.toLowerCase().includes(q) ?? false) ||
      category.aliases.some((a) => a.toLowerCase().includes(q));
    const kwHits = category.keywords.filter(
      (kw) =>
        kw.name.toLowerCase().includes(q) ||
        (kw.description?.toLowerCase().includes(q) ?? false) ||
        kw.aliases.some((a) => a.toLowerCase().includes(q)),
    );
    if (catHit) {
      result.push({ category, keywords: category.keywords, matchedSelf: true });
    } else if (kwHits.length > 0) {
      result.push({ category, keywords: kwHits, matchedSelf: false });
    }
  }
  return result;
}

/** Finds the category owning a keyword name, if any. */
export function categoryOfKeyword(
  tree: MemoryTree | undefined,
  keyword: string,
): string | undefined {
  if (!tree) return undefined;
  return tree.categories.find((c) => c.keywords.some((k) => k.name === keyword))?.name;
}

/** Formats a 0..1 ratio as a percentage string, or "—" when null. */
export function formatRate(value: number | null): string {
  if (value === null) return "—";
  return `${Math.round(value * 100)}%`;
}
