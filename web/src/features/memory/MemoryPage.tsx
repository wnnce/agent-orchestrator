import {
  Archive,
  BarChart3,
  Brain,
  Folder,
  FolderTree,
  GitMerge,
  Hash,
  Layers,
  Pencil,
  Plus,
  RefreshCw,
  Tag,
  Trash2,
} from "lucide-react";
import { useDeferredValue, useState } from "react";
import { useNavigate, useParams } from "react-router";
import type { MemorySummary } from "@/api/types";
import { paths } from "@/app/paths";
import { ProjectLead } from "@/app/ProjectSwitcher";
import { Page, PageHeader, PageSubbar } from "@/layouts/Page";
import { ResizablePane } from "@/layouts/ResizablePane";
import { usePanel } from "@/layouts/ResponsivePanel";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useDeleteMemoryNode, useMemories, useMemoryTree, useReloadMemory } from "@/queries/memory";
import { useCurrentProject } from "@/queries/projects";
import { Badge, StatusBadge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { cardVariants } from "@/ui/Card";
import { confirm } from "@/ui/confirm";
import { Drawer } from "@/ui/Drawer";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { IconButton } from "@/ui/IconButton";
import { SearchInput } from "@/ui/Input";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { memoryStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { MemoryDetailPane } from "./MemoryDetailPane";
import { CreateCategoryDialog, EditNodeDialog, MergeNodeDialog } from "./MemoryDialogs";
import { MemoryMetricsView } from "./MemoryMetricsView";
import {
  buildMemoryListParams,
  categoryOfKeyword,
  findSelectedNode,
  type SelectedNodeInfo,
  type TreeSelection,
} from "./memoryModel";
import { MemoryTreeNav } from "./MemoryTreeNav";

type ViewMode = "browse" | "insights";
const PAGE_STEP = 50;

function MemoryListItem({
  memory,
  active,
  onSelect,
  onSelectKeyword,
}: {
  memory: MemorySummary;
  active: boolean;
  onSelect: () => void;
  onSelectKeyword: (keyword: string) => void;
}) {
  return (
    <div
      className={cn(
        cardVariants({ interactive: true, selected: active, padding: "sm" }),
        "relative flex w-full flex-col gap-2 text-left",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-label={memory.title}
        aria-current={active ? "page" : undefined}
        className="absolute inset-0 cursor-pointer rounded-md outline-none focus-visible:ring-2 focus-visible:ring-focus/20 focus-visible:ring-inset"
      />
      <div className="pointer-events-none relative flex items-start justify-between gap-2">
        <h3 className="line-clamp-2 min-w-0 flex-1 text-body font-medium text-fg">
          {memory.title}
        </h3>
        {memory.status === "archived" && <StatusBadge look={memoryStatus(memory.status)} />}
      </div>

      <div className="relative flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          <span className="pointer-events-none inline-flex items-center gap-0.5 rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-micro text-fg-faint">
            <Hash className="size-2.5" />
            {memory.hash}
          </span>
          {memory.keywords.map((kw) => (
            <button
              key={kw}
              type="button"
              onClick={() => onSelectKeyword(kw)}
              className="relative z-10 inline-flex cursor-pointer items-center rounded-xs border border-border-subtle bg-canvas px-1.5 py-0.5 font-mono text-micro text-fg-muted transition-colors hover:border-border hover:text-fg"
            >
              {kw}
            </button>
          ))}
        </div>

        <RelativeTime
          at={memory.updatedAt}
          className="pointer-events-none shrink-0 font-mono text-micro text-fg-faint tabular-nums"
        />
      </div>
    </div>
  );
}

/**
 * Project Memory explorer:
 * - Left: two-level folder tree (categories -> keywords) + All active / Archived shortcuts.
 * - Center: filterable/searchable list of memory titles with BM25 full-text search.
 * - Right: full Markdown reader, editor, related memories, and revision history.
 */
export function MemoryPage() {
  const { t } = useI18n();
  const project = useCurrentProject();
  const { hash } = useParams<{ hash?: string }>();
  const navigate = useNavigate();
  const isDesktop = useIsDesktop();
  const isGlobal = project.projectId === "_global_";

  const [mode, setMode] = useState<ViewMode>("browse");
  const [selection, setSelection] = useState<TreeSelection>({ kind: "all" });
  const [query, setQuery] = useState("");
  const [limit, setLimit] = useState(PAGE_STEP);
  const [creatingCategory, setCreatingCategory] = useState(false);
  const [editingNode, setEditingNode] = useState<SelectedNodeInfo | null>(null);
  const [mergingNode, setMergingNode] = useState<SelectedNodeInfo | null>(null);
  const [treeDrawerOpen, setTreeDrawerOpen] = usePanel("tree");

  const deferredQuery = useDeferredValue(query);
  const listParams = buildMemoryListParams(selection, deferredQuery, limit);

  const treeQuery = useMemoryTree(project.projectId, !isGlobal);
  const listQuery = useMemories(project.projectId, listParams, !isGlobal && mode === "browse");
  const deleteNode = useDeleteMemoryNode(project.projectId);
  const reload = useReloadMemory(project.projectId);

  const tree = treeQuery.data;
  const memories = listQuery.data?.memories ?? [];
  const total = listQuery.data?.total ?? 0;
  const activeHash = hash ?? (isDesktop ? memories[0]?.hash : undefined);
  const selectedNode = findSelectedNode(tree, selection);
  const searching = deferredQuery.trim().length > 0;

  if (isGlobal) {
    return (
      <Page>
        <PageHeader leading={<ProjectLead />} title={t("nav.memory")} />
        <EmptyState
          className="flex-1"
          icon={<Brain />}
          title={t("memory.globalUnavailableTitle")}
          description={t("memory.globalUnavailableDescription")}
        />
      </Page>
    );
  }

  const handleSelectTree = (next: TreeSelection) => {
    setSelection(next);
    setLimit(PAGE_STEP);
    setMode("browse");
    setTreeDrawerOpen(false);
    if (hash) navigate(paths.memory(project.projectId));
  };

  const handleSelectKeywordName = (kwName: string, category?: string) => {
    const cat = category ?? categoryOfKeyword(tree, kwName);
    if (cat) {
      handleSelectTree({ kind: "keyword", name: kwName, category: cat });
    } else {
      handleSelectTree({ kind: "category", name: kwName });
    }
  };

  const handleDeleteNode = async (node: SelectedNodeInfo) => {
    const ok = await confirm({
      title:
        node.kind === "category"
          ? t("memory.deleteCategoryConfirmTitle", { name: node.name })
          : t("memory.deleteKeywordConfirmTitle", { name: node.name }),
      description: t("memory.deleteNodeConfirmDescription"),
      confirmLabel: t("common.delete"),
      danger: true,
    });
    if (!ok) return;
    deleteNode.mutate(node.name, {
      onSuccess: () => {
        if (
          (selection.kind === "category" || selection.kind === "keyword") &&
          selection.name === node.name
        ) {
          setSelection({ kind: "all" });
        }
      },
    });
  };

  const openMemory = (targetHash: string) => {
    setMode("browse");
    navigate(paths.memory(project.projectId, targetHash));
  };

  const selectionLabel =
    selection.kind === "all"
      ? t("memory.allActive")
      : selection.kind === "archived"
        ? t("common.archived")
        : selection.kind === "category"
          ? selection.name
          : `${selection.category} / ${selection.name}`;

  const searchInput = (className?: string) => (
    <SearchInput
      value={query}
      onValueChange={(next) => {
        setQuery(next);
        setLimit(PAGE_STEP);
        if (mode !== "browse") setMode("browse");
      }}
      placeholder={t("memory.searchPlaceholder")}
      aria-label={t("memory.searchAria")}
      className={className}
    />
  );

  const modeSwitch = (
    <SegmentedControl
      label={t("memory.viewSwitchAria")}
      value={mode}
      onValueChange={setMode}
      className="lg:w-auto"
      items={[
        { value: "browse", label: t("memory.browse") },
        { value: "insights", label: t("memory.insights") },
      ]}
    />
  );

  // Mobile detail view: full-screen reader with back arrow to the list.
  if (!isDesktop && hash) {
    return (
      <Page>
        <PageHeader
          back={paths.memory(project.projectId)}
          title={t("memory.detailTitle", { hash })}
        />
        {tree ? (
          <MemoryDetailPane
            key={hash}
            projectId={project.projectId}
            hash={hash}
            tree={tree}
            onSelectKeyword={handleSelectKeywordName}
            onSelectMemory={openMemory}
            onDeleted={() => navigate(paths.memory(project.projectId))}
          />
        ) : (
          <Loading className="flex-1" />
        )}
      </Page>
    );
  }

  const listHeader = (
    <div className="flex shrink-0 flex-col gap-1.5 border-b border-border-subtle px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          {selection.kind === "all" ? (
            <Layers className="size-3.5 shrink-0 text-fg-faint" />
          ) : selection.kind === "archived" ? (
            <Archive className="size-3.5 shrink-0 text-fg-faint" />
          ) : selection.kind === "category" ? (
            <Folder className="size-3.5 shrink-0 text-fg-faint" />
          ) : (
            <Tag className="size-3.5 shrink-0 text-fg-faint" />
          )}
          <span className="truncate text-small font-semibold text-fg">
            {searching
              ? t("memory.searchHeading", { query: deferredQuery.trim() })
              : selectionLabel}
          </span>
          <span className="rounded-full border border-border-subtle bg-surface px-1.5 py-0.5 font-mono text-micro text-fg-muted tabular-nums">
            {total}
          </span>
        </div>

        {selectedNode && !searching && (
          <div className="flex shrink-0 items-center gap-0.5">
            <IconButton
              size="sm"
              label={t("memory.editNodeAria", { name: selectedNode.name })}
              icon={<Pencil />}
              onClick={() => setEditingNode(selectedNode)}
            />
            <IconButton
              size="sm"
              label={t("memory.mergeNodeAria", { name: selectedNode.name })}
              icon={<GitMerge />}
              disabled={selectedNode.kind === "category" && (tree?.categories.length ?? 0) < 2}
              onClick={() => setMergingNode(selectedNode)}
            />
            {(selectedNode.kind === "category"
              ? selectedNode.keywordCount === 0
              : selectedNode.memoryCount === 0) && (
              <IconButton
                size="sm"
                label={t("memory.deleteNodeAria", { name: selectedNode.name })}
                icon={<Trash2 />}
                onClick={() => void handleDeleteNode(selectedNode)}
              />
            )}
          </div>
        )}
      </div>

      {selectedNode?.description && !searching && (
        <p className="text-caption text-fg-muted">{selectedNode.description}</p>
      )}
      {selectedNode && selectedNode.aliases.length > 0 && !searching && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="font-mono text-micro text-fg-faint">{t("memory.aliasesLabel")}</span>
          {selectedNode.aliases.map((alias) => (
            <Badge key={alias} tone="neutral" className="font-mono">
              {alias}
            </Badge>
          ))}
        </div>
      )}
      {searching && selection.kind === "archived" && (
        <p className="text-micro text-fg-faint">{t("memory.searchActiveOnlyNote")}</p>
      )}
    </div>
  );

  const listContent = (
    <div className="flex min-h-0 flex-1 flex-col">
      {listHeader}
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-3 pb-8">
        {listQuery.isPending ? (
          <Loading className="py-10" />
        ) : memories.length === 0 ? (
          <EmptyState
            icon={<Brain />}
            title={searching ? t("memory.noMatchingTitle") : t("memory.emptyFolderTitle")}
            description={
              searching
                ? t("memory.noMatchingDescription")
                : selection.kind === "all"
                  ? t("memory.emptyAllDescription")
                  : t("memory.emptyFolderDescription")
            }
            action={
              searching || selection.kind !== "all" ? (
                <Button
                  size="sm"
                  onClick={() => {
                    setQuery("");
                    setSelection({ kind: "all" });
                  }}
                >
                  {t("memory.showAllActive")}
                </Button>
              ) : undefined
            }
          />
        ) : (
          <>
            {memories.map((memory) => (
              <MemoryListItem
                key={memory.hash}
                memory={memory}
                active={isDesktop && activeHash === memory.hash}
                onSelect={() => openMemory(memory.hash)}
                onSelectKeyword={(kw) => handleSelectKeywordName(kw)}
              />
            ))}
            {memories.length < total && (
              <div className="flex justify-center pt-2">
                <Button
                  size="sm"
                  onClick={() => setLimit((prev) => prev + PAGE_STEP)}
                  loading={listQuery.isFetching}
                >
                  {t("memory.loadMore", { shown: memories.length, total })}
                </Button>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );

  return (
    <Page>
      <PageHeader
        leading={<ProjectLead />}
        title={t("nav.memory")}
        meta={
          tree && (
            <span className="font-mono text-micro tabular-nums">
              {tree.memories.active}
              {tree.memories.archived > 0
                ? t("memory.archivedCountPart", { count: tree.memories.archived })
                : ""}
            </span>
          )
        }
        toolbar={
          <>
            {searchInput("w-56 xl:w-64")}
            {modeSwitch}
          </>
        }
        actions={
          <>
            <IconButton
              size="sm"
              label={t("memory.reloadSnapshot")}
              icon={<RefreshCw className={cn(reload.isPending && "animate-spin")} />}
              disabled={reload.isPending}
              onClick={() => reload.mutate()}
            />
            {isDesktop ? (
              <Button size="sm" icon={<Plus />} onClick={() => setCreatingCategory(true)}>
                {t("memory.category")}
              </Button>
            ) : (
              <IconButton
                label={t("memory.newCategory")}
                icon={<Plus />}
                onClick={() => setCreatingCategory(true)}
              />
            )}
          </>
        }
      />

      <PageSubbar>
        <div className="flex items-center gap-2">
          {mode === "browse" && (
            <Button
              size="sm"
              icon={<FolderTree />}
              onClick={() => setTreeDrawerOpen(true)}
              className="max-w-36 shrink-0"
            >
              <span className="truncate">{selectionLabel}</span>
            </Button>
          )}
          {searchInput("min-w-0 flex-1")}
        </div>
        {modeSwitch}
      </PageSubbar>

      {treeQuery.isPending ? (
        <Loading className="flex-1" label={t("memory.loading")} />
      ) : !tree ? (
        <EmptyState
          className="flex-1"
          icon={<Brain />}
          title={t("memory.loadErrorTitle")}
          description={t("memory.loadErrorDescription")}
          action={
            <Button icon={<RefreshCw />} onClick={() => void treeQuery.refetch()}>
              {t("common.retry")}
            </Button>
          }
        />
      ) : mode === "insights" ? (
        <MemoryMetricsView projectId={project.projectId} onOpenMemory={openMemory} />
      ) : isDesktop ? (
        <div className="flex min-h-0 min-w-0 flex-1">
          <ResizablePane
            side="left"
            storageKey="memoryTree:w"
            defaultWidth={248}
            minWidth={200}
            maxWidth={360}
            className="bg-surface"
          >
            <MemoryTreeNav
              tree={tree}
              selection={selection}
              onSelect={handleSelectTree}
              onCreateCategory={() => setCreatingCategory(true)}
              onEditNode={setEditingNode}
              onMergeNode={setMergingNode}
              onDeleteNode={(n) => void handleDeleteNode(n)}
            />
          </ResizablePane>

          <ResizablePane
            side="left"
            storageKey="memoryList:w"
            defaultWidth={360}
            minWidth={280}
            maxWidth={520}
            className="bg-canvas"
          >
            {listContent}
          </ResizablePane>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
            {activeHash ? (
              <MemoryDetailPane
                key={activeHash}
                projectId={project.projectId}
                hash={activeHash}
                tree={tree}
                onSelectKeyword={handleSelectKeywordName}
                onSelectMemory={openMemory}
                onDeleted={() => navigate(paths.memory(project.projectId))}
              />
            ) : (
              <EmptyState
                className="flex-1"
                icon={tree.memories.active === 0 ? <Brain /> : <BarChart3 />}
                title={
                  tree.memories.active === 0
                    ? t("memory.emptyProjectTitle")
                    : t("memory.selectTitle")
                }
                description={
                  tree.memories.active === 0
                    ? t("memory.emptyProjectDescription")
                    : t("memory.selectDescription")
                }
              />
            )}
          </div>
        </div>
      ) : (
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">{listContent}</div>
      )}

      {!isDesktop && tree && (
        <Drawer
          open={treeDrawerOpen}
          onOpenChange={setTreeDrawerOpen}
          title={t("memory.directory")}
        >
          <MemoryTreeNav
            tree={tree}
            selection={selection}
            onSelect={handleSelectTree}
            onCreateCategory={() => {
              setTreeDrawerOpen(false);
              setCreatingCategory(true);
            }}
            onEditNode={(n) => {
              setTreeDrawerOpen(false);
              setEditingNode(n);
            }}
            onMergeNode={(n) => {
              setTreeDrawerOpen(false);
              setMergingNode(n);
            }}
            onDeleteNode={(n) => void handleDeleteNode(n)}
          />
        </Drawer>
      )}

      {creatingCategory && (
        <CreateCategoryDialog
          projectId={project.projectId}
          onClose={() => setCreatingCategory(false)}
          onCreated={(name) => handleSelectTree({ kind: "category", name })}
        />
      )}

      {editingNode && tree && (
        <EditNodeDialog
          projectId={project.projectId}
          node={editingNode}
          tree={tree}
          onClose={() => setEditingNode(null)}
          onUpdated={(nextName, nextCategory) => {
            if (
              (selection.kind === "category" || selection.kind === "keyword") &&
              selection.name === editingNode.name
            ) {
              setSelection(
                nextCategory
                  ? { kind: "keyword", name: nextName, category: nextCategory }
                  : { kind: "category", name: nextName },
              );
            }
          }}
        />
      )}

      {mergingNode && tree && (
        <MergeNodeDialog
          projectId={project.projectId}
          node={mergingNode}
          tree={tree}
          onClose={() => setMergingNode(null)}
          onMerged={(targetName, targetCategory) => {
            if (
              (selection.kind === "category" || selection.kind === "keyword") &&
              selection.name === mergingNode.name
            ) {
              setSelection(
                targetCategory
                  ? { kind: "keyword", name: targetName, category: targetCategory }
                  : { kind: "category", name: targetName },
              );
            }
          }}
        />
      )}
    </Page>
  );
}
