import type { Vec2, WorldBuilding, WorldSnapshot } from "../../src/types/world";
import { signedRingArea } from "./geo";

export type NaipSampleLocalBand = (x: number, z: number, band: number) => number | undefined;
export type NaipAlignmentMetric = "rgb" | "ndvi";

export interface FootprintEdgeSample {
  x: number;
  z: number;
  nx: number;
  nz: number;
}

export interface AlignmentBuildingRecord {
  building: WorldBuilding;
  area: number;
  perimeter: number;
  samples: FootprintEdgeSample[];
}

export interface ShiftScanSpec {
  min: number;
  max: number;
  step: number;
}

export interface ShiftScore {
  shiftX: number;
  shiftZ: number;
  score: number;
}

export interface ShiftScanSummary {
  spec: ShiftScanSpec;
  evaluatedShiftCount: number;
  best: ShiftScore;
  zero: ShiftScore;
  medianScore: number;
  zeroScoreToMedianRatio: number;
  zeroRank: number;
  peakToMedianRatio: number;
  subpixelBest?: {
    shiftX: number;
    shiftZ: number;
  };
}

export interface NaipAlignmentEvaluation {
  candidateBuildingCount: number;
  edgeSampleCount: number;
  edgeSpacingMeters: number;
  edgeOffsetMeters: number;
  coarse: Record<NaipAlignmentMetric, ShiftScanSummary>;
  fine: Record<NaipAlignmentMetric, ShiftScanSummary>;
  fineBestOffsets: {
    rgb: Vec2;
    ndvi: Vec2;
    mean: Vec2;
  };
  buildingEvidence: Array<{
    id: string;
    name?: string;
    landmarkId?: string;
    area: number;
    sampleCount: number;
    zeroRgbContrast: number;
    zeroNdviContrast: number;
  }>;
}

const DEFAULT_EDGE_SPACING_METERS = 1.2;
const DEFAULT_EDGE_OFFSET_METERS = 1.2;
const COARSE_SCAN: ShiftScanSpec = { min: -4.8, max: 4.8, step: 0.6 };
const FINE_SCAN: ShiftScanSpec = { min: -1.5, max: 1.5, step: 0.3 };

function round(value: number, places = 3): number {
  const scale = 10 ** places;
  return Math.round(value * scale) / scale;
}

function ringPerimeter(ring: readonly Vec2[]): number {
  let perimeter = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    perimeter += Math.hypot(b[0] - a[0], b[1] - a[1]);
  }
  return perimeter;
}

function ringBounds(ring: readonly Vec2[]): { minX: number; minZ: number; maxX: number; maxZ: number } {
  return {
    minX: Math.min(...ring.map((point) => point[0])),
    minZ: Math.min(...ring.map((point) => point[1])),
    maxX: Math.max(...ring.map((point) => point[0])),
    maxZ: Math.max(...ring.map((point) => point[1])),
  };
}

export function footprintEdgeSamples(building: WorldBuilding, spacingMeters = DEFAULT_EDGE_SPACING_METERS): FootprintEdgeSample[] {
  const ring = building.footprint;
  const samples: FootprintEdgeSample[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 3) continue;
    const nx = -dz / length;
    const nz = dx / length;
    const count = Math.max(1, Math.floor(length / spacingMeters));
    for (let index = 0; index < count; index += 1) {
      const t = (index + 0.5) / count;
      if (t < 0.15 || t > 0.85) continue;
      samples.push({ x: a[0] + dx * t, z: a[1] + dz * t, nx, nz });
    }
  }
  return samples;
}

export function selectAlignmentBuildings(world: WorldSnapshot, maxCoordinate = 285): AlignmentBuildingRecord[] {
  const records: AlignmentBuildingRecord[] = [];
  for (const building of world.buildings) {
    const bounds = ringBounds(building.footprint);
    const area = Math.abs(signedRingArea([...building.footprint]));
    const perimeter = ringPerimeter(building.footprint);
    if (
      bounds.minX <= -maxCoordinate ||
      bounds.maxX >= maxCoordinate ||
      bounds.minZ <= -maxCoordinate ||
      bounds.maxZ >= maxCoordinate ||
      area < 40 ||
      perimeter < 30 ||
      building.height < 5
    ) {
      continue;
    }
    const samples = footprintEdgeSamples(building);
    if (samples.length >= 8) records.push({ building, area, perimeter, samples });
  }
  return records.sort((a, b) => a.building.id.localeCompare(b.building.id));
}

