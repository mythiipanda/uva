import type { Vec2, WorldLineSurface } from "@/types/world";
import { CONCRETE, ROAD, ROAD_EDGE } from "../materials/palette";
import { colorRGB, pushQuad, type GeometrySink, type SinkResolver } from "../render/merge";
import { CROSSWALK_PAINT, crossingPlateColor } from "./hardscape";
import {
  circulationGeometryChainages,
  circulationHeightOffsetAt,
  circulationPointAtLateral,
  FLAT_ROAD_RIBBON_Y,
  projectToCirculationSlice,
  sampleCirculationProfile,
  type CirculationProfile,
  type CirculationSliceModel,
} from "./circulation-cross-section";

const CURB_FACE = 0x8f918a;
const SIDEWALK_CONTROL_JOINT = 0x716e66;
const SIDEWALK_CONTROL_JOINT_SPACING = 3.6;
const SIDEWALK_CONTROL_JOINT_DEPTH = 0.034;
const SIDEWALK_CONTROL_JOINT_LIFT = 0.008;
const GUTTER_FLOWLINE_SEAM = 0x30353a;
const GUTTER_FLOWLINE_LIFT = 0.0025;
const RAMP_EDGE_SEAM = 0x686b64;
const RAMP_EDGE_LIFT = 0.004;

function clampToBand(lateral: number, start: number, end: number): number {
  const epsilon = Math.min(0.002, Math.max(0.0001, Math.abs(end - start) * 0.02));
  return Math.min(end - epsilon, Math.max(start + epsilon, lateral));
}

function heightInBand(model: CirculationSliceModel, profile: CirculationProfile, lateral: number, start: number, end: number): number {
  return circulationHeightOffsetAt(model, profile.chainage, clampToBand(lateral, start, end)) ?? 0;
}

function emitSurfaceStrip(
  model: CirculationSliceModel,
  profiles: readonly CirculationProfile[],
  lateralStart: (profile: CirculationProfile) => number,
  lateralEnd: (profile: CirculationProfile) => number,
  hex: number,
  sinkFor: SinkResolver,
  yLift = 0,
): number {
  const [r, g, b] = colorRGB(hex);
  let triangles = 0;
  for (let index = 0; index < profiles.length - 1; index += 1) {
    const a = profiles[index]!;
    const c = profiles[index + 1]!;
    const aStart = lateralStart(a);
    const aEnd = lateralEnd(a);
    const cStart = lateralStart(c);
    const cEnd = lateralEnd(c);
    if (Math.max(Math.abs(aEnd - aStart), Math.abs(cEnd - cStart)) < 0.004) continue;
    const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(aEnd - aStart), Math.abs(cEnd - cStart)) / 1.8));
    for (let piece = 0; piece < pieces; piece += 1) {
      const t0 = piece / pieces;
      const t1 = (piece + 1) / pieces;
      const a0l = aStart + (aEnd - aStart) * t0;
      const a1l = aStart + (aEnd - aStart) * t1;
      const c0l = cStart + (cEnd - cStart) * t0;
      const c1l = cStart + (cEnd - cStart) * t1;
      const a0 = circulationPointAtLateral(a, a0l);
      const a1 = circulationPointAtLateral(a, a1l);
      const c0 = circulationPointAtLateral(c, c0l);
      const c1 = circulationPointAtLateral(c, c1l);
      const a0y = heightInBand(model, a, a0l, Math.min(a0l, a1l), Math.max(a0l, a1l)) + yLift;
      const a1y = heightInBand(model, a, a1l, Math.min(a0l, a1l), Math.max(a0l, a1l)) + yLift;
      const c0y = heightInBand(model, c, c0l, Math.min(c0l, c1l), Math.max(c0l, c1l)) + yLift;
      const c1y = heightInBand(model, c, c1l, Math.min(c0l, c1l), Math.max(c0l, c1l)) + yLift;
      const mx = (a0[0] + a1[0] + c0[0] + c1[0]) / 4;
      const mz = (a0[1] + a1[1] + c0[1] + c1[1]) / 4;
      pushQuad(
        sinkFor(mx, mz),
        a0[0], a0y, a0[1],
        c0[0], c0y, c0[1],
        c1[0], c1y, c1[1],
        a1[0], a1y, a1[1],
        0, 1, 0,
        r, g, b,
      );
      triangles += 2;
    }
  }
  return triangles;
}

