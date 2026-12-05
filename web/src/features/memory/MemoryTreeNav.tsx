import {
  Archive,
  ChevronRight,
  Folder,
  FolderOpen,
  GitMerge,
  Layers,
  MoreHorizontal,
  Pencil,
  Plus,
  Tag,
  Trash2,
} from "lucide-react";
import { LayoutGroup } from "motion/react";
import { useId, useState } from "react";
import type { MemoryTree } from "@/api/types";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { ActiveBar } from "@/ui/ActiveBar";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { SearchInput } from "@/ui/Input";
import { filterTree, type SelectedNodeInfo, type TreeSelection } from "./memoryModel";

export interface MemoryTreeNavProps {
  tree: MemoryTree;
  selection: TreeSelection;
  onSelect: (next: TreeSelection) => void;
  onCreateCategory: () => void;
  onEditNode: (node: SelectedNodeInfo) => void;
  onMergeNode: (node: SelectedNodeInfo) => void;
  onDeleteNode: (node: SelectedNodeInfo) => void;
}

/**
 * Two-level folder explorer for project memory: top shortcuts (`All active`, `Archived`) plus
 * collapsible categories and their nested keywords, with contextual edit/merge/delete menus.
 */
export function MemoryTreeNav({
  tree,
  selection,
  onSelect,
  onCreateCategory,
  onEditNode,
  onMergeNode,
  onDeleteNode,
}: MemoryTreeNavProps) {
  const { t } = useI18n();
  const groupId = useId();
  const [treeFilter, setTreeFilter] = useState("");
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set());

  const filtered = filterTree(tree.categories, treeFilter);
  const filtering = treeFilter.trim().length > 0;

  const toggleCategory = (name: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  return (
    <LayoutGroup id={groupId}>
      <nav
        aria-label={t("memory.directoryAria")}
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto p-2 select-none"
      >
        <button
          type="button"
          onClick={() => onSelect({ kind: "all" })}
          aria-current={selection.kind === "all" ? "page" : undefined}
          className={cn(
            "relative flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus/25",
            selection.kind === "all"
              ? "bg-surface-elevated font-medium text-fg"
              : "text-fg-muted hover:bg-surface-hover hover:text-fg",
          )}
        >
          {selection.kind === "all" && <ActiveBar layoutId="memory-tree-active" />}
          <Layers className="size-3.5 shrink-0" />
          <span className="flex-1 truncate text-small">{t("memory.allActive")}</span>
          <span className="font-mono text-micro text-fg-faint tabular-nums">
            {tree.memories.active}
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelect({ kind: "archived" })}
          aria-current={selection.kind === "archived" ? "page" : undefined}
          className={cn(
            "relative flex w-full cursor-pointer items-center gap-2 rounded-sm px-2.5 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus/25",
            selection.kind === "archived"
              ? "bg-surface-elevated font-medium text-fg"
              : "text-fg-muted hover:bg-surface-hover hover:text-fg",
          )}
        >
          {selection.kind === "archived" && <ActiveBar layoutId="memory-tree-active" />}
          <Archive className="size-3.5 shrink-0" />
          <span className="flex-1 truncate text-small">{t("common.archived")}</span>
          <span className="font-mono text-micro text-fg-faint tabular-nums">
            {tree.memories.archived}
          </span>
        </button>

        <div className="mt-3 flex items-center justify-between px-2">
          <span className="font-mono text-micro font-semibold tracking-wider text-fg-faint uppercase">
            {t("memory.directory")}
          </span>
          <button
            type="button"
            onClick={onCreateCategory}
            title={t("memory.newCategory")}
            aria-label={t("memory.newCategory")}
            className="inline-flex size-5 cursor-pointer items-center justify-center rounded-xs text-fg-faint transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus/25"
          >
            <Plus className="size-3.5" />
          </button>
        </div>

        {tree.categories.length > 6 && (
          <SearchInput
            size="sm"
            value={treeFilter}
            onValueChange={setTreeFilter}
            placeholder={t("memory.filterFoldersPlaceholder")}
            aria-label={t("memory.filterFoldersAria")}
            className="px-1 py-1"
          />
        )}

        {filtered.length === 0 ? (
          <p className="px-2.5 py-4 text-center font-mono text-micro text-fg-faint">
            {filtering ? t("memory.noMatchingFolders") : t("memory.noCategoriesYet")}
          </p>
        ) : (
          <ul className="mt-0.5 flex flex-col gap-0.5">
            {filtered.map(({ category, keywords }) => {
              const catActive = selection.kind === "category" && selection.name === category.name;
              const isOpen = filtering || !collapsed.has(category.name);
              const catInfo: SelectedNodeInfo = {
                kind: "category",
                name: category.name,
                category: null,
                description: category.description,
                aliases: category.aliases,
                memoryCount: category.memoryCount,
                keywordCount: category.keywordCount,
              };
              const canDeleteCat = category.keywordCount === 0;

              return (
                <li key={category.name}>
                  <div className="group flex items-center gap-0.5">
                    <button
                      type="button"
                      onClick={() => toggleCategory(category.name)}
                      aria-label={
                        isOpen
                          ? t("memory.collapseNode", { name: category.name })
                          : t("memory.expandNode", { name: category.name })
                      }
                      className="flex size-5 shrink-0 cursor-pointer items-center justify-center rounded-xs text-fg-faint transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus/25"
                    >
                      <ChevronRight
                        className={cn("size-3 transition-transform", isOpen && "rotate-90")}
                      />
                    </button>

                    <button
                      type="button"
                      onClick={() => onSelect({ kind: "category", name: category.name })}
                      aria-current={catActive ? "page" : undefined}
                      title={category.description ?? category.name}
                      className={cn(
                        "relative flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1.5 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus/25",
                        catActive
                          ? "bg-surface-elevated font-medium text-fg"
                          : "text-fg hover:bg-surface-hover",
                      )}
                    >
                      {catActive && <ActiveBar layoutId="memory-tree-active" />}
                      {isOpen ? (
                        <FolderOpen className="size-3.5 shrink-0 text-fg-muted" />
                      ) : (
                        <Folder className="size-3.5 shrink-0 text-fg-muted" />
                      )}
                      <span className="min-w-0 flex-1 truncate text-small">{category.name}</span>
                      <span className="font-mono text-micro text-fg-faint tabular-nums">
                        {category.memoryCount}
                      </span>
                    </button>

                    <div className="shrink-0 hover-reveal">
                      <DropdownMenu
                        align="end"
                        trigger={
                          <button
                            type="button"
                            aria-label={t("memory.nodeActionsAria", { name: category.name })}
                            className="flex size-6 cursor-pointer items-center justify-center rounded-xs text-fg-faint outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus/25"
                          >
                            <MoreHorizontal className="size-3.5" />
                          </button>
                        }
                        items={[
                          {
                            label: t("memory.renameOrEdit"),
                            icon: <Pencil />,
                            onSelect: () => onEditNode(catInfo),
                          },
                          {
                            label: t("memory.mergeInto"),
                            icon: <GitMerge />,
                            disabled: tree.categories.length < 2,
                            onSelect: () => onMergeNode(catInfo),
                          },
                          "separator",
                          {
                            label: canDeleteCat ? t("common.delete") : t("memory.deleteNotEmpty"),
                            icon: <Trash2 />,
                            danger: true,
                            disabled: !canDeleteCat,
                            onSelect: () => onDeleteNode(catInfo),
                          },
                        ]}
                      />
                    </div>
                  </div>

                  {isOpen && keywords.length > 0 && (
                    <ul className="mt-0.5 ml-3.5 flex flex-col gap-0.5 border-l border-border-subtle pl-2">
                      {keywords.map((kw) => {
                        const kwActive = selection.kind === "keyword" && selection.name === kw.name;
                        const kwInfo: SelectedNodeInfo = {
                          kind: "keyword",
                          name: kw.name,
                          category: category.name,
                          description: kw.description,
                          aliases: kw.aliases,
                          memoryCount: kw.memoryCount,
                        };
                        const canDeleteKw = kw.memoryCount === 0;
                        const tooltipText = [
                          kw.description,
                          kw.aliases.length > 0
                            ? t("memory.aliasesInline", { aliases: kw.aliases.join(", ") })
                            : undefined,
                        ]
                          .filter(Boolean)
                          .join(" · ");

                        return (
                          <li key={kw.name} className="group flex items-center gap-0.5">
                            <button
                              type="button"
                              onClick={() =>
                                onSelect({
                                  kind: "keyword",
                                  name: kw.name,
                                  category: category.name,
                                })
                              }
                              aria-current={kwActive ? "page" : undefined}
                              title={tooltipText || kw.name}
                              className={cn(
                                "relative flex min-w-0 flex-1 cursor-pointer items-center gap-1.5 rounded-sm px-2 py-1 text-left transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus/25",
                                kwActive
                                  ? "bg-surface-elevated font-medium text-fg"
                                  : "text-fg-muted hover:bg-surface-hover hover:text-fg",
                              )}
                            >
                              {kwActive && <ActiveBar layoutId="memory-tree-active" />}
                              <Tag className="size-3 shrink-0 text-fg-faint" />
                              <span className="min-w-0 flex-1 truncate font-mono text-caption">
                                {kw.name}
                              </span>
                              <span className="font-mono text-micro text-fg-faint tabular-nums">
                                {kw.memoryCount}
                              </span>
                            </button>

                            <div className="shrink-0 hover-reveal">
                              <DropdownMenu
                                align="end"
                                trigger={
                                  <button
                                    type="button"
                                    aria-label={t("memory.nodeActionsAria", { name: kw.name })}
                                    className="flex size-5 cursor-pointer items-center justify-center rounded-xs text-fg-faint outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus/25"
                                  >
                                    <MoreHorizontal className="size-3" />
                                  </button>
                                }
                                items={[
                                  {
                                    label: t("memory.editOrMove"),
                                    icon: <Pencil />,
                                    onSelect: () => onEditNode(kwInfo),
                                  },
                                  {
                                    label: t("memory.mergeInto"),
                                    icon: <GitMerge />,
                                    onSelect: () => onMergeNode(kwInfo),
                                  },
                                  "separator",
                                  {
                                    label: canDeleteKw
                                      ? t("common.delete")
                                      : t("memory.deleteHasMemories"),
                                    icon: <Trash2 />,
                                    danger: true,
                                    disabled: !canDeleteKw,
                                    onSelect: () => onDeleteNode(kwInfo),
                                  },
                                ]}
                              />
                            </div>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </nav>
    </LayoutGroup>
  );
}
