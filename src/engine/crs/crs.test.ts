// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { describe, expect, it } from "vitest";
import {
  AIRY_1830,
  BESSEL_1841,
  GRS80,
  INTERNATIONAL_1924,
  inverseWebMercator,
  lambertConformalConic,
  transverseMercator,
  WEB_MERCATOR_RADIUS,
  WGS84,
} from "./projections.js";
import { fitsArea, OTHER_SYSTEMS, UTM_SYSTEMS } from "./systems.js";

const utmZone = (code: number) => {
  const found = UTM_SYSTEMS.find((system) => system.code === `EPSG:${code}`);
  if (found === undefined) {
    throw new Error(`no UTM system EPSG:${code}`);
  }
  return found;
};

const close = (
  actual: readonly number[],
  expected: readonly number[],
  places = 6,
) => {
  expect(actual[0]).toBeCloseTo(expected[0] as number, places);
  expect(actual[1]).toBeCloseTo(expected[1] as number, places);
};

const utm31 = {
  ellipsoid: WGS84,
  centralMeridian: 3,
  latitudeOfOrigin: 0,
  scale: 0.9996,
  falseEasting: 500000,
  falseNorthing: 0,
};

describe("transverseMercator", () => {
  it("puts the false origin on the central meridian at the equator", () => {
    close(transverseMercator(utm31)(500000, 0), [3, 0], 9);
  });

  it("gives the published northing for 45 degrees on the central meridian", () => {
    close(transverseMercator(utm31)(500000, 4982950.4), [3, 45], 6);
  });

  it("finds the Eiffel Tower from its UTM 31N coordinates", () => {
    close(transverseMercator(utm31)(448251.9, 5411932.7), [2.2945, 48.8584], 3);
  });

  it("honours a latitude of origin, a false northing and another ellipsoid", () => {
    const bng = OTHER_SYSTEMS.find((system) => system.code === "EPSG:27700");
    close(bng?.inverse(400000, -100000) ?? [], [-2, 49], 9);
    const itm = OTHER_SYSTEMS.find((system) => system.code === "EPSG:2157");
    close(itm?.inverse(600000, 750000) ?? [], [-8, 53.5], 9);
    expect(AIRY_1830.a).toBeLessThan(WGS84.a);
    expect(GRS80.a).toBe(WGS84.a);
  });

  it("finds Greenwich on the British National Grid, within the datum shift", () => {
    const bng = OTHER_SYSTEMS.find((system) => system.code === "EPSG:27700");
    close(bng?.inverse(538877, 177292) ?? [], [0, 51.4772], 2);
  });

  it("finds Wellington on NZTM2000", () => {
    const nztm = OTHER_SYSTEMS.find((system) => system.code === "EPSG:2193");
    close(nztm?.inverse(1600000, 10000000) ?? [], [173, 0], 9);
    close(nztm?.inverse(1748000, 5427000) ?? [], [174.77, -41.29], 1);
  });

  it("finds Stockholm on SWEREF99 TM", () => {
    const sweref = OTHER_SYSTEMS.find((system) => system.code === "EPSG:3006");
    close(sweref?.inverse(500000, 0) ?? [], [15, 0], 9);
    close(sweref?.inverse(674000, 6580000) ?? [], [18.06, 59.33], 1);
  });

  it("finds Helsinki on ETRS-TM35FIN", () => {
    const tm35fin = OTHER_SYSTEMS.find((system) => system.code === "EPSG:3067");
    close(tm35fin?.inverse(500000, 0) ?? [], [27, 0], 9);
    close(tm35fin?.inverse(385726, 6671617) ?? [], [24.94, 60.17], 2);
  });
});

