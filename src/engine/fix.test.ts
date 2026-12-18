// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  FixError,
  type FixStats,
  fixBytes,
  fixFeature,
  MAX_FIX_PASSES,
} from "./fix.js";
import { lintText } from "./lint.js";
import { makeFinding } from "./rules/finding.js";
import { FindingCap } from "./rules/findingCap.js";
import { rules } from "./rules/index.js";
import type { Finding, Rule, RuleContext, Severity } from "./types.js";

const context: RuleContext = { regions: [], countries: undefined };

const fixerIds: readonly string[] = rules
  .filter((rule) => rule.fix !== undefined)
  .map((rule) => rule.id);

/** A polygon that is clockwise, unclosed, repeats a vertex and has long decimals. */
const messy = {
  type: "Feature",
  properties: { name: "messy" },
  geometry: {
    type: "Polygon",
    coordinates: [
      [
        [0.123456789, 0],
        [0, 1],
        [1, 1],
        [1, 1],
        [1, 0],
      ],
    ],
  },
};

const tidy = {
  type: "Feature",
  properties: { name: "tidy" },
  geometry: { type: "Point", coordinates: [10, 20] },
};

async function* chunked(
  text: string,
  size = text.length,
): AsyncGenerator<Uint8Array> {
  const bytes = new TextEncoder().encode(text);
  for (let i = 0; i < bytes.length; i += size) {
    yield bytes.slice(i, i + size);
  }
}

async function fixText(
  text: string,
  size?: number,
): Promise<{ output: string; stats: FixStats }> {
  const stats: FixStats = { features: 0, changed: 0 };
  let output = "";
  for await (const piece of fixBytes(
    chunked(text, size),
    context,
    rules,
    stats,
  )) {
    output += piece;
  }
  return { output, stats };
}

/**
 * Findings of the rules that `--fix` repairs, for a document. `precision` can
 * stay when rounding would have damaged the feature, so a test that generates
 * features of any size leaves it out.
 */
async function fixableFindings(
  text: string,
  ignored: readonly string[] = [],
): Promise<string[]> {
  const report = await lintText(text);
  return report.findings
    .filter(
      (finding) =>
        fixerIds.includes(finding.ruleId) &&
        finding.fixable &&
        !ignored.includes(finding.ruleId),
    )
    .map((finding) => finding.ruleId);
}

