import type { Vec2 } from "@/types/world";
import { BRICK_DARK, CONCRETE, STONE } from "../materials/palette";
import { colorRGB, pushQuad, type GeometrySink } from "../render/merge";
import { outsetRing } from "./geo";
import type { TerrainPad, TerrainSampler } from "./terrain-sampler";

export interface TerrainFoundationStats {
  segments: number;
  triangles: number;
  perimeterMeters: number;
  exposedLengthMeters: number;
  buriedLengthMeters: number;
  maxExposedMeters: number;
  maxBuriedMeters: number;
}

export interface TerrainFoundationOptions {
  plinthHeight?: number;
  outset?: number;
  embedDepth?: number;
  terrainTolerance?: number;
  minimumSegmentLength?: number;
}

const DEFAULT_PLINTH_HEIGHT = 0.46;
const DEFAULT_OUTSET = 0.018;
const DEFAULT_EMBED_DEPTH = 0.32;
const DEFAULT_TERRAIN_TOLERANCE = 0.035;
const DEFAULT_MINIMUM_SEGMENT = 0.55;
const MINIMUM_BURIED_BAND = 0.12;
const MAX_ADAPTIVE_DEPTH = 12;
const GRADE_BAND_EPSILON = 0.025;

interface ContactSample {
  x: number;
  z: number;
  grade: number;
}

function emptyStats(): TerrainFoundationStats {
  return {
    segments: 0,
    triangles: 0,
    perimeterMeters: 0,
    exposedLengthMeters: 0,
    buriedLengthMeters: 0,
    maxExposedMeters: 0,
    maxBuriedMeters: 0,
  };
}

function sampleContact(sampler: TerrainSampler, x: number, z: number): ContactSample {
  return { x, z, grade: sampler.sampleHeight(x, z) };
}

function interpolatedGrade(a: ContactSample, b: ContactSample, t: number): number {
  return a.grade + (b.grade - a.grade) * t;
}

export function densifyTerrainContactEdge(
  sampler: TerrainSampler,
  ax: number,
  az: number,
  bx: number,
  bz: number,
  tolerance = DEFAULT_TERRAIN_TOLERANCE,
  minimumSegmentLength = DEFAULT_MINIMUM_SEGMENT,
): ContactSample[] {
  const a = sampleContact(sampler, ax, az);
  const b = sampleContact(sampler, bx, bz);
  const length = Math.hypot(bx - ax, bz - az);
  if (length < 1e-6) return [a, b];
  const out: ContactSample[] = [a];

  const appendRefined = (left: ContactSample, right: ContactSample, depth: number): void => {
    const span = Math.hypot(right.x - left.x, right.z - left.z);
    if (span <= minimumSegmentLength || depth >= MAX_ADAPTIVE_DEPTH) {
      out.push(right);
      return;
    }

    let maximumError = 0;
    for (const t of [0.25, 0.5, 0.75]) {
      const x = left.x + (right.x - left.x) * t;
      const z = left.z + (right.z - left.z) * t;
      const grade = sampler.sampleHeight(x, z);
      maximumError = Math.max(maximumError, Math.abs(grade - interpolatedGrade(left, right, t)));
    }
    if (maximumError <= tolerance) {
      out.push(right);
      return;
    }

    const middle = sampleContact(sampler, (left.x + right.x) / 2, (left.z + right.z) / 2);
    appendRefined(left, middle, depth + 1);
    appendRefined(middle, right, depth + 1);
  };

  appendRefined(a, b, 0);
  return out;
}

export function foundationColorForMaterial(material: string): number {
  if (material === "brick") return BRICK_DARK;
  if (material === "white") return STONE;
  return CONCRETE;
}

export function pushTerrainConformingFoundation(
  sink: GeometrySink,
  ring: readonly Vec2[],
  sampler: TerrainSampler,
  pad: TerrainPad,
  hex: number,
  options: TerrainFoundationOptions = {},
): TerrainFoundationStats {
  const stats = emptyStats();
  if (!sampler.hasTerrain || ring.length < 3) return stats;

  const plinthHeight = options.plinthHeight ?? DEFAULT_PLINTH_HEIGHT;
  const outset = options.outset ?? DEFAULT_OUTSET;
  const embedDepth = options.embedDepth ?? DEFAULT_EMBED_DEPTH;
  const tolerance = options.terrainTolerance ?? DEFAULT_TERRAIN_TOLERANCE;
  const minimumSegmentLength = options.minimumSegmentLength ?? DEFAULT_MINIMUM_SEGMENT;
  if (plinthHeight <= MINIMUM_BURIED_BAND || outset <= 0 || embedDepth <= 0) return stats;

  const contactRing = outsetRing(ring, outset);
  const [red, green, blue] = colorRGB(hex);
  const topY = plinthHeight;

  for (let edgeIndex = 0; edgeIndex < contactRing.length; edgeIndex += 1) {
    const a = contactRing[edgeIndex]!;
    const b = contactRing[(edgeIndex + 1) % contactRing.length]!;
    const edgeX = b[0] - a[0];
    const edgeZ = b[1] - a[1];
    const edgeLength = Math.hypot(edgeX, edgeZ);
    if (edgeLength < 0.2) continue;
    const nx = edgeZ / edgeLength;
    const nz = -edgeX / edgeLength;
    const samples = densifyTerrainContactEdge(sampler, a[0], a[1], b[0], b[1], tolerance, minimumSegmentLength);

    for (let sampleIndex = 0; sampleIndex < samples.length - 1; sampleIndex += 1) {
      const left = samples[sampleIndex]!;
      const right = samples[sampleIndex + 1]!;
      const span = Math.hypot(right.x - left.x, right.z - left.z);
      if (span < 1e-5) continue;

      const leftBottom = Math.min(left.grade - pad.base - embedDepth, topY - MINIMUM_BURIED_BAND);
      const rightBottom = Math.min(right.grade - pad.base - embedDepth, topY - MINIMUM_BURIED_BAND);
      pushQuad(
        sink,
        left.x, leftBottom, left.z,
        right.x, rightBottom, right.z,
        right.x, topY, right.z,
        left.x, topY, left.z,
        nx, 0, nz,
        red * 0.88,
        green * 0.88,
        blue * 0.88,
      );

      const meanGrade = (left.grade + right.grade) / 2 - pad.base;
      const exposed = topY - meanGrade;
      stats.segments += 1;
      stats.triangles += 2;
      stats.perimeterMeters += span;
      if (exposed > GRADE_BAND_EPSILON) {
        stats.exposedLengthMeters += span;
        stats.maxExposedMeters = Math.max(stats.maxExposedMeters, exposed);
      } else if (exposed < -GRADE_BAND_EPSILON) {
        stats.buriedLengthMeters += span;
        stats.maxBuriedMeters = Math.max(stats.maxBuriedMeters, -exposed);
      }
    }
  }
  return stats;
}
