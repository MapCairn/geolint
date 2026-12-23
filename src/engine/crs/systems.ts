// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import {
  AIRY_1830,
  BESSEL_1841,
  GRS80,
  INTERNATIONAL_1924,
  inverseWebMercator,
  type LonLat,
  lambertConformalConic,
  transverseMercator,
  WGS84,
} from "./projections.js";

/** A coordinate system a file with out-of-range coordinates might be in. */
export interface CandidateSystem {
  /** An EPSG code such as `EPSG:3857`. */
  readonly code: string;
  readonly name: string;
  /** West, south, east and north of where the system is meant to be used, in degrees. */
  readonly areaOfUse: readonly [number, number, number, number];
  /** Longitude and latitude from the system's x and y, in meters. */
  readonly inverse: (x: number, y: number) => LonLat;
  /** Why a pair of numbers could be in this system, written for the finding. */
  readonly describeRange: string;
  /** True when the registry's axes are not easting then northing, so a converter may read the numbers the other way round. */
  readonly unusualAxes?: true;
}

/** How far outside its area of use a result may fall and still count as a fit, in degrees. */
const AREA_MARGIN = 0.5;

/** The most a Web Mercator y can be, and so the latitude limit of the system. */
const WEB_MERCATOR_LATITUDE_LIMIT = 85.06;

/** Whether the longitude and latitude fall inside the area of use, with a small margin. */
export function fitsArea(system: CandidateSystem, point: LonLat): boolean {
  const [west, south, east, north] = system.areaOfUse;
  const [longitude, latitude] = point;
  return (
    Number.isFinite(longitude) &&
    Number.isFinite(latitude) &&
    longitude >= west - AREA_MARGIN &&
    longitude <= east + AREA_MARGIN &&
    latitude >= south - AREA_MARGIN &&
    latitude <= north + AREA_MARGIN
  );
}

/** Degrees of longitude one UTM zone spans. */
const UTM_ZONE_WIDTH = 6;

const UTM_HALF_ZONE = UTM_ZONE_WIDTH / 2;

/** The central meridian of a notional zone 0, so zone 1 is centered on 177 degrees west. */
const UTM_ZONE_ORIGIN = -180 - UTM_HALF_ZONE;
const UTM_ZONES = 60;
const UTM_SCALE = 0.9996;
const UTM_FALSE_EASTING = 500000;

/** What differs between the two halves of the UTM grid. */
interface UtmHemisphere {
  readonly suffix: "N" | "S";
  readonly codeBase: number;
  readonly falseNorthing: number;
  /** South and north limits of the hemisphere's area of use, in degrees. */
  readonly latitudes: readonly [number, number];
}

const UTM_HEMISPHERES: readonly UtmHemisphere[] = [
  { suffix: "N", codeBase: 32600, falseNorthing: 0, latitudes: [0, 84] },
  {
    suffix: "S",
    codeBase: 32700,
    falseNorthing: 10000000,
    latitudes: [-80, 0],
  },
];

/** The UTM zone's central meridian, in degrees. */
function zoneMeridian(zone: number): number {
  return zone * UTM_ZONE_WIDTH + UTM_ZONE_ORIGIN;
}

/** One UTM zone in one hemisphere, on WGS 84. */
function utmSystem(zone: number, hemisphere: UtmHemisphere): CandidateSystem {
  const meridian = zoneMeridian(zone);
  const [south, north] = hemisphere.latitudes;
  return {
    code: `EPSG:${hemisphere.codeBase + zone}`,
    name: `WGS 84 / UTM zone ${zone}${hemisphere.suffix}`,
    areaOfUse: [
      meridian - UTM_HALF_ZONE,
      south,
      meridian + UTM_HALF_ZONE,
      north,
    ],
    inverse: transverseMercator({
      ellipsoid: WGS84,
      centralMeridian: meridian,
      latitudeOfOrigin: 0,
      scale: UTM_SCALE,
      falseEasting: UTM_FALSE_EASTING,
      falseNorthing: hemisphere.falseNorthing,
    }),
    describeRange:
      "easting between 166,000 and 834,000 and a northing that fits the hemisphere",
  };
}

