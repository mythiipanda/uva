import type { WorldLineSurface } from "@/types/world";
import { CONCRETE, ROAD, ROAD_EDGE } from "../materials/palette";
import { colorRGB, pushQuad, type GeometrySink, type SinkResolver } from "../render/merge";
import { pushPedestrianCrossingTo } from "./hardscape";
import {
  circulationGeometryChainages,
  circulationHeightOffsetAt,
  circulationPointAtLateral,
  FLAT_ROAD_RIBBON_Y,
  sampleCirculationProfile,
  type CirculationProfile,
  type CirculationSliceModel,
} from "./circulation-cross-section";

const CURB_FACE = 0x8f918a;
const SIDEWALK_CONTROL_JOINT = 0x716e66;
const SIDEWALK_CONTROL_JOINT_SPACING = 3.6;
const SIDEWALK_CONTROL_JOINT_DEPTH = 0.034;
const SIDEWALK_CONTROL_JOINT_LIFT = 0.008;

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
  triangles += emitCurbFace(model, profiles, "left", trackingSinkFor);
  triangles += emitCurbFace(model, profiles, "right", trackingSinkFor);

  for (const crossing of model.crossings) {
    if (crossing.visualWidthMeters.use !== "styling" || crossing.centerline.length < 2) continue;
    pushPedestrianCrossingTo(
      crossing.centerline,
      crossing.visualWidthMeters.valueMeters,
      crossingSurface(crossing.surface),
      true,
      trackingSinkFor,
      41,
    );
  }

  let measuredTriangles = 0;
  for (const [sink, before] of observed) measuredTriangles += sink.triangleCount - before;
  return { triangles: Math.max(triangles, measuredTriangles), drawCalls: 0 };
}
