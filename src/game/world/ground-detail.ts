import * as THREE from "three";
import type { Season } from "@/types/game";
import type { Vec2, WorldArea, WorldLine, WorldPoint, WorldSnapshot } from "@/types/world";
import { AUTUMN_FOLIAGE, GRASS, GRASS_DRY, PATH_BLEND } from "../materials/palette";
import { colorRGB } from "../render/merge";
import {
  closestPointOnSegment,
  hashString,
  majorAxis,
  mulberry32,
  pointInPolygon,
  ringDistance,
  simplifyPolyline,
  valueNoise2,
  type MajorAxis,
} from "./geo";
import { axisCoords, lawnAxis } from "./lawn";
import type { TerrainSampler } from "./terrain-sampler";
import { treePlacement } from "./tree-evidence";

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
  /** Unit major-axis direction of the owning turf region's mowing passes. */
  mowingAxisX: number;
  mowingAxisZ: number;
  /** Zero where the region is too small/round for a coherent mowing direction. */
  mowingStrength: number;
  /** Physical pass spacing in metres for the owning region. */
  mowingBandWidth: number;
  /** World-space offset for `dot(position, acrossAxis) / width + offset`. */
  mowingCoordinateOffset: number;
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
  mowingAxisX: number;
  mowingAxisZ: number;
  mowingStrength: number;
  mowingBandWidth: number;
  mowingCoordinateOffset: number;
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
  /** True only for the designed central Lawn panels whose albedo is calibrated
   * to the NAIP maintained-turf evidence. Ordinary grass, sports fields, and
   * natural heightfield cover must not inherit that site-specific mean. */
  maintainedLawn?: boolean;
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

/**
 * Maintained-Lawn albedo calibration target, not a copied texture color.
 * The in-repo public-domain NAIP evidence report
 * `data/reports/naip-ortho-evidence.v1.json` identifies the exact 2023-10-23
 * USDA tile; `scripts/audit-turf-naip-color.ts` reproduces the aggregate
 * sampling. Sampling the open central Lawn panel (axis t 112-170 m, |l| <=
 * 12 m, NDVI > 0.22, luminance > 70) gives a muted mean near #788b6e; the
 * sunlit upper green/blue quartile is near #81986f with hue about 94 degrees.
 * Aerial blue haze and late-October senescence mean that imagery is a chroma
 * ceiling rather than a direct ground albedo. #789462 keeps the same hue and
 * nearly the same value as the legacy Lawn green while reducing its HSL
 * saturation from about 0.35 to 0.20, so summer turf remains living green
 * instead of copying the hazy airborne pixels or turning brown.
 */
export const MAINTAINED_TURF_REFERENCE_HEX = 0x789462;
export const MAINTAINED_TURF_REFERENCE_RGB = colorRGB(MAINTAINED_TURF_REFERENCE_HEX);
// The designed Lawn is one authored OSM area in the fixed world snapshot. The
// id is used only as an ownership key; surrounding grass relations retain the
// legacy rough-grass calibration instead of inheriting the maintained mean.
export const DESIGNED_CENTRAL_LAWN_AREA_ID = "w339379987";
const LEGACY_GRASS_RGB = colorRGB(GRASS);
const MAINTAINED_TURF_CALIBRATION_RATIO: readonly [number, number, number] = [
  MAINTAINED_TURF_REFERENCE_RGB[0] / LEGACY_GRASS_RGB[0],
  MAINTAINED_TURF_REFERENCE_RGB[1] / LEGACY_GRASS_RGB[1],
  MAINTAINED_TURF_REFERENCE_RGB[2] / LEGACY_GRASS_RGB[2],
];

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
    bandStrength: 0.046 + ((seed >>> 11) % 13) / 12 * 0.02,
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

function mowingMetadata(region: TurfRegion): {
  axisX: number;
  axisZ: number;
  strength: number;
  bandWidth: number;
  coordinateOffset: number;
} {
  const halfWidth = Math.max(1, region.axis.halfWidth);
  const aspect = region.axis.halfLength / halfWidth;
  const aspectStrength = smoothstep(1.12, 1.65, aspect);
  const active = aspectStrength > 0 && region.area >= 90 && region.axis.halfWidth >= 6;
  const strength = active ? region.bandStrength * aspectStrength : 0;
  // Ground-detail's historical lane coordinate is lateral = rx*-dirZ + rz*dirX.
  // Preserve that exact handedness and fold the constant region-center term into
  // one world-space offset so instanced shader fragments can evaluate the same
  // continuous coordinate without any region lookup or texture read.
  const centerLateral = region.axis.center[0] * -region.axis.dirZ + region.axis.center[1] * region.axis.dirX;
  return {
    axisX: region.axis.dirX,
    axisZ: region.axis.dirZ,
    strength,
    bandWidth: region.bandWidth,
    coordinateOffset: region.bandPhase - centerLateral / region.bandWidth,
  };
}