function emitCurbFace(
  model: CirculationSliceModel,
  profiles: readonly CirculationProfile[],
  side: "left" | "right",
  sinkFor: SinkResolver,
): number {
  const [r, g, b] = colorRGB(CURB_FACE);
  let triangles = 0;
  for (let index = 0; index < profiles.length - 1; index += 1) {
    const a = profiles[index]!;
    const c = profiles[index + 1]!;
    const enabledA = side === "left" ? a.leftCurb : a.rightCurb;
    const enabledC = side === "left" ? c.leftCurb : c.rightCurb;
    if (!enabledA || !enabledC || a.curbReveal < 0.004 || c.curbReveal < 0.004) continue;
    const lateralA = side === "left" ? a.leftEdgeOffset : -a.rightEdgeOffset;
    const lateralC = side === "left" ? c.leftEdgeOffset : -c.rightEdgeOffset;
    const pa = circulationPointAtLateral(a, lateralA);
    const pc = circulationPointAtLateral(c, lateralC);
    const bottomAy = FLAT_ROAD_RIBBON_Y - a.gutterDepression;
    const bottomCy = FLAT_ROAD_RIBBON_Y - c.gutterDepression;
    const outwardEpsilon = 0.0015;
    const curbSampleA = side === "left" ? lateralA + outwardEpsilon : lateralA - outwardEpsilon;
    const curbSampleC = side === "left" ? lateralC + outwardEpsilon : lateralC - outwardEpsilon;
    const topAy = circulationHeightOffsetAt(model, a.chainage, curbSampleA) ?? bottomAy;
    const topCy = circulationHeightOffsetAt(model, c.chainage, curbSampleC) ?? bottomCy;
    if (topAy - bottomAy < 0.004 && topCy - bottomCy < 0.004) continue;
    const outwardSign = side === "left" ? 1 : -1;
    const nx = a.leftNormal[0] * outwardSign;
    const nz = a.leftNormal[1] * outwardSign;
    pushQuad(
      sinkFor((pa[0] + pc[0]) / 2, (pa[1] + pc[1]) / 2),
      pa[0], bottomAy, pa[1],
      pc[0], bottomCy, pc[1],
      pc[0], topCy, pc[1],
      pa[0], topAy, pa[1],
      nx, 0, nz,
      r, g, b,
    );
    triangles += 2;
  }
  return triangles;
}

function emitSidewalkControlJoints(model: CirculationSliceModel, sinkFor: SinkResolver): number {
  const rightCurbOuter = (profile: CirculationProfile): number => -profile.rightEdgeOffset - (profile.rightCurb ? profile.curbTopWidth : 0);
  const rightSidewalkOuter = (profile: CirculationProfile): number => rightCurbOuter(profile) - profile.rightSidewalkWidth;
  const leftCurbOuter = (profile: CirculationProfile): number => profile.leftEdgeOffset + (profile.leftCurb ? profile.curbTopWidth : 0);
  const leftSidewalkOuter = (profile: CirculationProfile): number => leftCurbOuter(profile) + profile.leftSidewalkWidth;
  let triangles = 0;
  for (let chainage = model.startChainage + SIDEWALK_CONTROL_JOINT_SPACING; chainage < model.endChainage - 0.35; chainage += SIDEWALK_CONTROL_JOINT_SPACING) {
    const before = sampleCirculationProfile(model, chainage - SIDEWALK_CONTROL_JOINT_DEPTH / 2);
    const after = sampleCirculationProfile(model, chainage + SIDEWALK_CONTROL_JOINT_DEPTH / 2);
    if (before.rightSidewalkWidth >= 0.35 && after.rightSidewalkWidth >= 0.35) {
      triangles += emitSurfaceStrip(
        model,
        [before, after],
        (profile) => rightSidewalkOuter(profile) + 0.025,
        (profile) => rightCurbOuter(profile) - 0.012,
        SIDEWALK_CONTROL_JOINT,
        sinkFor,
        SIDEWALK_CONTROL_JOINT_LIFT,
      );
    }
    if (before.leftSidewalkWidth >= 0.35 && after.leftSidewalkWidth >= 0.35) {
      triangles += emitSurfaceStrip(
        model,
        [before, after],
        (profile) => leftCurbOuter(profile) + 0.012,
        (profile) => leftSidewalkOuter(profile) - 0.025,
        SIDEWALK_CONTROL_JOINT,
        sinkFor,
        SIDEWALK_CONTROL_JOINT_LIFT,
      );
    }
  }
  return triangles;
}

