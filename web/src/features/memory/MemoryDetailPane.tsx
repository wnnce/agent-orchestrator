import {
  Archive,
  ArchiveRestore,
  Clock,
  GitCommitHorizontal,
  Hash,
  Link2,
  Pencil,
  Tag,
  Trash2,
} from "lucide-react";
import { useState } from "react";
import { Link } from "react-router";
import type { MemoryRevision, MemoryTree } from "@/api/types";
import { paths } from "@/app/paths";
import { formatDateTime, shortId } from "@/lib/formatters";
import { useI18n } from "@/lib/i18n";
import {
  useDeleteMemory,
  useMemoryDetail,
  useMemoryRevisions,
  useUpdateMemory,
} from "@/queries/memory";
import { Badge, StatusBadge } from "@/ui/Badge";
import { Button } from "@/ui/Button";
import { Card, SectionLabel } from "@/ui/Card";
import { Collapsible } from "@/ui/Collapsible";
import { confirm } from "@/ui/confirm";
import { CopyButton } from "@/ui/CopyButton";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { Markdown } from "@/ui/Markdown";
import { memoryRevisionOp, memoryStatus } from "@/ui/status";
import { RelativeTime } from "@/ui/Time";
import { EditMemoryDialog } from "./MemoryDialogs";

function RevisionRow({ projectId, revision }: { projectId: string; revision: MemoryRevision }) {
  const { t } = useI18n();
  const source = revision.source;
  const sourceLabel = !source
    ? /* i18n-ignore */ "API"
    : source.originKind === "session"
      ? t("memory.revisionSourceSession", { id: shortId(source.originId) })
      : `${source.originKind} ${shortId(source.originId)}`;

  return (
    <Collapsible
      icon={<GitCommitHorizontal className="size-3 text-fg-faint" />}
      title={
        <span className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-micro text-fg">
            {/* i18n-ignore */}v{revision.version}
          </span>
          <StatusBadge look={memoryRevisionOp(revision.op)} />
          {revision.reason && (
            <span className="truncate text-caption text-fg-muted">— {revision.reason}</span>
          )}
        </span>
      }
      trailing={
        <span className="flex items-center gap-2 font-mono text-micro text-fg-faint">
          {source?.originKind === "session" ? (
            <Link
              to={paths.session(projectId, source.originId)}
              onClick={(e) => e.stopPropagation()}
              className="underline decoration-border-strong underline-offset-2 hover:text-fg"
            >
              {sourceLabel}
            </Link>
          ) : (
            <span>{sourceLabel}</span>
          )}
          <RelativeTime at={revision.createdAt} className="tabular-nums" />
        </span>
      }
    >
      <div className="flex flex-col gap-2 px-3 py-2.5 text-small">
        <p className="font-medium text-fg">{revision.snapshot.title}</p>
        <div className="flex flex-wrap gap-1">
          {revision.snapshot.keywords.map((kw) => (
            <Badge key={kw} tone="neutral" className="font-mono">
              {kw}
            </Badge>
          ))}
        </div>
        <div className="rounded-sm border border-border-subtle bg-canvas p-2.5">
          <Markdown content={revision.snapshot.body} />
        </div>
      </div>
    </Collapsible>
  );
}

