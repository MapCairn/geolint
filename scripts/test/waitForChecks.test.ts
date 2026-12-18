// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_TIMEOUT_SECONDS,
  INTERVAL_SECONDS,
  MAX_TIMEOUT_SECONDS,
  main,
  parseArguments,
  readChecks,
  readHead,
  summarise,
  wait,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../agents/waitForChecks.mjs";

const SCRIPT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../agents/waitForChecks.mjs",
);
const CHILD_TIMEOUT_MS = 30_000;
const MS_PER_SECOND = 1000;

interface Check {
  name: string;
  bucket: string;
}

interface Answer {
  status: number;
  stdout: string;
  stderr?: string;
}

const checks = (...buckets: string[]): Check[] =>
  buckets.map((bucket, index) => ({ name: `check-${index}`, bucket }));
const answer = (list: Check[], status = 0): Answer => ({
  status,
  stdout: JSON.stringify(list),
});

/** A clock that only moves when the code under test sleeps. */
function fakeClock() {
  let milliseconds = 0;
  return {
    now: () => milliseconds,
    sleep: async (ms: number) => {
      milliseconds += ms;
    },
  };
}

const HEAD = "a".repeat(40);
const NEWER = "b".repeat(40);

interface Poll {
  head?: string;
  headAfter?: string;
  checks: Check[];
  /** The required checks; the same list as `checks` when left out. */
  required?: Check[];
  status?: number;
}

/**
 * Answers each poll from a script. A poll is four gh calls in order: the head
 * before, every check, the required checks, the head after. The last poll repeats.
 */
function runner(polls: Poll[]) {
  const calls: string[][] = [];
  const run = (args: string[]) => {
    const index = calls.length;
    calls.push(args);
    const poll = polls[
      Math.min(Math.floor(index / 4), polls.length - 1)
    ] as Poll;
    const step = index % 4;
    if (step === 1) {
      return answer(poll.checks, poll.status ?? 0);
    }
    if (step === 2) {
      return answer(poll.required ?? poll.checks, poll.status ?? 0);
    }
    const head = step === 0 ? poll.head : (poll.headAfter ?? poll.head);
    return { status: 0, stdout: JSON.stringify({ headRefOid: head ?? HEAD }) };
  };
  return { run, calls };
}

const named = (names: string[], bucket = "pass"): Check[] =>
  names.map((name) => ({ name, bucket }));

describe("parseArguments", () => {
  it("takes a pull request number alone, with the default timeout", () => {
    expect(parseArguments(["12"])).toEqual({
      number: 12,
      timeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
    });
  });

  it("takes --timeout and a whole number of seconds", () => {
    expect(parseArguments(["12", "--timeout", "90"])).toEqual({
      number: 12,
      timeoutSeconds: 90,
    });
  });

  it.each([
    [[]],
    [["0"]],
    [["01"]],
    [["abc"]],
    [["1.5"]],
    [["-3"]],
    [["12", "--timeout"]],
    [["12", "--timeout", "0"]],
    [["12", "--timeout", "-1"]],
    [["12", "--timeout", "abc"]],
    [["12", "--timeout", "1.5"]],
    [["12", "--timeout", String(MAX_TIMEOUT_SECONDS + 1)]],
    [["12", "--timeout=90"]],
    [["12", "--timeout", "90", "--timeout", "90"]],
    [["12", "--repo", "other/repo"]],
    [["12", "extra"]],
    [["--timeout", "90", "12"]],
    [["12;ls"]],
  ])("refuses %j", (args) => {
    expect(parseArguments(args)).toBeUndefined();
  });
});

describe("summarise", () => {
  it("reads no checks as pending, because none has started", () => {
    expect(summarise([]).result).toBe("pending");
  });

  it("reads passes and skips as a pass", () => {
    expect(summarise(checks("pass", "skipping", "pass")).result).toBe("pass");
  });

  it("reads a pending check as pending", () => {
    expect(summarise(checks("pass", "pending")).result).toBe("pending");
  });

  it("reads a bucket it does not know as pending", () => {
    expect(summarise(checks("pass", "mystery")).result).toBe("pending");
  });

  it("reads a failed or cancelled check as a failure, even while others run", () => {
    expect(summarise(checks("pending", "fail")).result).toBe("fail");
    expect(summarise(checks("pass", "cancel")).result).toBe("fail");
  });

  it("counts each bucket", () => {
    expect(summarise(checks("pass", "pass", "pending", "fail"))).toEqual({
      result: "fail",
      passed: 2,
      pending: 1,
      failed: 1,
    });
  });
});

