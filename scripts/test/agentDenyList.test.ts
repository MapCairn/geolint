// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

/** Every npm command that publishes, or changes who may publish, and the aliases npm accepts for some. */
const FORBIDDEN_NPM_COMMANDS = [
  "publish",
  "stage",
  "login",
  "adduser",
  "add-user",
  "trust",
  "dist-tag",
  "dist-tags",
  "unpublish",
  "deprecate",
  "undeprecate",
  "access",
  "owner",
  "author",
  "token",
  "team",
  "profile",
  "org",
  "ogr",
];

/** The shells the deny rules are written for. */
const SHELLS = ["Bash", "PowerShell"] as const;

/** Publishes started through another launcher, a workspace runner or a pinned npx. */
const LAUNCHED_PUBLISH = [
  "pnpm publish",
  "yarn publish",
  "yarn npm publish",
  "yarn workspaces foreach -A npm publish",
  "bun publish",
  "bun publish --tag next --access public",
  "bun --cwd dist publish",
  "bun x npm publish",
  "bun x -- npm publish",
  "bun --bun x npm publish",
  "bun run npm publish",
  "bunx npm publish",
  "bunx npm@latest publish --tag next",
  "bun x npm@11.19.1 publish --tag next",
  "corepack npm publish",
  "npx npm@11 publish",
  "npx -y npm@11.19.1 publish --tag next",
];

/** Commands that tag, release or change the manifest's publish state. */
const RELEASE_STATE_COMMANDS = [
  "npm version patch",
  "npm version 1.0.0 --no-git-tag-version",
  "npm pkg set private=false",
  "npm pkg delete private",
  "bun pm version patch",
  "bun pm version 1.0.0 --no-git-tag-version",
  "bun pm pkg set private=false",
  "bun pm pkg delete private",
  "gh release create v1.0.0",
  "gh release edit v1.0.0 --draft=false",
  "gh release delete v1.0.0",
  "gh release upload v1.0.0 a.tgz",
  "git tag v1.0.0",
  "git tag -a v1.0.0 -m x",
  "git push origin v1.0.0 --tags",
  "git push --tags",
  "git push --follow-tags",
  "git push origin refs/tags/v1.0.0",
  "git push origin tag v1.0.0",
];

/** Ways to approve a deployment, or to start a workflow that publishes. */
const RELEASE_GATE_COMMANDS = [
  "gh api repos/MapCairn/geolint/actions/runs/1/pending_deployments -X POST",
  "gh api graphql -f query='mutation { approveDeployments(input: {}) { clientMutationId } }'",
  "gh workflow run release.yml -f mode=publish-existing",
  "gh api repos/MapCairn/geolint/actions/workflows/release.yml/dispatches -f inputs[mode]=x",
  "gh api -X POST repos/MapCairn/geolint/actions/runs/1/rerun",
];

/** Read-only commands the rules block on purpose, because a `*` matches any text; the guide says so. */
const OVER_BLOCKED = ["git tag --list"];

/** Ways npm runs itself or takes a global flag before the command. */
const WRAPPED_NPM_LAUNCHERS = [
  "npm exec npm",
  "npm exec -- npm",
  "npm x npm",
  "npm --json",
  "npm --prefix=.",
  "npm -w x",
  "npm -C dir",
  "npm explore pkg -- npm",
  "npm explore pkg npm",
  "npx npm",
  "npx -y npm",
  "npx --yes npm",
];

/** Read-only registry queries whose field name is also a command name (`dist-tags`, `author`). */
const REGISTRY_QUERIES = [
  "npm view @mapcairn/geolint dist-tags --json",
  "npm view @mapcairn/geolint author",
  "npm view @mapcairn/geolint time --json",
];

/** Commands the rules must leave alone, so the checks, the smoke test and CI watching keep working. */
const ALLOWED_COMMANDS = [
  "npm install",
  "npm ci --ignore-scripts",
  "npm run lint",
  "npm run smoke",
  "npm pack --dry-run --json",
  "npm whoami",
  "npm logout",
  "npm view @mapcairn/geolint version",
  "npm view @mapcairn/geolint version --json",
  "npm pkg get private",
  "gh release view v1.0.0",
  "gh release list",
  "git ls-remote --tags origin",
  "git push origin chore/x",
  "npx --no-install vitest run",
  "npx npm@11 whoami",
  "bun run build",
  "bun run vitest run src/a.test.ts",
  "bun install --frozen-lockfile --ignore-scripts",
  "bun pm untrusted",
  "bun pm ls",
  "bun pm pack --dry-run",
  "corepack enable",
  "gh pr merge 1 --squash",
  "gh run rerun 123 --failed",
  "gh api repos/MapCairn/geolint/pulls",
];

