import { useState } from "react";
import type { MemoryTree, MemoryView } from "@/api/types";
import { cn } from "@/lib/cn";
import { useI18n } from "@/lib/i18n";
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
  const { t } = useI18n();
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
      title={t("memory.newCategory")}
      description={t("memory.newCategoryDescription")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            loading={create.isPending}
            onClick={submit}
          >
            {t("memory.createCategory")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("common.name")} required hint={t("memory.categoryNameHint")}>
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={32}
            placeholder={t("memory.categoryNamePlaceholder")}
            autoFocus
          />
        </Field>
        <Field label={t("memory.descriptionLabel")} required hint={t("memory.categoryDescHint")}>
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder={t("memory.categoryDescPlaceholder")}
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
  const { t } = useI18n();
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
      title={
        isCategory
          ? t("memory.editCategoryTitle", { name: node.name })
          : t("memory.editKeywordTitle", { name: node.name })
      }
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            disabled={!canSubmit}
            loading={update.isPending}
            onClick={submit}
          >
            {t("memory.saveChanges")}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field label={t("common.name")} required>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={32} autoFocus />
        </Field>
        {!isCategory && (
          <Field label={t("memory.category")} required hint={t("memory.moveKeywordHint")}>
            <Select
              value={category}
              onValueChange={setCategory}
              options={tree.categories.map((c) => ({
                value: c.name,
                label: c.name,
                hint: t("memory.keywordCountShort", { count: c.keywordCount }),
              }))}
            />
          </Field>
        )}
        <Field
          label={t("memory.descriptionLabel")}
          required={isCategory}
          hint={isCategory ? t("memory.categoryDescRequired") : t("memory.leaveEmptyToClear")}
        >
          <Input
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            maxLength={200}
            placeholder={t("memory.optionalNotePlaceholder")}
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
  const { t } = useI18n();
  const merge = useMergeMemoryNode(projectId);
  const isCategory = node.kind === "category";
  const targets = isCategory
    ? tree.categories
        .filter((c) => c.name !== node.name)
        .map((c) => ({
          value: c.name,
          label: c.name,
          hint: t("memory.memoryCountShort", { count: c.memoryCount }),
        }))
    : allKeywords(tree)
        .filter((k) => k.name !== node.name)
        .map((k) => ({ value: k.name, label: k.name, hint: k.category }));

  const [into, setInto] = useState(targets[0]?.value ?? "");
  const canSubmit = Boolean(into) && !merge.isPending;

  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("memory.mergeTitle", { name: node.name })}
      description={
        isCategory ? t("memory.mergeCategoryDescription") : t("memory.mergeKeywordDescription")
      }
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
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
            {t("memory.mergeIntoTarget", { target: into || "…" })}
          </Button>
        </>
      }
    >
      {targets.length === 0 ? (
        <p className="text-small text-fg-muted">
          {isCategory ? t("memory.noOtherCategoryToMerge") : t("memory.noOtherKeywordToMerge")}
        </p>
      ) : (
        <Field label={isCategory ? t("memory.targetCategory") : t("memory.targetKeyword")} required>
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
  const { t } = useI18n();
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
      title={t("memory.editMemoryTitle", { hash: memory.hash })}
      description={t("memory.editingVersion", { version: memory.version })}
      className="lg:max-w-2xl"
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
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
            {t("memory.saveVersion", { version: memory.version + 1 })}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <Field
          label={t("memory.titleLabel")}
          required
          error={
            trimmedTitle.length > 0 && !titleValid
              ? t("memory.titleLengthError", { min: TITLE_MIN, max: TITLE_MAX })
              : undefined
          }
          hint={t("memory.titleHint", { count: trimmedTitle.length, max: TITLE_MAX })}
        >
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={TITLE_MAX}
            autoFocus
          />
        </Field>

        <Field
          label={t("memory.bodyLabel")}
          required
          hint={t("memory.bodyHint", { count: trimmedBody.length, max: BODY_MAX })}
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
          label={t("memory.keywordsLabel", { count: selectedKeywords.length, max: KEYWORDS_MAX })}
          required
          error={selectedKeywords.length === 0 ? t("memory.keywordsRequiredError") : undefined}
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
