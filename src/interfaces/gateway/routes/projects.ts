import type { OpenAPIHono } from "@hono/zod-openapi";
import type { TypedResponse } from "hono";
import { streamSSE } from "hono/streaming";
import { DOMAIN_EVENT_TYPES } from "../../../core/events/types.ts";
import type { ProjectManager } from "../../../application/project/manager.ts";
import type { ProjectStats } from "../../../application/project/stats.ts";
import { describeProjectTools } from "../../../application/agent-tools/describe.ts";
import { hookPath } from "./hooks.ts";
import {
  getProjectMetricsRoute,
  getProjectOverviewRoute,
  listProjectHooksRoute,
  listProjectListenersRoute,
  listProjectSkillsRoute,
  listProjectToolsRoute,
  listProjectsRoute,
  projectEventsStreamRoute,
  reloadProjectRoute,
} from "../contracts/projects.ts";
import { createOpenAPIApp } from "../openapi.ts";

export interface ProjectsRouteDeps {
  readonly projects: ProjectManager;
  readonly stats: ProjectStats;
}

export function createProjectsRouter(deps: ProjectsRouteDeps): OpenAPIHono {
  const router = createOpenAPIApp();

  router.openapi(listProjectsRoute, (c) => {
    const defaultRuntime = deps.projects.getDefaultRuntime();
    return c.json(
      {
        projects: deps.projects.list().map((project) => ({
          projectId: project.id,
          displayName: project.displayName,
          description: project.description,
          keywords: project.routing?.keywords ?? [],
          hints: project.routing?.hints ?? [],
          ...(project.repository ? { repository: project.repository.url } : {}),
          runtime: {
            type: project.runtime?.type ?? defaultRuntime,
            ...(project.runtime?.model ? { model: project.runtime.model } : {}),
            ...(project.runtime?.reasoningEffort
              ? { reasoningEffort: project.runtime.reasoningEffort }
              : {}),
          },
        })),
      },
      200,
    );
  });

  router.openapi(reloadProjectRoute, async (c) => {
    const { projectId, kind } = c.req.valid("param");
    return c.json(await deps.projects.reload(projectId, kind), 200);
  });

  router.openapi(listProjectSkillsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const skills = await deps.projects.listSkills(projectId);
    return c.json({ projectId, skills }, 200);
  });

  router.openapi(listProjectToolsRoute, (c) => {
    const { projectId } = c.req.valid("param");
    const tools = describeProjectTools(deps.projects.get(projectId).tools);
    return c.json({ projectId, tools }, 200);
  });

  router.openapi(listProjectHooksRoute, (c) => {
    const { projectId } = c.req.valid("param");
    const hooks = deps.projects
      .get(projectId)
      .hooks.list()
      .map((hook) => ({ ...hook, path: hookPath(projectId, hook.id) }));
    return c.json({ projectId, hooks }, 200);
  });

  router.openapi(listProjectListenersRoute, (c) => {
    const { projectId } = c.req.valid("param");
    const listeners = deps.projects
      .get(projectId)
      .listeners.list()
      .map(({ on, where, ...listener }) => ({
        ...listener,
        on: [...on],
        ...(where
          ? {
              where: Object.fromEntries(
                Object.entries(where).map(([key, value]) => [
                  key,
                  typeof value === "string" ? value : [...value],
                ]),
              ),
            }
          : {}),
      }));
    return c.json({ projectId, listeners }, 200);
  });

  router.openapi(getProjectOverviewRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { limit, refresh } = c.req.valid("query");
    const data = await deps.stats.overview(projectId, {
      limit: limit ?? 5,
      refresh: isSet(refresh),
    });
    return c.json(data, 200);
  });

  router.openapi(getProjectMetricsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { range, tz, refresh } = c.req.valid("query");
    const data = await deps.stats.metrics(projectId, {
      range,
      tz: tz?.trim() || "UTC",
      refresh: isSet(refresh),
    });
    return c.json(data, 200);
  });

  router.openapi(projectEventsStreamRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    deps.projects.get(projectId); // answers 404 for an unknown project
    const subscription = { projectId, types: DOMAIN_EVENT_TYPES };

    return streamSSE(c, async (stream) => {
      const ac = new AbortController();
      stream.onAbort(() => ac.abort());
      const keepAlive = setInterval(() => {
        void stream.write(": keep-alive\n\n").catch(() => ac.abort());
      }, 15_000);

      try {
        await stream.writeSSE({ event: "connected", data: JSON.stringify({ projectId }) });
        for await (const event of deps.projects.eventBus.stream(subscription, {
          signal: ac.signal,
        })) {
          await stream.writeSSE({ id: event.id, event: event.type, data: JSON.stringify(event) });
        }
      } finally {
        clearInterval(keepAlive);
        ac.abort();
      }
    }) as unknown as Response & TypedResponse<string, 200, "text/event-stream">;
  });

  return router;
}

/** Reads a `true`/`1` style query flag. */
function isSet(flag: string | undefined): boolean {
  return flag === "true" || flag === "1";
}
