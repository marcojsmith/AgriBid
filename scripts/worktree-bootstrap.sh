#!/usr/bin/env bash
# Makes a fresh git worktree ready to work in. Safe to run again.
# Usage: bun run worktree:bootstrap
# Run through a git alias so that Windows uses Git's bash, not WSL's.
set -euo pipefail

root=$(git rev-parse --show-toplevel)
cd "$root"
# The first entry of the list is always the main checkout.
main=$(git worktree list --porcelain | sed -n '1s/^worktree //p')

if [[ -f .env.local ]]; then
  env_state="kept"
elif [[ -f "$main/.env.local" ]]; then
  cp "$main/.env.local" .env.local
  env_state="copied"
else
  env_state="missing (none in the main checkout)"
fi

# Left behind by an install that failed or was interrupted.
unfinished="$(git rev-parse --git-dir)/bootstrap-unfinished"

if [[ ! -d node_modules || -e "$unfinished" || bun.lock -nt node_modules ]]; then
  touch "$unfinished"
  bun install --frozen-lockfile
  # An install that changes nothing leaves the folder's time as it was.
  touch node_modules
  rm "$unfinished"
  deps_state="installed"
else
  deps_state="up to date"
fi

echo "worktree ready: .env.local $env_state, dependencies $deps_state"