function emitGutterFlowlineSeams(
  model: CirculationSliceModel,
  profiles: readonly CirculationProfile[],
  sinkFor: SinkResolver,
): number {
  let triangles = 0;
  const seamWidth = 0.036;
  const inset = 0.012;
  triangles += emitSurfaceStrip(
    model,
    profiles,
    (profile) => -profile.rightEdgeOffset + inset,
    (profile) => -profile.rightEdgeOffset + Math.min(profile.gutterWidth * 0.32, inset + seamWidth),
    GUTTER_FLOWLINE_SEAM,
    sinkFor,
    GUTTER_FLOWLINE_LIFT,
  );
  triangles += emitSurfaceStrip(
    model,
    profiles,
    (profile) => profile.leftEdgeOffset - Math.min(profile.gutterWidth * 0.32, inset + seamWidth),
    (profile) => profile.leftEdgeOffset - inset,
    GUTTER_FLOWLINE_SEAM,
    sinkFor,
    GUTTER_FLOWLINE_LIFT,
  );
  return triangles;
}

function emitCurbRampEdgeAccents(model: CirculationSliceModel, sinkFor: SinkResolver): number {
  let triangles = 0;
  const stripHalfWidth = 0.018;
  const inset = 0.018;
  for (const ramp of model.ramps) {
    const centerProfile = sampleCirculationProfile(model, ramp.chainageMeters);
    const rampRun = centerProfile.curbTopWidth + model.template.rampRunMeters * centerProfile.detailFactor;
    if (rampRun < inset * 4 || model.template.rampWidthMeters < stripHalfWidth * 4) continue;
    for (const edgeSign of [-1, 1] as const) {
      const edgeChainage = ramp.chainageMeters + edgeSign * (model.template.rampWidthMeters / 2 - stripHalfWidth * 1.25);
      const before = sampleCirculationProfile(model, edgeChainage - stripHalfWidth);
      const after = sampleCirculationProfile(model, edgeChainage + stripHalfWidth);
      if (ramp.side === "left") {
        triangles += emitSurfaceStrip(
          model,
          [before, after],
          (profile) => profile.leftEdgeOffset + inset,
          (profile) => profile.leftEdgeOffset + rampRun - inset,
          RAMP_EDGE_SEAM,
          sinkFor,
          RAMP_EDGE_LIFT,
        );
      } else {
        triangles += emitSurfaceStrip(
          model,
          [before, after],
          (profile) => -profile.rightEdgeOffset - rampRun + inset,
          (profile) => -profile.rightEdgeOffset - inset,
          RAMP_EDGE_SEAM,
          sinkFor,
          RAMP_EDGE_LIFT,
        );
      }
    }
  }
  return triangles;
}

// Derived anti-z-fighting/layer-separation lifts, not measured paint or plate
// thickness. They preserve the pre-existing crossing layer order while the
// horizontal positions and carriageway heights come from measured circulation evidence.
const CROSSING_SURFACE_LIFT = 0.007;
const CROSSING_MARKING_LIFT = 0.021;

interface CrossingFrame {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

function crossingFrames(points: readonly Vec2[]): CrossingFrame[] {
  const tangents: Vec2[] = [];
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const length = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    tangents.push([(b[0] - a[0]) / length, (b[1] - a[1]) / length]);
  }
  return points.map((point, index) => {
    let tx: number;
    let tz: number;
    if (index === 0) {
      [tx, tz] = tangents[0] ?? [1, 0];
    } else if (index === points.length - 1) {
      [tx, tz] = tangents[tangents.length - 1] ?? [1, 0];
    } else {
      const before = tangents[index - 1]!;
      const after = tangents[index]!;
      const sx = before[0] + after[0];
      const sz = before[1] + after[1];
      const length = Math.hypot(sx, sz);
      if (length > 1e-7) {
        tx = sx / length;
        tz = sz / length;
      } else {
        [tx, tz] = before;
      }
    }
    return { x: point[0], z: point[1], nx: tz, nz: -tx };
  });
}

/**
 * Height-samples crossing paint/plates against the same measured carriageway
 * solver used for collision. The crossing ways end at kerb evidence nodes, but
 * their visual plates must follow the depressed gutter rather than floating as
 * one horizontal plane across the road. Lateral samples are clamped just inside
 * the measured carriageway so kerb nodes do not make the plate climb the curb.
 */
function crossingCarriagewayHeight(model: CirculationSliceModel, x: number, z: number): number {
  const projected = projectToCirculationSlice(model, x, z);
  if (!projected) return FLAT_ROAD_RIBBON_Y;
  const profile = sampleCirculationProfile(model, projected.chainage);
  const inset = 0.004;
  const minLateral = -profile.rightEdgeOffset + inset;
  const maxLateral = profile.leftEdgeOffset - inset;
  const lateral = Math.min(maxLateral, Math.max(minLateral, projected.lateral));
  return circulationHeightOffsetAt(model, projected.chainage, lateral) ?? FLAT_ROAD_RIBBON_Y;
}

