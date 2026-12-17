import earcut from "earcut";
import { SkeletonBuilder } from "straight-skeleton";
import type { Vec2 } from "@/types/world";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";
import { ensureCCW, outsetRing, signedArea, simplifyRing } from "./geo";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "./measured-building-evidence";

const INFERRED_ROOF_PITCH = 0.42;
const MAX_INFERRED_ROOF_RISE = 5.5;
const WALL_HEIGHT_RISE_RATIO = 0.45;
const EVIDENCE_MAX_ROOF_PITCH = 0.56;
const COMPLEX_EVIDENCE_COMPACTNESS_METERS = 1.5;
const MINIMUM_SKELETON_DISTANCE = 0.05;

export type StraightSkeletonQuality = "exact" | "coarse";
export type StraightSkeletonHoleMode = "none" | "preserved" | "dropped";

interface SkeletonFaceVertex {
  x: number;
  z: number;
  distance: number;
}

interface SkeletonRoofFace {
  vertices: SkeletonFaceVertex[];
  indices: number[];
  inwardX: number;
  inwardZ: number;
}

export interface StraightSkeletonRoofModel {
  quality: StraightSkeletonQuality;
  holeMode: StraightSkeletonHoleMode;
  faces: SkeletonRoofFace[];
  pitch: number;
  rise: number;
  maxDistance: number;
  horizontalRun: number;
  overhang: number;
  eaveDrop: number;
  attempts: number;
}

export interface StraightSkeletonBuildResult {
  model: StraightSkeletonRoofModel | null;
  attempts: number;
}

export type RoofGenerationMethod =
  | "straight-skeleton"
  | "straight-skeleton-coarse"
  | "straight-skeleton-no-holes"
  | "straight-skeleton-coarse-no-holes"
  | "legacy-simple"
  | "legacy-fallback";

export interface BuildingRoofOutcome {
  roof: "hipped" | "gabled" | "custom";
  method: RoofGenerationMethod;
  holeCount: number;
  holesPreserved: boolean;
  skeletonAttempts: number;
  triangles: number;
  pitch: number;
  rise: number;
  maxDistance: number;
  measuredEvidence: boolean;
}

function ringBounds(ring: readonly Vec2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  return { minX, maxX, minZ, maxZ };
}

function cleanRing(points: readonly Vec2[]): Vec2[] {
  const source = ensureCCW(points);
  const out: Vec2[] = [];
  for (const p of source) {
    const previous = out[out.length - 1];
    if (!previous || Math.hypot(p[0] - previous[0], p[1] - previous[1]) > 1e-7) out.push([p[0], p[1]]);
  }
  const first = out[0];
  const last = out[out.length - 1];
  if (first && last && Math.hypot(first[0] - last[0], first[1] - last[1]) <= 1e-7) out.pop();
  return out.length >= 3 && Math.abs(signedArea(out)) > 1e-5 ? out : [];
}

function sameRing(a: readonly Vec2[], b: readonly Vec2[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (Math.abs(a[i]![0] - b[i]![0]) > 1e-7 || Math.abs(a[i]![1] - b[i]![1]) > 1e-7) return false;
  }
  return true;
}

function ringAreaWithHoles(ring: readonly Vec2[], holes: readonly Vec2[][]): number {
  let area = Math.abs(signedArea(ring));
  for (const hole of holes) area -= Math.abs(signedArea(hole));
  return Math.max(0, area);
}

function removeCollinearFaceVertices(vertices: SkeletonFaceVertex[]): void {
  let changed = true;
  while (changed && vertices.length > 3) {
    changed = false;
    for (let i = 0; i < vertices.length; i += 1) {
      const previous = vertices[(i - 1 + vertices.length) % vertices.length]!;
      const current = vertices[i]!;
      const next = vertices[(i + 1) % vertices.length]!;
      const abx = current.x - previous.x;
      const abz = current.z - previous.z;
      const bcx = next.x - current.x;
      const bcz = next.z - current.z;
      if (Math.abs(abx * bcz - abz * bcx) <= 1e-7) {
        vertices.splice(i, 1);
        changed = true;
        break;
      }
    }
  }
}

