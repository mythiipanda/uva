import { NEW_CABELL_CURVED_WALKWAY_PROFILE } from "./terrain-sampler";

// NCSEAT1: shared deterministic owner for the curved New Cabell court-edge
// soapstone bench wall. The same chain fractions, lateral placement, and cross
// -section dimensions drive both the merged landmark geometry
// (landmarks/new-cabell.ts) and the lateral collision segments
// (collision.ts), so the rendered bench and its obstruction agree exactly by
// construction rather than by parallel approximation.
//
// Evidence labels:
// - [M] siteworks/new-cabell-hall-courtyard-05 (soapstone bench construction):
//   thick rounded pale soapstone cap over a dark recessed base/shadow line.
// - [M] siteworks/new-cabell-hall-courtyard-01 (IMG_1599): a person seated on
//   the curved pale edge establishes bench function and walking-scale height.
// - Seat height, cap thickness, and recess depth are bounded inference (seat
//   height inside the documented 0.42-0.46 m bench band), not surveyed
//   dimensions. Width retains the existing 0.32 m owner dimension; no
//   stronger direct width evidence was found.

export const NEW_CABELL_COURT_EDGE_WIDTH_METERS = 0.32;
export const NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS = 0.455;
export const NEW_CABELL_COURT_EDGE_CAP_THICKNESS_METERS = 0.1;
// NCBULLNOSE1 bounded inference: one-facet low-poly abstraction of the rounded
// soapstone nose. The value is a horizontal crown inset, not a surveyed radius.
export const NEW_CABELL_COURT_EDGE_CAP_CROWN_INSET_METERS = 0.035;
export const NEW_CABELL_COURT_EDGE_EMBED_METERS = 0.035;
export const NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS = 1.75;
export const NEW_CABELL_COURT_EDGE_START_FRACTION = 0.04;
export const NEW_CABELL_COURT_EDGE_END_FRACTION = 0.86;
// NCFRAME1 bounded inference from the uncalibrated oblique Siteworks
// photographs: regular support pitch is constrained to 0.75-1.0 m with a
// central estimate near 0.85 m, and post width along the bench is constrained
// to 0.15-0.2 m. These are explicitly not surveyed exact dimensions. The
// deterministic pitch below is the longest regular pitch no greater than the
// central estimate that closes the bounded chain exactly.
export const NEW_CABELL_COURT_EDGE_SUPPORT_TARGET_PITCH_METERS = 0.85;
export const NEW_CABELL_COURT_EDGE_SUPPORT_POST_WIDTH_METERS = 0.17;
export const NEW_CABELL_COURT_EDGE_SUPPORT_POST_FACE_OFFSET_METERS = 0.025;
export const NEW_CABELL_COURT_EDGE_GRAVEL_STRIP_WIDTH_METERS = 0.42;
export const NEW_CABELL_COURT_EDGE_GRAVEL_SURFACE_LIFT_METERS = 0.012;
// NCCAPJOINTS1 bounded inference: repeated transverse soapstone cap-unit
// joints are decisive in final/construction photographs, but exact spacing is
// uncalibrated. The 1.25 m target sits inside the audited 1.0-1.5 m evidence
// band; the layout below closes the rendered bounded chain exactly with the
// nearest whole unit count rather than claiming surveyed chainage positions.
export const NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS = 1.25;
export const NEW_CABELL_COURT_EDGE_CAP_JOINT_WIDTH_METERS = 0.008;
export const NEW_CABELL_COURT_EDGE_CAP_JOINT_NORMAL_OFFSET_METERS = 0.001;

/** Minimal terrain-sampling contract the owner needs for vertical datum. The
 * full TerrainSampler satisfies it; tests may pass the production sampler. */
export interface NewCabellCourtEdgeTerrain {
  sampleHeight(x: number, z: number): number;
}

