# Example Repository

A repository that runs Agent Orchestrator, laid out the way your own one is: it depends on the
`agent-orchestrator` package and holds the service configuration and the projects.

```text
orchestrator.config.ts   service configuration (defineConfig)
.env                     secrets the configuration reads (copy .env.example)
projects/
  AGENTS.md              prompt of the read-only global workspace
  .skills/ .listeners/ .extensions/   shared by every project (optional)
  example/               a project: project.ts, tasks/, pipelines/, tools/, ...
```

```bash
bun install
bun run check   # load everything, report what fails
bun run start   # http://localhost:7070
```

Here the package comes from this repository's workspace. Elsewhere, see the deployment guide.