describe("readChecks", () => {
  it("asks gh for every check of one pull request, read-only", () => {
    const calls: string[][] = [];
    const direct = (args: string[]) => {
      calls.push(args);
      return answer(checks("pass"));
    };
    expect(readChecks(12, direct)).toEqual(checks("pass"));
    expect(calls.at(-1)).toEqual([
      "pr",
      "checks",
      "12",
      "--repo",
      "MapCairn/geolint",
      "--json",
      "name,bucket",
    ]);
    expect(calls.flat()).not.toContain("--required");
    readChecks(12, direct, true);
    expect(calls.at(-1)).toEqual([
      "pr",
      "checks",
      "12",
      "--repo",
      "MapCairn/geolint",
      "--required",
      "--json",
      "name,bucket",
    ]);
  });

  it("reads the list when gh exits 8 for a pending check or 1 for a failure", () => {
    expect(readChecks(1, () => answer(checks("pending"), 8))).toEqual(
      checks("pending"),
    );
    expect(readChecks(1, () => answer(checks("fail"), 1))).toEqual(
      checks("fail"),
    );
  });

  it("reads gh's 'no required checks reported' answer as an empty list", () => {
    const none = {
      status: 1,
      stdout: "",
      stderr: "no required checks reported on the 'x' branch",
    };
    expect(readChecks(1, () => none, true)).toEqual([]);
  });

  it("reads gh's 'no checks reported' answer as an empty list", () => {
    const none = {
      status: 1,
      stdout: "",
      stderr: "no checks reported on the 'x' branch",
    };
    expect(readChecks(1, () => none)).toEqual([]);
  });

  it("throws on any other gh failure, without the output", () => {
    const broken = {
      status: 4,
      stdout: "",
      stderr: "authentication token abc",
    };
    expect(() => readChecks(1, () => broken)).toThrow(
      "gh pr checks failed with exit code 4",
    );
    expect(() => readChecks(1, () => broken)).not.toThrow(/abc/);
  });

  it("throws when gh could not start", () => {
    const missing = { status: null, stdout: "", stderr: "" };
    expect(() => readChecks(1, () => missing)).toThrow(
      "gh pr checks did not run",
    );
  });

  it("throws on output that is not a list of checks", () => {
    expect(() => readChecks(1, () => ({ status: 0, stdout: "{}" }))).toThrow(
      "gh pr checks gave output that is not a list",
    );
    expect(() => readChecks(1, () => ({ status: 0, stdout: "nope" }))).toThrow(
      "gh pr checks gave output that is not a list",
    );
  });
});

describe("readHead", () => {
  it("reads the full head sha", () => {
    expect(
      readHead(12, () => ({ status: 0, stdout: `{"headRefOid":"${HEAD}"}` })),
    ).toBe(HEAD);
  });

  it.each([
    ["{}"],
    ['{"headRefOid":"abc"}'],
    ['{"headRefOid":"$(id)"}'],
    ["nope"],
  ])("throws on %s", (stdout) => {
    expect(() => readHead(12, () => ({ status: 0, stdout }))).toThrow(
      "gh pr view gave no head sha",
    );
  });

  it("throws on a gh failure, with the exit code only", () => {
    expect(() =>
      readHead(12, () => ({ status: 4, stdout: "", stderr: "token abc" })),
    ).toThrow("gh pr view failed with exit code 4");
    expect(() => readHead(12, () => ({ status: null, stdout: "" }))).toThrow(
      "gh pr view did not run",
    );
  });
});