export interface NewCabellCourtEdgeFrame {
  readonly x: number;
  readonly z: number;
  readonly y: number;
  readonly dx: number;
  readonly dz: number;
  readonly nx: number;
  readonly nz: number;
  readonly fraction: number;
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** Exact measured curved-walkway centerline length in metres. This is the
 * chainage convention already carried by curved-bluestone metadata; it is
 * distinct from the slightly shorter piecewise-linear offset bench chord used
 * for support spacing. */
export function newCabellCurvedWalkwayTotalLengthMeters(): number {
  let total = 0;
  for (let index = 0; index < NEW_CABELL_CURVED_WALKWAY_PROFILE.length - 1; index += 1) {
    const a = NEW_CABELL_CURVED_WALKWAY_PROFILE[index]!;
    const b = NEW_CABELL_CURVED_WALKWAY_PROFILE[index + 1]!;
    total += Math.hypot(b.x - a.x, b.z - a.z);
  }
  return total;
}

/** Programmatic owner derivation of the bench domain endpoints in curved-
 * walkway chainage metres. Shader constants are allowed to compile these exact
 * numeric values only because tests/proof compare them back to this owner
 * derivation; they are not independent tuned constants. */
export function newCabellCourtEdgeChainageEndpointsMeters(): readonly [number, number] {
  const total = newCabellCurvedWalkwayTotalLengthMeters();
  return [
    NEW_CABELL_COURT_EDGE_START_FRACTION * total,
    NEW_CABELL_COURT_EDGE_END_FRACTION * total,
  ];
}

/** Sample the measured curved walkway chain at a chainage fraction. This is
 * the same deterministic piecewise-linear sampler the landmark has always
 * used; it is hoisted here so collision consumes identical frames. */
export function sampleNewCabellCourtEdgeFrame(fraction: number): NewCabellCourtEdgeFrame {
  const points = NEW_CABELL_CURVED_WALKWAY_PROFILE;
  const lengths: number[] = [];
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const length = Math.hypot(points[index + 1]!.x - points[index]!.x, points[index + 1]!.z - points[index]!.z);
    lengths.push(length);
    total += length;
  }
  let remaining = fraction * total;
  for (let index = 0; index < lengths.length; index += 1) {
    const length = Math.max(1e-7, lengths[index]!);
    if (remaining <= length || index === lengths.length - 1) {
      const a = points[index]!;
      const b = points[index + 1]!;
      const t = clamp01(remaining / length);
      const dx = (b.x - a.x) / length;
      const dz = (b.z - a.z) / length;
      return {
        x: a.x + (b.x - a.x) * t,
        z: a.z + (b.z - a.z) * t,
        y: a.elevation + (b.elevation - a.elevation) * t,
        dx,
        dz,
        nx: dz,
        nz: -dx,
        fraction,
      };
    }
    remaining -= length;
  }
  const last = points[points.length - 1]!;
  return { x: last.x, z: last.z, y: last.elevation, dx: 1, dz: 0, nx: 0, nz: -1, fraction };
}

/** Owner frame boundary fractions across the bounded bench chain. Every
 * interior boundary sits exactly on a measured curved-walkway profile vertex,
 * so the piecewise-linear owner chain reproduces the measured curve kinks
 * instead of straight-lining across them: the prior three-unit even split cut
 * up to roughly 0.69 m of chord deviation from the measured arris, which read
 * as a flattened curve at walking scale. Chainage fractions are computed
 * deterministically from the measured profile, not hand-tuned. */
function computeBoundaryFractions(): readonly number[] {
  const points = NEW_CABELL_CURVED_WALKWAY_PROFILE;
  const lengths: number[] = [];
  let total = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const length = Math.hypot(points[index + 1]!.x - points[index]!.x, points[index + 1]!.z - points[index]!.z);
    lengths.push(length);
    total += length;
  }
  const fractions: number[] = [NEW_CABELL_COURT_EDGE_START_FRACTION];
  let cumulative = 0;
  for (let index = 0; index < lengths.length; index += 1) {
    cumulative += lengths[index]!;
    const fraction = cumulative / total;
    if (fraction > NEW_CABELL_COURT_EDGE_START_FRACTION + 1e-9 && fraction < NEW_CABELL_COURT_EDGE_END_FRACTION - 1e-9) {
      fractions.push(fraction);
    }
  }
  fractions.push(NEW_CABELL_COURT_EDGE_END_FRACTION);
  return Object.freeze(fractions);
}

export const NEW_CABELL_COURT_EDGE_BOUNDARY_FRACTIONS: readonly number[] = computeBoundaryFractions();
export const NEW_CABELL_COURT_EDGE_SEGMENTS = NEW_CABELL_COURT_EDGE_BOUNDARY_FRACTIONS.length - 1;

export function newCabellCourtEdgeFrames(): NewCabellCourtEdgeFrame[] {
  return NEW_CABELL_COURT_EDGE_BOUNDARY_FRACTIONS.map((fraction) => sampleNewCabellCourtEdgeFrame(fraction));
}

