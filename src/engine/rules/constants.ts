// SPDX-License-Identifier: Apache-2.0
// Copyright MapCairn contributors

/** The fewest positions a polygon ring has: three corners and the closing position (RFC 7946, section 3.1.6). */
export const MIN_RING_POSITIONS = 4;

/** The fewest positions a line has (RFC 7946, section 3.1.4). */
export const MIN_LINE_POSITIONS = 2;

/** A step in longitude longer than this, in degrees, went round the globe the other way. */
export const ANTIMERIDIAN_JUMP_DEGREES = 180;

/** A bounding box has 2n numbers for n dimensions, two or three. */
export const BBOX_LENGTHS: readonly number[] = [4, 6];