describe("wait", () => {
  const lines: string[] = [];
  const log = (line: string) => lines.push(line);
  const start = () => {
    lines.length = 0;
    return fakeClock();
  };
  const seconds = (count: number) => count * INTERVAL_SECONDS * MS_PER_SECOND;

  it("needs a second poll with the same checks before it says pass", async () => {
    const clock = start();
    const { run, calls } = runner([{ checks: checks("pass", "pass") }]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(
      calls.filter(
        (call) => call[1] === "checks" && !call.includes("--required"),
      ),
    ).toHaveLength(2);
    expect(clock.now()).toBe(seconds(1));
    expect(lines.at(-1)).toBe("pass");
  });

  it("does not pass while a late-registering check has not appeared", async () => {
    const clock = start();
    const early = named(["build", "lint"]);
    const late = named(["build", "lint", "e2e shard 1", "e2e shard 2"]);
    const { run } = runner([
      { checks: early },
      { checks: late.map((c, i) => (i > 1 ? { ...c, bucket: "pending" } : c)) },
      { checks: late },
      { checks: late },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(clock.now()).toBe(seconds(3));
  });

  it("does not pass when the checks are all green but the set changed", async () => {
    const clock = start();
    const { run } = runner([
      { checks: named(["a"]) },
      { checks: named(["a", "b"]) },
      { checks: named(["a", "b"]) },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(clock.now()).toBe(seconds(2));
  });

  it("never passes while any check is pending, and times out with exit 3", async () => {
    const clock = start();
    const { run } = runner([
      { checks: [...named(["a", "b"]), { name: "c", bucket: "pending" }] },
    ]);
    expect(await wait(12, 5 * INTERVAL_SECONDS, { run, log, ...clock })).toBe(
      3,
    );
    expect(lines).not.toContain("pass");
    expect(lines.at(-1)).toBe("pending: timed out after 300 seconds");
  });

  it("restarts when the head changed between polls", async () => {
    const clock = start();
    const { run } = runner([
      { head: HEAD, checks: named(["a"]) },
      { head: NEWER, checks: named(["a"]) },
      { head: NEWER, checks: named(["a"]) },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(clock.now()).toBe(seconds(3));
    expect(lines.some((line) => line.includes("head changed"))).toBe(true);
  });

  it("restarts when the head changed during a poll", async () => {
    const clock = start();
    const { run } = runner([
      { head: HEAD, headAfter: NEWER, checks: named(["a"]) },
      { head: NEWER, checks: named(["a"]) },
      { head: NEWER, checks: named(["a"]) },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(clock.now()).toBe(seconds(2));
  });

  it("does not fail on a cancelled check of an older head", async () => {
    const clock = start();
    const { run } = runner([
      { head: HEAD, checks: [{ name: "a", bucket: "pending" }] },
      { head: NEWER, checks: [{ name: "a", bucket: "cancel" }] },
      { head: NEWER, checks: named(["a"]) },
      { head: NEWER, checks: named(["a"]) },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
  });

  it("fails on a cancelled check of the current head", async () => {
    const clock = start();
    const { run } = runner([
      { checks: [...named(["a"]), { name: "b", bucket: "cancel" }] },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(1);
    expect(lines.at(-1)).toBe("fail");
  });

  it("fails on a failed check at once, while others still run", async () => {
    const clock = start();
    const { run, calls } = runner([
      {
        checks: [
          { name: "a", bucket: "fail" },
          { name: "b", bucket: "pending" },
        ],
        status: 1,
      },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(1);
    expect(
      calls.filter(
        (call) => call[1] === "checks" && !call.includes("--required"),
      ),
    ).toHaveLength(1);
  });

  it("passes when every check is skipping", async () => {
    const clock = start();
    const { run } = runner([{ checks: named(["a", "b"], "skipping") }]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
  });

  it("never passes with no checks", async () => {
    const clock = start();
    const { run } = runner([{ checks: [] }]);
    expect(await wait(12, 3 * INTERVAL_SECONDS, { run, log, ...clock })).toBe(
      3,
    );
    expect(lines).not.toContain("pass");
  });

  it("does not trust a check that flaps from pass to pending and back", async () => {
    const clock = start();
    const pass = named(["a", "b"]);
    const flap = [...named(["a"]), { name: "b", bucket: "pending" }];
    const { run } = runner([
      { checks: pass },
      { checks: flap },
      { checks: pass },
      { checks: pass },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(clock.now()).toBe(seconds(3));
  });

  it("does not pass while a required check has not registered", async () => {
    const clock = start();
    const { run } = runner([
      { checks: named(["lint"]), required: named(["lint", "e2e"]) },
    ]);
    expect(await wait(12, 3 * INTERVAL_SECONDS, { run, log, ...clock })).toBe(
      3,
    );
    expect(lines).not.toContain("pass");
  });

  it("passes once the missing required check has registered and passed", async () => {
    const clock = start();
    const required = named(["lint", "e2e"]);
    const { run } = runner([
      { checks: named(["lint"]), required },
      { checks: required, required },
      { checks: required, required },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
    expect(clock.now()).toBe(seconds(2));
  });

  it("never passes when there is no required check, as for a fork whose workflows await approval", async () => {
    const clock = start();
    const { run } = runner([
      { checks: named(["CodeQL", "labeler"]), required: [] },
    ]);
    expect(await wait(12, 3 * INTERVAL_SECONDS, { run, log, ...clock })).toBe(
      3,
    );
    expect(lines).not.toContain("pass");
  });

  it("does not pass while a required check is pending in the full list", async () => {
    const clock = start();
    const { run } = runner([
      {
        checks: [...named(["lint"]), { name: "e2e", bucket: "pending" }],
        required: named(["lint", "e2e"]),
      },
    ]);
    expect(await wait(12, 3 * INTERVAL_SECONDS, { run, log, ...clock })).toBe(
      3,
    );
  });

  it("counts a skipping required check as passing", async () => {
    const clock = start();
    const { run } = runner([
      { checks: named(["lint"], "skipping"), required: named(["lint"]) },
    ]);
    expect(await wait(12, 600, { run, log, ...clock })).toBe(0);
  });

  it("polls once when the timeout is shorter than the interval", async () => {
    const clock = start();
    const { run, calls } = runner([{ checks: checks("pending") }]);
    expect(await wait(12, 5, { run, log, ...clock })).toBe(3);
    expect(
      calls.filter(
        (call) => call[1] === "checks" && !call.includes("--required"),
      ),
    ).toHaveLength(1);
  });

  it("never sleeps for real", async () => {
    const clock = start();
    const started = Date.now();
    const { run } = runner([{ checks: checks("pending") }]);
    await wait(12, MAX_TIMEOUT_SECONDS, { run, log, ...clock });
    expect(Date.now() - started).toBeLessThan(CHILD_TIMEOUT_MS);
  });
});

describe("main", () => {
  it("prints usage and exits 2 for arguments it does not accept", async () => {
    const errors: string[] = [];
    const code = await main(["12", "--repo", "x/y"], {
      error: (line: string) => errors.push(line),
    });
    expect(code).toBe(2);
    expect(errors[0]).toContain("usage: node scripts/agents/waitForChecks.mjs");
  });

  it("exits 2 with the error message when gh cannot be read", async () => {
    const errors: string[] = [];
    const clock = fakeClock();
    const code = await main(["12"], {
      run: () => ({ status: 4, stdout: "", stderr: "" }),
      error: (line: string) => errors.push(line),
      log: () => undefined,
      ...clock,
    });
    expect(code).toBe(2);
    expect(errors).toEqual(["gh pr view failed with exit code 4"]);
  });

  it("returns the wait's exit code", async () => {
    const clock = fakeClock();
    const { run } = runner([{ checks: checks("pass") }]);
    const code = await main(["12", "--timeout", "600"], {
      run,
      log: () => undefined,
      ...clock,
    });
    expect(code).toBe(0);
  });
});

describe("the command line", () => {
  it("prints usage and exits 2 for a bad number, without running gh", () => {
    const result = spawnSync(process.execPath, [SCRIPT, "abc"], {
      encoding: "utf8",
      timeout: CHILD_TIMEOUT_MS,
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("usage:");
  });
});