function npmForms(name: string): string[] {
  return [
    `npm ${name}`,
    `npm ${name} @mapcairn/geolint --dry-run`,
    `npm --workspace=core ${name} --tag next`,
    `npx npm ${name}`,
    `npx -y npm ${name} --tag next`,
    `npx npm@latest ${name}`,
    `npx -y npm@11.19.1 ${name} --tag next`,
    `corepack npm ${name}`,
    `bun x npm ${name}`,
    `bun x -- npm ${name} --tag next`,
    `bun x npm@11.19.1 ${name}`,
    `bun --bun x npm ${name}`,
    `bun run npm ${name}`,
    `bunx npm ${name}`,
    `bunx npm@11.19.1 ${name}`,
    `bunx -- npm ${name} --tag next`,
  ];
}

/** A model of Claude Code's wildcard rules (not its own matcher): `*` matches any text, and a trailing ` *` also matches the bare command. */
function matches(pattern: string, command: string): boolean {
  const escapeText = (text: string) =>
    text.replace(/[.+?^${}()|[\]\\]/g, "\\$&");
  const lone = pattern.split("*").length === 2 && pattern.endsWith(" *");
  const source = lone
    ? `${escapeText(pattern.slice(0, -2))}(?: .*)?`
    : pattern.split("*").map(escapeText).join(".*");
  return new RegExp(`^${source}$`).test(command);
}

const settings = JSON.parse(
  readFileSync(path.join(REPO, ".claude/settings.json"), "utf8"),
) as { permissions: { deny: string[] } };

function denied(shell: string, command: string): boolean {
  const prefix = `${shell}(`;
  return settings.permissions.deny
    .filter((rule) => rule.startsWith(prefix) && rule.endsWith(")"))
    .map((rule) => rule.slice(prefix.length, -1))
    .some((pattern) => matches(pattern, command));
}

describe("the committed deny list for agents", () => {
  describe.each(SHELLS)("%s rules", (shell) => {
    it.each(FORBIDDEN_NPM_COMMANDS.flatMap(npmForms))(
      "denies the npm command %s",
      (command) => {
        expect(denied(shell, command), command).toBe(true);
      },
    );

    it.each(LAUNCHED_PUBLISH)("denies the launcher form %s", (command) => {
      expect(denied(shell, command), command).toBe(true);
    });

    it.each(RELEASE_STATE_COMMANDS)(
      "denies the release state command %s",
      (command) => {
        expect(denied(shell, command), command).toBe(true);
      },
    );

    it.each(RELEASE_GATE_COMMANDS)(
      "denies the release gate command %s",
      (command) => {
        expect(denied(shell, command), command).toBe(true);
      },
    );

    it.each(OVER_BLOCKED)(
      "blocks the read-only command %s on purpose",
      (command) => {
        expect(denied(shell, command), command).toBe(true);
      },
    );

    it.each(
      FORBIDDEN_NPM_COMMANDS.flatMap((name) =>
        WRAPPED_NPM_LAUNCHERS.flatMap((launcher) => [
          `${launcher} ${name}`,
          `${launcher} ${name} @mapcairn/geolint --tag next`,
        ]),
      ),
    )("denies the command through npm's own wrappers: %s", (command) => {
      expect(denied(shell, command), command).toBe(true);
    });

    it.each([...ALLOWED_COMMANDS, ...REGISTRY_QUERIES])(
      "leaves %s alone",
      (command) => {
        expect(denied(shell, command), command).toBe(false);
      },
    );
  });

  it("has no rule for a tool other than Bash and PowerShell", () => {
    const other = settings.permissions.deny.filter(
      (rule) => !SHELLS.some((shell) => rule.startsWith(`${shell}(`)),
    );
    expect(other).toEqual([]);
  });

  it("repeats every Bash rule for PowerShell", () => {
    const inner = (shell: string) =>
      settings.permissions.deny
        .filter((rule) => rule.startsWith(`${shell}(`))
        .map((rule) => rule.slice(shell.length + 1, -1));
    const powershell = new Set(inner("PowerShell"));
    const missing = inner("Bash").filter((pattern) => !powershell.has(pattern));
    expect(missing).toEqual([]);
  });
});