describe("fixFeature", () => {
  it("repairs every fixable problem and leaves nothing for those rules to find", async () => {
    const fixed = fixFeature(messy, context, rules);
    expect(fixed).not.toBe(messy);
    expect(await fixableFindings(JSON.stringify(fixed))).toEqual([]);
  });

  it("returns the same object when there is nothing to fix", () => {
    expect(fixFeature(tidy, context, rules)).toBe(tidy);
  });

  it("does not change its input", () => {
    const copy = structuredClone(messy);
    fixFeature(messy, context, rules);
    expect(messy).toEqual(copy);
  });

  it("applies only the rules it is given, so an ignored rule is not fixed", () => {
    const withoutPrecision = rules.filter((rule) => rule.id !== "precision");
    const fixed = fixFeature(messy, context, withoutPrecision) as typeof messy;
    expect(fixed.geometry.coordinates[0]?.[0]?.[0]).toBe(0.123456789);
  });

  it("runs the fixes of rules that declare an order, lowest first, without fix.ts knowing their ids", () => {
    const trail: string[] = [];
    const stepRule = (id: string, fixOrder: number | undefined): Rule => ({
      ...(rules[0] as Rule),
      id,
      fixOrder,
      check: () => [],
      fix: (value) => {
        trail.push(id);
        return value;
      },
    });
    fixFeature(tidy, context, [
      stepRule("last", 30),
      stepRule("unordered", undefined),
      stepRule("first", 10),
      stepRule("middle", 20),
    ]);
    expect(trail).toEqual(["first", "middle", "last", "unordered"]);
  });

  it("holds back the fix of a rule that declares it may degrade data, when it leaves more problems", () => {
    const damage = (value: unknown): unknown => ({
      ...(value as object),
      damaged: true,
    });
    const isDamaged = (value: unknown): boolean =>
      (value as { damaged?: boolean }).damaged === true;
    const risky: Rule = {
      ...(rules[0] as Rule),
      id: "risky",
      fixOrder: 1,
      fixMayDegrade: true,
      check: () => [],
      fix: damage,
    };
    const watcher: Rule = {
      ...(rules[0] as Rule),
      id: "watcher",
      check: (value) =>
        isDamaged(value)
          ? [
              {
                ruleId: "watcher",
                severity: "error",
                confidence: "high",
                path: "",
                message: "damaged",
                fixable: false,
              },
            ]
          : [],
    };
    expect(fixFeature(tidy, context, [risky, watcher])).toBe(tidy);
  });

  it("stops after a bounded number of passes when a fix never settles", () => {
    let calls = 0;
    const flipper: Rule = {
      ...(rules[0] as Rule),
      id: "unclosed-ring",
      fix: (value) => {
        calls += 1;
        return { ...(value as object) };
      },
    };
    fixFeature(tidy, context, [flipper]);
    expect(calls).toBe(MAX_FIX_PASSES);
  });

  describe("a polygon so small that rounding damages it", () => {
    /** Simple at full precision; rounded to seven decimals it collapses onto a few grid points and crosses itself. */
    const tiny = {
      type: "Feature",
      properties: null,
      geometry: {
        type: "Polygon",
        coordinates: [
          [
            [10.0000000674179, 20.0000000079739],
            [10.0000000373136, 20.0000000468924],
            [10.0000000126925, 20.0000000924147],
            [9.999999983821, 20.0000000171779],
            [9.99999996854054, 20.0000000082991],
            [9.99999997832276, 19.9999999875333],
            [9.9999999546644, 19.9999998971455],
            [10.0000000375681, 19.99999991509],
            [10.0000000226883, 19.9999999901942],
            [10.0000000674179, 20.0000000079739],
          ],
        ],
      },
    };

    const problems = (value: unknown): number =>
      rules
        .filter((rule) => rule.id !== "precision")
        .flatMap((rule) => rule.check(value, context))
        .filter((finding) => finding.severity !== "info").length;

    it("keeps its full precision rather than making it worse", () => {
      expect(problems(tiny)).toBe(0);
      const fixed = fixFeature(tiny, context, rules);
      expect(problems(fixed)).toBe(0);
      expect(fixed).toBe(tiny);
    });
  });

  it("is the same when applied twice to a degenerate polygon that rounding would damage", () => {
    const degenerate = {
      type: "Feature",
      properties: {},
      geometry: {
        type: "MultiPolygon",
        coordinates: [
          [
            [
              [1.23456789, 0, 0],
              [0, 0, 0],
              [0, -5e-324, 0],
              [0, 1, 0],
              [2, -0],
              [0, -1e-323],
            ],
            [
              [-0, -0],
              [1.23456789, 1.23456789, 0],
              [0, -0, 0],
            ],
          ],
        ],
      },
    };
    const once = fixFeature(degenerate, context, rules);
    expect(fixFeature(once, context, rules)).toBe(once);
  });

  describe("a fix that may degrade a feature", () => {
    /** A degrading fix that marks the feature, so a check can tell a rounded feature from one that was not. */
    const marking: Rule = {
      id: "marking",
      severity: "info",
      confidence: "high",
      summary: "Marks a feature.",
      fixable: true,
      fixOrder: 0,
      fixMayDegrade: true,
      needsRegion: false,
      check: () => [],
      fix: (feature) =>
        (feature as { marked?: boolean }).marked
          ? feature
          : { ...(feature as object), marked: true },
    };

    /** A rule that reports `before` on an unmarked feature and `after` on a marked one. */
    const reporting = (
      before: readonly Severity[],
      after: readonly Severity[],
      data?: Readonly<Record<string, unknown>>,
    ): Rule => {
      const facts = {
        id: "reporting",
        severity: "warning" as const,
        confidence: "high" as const,
        fixable: false,
      };
      return {
        ...facts,
        summary: "Reports findings.",
        needsRegion: false,
        check: (feature) => {
          const found = new FindingCap(facts, feature);
          const severities = (feature as { marked?: boolean }).marked
            ? after
            : before;
          for (const severity of severities) {
            found.push(
              makeFinding(facts, { severity, path: "", message: "x", data }),
            );
          }
          return found.result();
        },
      };
    };

    const plain = { type: "Feature", properties: null, geometry: null };
    const repeat = (severity: Severity, count: number): Severity[] =>
      Array.from({ length: count }, () => severity);
    const outcome = (rule: Rule): unknown =>
      fixFeature(plain, context, [marking, rule]);

    it("is held back when it turns a warning into an error", () => {
      expect(outcome(reporting(["warning"], ["error"]))).toBe(plain);
    });

    it("is held back when it adds findings beyond the cap on what is reported", () => {
      expect(
        outcome(reporting(repeat("warning", 25), repeat("warning", 40))),
      ).toBe(plain);
    });

    it("is held back when it adds an error among the findings the cap leaves out", () => {
      const before = [...repeat("warning", 24), "error" as const];
      const after = [...repeat("warning", 23), ...repeat("error", 2)];
      expect(outcome(reporting(before, after))).toBe(plain);
    });

    it("is held back when a rule says the feature has more findings than it lists", () => {
      expect(
        outcome(reporting(["warning"], ["warning"], { truncated: true })),
      ).toBe(plain);
    });

    it("is held back when it trades errors for as many warnings", () => {
      expect(outcome(reporting(repeat("error", 2), repeat("warning", 2)))).toBe(
        plain,
      );
    });

    it("keeps full precision where rounding turns a touch into a crossing among more findings than are reported", () => {
      /** A ring whose vertices touch its slanted first edge, `touches` times. */
      const comb = (shift: number, touches: number): number[][] => {
        const ring = [
          [shift, 0],
          [shift + 4 * touches, touches],
          [shift + 4 * touches, 20],
        ];
        for (let x = 4 * touches - 1; x > 0; x -= 4) {
          ring.push([shift + x, x / 4], [shift + x - 2, 20]);
        }
        ring.push([shift, 20], [shift, 0]);
        return ring;
      };
      /** Touches its first edge at a point that rounding to seven decimals moves to the other side, so it crosses. */
      const tip = 0.12345649;
      const tipped = [
        [0, 0],
        [32, 8],
        [32, 20],
        [1, 20],
        [tip, tip / 4],
        [0, 20],
        [0, 0],
      ];
      const polygon = {
        type: "Feature",
        properties: null,
        geometry: {
          type: "MultiPolygon",
          coordinates: [
            [tipped],
            ...[100, 200, 300, 400].map((shift) => [comb(shift, 8)]),
          ],
        },
      };
      const selfIntersection = rules.find(
        (rule) => rule.id === "self-intersection",
      ) as Rule;
      const severities = (value: unknown): Finding["severity"][] =>
        selfIntersection
          .check(value, context)
          .map((finding) => finding.severity);
      expect(severities(polygon)).toHaveLength(21);
      expect(severities(polygon)).not.toContain("error");
      expect(severities(fixFeature(polygon, context, rules))).not.toContain(
        "error",
      );
    });

    it("runs when it leaves no more errors and no more warnings", () => {
      const kept = [
        reporting(repeat("warning", 25), repeat("warning", 25)),
        reporting(["error", "warning"], ["warning"]),
        reporting(["warning"], ["info", "info"]),
      ];
      for (const rule of kept) {
        expect(outcome(rule)).toEqual({ ...plain, marked: true });
      }
    });
  });

  it("is the same when applied twice", () => {
    const once = fixFeature(messy, context, rules);
    expect(fixFeature(once, context, rules)).toBe(once);
  });
});

