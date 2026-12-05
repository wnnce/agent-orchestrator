import { MoreHorizontal, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import type { SessionRoute } from "@/api/types";
import { useI18n } from "@/lib/i18n";
import { useDeleteSession, useRenameSession } from "@/queries/sessions";
import { Button } from "@/ui/Button";
import { confirm } from "@/ui/confirm";
import { Dialog } from "@/ui/Dialog";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { IconButton } from "@/ui/IconButton";
import { Input } from "@/ui/Input";
import { sessionTitle } from "./sessionInfo";

function RenameDialog({ session, onClose }: { session: SessionRoute; onClose: () => void }) {
  const { t } = useI18n();
  const [title, setTitle] = useState(session.title ?? "");
  const rename = useRenameSession(session.projectId);
  const submit = () => {
    const clean = title.trim();
    if (!clean) return;
    rename.mutate({ sessionId: session.sessionId, title: clean }, { onSuccess: onClose });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => !open && onClose()}
      title={t("sessions.renameTitle")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            variant="primary"
            loading={rename.isPending}
            disabled={!title.trim()}
            onClick={submit}
          >
            {t("common.save")}
          </Button>
        </>
      }
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Input
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          aria-label={t("sessions.titleFieldAria")}
          maxLength={255}
        />
      </form>
    </Dialog>
  );
}

/** The `⋯` menu of a session: rename and delete. */
export function SessionActions({
  session,
  onDeleted,
}: {
  session: SessionRoute;
  onDeleted?: () => void;
}) {
  const { t } = useI18n();
  const [renaming, setRenaming] = useState(false);
  const remove = useDeleteSession(session.projectId);
  return (
    <>
      <DropdownMenu
        trigger={
          <IconButton
            label={t("sessions.actionsAria")}
            icon={<MoreHorizontal />}
            size="sm"
            tooltip={false}
          />
        }
        items={[
          { label: t("sessions.rename"), icon: <Pencil />, onSelect: () => setRenaming(true) },
          {
            label: t("common.delete"),
            icon: <Trash2 />,
            danger: true,
            onSelect: async () => {
              const ok = await confirm({
                title: t("sessions.deleteConfirmTitle", { title: sessionTitle(session) }),
                description: t("sessions.deleteConfirmDescription"),
                confirmLabel: t("common.delete"),
                danger: true,
              });
              if (ok) remove.mutate(session.sessionId, { onSuccess: onDeleted });
            },
          },
        ]}
      />
      {renaming && <RenameDialog session={session} onClose={() => setRenaming(false)} />}
    </>
  );
}