export function MemoryDetailPane({
  projectId,
  hash,
  tree,
  onSelectKeyword,
  onSelectMemory,
  onDeleted,
}: {
  projectId: string;
  hash: string;
  tree: MemoryTree;
  onSelectKeyword: (keyword: string, category?: string) => void;
  onSelectMemory: (hash: string) => void;
  onDeleted: () => void;
}) {
  const { t } = useI18n();
  const { data: memory, isPending, isError } = useMemoryDetail(projectId, hash);
  const { data: revisions, isPending: loadingRevisions } = useMemoryRevisions(projectId, hash);
  const update = useUpdateMemory(projectId);
  const remove = useDeleteMemory(projectId);
  const [editing, setEditing] = useState(false);

  if (isPending) return <Loading className="flex-1" label={t("memory.loadingDetail")} />;
  if (isError || !memory) {
    return (
      <EmptyState
        className="flex-1"
        title={t("memory.notFoundTitle")}
        description={t("memory.notFoundDescription")}
      />
    );
  }

  const isArchived = memory.status === "archived";

  const toggleArchive = async () => {
    if (!isArchived) {
      const ok = await confirm({
        title: t("memory.archiveConfirmTitle"),
        description: t("memory.archiveConfirmDescription"),
        confirmLabel: t("memory.archiveAction"),
      });
      if (!ok) return;
    }
    update.mutate({
      hash: memory.hash,
      body: { version: memory.version, status: isArchived ? "active" : "archived" },
    });
  };

  const handleDelete = async () => {
    const ok = await confirm({
      title: t("memory.deleteConfirmTitle", { hash: memory.hash }),
      description: t("memory.deleteConfirmDescription"),
      confirmLabel: t("common.delete"),
      danger: true,
    });
    if (!ok) return;
    remove.mutate({ hash: memory.hash, version: memory.version }, { onSuccess: onDeleted });
  };

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 pb-10 lg:px-6 lg:py-5">
      <div className="mx-auto flex max-w-3xl flex-col gap-5">
        <div className="flex flex-col gap-3 border-b border-border-subtle pb-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex items-center gap-1 rounded-xs border border-border-subtle bg-muted px-1.5 py-0.5 font-mono text-micro text-fg-muted">
                <Hash className="size-2.5 text-fg-faint" />
                {memory.hash}
              </span>
              <CopyButton text={memory.hash} label={t("memory.copyHash")} />
              <Badge tone="neutral" className="font-mono">
                {/* i18n-ignore */}v{memory.version}
              </Badge>
              <StatusBadge look={memoryStatus(memory.status)} />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {!isArchived && (
                <Button size="sm" icon={<Pencil />} onClick={() => setEditing(true)}>
                  {t("common.edit")}
                </Button>
              )}
              <Button
                size="sm"
                icon={isArchived ? <ArchiveRestore /> : <Archive />}
                loading={update.isPending}
                onClick={() => void toggleArchive()}
              >
                {isArchived ? t("common.restore") : t("memory.archiveAction")}
              </Button>
              <Button
                size="sm"
                variant="danger"
                icon={<Trash2 />}
                loading={remove.isPending}
                onClick={() => void handleDelete()}
              >
                {t("common.delete")}
              </Button>
            </div>
          </div>

          <h2 className="text-heading font-semibold tracking-tight text-fg">{memory.title}</h2>

          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-caption text-fg-muted">
            <span className="inline-flex items-center gap-1 font-mono text-micro tabular-nums">
              <Clock className="size-3 text-fg-faint" />
              {t("memory.updatedAt", { time: formatDateTime(memory.updatedAt) })}
            </span>
            <span className="font-mono text-micro text-fg-faint tabular-nums">
              {t("memory.createdAt", { time: formatDateTime(memory.createdAt) })}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {memory.keywords.map((kw) => {
              const cat = memory.categories[kw];
              return (
                <button
                  key={kw}
                  type="button"
                  onClick={() => onSelectKeyword(kw, cat)}
                  title={cat ? `${cat} / ${kw}` : kw}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-xs border border-border-subtle bg-surface px-2 py-0.5 font-mono text-micro text-fg-muted transition-colors outline-none hover:border-border hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus/25"
                >
                  <Tag className="size-2.5 text-fg-faint" />
                  {cat && <span className="text-fg-faint">{cat} /</span>}
                  <span>{kw}</span>
                </button>
              );
            })}
          </div>
        </div>

        <section className="flex flex-col gap-2">
          <div className="flex items-center justify-between">
            <SectionLabel>{t("memory.contentSection")}</SectionLabel>
            <CopyButton text={memory.body} label={t("memory.copyBody")} />
          </div>
          <Card className="bg-surface">
            <Markdown content={memory.body} />
          </Card>
        </section>

        {memory.related.length > 0 && (
          <section className="flex flex-col gap-2">
            <SectionLabel>
              {t("memory.relatedSection", { count: memory.related.length })}
            </SectionLabel>
            <ListGroup>
              {memory.related.map((item) => (
                <ListRow
                  key={item.hash}
                  onClick={() => onSelectMemory(item.hash)}
                  leading={<Link2 className="size-3.5 text-fg-faint" />}
                  title={item.title}
                  meta={
                    <span className="flex flex-wrap items-center gap-1.5 font-mono text-micro text-fg-faint">
                      <span>{item.hash}</span>
                      <span>·</span>
                      <span>{item.keywords.join(", ")}</span>
                    </span>
                  }
                  trailing={
                    <RelativeTime
                      at={item.updatedAt}
                      className="font-mono text-micro text-fg-faint tabular-nums"
                    />
                  }
                />
              ))}
            </ListGroup>
          </section>
        )}

        <section className="flex flex-col gap-2">
          <SectionLabel>
            {revisions
              ? t("memory.revisionsSectionWithCount", { count: revisions.length })
              : t("memory.revisionsSection")}
          </SectionLabel>
          {loadingRevisions ? (
            <Loading className="py-6" />
          ) : !revisions || revisions.length === 0 ? (
            <Card padding="sm" className="font-mono text-caption text-fg-faint">
              {t("memory.noRevisions")}
            </Card>
          ) : (
            <div className="flex flex-col gap-1.5">
              {revisions.map((rev) => (
                <RevisionRow key={rev.id} projectId={projectId} revision={rev} />
              ))}
            </div>
          )}
        </section>
      </div>

      {editing && (
        <EditMemoryDialog
          projectId={projectId}
          memory={memory}
          tree={tree}
          onClose={() => setEditing(false)}
        />
      )}
    </div>
  );
}
