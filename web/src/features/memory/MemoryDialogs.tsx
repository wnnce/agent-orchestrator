import { useState } from "react";
import type { MemoryTree, MemoryView } from "@/api/types";
import { cn } from "@/lib/cn";
import {
  useCreateMemoryCategory,
  useMergeMemoryNode,
  useUpdateMemory,
  useUpdateMemoryNode,
} from "@/queries/memory";
import { Button } from "@/ui/Button";
import { Dialog } from "@/ui/Dialog";
import { Field } from "@/ui/Field";
import { Input, Textarea } from "@/ui/Input";
import { Select } from "@/ui/Select";
import { allKeywords, type SelectedNodeInfo } from "./memoryModel";

const TITLE_MIN = 10;
const TITLE_MAX = 100;
const BODY_MAX = 2000;
const KEYWORDS_MAX = 5;

export function CreateCategoryDialog({
  projectId,
  onClose,
  onCreated,
}: {
  projectId: string;
  onClose: () => void;
  onCreated?: (name: string) => void;
}) {
  const create = useCreateMemoryCategory(projectId);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const trimmedName = name.trim();
  const trimmedDesc = description.trim();
  const canSubmit = trimmedName.length > 0 && trimmedDesc.length > 0 && !create.isPending;

  const submit = () => {
    if (!canSubmit) return;
    create.mutate(
      { name: trimmedName, description: trimmedDesc },
      {
        onSuccess: (node) => {
          onCreated?.(node.name);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title="New category"
      description="Categories are top-level folders that group related keywords."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            loading={create.isPending}
            onClick={submit}
          >
            Create category
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name" required hint="1–32 characters; normalized to lowercase.">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={32}
            placeholder="e.g. deployment, database"
            autoFocus
          />
        </Field>
        <Field label="Description" required hint="One-line summary shown in the directory.">
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder="Containers, reverse proxies, and releases"
            onKeyDown={(e) => {
              if (e.key === "Enter" && canSubmit) submit();
            }}
          />
        </Field>
      </div>
    </Dialog>
  );
}

export function EditNodeDialog({
  projectId,
  node,
  tree,
  onClose,
  onUpdated,
}: {
  projectId: string;
  node: SelectedNodeInfo;
  tree: MemoryTree;
  onClose: () => void;
  onUpdated?: (nextName: string, nextCategory: string | null) => void;
}) {
  const update = useUpdateMemoryNode(projectId);
  const [name, setName] = useState(node.name);
  const [description, setDescription] = useState(node.description ?? "");
  const [category, setCategory] = useState(node.category ?? "");

  const isCategory = node.kind === "category";
  const trimmedName = name.trim();
  const trimmedDesc = description.trim();
  const nameChanged = trimmedName !== node.name;
  const descChanged = trimmedDesc !== (node.description ?? "");
  const catChanged = !isCategory && category !== (node.category ?? "");
  const validDesc = !isCategory || trimmedDesc.length > 0;
  const canSubmit =
    trimmedName.length > 0 &&
    validDesc &&
    (nameChanged || descChanged || catChanged) &&
    !update.isPending;

  const submit = () => {
    if (!canSubmit) return;
    update.mutate(
      {
        name: node.name,
        body: {
          ...(nameChanged ? { name: trimmedName } : {}),
          ...(descChanged ? { description: trimmedDesc || null } : {}),
          ...(catChanged ? { category } : {}),
        },
      },
      {
        onSuccess: (updated) => {
          onUpdated?.(updated.name, updated.category);
          onClose();
        },
      },
    );
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={isCategory ? `Edit category “${node.name}”` : `Edit keyword “${node.name}”`}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            loading={update.isPending}
            onClick={submit}
          >
            Save changes
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} autoFocus />
        </Field>
        {!isCategory && (
          <Field label="Category" required hint="Move this keyword to another category folder.">
            <Select
              value={category}
              onValueChange={setCategory}
              options={tree.categories.map((c) => ({
                value: c.name,
                label: c.name,
                hint: `${c.keywordCount} kw`,
              }))}
            />
          </Field>
        )}
        <Field
          label="Description"
          required={isCategory}
          hint={isCategory ? "Categories require a description." : "Leave empty to clear."}
        >
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder="Optional one-line note"
          />
        </Field>
      </div>
    </Dialog>
  );
}

export function MergeNodeDialog({
  projectId,
  node,
  tree,
  onClose,
  onMerged,
}: {
  projectId: string;
  node: SelectedNodeInfo;
  tree: MemoryTree;
  onClose: () => void;
  onMerged?: (targetName: string, targetCategory: string | null) => void;
}) {
  const merge = useMergeMemoryNode(projectId);
  const isCategory = node.kind === "category";
  const targets = isCategory
    ? tree.categories
        .filter((c) => c.name !== node.name)
        .map((c) => ({ value: c.name, label: c.name, hint: `${c.memoryCount} mem` }))
    : allKeywords(tree)
        .filter((k) => k.name !== node.name)
        .map((k) => ({ value: k.name, label: k.name, hint: k.category }));

  const [into, setInto] = useState(targets[0]?.value ?? "");
  const canSubmit = Boolean(into) && !merge.isPending;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Merge “${node.name}”`}
      description={
        isCategory
          ? "Moves all keywords under this category into the target category and keeps this name as an alias."
          : "Reassigns all memories under this keyword to the target keyword and keeps this name as an alias."
      }
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            loading={merge.isPending}
            onClick={() =>
              merge.mutate(
                { name: node.name, into },
                {
                  onSuccess: (merged) => {
                    onMerged?.(merged.name, merged.category);
                    onClose();
                  },
                },
              )
            }
          >
            Merge into {into || "…"}
          </Button>
        </>
      }
    >
      {targets.length === 0 ? (
        <p className="text-small text-fg-muted">
          There is no other {isCategory ? "category" : "keyword"} to merge into.
        </p>
      ) : (
        <Field label={`Target ${isCategory ? "category" : "keyword"}`} required>
          <Select value={into} onValueChange={setInto} options={targets} />
        </Field>
      )}
    </Dialog>
  );
}

export function EditMemoryDialog({
  projectId,
  memory,
  tree,
  onClose,
}: {
  projectId: string;
  memory: MemoryView;
  tree: MemoryTree;
  onClose: () => void;
}) {
  const update = useUpdateMemory(projectId);
  const [title, setTitle] = useState(memory.title);
  const [body, setBody] = useState(memory.body);
  const [selectedKeywords, setSelectedKeywords] = useState<string[]>([...memory.keywords]);

  const trimmedTitle = title.trim();
  const trimmedBody = body.trim();
  const titleValid = trimmedTitle.length >= TITLE_MIN && trimmedTitle.length <= TITLE_MAX;
  const bodyValid = trimmedBody.length >= 1 && trimmedBody.length <= BODY_MAX;
  const keywordsValid = selectedKeywords.length >= 1 && selectedKeywords.length <= KEYWORDS_MAX;
  const canSubmit = titleValid && bodyValid && keywordsValid && !update.isPending;

  const toggleKeyword = (kw: string) => {
    setSelectedKeywords((prev) => {
      if (prev.includes(kw)) return prev.filter((item) => item !== kw);
      if (prev.length >= KEYWORDS_MAX) return prev;
      return [...prev, kw];
    });
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={`Edit memory ${memory.hash}`}
      description={`Editing version v${memory.version}.`}
      className="lg:max-w-2xl"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            loading={update.isPending}
            onClick={() =>
              update.mutate(
                {
                  hash: memory.hash,
                  body: {
                    version: memory.version,
                    title: trimmedTitle,
                    body: trimmedBody,
                    keywords: selectedKeywords,
                  },
                },
                { onSuccess: onClose },
              )
            }
          >
            Save v{memory.version + 1}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label="Title"
          required
          error={
            trimmedTitle.length > 0 && !titleValid
              ? `Title must be ${TITLE_MIN}–${TITLE_MAX} characters.`
              : undefined
          }
          hint={`${trimmedTitle.length}/${TITLE_MAX} — a standalone conclusion, not a topic.`}
        >
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            autoFocus
          />
        </Field>

        <Field
          label="Body (Markdown)"
          required
          hint={`${trimmedBody.length}/${BODY_MAX} characters.`}
        >
          <Textarea
            value={body}
            onChange={(e) => setBody(e.target.value)}
            maxLength={BODY_MAX}
            rows={8}
            className="min-h-40 font-mono text-small"
          />
        </Field>

        <Field
          label={`Keywords (${selectedKeywords.length}/${KEYWORDS_MAX})`}
          required
          error={selectedKeywords.length === 0 ? "Select at least one keyword." : undefined}
        >
          <div className="flex max-h-44 flex-col gap-2.5 overflow-y-auto rounded-sm border border-border-subtle bg-canvas p-2.5">
            {tree.categories.map((cat) =>
              cat.keywords.length === 0 ? null : (
                <div key={cat.name} className="flex flex-col gap-1.5">
                  <span className="font-mono text-micro font-semibold tracking-wider text-fg-faint uppercase">
                    {cat.name}
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {cat.keywords.map((kw) => {
                      const active = selectedKeywords.includes(kw.name);
                      const disabled = !active && selectedKeywords.length >= KEYWORDS_MAX;
                      return (
                        <button
                          key={kw.name}
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleKeyword(kw.name)}
                          className={cn(
                            "inline-flex cursor-pointer items-center rounded-xs border px-2 py-0.5 font-mono text-micro transition-colors outline-none focus-visible:ring-2 focus-visible:ring-focus/25 disabled:cursor-not-allowed disabled:opacity-40",
                            active
                              ? "border-accent bg-accent text-on-accent"
                              : "border-border-subtle bg-surface text-fg-muted hover:border-border hover:text-fg",
                          )}
                        >
                          {kw.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ),
            )}
          </div>
        </Field>
      </div>
    </Dialog>
  );
}