describe("the South African Lo systems", () => {
  const lo = (zone: number) =>
    OTHER_SYSTEMS.find(
      (system) => system.code === `EPSG:${2046 + (zone - 15) / 2}`,
    );

  it("has all ten Hartebeesthoek94 Lo zones, EPSG:2046 to EPSG:2055", () => {
    const zones = OTHER_SYSTEMS.filter((system) =>
      system.name.startsWith("Hartebeesthoek94 / Lo"),
    );
    expect(zones.map((system) => system.code)).toEqual(
      Array.from({ length: 10 }, (_, index) => `EPSG:${2046 + index}`),
    );
    expect(zones.map((system) => system.name)).toEqual(
      Array.from(
        { length: 10 },
        (_, index) => `Hartebeesthoek94 / Lo${15 + index * 2}`,
      ),
    );
  });

  it("puts the central meridian at the origin of its zone", () => {
    for (const zone of [15, 17, 19, 21, 23, 25, 27, 29, 31, 33]) {
      close(lo(zone)?.inverse(0, 0) ?? [], [zone, 0], 9);
    }
  });

  it("reads the first number as westing and the second as southing", () => {
    // Values from PROJ (EPSG:4326 to the Lo zone), in the registry's axis order.
    close(lo(19)?.inverse(53334.74, 3755481.06) ?? [], [18.4232, -33.9249], 5);
    close(lo(25)?.inverse(-55457.22, 3759386.77) ?? [], [25.6, -33.96], 5);
    close(lo(27)?.inverse(77877.32, 3220617.41) ?? [], [26.2, -29.1], 5);
    close(lo(29)?.inverse(95219.42, 2899796.31) ?? [], [28.0473, -26.2041], 5);
    close(lo(31)?.inverse(-2106.37, 3304450.32) ?? [], [31.0218, -29.8587], 5);
  });
});

describe("lambertConformalConic", () => {
  const lambert = {
    ellipsoid: GRS80,
    firstParallel: 49,
    secondParallel: 44,
    latitudeOfOrigin: 46.5,
    centralMeridian: 3,
    falseEasting: 700000,
    falseNorthing: 6600000,
  };

  it("puts the false origin at its latitude and central meridian", () => {
    close(lambertConformalConic(lambert)(700000, 6600000), [3, 46.5], 9);
  });

  it("finds Paris from Lambert-93 coordinates", () => {
    close(lambertConformalConic(lambert)(652000, 6862000), [2.35, 48.85], 1);
  });

  it("finds Vienna on Austria Lambert, within the datum shift", () => {
    const austria = OTHER_SYSTEMS.find(
      (system) => system.code === "EPSG:31287",
    );
    close(austria?.inverse(400000, 400000) ?? [], [13 + 20 / 60, 47.5], 9);
    close(austria?.inverse(625600, 483500) ?? [], [16.37, 48.21], 1);
    expect(BESSEL_1841.a).toBeLessThan(WGS84.a);
  });

  it("finds Brussels on Belgian Lambert 2008", () => {
    const belgium = OTHER_SYSTEMS.find((system) => system.code === "EPSG:3812");
    close(
      belgium?.inverse(649328, 665262) ?? [],
      [4.35921583333333, 50.797815],
      9,
    );
    close(belgium?.inverse(649300, 670700) ?? [], [4.36, 50.85], 1);
  });
});

describe("the Baltic, Polish, Luxembourg, Portuguese and Icelandic grids", () => {
  const system = (code: string) =>
    OTHER_SYSTEMS.find((candidate) => candidate.code === code);

  it.each([
    ["EPSG:2180", 500000, -5300000, 19, 0],
    ["EPSG:3346", 500000, 0, 24, 0],
    ["EPSG:3059", 500000, -6000000, 24, 0],
    ["EPSG:3301", 500000, 6375000, 24, 57.5175539305556],
    ["EPSG:2169", 80000, 100000, 6.16666666666667, 49.8333333333333],
    ["EPSG:3763", 0, 0, -8.13310833333333, 39.6682583333333],
    ["EPSG:8088", 2700000, 300000, -19, 65],
  ])(
    "puts the origin of %s at its registry longitude and latitude",
    (code, x, y, longitude, latitude) => {
      close(system(code)?.inverse(x, y) ?? [], [longitude, latitude], 9);
    },
  );

  it.each([
    ["EPSG:2180", 637382, 486757, 21.0122, 52.2297],
    ["EPSG:3346", 582510, 6061949, 25.2797, 54.6872],
    ["EPSG:3059", 506399, 311781, 24.1052, 56.9496],
    ["EPSG:3301", 542763, 6589036, 24.7536, 59.437],
    ["EPSG:3763", -87503, -104539, -9.1393, 38.7223],
    ["EPSG:8088", 2556816, 208195, -21.9426, 64.1466],
  ])("finds a known place on %s", (code, x, y, longitude, latitude) => {
    close(system(code)?.inverse(x, y) ?? [], [longitude, latitude], 3);
  });

  it("finds Luxembourg City on LUREF, within the datum shift", () => {
    close(
      system("EPSG:2169")?.inverse(77382, 75220) ?? [],
      [6.1319, 49.6116],
      2,
    );
    expect(INTERNATIONAL_1924.a).toBeGreaterThan(WGS84.a);
  });
});