function mowingAmount(region: TurfRegion, x: number, z: number): number {
  const metadata = mowingMetadata(region);
  if (metadata.strength <= 0) return 0;
  const rx = x - region.axis.center[0];
  const rz = z - region.axis.center[1];
  const lateral = rx * -region.axis.dirZ + rz * region.axis.dirX;
  const position = lateral / region.bandWidth + region.bandPhase;
  const bandIndex = Math.floor(position);
  const fraction = position - bandIndex;
  const centerWeight = smoothstep(0.035, 0.18, fraction) * (1 - smoothstep(0.82, 0.965, fraction));
  const alternating = bandIndex % 2 === 0 ? 1 : -1;
  const modulation = 0.78 + valueNoise2(x * 0.021 + region.seed * 0.00003, z * 0.021 - region.seed * 0.00002) * 0.44;
  return alternating * centerWeight * metadata.strength * modulation;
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
  // Mowed-away passes read slightly warmer as well as brighter: the cut blades
  // lying toward the sun return more long-wave light, so the blue channel
  // responds less than red/green. Keeps the striping luminance-led but not grey.
  const mowingBlue = options.mowing === false ? 1 : 1 + sample.mowing * 0.68;
  // Calibrate the absolute maintained-turf mean before applying continuous
  // moisture, fertility, mowing, edge, and wear ratios. Returning a ratio in
  // the caller's original base units preserves any sports/grass family offset
  // while making the shared Lawn terrain and instanced carriers converge on
  // the same NAIP-evidence-calibrated albedo instead of two different greens.
  const maintainedLawn = options.maintainedLawn === true || sample.regionId === DESIGNED_CENTRAL_LAWN_AREA_ID;
  const calibrationRed = maintainedLawn ? MAINTAINED_TURF_CALIBRATION_RATIO[0] : 1;
  const calibrationGreen = maintainedLawn ? MAINTAINED_TURF_CALIBRATION_RATIO[1] : 1;
  const calibrationBlue = maintainedLawn ? MAINTAINED_TURF_CALIBRATION_RATIO[2] : 1;
  let red = baseRGB[0] * calibrationRed * sample.fine[0] * mowing;
  let green = baseRGB[1] * calibrationGreen * sample.fine[1] * mowing;
  let blue = baseRGB[2] * calibrationBlue * sample.fine[2] * mowingBlue;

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
    // Traffic wear is a living-turf hue/value/chroma response, not exposed-soil
    // decal compositing. The dry palette supplies only a small olive hue bias;
    // most of the signal is desaturation plus a bounded value loss so entrance
    // and path margins remain continuous grass rather than brown stickers.
    const wearSmooth = smoothstep(0.04, 0.82, sample.wear);
    const amount = Math.min(0.22, wearSmooth * 0.18);
    red += (DRY_SOIL_RGB[0] - red) * amount;
    green += (DRY_SOIL_RGB[1] - green) * amount;
    blue += (DRY_SOIL_RGB[2] - blue) * amount;
    const luminance = red * 0.2126 + green * 0.7152 + blue * 0.0722;
    const desaturate = wearSmooth * 0.11;
    red += (luminance - red) * desaturate;
    green += (luminance - green) * desaturate;
    blue += (luminance - blue) * desaturate;
    const shade = 1 - wearSmooth * 0.055;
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
    // Vertex colors own only broad turf signals. Fine fiber/close clumping is
    // deliberately left to the continuous shader cascade; baking 3-7 m noise
    // into sparse cap vertices produced angular pale faceting on the Lawn.
    // Irrigated turf moisture/fertility ownership is deliberately low
    // frequency: roughly 35-70 m care patches rather than metre-scale noise.
    // Moist vigorous areas lose a little value but gain green chroma; thinner
    // or less fertile areas lift slightly warm. The two incommensurate rotated
    // noise coordinates avoid a world-axis lattice while remaining continuous
    // enough for sparse terrain vertices.
    const broadNoise = valueNoise2(x * 0.014 + 2.8, z * 0.014 - 7.4);
    const fertilityNoise = valueNoise2((x * 0.891007 + z * 0.45399) * 0.027 + 5.6, (-x * 0.45399 + z * 0.891007) * 0.027 - 3.9);
    const dryNoise = Math.max(0, valueNoise2(x * 0.033 + 12.4, z * 0.033 - 2.7) - 0.59) * 1.25;
    const moisture = broadNoise - 0.5;
    const fertility = fertilityNoise - 0.5;
    const valueTone = -moisture * 0.022 + fertility * 0.016;
    const greenChroma = moisture * 0.024 + fertility * 0.011;
    const fine: readonly [number, number, number] = [
      1 + valueTone - greenChroma * 0.24 + dryNoise * 0.048,
      1 + valueTone + greenChroma * 0.58 + dryNoise * 0.014,
      1 + valueTone - greenChroma * 0.68 - dryNoise * 0.034,
    ];

    const region = regionAt(x, z);
    const mowingInfo = region
      ? mowingMetadata(region)
      : { axisX: 0, axisZ: 0, strength: 0, bandWidth: 0, coordinateOffset: 0 };
    let edge = 0;
    let mowing = 0;
    if (region) {
      const edgeNoise = valueNoise2(x * 0.047 + 8.5, z * 0.047 - 1.6);
      const width = (region.kind === "sports" ? 2.1 : 1.75) + edgeNoise * 1.05;
      edge = 1 - smoothstep(0.16, width, edgeDistance(region, x, z));
      mowing = mowingAmount(region, x, z);
    }

    // Low-pass the vertex-color wear modulation to broad circulation-scale
    // variation while preserving the underlying measured corridor footprint.
    const trafficNoise = 0.9 + valueNoise2(x * 0.045 - 3.8, z * 0.045 + 9.4) * 0.2;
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
      mowingAxisX: mowingInfo.axisX,
      mowingAxisZ: mowingInfo.axisZ,
      mowingStrength: mowingInfo.strength,
      mowingBandWidth: mowingInfo.bandWidth,
      mowingCoordinateOffset: mowingInfo.coordinateOffset,
    };
  };

  const samplePlacement = (x: number, z: number): TurfPlacementSample => {
    const region = regionAt(x, z);
    const mowingInfo = region
      ? mowingMetadata(region)
      : { axisX: 0, axisZ: 0, strength: 0, bandWidth: 0, coordinateOffset: 0 };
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
      mowingAxisX: mowingInfo.axisX,
      mowingAxisZ: mowingInfo.axisZ,
      mowingStrength: mowingInfo.strength,
      mowingBandWidth: mowingInfo.bandWidth,
      mowingCoordinateOffset: mowingInfo.coordinateOffset,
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

export interface LeafLitterEntry {
  x: number;
  z: number;
  seed: number;
  scaleXZ: number;
  scaleY: number;
  yaw: number;
}

export const LEAF_LITTER_TARGET = 720;
export const LEAF_LITTER_TRIANGLE_COUNT = 6;
// Leaves rest on the visual grass canopy rather than the soil plane.
export const LEAF_LITTER_SURFACE_LIFT = 0.032;

const LEAF_LITTER_SLOPE_SAMPLE_SPAN = 0.12;
const leafLitterBrown = new THREE.Color(0x6a5132);
const leafUp = new THREE.Vector3(0, 1, 0);
const leafNormal = new THREE.Vector3();
const leafPosition = new THREE.Vector3();
const leafScale = new THREE.Vector3();
const leafYawQuaternion = new THREE.Quaternion();
const leafAlignQuaternion = new THREE.Quaternion();
const leafQuaternion = new THREE.Quaternion();
const leafMatrix = new THREE.Matrix4();

function isCoreLeafPosition(axis: ReturnType<typeof lawnAxis>, x: number, z: number): boolean {
  if (!axis) return Math.hypot(x, z) < 520;
  const c = axisCoords(axis, x, z);
  return c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142;
}

export function buildLeafLitterGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0, 0.013, 0.003,
        0, 0.003, -0.064,
        -0.027, 0.004, -0.038,
        -0.041, 0.006, 0.004,
        0, 0.011, 0.072,
        0.04, 0.005, 0.001,
        0.027, 0.003, -0.036,
      ],
      3,
    ),
  );
  geometry.setAttribute(
    "color",
    new THREE.Float32BufferAttribute(
      [
        1, 0.97, 0.9,
        0.9, 0.86, 0.78,
        0.86, 0.82, 0.75,
        0.93, 0.88, 0.8,
        0.97, 0.92, 0.83,
        0.88, 0.84, 0.76,
        0.84, 0.8, 0.73,
      ],
      3,
    ),
  );
  geometry.setIndex([
    0, 1, 2,
    0, 2, 3,
    0, 3, 4,
    0, 4, 5,
    0, 5, 6,
    0, 6, 1,
  ]);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

