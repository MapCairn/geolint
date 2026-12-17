// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // The default of 5 s fails ordinary tests, such as ones that start a child
    // process or lint a fixture, when other work keeps the machine busy. No
    // assertion reads a test's duration; a hung test still fails, only later.
    testTimeout: 30_000,
    coverage: {
      provider: "v8",
      reporter: ["text", "html"],
      // The package's own code. The repository tooling in scripts/ has tests
      // too, which run with the rest, but it is not part of the package.
      include: ["src/**"],
      exclude: ["**/*.test.ts"],
      thresholds: {
        statements: 100,
        branches: 100,
        functions: 100,
        lines: 100,
      },
    },
  },
});