function faceSignedArea(vertices: readonly SkeletonFaceVertex[]): number {
  let area = 0;
  for (let i = 0; i < vertices.length; i += 1) {
    const a = vertices[i]!;
    const b = vertices[(i + 1) % vertices.length]!;
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

function measuredRoofEvidence(buildingId: string, wallHeight: number) {
  const evidence = MEASURED_BUILDING_HEIGHT_BY_ID.get(buildingId);
  if (!evidence || evidence.target !== "peak") return undefined;
  const rise = evidence.measuredPeakMeters - wallHeight;
  if (!Number.isFinite(rise) || rise < 0.25 || rise > 8) return undefined;
  return { evidence, rise };
}

export function resolveStraightSkeletonRise(buildingId: string, wallHeight: number, horizontalRun: number): number {
  const measured = measuredRoofEvidence(buildingId, wallHeight);
  if (measured !== undefined) {
    const complexEvidence = measured.evidence.compactnessMeters > COMPLEX_EVIDENCE_COMPACTNESS_METERS;
    return complexEvidence ? Math.min(measured.rise, horizontalRun * EVIDENCE_MAX_ROOF_PITCH) : measured.rise;
  }
  return Math.min(horizontalRun * INFERRED_ROOF_PITCH, wallHeight * WALL_HEIGHT_RISE_RATIO, MAX_INFERRED_ROOF_RISE);
}

interface SkeletonVariant {
  quality: StraightSkeletonQuality;
  holeMode: StraightSkeletonHoleMode;
  wallRing: Vec2[];
  holes: Vec2[][];
}

function skeletonInputRing(ring: readonly Vec2[], centerX: number, centerZ: number): [number, number][] {
  return ring.map((p) => [p[0] - centerX, p[1] - centerZ] as [number, number]);
}

function buildVariant(
  variant: SkeletonVariant,
  overhang: number,
  buildingId: string,
  wallHeight: number,
  attempts: number,
): StraightSkeletonRoofModel | null {
  try {
    const roofRing = overhang > 0 ? outsetRing(variant.wallRing, overhang) : [...variant.wallRing];
    const cleanedRoofRing = cleanRing(roofRing);
    if (cleanedRoofRing.length < 3) return null;
    const holes = variant.holes
      .map((hole) => cleanRing(overhang > 0 ? outsetRing(hole, -overhang) : hole))
      .filter((hole) => hole.length >= 3);
    const expectedArea = ringAreaWithHoles(cleanedRoofRing, holes);
    if (expectedArea < 1) return null;
    const bounds = ringBounds(cleanedRoofRing);
    const centerX = (bounds.minX + bounds.maxX) / 2;
    const centerZ = (bounds.minZ + bounds.maxZ) / 2;
    const skeleton = SkeletonBuilder.BuildFromGeoJSON([[
      skeletonInputRing(cleanedRoofRing, centerX, centerZ),
      ...holes.map((hole) => skeletonInputRing(hole, centerX, centerZ)),
    ]]);
    if (!skeleton || skeleton.Edges.length < 3) return null;

    const spanX = bounds.maxX - bounds.minX;
    const spanZ = bounds.maxZ - bounds.minZ;
    const diagonal = Math.hypot(spanX, spanZ);
    const distanceLimit = diagonal * 0.5 + Math.max(0.5, overhang * 2);
    const coordinateMargin = Math.max(1, diagonal * 0.08);
    let maxDistance = 0;
    let coveredArea = 0;
    let expectedTriangles = 0;
    let actualTriangles = 0;
    const faces: SkeletonRoofFace[] = [];

    for (const edgeResult of skeleton.Edges) {
      if (edgeResult.Polygon.length < 3) return null;
      const beginX = edgeResult.Edge.Begin.X + centerX;
      const beginZ = edgeResult.Edge.Begin.Y + centerZ;
      const endX = edgeResult.Edge.End.X + centerX;
      const endZ = edgeResult.Edge.End.Y + centerZ;
      const edgeX = endX - beginX;
      const edgeZ = endZ - beginZ;
      const edgeLength = Math.hypot(edgeX, edgeZ);
      if (!Number.isFinite(edgeLength) || edgeLength < 1e-7) return null;
      const inwardX = -edgeZ / edgeLength;
      const inwardZ = edgeX / edgeLength;
      const vertices: SkeletonFaceVertex[] = [];
      for (const point of edgeResult.Polygon) {
        const distance = skeleton.Distances.get(point);
        if (distance === undefined || !Number.isFinite(distance) || distance < -1e-5) return null;
        const x = point.X + centerX;
        const z = point.Y + centerZ;
        if (!Number.isFinite(x) || !Number.isFinite(z)) return null;
        if (
          x < bounds.minX - coordinateMargin ||
          x > bounds.maxX + coordinateMargin ||
          z < bounds.minZ - coordinateMargin ||
          z > bounds.maxZ + coordinateMargin
        ) return null;
        const previous = vertices[vertices.length - 1];
        if (!previous || Math.hypot(x - previous.x, z - previous.z) > 1e-7) {
          vertices.push({ x, z, distance: Math.max(0, distance) });
        }
        maxDistance = Math.max(maxDistance, distance);
      }
      const first = vertices[0];
      const last = vertices[vertices.length - 1];
      if (first && last && Math.hypot(first.x - last.x, first.z - last.z) <= 1e-7) vertices.pop();
      removeCollinearFaceVertices(vertices);
      if (vertices.length < 3) return null;

      const planarTolerance = Math.max(0.09, maxDistance * 0.012);
      for (const vertex of vertices) {
        const planeDistance = (vertex.x - beginX) * inwardX + (vertex.z - beginZ) * inwardZ;
        if (Math.abs(planeDistance - vertex.distance) > planarTolerance) return null;
      }

      const flat: number[] = [];
      for (const vertex of vertices) flat.push(vertex.x, vertex.z);
      const indices = earcut(flat, undefined, 2);
      if (indices.length < 3) return null;
      expectedTriangles += Math.max(0, vertices.length - 2);
      actualTriangles += indices.length / 3;
      coveredArea += Math.abs(faceSignedArea(vertices));
      faces.push({ vertices, indices, inwardX, inwardZ });
    }

    if (!Number.isFinite(maxDistance) || maxDistance < MINIMUM_SKELETON_DISTANCE || maxDistance > distanceLimit) return null;
    if (expectedTriangles <= 0 || actualTriangles < expectedTriangles * 0.78) return null;
    const coverageRatio = coveredArea / expectedArea;
    if (coverageRatio < 0.82 || coverageRatio > 1.18) return null;

    const horizontalRun = Math.max(MINIMUM_SKELETON_DISTANCE, maxDistance - overhang);
    const rise = resolveStraightSkeletonRise(buildingId, wallHeight, horizontalRun);
    if (!Number.isFinite(rise) || rise <= 0.02) return null;
    const pitch = rise / horizontalRun;
    if (!Number.isFinite(pitch) || pitch <= 0.01) return null;
    const eaveDrop = overhang > 0 ? Math.min(0.24, pitch * overhang) : 0;
    return {
      quality: variant.quality,
      holeMode: variant.holeMode,
      faces,
      pitch,
      rise,
      maxDistance,
      horizontalRun,
      overhang,
      eaveDrop,
      attempts,
    };
  } catch {
    return null;
  }
}

function coarseVariantRing(ring: readonly Vec2[], fixedEpsilon?: number): Vec2[] {
  const bounds = ringBounds(ring);
  const halfWidth = Math.min(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ) / 2;
  const epsilon = fixedEpsilon ?? Math.min(0.65, Math.max(0.28, halfWidth * 0.07));
  return cleanRing(simplifyRing(ring, epsilon));
}

const COARSE_FALLBACK_EPSILONS = [undefined, 0.75, 1.1, 1.5, 2.2] as const;

export function buildStraightSkeletonRoof(input: {
  buildingId: string;
  outline: readonly Vec2[];
  holes?: readonly Vec2[][];
  wallHeight: number;
  overhang: number;
}): StraightSkeletonBuildResult {
  const wallRing = cleanRing(input.outline);
  if (wallRing.length < 3) return { model: null, attempts: 0 };
  const inputHoles = (input.holes ?? []).map((hole) => cleanRing(hole)).filter((hole) => hole.length >= 3);
  const coarseCache = new Map<number, { ring: Vec2[]; holes: Vec2[][] }>();
  const coarseAt = (index: number): { ring: Vec2[]; holes: Vec2[][] } => {
    const cached = coarseCache.get(index);
    if (cached) return cached;
    const epsilon = COARSE_FALLBACK_EPSILONS[index];
    const coarse = {
      ring: coarseVariantRing(wallRing, epsilon),
      holes: inputHoles.map((hole) => coarseVariantRing(hole, epsilon)).filter((hole) => hole.length >= 3),
    };
    coarseCache.set(index, coarse);
    return coarse;
  };

  const plans: { quality: StraightSkeletonQuality; holeMode: StraightSkeletonHoleMode; coarseIndex?: number }[] = [];
  if (inputHoles.length > 0) {
    plans.push({ quality: "exact", holeMode: "preserved" });
    for (let i = 0; i < COARSE_FALLBACK_EPSILONS.length; i += 1) plans.push({ quality: "coarse", holeMode: "preserved", coarseIndex: i });
    plans.push({ quality: "exact", holeMode: "dropped" });
    for (let i = 0; i < COARSE_FALLBACK_EPSILONS.length; i += 1) plans.push({ quality: "coarse", holeMode: "dropped", coarseIndex: i });
  } else {
    plans.push({ quality: "exact", holeMode: "none" });
    for (let i = 0; i < COARSE_FALLBACK_EPSILONS.length; i += 1) plans.push({ quality: "coarse", holeMode: "none", coarseIndex: i });
  }

  const plannedVariants: SkeletonVariant[] = [];
  let attempts = 0;
  for (const plan of plans) {
    const coarse = plan.coarseIndex === undefined ? undefined : coarseAt(plan.coarseIndex);
    const ring = coarse ? coarse.ring : wallRing;
    const holes = plan.holeMode === "preserved" ? (coarse ? coarse.holes : inputHoles) : [];
    if (ring.length < 3 || (plan.holeMode === "preserved" && holes.length !== inputHoles.length)) continue;
    if (plannedVariants.some((variant) => (
      variant.holeMode === plan.holeMode &&
      sameRing(variant.wallRing, ring) &&
      variant.holes.length === holes.length &&
      variant.holes.every((hole, index) => sameRing(hole, holes[index]!))
    ))) continue;
    const variant: SkeletonVariant = { quality: plan.quality, holeMode: plan.holeMode, wallRing: ring, holes };
    plannedVariants.push(variant);
    attempts += 1;
    const model = buildVariant(variant, input.overhang, input.buildingId, input.wallHeight, attempts);
    if (model) return { model, attempts };
  }
  return { model: null, attempts };
}

function crossY(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
}

export function pushStraightSkeletonRoof(
  sink: GeometrySink,
  model: StraightSkeletonRoofModel,
  wallTopY: number,
  hex: number,
): number {
  const [r, g, b] = colorRGB(hex);
  const baseY = wallTopY - model.eaveDrop;
  let pushed = 0;
  for (const face of model.faces) {
    const normalLength = Math.hypot(model.pitch * face.inwardX, 1, model.pitch * face.inwardZ) || 1;
    const nx = (-model.pitch * face.inwardX) / normalLength;
    const ny = 1 / normalLength;
    const nz = (-model.pitch * face.inwardZ) / normalLength;
    const x: number[] = [];
    const z: number[] = [];
    const y: number[] = [];
    for (const vertex of face.vertices) {
      x.push(vertex.x);
      z.push(vertex.z);
      y.push(baseY + model.pitch * vertex.distance);
    }
    for (let i = 0; i + 2 < face.indices.length; i += 3) {
      const ia = face.indices[i]!;
      const ib = face.indices[i + 1]!;
      const ic = face.indices[i + 2]!;
      const ax = x[ia]!;
      const az = z[ia]!;
      const bx = x[ib]!;
      const bz = z[ib]!;
      const cx = x[ic]!;
      const cz = z[ic]!;
      if (crossY(ax, az, bx, bz, cx, cz) >= 0) {
        pushTri(sink, ax, y[ia]!, az, bx, y[ib]!, bz, cx, y[ic]!, cz, nx, ny, nz, r, g, b);
      } else {
        pushTri(sink, ax, y[ia]!, az, cx, y[ic]!, cz, bx, y[ib]!, bz, nx, ny, nz, r, g, b);
      }
      pushed += 1;
    }
  }
  return pushed;
}
