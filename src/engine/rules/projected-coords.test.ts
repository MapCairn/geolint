// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import * as fc from "fast-check";
import { describe, expect, it } from "vitest";
import { loadCountries } from "../regions/index.js";
import type { RuleContext } from "../types.js";
import { projectedCoordsRule } from "./projected-coords.js";

const noRegion: RuleContext = { regions: [], countries: undefined };
const withRegion = async (...regions: string[]): Promise<RuleContext> => ({
  regions,
  countries: await loadCountries(),
});
const feature = (geometry: unknown) => ({
  type: "Feature",
  properties: {},
  geometry,
});
const point = (x: number, y: number) =>
  feature({ type: "Point", coordinates: [x, y] });

type Named = { code: string }[];
const codes = (
  findings: ReturnType<typeof projectedCoordsRule.check>,
): string[] =>
  ((findings[0]?.data?.candidates ?? []) as Named).map(
    (candidate) => candidate.code,
  );

describe("projected-coords without a region", () => {
  const check = (value: unknown) => projectedCoordsRule.check(value, noRegion);

  it("flags numbers that cannot be longitude and latitude", () => {
    const [finding] = check(point(262000, 6247000));
    expect(finding).toMatchObject({
      ruleId: "projected-coords",
      severity: "error",
      confidence: "high",
      path: "/geometry/coordinates",
      data: { count: 1 },
    });
    expect(finding?.message).toContain("probably projected");
  });

  it("lists every system that the numbers could be in, in a fixed order, since it cannot choose", () => {
    expect(codes(check(point(262000, 6247000)))).toEqual([
      "EPSG:3857",
      "EPSG:326xx or EPSG:327xx",
      "EPSG:2154",
    ]);
  });

  it("says when the numbers fit no system it knows", () => {
    const [finding] = check(point(1e9, 1e9));
    expect(finding?.message).toContain("fit none of the systems");
    expect(finding?.data?.candidates).toEqual([]);
  });

  it("offers a southern UTM northing", () => {
    expect(codes(check(point(500000, 7000000)))).toContain(
      "EPSG:326xx or EPSG:327xx",
    );
  });

  it("does not flag valid longitude and latitude, or a longitude a little past 180", () => {
    expect(check(point(18.4, -33.9))).toEqual([]);
    expect(check(point(190, 10))).toEqual([]);
    expect(check(point(-180, 90))).toEqual([]);
  });

  it("flags a latitude past 90 and a longitude past 360", () => {
    expect(check(point(190, 95))).toHaveLength(1);
    expect(check(point(200, 100))).toHaveLength(1);
    expect(check(point(400, 10))).toHaveLength(1);
  });

  it("leaves a swapped latitude and longitude to coordinate-order, which is not projected data", () => {
    expect(check(point(-31.95, 115.86))).toEqual([]);
    expect(check(point(10, 120))).toEqual([]);
    expect(check(point(90, 180))).toEqual([]);
    expect(check(point(91, 120))).toHaveLength(1);
    expect(check(point(10, 181))).toHaveLength(1);
  });

  it("makes one finding for each geometry, and counts every out-of-range position", () => {
    const geometry = {
      type: "LineString",
      coordinates: [
        [262000, 6247000],
        [263000, 6248000],
        [10, 10],
      ],
    };
    const findings = check(feature(geometry));
    expect(findings).toHaveLength(1);
    expect(findings[0]?.data).toMatchObject({ count: 2 });
    expect(findings[0]?.message).toContain("2 positions are");
  });

  it("samples a long run, so the cost does not grow with its length", () => {
    const coordinates = Array.from({ length: 5000 }, (_, i) => [
      262000 + i,
      6247000,
    ]);
    expect(
      check(feature({ type: "LineString", coordinates }))[0]?.data,
    ).toMatchObject({ count: 5000 });
  });

  it("looks inside collections and ignores null geometry and junk", () => {
    const geometry = {
      type: "GeometryCollection",
      geometries: [{ type: "Point", coordinates: [262000, 6247000] }],
    };
    expect(check(feature(geometry))[0]?.path).toBe(
      "/geometry/geometries/0/coordinates",
    );
    expect(check(feature(null))).toEqual([]);
    expect(check("x")).toEqual([]);
  });

  it("recognises Web Mercator and the national grids by what they would be", () => {
    expect(codes(check(point(2051000, -4010000)))).toContain("EPSG:3857");
    expect(codes(check(point(538877, 177292)))).toContain("EPSG:27700");
    expect(codes(check(point(652000, 6862000)))).toContain("EPSG:2154");
    expect(codes(check(point(1748000, 5427000)))).toContain("EPSG:2193");
    expect(codes(check(point(830000, 7290000)))).toContain("EPSG:3006");
    expect(codes(check(point(95000, 6700000)))).toContain("EPSG:3067");
    expect(codes(check(point(780000, 630000)))).toContain("EPSG:3812");
  });

  it.each([
    ["EPSG:2180", "PL", [637382, 486757], [567614, 244588]],
    ["EPSG:3346", "LT", [582510, 6061949], [320525, 6177990]],
    ["EPSG:3059", "LV", [506399, 311781], [506399, 311781]],
    ["EPSG:3301", "EE", [542763, 6589036], [659617, 6474083]],
    ["EPSG:2169", "LU", [77382, 75220], [77382, 75220]],
    ["EPSG:3763", "PT", [-87503, -104539], [-41631, 165532]],
    ["EPSG:8088", "IS", [2556816, 208195], [2741833, 376115]],
  ] as const)(
    "ranks %s first for %s, in two places",
    async (code, region, first, second) => {
      for (const [x, y] of [first, second]) {
        const found = projectedCoordsRule.check(
          point(x, y),
          await withRegion(region),
        );
        expect(codes(found)[0]).toBe(code);
      }
    },
  );

  it.each([
    ["EPSG:2180", "DE", [391000, 5820000]],
    ["EPSG:2180", "CZ", [458000, 5548000]],
    ["EPSG:2180", "LT", [582510, 6061949]],
    ["EPSG:3346", "PL", [637382, 486757]],
    ["EPSG:3346", "LV", [506399, 311781]],
    ["EPSG:3346", "EE", [542763, 6589036]],
    ["EPSG:3059", "LT", [582510, 6061949]],
    ["EPSG:3059", "EE", [372500, 6590500]],
    ["EPSG:3301", "FI", [385700, 6672000]],
    ["EPSG:3301", "LV", [506399, 311781]],
    ["EPSG:2169", "BE", [649300, 670700]],
    ["EPSG:2169", "FR", [652000, 6862000]],
    ["EPSG:2169", "DE", [356000, 5645000]],
    ["EPSG:3763", "ES", [440000, 4474000]],
    ["EPSG:8088", "IE", [715830, 734697]],
    ["EPSG:8088", "GB", [538877, 177292]],
    ["EPSG:8088", "NO", [597600, 6643000]],
  ] as const)(
    "does not name %s for data in %s",
    async (code, region, [x, y]) => {
      const found = projectedCoordsRule.check(
        point(x, y),
        await withRegion(region),
      );
      expect(codes(found)).not.toContain(code);
    },
  );

  it("names the grids that fit few other systems without a region", () => {
    expect(codes(check(point(77382, 75220)))).toContain("EPSG:2169");
    expect(codes(check(point(-87503, -104539)))).toContain("EPSG:3763");
    expect(codes(check(point(2556816, 208195)))).toContain("EPSG:8088");
  });

  it("can name a Lo zone when nothing earlier in the list fits", () => {
    expect(codes(check(point(53334.74, 3755481.06)))).toContain("EPSG:2048");
  });

  it("never throws on any numbers", async () => {
    await fc.assert(
      fc.property(
        fc.double({ noNaN: true }),
        fc.double({ noNaN: true }),
        (x, y) => {
          expect(() => check(point(x, y))).not.toThrow();
        },
      ),
    );
  });
});

