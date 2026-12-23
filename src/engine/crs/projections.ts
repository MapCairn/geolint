// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** A longitude and a latitude in degrees. */
export type LonLat = readonly [longitude: number, latitude: number];

/** An ellipsoid by its semi-major axis and flattening. */
export interface Ellipsoid {
  readonly a: number;
  readonly f: number;
}

/** The WGS 84 ellipsoid, which GPS and GeoJSON use. */
export const WGS84: Ellipsoid = { a: 6378137, f: 1 / 298.257223563 };

/** The GRS 80 ellipsoid, which ETRS89 and so Lambert-93 and the Irish grid use. It differs from WGS 84 by less than a millimeter. */
export const GRS80: Ellipsoid = { a: 6378137, f: 1 / 298.257222101 };

/** The Airy 1830 ellipsoid, which the British National Grid uses. */
export const AIRY_1830: Ellipsoid = { a: 6377563.396, f: 1 / 299.3249646 };

/** The Bessel 1841 ellipsoid, which Austria Lambert uses. */
export const BESSEL_1841: Ellipsoid = { a: 6377397.155, f: 1 / 299.1528128 };

/** The International 1924 (Hayford) ellipsoid, which the Luxembourg LUREF grid uses. */
export const INTERNATIONAL_1924: Ellipsoid = { a: 6378388, f: 1 / 297 };

const DEGREES = Math.PI / 180;

/**
 * How many times the fixed-point iterations below repeat. Eight steps settle
 * the latitude for the ellipsoids here, including near the poles; the
 * extreme-latitude cases in `crs.test.ts` pin the result.
 */
const LATITUDE_ITERATIONS = 8;

function eccentricity(ellipsoid: Ellipsoid): number {
  return Math.sqrt(ellipsoid.f * (2 - ellipsoid.f));
}

/** The geodetic latitude of a conformal latitude, by fixed-point iteration (it settles in a few steps). */
function geodeticFromConformal(conformal: number, e: number): number {
  let latitude = conformal;
  for (let step = 0; step < LATITUDE_ITERATIONS; step++) {
    latitude = Math.atan(
      Math.sinh(
        Math.asinh(Math.tan(conformal)) +
          e * Math.atanh(e * Math.sin(latitude)),
      ),
    );
  }
  return latitude;
}

/** The conformal latitude of a geodetic latitude, in radians. */
function conformalLatitude(latitude: number, e: number): number {
  return Math.atan(
    Math.sinh(
      Math.asinh(Math.tan(latitude)) - e * Math.atanh(e * Math.sin(latitude)),
    ),
  );
}

/** A map projection's inverse: longitude and latitude from easting and northing in meters. */
export type InverseProjection = (easting: number, northing: number) => LonLat;

/** The definition of a transverse Mercator projection (UTM, a national grid). */
export interface TransverseMercator {
  readonly ellipsoid: Ellipsoid;
  /** Longitude of the central meridian, degrees. */
  readonly centralMeridian: number;
  /** Latitude of the origin, degrees. */
  readonly latitudeOfOrigin: number;
  readonly scale: number;
  readonly falseEasting: number;
  readonly falseNorthing: number;
}

/** The sum of `coefficients[j] * term(2 * (j + 1))`, the shape of every Krüger series. */
function krugerSum(
  coefficients: readonly number[],
  term: (harmonic: number) => number,
): number {
  return coefficients.reduce(
    (sum, coefficient, j) => sum + coefficient * term(2 * (j + 1)),
    0,
  );
}

/**
 * The inverse of a transverse Mercator projection, by the Krüger series
 * (accurate to a millimeter within a few degrees of the central meridian, and
 * good to a meter far beyond it). The series coefficients, the rectifying
 * radius and the origin are worked out once, when the function is made.
 */
