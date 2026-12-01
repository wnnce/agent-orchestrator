# Reload project modules

Use the API to apply file changes to a registered project. Send a POST request with the configured
Bearer API token when authentication is enabled. Each route takes no request body.

| Route | Files read |
| --- | --- |
| `POST /api/v1/projects/{projectId}/reload/tasks` | Markdown and TypeScript files in `tasks/` |
| `POST /api/v1/projects/{projectId}/reload/hooks` | TypeScript modules in `hooks/` |
| `POST /api/v1/projects/{projectId}/reload/listeners` | TypeScript modules in `listeners/` |
| `POST /api/v1/projects/{projectId}/reload/pipelines` | TypeScript modules in `pipelines/` and their referenced prompt files |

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
- Pipeline runs keep their executable definition through settlement in the current process. See
  [Pipeline SDK](pipeline-sdk.md#8-run-definitions-and-topology-versions) for restart behavior.

The service also loads these files at startup. The API is the only way to reload while it runs.
Each reload evaluates fresh copies of the entry modules and their relative imports inside the
project directory. Shared helpers can live in other project subdirectories. Calls to `import()`
resolve from the source file and load dependencies on first use for that version. Files read
during module initialization, such as a Markdown prompt read relative to `import.meta.url`,
are read again on reload. Repository SDK imports, third-party packages, and `require()` use
Bun's native resolution and shared cache.

Project registration, `project.yaml`, tools, skills, `_global_`, and `projects/.listeners/` use
their existing lifecycle.
