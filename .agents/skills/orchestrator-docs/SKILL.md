---
name: orchestrator-docs
description: Create or update documentation under docs/ in Agent Orchestrator (architecture, guides, references, design proposals, and ADRs) using the repository templates, keeping indexes in sync, and writing clear, human-readable Chinese docs. Use only when explicitly writing a design doc or ADR, documenting a subsystem, or syncing an existing doc whose described behavior or contract changed—not for routine bug fixes or small internal changes.
---

# Writing Agent Orchestrator documentation

Start from [docs/README.md](../../../docs/README.md) to check the current document map and existing files before adding or editing anything under `docs/`.

Do not create new docs for routine bug fixes or small internal changes. Only touch `docs/` when explicitly asked to write documentation, or when a change alters behavior or contracts already described in an existing `architecture/`, `guides/`, or `references/` file (in which case update only the affected part).

## 1. Choose the document type

| Goal | Path | Template | Maintenance |
| --- | --- | --- | --- |
| Explain how a subsystem works today (boundaries, state, flow, constraints, recovery) | `docs/architecture/<topic>.md` | `docs/templates/architecture.md` | Update alongside implementation changes |
| Explain how to deploy, configure, author project code, or troubleshoot | `docs/guides/<topic>.md` | `docs/templates/guide.md` | Update when workflows change |
| Document exact SDK, config, tool, or API contracts | `docs/references/<topic>.md` | `docs/templates/reference.md` | Keep strictly in sync with code |
| Propose a feature or substantial refactor | `docs/designs/<NN>-<kebab-title>/README.md` | `docs/templates/design-proposal.md` | Mark `Implemented` when done; fold durable behavior into `architecture/` or `references/` |
| Record a single long-lived architectural decision | `docs/designs/adrs/ADR-<NNNN>-<kebab-title>.md` | `docs/templates/adr.md` | Append-only; supersede with a new ADR instead of editing old conclusions |

### Numbering and attachments

- New design proposal: increment from the highest two-digit prefix in `docs/designs/` (e.g. `22-my-feature`).
- New ADR: increment from the highest four-digit prefix in `docs/designs/adrs/` (e.g. `ADR-0001-my-decision.md`).
- Duplicate numeric prefixes from parallel branches are allowed; keep existing directories and files as-is without renumbering.
- Store design-specific diagrams, sample configs, or schemas inside that design's directory and reference them with relative links.

## 2. Metadata rules

Read dates and commit SHAs from the environment rather than guessing:

- Use `date +%F` for dates.
- Use `git rev-parse HEAD` for `Base Commit` (full SHA for designs and ADRs; short SHA is fine for `architecture/`).
- Preserve `Created` and `Base Commit` when editing an existing design or ADR, unless intentionally rebasing the design baseline.
- If a design relies on uncommitted working-tree changes, state that explicitly.

## 3. Readability standards

Write clear, direct Chinese that a human reader can follow without reading every source file:

- **Lead with the summary**: open with 2–4 plain sentences stating what the subject is, what problem it solves, and how it works at a high level.
- **Explain domain terms on first use**: define project-specific terms (e.g. `Origin`, `SessionSlot`, `humanWait`) in plain language when introduced.
- **Use diagrams, tables, and short examples**: prefer Mermaid (`flowchart`, `stateDiagram-v2`, `sequenceDiagram`) for flows and state machines, tables for comparisons and contracts, and short realistic examples instead of pasting whole source files.
- **Omit empty sections**: drop template sections that do not apply.
- **Keep one place per fact**: put mechanics in `architecture/`, contracts in `references/`, and steps in `guides/`, linking between them instead of duplicating tables.
- **Separate current state from plans**: distinguish implemented behavior, known limitations, and proposed changes clearly.
- **Never expose gitignored private projects**: in all tracked/public docs, use `projects/example` or generic placeholders (e.g. `my-app`) for examples. Never mention local gitignored `projects/<id>/` names, repository URLs, internal workflows, secrets, or business details.

## 4. Keep indexes synchronized

- Update `docs/README.md` and the corresponding directory index (`docs/architecture/README.md`, `docs/guides/README.md`, `docs/designs/README.md`, or `docs/designs/adrs/README.md`) whenever adding, moving, renaming, or changing the status of a document.
- When a design proposal is implemented, set its status to `Implemented`, note any divergences in `实现说明`, and update the affected `docs/architecture/*.md` and `docs/references/*.md`.
- Strip template HTML comments (`<!-- ... -->`) before finishing a new document.

## 5. Verification

- Verify all relative links in new/edited docs and updated indexes point to existing files.
- Check that no local gitignored `projects/<id>/` names, repo URLs, or private details leaked into the docs.
- Run `git diff --check`.
- Leave a new or substantially rewritten design proposal uncommitted until the user has reviewed it and asked to commit.