export function leafLitterColor(season: Season, a: number, b: number, out: THREE.Color): void {
  if (season === "winter") {
    out.setHex(0x514031);
    out.offsetHSL((b - 0.5) * 0.008, -0.04 + (a - 0.5) * 0.025, (a - 0.5) * 0.028);
    return;
  }
  const base =
    a < 0.1
      ? AUTUMN_FOLIAGE.redMaple
      : a < 0.3
        ? AUTUMN_FOLIAGE.scarletOak
        : a < 0.65
          ? AUTUMN_FOLIAGE.russetOak
          : a < 0.87
            ? AUTUMN_FOLIAGE.amberMaple
            : AUTUMN_FOLIAGE.goldHickory;
  out.setHex(base);
  out.lerp(leafLitterBrown, 0.42 + (b - 0.5) * 0.08);
  out.offsetHSL((b - 0.5) * 0.008, -0.12, (a - 0.5) * 0.028 - 0.01);
}

export function collectLeafLitterEntries(world: WorldSnapshot, detail: GroundDetailLookup): LeafLitterEntry[] {
  const axis = lawnAxis(world);
  const entries: LeafLitterEntry[] = [];
  for (const tree of world.points) {
    if (tree.kind !== "tree") continue;
    const placement = treePlacement(tree);
    if (!isCoreLeafPosition(axis, placement.x, placement.z)) continue;
    const rng = mulberry32(hashString(tree.id) ^ 0x51ab34f1);
    const drops = 2 + Math.floor(rng() * 4);
    for (let i = 0; i < drops; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 0.45 + Math.pow(rng(), 0.72) * 4.4;
      const x = placement.x + Math.cos(angle) * radius;
      const z = placement.z + Math.sin(angle) * radius;
      const seed = Math.floor(rng() * 0xffffffff);
      const scaleNoise = rng();
      const heightNoise = rng();
      const yaw = rng() * Math.PI * 2;
      const ground = detail.samplePlacement(x, z);
      if (ground.hardscape || ground.corridor > 0) continue;
      const wearNoise = mulberry32(seed ^ 0x6d2b79f5)();
      if (ground.wear > 0 && wearNoise < ground.wear * 0.55) continue;
      entries.push({
        x,
        z,
        seed,
        scaleXZ: 0.54 + scaleNoise * 0.36,
        scaleY: 0.75 + heightNoise * 0.5,
        yaw,
      });
      if (entries.length >= LEAF_LITTER_TARGET) return entries;
    }
  }
  return entries;
}