export function transverseMercator(
  projection: TransverseMercator,
): InverseProjection {
  const { ellipsoid, scale } = projection;
  const e = eccentricity(ellipsoid);
  const n = ellipsoid.f / (2 - ellipsoid.f);
  const n2 = n * n;
  const n3 = n2 * n;
  const n4 = n3 * n;
  const rectifyingRadius = (ellipsoid.a / (1 + n)) * (1 + n2 / 4 + n4 / 64);
  const alpha = [
    n / 2 - (2 * n2) / 3 + (5 * n3) / 16 + (41 * n4) / 180,
    (13 * n2) / 48 - (3 * n3) / 5 + (557 * n4) / 1440,
    (61 * n3) / 240 - (103 * n4) / 140,
    (49561 * n4) / 161280,
  ];
  const beta = [
    n / 2 - (2 * n2) / 3 + (37 * n3) / 96 - n4 / 360,
    n2 / 48 + n3 / 15 - (437 * n4) / 1440,
    (17 * n3) / 480 - (37 * n4) / 840,
    (4397 * n4) / 161280,
  ];

  const originConformal = conformalLatitude(
    projection.latitudeOfOrigin * DEGREES,
    e,
  );
  const originXi =
    originConformal +
    krugerSum(alpha, (harmonic) => Math.sin(harmonic * originConformal));
  const centralMeridian = projection.centralMeridian * DEGREES;

  return (easting, northing) => {
    const xi =
      (northing - projection.falseNorthing) / (scale * rectifyingRadius) +
      originXi;
    const eta =
      (easting - projection.falseEasting) / (scale * rectifyingRadius);
    const xiPrime =
      xi -
      krugerSum(
        beta,
        (harmonic) => Math.sin(harmonic * xi) * Math.cosh(harmonic * eta),
      );
    const etaPrime =
      eta -
      krugerSum(
        beta,
        (harmonic) => Math.cos(harmonic * xi) * Math.sinh(harmonic * eta),
      );
    const conformal = Math.asin(Math.sin(xiPrime) / Math.cosh(etaPrime));
    const longitude =
      centralMeridian + Math.atan2(Math.sinh(etaPrime), Math.cos(xiPrime));
    return [longitude / DEGREES, geodeticFromConformal(conformal, e) / DEGREES];
  };
}

/** The definition of a two-standard-parallel Lambert conformal conic projection. */
export interface LambertConformalConic {
  readonly ellipsoid: Ellipsoid;
  readonly firstParallel: number;
  readonly secondParallel: number;
  readonly latitudeOfOrigin: number;
  readonly centralMeridian: number;
  readonly falseEasting: number;
  readonly falseNorthing: number;
}

function m(latitude: number, e: number): number {
  const sine = Math.sin(latitude);
  return Math.cos(latitude) / Math.sqrt(1 - e * e * sine * sine);
}

function t(latitude: number, e: number): number {
  const sine = Math.sin(latitude);
  return (
    Math.tan(Math.PI / 4 - latitude / 2) /
    ((1 - e * sine) / (1 + e * sine)) ** (e / 2)
  );
}

/**
 * The inverse of a Lambert conformal conic projection. The cone constant and
 * the radius at the origin are worked out once, when the function is made.
 */
export function lambertConformalConic(
  projection: LambertConformalConic,
): InverseProjection {
  const e = eccentricity(projection.ellipsoid);
  const { a } = projection.ellipsoid;
  const phi1 = projection.firstParallel * DEGREES;
  const phi2 = projection.secondParallel * DEGREES;
  const cone =
    (Math.log(m(phi1, e)) - Math.log(m(phi2, e))) /
    (Math.log(t(phi1, e)) - Math.log(t(phi2, e)));
  const f = m(phi1, e) / (cone * t(phi1, e) ** cone);
  const rho0 = a * f * t(projection.latitudeOfOrigin * DEGREES, e) ** cone;
  const direction = Math.sign(cone);

  return (easting, northing) => {
    const dx = easting - projection.falseEasting;
    const dy = rho0 - (northing - projection.falseNorthing);
    const rho = direction * Math.hypot(dx, dy);
    const tPrime = (rho / (a * f)) ** (1 / cone);
    const theta = Math.atan2(direction * dx, direction * dy);
    let latitude = Math.PI / 2 - 2 * Math.atan(tPrime);
    for (let step = 0; step < LATITUDE_ITERATIONS; step++) {
      const sine = Math.sin(latitude);
      latitude =
        Math.PI / 2 -
        2 * Math.atan(tPrime * ((1 - e * sine) / (1 + e * sine)) ** (e / 2));
    }
    return [
      theta / cone / DEGREES + projection.centralMeridian,
      latitude / DEGREES,
    ];
  };
}

/** The radius of the sphere Web Mercator uses, in meters. */
export const WEB_MERCATOR_RADIUS = WGS84.a;

/** Longitude and latitude from Web Mercator (EPSG:3857) meters. */
export function inverseWebMercator(x: number, y: number): LonLat {
  return [
    x / WEB_MERCATOR_RADIUS / DEGREES,
    (2 * Math.atan(Math.exp(y / WEB_MERCATOR_RADIUS)) - Math.PI / 2) / DEGREES,
  ];
}
