# Example Project

A project of the example repository: one of each kind of project code the orchestrator loads.

| Path           | What it is                                                                       |
| -------------- | -------------------------------------------------------------------------------- |
| `project.ts`   | The project's settings (`defineProject`); the directory name is the project id   |
| `.env.example` | Copy to `.env`: variables `project.ts` reads, also given to agents and `ctx.env` |
| `tasks/`       | Scheduled tasks: Markdown agent tasks and TypeScript tasks                       |
| `pipelines/`   | Pipelines and their node handlers and prompts                                    |
| `tools/`       | Agent tools                                                                      |
| `hooks/`       | HTTP hooks under `/hooks/example/<hookId>`                                       |
| `listeners/`   | Listeners on the domain event bus                                                |
| `extensions/`  | Extensions that take part in every turn                                          |
| `.skills/`     | Skills mounted into the project's agent sessions                                 |
| `scripts/`     | `init.sh` / `sync.sh` lifecycle scripts for the project's repository             |

To start another project, copy this directory under `projects/` with the new project's id as
its name, and edit its `project.ts`.