function emitCrossingRibbon(
  model: CirculationSliceModel,
  points: readonly Vec2[],
  width: number,
  lateralOffset: number,
  lift: number,
  hex: number,
  sinkFor: SinkResolver,
): number {
  if (points.length < 2 || width <= 0) return 0;
  const frames = crossingFrames(points);
  const half = width / 2;
  const [r, g, b] = colorRGB(hex);
  let triangles = 0;
  const vertex = (frame: CrossingFrame, side: -1 | 1): [number, number, number] => {
    const lateral = lateralOffset + side * half;
    const x = frame.x + frame.nx * lateral;
    const z = frame.z + frame.nz * lateral;
    return [x, crossingCarriagewayHeight(model, x, z) + lift, z];
  };
  for (let index = 0; index < frames.length - 1; index += 1) {
    const a0 = vertex(frames[index]!, -1);
    const a1 = vertex(frames[index]!, 1);
    const c0 = vertex(frames[index + 1]!, -1);
    const c1 = vertex(frames[index + 1]!, 1);
    pushQuad(
      sinkFor((a0[0] + a1[0] + c0[0] + c1[0]) / 4, (a0[2] + a1[2] + c0[2] + c1[2]) / 4),
      a0[0], a0[1], a0[2],
      c0[0], c0[1], c0[2],
      c1[0], c1[1], c1[2],
      a1[0], a1[1], a1[2],
      0, 1, 0,
      r, g, b,
    );
    triangles += 2;
  }
  return triangles;
}

function crossingEndBarPoints(points: readonly Vec2[], width: number, depth: number, end: "start" | "end"): Vec2[] | null {
  if (points.length < 2) return null;
  const a = end === "start" ? points[0]! : points[points.length - 1]!;
  const b = end === "start" ? points[1]! : points[points.length - 2]!;
  const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
  if (length < 1e-6) return null;
  const ux = (b[0] - a[0]) / length;
  const uz = (b[1] - a[1]) / length;
  const nx = uz;
  const nz = -ux;
  const cx = a[0] + ux * depth * 0.55;
  const cz = a[1] + uz * depth * 0.55;
  const half = width / 2;
  return [
    [cx + nx * half, cz + nz * half],
    [cx - nx * half, cz - nz * half],
  ];
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
  }
  return length;
}

function interpolatePolyline(points: readonly Vec2[], station: number): Vec2 {
  let travelled = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (station <= travelled + length || index === points.length - 2) {
      const t = length < 1e-7 ? 0 : Math.max(0, Math.min(1, (station - travelled) / length));
      return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
    }
    travelled += length;
  }
  return points[points.length - 1]!;
}

function trimPolylineEndpoints(points: readonly Vec2[], margin: number): Vec2[] {
  const length = polylineLength(points);
  if (length <= margin * 2 + 1e-6) return [];
  const start = interpolatePolyline(points, margin);
  const end = interpolatePolyline(points, length - margin);
  const trimmed: Vec2[] = [start];
  let travelled = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    travelled += Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (travelled > margin && travelled < length - margin) trimmed.push(points[index + 1]!);
  }
  trimmed.push(end);
  return trimmed;
}

function emitMeasuredCrossing(
  model: CirculationSliceModel,
  points: readonly Vec2[],
  width: number,
  surface: WorldLineSurface | undefined,
  sinkFor: SinkResolver,
): number {
  let triangles = emitCrossingRibbon(model, points, width, 0, CROSSING_SURFACE_LIFT, crossingPlateColor(surface), sinkFor);
  const length = polylineLength(points);
  if (length < 2.4) return triangles;

  // Preserve the pre-existing restrained parallel-edge marking language; only
  // its vertical construction changes here. No zebra/continental pattern is
  // invented because the compiled OSM crossing tag (`crossing=uncontrolled`)
  // evidences a crossing, not a specific marking geometry.
  const stripeWidth = Math.min(0.16, Math.max(0.1, width * 0.075));
  const inset = Math.min(0.08, width * 0.04);
  const lateralOffset = width / 2 - inset - stripeWidth / 2;
  const endMargin = Math.min(0.16, length * 0.08);
  const markingCenterline = trimPolylineEndpoints(points, endMargin);
  for (const side of [-1, 1] as const) {
    triangles += emitCrossingRibbon(model, markingCenterline, stripeWidth, lateralOffset * side, CROSSING_MARKING_LIFT, CROSSWALK_PAINT, sinkFor);
  }

  const barDepth = Math.min(0.22, Math.max(0.14, length * 0.035));
  for (const end of ["start", "end"] as const) {
    const bar = crossingEndBarPoints(points, width, barDepth, end);
    if (bar) triangles += emitCrossingRibbon(model, bar, barDepth, 0, CROSSING_MARKING_LIFT, CROSSWALK_PAINT, sinkFor);
  }
  return triangles;
}