export interface NewCabellCourtEdgeSupportPosition {
  readonly chainageMeters: number;
  readonly fraction: number;
  readonly segmentIndex: number;
  readonly segmentT: number;
  readonly x: number;
  readonly z: number;
  readonly dx: number;
  readonly dz: number;
  readonly nx: number;
  readonly nz: number;
}

export interface NewCabellCourtEdgeSupportLayout {
  readonly totalLengthMeters: number;
  readonly pitchMeters: number;
  readonly bayCount: number;
  readonly positions: readonly NewCabellCourtEdgeSupportPosition[];
}

/** Continuous support rhythm along the rendered piecewise-linear bench-center
 * chain. Positions are bay centers at one regular pitch across the whole
 * bounded chain; they are not restarted at owner-segment boundaries, so the
 * rhythm cannot bunch or drift where the measured curve kinks. The chain used
 * here is exactly the offset owner chord emitted by rendering/collision. */
export function newCabellCourtEdgeSupportLayout(): NewCabellCourtEdgeSupportLayout {
  const frames = newCabellCourtEdgeFrames();
  const lateral = NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
  const points = frames.map((frame) => ({
    fraction: frame.fraction,
    x: frame.x + frame.nx * lateral,
    z: frame.z + frame.nz * lateral,
  }));
  const cumulative = [0];
  for (let index = 0; index < points.length - 1; index += 1) {
    cumulative.push(cumulative[index]! + Math.hypot(points[index + 1]!.x - points[index]!.x, points[index + 1]!.z - points[index]!.z));
  }
  const totalLengthMeters = cumulative[cumulative.length - 1]!;
  const bayCount = Math.ceil(totalLengthMeters / NEW_CABELL_COURT_EDGE_SUPPORT_TARGET_PITCH_METERS);
  const pitchMeters = totalLengthMeters / bayCount;
  const sampleAt = (chainage: number): NewCabellCourtEdgeSupportPosition => {
    let segmentIndex = points.length - 2;
    for (let index = 0; index < points.length - 1; index += 1) {
      if (chainage <= cumulative[index + 1]! + 1e-9) {
        segmentIndex = index;
        break;
      }
    }
    const a = points[segmentIndex]!;
    const b = points[segmentIndex + 1]!;
    const length = Math.max(1e-9, cumulative[segmentIndex + 1]! - cumulative[segmentIndex]!);
    const t = clamp01((chainage - cumulative[segmentIndex]!) / length);
    const dx = (b.x - a.x) / length;
    const dz = (b.z - a.z) / length;
    return {
      chainageMeters: chainage,
      fraction: a.fraction + (b.fraction - a.fraction) * t,
      segmentIndex,
      segmentT: t,
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      dx,
      dz,
      nx: dz,
      nz: -dx,
    };
  };
  return {
    totalLengthMeters,
    pitchMeters,
    bayCount,
    positions: Object.freeze(Array.from({ length: bayCount }, (_, index) => sampleAt((index + 0.5) * pitchMeters))),
  };
}

export interface NewCabellCourtEdgeCapJointLayout {
  readonly totalLengthMeters: number;
  readonly pitchMeters: number;
  readonly unitCount: number;
  readonly jointCount: number;
  readonly positions: readonly NewCabellCourtEdgeSupportPosition[];
}

/** Continuous cap-unit joint stations along exactly the same rendered
 * piecewise-linear bench-center chain used by the support rhythm. Stations are
 * equal-in-chainage over the whole bounded chain and are never restarted at
 * owner-segment boundaries; only interior unit boundaries are emitted, so no
 * joint is added beyond or exactly outside the two end embeds. */
