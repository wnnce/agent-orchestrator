#!/usr/bin/env bash
# Checks a packed package the way a project repository uses it: a copy of example/ that depends
# on the tarball instead of the workspace, installed, type-checked and loaded with
# `orchestrator check`. Project repositories type-check the package's TypeScript source, so this
# catches what the workspace hides, such as a type package only installed as a devDependency.
#
#   scripts/check-package.sh <agent-orchestrator-X.Y.Z.tgz>
set -euo pipefail

[ $# -eq 1 ] && [ -f "$1" ] || { echo "usage: $0 <package.tgz>" >&2; exit 2; }
tarball=$(realpath "$1")
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT

tar -C "$root/example" --exclude=node_modules -cf - . | tar -C "$dir" -xf -
cd "$dir"
bun pm pkg set "dependencies.agent-orchestrator=file:$tarball"
bun install
bun run typecheck
bun run check
