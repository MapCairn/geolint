// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/**
 * Runs `work` and returns the CPU time it used in milliseconds. For tests that
 * guard against a complexity regression: CPU time, unlike wall-clock time, does
 * not grow when other processes share the machine (it can still rise a little
 * from cache contention, so keep the budget far above the normal figure).
 */
export function cpuMilliseconds(work: () => void): number {
  const started = process.cpuUsage();
  work();
  const used = process.cpuUsage(started);
  return (used.user + used.system) / 1000;
}

/** As `cpuMilliseconds`, for work that returns a promise. */
export async function cpuMillisecondsAsync(
  work: () => Promise<unknown>,
): Promise<number> {
  const started = process.cpuUsage();
  await work();
  const used = process.cpuUsage(started);
  return (used.user + used.system) / 1000;
}