describe("projected-coords with a region", () => {
  it("ranks the UTM zone that lands in the country first (Cape Town, 34S)", async () => {
    const found = projectedCoordsRule.check(
      point(262000, 6247000),
      await withRegion("ZA"),
    );
    expect(codes(found)[0]).toBe("EPSG:32734");
    expect(
      ((found[0]?.data?.candidates ?? []) as { reason: string }[])[0]?.reason,
    ).toContain("in ZA");
  });

  it("ranks Lambert-93 first for French coordinates", async () => {
    const found = projectedCoordsRule.check(
      point(652000, 6862000),
      await withRegion("FR"),
    );
    expect(codes(found)[0]).toBe("EPSG:2154");
  });

  it("ranks Web Mercator first for Web Mercator metres", async () => {
    const found = projectedCoordsRule.check(
      point(2051000, -4010000),
      await withRegion("ZA"),
    );
    expect(codes(found)[0]).toBe("EPSG:3857");
  });

  it("names up to three systems and says when none puts the data in the region", async () => {
    const none = projectedCoordsRule.check(
      point(538877, 177292),
      await withRegion("ZA"),
    );
    expect(none[0]?.message).toContain("put them in ZA");
    const several = projectedCoordsRule.check(
      point(500000, 3000000),
      await withRegion("EG", "SA", "LY", "SD"),
    );
    expect(codes(several).length).toBeLessThanOrEqual(3);
  });

  it("ranks the Irish grid first for Irish coordinates", async () => {
    const found = projectedCoordsRule.check(
      point(600000, 750000),
      await withRegion("IE"),
    );
    expect(codes(found)[0]).toBe("EPSG:2157");
  });

  it("ranks NZTM2000 first for New Zealand coordinates, and not first for Australia", async () => {
    const nz = projectedCoordsRule.check(
      point(1748000, 5427000),
      await withRegion("NZ"),
    );
    expect(codes(nz)[0]).toBe("EPSG:2193");

    const au = projectedCoordsRule.check(
      point(334890, 6252300),
      await withRegion("AU"),
    );
    expect(codes(au)[0]).not.toBe("EPSG:2193");
    expect(codes(au)).not.toContain("EPSG:2193");
  });

  it("ranks SWEREF99 TM first for Swedish coordinates, and not first for neighbouring countries", async () => {
    const se = projectedCoordsRule.check(
      point(674000, 6580000),
      await withRegion("SE"),
    );
    expect(codes(se)[0]).toBe("EPSG:3006");

    const no = projectedCoordsRule.check(
      point(597600, 6643000),
      await withRegion("NO"),
    );
    expect(codes(no)[0]).not.toBe("EPSG:3006");
    expect(codes(no)[0]).toBe("EPSG:32632");

    const fi = projectedCoordsRule.check(
      point(385000, 6671000),
      await withRegion("FI"),
    );
    expect(codes(fi)[0]).not.toBe("EPSG:3006");
    expect(codes(fi)[0]).toBe("EPSG:3067");
    expect(codes(fi)).toContain("EPSG:32635");
  });

  it("ranks ETRS-TM35FIN first for Finnish coordinates, and not for Sweden or Norway", async () => {
    const fi = projectedCoordsRule.check(
      point(385726, 6671617),
      await withRegion("FI"),
    );
    expect(codes(fi)[0]).toBe("EPSG:3067");

    const easternFi = projectedCoordsRule.check(
      point(638000, 6946000),
      await withRegion("FI"),
    );
    expect(codes(easternFi)[0]).toBe("EPSG:3067");

    const se = projectedCoordsRule.check(
      point(674000, 6580000),
      await withRegion("SE"),
    );
    expect(codes(se)).not.toContain("EPSG:3067");

    const no = projectedCoordsRule.check(
      point(597600, 6643000),
      await withRegion("NO"),
    );
    expect(codes(no)).not.toContain("EPSG:3067");

    // Tallinn UTM 35N lies inside ETRS-TM35FIN's areaOfUse ([19.08, 58.84, 31.59, 70.09]),
    // so EPSG:3067 ties with EPSG:32635 and is listed ahead of it.
    const ee = projectedCoordsRule.check(
      point(372500, 6590500),
      await withRegion("EE"),
    );
    expect(codes(ee)[0]).toBe("EPSG:3067");
    expect(codes(ee)).toContain("EPSG:32635");
  });

  it("ranks Austria Lambert first for Austrian coordinates, and not for neighbouring countries", async () => {
    const vienna = projectedCoordsRule.check(
      point(625600, 483500),
      await withRegion("AT"),
    );
    expect(codes(vienna)[0]).toBe("EPSG:31287");

    const innsbruck = projectedCoordsRule.check(
      point(253300, 378500),
      await withRegion("AT"),
    );
    expect(codes(innsbruck)[0]).toBe("EPSG:31287");

    for (const [region, coords] of [
      ["DE", [691000, 5335000]],
      ["CH", [464000, 5246000]],
      ["CZ", [457000, 5548000]],
      ["SK", [657000, 5334000]],
      ["SI", [462000, 5100000]],
      ["IT", [680000, 5152000]],
    ] as const) {
      const found = projectedCoordsRule.check(
        point(coords[0], coords[1]),
        await withRegion(region),
      );
      expect(codes(found)).not.toContain("EPSG:31287");
    }
  });

  it("ranks Belgian Lambert 2008 first for Belgian coordinates, and not for neighbouring countries", async () => {
    const brussels = projectedCoordsRule.check(
      point(649300, 670700),
      await withRegion("BE"),
    );
    expect(codes(brussels)[0]).toBe("EPSG:3812");

    const easternBe = projectedCoordsRule.check(
      point(780000, 630000),
      await withRegion("BE"),
    );
    expect(codes(easternBe)[0]).toBe("EPSG:3812");

    for (const [region, coords] of [
      ["FR", [652000, 6862000]],
      ["NL", [629000, 5804000]],
      ["LU", [290000, 5500000]],
      ["DE", [356000, 5645000]],
    ] as const) {
      const found = projectedCoordsRule.check(
        point(coords[0], coords[1]),
        await withRegion(region),
      );
      expect(codes(found)).not.toContain("EPSG:3812");
    }
  });

  it("requires at least half of sampled positions to land inside the region", async () => {
    const halfInside = feature({
      type: "LineString",
      coordinates: [
        [625600, 483500],
        [500000, 2000000],
      ],
    });
    expect(
      codes(projectedCoordsRule.check(halfInside, await withRegion("AT"))),
    ).toContain("EPSG:31287");

    const minorityInside = feature({
      type: "LineString",
      coordinates: [
        [625600, 483500],
        [500000, 2000000],
        [500000, 2001000],
      ],
    });
    expect(
      codes(projectedCoordsRule.check(minorityInside, await withRegion("AT"))),
    ).not.toContain("EPSG:31287");
  });

  it("names the South African Lo zone for South African coordinates", async () => {
    const capeTown = projectedCoordsRule.check(
      point(53334.74, 3755481.06),
      await withRegion("ZA"),
    );
    expect(codes(capeTown)[0]).toBe("EPSG:2048");

    const walvisBay = projectedCoordsRule.check(
      point(55000, 2540000),
      await withRegion("NA"),
    );
    expect(codes(walvisBay)[0]).toBe("EPSG:2046");
  });

  it("leaves the Lo zones out for a country they do not cover", async () => {
    const found = projectedCoordsRule.check(
      point(53334.74, 3755481.06),
      await withRegion("AU"),
    );
    expect(
      codes(found).filter((code) => /^EPSG:20(4[6-9]|5[0-5])$/.test(code)),
    ).toEqual([]);
  });

  it("does nothing special when the countries are missing", () => {
    const found = projectedCoordsRule.check(point(262000, 6247000), {
      regions: ["ZA"],
      countries: undefined,
    });
    expect(found[0]?.data?.candidates).toEqual([]);
  });
});

