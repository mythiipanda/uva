import type { Vec2, WorldArea, WorldLine, WorldPoint } from "@/types/world";
import { GRASS_DRY, PATH_BLEND } from "../materials/palette";
import { colorRGB } from "../render/merge";
import {
  closestPointOnSegment,
  hashString,
  majorAxis,
  pointInPolygon,
  ringDistance,
  simplifyPolyline,
  valueNoise2,
  type MajorAxis,
} from "./geo";

export interface GroundDetailBounds {
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

export interface TurfDetailSample {
  fine: readonly [number, number, number];
  mowing: number;
  wear: number;
  edge: number;
  regionId: string | null;
  regionKind: "grass" | "sports" | null;
}

export interface GroundDetailStats {
  turfRegions: number;
  trafficSegments: number;
  entrancePoints: number;
  estimatedBytes: number;
}

export interface TurfPlacementSample {
  regionId: string | null;
  regionKind: "grass" | "sports" | null;
  edge: number;
  wear: number;
  corridor: number;
  hardscape: boolean;
}

export interface GroundDetailLookup {
  sampleTurf(x: number, z: number): TurfDetailSample;
  samplePlacement(x: number, z: number): TurfPlacementSample;
  readonly stats: GroundDetailStats;
}

export interface TurfDetailComposeOptions {
  mowing?: boolean;
  wear?: boolean;
  edge?: boolean;
}

interface TurfRegion {
  id: string;
  kind: "grass" | "sports";
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  area: number;
  axis: MajorAxis;
  bandWidth: number;
  bandPhase: number;
  bandStrength: number;
  seed: number;
}

interface HardscapeRegion {
  kind: "plaza" | "water" | "parking" | "construction";
  outline: readonly Vec2[];
  holes: readonly Vec2[][];
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
}

const TRAFFIC_STRIDE = 7;
const ENTRANCE_STRIDE = 4;
const TRAFFIC_BIN_SIZE = 24;
const ENTRANCE_BIN_SIZE = 16;
const DRY_SOIL_RGB = colorRGB(GRASS_DRY);
const EDGE_SOIL_RGB = colorRGB(PATH_BLEND);

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function outlineArea(outline: readonly Vec2[]): number {
  let area = 0;
  for (let i = 0; i < outline.length; i += 1) {
    const a = outline[i]!;
    const b = outline[(i + 1) % outline.length]!;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return Math.abs(area) / 2;
}

function regionBounds(outline: readonly Vec2[]): GroundDetailBounds {
  let minX = Infinity;
  let minZ = Infinity;
  let maxX = -Infinity;
  let maxZ = -Infinity;
  for (const point of outline) {
    minX = Math.min(minX, point[0]);
    minZ = Math.min(minZ, point[1]);
    maxX = Math.max(maxX, point[0]);
    maxZ = Math.max(maxZ, point[1]);
  }
  return { minX, minZ, maxX, maxZ };
}

function expanded(bounds: GroundDetailBounds, amount: number): GroundDetailBounds {
  return {
    minX: bounds.minX - amount,
    minZ: bounds.minZ - amount,
    maxX: bounds.maxX + amount,
    maxZ: bounds.maxZ + amount,
  };
}

function intersects(bounds: GroundDetailBounds, other: GroundDetailBounds): boolean {
  return bounds.minX <= other.maxX && bounds.maxX >= other.minX && bounds.minZ <= other.maxZ && bounds.maxZ >= other.minZ;
}

function binKey(binX: number, binZ: number): number {
  return (binX + 512) * 2048 + binZ + 512;
}

function appendToBin(bins: Map<number, number[]>, key: number, index: number): void {
  const bin = bins.get(key);
  if (bin) bin.push(index);
  else bins.set(key, [index]);
}

function trafficWeight(line: WorldLine): number {
  if (line.kind === "road") return 0;
  const feature = line.circulation?.feature;
  let weight = 0.72;
  if (feature === "sidewalk" || feature === "pedestrian" || feature === "footway" || feature === "corridor" || feature === "crossing") weight = 1;
  else if (feature === "cycleway") weight = 0.68;
  else if (feature === "steps") weight = 0.52;
  else if (feature === "track" || feature === "bridleway") weight = 0.45;
  else if (feature === "construction") weight = 0.2;
  const surface = line.circulation?.surface;
  if (surface === "unpaved" || surface === "grass" || surface === "gravel") weight = Math.max(weight, 0.82);
  if (line.width < 1.1) weight *= 0.72;
  return weight;
}

function corridorWeight(line: WorldLine): number {
  if (line.kind === "road") return 1;
  if (line.kind !== "path") return 0;
  return line.circulation?.feature === "construction" ? 0.65 : 1;
}

interface SegmentIndex {
  data: Float32Array;
  bins: Map<number, Uint32Array>;
  segmentCount: number;
  wearSegmentCount?: number;
  estimatedBytes: number;
}

function buildTrafficIndex(lines: readonly WorldLine[], interest: GroundDetailBounds | null): SegmentIndex {
  const values: number[] = [];
  const bins = new Map<number, number[]>();
  let wearSegmentCount = 0;
  for (const line of lines) {
    if ((line.kind !== "path" && line.kind !== "road") || line.points.length < 2) continue;
    const weight = trafficWeight(line);
    const corridor = corridorWeight(line);
    if (weight <= 0 && corridor <= 0) continue;
    const simplified = simplifyPolyline(line.points, 0.18);
    const halfWidth = Math.max(0.2, line.width / 2);
    const influence = halfWidth + 1.8;
    for (let i = 0; i < simplified.length - 1; i += 1) {
      const a = simplified[i]!;
      const b = simplified[i + 1]!;
      const minX = Math.min(a[0], b[0]);
      const minZ = Math.min(a[1], b[1]);
      const maxX = Math.max(a[0], b[0]);
      const maxZ = Math.max(a[1], b[1]);
      const segmentBounds = { minX, minZ, maxX, maxZ };
      if (interest && !intersects(expanded(segmentBounds, influence), interest)) continue;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.05) continue;
      const index = values.length / TRAFFIC_STRIDE;
      values.push(a[0], a[1], b[0], b[1], halfWidth, weight, corridor);
      if (weight > 0) wearSegmentCount += 1;
      const firstBinX = Math.floor((minX - influence) / TRAFFIC_BIN_SIZE);
      const lastBinX = Math.floor((maxX + influence) / TRAFFIC_BIN_SIZE);
      const firstBinZ = Math.floor((minZ - influence) / TRAFFIC_BIN_SIZE);
      const lastBinZ = Math.floor((maxZ + influence) / TRAFFIC_BIN_SIZE);
      for (let binX = firstBinX; binX <= lastBinX; binX += 1) {
        for (let binZ = firstBinZ; binZ <= lastBinZ; binZ += 1) appendToBin(bins, binKey(binX, binZ), index);
      }
    }
  }

  const data = Float32Array.from(values);
  const compactBins = new Map<number, Uint32Array>();
  let binIndexBytes = 0;
  for (const [key, entries] of bins) {
    const compact = Uint32Array.from(entries);
    compactBins.set(key, compact);
    binIndexBytes += compact.byteLength;
  }
  const segmentCount = data.length / TRAFFIC_STRIDE;
  return {
    data,
    bins: compactBins,
    segmentCount,
    wearSegmentCount,
    estimatedBytes: data.byteLength + binIndexBytes + compactBins.size * 72 + segmentCount * 4,
  };
}

function buildEntranceIndex(points: readonly WorldPoint[], interest: GroundDetailBounds | null): SegmentIndex {
  const values: number[] = [];
  const bins = new Map<number, number[]>();
  for (const point of points) {
    if (point.kind !== "entrance") continue;
    const service = point.tags?.entrance === "service";
    const radius = service ? 2.2 : 3.4;
    const weight = service ? 0.42 : 0.78;
    const x = point.position[0];
    const z = point.position[1];
    if (interest && (x < interest.minX - radius || x > interest.maxX + radius || z < interest.minZ - radius || z > interest.maxZ + radius)) continue;
    const index = values.length / ENTRANCE_STRIDE;
    values.push(x, z, radius, weight);
    const firstBinX = Math.floor((x - radius) / ENTRANCE_BIN_SIZE);
    const lastBinX = Math.floor((x + radius) / ENTRANCE_BIN_SIZE);
    const firstBinZ = Math.floor((z - radius) / ENTRANCE_BIN_SIZE);
    const lastBinZ = Math.floor((z + radius) / ENTRANCE_BIN_SIZE);
    for (let binX = firstBinX; binX <= lastBinX; binX += 1) {
      for (let binZ = firstBinZ; binZ <= lastBinZ; binZ += 1) appendToBin(bins, binKey(binX, binZ), index);
    }
  }

  const data = Float32Array.from(values);
  const compactBins = new Map<number, Uint32Array>();
  let binIndexBytes = 0;
  for (const [key, entries] of bins) {
    const compact = Uint32Array.from(entries);
    compactBins.set(key, compact);
    binIndexBytes += compact.byteLength;
  }
  const segmentCount = data.length / ENTRANCE_STRIDE;
  return {
    data,
    bins: compactBins,
    segmentCount,
    estimatedBytes: data.byteLength + binIndexBytes + compactBins.size * 72 + segmentCount * 4,
  };
}

function combineInfluence(current: number, next: number): number {
  return 1 - (1 - current) * (1 - clamp01(next));
}

function createTurfRegion(area: WorldArea): TurfRegion | null {
  if ((area.kind !== "grass" && area.kind !== "sports") || area.outline.length < 3) return null;
  const bounds = regionBounds(area.outline);
  const seed = hashString(area.id);
  const axis = majorAxis(area.outline);
  const widthNoise = (seed % 17) / 16;
  return {
    id: area.id,
    kind: area.kind,
    outline: area.outline,
    holes: area.holes ?? [],
    ...bounds,
    area: outlineArea(area.outline),
    axis,
    bandWidth: 4.8 + widthNoise * 1.7,
    bandPhase: ((seed >>> 5) % 101) / 101,
    bandStrength: 0.024 + ((seed >>> 11) % 13) / 12 * 0.012,
    seed,
  };
}

function createHardscapeRegion(area: WorldArea): HardscapeRegion | null {
  if (area.kind !== "plaza" && area.kind !== "water" && area.kind !== "parking" && area.kind !== "construction") return null;
  if (area.outline.length < 3) return null;
  return {
    kind: area.kind,
    outline: area.outline,
    holes: area.holes ?? [],
    ...regionBounds(area.outline),
  };
}

function mowingAmount(region: TurfRegion, x: number, z: number): number {
  const halfWidth = Math.max(1, region.axis.halfWidth);
  const aspect = region.axis.halfLength / halfWidth;
  const aspectStrength = smoothstep(1.12, 1.65, aspect);
  if (aspectStrength <= 0 || region.area < 90 || region.axis.halfWidth < 6) return 0;
  const rx = x - region.axis.center[0];
  const rz = z - region.axis.center[1];
  const lateral = rx * -region.axis.dirZ + rz * region.axis.dirX;
  const position = lateral / region.bandWidth + region.bandPhase;
  const bandIndex = Math.floor(position);
  const fraction = position - bandIndex;
  const centerWeight = smoothstep(0.035, 0.18, fraction) * (1 - smoothstep(0.82, 0.965, fraction));
  const alternating = bandIndex % 2 === 0 ? 1 : -1;
  const modulation = 0.78 + valueNoise2(x * 0.021 + region.seed * 0.00003, z * 0.021 - region.seed * 0.00002) * 0.44;
  return alternating * centerWeight * region.bandStrength * aspectStrength * modulation;
}

function edgeDistance(region: TurfRegion, x: number, z: number): number {
  let distance = ringDistance(x, z, region.outline);
  for (const hole of region.holes) distance = Math.min(distance, ringDistance(x, z, hole));
  return distance;
}

export function composeTurfDetailTint(
  sample: TurfDetailSample,
  baseRGB: readonly [number, number, number],
  options: TurfDetailComposeOptions = {},
): readonly [number, number, number] {
  const mowing = options.mowing === false ? 1 : 1 + sample.mowing;
  let red = baseRGB[0] * sample.fine[0] * mowing;
  let green = baseRGB[1] * sample.fine[1] * mowing;
  let blue = baseRGB[2] * sample.fine[2] * mowing;

  if (options.edge !== false && sample.edge > 0) {
    const amount = Math.min(0.26, sample.edge * 0.24);
    red += (EDGE_SOIL_RGB[0] - red) * amount;
    green += (EDGE_SOIL_RGB[1] - green) * amount;
    blue += (EDGE_SOIL_RGB[2] - blue) * amount;
    const shade = 1 - sample.edge * 0.05;
    red *= shade;
    green *= shade;
    blue *= shade;
  }
  if (options.wear !== false && sample.wear > 0) {
    const amount = Math.min(0.44, sample.wear * 0.4);
    red += (DRY_SOIL_RGB[0] - red) * amount;
    green += (DRY_SOIL_RGB[1] - green) * amount;
    blue += (DRY_SOIL_RGB[2] - blue) * amount;
    const shade = 1 - sample.wear * 0.095;
    red *= shade;
    green *= shade;
    blue *= shade;
  }

  return [
    red / Math.max(1e-6, baseRGB[0]),
    green / Math.max(1e-6, baseRGB[1]),
    blue / Math.max(1e-6, baseRGB[2]),
  ];
}

export function createGroundDetailLookup(
  areas: readonly WorldArea[],
  lines: readonly WorldLine[],
  points: readonly WorldPoint[],
  interestBounds?: GroundDetailBounds,
): GroundDetailLookup {
  const interest = interestBounds ? expanded(interestBounds, 48) : null;
  const regions: TurfRegion[] = [];
  const hardscapes: HardscapeRegion[] = [];
  const regionBins = new Map<string, TurfRegion[]>();
  const hardscapeBins = new Map<string, HardscapeRegion[]>();
  const regionBinSize = 96;
  for (const area of areas) {
    const region = createTurfRegion(area);
    if (region) {
      regions.push(region);
      for (let bx = Math.floor(region.minX / regionBinSize); bx <= Math.floor(region.maxX / regionBinSize); bx += 1) {
        for (let bz = Math.floor(region.minZ / regionBinSize); bz <= Math.floor(region.maxZ / regionBinSize); bz += 1) {
          const key = `${bx},${bz}`;
          const bin = regionBins.get(key);
          if (bin) bin.push(region);
          else regionBins.set(key, [region]);
        }
      }
    }
    const hardscape = createHardscapeRegion(area);
    if (hardscape) {
      hardscapes.push(hardscape);
      for (let bx = Math.floor(hardscape.minX / regionBinSize); bx <= Math.floor(hardscape.maxX / regionBinSize); bx += 1) {
        for (let bz = Math.floor(hardscape.minZ / regionBinSize); bz <= Math.floor(hardscape.maxZ / regionBinSize); bz += 1) {
          const key = `${bx},${bz}`;
          const bin = hardscapeBins.get(key);
          if (bin) bin.push(hardscape);
          else hardscapeBins.set(key, [hardscape]);
        }
      }
    }
  }
  for (const bin of regionBins.values()) bin.sort((a, b) => a.area - b.area);

  const circulationLines = lines.filter((line) => {
    if ((line.kind !== "path" && line.kind !== "road") || line.points.length < 2) return false;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const point of line.points) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minZ = Math.min(minZ, point[1]);
      maxZ = Math.max(maxZ, point[1]);
    }
    const margin = (line.width ?? 2) / 2 + 12;
    minX -= margin;
    maxX += margin;
    minZ -= margin;
    maxZ += margin;
    return regions.some((region) => minX <= region.maxX && maxX >= region.minX && minZ <= region.maxZ && maxZ >= region.minZ);
  });
  const traffic = buildTrafficIndex(circulationLines, interest);
  const entrances = buildEntranceIndex(points, interest);
  const trafficSeen = new Uint32Array(traffic.segmentCount);
  const entranceSeen = new Uint32Array(entrances.segmentCount);
  let trafficStamp = 0;
  let entranceStamp = 0;

  const regionAt = (x: number, z: number): TurfRegion | null => {
    const bin = regionBins.get(`${Math.floor(x / regionBinSize)},${Math.floor(z / regionBinSize)}`);
    if (!bin) return null;
    for (const region of bin) {
      if (x < region.minX || x > region.maxX || z < region.minZ || z > region.maxZ) continue;
      if (!pointInPolygon(x, z, region.outline)) continue;
      let inHole = false;
      for (const hole of region.holes) {
        if (pointInPolygon(x, z, hole)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return region;
    }
    return null;
  };

  const circulationScratch = { wear: 0, corridor: 0 };
  const circulationAt = (x: number, z: number): { wear: number; corridor: number } => {
    circulationScratch.wear = 0;
    circulationScratch.corridor = 0;
    const bin = traffic.bins.get(binKey(Math.floor(x / TRAFFIC_BIN_SIZE), Math.floor(z / TRAFFIC_BIN_SIZE)));
    if (!bin) return circulationScratch;
    trafficStamp += 1;
    let influence = 0;
    let convergence = 0;
    let corridor = 0;
    for (const compactIndex of bin) {
      if (trafficSeen[compactIndex] === trafficStamp) continue;
      trafficSeen[compactIndex] = trafficStamp;
      const offset = compactIndex * TRAFFIC_STRIDE;
      const closest = closestPointOnSegment(
        x,
        z,
        traffic.data[offset]!,
        traffic.data[offset + 1]!,
        traffic.data[offset + 2]!,
        traffic.data[offset + 3]!,
      );
      const distance = Math.sqrt(closest.d2);
      const halfWidth = traffic.data[offset + 4]!;
      if (distance <= halfWidth + 0.06) corridor = Math.max(corridor, traffic.data[offset + 6]!);
      const edgeDistance = Math.max(0, distance - halfWidth);
      const local = 1 - smoothstep(0.12, 1.55, edgeDistance);
      if (local <= 0) continue;
      convergence += 1;
      influence = combineInfluence(influence, local * traffic.data[offset + 5]!);
    }
    if (convergence > 1) influence = Math.min(1, influence * (1 + Math.min(0.22, (convergence - 1) * 0.055)));
    circulationScratch.wear = influence;
    circulationScratch.corridor = corridor;
    return circulationScratch;
  };

  const hardscapeAt = (x: number, z: number): boolean => {
    const bin = hardscapeBins.get(`${Math.floor(x / regionBinSize)},${Math.floor(z / regionBinSize)}`);
    if (!bin) return false;
    for (const region of bin) {
      if (x < region.minX || x > region.maxX || z < region.minZ || z > region.maxZ) continue;
      if (!pointInPolygon(x, z, region.outline)) continue;
      let inHole = false;
      for (const hole of region.holes) {
        if (pointInPolygon(x, z, hole)) {
          inHole = true;
          break;
        }
      }
      if (!inHole) return true;
    }
    return false;
  };

  const entranceAt = (x: number, z: number): number => {
    const bin = entrances.bins.get(binKey(Math.floor(x / ENTRANCE_BIN_SIZE), Math.floor(z / ENTRANCE_BIN_SIZE)));
    if (!bin) return 0;
    entranceStamp += 1;
    let influence = 0;
    for (const compactIndex of bin) {
      if (entranceSeen[compactIndex] === entranceStamp) continue;
      entranceSeen[compactIndex] = entranceStamp;
      const offset = compactIndex * ENTRANCE_STRIDE;
      const distance = Math.hypot(x - entrances.data[offset]!, z - entrances.data[offset + 1]!);
      const local = (1 - smoothstep(0.45, entrances.data[offset + 2]!, distance)) * entrances.data[offset + 3]!;
      influence = combineInfluence(influence, local);
    }
    return influence;
  };

  const sampleTurf = (x: number, z: number): TurfDetailSample => {
    const fineNoise = valueNoise2(x * 0.135 + 2.8, z * 0.135 - 7.4);
    const closeNoise = valueNoise2(x * 0.31 - 5.6, z * 0.31 + 3.2);
    const dryNoise = Math.max(0, valueNoise2(x * 0.033 + 12.4, z * 0.033 - 2.7) - 0.59) * 1.25;
    const tone = (fineNoise - 0.5) * 0.052 + (closeNoise - 0.5) * 0.018;
    const fine: readonly [number, number, number] = [
      1 + tone + dryNoise * 0.055,
      1 + tone * 0.76 + dryNoise * 0.016,
      1 + tone * 0.55 - dryNoise * 0.038,
    ];

    const region = regionAt(x, z);
    let edge = 0;
    let mowing = 0;
    if (region) {
      const edgeNoise = valueNoise2(x * 0.047 + 8.5, z * 0.047 - 1.6);
      const width = (region.kind === "sports" ? 2.1 : 1.75) + edgeNoise * 1.05;
      edge = 1 - smoothstep(0.16, width, edgeDistance(region, x, z));
      mowing = mowingAmount(region, x, z);
    }

    const trafficNoise = 0.78 + valueNoise2(x * 0.23 - 3.8, z * 0.23 + 9.4) * 0.44;
    const pathWear = circulationAt(x, z).wear * trafficNoise;
    const entranceWear = entranceAt(x, z);
    const wear = clamp01(combineInfluence(pathWear, entranceWear));
    return {
      fine,
      mowing,
      wear,
      edge,
      regionId: region?.id ?? null,
      regionKind: region?.kind ?? null,
    };
  };

  const samplePlacement = (x: number, z: number): TurfPlacementSample => {
    const region = regionAt(x, z);
    let edge = 0;
    if (region) {
      const edgeNoise = valueNoise2(x * 0.047 + 8.5, z * 0.047 - 1.6);
      const width = (region.kind === "sports" ? 2.1 : 1.75) + edgeNoise * 1.05;
      edge = 1 - smoothstep(0.16, width, edgeDistance(region, x, z));
    }
    const trafficNoise = 0.78 + valueNoise2(x * 0.23 - 3.8, z * 0.23 + 9.4) * 0.44;
    const circulation = circulationAt(x, z);
    const pathWear = circulation.wear * trafficNoise;
    const entranceWear = entranceAt(x, z);
    return {
      regionId: region?.id ?? null,
      regionKind: region?.kind ?? null,
      edge,
      wear: clamp01(combineInfluence(pathWear, entranceWear)),
      corridor: circulation.corridor,
      hardscape: hardscapeAt(x, z),
    };
  };

  const estimatedBytes =
    traffic.estimatedBytes +
    entrances.estimatedBytes +
    trafficSeen.byteLength +
    entranceSeen.byteLength +
    regions.length * 192 +
    regionBins.size * 96 +
    hardscapes.length * 128 +
    hardscapeBins.size * 96;

  return {
    sampleTurf,
    samplePlacement,
    stats: {
      turfRegions: regions.length,
      trafficSegments: traffic.wearSegmentCount ?? traffic.segmentCount,
      entrancePoints: entrances.segmentCount,
      estimatedBytes,
    },
  };
}
