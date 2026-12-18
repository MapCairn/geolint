// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import {
  evenlySpaced,
  featureIndexOf,
  formatSummary,
  groupByRegion,
  HEURISTIC_RULES,
  judgementKey,
  parseJudgements,
  SOURCES,
  summarise,
  // @ts-expect-error The scripts are dependency-free JavaScript with JSDoc types.
} from "../falseAlarms.mjs";

function feature(code: unknown) {
  return {
    type: "Feature",
    properties: { iso_a2: code },
    geometry: { type: "Point", coordinates: [0, 0] },
  };
}

describe("the sources", () => {
  it("gives every source a licence and an address pinned to a fixed version", () => {
    for (const source of SOURCES) {
      expect(source.licence).toMatch(/\S/);
      expect(source.url).toMatch(/^https:\/\//);
      expect(source.url).not.toMatch(/\/(master|main)\//);
    }
  });

  it("names each source once", () => {
    const ids = SOURCES.map((source: { id: string }) => source.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe("groupByRegion", () => {
  it("groups features by the two-letter code in the property, in upper case", () => {
    const { groups, missing } = groupByRegion(
      [feature("ZA"), feature("ls"), feature("ZA")],
      "iso_a2",
    );
    expect([...groups.keys()]).toEqual(["ZA", "LS"]);
    expect(groups.get("ZA")).toHaveLength(2);
    expect(missing).toBe(0);
  });

  it("counts a feature whose code is missing or not two letters, and leaves it out", () => {
    const { groups, missing } = groupByRegion(
      [
        feature("-99"),
        feature(null),
        feature(7),
        feature("ZAF"),
        feature("NA"),
      ],
      "iso_a2",
    );
    expect([...groups.keys()]).toEqual(["NA"]);
    expect(missing).toBe(4);
  });

  it("counts a feature with no properties as missing", () => {
    const { missing } = groupByRegion(
      [{ type: "Feature", properties: null, geometry: null }],
      "iso_a2",
    );
    expect(missing).toBe(1);
  });
});

describe("featureIndexOf", () => {
  it("reads the feature index from a finding's pointer", () => {
    expect(featureIndexOf("/features/12/geometry/coordinates/0")).toBe(12);
    expect(featureIndexOf("/features/0")).toBe(0);
  });

  it("gives undefined for a pointer outside the features", () => {
    expect(featureIndexOf("/crs")).toBeUndefined();
    expect(featureIndexOf("")).toBeUndefined();
  });
});

describe("evenlySpaced", () => {
  it("keeps every item when there are no more than asked for", () => {
    expect(evenlySpaced([1, 2, 3], 5)).toEqual([1, 2, 3]);
  });

  it("takes items spread evenly from first to last", () => {
    expect(evenlySpaced([0, 1, 2, 3, 4, 5, 6, 7, 8, 9], 4)).toEqual([
      0, 3, 6, 9,
    ]);
  });

  it("takes the first item when asked for one", () => {
    expect(evenlySpaced([4, 5, 6], 1)).toEqual([4]);
  });
});

describe("parseJudgements", () => {
  const entry = {
    source: "places",
    region: "AQ",
    feature: "123",
    rule: "coordinate-order",
    verdict: "false-alarm",
    reason: "The data is in longitude, latitude order.",
  };

  it("reads the judgements into a map keyed by source, region, feature and rule", () => {
    const judgements = parseJudgements(JSON.stringify({ judgements: [entry] }));
    expect(
      judgements.get(
        judgementKey({
          source: "places",
          region: "AQ",
          feature: "123",
          rule: "coordinate-order",
        }),
      ),
    ).toEqual(entry);
  });

  it("refuses a verdict it does not know", () => {
    expect(() =>
      parseJudgements(
        JSON.stringify({ judgements: [{ ...entry, verdict: "maybe" }] }),
      ),
    ).toThrow(/verdict/);
  });

  it("refuses a judgement with no reason", () => {
    expect(() =>
      parseJudgements(
        JSON.stringify({ judgements: [{ ...entry, reason: "" }] }),
      ),
    ).toThrow(/reason/);
  });

  it("refuses two judgements of the same finding", () => {
    expect(() =>
      parseJudgements(JSON.stringify({ judgements: [entry, entry] })),
    ).toThrow(/twice/);
  });

  it("refuses a file without a judgements list", () => {
    expect(() => parseJudgements("{}")).toThrow(/judgements/);
  });
});

describe("summarise", () => {
  const runs = [
    {
      source: "places",
      region: "AQ",
      featureCount: 3,
      findings: [
        {
          rule: "coordinate-order",
          confidence: "high",
          feature: "1",
          name: "Station",
          message: "swapped",
        },
        {
          rule: "winding-order",
          confidence: "high",
          feature: "2",
          name: "Shelf",
          message: "clockwise",
        },
      ],
    },
    {
      source: "places",
      region: "MW",
      featureCount: 5,
      findings: [
        {
          rule: "region-mismatch",
          confidence: "medium",
          feature: "9",
          name: "Town",
          message: "elsewhere",
        },
      ],
    },
    {
      source: "quakes",
      region: undefined,
      featureCount: 10,
      findings: [],
    },
  ];
  const judgements = new Map([
    [
      judgementKey({
        source: "places",
        region: "AQ",
        feature: "1",
        rule: "coordinate-order",
      }),
      { verdict: "false-alarm" },
    ],
  ]);

  it("counts features checked with and without a region for every heuristic rule", () => {
    const summary = summarise(runs, judgements);
    expect(summary.rows).toHaveLength(HEURISTIC_RULES.length * 2 - 1);
    const quiet = summary.rows.find(
      (row: { rule: string; withRegion: boolean }) =>
        row.rule === "null-island" && !row.withRegion,
    );
    expect(quiet).toMatchObject({ features: 10, findings: 0, judged: 0 });
  });

  it("counts each heuristic rule's findings, judged findings and false alarms", () => {
    const summary = summarise(runs, judgements);
    const order = summary.rows.find(
      (row: { rule: string; withRegion: boolean }) =>
        row.rule === "coordinate-order" && row.withRegion,
    );
    expect(order).toMatchObject({
      features: 8,
      findings: 1,
      judged: 1,
      falseAlarms: 1,
      correct: 0,
      unclear: 0,
      byConfidence: { high: 1 },
    });
  });

  it("gives region-mismatch no row without a region, as it does nothing without one", () => {
    const summary = summarise(runs, judgements);
    expect(
      summary.rows.filter(
        (row: { rule: string }) => row.rule === "region-mismatch",
      ),
    ).toEqual([expect.objectContaining({ withRegion: true })]);
  });

  it("leaves out rules that do not guess", () => {
    const summary = summarise(runs, judgements);
    expect(
      summary.rows.some(
        (row: { rule: string }) => row.rule === "winding-order",
      ),
    ).toBe(false);
  });

  it("lists every heuristic finding that has no judgement", () => {
    const summary = summarise(runs, judgements);
    expect(summary.unjudged).toEqual([
      expect.objectContaining({
        source: "places",
        region: "MW",
        rule: "region-mismatch",
        feature: "9",
      }),
    ]);
  });
});

describe("formatSummary", () => {
  it("writes a Markdown table with one row for each rule and mode", () => {
    const text = formatSummary({
      rows: [
        {
          rule: "coordinate-order",
          withRegion: true,
          features: 8,
          findings: 1,
          byConfidence: { high: 1 },
          judged: 1,
          correct: 0,
          falseAlarms: 1,
          unclear: 0,
        },
        {
          rule: "null-island",
          withRegion: false,
          features: 10,
          findings: 0,
          byConfidence: {},
          judged: 0,
          correct: 0,
          falseAlarms: 0,
          unclear: 0,
        },
      ],
      unjudged: [],
    });
    expect(text).toContain(
      "| `coordinate-order` | yes | 8 | 1 (high 1) | 1 | 0 | 1 | 0 |",
    );
    expect(text).toContain("| `null-island` | no | 10 | 0 | 0 | 0 | 0 | 0 |");
  });

  it("lists the findings still to judge", () => {
    const text = formatSummary({
      rows: [],
      unjudged: [
        {
          source: "places",
          region: "MW",
          rule: "region-mismatch",
          confidence: "medium",
          feature: "9",
          name: "Town",
          message: "elsewhere",
        },
      ],
    });
    expect(text).toContain(
      '- places MW `region-mismatch` (medium) feature 9 "Town": elsewhere',
    );
  });
});
