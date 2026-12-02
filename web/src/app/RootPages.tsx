import { Compass } from "lucide-react";
import { Link, Navigate } from "react-router";
import { readStored } from "@/lib/storage";
import { useProjects } from "@/queries/projects";
import { buttonVariants } from "@/ui/Button";
import { EmptyState, Loading } from "@/ui/EmptyState";
import { paths } from "./paths";

export const LAST_PROJECT_KEY = "lastProject";

/** `/` opens the project used last, or the first one. */
export function RootRedirect() {
  const { data: projects, isPending } = useProjects();
  if (isPending) return <Loading className="h-dvh" />;
  const last = readStored<string | null>(LAST_PROJECT_KEY, null);
  const target = projects?.find((p) => p.projectId === last) ?? projects?.[0];
  if (!target) {
    return (
      <EmptyState
        className="h-dvh"
        title="No projects configured"
        description="Add a project under projects/ and reload the service."
      />
    );
  }
  return <Navigate to={paths.sessions(target.projectId)} replace />;
}

export function NotFoundPage() {
  return (
    <EmptyState
      className="min-h-dvh flex-1"
      icon={<Compass />}
      title="Page not found"
      description="The link is wrong or what it pointed to is gone."
      action={
        <Link to="/" className={buttonVariants({ variant: "secondary" })}>
          Go home
        </Link>
      }
    />
  );
}
