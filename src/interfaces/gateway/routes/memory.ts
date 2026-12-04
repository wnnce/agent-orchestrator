import type { OpenAPIHono } from "@hono/zod-openapi";
import type { ProjectManager } from "../../../application/project/manager.ts";
import {
  createMemoryCategoryRoute,
  deleteMemoryNodeRoute,
  deleteMemoryRoute,
  getMemoryMetricsRoute,
  getMemoryRoute,
  getMemoryTreeRoute,
  listMemoriesRoute,
  listMemoryRevisionsRoute,
  mergeMemoryNodeRoute,
  updateMemoryNodeRoute,
  updateMemoryRoute,
} from "../contracts/memory.ts";
import { createOpenAPIApp } from "../openapi.ts";

export interface MemoryRouteDeps {
  readonly projects: ProjectManager;
}

/** People's access to a project's memory: browsing, correcting and the recall metrics. */
export function createMemoryRouter(deps: MemoryRouteDeps): OpenAPIHono {
  const router = createOpenAPIApp();
  const memory = (projectId: string) => deps.projects.memory(projectId);

  router.openapi(getMemoryTreeRoute, (c) => {
    const { projectId } = c.req.valid("param");
    return c.json(memory(projectId).tree(), 200);
  });

  router.openapi(createMemoryCategoryRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { name, description } = c.req.valid("json");
    return c.json(await memory(projectId).createCategory(name, description), 201);
  });

  router.openapi(updateMemoryNodeRoute, async (c) => {
    const { projectId, name } = c.req.valid("param");
    return c.json(await memory(projectId).updateNode(name, c.req.valid("json")), 200);
  });

  router.openapi(mergeMemoryNodeRoute, async (c) => {
    const { projectId, name } = c.req.valid("param");
    const { into } = c.req.valid("json");
    return c.json(await memory(projectId).mergeNode(name, into), 200);
  });

  router.openapi(deleteMemoryNodeRoute, async (c) => {
    const { projectId, name } = c.req.valid("param");
    await memory(projectId).deleteNode(name);
    return c.body(null, 204);
  });

  router.openapi(listMemoriesRoute, (c) => {
    const { projectId } = c.req.valid("param");
    const { query, keyword, status, limit, offset } = c.req.valid("query");
    const page = memory(projectId).list({
      query,
      keyword,
      status,
      limit: limit ?? 50,
      offset: offset ?? 0,
    });
    return c.json(page, 200);
  });

  router.openapi(getMemoryRoute, (c) => {
    const { projectId, hash } = c.req.valid("param");
    return c.json(memory(projectId).get(hash), 200);
  });

  router.openapi(updateMemoryRoute, async (c) => {
    const { projectId, hash } = c.req.valid("param");
    return c.json(await memory(projectId).edit(hash, c.req.valid("json")), 200);
  });

  router.openapi(deleteMemoryRoute, async (c) => {
    const { projectId, hash } = c.req.valid("param");
    const { version } = c.req.valid("query");
    await memory(projectId).delete(hash, version);
    return c.body(null, 204);
  });

  router.openapi(listMemoryRevisionsRoute, async (c) => {
    const { projectId, hash } = c.req.valid("param");
    return c.json({ revisions: await memory(projectId).revisions(hash) }, 200);
  });

  router.openapi(getMemoryMetricsRoute, async (c) => {
    const { projectId } = c.req.valid("param");
    const { days } = c.req.valid("query");
    return c.json(await memory(projectId).metrics(days ?? 30), 200);
  });

  return router;
}