/** Every UTM zone, north then south, built once. */
export const UTM_SYSTEMS: readonly CandidateSystem[] = UTM_HEMISPHERES.flatMap(
  (hemisphere) =>
    Array.from({ length: UTM_ZONES }, (_, index) =>
      utmSystem(index + 1, hemisphere),
    ),
);

const webMercator: CandidateSystem = {
  code: "EPSG:3857",
  name: "WGS 84 / Pseudo-Mercator (Web Mercator)",
  areaOfUse: [
    -180,
    -WEB_MERCATOR_LATITUDE_LIMIT,
    180,
    WEB_MERCATOR_LATITUDE_LIMIT,
  ],
  inverse: inverseWebMercator,
  describeRange:
    "meters from the equator and the prime meridian, up to about 20 million",
};

/** West, south, east and north of the area the British National Grid covers, in degrees. */
const BRITISH_NATIONAL_GRID_AREA = [-9, 49.75, 2, 61] as const;

const britishNationalGrid: CandidateSystem = {
  code: "EPSG:27700",
  name: "OSGB36 / British National Grid",
  areaOfUse: BRITISH_NATIONAL_GRID_AREA,
  inverse: transverseMercator({
    ellipsoid: AIRY_1830,
    centralMeridian: -2,
    latitudeOfOrigin: 49,
    scale: 0.9996012717,
    falseEasting: 400000,
    falseNorthing: -100000,
  }),
  describeRange: "an easting under 700,000 and a northing under 1,300,000",
};

const irishTransverseMercator: CandidateSystem = {
  code: "EPSG:2157",
  name: "IRENET95 / Irish Transverse Mercator",
  areaOfUse: [-10.5, 51.4, -5.9, 55.5],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: -8,
    latitudeOfOrigin: 53.5,
    scale: 0.99982,
    falseEasting: 600000,
    falseNorthing: 750000,
  }),
  describeRange: "an easting around 600,000 and a northing around 750,000",
};

const lambert93: CandidateSystem = {
  code: "EPSG:2154",
  name: "RGF93 v1 / Lambert-93",
  areaOfUse: [-9.86, 41.15, 10.38, 51.56],
  inverse: lambertConformalConic({
    ellipsoid: GRS80,
    firstParallel: 49,
    secondParallel: 44,
    latitudeOfOrigin: 46.5,
    centralMeridian: 3,
    falseEasting: 700000,
    falseNorthing: 6600000,
  }),
  describeRange: "an easting around 700,000 and a northing around 6,600,000",
};

const newZealandTransverseMercator: CandidateSystem = {
  code: "EPSG:2193",
  name: "NZGD2000 / New Zealand Transverse Mercator 2000",
  areaOfUse: [166.37, -47.33, 178.63, -34.1],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: 173,
    latitudeOfOrigin: 0,
    scale: 0.9996,
    falseEasting: 1600000,
    falseNorthing: 10000000,
  }),
  describeRange:
    "an easting around 1,600,000 and a northing around 5,000,000 to 6,200,000",
};

const sweref99Tm: CandidateSystem = {
  code: "EPSG:3006",
  name: "SWEREF99 TM",
  areaOfUse: [10.03, 54.96, 24.17, 69.07],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: 15,
    latitudeOfOrigin: 0,
    scale: 0.9996,
    falseEasting: 500000,
    falseNorthing: 0,
  }),
  describeRange:
    "an easting around 500,000 and a northing around 6,100,000 to 7,700,000",
};

const etrsTm35Fin: CandidateSystem = {
  code: "EPSG:3067",
  name: "ETRS89 / TM35FIN(E,N)",
  areaOfUse: [19.08, 58.84, 31.59, 70.09],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: 27,
    latitudeOfOrigin: 0,
    scale: 0.9996,
    falseEasting: 500000,
    falseNorthing: 0,
  }),
  describeRange:
    "an easting around 500,000 and a northing around 6,600,000 to 7,800,000",
};

