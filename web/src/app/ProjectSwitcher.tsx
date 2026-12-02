import { Check, ChevronsUpDown, FolderGit2 } from "lucide-react";
import { useState } from "react";
import { useMatches, useNavigate } from "react-router";
import { cn } from "@/lib/cn";
import { type ThemeMode, useTheme } from "@/lib/theme";
import { SectionLabel } from "@/ui/Card";
import { SegmentedControl } from "@/ui/SegmentedControl";
import { useCurrentProject, useProjects } from "@/queries/projects";
import { Drawer } from "@/ui/Drawer";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { type RouteHandle, TAB_PATH } from "./paths";

function useSwitchProject() {
  const navigate = useNavigate();
  const matches = useMatches();
  const tab = (matches.at(-1)?.handle as RouteHandle | undefined)?.tab ?? "sessions";
  return (projectId: string) => navigate(TAB_PATH[tab](projectId));
}

function projectName(p: { displayName?: string; projectId: string }): string {
  return p.displayName || p.projectId;
}

/** Desktop: a menu in the top bar. */
export function ProjectMenu() {
  const project = useCurrentProject();
  const { data: projects = [] } = useProjects();
  const switchTo = useSwitchProject();
  return (
    <DropdownMenu
      align="start"
      trigger={
        <button
          type="button"
          className="flex h-control max-w-64 cursor-pointer items-center gap-2 rounded-md px-2 text-body font-medium outline-none hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-focus"
        >
          <FolderGit2 className="size-4 shrink-0 text-fg-muted" />
          <span className="truncate">{projectName(project)}</span>
          <ChevronsUpDown className="size-4 shrink-0 text-fg-faint" />
        </button>
      }
      items={projects.map((p) => ({
        label: projectName(p),
        icon: <Check className={cn(p.projectId !== project.projectId && "invisible")} />,
        onSelect: () => switchTo(p.projectId),
      }))}
    />
  );
}

/** Phones: a button in the page header that opens a drawer of projects. */
export function ProjectDrawerButton() {
  const project = useCurrentProject();
  const { data: projects = [] } = useProjects();
  const switchTo = useSwitchProject();
  const [open, setOpen] = useState(false);
  const { mode, setMode } = useTheme();
  return (
    <>
      <button
        type="button"
        aria-label={`Project: ${projectName(project)}. Switch project`}
        onClick={() => setOpen(true)}
        className="flex size-control cursor-pointer items-center justify-center rounded-md bg-accent-soft text-small font-semibold text-accent-text uppercase outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {projectName(project).slice(0, 2)}
      </button>
      <Drawer open={open} onOpenChange={setOpen} title="Projects">
        <div className="px-4 pb-4">
          <ListGroup>
            {projects.map((p) => (
              <ListRow
                key={p.projectId}
                title={projectName(p)}
                meta={p.summary || p.projectId}
                active={p.projectId === project.projectId}
                trailing={
                  p.projectId === project.projectId ? (
                    <Check className="size-4 text-accent-text" />
                  ) : undefined
                }
                onClick={() => {
                  setOpen(false);
                  switchTo(p.projectId);
                }}
              />
            ))}
          </ListGroup>
          <SectionLabel className="mt-6 mb-2">Appearance</SectionLabel>
          <SegmentedControl<ThemeMode>
            label="Theme"
            value={mode}
            onValueChange={setMode}
            items={[
              { value: "system", label: "System" },
              { value: "light", label: "Light" },
              { value: "dark", label: "Dark" },
            ]}
          />
        </div>
      </Drawer>
    </>
  );
}