export function newCabellCourtEdgeCapJointLayout(): NewCabellCourtEdgeCapJointLayout {
  const frames = newCabellCourtEdgeFrames();
  const lateral = NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
  const points = frames.map((frame) => ({
    fraction: frame.fraction,
    x: frame.x + frame.nx * lateral,
    z: frame.z + frame.nz * lateral,
  }));
  const cumulative = [0];
  for (let index = 0; index < points.length - 1; index += 1) {
    cumulative.push(cumulative[index]! + Math.hypot(points[index + 1]!.x - points[index]!.x, points[index + 1]!.z - points[index]!.z));
  }
  const totalLengthMeters = cumulative[cumulative.length - 1]!;
  const unitCount = Math.max(2, Math.round(totalLengthMeters / NEW_CABELL_COURT_EDGE_CAP_UNIT_TARGET_PITCH_METERS));
  const pitchMeters = totalLengthMeters / unitCount;
  const sampleAt = (chainage: number): NewCabellCourtEdgeSupportPosition => {
    let segmentIndex = points.length - 2;
    for (let index = 0; index < points.length - 1; index += 1) {
      if (chainage <= cumulative[index + 1]! + 1e-9) {
        segmentIndex = index;
        break;
      }
    }
    const a = points[segmentIndex]!;
    const b = points[segmentIndex + 1]!;
    const length = Math.max(1e-9, cumulative[segmentIndex + 1]! - cumulative[segmentIndex]!);
    const t = clamp01((chainage - cumulative[segmentIndex]!) / length);
    const dx = (b.x - a.x) / length;
    const dz = (b.z - a.z) / length;
    return {
      chainageMeters: chainage,
      fraction: a.fraction + (b.fraction - a.fraction) * t,
      segmentIndex,
      segmentT: t,
      x: a.x + (b.x - a.x) * t,
      z: a.z + (b.z - a.z) * t,
      dx,
      dz,
      nx: dz,
      nz: -dx,
    };
  };
  const jointCount = unitCount - 1;
  return {
    totalLengthMeters,
    pitchMeters,
    unitCount,
    jointCount,
    positions: Object.freeze(Array.from({ length: jointCount }, (_, index) => sampleAt((index + 1) * pitchMeters))),
  };
}

/** Wall-base vertical datum at one frame: the authoritative terrain height at
 * the wall centerline. The bench is founded in the local court-edge grade, so
 * its cap height above the adjacent finished mineral surface is the constant
 * seat band everywhere rather than an artifact of centerline-vs-grade drift
 * (the measured centerline elevation departs from local grade by up to 35 mm
 * along the chain). Heights derived this way are absolute world heights; the
 * landmark emitter subtracts the pad base exactly as before. */
export function newCabellCourtEdgeBaseY(frame: NewCabellCourtEdgeFrame, terrain: NewCabellCourtEdgeTerrain): number {
  return terrain.sampleHeight(
    frame.x + frame.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS,
    frame.z + frame.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS,
  );
}

/** Maximum lateral deviation between the owner piecewise-linear offset arris
 * chain and the finely sampled measured curved-walkway offset arris, in
 * metres. Pure deterministic planimetry: no terrain or renderer input. */
export function newCabellCourtEdgeMaxArrisDeviationMeters(lateral = NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS): number {
  const frames = newCabellCourtEdgeFrames().map((frame) => ({
    fraction: frame.fraction,
    x: frame.x + frame.nx * lateral,
    z: frame.z + frame.nz * lateral,
  }));
  let maxDeviation = 0;
  for (let segment = 0; segment < frames.length - 1; segment += 1) {
    const a = frames[segment]!;
    const b = frames[segment + 1]!;
    const dxl = b.x - a.x;
    const dzl = b.z - a.z;
    const length = Math.max(1e-7, Math.hypot(dxl, dzl));
    for (let step = 0; step <= 120; step += 1) {
      const fraction = a.fraction + ((b.fraction - a.fraction) * step) / 120;
      const sample = sampleNewCabellCourtEdgeFrame(fraction);
      const px = sample.x + sample.nx * lateral;
      const pz = sample.z + sample.nz * lateral;
      const deviation = Math.abs((px - a.x) * dzl - (pz - a.z) * dxl) / length;
      if (deviation > maxDeviation) maxDeviation = deviation;
    }
  }
  return maxDeviation;
}

export interface NewCabellCourtEdgeCollisionRun {
  readonly id: string;
  readonly ax: number;
  readonly az: number;
  readonly bx: number;
  readonly bz: number;
  readonly halfWidth: number;
  readonly topY: number;
  readonly bottomY: number;
}

/** Deterministic collision segments along the same bounded chain, centered at
 * the same lateral offset as the rendered wall. Collision uses exactly the
 * rendered segment chain (not a finer resample) so the lateral obstruction
 * agrees with the visible stone arrises everywhere rather than only at frame
 * stations. The vertical interval of each segment conservatively spans its
 * sloped endpoints because segment colliders carry constant elevation extents;
 * chain elevations vary by centimetre scale across each unit, so the over-span
 * stays small. */