const austriaLambert: CandidateSystem = {
  code: "EPSG:31287",
  name: "MGI / Austria Lambert",
  areaOfUse: [9.53, 46.4, 17.17, 49.02],
  inverse: lambertConformalConic({
    ellipsoid: BESSEL_1841,
    firstParallel: 49,
    secondParallel: 46,
    latitudeOfOrigin: 47.5,
    centralMeridian: 13 + 20 / 60,
    falseEasting: 400000,
    falseNorthing: 400000,
  }),
  describeRange:
    "an easting around 100,000 to 700,000 and a northing around 270,000 to 580,000",
};

const belgianLambert2008: CandidateSystem = {
  code: "EPSG:3812",
  name: "ETRS89 / Belgian Lambert 2008",
  areaOfUse: [2.5, 49.5, 6.4, 51.51],
  inverse: lambertConformalConic({
    ellipsoid: GRS80,
    firstParallel: 49 + 50 / 60,
    secondParallel: 51 + 10 / 60,
    latitudeOfOrigin: 50.797815,
    centralMeridian: 4.35921583333333,
    falseEasting: 649328,
    falseNorthing: 665262,
  }),
  describeRange: "an easting around 650,000 and a northing around 665,000",
};

const poland1992: CandidateSystem = {
  code: "EPSG:2180",
  name: "ETRS89 / Poland CS92",
  areaOfUse: [14.14, 49, 24.15, 55.93],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: 19,
    latitudeOfOrigin: 0,
    scale: 0.9993,
    falseEasting: 500000,
    falseNorthing: -5300000,
  }),
  describeRange:
    "an easting around 150,000 to 850,000 and a northing around 120,000 to 800,000",
};

const lithuaniaLks94: CandidateSystem = {
  code: "EPSG:3346",
  name: "ETRS89 / Lithuania TM (LKS94)",
  areaOfUse: [19.02, 53.89, 26.82, 56.45],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: 24,
    latitudeOfOrigin: 0,
    scale: 0.9998,
    falseEasting: 500000,
    falseNorthing: 0,
  }),
  describeRange:
    "an easting around 300,000 to 700,000 and a northing around 5,970,000 to 6,260,000",
};

const latviaLks92: CandidateSystem = {
  code: "EPSG:3059",
  name: "ETRS89 / Latvia TM (LKS-92)",
  areaOfUse: [19.06, 55.67, 28.24, 58.09],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: 24,
    latitudeOfOrigin: 0,
    scale: 0.9996,
    falseEasting: 500000,
    falseNorthing: -6000000,
  }),
  describeRange:
    "an easting around 300,000 to 750,000 and a northing around 150,000 to 420,000",
};

const estonia1997: CandidateSystem = {
  code: "EPSG:3301",
  name: "Estonian Coordinate System of 1997",
  areaOfUse: [20.37, 57.52, 28.2, 60],
  inverse: lambertConformalConic({
    ellipsoid: GRS80,
    firstParallel: 59 + 20 / 60,
    secondParallel: 58,
    latitudeOfOrigin: 57.5175539305556,
    centralMeridian: 24,
    falseEasting: 500000,
    falseNorthing: 6375000,
  }),
  describeRange:
    "an easting around 300,000 to 750,000 and a northing around 6,370,000 to 6,640,000",
};

const luxembourgLuref: CandidateSystem = {
  code: "EPSG:2169",
  name: "LUREF / Luxembourg TM",
  areaOfUse: [5.73, 49.44, 6.53, 50.19],
  inverse: transverseMercator({
    ellipsoid: INTERNATIONAL_1924,
    centralMeridian: 6.16666666666667,
    latitudeOfOrigin: 49.8333333333333,
    scale: 1,
    falseEasting: 80000,
    falseNorthing: 100000,
  }),
  describeRange:
    "an easting around 48,000 to 107,000 and a northing around 55,000 to 139,000",
};

const portugalTm06: CandidateSystem = {
  code: "EPSG:3763",
  name: "ETRS89 / Portugal TM06",
  areaOfUse: [-9.56, 36.95, -6.19, 42.16],
  inverse: transverseMercator({
    ellipsoid: GRS80,
    centralMeridian: -8.13310833333333,
    latitudeOfOrigin: 39.6682583333333,
    scale: 1,
    falseEasting: 0,
    falseNorthing: 0,
  }),
  describeRange:
    "an easting around -120,000 to 120,000 and a northing around -300,000 to 280,000",
};

