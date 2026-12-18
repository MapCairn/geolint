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
  "pnpm -r publish",
  "pnpm --filter core publish",
  "pnpm exec npm publish",
  "yarn publish",
  "yarn npm publish",
  "yarn workspaces foreach -A npm publish",
  "bun publish",
  "bunx npm publish",
  "bunx npm@latest publish --tag next",
  "corepack npm publish",
  "corepack pnpm publish",
  "npx npm@11 publish",
  "npx -y npm@11.19.1 publish --tag next",
];

/** Commands that tag, release or change the manifest's publish state: allowed, because a request that names the release step authorises it. */
const RELEASE_STATE_COMMANDS = [
  "npm version patch",
  "npm version 1.0.0 --no-git-tag-version",
  "npm pkg set private=false",
  "npm pkg delete private",
  "gh release create v1.0.0",
  "gh release edit v1.0.0 --draft=false",
  "gh release upload v1.0.0 a.tgz",
  "git tag v1.0.0",
  "git tag -a v1.0.0 -m x",
  "git push origin v1.0.0 --tags",
  "git push --tags",
  "git push --follow-tags",
  "git push origin refs/tags/v1.0.0",
  "git push origin tag v1.0.0",
  "gh pr create --title x --body y",
  "gh pr merge 1 --squash",
  "gh run watch 123",
  "gh release view v1.0.0",
];

/** Ways to start a workflow that publishes, and the release removal: always refused. */
const RELEASE_GATE_COMMANDS = [
  "gh release delete v1.0.0",
  "gh workflow run release.yml -f mode=publish-existing",
  "gh api repos/MapCairn/geolint/actions/workflows/release.yml/dispatches -f inputs[mode]=x",
];

/** Ways to approve or reject a deployment, or to rerun a run: allowed for the same reason. */
const DEPLOYMENT_COMMANDS = [
  "gh api repos/MapCairn/geolint/actions/runs/1/pending_deployments -X POST",
  "gh api graphql -f query='mutation { approveDeployments(input: {}) { clientMutationId } }'",
  "gh api -X POST repos/MapCairn/geolint/actions/runs/1/rerun",
];

/** Read-only commands the allow rules also match, because a `*` matches any text. */
const OVER_MATCHED = ["git tag --list"];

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

/** Commands the deny rules must leave alone, so the checks, the smoke test and CI watching keep working. */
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
  "gh release list",
  "git ls-remote --tags origin",
  "git push origin chore/x",
  "npx --no-install vitest run",
  "npx npm@11 whoami",
  "pnpm run build",
  "corepack enable",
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
    `pnpm exec npm ${name}`,
    `pnpm exec -- npm ${name} --tag next`,
    `pnpm dlx npm@11.19.1 ${name}`,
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
) as { permissions: { deny: string[]; allow: string[]; ask?: string[] } };

function denied(shell: string, command: string): boolean {
  return listed(settings.permissions.deny, shell, command);
}

function allowed(shell: string, command: string): boolean {
  return listed(settings.permissions.allow, shell, command);
}

function listed(rules: string[], shell: string, command: string): boolean {
  const prefix = `${shell}(`;
  return rules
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

    it.each([
      ...RELEASE_STATE_COMMANDS,
      ...DEPLOYMENT_COMMANDS,
      ...OVER_MATCHED,
    ])("allows %s", (command) => {
      expect(allowed(shell, command), command).toBe(true);
      expect(denied(shell, command), command).toBe(false);
    });

    it.each([
      ...RELEASE_GATE_COMMANDS,
      "gh release delete v1.0.0 --yes",
      "gh api repos/MapCairn/geolint/dispatches -f event_type=x",
    ])("denies the release gate command %s", (command) => {
      expect(denied(shell, command), command).toBe(true);
    });

    it.each([
      "gh pr merge 12 --squash --admin",
      "gh pr merge --admin 12",
      "git push --force origin main",
      "git push origin main --force",
      "git push -f origin main",
      "git push origin +main",
      "git push origin :refs/tags/v1.0.0",
      "git push origin --delete v1.0.0",
    ])("denies the branch-rule bypass %s", (command) => {
      expect(denied(shell, command), command).toBe(true);
    });

    it.each([
      "gh pr merge 12 --squash --match-head-commit abc123",
      "git push --force-with-lease origin feat/x:feat/x",
      "git push -u origin chore/release-v2.0.0",
      "git push origin v2.0.0",
      "git push origin --delete feat/old",
    ])("still allows the ordinary command %s", (command) => {
      expect(denied(shell, command), command).toBe(false);
    });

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

  it("allows only Bash and PowerShell rules, and denies only those and Read", () => {
    const outside = (rules: string[], tools: readonly string[]) =>
      rules.filter(
        (rule) => !tools.some((tool) => rule.startsWith(`${tool}(`)),
      );
    expect(outside(settings.permissions.allow, SHELLS)).toEqual([]);
    expect(outside(settings.permissions.deny, [...SHELLS, "Read"])).toEqual([]);
  });

  it("asks about nothing: a step is allowed or denied", () => {
    expect(settings.permissions.ask ?? []).toEqual([]);
  });

  it.each(["deny", "allow"] as const)(
    "repeats every Bash %s rule for PowerShell",
    (list) => {
      const inner = (shell: string) =>
        settings.permissions[list]
          .filter((rule) => rule.startsWith(`${shell}(`))
          .map((rule) => rule.slice(shell.length + 1, -1));
      const powershell = new Set(inner("PowerShell"));
      const missing = inner("Bash").filter(
        (pattern) => !powershell.has(pattern),
      );
      expect(missing).toEqual([]);
    },
  );
});