function sampleLeafSurfaceNormal(terrain: TerrainSampler | undefined, x: number, z: number, out: THREE.Vector3): void {
  if (!terrain) {
    out.copy(leafUp);
    return;
  }
  const span = LEAF_LITTER_SLOPE_SAMPLE_SPAN;
  const dx = (terrain.sampleHeight(x + span, z) - terrain.sampleHeight(x - span, z)) / (span * 2);
  const dz = (terrain.sampleHeight(x, z + span) - terrain.sampleHeight(x, z - span)) / (span * 2);
  out.set(-dx, 1, -dz).normalize();
}

export function fillLeafLitterInstances(mesh: THREE.InstancedMesh, entries: readonly LeafLitterEntry[], terrain?: TerrainSampler): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const groundY = terrain?.sampleHeight(entry.x, entry.z) ?? 0;
    sampleLeafSurfaceNormal(terrain, entry.x, entry.z, leafNormal);
    leafYawQuaternion.setFromAxisAngle(leafUp, entry.yaw);
    leafAlignQuaternion.setFromUnitVectors(leafUp, leafNormal);
    leafQuaternion.copy(leafAlignQuaternion).multiply(leafYawQuaternion);
    leafPosition.set(entry.x, groundY + LEAF_LITTER_SURFACE_LIFT, entry.z);
    const shape = mulberry32(entry.seed ^ 0x27d4eb2f);
    const spreadX = 1.04 + shape() * 0.22;
    const spreadZ = 1.02 + shape() * 0.26;
    leafScale.set(entry.scaleXZ * spreadX, entry.scaleY, entry.scaleXZ * spreadZ);
    leafMatrix.compose(leafPosition, leafQuaternion, leafScale);
    mesh.setMatrixAt(i, leafMatrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}