const icelandLambert2016: CandidateSystem = {
  code: "EPSG:8088",
  name: "ISN2016 / Lambert 2016",
  areaOfUse: [-30.87, 59.96, -5.55, 69.59],
  inverse: lambertConformalConic({
    ellipsoid: GRS80,
    firstParallel: 64.25,
    secondParallel: 65.75,
    latitudeOfOrigin: 65,
    centralMeridian: -19,
    falseEasting: 2700000,
    falseNorthing: 300000,
  }),
  describeRange:
    "an easting around 2,300,000 to 3,100,000 and a northing around 0 to 700,000",
};

/** One zone of the South African Lo system: its EPSG code, central meridian and area of use. */
interface LoZone {
  readonly code: number;
  readonly centralMeridian: number;
  readonly areaOfUse: readonly [number, number, number, number];
}

/**
 * The Hartebeesthoek94 Lo zones, EPSG:2046 to EPSG:2055, with the area of use
 * the registry gives each one. Lo15 covers only Walvis Bay.
 */
const LO_ZONES: readonly LoZone[] = [
  { code: 2046, centralMeridian: 15, areaOfUse: [14.35, -23.15, 14.6, -22.68] },
  { code: 2047, centralMeridian: 17, areaOfUse: [16.45, -33.1, 18, -28.03] },
  { code: 2048, centralMeridian: 19, areaOfUse: [17.99, -34.88, 20, -28.38] },
  {
    code: 2049,
    centralMeridian: 21,
    areaOfUse: [19.99, -34.88, 22.01, -24.76],
  },
  { code: 2050, centralMeridian: 23, areaOfUse: [22, -34.26, 24.01, -25.26] },
  { code: 2051, centralMeridian: 25, areaOfUse: [24, -34.26, 26.01, -24.71] },
  { code: 2052, centralMeridian: 27, areaOfUse: [26, -33.83, 28, -22.92] },
  {
    code: 2053,
    centralMeridian: 29,
    areaOfUse: [27.99, -33.03, 30.01, -22.13],
  },
  {
    code: 2054,
    centralMeridian: 31,
    areaOfUse: [29.99, -31.38, 32.02, -22.22],
  },
  { code: 2055, centralMeridian: 33, areaOfUse: [31.95, -28.94, 32.95, -26.8] },
];

/**
 * One Lo zone. The registry gives its axes as westing then southing, so the
 * first number is meters west of the central meridian and the second is meters
 * south of the equator: both are the negatives of an ordinary easting and northing.
 */
function loSystem(zone: LoZone): CandidateSystem {
  const inverse = transverseMercator({
    ellipsoid: WGS84,
    centralMeridian: zone.centralMeridian,
    latitudeOfOrigin: 0,
    scale: 1,
    falseEasting: 0,
    falseNorthing: 0,
  });
  return {
    code: `EPSG:${zone.code}`,
    name: `Hartebeesthoek94 / Lo${zone.centralMeridian}`,
    areaOfUse: zone.areaOfUse,
    inverse: (westing, southing) => inverse(-westing, -southing),
    unusualAxes: true,
    describeRange:
      "a westing within a degree or so of the zone's central meridian and a southing of about 2,400,000 to 3,900,000",
  };
}

/**
 * The systems besides UTM that are tried. Adding a national grid is adding an
 * entry here; the rule does not change.
 */
export const OTHER_SYSTEMS: readonly CandidateSystem[] = [
  webMercator,
  britishNationalGrid,
  irishTransverseMercator,
  lambert93,
  newZealandTransverseMercator,
  sweref99Tm,
  estonia1997,
  etrsTm35Fin,
  austriaLambert,
  belgianLambert2008,
  poland1992,
  lithuaniaLks94,
  latviaLks92,
  luxembourgLuref,
  portugalTm06,
  icelandLambert2016,
  ...LO_ZONES.map(loSystem),
];
