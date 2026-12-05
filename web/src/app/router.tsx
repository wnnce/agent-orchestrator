import { createBrowserRouter, Navigate, type RouteObject } from "react-router";
import type { RouteHandle } from "./paths";
import { NotFoundPage, RootRedirect } from "./RootPages";
import { ProjectLayout } from "./ProjectLayout";

const root = (tab: RouteHandle["tab"]): RouteHandle => ({ tab, depth: "root" });
const detail = (tab: RouteHandle["tab"]): RouteHandle => ({ tab, depth: "detail" });

export const routes: RouteObject[] = [
  { path: "/", element: <RootRedirect /> },
  {
    path: "/:projectId",
    element: <ProjectLayout />,
    children: [
      { index: true, element: <Navigate to="sessions" replace /> },
      {
        path: "project",
        handle: root("overview"),
        lazy: async () => ({
          Component: (await import("@/features/project/OverviewPage")).OverviewPage,
        }),
      },
      {
        path: "sessions",
        handle: root("sessions"),
        lazy: async () => ({
          Component: (await import("@/features/sessions/SessionsPage")).SessionsPage,
        }),
      },
      {
        path: "sessions/:sessionId",
        handle: detail("sessions"),
        lazy: async () => ({
          Component: (await import("@/features/sessions/SessionPage")).SessionPage,
        }),
      },
      {
        path: "pipelines/:pipelineId?",
        handle: root("pipelines"),
        lazy: async () => ({
          Component: (await import("@/features/pipelines/PipelinesPage")).PipelinesPage,
        }),
      },
      {
        path: "pipelines/:pipelineId/runs/:runId",
        handle: detail("pipelines"),
        lazy: async () => ({ Component: (await import("@/features/pipelines/RunPage")).RunPage }),
      },
      {
        path: "tasks",
        handle: root("tasks"),
        lazy: async () => ({ Component: (await import("@/features/tasks/TasksPage")).TasksPage }),
      },
      {
        path: "tasks/:taskId/:executionId?",
        handle: detail("tasks"),
        lazy: async () => ({ Component: (await import("@/features/tasks/TasksPage")).TasksPage }),
      },
      {
        path: "memory",
        handle: root("memory"),
        lazy: async () => ({
          Component: (await import("@/features/memory/MemoryPage")).MemoryPage,
        }),
      },
      {
        path: "memory/:hash",
        handle: detail("memory"),
        lazy: async () => ({
          Component: (await import("@/features/memory/MemoryPage")).MemoryPage,
        }),
      },
      {
        path: "jobs",
        handle: root("jobs"),
        lazy: async () => ({ Component: (await import("@/features/jobs/JobsPage")).JobsPage }),
      },
      { path: "*", element: <NotFoundPage /> },
    ],
  },
  { path: "*", element: <NotFoundPage /> },
];

export function createAppRouter() {
  return createBrowserRouter(routes);
}
