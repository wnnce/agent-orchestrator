import { Check, ChevronsUpDown, FolderKanban } from "lucide-react";
import { useState } from "react";
import { useMatches, useNavigate } from "react-router";
import { cn } from "@/lib/cn";
import { type ThemeMode, useTheme } from "@/lib/theme";
import { useIsDesktop } from "@/lib/useBreakpoint";
import { useCurrentProject, useProjects } from "@/queries/projects";
import { SectionLabel } from "@/ui/Card";
import { Drawer } from "@/ui/Drawer";
import { DropdownMenu } from "@/ui/DropdownMenu";
import { ListGroup, ListRow } from "@/ui/ListRow";
import { SegmentedControl } from "@/ui/SegmentedControl";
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

function DesktopProjectMenu() {
  const project = useCurrentProject();
  const { data: projects = [] } = useProjects();
  const switchTo = useSwitchProject();
  return (
    <div className="flex items-center gap-1.5">
      <DropdownMenu
        align="start"
        trigger={
          <button
            type="button"
            className="flex h-7 max-w-44 cursor-pointer items-center gap-1.5 rounded-sm px-2 text-small font-medium text-fg-muted transition-colors outline-none hover:bg-surface-hover hover:text-fg focus-visible:ring-2 focus-visible:ring-focus"
          >
            <FolderKanban className="size-3.5 shrink-0 text-fg-faint" />
            <span className="truncate">{projectName(project)}</span>
            <ChevronsUpDown className="size-3 shrink-0 text-fg-faint" />
          </button>
        }
        items={projects.map((p) => ({
          label: projectName(p),
          icon: <Check className={cn(p.projectId !== project.projectId && "invisible")} />,
          onSelect: () => switchTo(p.projectId),
        }))}
      />
      <span className="font-mono text-caption text-border-strong select-none">/</span>
    </div>
  );
}

function MobileProjectDrawer() {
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
        className="flex h-control-sm cursor-pointer items-center gap-1.5 rounded-sm border border-border bg-surface px-2 font-mono text-caption font-semibold text-fg uppercase transition-colors outline-none hover:border-border-strong focus-visible:ring-2 focus-visible:ring-focus"
      >
        <svg
          aria-hidden
          className="size-2.5 shrink-0 fill-current"
          viewBox="0 0 76 65"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path d="M37.5274 0L75.0548 65H0L37.5274 0Z" />
        </svg>
        <span className="max-w-20 truncate">{project.projectId}</span>
        <ChevronsUpDown className="size-3 shrink-0 text-fg-faint" />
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
                    <Check className="size-4 text-fg" />
                  ) : undefined
                }
                onClick={() => {
                  setOpen(false);
                  switchTo(p.projectId);
                }}
              />
            ))}
          </ListGroup>
          <SectionLabel className="mt-5 mb-2">Appearance</SectionLabel>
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

/**
 * Leading project switcher for top-level pages: inline `Project /` dropdown on desktop, drawer
 * trigger with appearance controls on phones.
 */
export function ProjectLead() {
  return useIsDesktop() ? <DesktopProjectMenu /> : <MobileProjectDrawer />;
}