describe("projected-coords reprojection command", () => {
  const COMMAND = "ogr2ogr -s_srs";

  it("adds a command for one system that fits every position, and keeps the guess visible", async () => {
    const [finding] = projectedCoordsRule.check(
      point(530000, 180000),
      await withRegion("GB"),
    );
    expect(codes([finding] as never)).toEqual(["EPSG:27700"]);
    expect(finding?.message).toContain(
      "If the data is in EPSG:27700, check that first and then run: ogr2ogr -s_srs EPSG:27700 -t_srs EPSG:4326 -f GeoJSON out.geojson in.geojson",
    );
    expect(finding?.data?.command).toBe(
      "ogr2ogr -s_srs EPSG:27700 -t_srs EPSG:4326 -f GeoJSON out.geojson in.geojson",
    );
  });

  it("adds none when several systems fit", async () => {
    const [finding] = projectedCoordsRule.check(
      point(262000, 6247000),
      noRegion,
    );
    expect(finding?.message).not.toContain(COMMAND);
    expect(finding?.data?.command).toBeUndefined();
  });

  it("adds none when the numbers fit no system", () => {
    const [finding] = projectedCoordsRule.check(point(1e9, 1e9), noRegion);
    expect(finding?.message).not.toContain(COMMAND);
  });

  it("adds none for a Lo zone, whose axes are westing then southing", async () => {
    const found = projectedCoordsRule.check(
      point(-25000, -3750000),
      await withRegion("ZA"),
    );
    expect(found[0]?.message).not.toContain(COMMAND);
  });

  it("adds none when the one system fits only part of the positions", async () => {
    const found = projectedCoordsRule.check(
      feature({
        type: "MultiPoint",
        coordinates: [
          [530000, 180000],
          [530000, 180000],
          [530000, 180000],
          [1, 1000],
        ],
      }),
      await withRegion("GB"),
    );
    expect(found[0]?.message).not.toContain(COMMAND);
  });
});