export function newCabellCourtEdgeCollisionRuns(terrain: NewCabellCourtEdgeTerrain): NewCabellCourtEdgeCollisionRun[] {
  const frames = newCabellCourtEdgeFrames();
  const lateral = NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
  const runs: NewCabellCourtEdgeCollisionRun[] = [];
  for (let index = 0; index < frames.length - 1; index += 1) {
    const a = frames[index]!;
    const b = frames[index + 1]!;
    const baseA = newCabellCourtEdgeBaseY(a, terrain);
    const baseB = newCabellCourtEdgeBaseY(b, terrain);
    runs.push({
      id: `new-cabell-court-edge:${index}`,
      ax: a.x + a.nx * lateral,
      az: a.z + a.nz * lateral,
      bx: b.x + b.nx * lateral,
      bz: b.z + b.nz * lateral,
      halfWidth: NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2,
      topY: Math.max(baseA, baseB) + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
      bottomY: Math.min(baseA, baseB) - NEW_CABELL_COURT_EDGE_EMBED_METERS,
    });
  }
  return runs;
}

export interface NewCabellCourtEdgeProbe {
  readonly fraction: number;
  readonly x: number;
  readonly z: number;
  readonly frameY: number;
  readonly baseY: number;
  readonly topY: number;
  readonly bottomY: number;
  readonly innerX: number;
  readonly innerZ: number;
  readonly outerX: number;
  readonly outerZ: number;
  readonly centerWalkX: number;
  readonly centerWalkZ: number;
}

/** Deterministic probes used by tests and the browser proof: chain fractions
 * with the bench inner/outer arris positions, bench top/bottom elevations, and
 * the opposing center-walkway position that must stay collision-free. Bench
 * positions are interpolated along the same piecewise-linear owner chord that
 * rendering and collision emit — not the ideal measured curve — so probes
 * measure the construction as built rather than a smoother phantom. The
 * opposing walkway probe stays on the measured centerline chain. `baseY` is
 * the terrain-datum wall base; `frameY` retains the measured centerline
 * elevation for diagnostic comparison. */
export function newCabellCourtEdgeProbes(fractions: readonly number[], terrain: NewCabellCourtEdgeTerrain): NewCabellCourtEdgeProbe[] {
  const side = Math.sign(NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS) || 1;
  const halfWidth = NEW_CABELL_COURT_EDGE_WIDTH_METERS / 2;
  const innerLateral = NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS - side * halfWidth;
  const outerLateral = NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS + side * halfWidth;
  const frames = newCabellCourtEdgeFrames();
  return fractions.map((fraction) => {
    const clamped = Math.min(NEW_CABELL_COURT_EDGE_END_FRACTION, Math.max(NEW_CABELL_COURT_EDGE_START_FRACTION, fraction));
    let segmentIndex = frames.length - 2;
    for (let index = 0; index < frames.length - 1; index += 1) {
      if (clamped <= frames[index + 1]!.fraction + 1e-9) {
        segmentIndex = index;
        break;
      }
    }
    const a = frames[segmentIndex]!;
    const b = frames[segmentIndex + 1]!;
    const span = Math.max(1e-9, b.fraction - a.fraction);
    const t = Math.min(1, Math.max(0, (clamped - a.fraction) / span));
    const aInnerX = a.x + a.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const aInnerZ = a.z + a.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const bInnerX = b.x + b.nx * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const bInnerZ = b.z + b.nz * NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS;
    const x = aInnerX + (bInnerX - aInnerX) * t;
    const z = aInnerZ + (bInnerZ - aInnerZ) * t;
    const chordLength = Math.max(1e-7, Math.hypot(bInnerX - aInnerX, bInnerZ - aInnerZ));
    const cdx = (bInnerX - aInnerX) / chordLength;
    const cdz = (bInnerZ - aInnerZ) / chordLength;
    const cnx = cdz;
    const cnz = -cdx;
    const center = sampleNewCabellCourtEdgeFrame(fraction);
    const baseA = newCabellCourtEdgeBaseY(a, terrain);
    const baseB = newCabellCourtEdgeBaseY(b, terrain);
    const baseY = baseA + (baseB - baseA) * t;
    const frameY = a.y + (b.y - a.y) * t;
    return {
      fraction,
      x,
      z,
      frameY,
      baseY,
      topY: baseY + NEW_CABELL_COURT_EDGE_SEAT_HEIGHT_METERS,
      bottomY: baseY - NEW_CABELL_COURT_EDGE_EMBED_METERS,
      innerX: x + cnx * (innerLateral - NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS),
      innerZ: z + cnz * (innerLateral - NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS),
      outerX: x + cnx * (outerLateral - NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS),
      outerZ: z + cnz * (outerLateral - NEW_CABELL_COURT_EDGE_LATERAL_CENTER_METERS),
      centerWalkX: center.x,
      centerWalkZ: center.z,
    };
  });
}
