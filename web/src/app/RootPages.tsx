import { Compass } from "lucide-react";
import { Link, Navigate } from "react-router";
import { useI18n } from "@/lib/i18n";
import { readStored } from "@/lib/storage";
import { useProjects } from "@/queries/projects";
import { buttonVariants } from "@/ui/Button";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { paths } from "./paths";

export const LAST_PROJECT_KEY = "lastProject";

/** `/` opens the project used last, or the first one. */
export function RootRedirect() {
  const { t } = useI18n();
  const { data: projects, isPending } = useProjects();
  if (isPending) return <Loading className="h-dvh" />;
  const last = readStored<string | null>(LAST_PROJECT_KEY, null);
  const target = projects?.find((p) => p.projectId === last) ?? projects?.[0];
  if (!target) {
    return (
      <EmptyState
        className="h-dvh"
        title={t("nav.noProjectsTitle")}
        description={t("nav.noProjectsDescription")}
      />
    );
  }
  return <Navigate to={paths.sessions(target.projectId)} replace />;
}

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <EmptyState
      className="min-h-dvh flex-1"
      icon={<Compass />}
      title={t("nav.notFoundTitle")}
      description={t("nav.notFoundDescription")}
      action={
        <Link to="/" className={buttonVariants({ variant: "secondary" })}>
          {t("common.goHome")}
        </Link>
      }
    />
  );
}
