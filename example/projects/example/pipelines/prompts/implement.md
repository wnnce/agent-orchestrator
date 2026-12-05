# Implement ({{project.displayName}})

Implement the approved design (or address upstream rejection feedback) in the shared worktree and run local tests.

- Call `pipeline_next` with `summary` and `content` when finished.
- Call `pipeline_prev` targeting `design` if the design needs revision.
- Call `pipeline_request_input` with `fields` if you need a decision from a person before you can go on.