describe("the registered rules", () => {
  it("are fixable exactly when they have a fix, and every fix has an order", () => {
    for (const rule of rules) {
      expect(rule.fixable, rule.id).toBe(rule.fix !== undefined);
      expect(rule.fixOrder !== undefined, rule.id).toBe(rule.fix !== undefined);
    }
  });

  it("order their fixes so a ring is closed and deduplicated before it is rounded and rewound", () => {
    const ordered = rules
      .filter((rule) => rule.fixOrder !== undefined)
      .sort((a, b) => (a.fixOrder ?? 0) - (b.fixOrder ?? 0))
      .map((rule) => rule.id);
    expect(ordered).toEqual([
      "unclosed-ring",
      "duplicate-vertices",
      "precision",
      "winding-order",
    ]);
  });
});

describe("fixBytes", () => {
  const collection = (...features: unknown[]) =>
    JSON.stringify({
      type: "FeatureCollection",
      name: "kept",
      features,
      note: { a: 1 },
    });

  it("fixes a FeatureCollection and keeps its other members, in order", async () => {
    const { output, stats } = await fixText(collection(messy, tidy));
    const parsed = JSON.parse(output);
    expect(Object.keys(parsed)).toEqual(["type", "name", "features", "note"]);
    expect(parsed.name).toBe("kept");
    expect(parsed.note).toEqual({ a: 1 });
    expect(parsed.features).toHaveLength(2);
    expect(stats).toEqual({ features: 2, changed: 1 });
    expect(await fixableFindings(output)).toEqual([]);
  });

  it("keeps the original text of a feature that needed nothing", async () => {
    const original =
      '{"type":"Feature",  "properties":null,   "geometry":{"type":"Point","coordinates":[1,2]}}';
    const { output } = await fixText(
      `{"type":"FeatureCollection","features":[${original}]}`,
    );
    expect(output).toContain(original);
  });

  it("changes nothing in a collection with no finding whose coordinates are -0", async () => {
    const text =
      '{"type":"FeatureCollection", "features":[ {"type":"Feature", "properties":null, "geometry":{"type":"Point", "coordinates":[-0, 5]}} ]}';
    expect(await lintText(text)).toMatchObject({ findings: [] });
    const { output, stats } = await fixText(text);
    expect(stats).toEqual({ features: 1, changed: 0 });
    expect(output).toContain(
      '{"type":"Feature", "properties":null, "geometry":{"type":"Point", "coordinates":[-0, 5]}}',
    );
  });

  describe("a repaired feature", () => {
    /** Text that `JSON.parse` and `JSON.stringify` would change: a number past 2^53, one too large for a double and a repeated key. */
    const fragile =
      '"id":12345678901234567890,"properties":{"big":9007199254740993,"huge":1e999,"dup":1,"dup":2}';
    const repairable = `{"type":"Feature",${fragile},"geometry":{"type":"Point","coordinates":[1.123456789,2]}}`;

    it("keeps the text of every member but its geometry, in a collection", async () => {
      const { output, stats } = await fixText(
        `{"type":"FeatureCollection","features":[${repairable}]}`,
      );
      expect(stats).toEqual({ features: 1, changed: 1 });
      expect(output).toBe(
        `{"type":"FeatureCollection","features":[{"type":"Feature",${fragile},"geometry":{"type":"Point","coordinates":[1.1234568,2]}}]}`,
      );
    });

    it("keeps the text of every member but its geometry, at the root", async () => {
      const { output } = await fixText(repairable);
      expect(output).toBe(
        `{"type":"Feature",${fragile},"geometry":{"type":"Point","coordinates":[1.1234568,2]}}`,
      );
    });

    it("replaces the last geometry when the member repeats, the one that was read", async () => {
      const { output } = await fixText(
        '{"type":"Feature","geometry":null,"properties":{},"geometry":{"type":"Point","coordinates":[1.123456789,2]}}',
      );
      expect(output).toBe(
        '{"type":"Feature","geometry":null,"properties":{},"geometry":{"type":"Point","coordinates":[1.1234568,2]}}',
      );
    });

    it("finds the geometry by its name as read, however it is escaped, and gives a features member no special meaning", async () => {
      const { output } = await fixText(
        '{"features":[{"type":"Feature","features":[1e999],"geometr\\u0079":{"type":"Point","coordinates":[1.123456789,2]},"properties":null}]}',
      );
      expect(output).toBe(
        '{"features":[{"type":"Feature","features":[1e999],"geometry":{"type":"Point","coordinates":[1.1234568,2]},"properties":null}]}',
      );
    });

    it("is written whole when a fix changed more than its geometry", async () => {
      const renamer: Rule = {
        ...(rules[0] as Rule),
        id: "renamer",
        check: () => [],
        fix: (value) => {
          const feature = value as { properties: unknown };
          return feature.properties === "renamed"
            ? value
            : { ...(value as object), properties: "renamed" };
        },
      };
      const stats: FixStats = { features: 0, changed: 0 };
      let output = "";
      for await (const piece of fixBytes(
        chunked(repairable),
        context,
        [renamer],
        stats,
      )) {
        output += piece;
      }
      expect(JSON.parse(output)).toMatchObject({
        properties: "renamed",
        geometry: { coordinates: [1.123456789, 2] },
      });
      expect(output).not.toContain("1e999");
    });
  });

  it("gives the same output for any way the input is chunked", async () => {
    const text = collection(messy, tidy, messy);
    const whole = (await fixText(text)).output;
    await fc.assert(
      fc.asyncProperty(fc.integer({ min: 1, max: 40 }), async (size) => {
        expect((await fixText(text, size)).output).toBe(whole);
      }),
      { numRuns: 25 },
    );
  });

  it("handles members after the features array, an empty array, and a second features member", async () => {
    expect(
      JSON.parse(
        (await fixText('{"features":[],"type":"FeatureCollection"}')).output,
      ),
    ).toEqual({
      features: [],
      type: "FeatureCollection",
    });
    const twice = JSON.parse(
      (await fixText('{"features":[],"features":[]}')).output,
    );
    expect(twice.features).toEqual([]);
  });

  it("fixes a Feature at the root", async () => {
    const { output, stats } = await fixText(JSON.stringify(messy));
    expect(stats).toEqual({ features: 1, changed: 1 });
    expect(await fixableFindings(output)).toEqual([]);
    expect(JSON.parse(output).properties).toEqual({ name: "messy" });
  });

  it("fixes a bare geometry at the root and writes a geometry back", async () => {
    const { output } = await fixText(JSON.stringify(messy.geometry));
    const parsed = JSON.parse(output);
    expect(parsed.type).toBe("Polygon");
    expect(parsed.coordinates[0]).toHaveLength(5);
    expect(await fixableFindings(output)).toEqual([]);
  });

  it("leaves a geometry that is fine, and an unknown object, as they are", async () => {
    const point = { type: "Point", coordinates: [1, 2] };
    const fine = await fixText(JSON.stringify(point));
    expect(JSON.parse(fine.output)).toEqual(point);
    expect(fine.stats.changed).toBe(0);
    const unknown = await fixText('{"hello":"world"}');
    expect(JSON.parse(unknown.output)).toEqual({ hello: "world" });
  });

  it("refuses a root that is not an object", async () => {
    await expect(fixText("[1,2]")).rejects.toThrow(/not a JSON object/);
    await expect(fixText("42")).rejects.toThrow(FixError);
  });

  it("refuses invalid JSON, truncated input, a bad feature and invalid UTF-8", async () => {
    await expect(fixText('{"features":[{"a":1}')).rejects.toThrow(FixError);
    await expect(fixText("")).rejects.toThrow(FixError);
    await expect(fixText('{"features":[{"a":}]}')).rejects.toThrow(
      /Invalid JSON/,
    );
    const stats: FixStats = { features: 0, changed: 0 };
    const bad = (async function* () {
      yield Uint8Array.from([
        0x7b, 0x22, 0x61, 0x22, 0x3a, 0x22, 0xff, 0x22, 0x7d,
      ]);
    })();
    await expect(
      (async () => {
        for await (const piece of fixBytes(bad, context, rules, stats)) {
          void piece;
        }
      })(),
    ).rejects.toThrow(/UTF-8/);
  });

  it.each([
    ["a bad literal before the features", '"name":tru,', ""],
    ["NaN before the features", '"count":NaN,', ""],
    ["a leading zero before the features", '"meta":{"a":01},', ""],
    ["a bad literal after the features", "", ',"name":tru'],
    ["a leading zero after the features", "", ',"meta":{"a":01}'],
    ["a bad element in a repeated features array", "", ',"features":[01]'],
  ])(
    "refuses a collection with %s, though a feature needs a repair",
    async (_, before, after) => {
      const text = `{"type":"FeatureCollection",${before}"features":[${JSON.stringify(messy)}]${after}}`;
      await expect(fixText(text)).rejects.toThrow(/Invalid JSON at byte \d+/);
    },
  );

  it("never throws anything but a FixError, whatever it is given", async () => {
    await fc.assert(
      fc.asyncProperty(fc.jsonValue(), async (value) => {
        try {
          await fixText(JSON.stringify(value));
        } catch (error) {
          expect(error).toBeInstanceOf(FixError);
        }
      }),
      { numRuns: 100 },
    );
  });

  it("leaves no fixable finding after fixing, for generated polygons", async () => {
    const position = fc.tuple(
      fc.double({ min: -170, max: 170, noNaN: true }),
      fc.double({ min: -80, max: 80, noNaN: true }),
    );
    await fc.assert(
      fc.asyncProperty(
        fc.array(position, { minLength: 3, maxLength: 12 }),
        async (ring) => {
          const text = collection({
            type: "Feature",
            properties: null,
            geometry: { type: "Polygon", coordinates: [ring] },
          });
          const { output } = await fixText(text);
          expect(await fixableFindings(output, ["precision"])).toEqual([]);
        },
      ),
      { numRuns: 60 },
    );
  });
});
