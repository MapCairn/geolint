// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors
import { isObject } from "../json.js";
import type { DocumentInfo, Finding, Rule } from "../types.js";
import { makeFinding } from "./finding.js";

/** The names a legacy `crs` member uses for WGS 84, the only system RFC 7946 allows. */
const WGS84_NAME = /(^|:)(EPSG:{1,2}4326|CRS84|OGC:1\.3:CRS84)$/i;

/** The system a legacy `crs` member names, as text, or undefined when it names none. */
function crsName(crs: unknown): string | undefined {
  if (!isObject(crs) || !isObject(crs.properties)) {
    return undefined;
  }
  const { name, href } = crs.properties;
  if (typeof name === "string") {
    return name;
  }
  return typeof href === "string" ? href : undefined;
}

/**
 * The URN form of EPSG:4326. The registry gives that system latitude first, and
 * a writer that follows it swaps the numbers, so the name does not show that
 * the data is in the order RFC 7946 requires.
 */
const LATITUDE_FIRST_NAME = /^urn:ogc:def:crs:EPSG:[^:]*:4326$/i;

function isLatitudeFirst(name: string | undefined): boolean {
  return name !== undefined && LATITUDE_FIRST_NAME.test(name.trim());
}

function isWgs84(name: string | undefined): boolean {
  return name !== undefined && WGS84_NAME.test(name.trim());
}

const REMOVED =
  "was removed from GeoJSON by RFC 7946, which fixes the system as WGS 84";

/** What a `crs` member of this name tells the reader to do. */
function advice(name: string | undefined, harmless: boolean): string {
  if (harmless) {
    return "Remove it.";
  }
  if (isLatitudeFirst(name)) {
    return "That name's axis order is latitude then longitude, so data written under it is often swapped: check the coordinates with the coordinate-order rule and remove the member.";
  }
  return "If the coordinates are not in WGS 84 they will be read wrongly: reproject them and remove the member.";
}

/** A finding for a `crs` member found at `path` (the pointer of the member itself). */
function crsFinding(crs: unknown, path: string): Finding {
  const name = crsName(crs);
  const harmless = crs === null || (isWgs84(name) && !isLatitudeFirst(name));
  const named = name === undefined ? "" : ` (${name})`;
  return makeFinding(deprecatedCrsMemberRule, {
    severity: harmless ? "info" : "warning",
    path,
    message: `The crs member${named} ${REMOVED}. ${advice(name, harmless)}`,
    data: name === undefined ? undefined : { crs: name },
  });
}

function checkFeature(feature: unknown): Finding[] {
  if (!isObject(feature)) {
    return [];
  }
  const findings: Finding[] = [];
  if ("crs" in feature) {
    findings.push(crsFinding(feature.crs, "/crs"));
  }
  const geometry = feature.geometry;
  if (isObject(geometry) && "crs" in geometry) {
    findings.push(crsFinding(geometry.crs, "/geometry/crs"));
  }
  return findings;
}

/**
 * Reports a root `crs` unless the root went through `checkFeature` as a
 * feature, which has reported it already.
 */
function checkDocument(document: DocumentInfo): Finding[] {
  if (document.rootIsFeature || !("crs" in document.members)) {
    return [];
  }
  return [crsFinding(document.members.crs, "/crs")];
}

/** Reports a `crs` member, which RFC 7946 removed: warns when it names a system other than WGS 84, or the latitude-first URN of EPSG:4326. */
export const deprecatedCrsMemberRule: Rule = {
  id: "deprecated-crs-member",
  severity: "warning",
  confidence: "high",
  summary:
    "A crs member, removed by RFC 7946 (a warning when it names a system other than WGS 84, or the latitude-first URN of EPSG:4326)",
  fixable: false,
  needsRegion: false,
  check: checkFeature,
  checkDocument,
};