function rgbDistance(sampleBand: NaipSampleLocalBand, x1: number, z1: number, x2: number, z2: number): number | undefined {
  let sumSquares = 0;
  for (let band = 0; band < 3; band += 1) {
    const a = sampleBand(x1, z1, band);
    const b = sampleBand(x2, z2, band);
    if (a === undefined || b === undefined) return undefined;
    sumSquares += (a - b) ** 2;
  }
  return Math.sqrt(sumSquares / 3);
}

function ndviAt(sampleBand: NaipSampleLocalBand, x: number, z: number): number | undefined {
  const red = sampleBand(x, z, 0);
  const nir = sampleBand(x, z, 3);
  if (red === undefined || nir === undefined) return undefined;
  const denominator = red + nir;
  return denominator < 5 ? 0 : (nir - red) / denominator;
}

function ndviDistance(sampleBand: NaipSampleLocalBand, x1: number, z1: number, x2: number, z2: number): number | undefined {
  const a = ndviAt(sampleBand, x1, z1);
  const b = ndviAt(sampleBand, x2, z2);
  return a === undefined || b === undefined ? undefined : Math.abs(a - b);
}

export function evaluateFootprintContrast(
  samples: readonly FootprintEdgeSample[],
  sampleBand: NaipSampleLocalBand,
  metric: NaipAlignmentMetric,
  shiftX: number,
  shiftZ: number,
  edgeOffsetMeters = DEFAULT_EDGE_OFFSET_METERS,
): number | undefined {
  const measure = metric === "rgb" ? rgbDistance : ndviDistance;
  let sum = 0;
  let count = 0;
  for (const sample of samples) {
    const value = measure(
      sampleBand,
      sample.x + shiftX + sample.nx * edgeOffsetMeters,
      sample.z + shiftZ + sample.nz * edgeOffsetMeters,
      sample.x + shiftX - sample.nx * edgeOffsetMeters,
      sample.z + shiftZ - sample.nz * edgeOffsetMeters,
    );
    if (value !== undefined) {
      sum += value;
      count += 1;
    }
  }
  return count < 10 ? undefined : sum / count;
}

function scoreKey(x: number, z: number): string {
  return `${x.toFixed(6)}:${z.toFixed(6)}`;
}

function parabolicOffset(center: number, negative: number, positive: number, step: number): number | undefined {
  const denominator = 2 * (negative + positive - 2 * center);
  if (!Number.isFinite(denominator) || Math.abs(denominator) < 1e-12) return undefined;
  const offset = ((negative - positive) / denominator) * step;
  if (!Number.isFinite(offset)) return undefined;
  return Math.max(-step, Math.min(step, offset));
}

export function scanAlignmentShifts(
  samples: readonly FootprintEdgeSample[],
  sampleBand: NaipSampleLocalBand,
  metric: NaipAlignmentMetric,
  spec: ShiftScanSpec,
): ShiftScanSummary {
  if (!(spec.step > 0) || spec.min >= spec.max) throw new Error("invalid shift scan specification");
  const scores: ShiftScore[] = [];
  const byPosition = new Map<string, ShiftScore>();
  for (let shiftX = spec.min; shiftX <= spec.max + spec.step / 2; shiftX += spec.step) {
    for (let shiftZ = spec.min; shiftZ <= spec.max + spec.step / 2; shiftZ += spec.step) {
      const roundedX = round(shiftX, 3);
      const roundedZ = round(shiftZ, 3);
      const score = evaluateFootprintContrast(samples, sampleBand, metric, roundedX, roundedZ);
      if (score === undefined) continue;
      const entry = { shiftX: roundedX, shiftZ: roundedZ, score };
      scores.push(entry);
      byPosition.set(scoreKey(roundedX, roundedZ), entry);
    }
  }
  if (scores.length === 0) throw new Error(`no valid NAIP contrast samples for ${metric} scan`);
  const zero = byPosition.get(scoreKey(0, 0));
  if (!zero) throw new Error(`NAIP ${metric} scan did not evaluate the zero shift`);
  const ranked = [...scores].sort((a, b) => b.score - a.score || a.shiftX - b.shiftX || a.shiftZ - b.shiftZ);
  const best = ranked[0]!;
  const orderedScores = scores.map((entry) => entry.score).sort((a, b) => a - b);
  const medianScore = orderedScores[Math.floor(orderedScores.length / 2)]!;

  let subpixelBest: ShiftScanSummary["subpixelBest"];
  const lookup = (x: number, z: number): ShiftScore | undefined => byPosition.get(scoreKey(round(x, 3), round(z, 3)));
  const xMinus = lookup(best.shiftX - spec.step, best.shiftZ);
  const xPlus = lookup(best.shiftX + spec.step, best.shiftZ);
  const zMinus = lookup(best.shiftX, best.shiftZ - spec.step);
  const zPlus = lookup(best.shiftX, best.shiftZ + spec.step);
  if (xMinus && xPlus && zMinus && zPlus) {
    const ox = parabolicOffset(best.score, xMinus.score, xPlus.score, spec.step);
    const oz = parabolicOffset(best.score, zMinus.score, zPlus.score, spec.step);
    if (ox !== undefined && oz !== undefined) {
      subpixelBest = { shiftX: round(best.shiftX + ox, 3), shiftZ: round(best.shiftZ + oz, 3) };
    }
  }

  return {
    spec,
    evaluatedShiftCount: scores.length,
    best: { shiftX: best.shiftX, shiftZ: best.shiftZ, score: round(best.score, 4) },
    zero: { shiftX: zero.shiftX, shiftZ: zero.shiftZ, score: round(zero.score, 4) },
    medianScore: round(medianScore, 4),
    zeroScoreToMedianRatio: round(zero.score / medianScore, 3),
    zeroRank: ranked.indexOf(zero) + 1,
    peakToMedianRatio: round(best.score / medianScore, 3),
    ...(subpixelBest ? { subpixelBest } : {}),
  };
}

