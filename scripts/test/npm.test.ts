// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import {
  isNotFound,
  isolatedEnvironment,
  parseView,
  sandboxEnvironment,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../release/npm.mjs";

const LEAKY = {
  PATH: "/bin",
  SystemRoot: "C:\\Windows",
  TEMP: "/t",
  LANG: "en_GB.UTF-8",
  HOME: "/home/real",
  NODE_AUTH_TOKEN: "x",
  GH_TOKEN: "x",
  GITHUB_TOKEN: "x",
  NPM_TOKEN: "x",
  NODE_OPTIONS: "--require /evil.js",
  npm_config_userconfig: "/home/real/.npmrc",
  NODE_PATH: "/x",
};

describe("sandboxEnvironment", () => {
  const env = sandboxEnvironment("/work", LEAKY);

  it("keeps only what a command needs to run", () => {
    expect(env.PATH).toBe("/bin");
    expect(env.SystemRoot).toBe("C:\\Windows");
    expect(env.TEMP).toBe("/t");
    expect(env.LANG).toBe("en_GB.UTF-8");
  });

  it("points the home folders at the throwaway folder", () => {
    expect(env.HOME).toBe("/work");
    expect(env.USERPROFILE).toBe("/work");
  });

  it("drops tokens, NODE_OPTIONS and npm configuration", () => {
    for (const name of [
      "NODE_AUTH_TOKEN",
      "GH_TOKEN",
      "GITHUB_TOKEN",
      "NPM_TOKEN",
      "NODE_OPTIONS",
      "npm_config_userconfig",
      "NODE_PATH",
    ]) {
      expect(env).not.toHaveProperty(name);
    }
  });
});

describe("isolatedEnvironment", () => {
  it("drops npm_ variables and NODE_PATH only", () => {
    const env = isolatedEnvironment(LEAKY);
    expect(env).not.toHaveProperty("npm_config_userconfig");
    expect(env).not.toHaveProperty("NODE_PATH");
    expect(env.HOME).toBe("/home/real");
  });
});

describe("parseView", () => {
  const ok = (stdout: string) => ({ status: 0, stdout, stderr: "" });
  it("parses JSON", () => {
    expect(parseView(ok('{"a":1}'))).toEqual({ exists: true, value: { a: 1 } });
  });
  it("is null for bad JSON and for a failure that is not a 404", () => {
    expect(parseView(ok("nope"))).toBeNull();
    expect(
      parseView({ status: 1, stdout: "", stderr: "ENOTFOUND" }),
    ).toBeNull();
  });
  it("says a 404 does not exist", () => {
    expect(
      parseView({ status: 1, stdout: "", stderr: "npm error code E404" }),
    ).toEqual({ exists: false });
    expect(isNotFound("404 Not Found")).toBe(true);
  });
});
