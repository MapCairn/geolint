# Review instructions

- A change that breaks a boundary of the code is always Important: an import of MapCairn code, a Node built-in or global in `src/engine` or `src/index.ts`, a non-permissive production dependency, or a missing SPDX header.
- A lint rule that reports a false positive or misses a real case is always Important, and so is a fix that changes geometry the user did not ask to repair. The fix tests and the README's "Failure modes and limitations" show what each rule promises.
- A change that leaks private data, adds assistant attribution, names the maintainer, or touches publishing, the ruleset or a secret is always Important.
- A claim about behaviour needs file and line evidence. Say when a bug is part of a pattern that appears elsewhere in the code.
- Weakened assertions, coverage exclusions and a rule without a passing and a failing fixture are Important.
- Skip lockfiles, generated country outlines, the copies `pnpm run agents:sync` writes, and anything `pnpm run lint` or CI already checks.
- Style and naming are Nits. Report at most five.