export function evaluateNaipFootprintAlignment(world: WorldSnapshot, sampleBand: NaipSampleLocalBand): NaipAlignmentEvaluation {
  const records = selectAlignmentBuildings(world);
  const allSamples = records.flatMap((record) => record.samples);
  if (records.length === 0 || allSamples.length === 0) throw new Error("no bounded building footprints available for NAIP alignment evaluation");

  const coarse = {
    rgb: scanAlignmentShifts(allSamples, sampleBand, "rgb", COARSE_SCAN),
    ndvi: scanAlignmentShifts(allSamples, sampleBand, "ndvi", COARSE_SCAN),
  };
  const fine = {
    rgb: scanAlignmentShifts(allSamples, sampleBand, "rgb", FINE_SCAN),
    ndvi: scanAlignmentShifts(allSamples, sampleBand, "ndvi", FINE_SCAN),
  };

  const buildingEvidence = records
    .map((record) => {
      const zeroRgbContrast = evaluateFootprintContrast(record.samples, sampleBand, "rgb", 0, 0);
      const zeroNdviContrast = evaluateFootprintContrast(record.samples, sampleBand, "ndvi", 0, 0);
      if (zeroRgbContrast === undefined || zeroNdviContrast === undefined) return undefined;
      const name = record.building.nameIndex !== undefined ? world.names[record.building.nameIndex] : undefined;
      return {
        id: record.building.id,
        ...(name ? { name } : {}),
        ...(record.building.landmarkId ? { landmarkId: record.building.landmarkId } : {}),
        area: round(record.area, 1),
        sampleCount: record.samples.length,
        zeroRgbContrast: round(zeroRgbContrast, 3),
        zeroNdviContrast: round(zeroNdviContrast, 4),
      };
    })
    .filter((record): record is NonNullable<typeof record> => record !== undefined)
    .sort((a, b) => b.zeroRgbContrast - a.zeroRgbContrast || a.id.localeCompare(b.id))
    .slice(0, 16);

  const mean: Vec2 = [
    round((fine.rgb.best.shiftX + fine.ndvi.best.shiftX) / 2, 3),
    round((fine.rgb.best.shiftZ + fine.ndvi.best.shiftZ) / 2, 3),
  ];
  return {
    candidateBuildingCount: records.length,
    edgeSampleCount: allSamples.length,
    edgeSpacingMeters: DEFAULT_EDGE_SPACING_METERS,
    edgeOffsetMeters: DEFAULT_EDGE_OFFSET_METERS,
    coarse,
    fine,
    fineBestOffsets: {
      rgb: [fine.rgb.best.shiftX, fine.rgb.best.shiftZ],
      ndvi: [fine.ndvi.best.shiftX, fine.ndvi.best.shiftZ],
      mean,
    },
    buildingEvidence,
  };
}
