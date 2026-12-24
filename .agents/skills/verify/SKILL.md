---
name: verify
description: See a geolint change work from a fresh clone, headless and with test data only. Use to confirm a change in the built command or the library, not only in unit tests, before calling it done or opening a pull request.
---

# Verify

1. Install: `pnpm install --frozen-lockfile` (add `--ignore-scripts` in a git worktree, where lefthook cannot install).
2. Run the fast checks: `pnpm run lint`, `pnpm run typecheck` and `pnpm run test`.
3. Build with `pnpm run build`, then exercise the changed part through the built command. For a rule: `node dist/cli/bin.js fixtures/<rule-id>/fail.geojson` must report the rule id, and the same command on `pass.geojson` must not. A fixture isolates one rule, so other rules may report on either file and the exit code alone proves nothing (a rule whose fixture folder has an `options.json` needs those options too: `coordinate-order` and `region-mismatch` take `--region ZA`). For a repair, copy the failing fixture to a temporary folder, run it there with `--fix` and read the result: never write into `fixtures/`.
4. Try something that should fail: a file that does not exist or an unknown option (both exit 3), or break the behavior on purpose, watch its test go red, then undo the edit.
5. Show the commands and their output in the report. A change to the packed files, the manifest or the command also needs `pnpm run smoke` and `pnpm run pack:lint` (`AGENTS.md`, "Definition of done").
