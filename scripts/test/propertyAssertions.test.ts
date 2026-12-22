// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

import { spawnSync } from "node:child_process";
import path from "node:path";
import { describe, expect, it } from "vitest";

const ROOT = path.resolve(import.meta.dirname, "../..");

/** A call to `fc.assert` that nothing waits for, as an extended regular expression. */
const UNAWAITED = "^[[:space:]]*(void[[:space:]]+)?fc\\.assert\\(";

describe("property tests", () => {
  // fc.assert is asynchronous from fast-check 5: a test that does not wait for it can pass unchecked.
  it("awaits every property assertion", () => {
    const found = spawnSync(
      "git",
      ["grep", "-nE", UNAWAITED, "--", "*.test.ts"],
      { cwd: ROOT, encoding: "utf8" },
    );
    expect(found.stdout).toBe("");
    // git grep exits with 1 when it ran and matched nothing.
    expect(found.status).toBe(1);
  });
});
