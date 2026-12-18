# Releasing

How `@mapcairn/geolint` is released: what the `release` skill and the release workflow do, and the steps only the maintainer takes. A request that names a release step authorises an agent to take it and the steps after it (`AGENTS.md`, "Autonomy"); an agent follows the flow below and reports once at the end.

## How a release works

1. A **Release pull request** changes the version in `package.json`, `src/engine/version.ts` and `pnpm-lock.yaml` and adds a `## <version>` section to `CHANGELOG.md`. The `release` skill prepares it; its title is `chore(release): v<version>`. It is merged like any pull request, once the required checks are green.
2. The tag `v<version>` on the merge commit is pushed. A tag is the only thing that starts `.github/workflows/release.yml`: no merge, pull request or manual run does.
3. The workflow has three jobs:
   - `verify` reads the tag against `package.json` (`scripts/release/verifyRelease.mjs decide`), checks that the tagged commit is on `main` and that npm is 11.5.1 or later (trusted publishing needs it), runs `npm run check`, packs the tarball once, writes the release notes from `CHANGELOG.md`, checks what it holds (name, version, `private`, files) and records its SHA-256 digest.
   - `npm` is the only job with the OIDC permission and the `npm` environment. It waits for a required reviewer, checks the tarball it downloaded against the recorded digest and publishes that file with provenance and no stored token. A version with a prerelease part (`1.3.0-rc.1`) goes to the `next` dist-tag, any other to `latest`.
   - `github-release` creates the GitHub release from those notes and attaches the tarball.

The tag, the version in `package.json` and the heading in `CHANGELOG.md` must agree, or `verify` fails before anything is uploaded. A `package.json` that sets `private` fails `verify` at the tarball check, and `npm` and `github-release` do not run.

## The checks

`scripts/release/verifyRelease.mjs` holds the logic and `scripts/test/verifyRelease.test.ts` tests it. `scripts/test/releaseWorkflow.test.ts` pins the shape of the workflow: it starts only from a tag, holds no permission at the top, pins every action by commit SHA, keeps tokens out of shell text, and has the publish step, the OIDC permission and the environment in the `npm` job alone. To check a build by hand, run `npm run check`, pack into a scratch folder with `npm pack --ignore-scripts --pack-destination <folder>`, and run `node scripts/release/verifyRelease.mjs tarball <folder> <version>`.

## Before and after a release

Two read-only commands report on a release. Neither publishes, tags, logs in or changes who may publish, and neither touches the workflow or the repository settings.

- `pnpm run release:check` (after `pnpm run build`) reads the version in `package.json`, `src/engine/version.ts` and the `CHANGELOG.md` section, whether the tag `v<version>` exists locally or on the remote, what `npm pack --dry-run` would ship and its size, what the registry already holds, and, where `gh` can read it, whether the `npm` environment has a required reviewer and allows a `v*` tag. It exits non-zero on a disagreement, an existing tag, a missing `dist` or a version already published, and ends with a "Left for you" line: it does not run lint, the tests, the build or the smoke test (`pnpm run check` does), and it cannot see the trusted publisher or the tag ruleset.
- `pnpm run release:verify-published <version> [<tarball-folder>]`, run after the `npm` job, installs that version from the registry into a throwaway folder outside the repository, runs the installed `geolint` command on a clean and a dirty fixture, checks `npm audit signatures` (the real signature check), that the registry lists a provenance attestation (the repository and workflow in it are not read) and the dist-tag (`latest`, or `next` for a prerelease). With the folder of the release tarball it also compares the registry's `dist.integrity` and `dist.shasum` with that release asset, so the bytes on npm are the asset's; the workflow does not attest the asset, so this shows the files are the same, not who built them. It runs the installed package, which is code published to npm, so it stops before the install if the digests or the provenance listing fail, and before running it if the signature audit fails; it runs with no tokens, no `NODE_OPTIONS` and home folders in the throwaway folder, and pins the npm registry.

Their tests are `scripts/test/releaseCheck.test.ts` and `scripts/test/verifyPublished.test.ts`.

## Steps that stay with the maintainer

Done once, for the first release:

- Make the first upload of the package by hand from the verified tarball, signed in with two-factor authentication. npm does not accept a trusted publisher for a package that does not exist yet.
- Link the trusted publisher: this repository, the workflow file `release.yml` and the environment `npm`.
- Create the `npm` environment with a required reviewer. If its deployment rule allows only `main`, a tag-triggered job can never deploy: allow `v*` tags too.
- Add a ruleset for `v*` tags, turn on immutable releases, and make the checks on `main` required.

## For every release

When the request names the release, an agent takes these steps in order, with no further question:

1. Merge the Release pull request (`gh pr merge --squash`, with the full head sha) when the required checks are green.
2. Push the tag `v<version>` on the merge commit.
3. Approve the `npm` deployment of that run, in its list of pending deployments (`gh api` on `pending_deployments`). Reject it instead if the request says so or `verify` shows a fault.
4. When the run ends, run `pnpm run release:verify-published <version> <folder>` with the release tarball (`gh release download v<version> --pattern "*.tgz" --dir <folder>`), check the GitHub release against the `CHANGELOG.md` section, and report.

An agent never publishes by hand: the `npm` job does, from the tag.

## When a release goes wrong

- If `verify` fails, nothing was published. Fix the cause in a pull request, then delete the tag and push it again on the new merge commit. Deleting a remote tag is the maintainer's step.
- If `npm` published and `github-release` failed, create the release by hand from the same `CHANGELOG.md` section. Do not publish the version again: npm does not allow it.
- A published version stays published. To retract one, publish a fixed version, and deprecate the bad one by hand.