describe("inverseWebMercator", () => {
  it("is the origin at the origin and 180 degrees at the edge", () => {
    close(inverseWebMercator(0, 0), [0, 0], 12);
    expect(inverseWebMercator(Math.PI * WEB_MERCATOR_RADIUS, 0)[0]).toBeCloseTo(
      180,
      9,
    );
  });

  it("inverts the forward formula", () => {
    const longitude = 18.4241;
    const x = (longitude * Math.PI * WEB_MERCATOR_RADIUS) / 180;
    const latitude = -33.9249;
    const y =
      WEB_MERCATOR_RADIUS *
      Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360));
    close(inverseWebMercator(x, y), [longitude, latitude], 9);
  });
});

describe("the candidate systems", () => {
  it("lists a UTM zone with its EPSG code and name, north and south", () => {
    expect(utmZone(32734)).toMatchObject({
      code: "EPSG:32734",
      name: "WGS 84 / UTM zone 34S",
    });
    expect(utmZone(32631)).toMatchObject({
      code: "EPSG:32631",
      name: "WGS 84 / UTM zone 31N",
    });
  });

  it("has sixty zones in each hemisphere", () => {
    const zones = UTM_SYSTEMS;
    expect(zones).toHaveLength(120);
    expect(new Set(zones.map((zone) => zone.code)).size).toBe(120);
  });

  it("puts a southern northing south of the equator", () => {
    const zone = utmZone(32734);
    const [longitude, latitude] = zone.inverse(262000, 6247000);
    expect(longitude).toBeCloseTo(18.4, 0);
    expect(latitude).toBeCloseTo(-33.9, 0);
  });

  it("decides whether a result is in the area of use, with a margin", () => {
    const zone = utmZone(32734);
    expect(fitsArea(zone, [18.4, -33.9])).toBe(true);
    expect(fitsArea(zone, [10, -33.9])).toBe(false);
    expect(fitsArea(zone, [18.4, 10])).toBe(false);
    expect(fitsArea(zone, [Number.NaN, -33.9])).toBe(false);

    const austria = OTHER_SYSTEMS.find(
      (system) => system.code === "EPSG:31287",
    );
    expect(austria).toBeDefined();
    if (austria !== undefined) {
      expect(fitsArea(austria, [9.03, 46.4])).toBe(true);
      expect(fitsArea(austria, [9.02, 46.4])).toBe(false);
      expect(fitsArea(austria, [17.67, 49.52])).toBe(true);
      expect(fitsArea(austria, [17.68, 49.52])).toBe(false);
    }
  });

  it("builds the UTM zone list once", async () => {
    const again = await import("./systems.js");
    expect(again.UTM_SYSTEMS).toBe(UTM_SYSTEMS);
  });

  it("describes each other system's range", () => {
    for (const system of OTHER_SYSTEMS) {
      expect(system.describeRange.length).toBeGreaterThan(10);
    }
  });
});

describe("results at the edges of the zones and in the conic systems", () => {
  const cases: readonly [string, number, number, number, number][] = [
    ["EPSG:32631", 500000, 9330000, 3, 84.01707470947385],
    ["EPSG:32631", 166000, 9330000, -23.61836660387424, 83.3137947054793],
    ["EPSG:32631", 834000, 9330000, 29.618366603874236, 83.3137947054793],
    ["EPSG:32734", 500000, 1120000, 21, -79.98579211807974],
    ["EPSG:32734", 166000, 1120000, 4.278681853708202, -79.55309216320224],
    ["EPSG:2154", 650000, 6500000, 2.358628108240028, 45.597689546472424],
    ["EPSG:31287", 500000, 500000, 14.68415173953929, 48.39191958337961],
    ["EPSG:3812", 500000, 500000, 2.3063923288923527, 49.29347501650915],
    ["EPSG:3006", 650000, 6500000, 17.582449511121858, 58.61437229694774],
  ];

  it.each(cases)(
    "%s at %d, %d is unchanged",
    (code, x, y, longitude, latitude) => {
      const system = [...OTHER_SYSTEMS, ...UTM_SYSTEMS].find(
        (candidate) => candidate.code === code,
      );
      close(system?.inverse(x, y) ?? [], [longitude, latitude], 10);
    },
  );
});
