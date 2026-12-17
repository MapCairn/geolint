// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import { cpuMilliseconds, cpuMillisecondsAsync } from "./cpuTime.js";

/** Busy work that takes a measurable amount of CPU time. */
function spin(milliseconds: number): void {
  const until = process.cpuUsage();
  for (;;) {
    const used = process.cpuUsage(until);
    if ((used.user + used.system) / 1000 >= milliseconds) {
      return;
    }
  }
}

describe("cpuMilliseconds", () => {
  it("measures the CPU time of work, and not the time spent waiting", async () => {
    expect(cpuMilliseconds(() => spin(20))).toBeGreaterThanOrEqual(20);
    const waiting = await cpuMillisecondsAsync(
      () => new Promise((resolve) => setTimeout(resolve, 100)),
    );
    expect(waiting).toBeLessThan(50);
  });

  it("measures work that returns a promise", async () => {
    const used = await cpuMillisecondsAsync(async () => spin(20));
    expect(used).toBeGreaterThanOrEqual(20);
  });
});
