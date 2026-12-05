# Reload project modules

Use the API to apply file changes to a registered project. Send a POST request with the configured
Bearer API token when authentication is enabled. Each route takes no request body.

| Route | Files read |
| --- | --- |
| `POST /api/v1/projects/{projectId}/reload/tasks` | Markdown and TypeScript files in `tasks/` |
| `POST /api/v1/projects/{projectId}/reload/hooks` | TypeScript modules in `hooks/` |
| `POST /api/v1/projects/{projectId}/reload/listeners` | TypeScript modules in `listeners/` |
| `POST /api/v1/projects/{projectId}/reload/pipelines` | TypeScript modules in `pipelines/` and their referenced prompt files |
| `POST /api/v1/projects/{projectId}/reload/extensions` | TypeScript modules in `extensions/` and the shared `projects/.extensions/` |
| `POST /api/v1/projects/{projectId}/reload/memory` | The project memory tables in the database; `loadedCount` is the number of memories |

A successful response returns HTTP 200 with `projectId`, `kind`, and `loadedCount`. For example,
reloading two hooks for `demo` returns:

```json
{ "projectId": "demo", "kind": "hooks", "loadedCount": 2 }
```

The new list and definitions are available by the time the response returns. Deleted definitions
leave the list. Invalid files and duplicate IDs are logged and skipped, and `loadedCount` counts
the definitions that loaded, including disabled tasks or pipelines. A directory scan or pipeline
revision write that fails leaves the previously published definitions in use. Fix the problem and
send the request again.

Pending requests for the same project and kind share one load and its result. Different kinds in
one project run in request order. Different projects can reload independently.

- Tasks use the last published definitions for manual and scheduled runs. Reload updates cron
  schedules. Queued and running tasks keep their handler or prompt.
- Hook requests and listener deliveries keep the definition accepted at dispatch. Listener
  statistics and per-subject ordering carry across reloads for the same listener ID.
- Extensions apply from the next turn on; a turn being prepared keeps the extensions it started
  with. The tools extensions bring are replaced with them. See [Extensions](extensions.md).
- Memory reload rebuilds the in-memory snapshot of the project memory after the writes queued
  before it; reads keep using the previous snapshot until the new one is ready. Use it after
  changing the memory tables directly. See [Project memory](project-memory.md).
- Pipeline runs keep their executable definition through settlement in the current process. See
  [Pipeline SDK](pipeline-sdk.md#8-run-definitions-and-topology-versions) for restart behavior.

The service also loads these files at startup. The API is the only way to reload while it runs.

## Supported module patterns

Project modules are ESM TypeScript and use static `import` for dependencies. Each load evaluates
fresh copies of entry modules and their project-local relative static imports, including helpers in
other project subdirectories. Top-level prompt reads run again on reload. Resolve prompt paths
against the source file using `import.meta.url`, `import.meta.dir`, `import.meta.path`,
`import.meta.dirname`, or `import.meta.filename`. Repository SDK imports and third-party packages
use the process's shared module cache.

## Outside the reload contract

- Relative `import()` specifiers constructed at runtime.
- Project-local CommonJS and `createRequire` in project modules.
- Shared mutable module-level state across module kinds or across reloads. Manage project state
  through `ctx` or the store.

Project registration, `project.yaml`, tools, skills, `_global_`, and `projects/.listeners/` use
their existing lifecycle.