function crossingSurface(surface: string | undefined): WorldLineSurface | undefined {
  switch (surface) {
    case "asphalt":
    case "concrete":
    case "paving-stones":
    case "brick":
    case "gravel":
    case "paved":
    case "unpaved":
    case "grass":
    case "wood":
    case "synthetic":
    case "metal":
    case "other":
      return surface;
    default:
      return undefined;
  }
}

export function pushCirculationCrossSectionTo(model: CirculationSliceModel, sinkFor: SinkResolver): { triangles: number; drawCalls: number } {
  const observed = new Map<GeometrySink, number>();
  const trackingSinkFor: SinkResolver = (x, z) => {
    const sink = sinkFor(x, z);
    if (!observed.has(sink)) observed.set(sink, sink.triangleCount);
    return sink;
  };
  const chainages = circulationGeometryChainages(model);
  const profiles = chainages.map((chainage) => sampleCirculationProfile(model, chainage));
  let triangles = 0;

  const rightFace = (profile: CirculationProfile): number => -profile.rightEdgeOffset;
  const leftFace = (profile: CirculationProfile): number => profile.leftEdgeOffset;
  const rightGutterInner = (profile: CirculationProfile): number => -profile.rightEdgeOffset + profile.gutterWidth;
  const leftGutterInner = (profile: CirculationProfile): number => profile.leftEdgeOffset - profile.gutterWidth;
  const rightCurbOuter = (profile: CirculationProfile): number => -profile.rightEdgeOffset - (profile.rightCurb ? profile.curbTopWidth : 0);
  const leftCurbOuter = (profile: CirculationProfile): number => profile.leftEdgeOffset + (profile.leftCurb ? profile.curbTopWidth : 0);
  const rightSidewalkOuter = (profile: CirculationProfile): number =>
    -profile.rightEdgeOffset - (profile.rightCurb ? profile.curbTopWidth : 0) - profile.rightSidewalkWidth;
  const leftSidewalkOuter = (profile: CirculationProfile): number =>
    profile.leftEdgeOffset + (profile.leftCurb ? profile.curbTopWidth : 0) + profile.leftSidewalkWidth;

  triangles += emitSurfaceStrip(model, profiles, rightGutterInner, leftGutterInner, ROAD, trackingSinkFor);
  triangles += emitSurfaceStrip(model, profiles, rightFace, rightGutterInner, ROAD_EDGE, trackingSinkFor);
  triangles += emitSurfaceStrip(model, profiles, leftGutterInner, leftFace, ROAD_EDGE, trackingSinkFor);
  triangles += emitSurfaceStrip(model, profiles, rightCurbOuter, rightFace, CONCRETE, trackingSinkFor);
  triangles += emitSurfaceStrip(model, profiles, leftFace, leftCurbOuter, CONCRETE, trackingSinkFor);
  triangles += emitSurfaceStrip(model, profiles, rightSidewalkOuter, rightCurbOuter, CONCRETE, trackingSinkFor);
  triangles += emitSurfaceStrip(model, profiles, leftCurbOuter, leftSidewalkOuter, CONCRETE, trackingSinkFor);
  triangles += emitSidewalkControlJoints(model, trackingSinkFor);
  triangles += emitGutterFlowlineSeams(model, profiles, trackingSinkFor);
  triangles += emitCurbFace(model, profiles, "left", trackingSinkFor);
  triangles += emitCurbFace(model, profiles, "right", trackingSinkFor);
  triangles += emitCurbRampEdgeAccents(model, trackingSinkFor);

  for (const crossing of model.crossings) {
    if (crossing.visualWidthMeters.use !== "styling" || crossing.centerline.length < 2) continue;
    triangles += emitMeasuredCrossing(
      model,
      crossing.centerline,
      crossing.visualWidthMeters.valueMeters,
      crossingSurface(crossing.surface),
      trackingSinkFor,
    );
  }

  let measuredTriangles = 0;
  for (const [sink, before] of observed) measuredTriangles += sink.triangleCount - before;
  return { triangles: Math.max(triangles, measuredTriangles), drawCalls: 0 };
}
