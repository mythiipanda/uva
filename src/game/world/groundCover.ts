import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import type { Vec2, WorldSnapshot } from "@/types/world";
import type { TerrainSampler } from "./terrain-sampler";
import { GRASS_DARK, GRASS_DRY } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { turfMicrotextureActiveUniform, turfMicrotextureAtlasTexture } from "../render/turf-microtexture";
import { QUALITY_PROFILES } from "../render/quality";
import { hashString, mulberry32, pointInPolygon, ringDistance, simplifyRing, valueNoise2 } from "./geo";
import { axisCoords, lawnAxis, type LawnAxis } from "./lawn";
import { polygonArea, samplePolygonUniform } from "./scatter";
import { findLawnPanelLayout } from "./terrain";
import {
  buildLeafLitterGeometry,
  collectLeafLitterEntries,
  createGroundDetailLookup,
  fillLeafLitterInstances,
  leafLitterColor,
  MAINTAINED_TURF_REFERENCE_HEX,
  type GroundDetailLookup,
} from "./ground-detail";

export interface GroundCoverStats {
  nearRegenerations: number;
  nearEntries: number;
  staticEntries: number;
}

export interface GroundCoverSystem {
  group: THREE.Group;
  readonly stats: GroundCoverStats;
  updateView(x: number, z: number): void;
  setQuality(quality: QualityLevel): void;
  setSeason(season: Season): void;
  dispose(): void;
}

export type TurfKind = "lawn" | "grass" | "sports";

export interface CoverEntry {
  x: number;
  z: number;
  seed: number;
  scaleXZ: number;
  scaleY: number;
  yaw: number;
  kind: TurfKind;
  edge: number;
  wear: number;
  mowing: number;
  mowingAxisX: number;
  mowingAxisZ: number;
  mowingStrength: number;
  mowingCoordinateOffset: number;
  mowingBandWidth: number;
  ringScale: number;
}

export const STATIC_TURF_TARGET = 320;
export const TURF_CLUMP_TRIANGLE_COUNT = 2;
export const NEAR_TURF_CELL_SIZE = 2;
export const NEAR_TURF_QUALITY_CONFIG: Record<QualityLevel, { radius: number; spacing: number; budget: number }> = {
  low: { radius: 9.2, spacing: 0.5, budget: 1000 },
  medium: { radius: 10.2, spacing: 0.35, budget: 2700 },
  high: { radius: 12, spacing: 0.3, budget: 5200 },
};

// Inferred visual canopy contact heights (not measured terrain offsets):
// close carriers sit at low-mown grass height so the coarser designed Lawn cap
// cannot interpolate through them, while remaining within ordinary 2-4 cm turf.
const TURF_SURFACE_LIFT = 0.026;
const STATIC_TURF_SURFACE_LIFT = 0.018;
const COVER_DISTANCE_HYSTERESIS = 64;

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchColor = new THREE.Color();
const turfShadowColor = new THREE.Color(GRASS_DARK);
const turfWornColor = new THREE.Color(GRASS_DRY);

function clamp01(value: number): number {
  return Math.max(0, Math.min(1, value));
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = clamp01((value - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function gridRandom(ix: number, iz: number, salt: number): number {
  const seed = (Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263) ^ Math.imul(salt, 1442695041)) >>> 0;
  return mulberry32(seed)();
}

export function buildTurfClumpGeometry(instanceCapacity = 1): THREE.BufferGeometry {
  const positions = [
    -0.5, 0, -0.5,
    0.5, 0, -0.5,
    0.5, 0, 0.5,
    -0.5, 0, 0.5,
  ];
  const uvs = [
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ];
  const colors = [
    1, 1, 1,
    1, 1, 1,
    1, 1, 1,
    1, 1, 1,
  ];
  const indices = [
    0, 2, 1,
    0, 3, 2,
  ];
  const geometry = new THREE.BufferGeometry();
  const normals: number[] = [];
  for (let i = 0; i < positions.length / 3; i += 1) normals.push(0, 1, 0);
  const capacity = Math.max(1, Math.floor(instanceCapacity));
  const cornerHeights = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const cornerNormalX = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const cornerNormalY = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const cornerNormalZ = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const cornerWear = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  const mowingParams = new THREE.InstancedBufferAttribute(new Float32Array(capacity * 4), 4);
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uvaTurfCornerHeights", cornerHeights);
  geometry.setAttribute("uvaTurfCornerNormalX", cornerNormalX);
  geometry.setAttribute("uvaTurfCornerNormalY", cornerNormalY);
  geometry.setAttribute("uvaTurfCornerNormalZ", cornerNormalZ);
  geometry.setAttribute("uvaTurfCornerWear", cornerWear);
  geometry.setAttribute("uvaTurfMowingParams", mowingParams);
  geometry.setIndex(indices);
  geometry.computeBoundingSphere();
  return geometry;
}

function isCoreGrassPosition(axis: ReturnType<typeof lawnAxis>, x: number, z: number): boolean {
  if (!axis) return Math.hypot(x, z) < 520;
  const c = axisCoords(axis, x, z);
  return c.t > -85 && c.t < axis.length + 145 && Math.abs(c.l) < 142;
}

function turfKindFor(regionKind: "grass" | "sports" | null, regionId: string | null, lawnAreaId: string | null): TurfKind | null {
  if (!regionKind || !regionId) return null;
  if (regionId === lawnAreaId) return "lawn";
  return regionKind;
}

function grassColor(season: Season, a: number, b: number, kind: TurfKind, out: THREE.Color): void {
  if (kind === "lawn") {
    // Shared calibrated maintained-turf mean. The constant is owned by
    // ground-detail so terrain vertex tint and carrier albedo cannot diverge
    // into the bright near/far boundary that read as a synthetic carpet seam.
    out.setHex(MAINTAINED_TURF_REFERENCE_HEX);
    if (season === "winter") out.lerp(turfWornColor, 0.26);
    else if (season === "autumn") out.lerp(turfShadowColor, 0.035);
    else if (season === "spring") out.offsetHSL(-0.003, 0.012, 0.006);
    return;
  }
  if (season === "spring") out.setHSL(0.238 + a * 0.038, 0.4 + b * 0.1, 0.255 + a * 0.07);
  else if (season === "summer") out.setHSL(0.265 + a * 0.032, 0.36 + b * 0.1, 0.225 + a * 0.065);
  else if (season === "autumn") out.setHSL(0.172 + a * 0.034 - b * 0.018, 0.27 + b * 0.1, 0.24 + a * 0.06);
  else out.setHSL(0.105 + a * 0.03, 0.15 + b * 0.06, 0.21 + a * 0.055);
}

function writeInstanceColors(mesh: THREE.InstancedMesh, entries: readonly CoverEntry[], season: Season, leaf: boolean, continuousNearTone = false): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const rng = mulberry32(entry.seed);
    const a = rng();
    const b = rng();
    if (leaf) {
      leafLitterColor(season, a, b, scratchColor);
    } else {
      // Authored color calibration: maintained turf carriers share the Lawn
      // carpet green. The prior kind-specific autumn hue read as dry khaki
      // even on irrigated residential greens and mismatched the terrain color.
      writeTurfCarpetColor(scratchColor, season);
      if (continuousNearTone) {
        // Near-carrier tonal patchiness and wear discoloration are owned outside
        // per-instance albedo. Quantizing those continuous spatial signals into
        // one color per square carrier made every 20-35 cm tile boundary read as
        // a crisp rectangular step at glancing angle. The near carpet represents
        // the living grass leaf surface: broad moisture, fiber, and clump tone
        // remain continuous in the world-space fragment shader, while traffic
        // wear appears as coherent thinning that exposes the already-worn
        // terrain color underneath. Only the wide mowing-pass response remains;
        // its 5.4 m lanes are intentional maintenance structure rather than
        // carrier-scale noise. Sparse static carriers retain the legacy color
        // model because they are outside this lane's proven ownership.
        // Continuous pass structure is evaluated in world space in the shader;
        // do not quantize it into one albedo step per 20-35 cm carrier. Keep a
        // very small legacy instance response only as cross-fade continuity for
        // sparse static carriers sharing this material.
        scratchColor.multiplyScalar(Math.max(0.9, 1 + entry.mowing * 0.012));
      } else {
        const wear = clamp01(entry.wear);
        const edge = clamp01(entry.edge);
        if (wear > 0) scratchColor.lerp(turfWornColor, Math.min(0.16, wear * 0.14));
        // Inferred maintenance-scale patchiness: coherent world-space noise at
        // roughly 8-12 m (seasonal moisture/mowing care patches) and 1.5-2.5 m
        // (clump-scale tone) so adjacent carriers co-vary instead of reading as
        // per-tile confetti. The Lawn is irrigated and closely maintained, so
        // its amplitude is compressed; ordinary grass keeps the full restrained
        // signal. Amplitudes are authored calibration, not measured albedo.
        const patchNoise = valueNoise2(entry.x * 0.085 + 3.1, entry.z * 0.085 - 6.8);
        const clumpNoise = valueNoise2(entry.x * 0.52 + 9.2, entry.z * 0.52 + 1.4);
        const patchCentered = patchNoise - 0.5;
        const clumpCentered = clumpNoise - 0.5;
        const maintenance = entry.kind === "lawn" ? 0.62 : 1;
        const tonalNoise = (patchCentered * 0.068 + clumpCentered * 0.044) * maintenance;
        const tonalCompression = (1 + entry.mowing * 0.042) * (1 - edge * 0.008) * (1 - wear * 0.015);
        scratchColor.multiplyScalar(Math.max(0.86, tonalCompression * (1 + tonalNoise)));
        // Seasonal moisture patchiness: in summer/autumn the same broad patches
        // lean very slightly toward the dry turf palette on ordinary grass. The
        // effect stays below the wear response so maintained greens do not read
        // as scorched, and winter already carries a uniform dormant cast.
        if (entry.kind !== "lawn" && (season === "summer" || season === "autumn")) {
          const dryAmount = Math.max(0, patchCentered) * (season === "autumn" ? 0.09 : 0.06) * (1 - wear * 0.5);
          if (dryAmount > 0.004) scratchColor.lerp(turfWornColor, dryAmount);
        }
      }
    }
    mesh.setColorAt(i, scratchColor);
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}

function sampleCoverCenters(outline: readonly Vec2[], count: number, seed: number): Vec2[] {
  if (count <= 0) return [];
  const pool = samplePolygonUniform(outline, Math.max(count * 4, count + 8), seed);
  if (pool.length <= count) return pool;
  const rng = mulberry32(seed ^ 0x62f1a9d3);
  const selected: Vec2[] = [];
  for (const point of pool) {
    const distance = ringDistance(point[0], point[1], outline);
    const edgeAffinity = 1 - Math.min(1, Math.max(0, (distance - 4.5) / 13.5));
    const keepProbability = 0.24 + edgeAffinity * 0.76;
    if (rng() < keepProbability) selected.push(point);
    if (selected.length >= count) return selected;
  }
  for (const point of pool) {
    if (selected.length >= count) break;
    if (!selected.includes(point)) selected.push(point);
  }
  return selected;
}

function heightForKind(kind: TurfKind, random: number): number {
  if (kind === "lawn") return 0.018 + random * 0.017;
  if (kind === "sports") return 0.028 + random * 0.027;
  return 0.032 + random * 0.038;
}

type LawnPanelLayout = NonNullable<ReturnType<typeof findLawnPanelLayout>>;

function lawnPanelIndex(layout: LawnPanelLayout, t: number): number {
  let index = 0;
  while (index < layout.breaks.length && t > layout.breaks[index]!) index += 1;
  return index;
}

function lawnMowingTone(layout: LawnPanelLayout | null, x: number, z: number): number {
  if (!layout) return 0;
  const c = axisCoords(layout.axis, x, z);
  const panel = lawnPanelIndex(layout, c.t);
  const laneWidth = 5.4;
  const lane = (c.l - layout.minL) / laneWidth + (panel % 2) * 0.5;
  const laneIndex = Math.floor(lane);
  const phase = lane - laneIndex;
  const centerWeight = smoothstep(0.04, 0.2, phase) * (1 - smoothstep(0.8, 0.96, phase));
  const lightPass = ((laneIndex % 2) + 2) % 2 === 0;
  return (lightPass ? 1 : -0.78) * centerWeight;
}

interface CoverMowingParams {
  axisX: number;
  axisZ: number;
  strength: number;
  coordinateOffset: number;
  bandWidth: number;
}

const INACTIVE_MOWING_PARAMS: CoverMowingParams = {
  axisX: 0,
  axisZ: 0,
  strength: 0,
  coordinateOffset: 0,
  bandWidth: 0,
};

function coverMowingParams(
  kind: TurfKind,
  placement: ReturnType<GroundDetailLookup["samplePlacement"]>,
  lawnLayout: LawnPanelLayout | null,
  x: number,
  z: number,
): CoverMowingParams {
  if (kind === "lawn" && lawnLayout) {
    // The shader standardizes lateral coordinates as dot(p, (-axisZ, axisX)).
    // Encoding the negative Lawn travel axis makes that vector exactly the
    // positive axisCoords(l) direction, preserving the terrain/panel lane phase
    // while keeping the signed travel direction internally consistent.
    const axisX = -lawnLayout.axis.dx;
    const axisZ = -lawnLayout.axis.dz;
    const acrossX = -axisZ;
    const acrossZ = axisX;
    const c = axisCoords(lawnLayout.axis, x, z);
    const panel = lawnPanelIndex(lawnLayout, c.t);
    const bandWidth = 5.4;
    const originLateral = lawnLayout.axis.ox * acrossX + lawnLayout.axis.oz * acrossZ;
    return {
      axisX,
      axisZ,
      strength: 0.042,
      coordinateOffset: (-originLateral - lawnLayout.minL) / bandWidth + (panel % 2) * 0.5,
      bandWidth,
    };
  }
  if (placement.mowingStrength <= 0 || placement.mowingBandWidth <= 0) return INACTIVE_MOWING_PARAMS;
  return {
    axisX: placement.mowingAxisX,
    axisZ: placement.mowingAxisZ,
    strength: placement.mowingStrength,
    coordinateOffset: placement.mowingCoordinateOffset,
    bandWidth: placement.mowingBandWidth,
  };
}

function plantablePlacement(placement: ReturnType<GroundDetailLookup["samplePlacement"]>): boolean {
  return placement.regionKind !== null && !placement.hardscape && placement.corridor <= 0;
}

function collectGrassEntries(
  world: WorldSnapshot,
  detail: GroundDetailLookup,
  lawnAreaId: string | null,
  axis: LawnAxis | null,
  lawnLayout: LawnPanelLayout | null,
): CoverEntry[] {
  const candidates = world.areas
    .filter((area) => (area.kind === "grass" || area.kind === "sports") && area.outline.length >= 3)
    .map((area) => {
      let cx = 0;
      let cz = 0;
      for (const p of area.outline) {
        cx += p[0];
        cz += p[1];
      }
      cx /= area.outline.length;
      cz /= area.outline.length;
      return { area, cx, cz, size: polygonArea(area.outline) };
    })
    .filter((entry) => entry.size > 12 && isCoreGrassPosition(axis, entry.cx, entry.cz))
    .sort((a, b) => b.size - a.size);
  const totalSize = candidates.reduce((sum, entry) => sum + entry.size, 0);
  if (totalSize <= 0) return [];
  const entries: CoverEntry[] = [];
  for (const candidate of candidates) {
    const count = Math.max(2, Math.floor((candidate.size / totalSize) * STATIC_TURF_TARGET));
    const simplified = simplifyRing(candidate.area.outline, 0.75);
    const centerCount = Math.max(1, Math.ceil(count / 6));
    const centers = sampleCoverCenters(simplified, centerCount, hashString(candidate.area.id));
    const rng = mulberry32(hashString(candidate.area.id) ^ 0x9e3779b9);
    for (const center of centers) {
      const patch = valueNoise2(center[0] * 0.045 + 1.7, center[1] * 0.045 - 4.2);
      const clumpCount = Math.min(count, 2 + Math.floor(rng() * 3 + patch * 4));
      const clumpRadius = 0.65 + rng() * 1.65;
      for (let i = 0; i < clumpCount; i += 1) {
        const angle = rng() * Math.PI * 2;
        const radius = clumpRadius * Math.sqrt(rng());
        const x = center[0] + Math.cos(angle) * radius;
        const z = center[1] + Math.sin(angle) * radius;
        if (!pointInPolygon(x, z, simplified)) continue;
        const placement = detail.samplePlacement(x, z);
        if (!plantablePlacement(placement)) continue;
        const kind = turfKindFor(placement.regionKind, placement.regionId, lawnAreaId);
        if (!kind) continue;
        const seed = Math.floor(rng() * 0xffffffff);
        const local = mulberry32(seed);
        const mowingParams = coverMowingParams(kind, placement, lawnLayout, x, z);
        entries.push({
          x,
          z,
          seed,
          scaleXZ: (kind === "lawn" ? 0.3 : 0.27) + local() * 0.04,
          scaleY: heightForKind(kind, local()),
          yaw: 0,
          kind,
          edge: placement.edge,
          wear: placement.wear,
          mowing: kind === "lawn" ? lawnMowingTone(lawnLayout, x, z) : 0,
          mowingAxisX: mowingParams.axisX,
          mowingAxisZ: mowingParams.axisZ,
          mowingStrength: mowingParams.strength,
          mowingCoordinateOffset: mowingParams.coordinateOffset,
          mowingBandWidth: mowingParams.bandWidth,
          ringScale: 1,
        });
        if (entries.length >= STATIC_TURF_TARGET) return entries;
      }
    }
  }
  return entries;
}

export interface NearTurfGenerationOptions {
  centerX: number;
  centerZ: number;
  quality: QualityLevel;
  detail: GroundDetailLookup;
  lawnAreaId?: string | null;
  axis?: LawnAxis | null;
  lawnLayout?: LawnPanelLayout | null;
}

export function generateNearTurfEntries(options: NearTurfGenerationOptions): CoverEntry[] {
  const config = NEAR_TURF_QUALITY_CONFIG[options.quality];
  const cellX = Math.floor(options.centerX / NEAR_TURF_CELL_SIZE) * NEAR_TURF_CELL_SIZE + NEAR_TURF_CELL_SIZE / 2;
  const cellZ = Math.floor(options.centerZ / NEAR_TURF_CELL_SIZE) * NEAR_TURF_CELL_SIZE + NEAR_TURF_CELL_SIZE / 2;
  const candidateEntries: CoverEntry[] = [];
  const wearPenalties: number[] = [];
  const removalScores: number[] = [];
  const minX = Math.floor((cellX - config.radius) / config.spacing);
  const maxX = Math.ceil((cellX + config.radius) / config.spacing);
  const minZ = Math.floor((cellZ - config.radius) / config.spacing);
  const maxZ = Math.ceil((cellZ + config.radius) / config.spacing);
  let legacyWearRemovals = 0;
  for (let ix = minX; ix <= maxX; ix += 1) {
    for (let iz = minZ; iz <= maxZ; iz += 1) {
      const x = (ix + 0.5) * config.spacing;
      const z = (iz + 0.5) * config.spacing;
      const distance = Math.hypot(x - cellX, z - cellZ);
      if (distance > config.radius) continue;
      const placement = options.detail.samplePlacement(x, z);
      if (!plantablePlacement(placement)) continue;
      const kind = turfKindFor(placement.regionKind, placement.regionId, options.lawnAreaId ?? null);
      if (!kind) continue;
      const seed = Math.floor(gridRandom(ix, iz, 91) * 0xffffffff) >>> 0;
      const rng = mulberry32(seed);
      const selectNoise = rng();
      const heightNoise = rng();
      const wearPenalty = placement.wear * (kind === "lawn" ? 0.18 : 0.3);
      if (wearPenalty > 0 && selectNoise > clamp01(1 - wearPenalty)) legacyWearRemovals += 1;
      let wearSusceptibility = 0;
      if (wearPenalty > 0) {
        // Traffic susceptibility is a continuous rotated field: nearby turf
        // shares root moisture, soil compaction, and trampling pressure instead
        // of failing independently every 20-35 cm. The square carrier lattice
        // is only a sampling substrate here; the two finite noise octaves are rotated away
        // from it and have no repeated tile or global stripe direction.
        const wearNoiseX = x * 0.8660254 - z * 0.5;
        const wearNoiseZ = x * 0.5 + z * 0.8660254;
        const broadSusceptibility = valueNoise2(wearNoiseX * 0.72 + 4.7, wearNoiseZ * 0.72 - 8.1);
        const closeSusceptibility = valueNoise2(wearNoiseX * 1.9 - 2.2, wearNoiseZ * 1.9 + 5.6);
        wearSusceptibility = broadSusceptibility * 0.85 + closeSusceptibility * 0.15;
      }
      const mowingParams = coverMowingParams(kind, placement, options.lawnLayout ?? null, x, z);
      candidateEntries.push({
        x,
        z,
        seed,
        scaleXZ: config.spacing,
        scaleY: heightForKind(kind, heightNoise),
        yaw: 0,
        kind,
        edge: placement.edge,
        wear: placement.wear,
        mowing: kind === "lawn" ? lawnMowingTone(options.lawnLayout ?? null, x, z) : 0,
        mowingAxisX: mowingParams.axisX,
        mowingAxisZ: mowingParams.axisZ,
        mowingStrength: mowingParams.strength,
        mowingCoordinateOffset: mowingParams.coordinateOffset,
        mowingBandWidth: mowingParams.bandWidth,
        ringScale: 1 - smoothstep(config.radius * 0.9, config.radius, distance) * 0.12,
      });
      wearPenalties.push(wearPenalty);
      removalScores.push(wearSusceptibility + wearPenalty);
    }
  }

  // Preserve the exact legacy density realization while changing only where
  // wear thinning happens. The old independent selectNoise pass determines how
  // many carriers would have been culled in this generation cell; the same
  // number of most susceptible worn candidates is then culled contiguously. This
  // is not a coverage reduction: pristine turf is untouched, total entry count
  // and triangles remain exactly at the legacy budget realization, and worn
  // edge turf opens as coherent trampled/gap runs instead of isolated square
  // holes that read as an axis-aligned checkerboard.
  const wearCandidateIndexes: number[] = [];
  for (let i = 0; i < candidateEntries.length; i += 1) {
    if (wearPenalties[i]! > 0) wearCandidateIndexes.push(i);
  }
  wearCandidateIndexes.sort((a, b) => (removalScores[b]! - removalScores[a]!)
    || (candidateEntries[a]!.seed - candidateEntries[b]!.seed));
  const removedIndexes = new Set<number>();
  for (let i = 0; i < Math.min(legacyWearRemovals, wearCandidateIndexes.length); i += 1) {
    removedIndexes.add(wearCandidateIndexes[i]!);
  }
  const entries: CoverEntry[] = [];
  for (let i = 0; i < candidateEntries.length; i += 1) {
    if (!removedIndexes.has(i)) entries.push(candidateEntries[i]!);
  }
  if (entries.length > config.budget) {
    entries.sort((a, b) => a.seed - b.seed);
    entries.length = config.budget;
  }
  return entries;
}

function fillInstances(
  mesh: THREE.InstancedMesh,
  entries: readonly CoverEntry[],
  y: number,
  terrain?: TerrainSampler,
  liftJitter = 0,
  detail?: GroundDetailLookup,
): void {
  const cornerHeights = mesh.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute | undefined;
  const cornerNormalX = mesh.geometry.getAttribute("uvaTurfCornerNormalX") as THREE.InstancedBufferAttribute | undefined;
  const cornerNormalY = mesh.geometry.getAttribute("uvaTurfCornerNormalY") as THREE.InstancedBufferAttribute | undefined;
  const cornerNormalZ = mesh.geometry.getAttribute("uvaTurfCornerNormalZ") as THREE.InstancedBufferAttribute | undefined;
  const cornerWearAttribute = mesh.geometry.getAttribute("uvaTurfCornerWear") as THREE.InstancedBufferAttribute | undefined;
  const mowingParamsAttribute = mesh.geometry.getAttribute("uvaTurfMowingParams") as THREE.InstancedBufferAttribute | undefined;
  const cornerSignX = [-1, 1, 1, -1];
  const cornerSignZ = [-1, -1, 1, 1];
  interface TerrainCornerSample {
    height: number;
    normalX: number;
    normalY: number;
    normalZ: number;
  }
  // Near-grid carriers share most corners. Caching those world positions keeps
  // exact conformance and smooth-corner lighting at approximately the same CPU
  // sample count as G1's per-center tangent evaluation. The numeric key is a
  // half-millimetre quantization of campus-scale coordinates, not a visual or
  // terrain measurement.
  const terrainCornerCache = terrain ? new Map<number, TerrainCornerSample>() : null;
  const sampleTerrainCorner = (x: number, z: number): TerrainCornerSample => {
    const key = Math.round((x + 2048) * 2048) * 16777216 + Math.round((z + 2048) * 2048);
    const cached = terrainCornerCache?.get(key);
    if (cached) return cached;
    const height = terrain?.sampleHeight(x, z) ?? 0;
    let normalX = 0;
    let normalY = 1;
    let normalZ = 0;
    if (terrain) {
      // Geometry height uses exact corner samples below. Normals are a lighting
      // signal rather than a second surface, so a half-cell central difference
      // smooths the piecewise-linear heightfield without reintroducing G1's
      // tile-constant angular quilt. instanceMatrix inverse-transpose handling
      // is preserved when the object-space horizontal components are written.
      const span = Math.max(terrain.cellSizeAt(x, z) * 0.5, 0.35);
      const dhdx = (terrain.sampleHeight(x + span, z) - terrain.sampleHeight(x - span, z)) / (span * 2);
      const dhdz = (terrain.sampleHeight(x, z + span) - terrain.sampleHeight(x, z - span)) / (span * 2);
      const invLength = 1 / Math.hypot(dhdx, 1, dhdz);
      normalX = -dhdx * invLength;
      normalY = invLength;
      normalZ = -dhdz * invLength;
    }
    const sample = { height, normalX, normalY, normalZ };
    terrainCornerCache?.set(key, sample);
    return sample;
  };
  // Wear uses the same shared-corner cache strategy as terrain conformance.
  // Because adjacent near carriers sample identical world corners, bilinear
  // interpolation is continuous across the carpet instead of becoming one
  // stepped wear color per square carrier.
  const wearCornerCache = detail ? new Map<number, number>() : null;
  const sampleWearCorner = (x: number, z: number, fallback: number): number => {
    if (!detail) return fallback;
    const key = Math.round((x + 2048) * 2048) * 16777216 + Math.round((z + 2048) * 2048);
    const cached = wearCornerCache?.get(key);
    if (cached !== undefined) return cached;
    const wear = detail.samplePlacement(x, z).wear;
    wearCornerCache?.set(key, wear);
    return wear;
  };
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const widthScale = entry.scaleXZ * entry.ringScale;
    const halfWidth = widthScale / 2;
    const centerGround = terrain?.sampleHeight(entry.x, entry.z) ?? 0;
    const liftNoise = liftJitter > 0 ? mulberry32(entry.seed ^ 0x62f1a9d3)() * liftJitter : 0;
    scratchQuat.identity();
    scratchPos.set(entry.x, centerGround + y + liftNoise, entry.z);
    scratchScale.set(widthScale, 1, widthScale);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    mesh.setMatrixAt(i, scratchMatrix);
    const heights: [number, number, number, number] = [0, 0, 0, 0];
    const objectNormalX: [number, number, number, number] = [0, 0, 0, 0];
    const objectNormalY: [number, number, number, number] = [1, 1, 1, 1];
    const objectNormalZ: [number, number, number, number] = [0, 0, 0, 0];
    const cornerWear: [number, number, number, number] = [entry.wear, entry.wear, entry.wear, entry.wear];
    for (let corner = 0; corner < 4; corner += 1) {
      const cornerX = entry.x + cornerSignX[corner]! * halfWidth;
      const cornerZ = entry.z + cornerSignZ[corner]! * halfWidth;
      cornerWear[corner] = sampleWearCorner(cornerX, cornerZ, entry.wear);
      if (terrain) {
        const sample = sampleTerrainCorner(cornerX, cornerZ);
        // Exact shared corner heights make abutting carriers continuous on the
        // same triangulated terrain sampler used by rendering and collision.
        // The remaining two-triangle carrier fold is sub-blade scale at the
        // 20-35 cm walking-surface cell size and is hidden by smooth corner
        // normals; broad tangent planes are not used because they decouple from
        // the piecewise-linear measured terrain and cause the visible poke-
        // through quilt at glancing angles.
        heights[corner] = sample.height - centerGround;
        // instanceMatrix scales X/Z but not Y. Scaling the horizontal object
        // normal by width is exactly canceled by the inverse-transpose instance
        // transform, leaving the world normal on the terrain tangent plane.
        objectNormalX[corner] = sample.normalX * widthScale;
        objectNormalY[corner] = sample.normalY;
        objectNormalZ[corner] = sample.normalZ * widthScale;
      }
    }
    if (cornerHeights) cornerHeights.setXYZW(i, heights[0], heights[1], heights[2], heights[3]);
    if (cornerWearAttribute) cornerWearAttribute.setXYZW(i, cornerWear[0], cornerWear[1], cornerWear[2], cornerWear[3]);
    if (mowingParamsAttribute) {
      // xy carries the signed unit mowing axis scaled by its calibrated strength;
      // zw carry the continuous lane coordinate offset and physical pass width.
      mowingParamsAttribute.setXYZW(
        i,
        entry.mowingAxisX * entry.mowingStrength,
        entry.mowingAxisZ * entry.mowingStrength,
        entry.mowingCoordinateOffset,
        entry.mowingBandWidth,
      );
    }
    if (cornerNormalX && cornerNormalY && cornerNormalZ) {
      cornerNormalX.setXYZW(i, objectNormalX[0], objectNormalX[1], objectNormalX[2], objectNormalX[3]);
      cornerNormalY.setXYZW(i, objectNormalY[0], objectNormalY[1], objectNormalY[2], objectNormalY[3]);
      cornerNormalZ.setXYZW(i, objectNormalZ[0], objectNormalZ[1], objectNormalZ[2], objectNormalZ[3]);
    }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (cornerHeights) cornerHeights.needsUpdate = true;
  if (cornerNormalX) cornerNormalX.needsUpdate = true;
  if (cornerNormalY) cornerNormalY.needsUpdate = true;
  if (cornerNormalZ) cornerNormalZ.needsUpdate = true;
  if (cornerWearAttribute) cornerWearAttribute.needsUpdate = true;
  if (mowingParamsAttribute) mowingParamsAttribute.needsUpdate = true;
}

function prepareEntries(entries: CoverEntry[]): CoverEntry[] {
  return entries.sort((a, b) => a.seed - b.seed);
}

function measureEntries(entries: readonly CoverEntry[]): { x: number; z: number; radius: number } | null {
  if (entries.length === 0) return null;
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const entry of entries) {
    minX = Math.min(minX, entry.x);
    maxX = Math.max(maxX, entry.x);
    minZ = Math.min(minZ, entry.z);
    maxZ = Math.max(maxZ, entry.z);
  }
  const x = (minX + maxX) / 2;
  const z = (minZ + maxZ) / 2;
  return { x, z, radius: Math.max(8, Math.hypot(maxX - x, maxZ - z)) };
}

function writeTurfCarpetColor(out: THREE.Color, season: Season): void {
  grassColor(season, 0.5, 0.5, "lawn", out);
}

function applyTurfDistanceFade(material: THREE.MeshLambertMaterial, carpetColor: { value: THREE.Color }): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.uniforms.uvaTurfCarpetColor = carpetColor;
    shader.uniforms.uvaTurfMicrotextureAtlas = { value: turfMicrotextureAtlasTexture() };
    shader.uniforms.uvaTurfMicrotextureAtlasActive = turfMicrotextureActiveUniform();
    shader.vertexShader = shader.vertexShader
      .replace(
        "#define LAMBERT",
        `#define LAMBERT
        attribute vec4 uvaTurfCornerHeights;
        attribute vec4 uvaTurfCornerNormalX;
        attribute vec4 uvaTurfCornerNormalY;
        attribute vec4 uvaTurfCornerNormalZ;
        attribute vec4 uvaTurfCornerWear;
        attribute vec4 uvaTurfMowingParams;
        varying vec4 vUvaTurfMowingParams;
        varying float vUvaTurfWear;`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        {
          float uvaTurfNormalX = mix(mix(uvaTurfCornerNormalX.x, uvaTurfCornerNormalX.y, uv.x), mix(uvaTurfCornerNormalX.w, uvaTurfCornerNormalX.z, uv.x), uv.y);
          float uvaTurfNormalY = mix(mix(uvaTurfCornerNormalY.x, uvaTurfCornerNormalY.y, uv.x), mix(uvaTurfCornerNormalY.w, uvaTurfCornerNormalY.z, uv.x), uv.y);
          float uvaTurfNormalZ = mix(mix(uvaTurfCornerNormalZ.x, uvaTurfCornerNormalZ.y, uv.x), mix(uvaTurfCornerNormalZ.w, uvaTurfCornerNormalZ.z, uv.x), uv.y);
          objectNormal = vec3(uvaTurfNormalX, uvaTurfNormalY, uvaTurfNormalZ);
        }`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        {
          float uvaTurfBack = mix(uvaTurfCornerHeights.x, uvaTurfCornerHeights.y, uv.x);
          float uvaTurfFront = mix(uvaTurfCornerHeights.w, uvaTurfCornerHeights.z, uv.x);
          transformed.y += mix(uvaTurfBack, uvaTurfFront, uv.y);
          vUvaTurfMowingParams = uvaTurfMowingParams;
          vUvaTurfWear = mix(mix(uvaTurfCornerWear.x, uvaTurfCornerWear.y, uv.x), mix(uvaTurfCornerWear.w, uvaTurfCornerWear.z, uv.x), uv.y);
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#define LAMBERT",
        `#define LAMBERT
        uniform vec3 uvaTurfCarpetColor;
        uniform sampler2D uvaTurfMicrotextureAtlas;
        uniform float uvaTurfMicrotextureAtlasActive;
        varying vec4 vUvaTurfMowingParams;
        varying float vUvaTurfWear;`,
      )
      .replace(
        "float uvaSurfaceMicroRelief = 0.0;",
        `float uvaTurfDistance = length(vUvaWorldPosition - cameraPosition);
        vec2 uvaTurfP = vUvaWorldPosition.xz;
        // Authored/inferred close-turf model: overlapping short blade clumps in
        // three independently offset lattices. Unlike value-noise-only grain or
        // global-direction stripes, every mark is finite-length and finite-width,
        // so it cannot collapse into contour worms, continuous corduroy, or
        // metre-scale angular tone polygons. The 21-37 mm cell lengths are
        // coarse blade/tuft-scale inferences, not measured individual-blade
        // dimensions.
        vec2 uvaTurfScreenDerivativeX = dFdx(uvaTurfP);
        vec2 uvaTurfScreenDerivativeY = dFdy(uvaTurfP);
        // Glancing turf is strongly anisotropic: the along-view footprint can
        // be centimetres while the across-view footprint is still millimetres.
        // Using only the maximum footprint therefore erases all close grazing
        // fiber even though real vertical grass remains visually textured in
        // the uncompressed axis. The geometric-mean footprint is the conservative
        // anisotropic-filter scale for the finest blades; coarser tuft layers
        // progressively trust the across-view axis because their finite random
        // cells carry no coherent direction that can turn residual compression
        // into corduroy.
        float uvaTurfPixelPitchX = length(uvaTurfScreenDerivativeX);
        float uvaTurfPixelPitchY = length(uvaTurfScreenDerivativeY);
        float uvaTurfPixelPitch = sqrt(max(uvaTurfPixelPitchX * uvaTurfPixelPitchY, 0.0000001));
        float uvaTurfAcrossPixelPitch = min(uvaTurfPixelPitchX, uvaTurfPixelPitchY);
        float uvaTurfFiberSigned = 0.0;
        float uvaTurfFiberCoverage = 0.0;
        // Mown blades are not aligned in one artificial global direction, but
        // neither are they perfectly independent salt-and-pepper: nearby leaf
        // tips share locally varying lay/swirl directions from growth and the
        // mower. A single low-frequency non-periodic flow field softly biases
        // every hierarchical layer while each cell retains its own variation.
        float uvaTurfLayNoise = uvaValueNoise(uvaTurfP * 1.45 + vec2(2.8, 7.4));
        float uvaTurfLayAngle = uvaTurfLayNoise * 6.2831853;
        vec2 uvaTurfLayDirection = vec2(cos(uvaTurfLayAngle), sin(uvaTurfLayAngle));
        // Living turf density is patchy rather than a uniform textured carpet:
        // root vigor, moisture, and mowing pressure vary over sub-metre to
        // metre scales. Keep the factor narrow so the Lawn remains maintained,
        // but let fiber coverage breathe instead of laying down identical
        // wormlike marks everywhere.
        float uvaTurfDensityNoise = uvaValueNoise(uvaTurfP * 0.85 + vec2(9.4, 3.6));
        float uvaTurfDensity = 0.72 + smoothstep(0.18, 0.86, uvaTurfDensityNoise) * 0.28;
        // Low-frequency irrigated-sward moisture/fertility ownership. These two
        // octave positions intentionally replace the prior metre-scale flat
        // tonal noise rather than adding cost: broad care patches now survive
        // into the walking/mid-distance field, while close photographic/fiber
        // carriers still own the fine scale. Coordinates are rotated away from
        // world axes and incommensurate so the smooth fields do not print a
        // rectangular lattice on the nearly planar Lawn.
        vec2 uvaTurfMacroUv = vec2(
          uvaTurfP.x * 0.891007 + uvaTurfP.y * 0.45399,
          -uvaTurfP.x * 0.45399 + uvaTurfP.y * 0.891007
        );
        float uvaTurfToneBroad = uvaValueNoise(uvaTurfMacroUv * 0.052 + vec2(6.2, 2.8));
        float uvaTurfToneClose = uvaValueNoise(uvaTurfMacroUv * 0.127 + vec2(2.4, 8.9));
        float uvaTurfDryBroad = uvaValueNoise(uvaTurfP * 0.041 + vec2(12.7, 4.4));
        float uvaTurfDryClose = uvaValueNoise(uvaTurfMacroUv * 0.093 + vec2(4.8, 11.6));
        float uvaTurfWearAmount = smoothstep(0.04, 0.82, clamp(vUvaTurfWear, 0.0, 1.0));
        float uvaTurfWearFiberHeight = 1.0 - uvaTurfWearAmount * 0.58;
        // Region-aware mowing ownership arrives per instance as a signed unit
        // axis scaled by strength plus a continuous world-space lane coordinate
        // offset/width. The fragment field itself is therefore continuous
        // across the instanced carrier grid. Pass positions are gently warped
        // by the same broad care field and each pass receives a bounded
        // deterministic vigor variation: real mowing lanes remain legible as
        // maintenance structure, but not as an exact periodic barcode overlay.
        float uvaTurfMowingCentered = 0.0;
        float uvaTurfMowingStrength = length(vUvaTurfMowingParams.xy);
        if (uvaTurfMowingStrength > 0.00001 && vUvaTurfMowingParams.w > 0.001) {
          vec2 uvaTurfMowingAxis = vUvaTurfMowingParams.xy / uvaTurfMowingStrength;
          vec2 uvaTurfMowingAcross = vec2(-uvaTurfMowingAxis.y, uvaTurfMowingAxis.x);
          float uvaTurfLaneRaw = dot(uvaTurfP, uvaTurfMowingAcross) / vUvaTurfMowingParams.w + vUvaTurfMowingParams.z;
          float uvaTurfLaneWarp = (uvaTurfDryBroad - 0.5) * 0.17 + (uvaTurfToneBroad - 0.5) * 0.07;
          float uvaTurfLane = uvaTurfLaneRaw + uvaTurfLaneWarp;
          float uvaTurfLaneIndex = floor(uvaTurfLane);
          float uvaTurfLanePhase = uvaTurfLane - uvaTurfLaneIndex;
          float uvaTurfLaneCenter = smoothstep(0.035, 0.24, uvaTurfLanePhase) * (1.0 - smoothstep(0.76, 0.965, uvaTurfLanePhase));
          float uvaTurfLaneSeed = uvaHash12(vec2(uvaTurfLaneIndex * 1.618034 + vUvaTurfMowingParams.z * 7.31, uvaTurfLaneIndex * 0.739 - vUvaTurfMowingParams.z * 3.17));
          float uvaTurfLaneVigor = 0.62 + uvaTurfLaneSeed * 0.58;
          float uvaTurfPassSign = mix(1.0, -0.82, step(0.5, mod(uvaTurfLaneIndex + 1024.0, 2.0)));
          vec2 uvaTurfViewXZ = cameraPosition.xz - vUvaWorldPosition.xz;
          float uvaTurfViewGroundDistance = max(length(uvaTurfViewXZ), 0.001);
          vec2 uvaTurfViewDirection = uvaTurfViewXZ / uvaTurfViewGroundDistance;
          float uvaTurfAxialView = abs(dot(uvaTurfViewDirection, uvaTurfMowingAxis));
          float uvaTurfGrazing = smoothstep(0.55, 0.9, uvaTurfViewGroundDistance / max(uvaTurfDistance, 0.001));
          float uvaTurfMowingDistanceGate = smoothstep(2.2, 7.0, uvaTurfDistance) * (1.0 - smoothstep(58.0, 115.0, uvaTurfDistance));
          float uvaTurfMowingAnisotropy = (0.22 + 0.78 * smoothstep(0.18, 0.72, uvaTurfAxialView)) * uvaTurfGrazing;
          float uvaTurfMowingCare = 0.78 + uvaTurfToneBroad * 0.44;
          uvaTurfMowingCentered = uvaTurfPassSign * uvaTurfLaneCenter * uvaTurfLaneVigor * uvaTurfMowingCare
            * uvaTurfMowingAnisotropy * uvaTurfMowingDistanceGate * uvaTurfMowingStrength * 0.82;
        }
        // Photographic Grass001 residual ownership follows the same measured
        // Lawn corridor as the terrain cascade. This is still material/color
        // ownership only: no grass instance geometry, density, orientation, or
        // placement changes. Two same-scale rotated/offset reads are blended by
        // nonrepeating low-frequency noise so the authored 1.4 m donor tile cannot
        // align as a rectangular repeat; hardware mips plus explicit footprint
        // bias provide the low-pass. The residual is zero-mean luminance/chroma,
        // never donor albedo.
        vec2 uvaTurfPhotoLawnRelative = vUvaWorldPosition.xz - vec2(-0.03877, 0.44485);
        vec2 uvaTurfPhotoLawnAxis = vec2(-0.391635, 0.920121);
        float uvaTurfPhotoLawnT = dot(uvaTurfPhotoLawnRelative, uvaTurfPhotoLawnAxis);
        float uvaTurfPhotoLawnL = dot(uvaTurfPhotoLawnRelative, vec2(uvaTurfPhotoLawnAxis.y, -uvaTurfPhotoLawnAxis.x));
        float uvaTurfPhotoLawnMask = smoothstep(22.0, 30.0, uvaTurfPhotoLawnT)
          * (1.0 - smoothstep(304.0, 312.0, uvaTurfPhotoLawnT))
          * (1.0 - smoothstep(43.0, 52.0, abs(uvaTurfPhotoLawnL)));
        float uvaTurfPhotoOwner = uvaTurfPhotoLawnMask * uvaTurfMicrotextureAtlasActive;
        float uvaTurfPhotoMicroMask = uvaTurfPhotoOwner
          * (1.0 - smoothstep(10.0, 28.0, uvaTurfDistance))
          * (1.0 - smoothstep(0.024, 0.07, uvaTurfPixelPitch));
        float uvaTurfPhotoMesoMask = uvaTurfPhotoOwner
          * (1.0 - smoothstep(18.0, 58.0, uvaTurfDistance))
          * (1.0 - smoothstep(0.05, 0.16, uvaTurfPixelPitch));
        float uvaTurfPhotoBroadMesoMask = uvaTurfPhotoOwner
          * (1.0 - smoothstep(24.0, 85.0, uvaTurfDistance))
          * (1.0 - smoothstep(0.08, 0.28, uvaTurfPixelPitch));
        float uvaTurfPhotoMask = max(max(uvaTurfPhotoMicroMask, uvaTurfPhotoMesoMask), uvaTurfPhotoBroadMesoMask);
        float uvaTurfPhotoMicroCentered = 0.0;
        float uvaTurfPhotoMesoCentered = 0.0;
        float uvaTurfPhotoBroadMesoCentered = 0.0;
        float uvaTurfPhotoChromaCentered = 0.0;
        if (uvaTurfPhotoMask > 0.0005) {
          vec2 uvaTurfPhotoP = uvaTurfP / 1.4;
          vec2 uvaTurfPhotoUvA = vec2(
            uvaTurfPhotoP.x * 0.920505 - uvaTurfPhotoP.y * 0.390731,
            uvaTurfPhotoP.x * 0.390731 + uvaTurfPhotoP.y * 0.920505
          ) + vec2(0.127, 0.713);
          vec2 uvaTurfPhotoUvB = vec2(
            uvaTurfPhotoP.x * 0.754710 + uvaTurfPhotoP.y * 0.656059,
            -uvaTurfPhotoP.x * 0.656059 + uvaTurfPhotoP.y * 0.754710
          ) + vec2(0.571, 0.191);
          // The two reads keep the donor's authored 1.4 m physical scale, but
          // their phase is translated by the already evaluated moisture/care
          // fields before sampling. This is a bounded low-frequency domain
          // shift (up to about 23 cm of ground position at the authored 1.4 m
          // tile scale), not rescaling, mirroring, lattice repetition, or another texture fetch: local blade/meso
          // feature sizes remain intact while identical donor motifs cannot
          // reappear in the same screen position every tile. The meso care
          // octave also modulates the A/B blend so neither rotated realization
          // owns multi-metre patches continuously.
          vec2 uvaTurfPhotoDomainWarp = vec2(
            (uvaTurfToneBroad - 0.5) * 0.19 + (uvaTurfDryClose - 0.5) * 0.07,
            (uvaTurfDryBroad - 0.5) * 0.19 + (uvaTurfToneClose - 0.5) * 0.07
          );
          uvaTurfPhotoUvA += uvaTurfPhotoDomainWarp;
          uvaTurfPhotoUvB += vec2(-uvaTurfPhotoDomainWarp.y, uvaTurfPhotoDomainWarp.x) * 0.73;
          float uvaTurfPhotoBlendLow = smoothstep(0.28, 0.72, uvaValueNoise(uvaTurfP * 0.073 + vec2(17.9, 4.6)));
          float uvaTurfPhotoBlend = clamp(uvaTurfPhotoBlendLow + (uvaTurfToneClose - 0.5) * 0.24, 0.0, 1.0);
          float uvaTurfPhotoLodBias = clamp(log2(max(uvaTurfPixelPitch / 0.002734375, 1.0)) * 0.08, 0.0, 0.55);
          vec4 uvaTurfPhotoSampleA = texture2D(uvaTurfMicrotextureAtlas, uvaTurfPhotoUvA, uvaTurfPhotoLodBias);
          vec4 uvaTurfPhotoSampleB = texture2D(uvaTurfMicrotextureAtlas, uvaTurfPhotoUvB, uvaTurfPhotoLodBias);
          vec4 uvaTurfPhotoSample = mix(uvaTurfPhotoSampleA, uvaTurfPhotoSampleB, uvaTurfPhotoBlend);
          uvaTurfPhotoMicroCentered = (uvaTurfPhotoSample.r * 2.0 - 1.0) * 0.55 * uvaTurfPhotoMicroMask;
          uvaTurfPhotoMesoCentered = (uvaTurfPhotoSample.g * 2.0 - 1.0) * 0.18 * uvaTurfPhotoMesoMask;
          // Keep donor broad-meso as a close/mid residual rather than letting
          // the repeated 1.4 m tile own large light patches. Continuous
          // nonrepeating moisture/fertility fields below carry most broad tone;
          // this reduced amplitude preserves the measured residual scale
          // without stamping the same donor quilt across the Lawn.
          uvaTurfPhotoBroadMesoCentered = (uvaTurfPhotoSample.b * 2.0 - 1.0) * 0.08 * uvaTurfPhotoBroadMesoMask;
          uvaTurfPhotoChromaCentered = (uvaTurfPhotoSample.a * 2.0 - 1.0) * 0.055 * uvaTurfPhotoMask;
        }
        // Where the photographic carrier is active, partially soften the older
        // hash/fill carrier rather than stacking noise on noise. The finite
        // blade, tone, dry, density, seasonal, and carpet cascades remain present.
        float uvaTurfPhotoSyntheticFiberShare = 1.0 - uvaTurfPhotoMicroMask * 0.3;
        float uvaTurfPhotoSyntheticFillShare = 1.0 - max(uvaTurfPhotoMicroMask, uvaTurfPhotoMesoMask) * 0.26;
        // Continuous millimetre-scale leaf-tip/occlusion filler. The finite
        // dash lattices intentionally leave gaps between individual blade
        // marks, but dense maintained turf never exposes a constant flat
        // baseline there: narrow shadowed interstices and intermittent lit
        // tips continue below the blade-carrier scale. This rotated 5.56 mm
        // value-noise octave is nonlinear and asymmetric so gaps may be deeper
        // than tips are bright, while the small recentering term keeps mean
        // palette drift bounded. It is statistical shading only: no texture,
        // geometry, material, draw call, or additional seasonal ownership.
        vec2 uvaTurfFillUv = vec2(
          uvaTurfP.x * 0.8660254 - uvaTurfP.y * 0.5,
          uvaTurfP.x * 0.5 + uvaTurfP.y * 0.8660254
        );
        float uvaTurfFillNoise = uvaValueNoise(uvaTurfFillUv * 180.0 + vec2(31.7, 9.2));
        float uvaTurfFillFade = (1.0 - smoothstep(0.0035, 0.0140, uvaTurfPixelPitch))
          * (1.0 - smoothstep(4.0, 11.0, uvaTurfDistance));
        float uvaTurfFillTips = smoothstep(0.50, 0.95, uvaTurfFillNoise);
        float uvaTurfFillGaps = 1.0 - smoothstep(0.05, 0.50, uvaTurfFillNoise);
        float uvaTurfFillCentered =
          (uvaTurfFillTips * 0.62 - uvaTurfFillGaps * 0.82 + 0.045) * uvaTurfFillFade * uvaTurfPhotoSyntheticFillShare;
        for (int uvaTurfLayer = 0; uvaTurfLayer < 3; uvaTurfLayer += 1) {
          vec2 uvaTurfSeedOffset = vec2(17.1, 3.7);
          float uvaTurfLayerWeight = 0.46;
          if (uvaTurfLayer == 1) {
            uvaTurfSeedOffset = vec2(5.9, 23.3);
            uvaTurfLayerWeight = 0.32;
          } else if (uvaTurfLayer == 2) {
            uvaTurfSeedOffset = vec2(29.7, 11.1);
            uvaTurfLayerWeight = 0.16;
          }
          // A square cell lattice only locates independent clumps. Each clump
          // receives its own deterministic orientation, so no global blade
          // direction exists to moire into corduroy at glancing angles.
          // Close mown turf resolves visually at centimetre scale, not at the
          // carrier size. Three decorrelated hierarchical 21-37 mm clump
          // lattices produce overlapping fine blade marks plus the slightly
          // larger tuft-scale breaks that remain legible at walking eye height.
          // Because each lattice is finite and independently jittered there is
          // still no repeatable tile or global corduroy direction.
          vec2 uvaTurfFiberGrid = uvaTurfP * (48.0 - float(uvaTurfLayer) * 10.5) + uvaTurfSeedOffset;
          vec2 uvaTurfFiberCell = floor(uvaTurfFiberGrid);
          // Square cells are only a deterministic spatial hash. Jittering the
          // clump center inside each cell removes the row/column interference
          // that otherwise minifies into diagonal crosshatch bands at glancing
          // angles. The reduced 0.34-cell amplitude still decorrelates rows
          // while keeping the denser clump distribution continuous instead of
          // punching holes between adjacent fine blades.
          vec2 uvaTurfCellJitter = vec2(
            uvaHash12(uvaTurfFiberCell * 1.927 + uvaTurfSeedOffset + vec2(3.1, 8.2)),
            uvaHash12(uvaTurfFiberCell * 2.531 + uvaTurfSeedOffset.yx + vec2(6.7, 1.9))
          ) - 0.5;
          vec2 uvaTurfFiberUv = fract(uvaTurfFiberGrid) - 0.5 - uvaTurfCellJitter * 0.34;
          // Fade each hierarchy at its own material scale, as a compact
          // procedural mip cascade. Fine blades disappear first under
          // minification while the coarsest tuft-scale layer survives long
          // enough to give eye-level turf structure; no layer is simply a
          // resized copy because each has independent cells/orientation.
          float uvaTurfLayerScale = 48.0 / (48.0 - float(uvaTurfLayer) * 10.5);
          float uvaTurfLayerPitch = mix(uvaTurfPixelPitch, uvaTurfAcrossPixelPitch, float(uvaTurfLayer) * 0.5);
          float uvaTurfLayerFade = 1.0 - smoothstep(0.004 * uvaTurfLayerScale, 0.018 * uvaTurfLayerScale, uvaTurfLayerPitch);
          float uvaTurfShapeSeed = uvaHash12(uvaTurfFiberCell + uvaTurfSeedOffset);
          float uvaTurfFormSeed = uvaHash12(uvaTurfFiberCell * 2.173 + uvaTurfSeedOffset.yx + vec2(13.4, 5.2));
          float uvaTurfToneSeed = uvaHash12(uvaTurfFiberCell * 1.618034 + uvaTurfSeedOffset.yx + vec2(4.2, 9.6));
          float uvaTurfAngle = uvaTurfShapeSeed * 6.2831853 + float(uvaTurfLayer) * 1.718;
          vec2 uvaTurfRandomDirection = vec2(cos(uvaTurfAngle), sin(uvaTurfAngle));
          // Blade direction is axial rather than signed: flip opposing random
          // directions before blending so the local lay bias cannot cancel to
          // a zero vector or create a preferred global stripe direction.
          vec2 uvaTurfAlignedDirection = dot(uvaTurfRandomDirection, uvaTurfLayDirection) < 0.0 ? -uvaTurfRandomDirection : uvaTurfRandomDirection;
          vec2 uvaTurfDirection = normalize(mix(uvaTurfAlignedDirection, uvaTurfLayDirection, 0.30) + vec2(0.00001, 0.0));
          vec2 uvaTurfAcross = vec2(-uvaTurfDirection.y, uvaTurfDirection.x);
          vec2 uvaTurfLocal = vec2(dot(uvaTurfFiberUv, uvaTurfDirection), dot(uvaTurfFiberUv, uvaTurfAcross));
          float uvaTurfBladeHalfLength = 0.28 + uvaTurfFormSeed * 0.14;
          // In a 21-37 mm clump cell this is roughly 3-11 mm across and
          // mostly 12-31 mm tip-to-tip: short mown leaf/tuft marks rather than
          // long planar worms. Most living turf blades are upright enough at
          // walking eye height that their horizontal footprint is compact;
          // only limited curvature/length variation implies laid leaf tips.
          float uvaTurfBladeWidth = 0.075 + uvaTurfShapeSeed * 0.07;
          float uvaTurfBladeCurve = (uvaTurfToneSeed - 0.5) * 0.1 * uvaTurfLocal.x * uvaTurfLocal.x;
          float uvaTurfBladeCore = clamp(1.0 - abs(uvaTurfLocal.y + uvaTurfBladeCurve) / max(uvaTurfBladeWidth, 0.001), 0.0, 1.0);
          float uvaTurfBladeEnd = clamp(1.0 - abs(uvaTurfLocal.x) / max(uvaTurfBladeHalfLength, 0.001), 0.0, 1.0);
          float uvaTurfBladeTaper = smoothstep(0.0, 0.34, uvaTurfBladeEnd);
          float uvaTurfBladeShape = smoothstep(0.04, 0.58, uvaTurfBladeCore) * uvaTurfBladeTaper;
          // Vertical grass is not uniformly lit: blades whose horizontal axis
          // is more sun-facing catch slightly more light than cross-sun/self-
          // shadowed blades. Keep most of the per-cell randomness, but add this
          // small physical orientation bias so the fibrous breakup reads as
          // living turf rather than uncorrelated light/dark confetti.
          float uvaTurfSunward = abs(dot(uvaTurfDirection, uvaSunAzimuth / max(length(uvaSunAzimuth), 0.001)));
          float uvaTurfBladeTone = (uvaTurfToneSeed - 0.5) * 0.68 + (uvaTurfSunward - 0.5) * 0.32;
          uvaTurfFiberSigned += uvaTurfBladeShape * uvaTurfBladeTone * uvaTurfLayerWeight * uvaTurfLayerFade * uvaTurfDensity;
          uvaTurfFiberCoverage = max(uvaTurfFiberCoverage, uvaTurfBladeShape * uvaTurfLayerWeight * uvaTurfLayerFade * uvaTurfDensity);
        }
        // The hierarchical layer fades above preserve close grazing texture
        // without letting the compressed axis dominate. Random per-cell
        // position and the locally varying lay direction prevent residual
        // transition grain from aligning into the moire/corduroy structure
        // seen in G1. The camera-distance fade overlaps the near-carrier
        // boundary deliberately: coarser surviving carrier grain hands off to
        // the terrain shader's clump/sward cascade instead of opening a flat
        // ring before the carpet color handoff completes.
        float uvaTurfDetailFade = 1.0 - smoothstep(5.0, 18.0, uvaTurfDistance);
        // Random blade-to-blade signed variation is deliberately subordinate
        // to cover/gap shading. Real mown turf reads primarily as shadowed
        // interstices plus intermittent sunlit leaf tips; making every blade
        // equally light or dark produces the uniform worm/coral noise rejected
        // in review.
        float uvaTurfFiberContrast = uvaTurfFiberSigned * 0.88 + (uvaTurfFiberCoverage - 0.18) * 0.68;
        float uvaTurfFiberCentered = clamp(uvaTurfFiberContrast, -0.68, 0.68) * uvaTurfDetailFade * uvaTurfPhotoSyntheticFiberShare * uvaTurfWearFiberHeight;
        float uvaTurfPhotoLuminance = uvaTurfPhotoMicroCentered * 0.55 + uvaTurfPhotoMesoCentered * 0.72 + uvaTurfPhotoBroadMesoCentered * 0.85;
        float uvaTurfPhotoGreenChroma = uvaTurfPhotoChromaCentered * 0.62;
        // Restrained broad tonal variation: low-frequency enough to read as
        // maintained turf rather than noise, and luminance-led so it does not
        // create dry yellow blotches on the Lawn or residential greens. Unlike
        // the retired metre-scale tonal carrier, these broad/meso moisture
        // frequencies persist through the mid-distance ensemble view.
        float uvaTurfToneCentered =
          (uvaTurfToneBroad - 0.5) * (1.0 - smoothstep(34.0, 95.0, uvaTurfDistance)) * 0.68 +
          (uvaTurfToneClose - 0.5) * (1.0 - smoothstep(9.0, 30.0, uvaTurfDistance)) * 0.32;
        float uvaTurfDistanceFade = smoothstep(7.0, 22.0, uvaTurfDistance);
        // The calibrated carpet uniform is now the same mean carried by the
        // terrain tint, so distance agreement no longer needs to flatten half
        // of the continuous moisture/mowing/photo-residual signal into one
        // synthetic solid green. Keep a smaller mean-alignment mix only.
        diffuseColor.rgb = mix(diffuseColor.rgb, uvaTurfCarpetColor, uvaTurfDistanceFade * 0.34);
        // Broad olive/brown wear and moisture variation. This is deliberately
        // low-frequency and luminance/hue restrained: it should break the
        // neon-green carpet into living turf without becoming dry yellow
        // patchwork or erasing the measured green Lawn identity.
        float uvaTurfDryCentered = clamp(((uvaTurfDryBroad - 0.5) * 0.62 + (uvaTurfDryClose - 0.5) * 0.38) * 1.55, -0.18, 0.18) * (1.0 - smoothstep(42.0, 92.0, uvaTurfDistance));
        float uvaTurfSparseCentered = 0.81 - uvaTurfDensity;
        diffuseColor.rgb *= 1.0 + uvaTurfFiberCentered * 0.72 + uvaTurfFillCentered * 0.42 * (1.0 - uvaTurfWearAmount * 0.35) + uvaTurfToneCentered * 0.31 + uvaTurfDryCentered * 0.16 + uvaTurfMowingCentered - uvaTurfSparseCentered * 0.035 + uvaTurfPhotoLuminance;
        diffuseColor.r *= 1.08 + uvaTurfDryCentered * 0.22 + uvaTurfSparseCentered * 0.06;
        diffuseColor.g *= 0.948 - uvaTurfDryCentered * 0.06 - uvaTurfSparseCentered * 0.035;
        diffuseColor.b *= 0.91 - uvaTurfDryCentered * 0.3 - uvaTurfSparseCentered * 0.16;
        // Measured entrance/circulation influence is continuous across shared
        // carrier corners. Its visual signature is shorter/sparser fiber plus
        // restrained olive desaturation and value loss; it is deliberately not
        // a brown soil decal, silhouette, or hard graphic outline.
        float uvaTurfWearLuminance = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
        diffuseColor.rgb = mix(diffuseColor.rgb, vec3(uvaTurfWearLuminance), uvaTurfWearAmount * 0.12);
        diffuseColor.rgb *= 1.0 - uvaTurfWearAmount * 0.038;
        diffuseColor.r *= 1.0 + uvaTurfWearAmount * 0.018;
        diffuseColor.g *= 1.0 - uvaTurfWearAmount * 0.006;
        diffuseColor.b *= 1.0 - uvaTurfWearAmount * 0.048;
        // Mowing response is primarily luminance/anisotropy. Only a very small
        // warm/cool leaf-lay bias is needed; strong hue separation would read
        // as painted lanes rather than cut grass.
        diffuseColor.r *= 1.0 + uvaTurfMowingCentered * 0.16;
        diffuseColor.g *= 1.0 + uvaTurfMowingCentered * 0.055;
        diffuseColor.b *= 1.0 - uvaTurfMowingCentered * 0.1;
        // Living turf is never perfectly hue-flat at walking scale: brighter
        // fibre/patch marks lean slightly warm-yellow (more leaf surface lit
        // by the sun) while darker marks lean cool (shadowed soil-side
        // blades). Kept far below the dry-patch response so the Lawn still
        // reads as one maintained sward rather than patchwork.
        diffuseColor.r *= (1.0 + uvaTurfToneCentered * 0.03 + uvaTurfFiberCentered * 0.038) * (1.0 + uvaTurfFillCentered * 0.035);
        diffuseColor.b *= (1.0 - uvaTurfToneCentered * 0.034 - uvaTurfFiberCentered * 0.046) * (1.0 - uvaTurfFillCentered * 0.045);
        diffuseColor.r *= 1.0 - uvaTurfPhotoGreenChroma * 0.38;
        diffuseColor.g *= 1.0 + uvaTurfPhotoGreenChroma;
        diffuseColor.b *= 1.0 - uvaTurfPhotoGreenChroma * 0.48;
        diffuseColor.rgb += vec3(0.019, 0.034, 0.0016) * uvaTurfFiberCentered;
        float uvaSurfaceMicroRelief = clamp(uvaTurfFiberCentered * 0.115 + uvaTurfFillCentered * (1.0 - uvaTurfWearAmount * 0.35) * 0.08 + uvaTurfToneCentered * 0.012 + uvaTurfMowingCentered * 0.16 + uvaTurfPhotoMicroCentered * 0.085 + uvaTurfPhotoMesoCentered * 0.045 + uvaTurfPhotoBroadMesoCentered * 0.025, -0.08, 0.08);`,
      );
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-turf-distance-fade-v24-turfgrade1-macrostructure1`;
}

export interface GroundCoverOptions {
  groundDetail?: GroundDetailLookup | null;
}

export function buildGroundCover(world: WorldSnapshot, terrain?: TerrainSampler, options: GroundCoverOptions = {}): GroundCoverSystem {
  const group = new THREE.Group();
  group.name = "ground-cover";
  const disposables: { dispose(): void }[] = [];
  const detail = options.groundDetail ?? createGroundDetailLookup(world.areas, world.lines, world.points);
  const axis = lawnAxis(world);
  const lawnLayout = axis ? findLawnPanelLayout(world, axis) : null;
  const lawnAreaId = lawnLayout?.areaId ?? null;

  const grassEntries = prepareEntries(collectGrassEntries(world, detail, lawnAreaId, axis, lawnLayout));
  const leafEntries = prepareEntries(collectLeafLitterEntries(world, detail).map((entry) => ({
    ...entry,
    kind: "grass" as const,
    edge: 0,
    wear: 0,
    mowing: 0,
    mowingAxisX: 0,
    mowingAxisZ: 0,
    mowingStrength: 0,
    mowingCoordinateOffset: 0,
    mowingBandWidth: 0,
    ringScale: 1,
  })));
  const coverBounds = measureEntries([...grassEntries, ...leafEntries]);

  const staticTurfGeometry = buildTurfClumpGeometry(Math.max(1, grassEntries.length));
  const turfCarpetColor = { value: new THREE.Color() };
  writeTurfCarpetColor(turfCarpetColor.value, "summer");
  const turfMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.FrontSide });
  applyStylizedLighting(turfMaterial, "none");
  applyTurfDistanceFade(turfMaterial, turfCarpetColor);
  const grass = new THREE.InstancedMesh(staticTurfGeometry, turfMaterial, Math.max(1, grassEntries.length));
  grass.name = "grass-tufts";
  grass.count = grassEntries.length;
  grass.receiveShadow = true;
  grass.frustumCulled = false;
  fillInstances(grass, grassEntries, STATIC_TURF_SURFACE_LIFT, terrain, 0.0015, detail);
  writeInstanceColors(grass, grassEntries, "summer", false);
  group.add(grass);

  const nearCapacity = Math.max(...Object.values(NEAR_TURF_QUALITY_CONFIG).map((config) => config.budget));
  const nearTurfGeometry = buildTurfClumpGeometry(nearCapacity);
  for (const attributeName of ["uvaTurfCornerHeights", "uvaTurfCornerNormalX", "uvaTurfCornerNormalY", "uvaTurfCornerNormalZ", "uvaTurfCornerWear", "uvaTurfMowingParams"]) {
    (nearTurfGeometry.getAttribute(attributeName) as THREE.InstancedBufferAttribute).setUsage(THREE.DynamicDrawUsage);
  }
  const near = new THREE.InstancedMesh(nearTurfGeometry, turfMaterial, nearCapacity);
  near.name = "near-turf-clumps";
  near.count = 0;
  near.receiveShadow = true;
  near.frustumCulled = false;
  near.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(near);
  disposables.push(staticTurfGeometry, nearTurfGeometry, turfMaterial);

  const leafGeometry = buildLeafLitterGeometry();
  const leafMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  applyStylizedLighting(leafMaterial);
  const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, Math.max(1, leafEntries.length));
  leaves.name = "fallen-leaves";
  leaves.count = leafEntries.length;
  leaves.receiveShadow = true;
  fillLeafLitterInstances(leaves, leafEntries, terrain);
  writeInstanceColors(leaves, leafEntries, "summer", true);
  leaves.visible = false;
  group.add(leaves);
  disposables.push(leafGeometry, leafMaterial);

  let season: Season = "summer";
  let quality: QualityLevel = "high";
  let inRange = true;
  let viewX: number | null = null;
  let viewZ: number | null = null;
  let generationCellX: number | null = null;
  let generationCellZ: number | null = null;
  let nearEntries: CoverEntry[] = [];
  const stats: GroundCoverStats = {
    nearRegenerations: 0,
    nearEntries: 0,
    staticEntries: grassEntries.length,
  };

  const scaledCount = (count: number) => (count === 0 ? 0 : Math.max(1, Math.floor(count * QUALITY_PROFILES[quality].groundCoverDensity)));
  const applyCounts = () => {
    grass.count = scaledCount(grassEntries.length);
    leaves.count = season === "autumn" ? scaledCount(leafEntries.length) : Math.floor(scaledCount(leafEntries.length) * 0.38);
  };
  const applyRange = () => {
    if (!coverBounds || viewX === null || viewZ === null) {
      group.visible = inRange;
      return;
    }
    const limit = QUALITY_PROFILES[quality].groundCoverDistance;
    const d = Math.max(0, Math.hypot(coverBounds.x - viewX, coverBounds.z - viewZ) - coverBounds.radius);
    inRange = inRange ? d < limit + COVER_DISTANCE_HYSTERESIS : d < limit - COVER_DISTANCE_HYSTERESIS;
    group.visible = inRange;
  };
  const regenerateNear = () => {
    if (viewX === null || viewZ === null) return;
    nearEntries = generateNearTurfEntries({
      centerX: viewX,
      centerZ: viewZ,
      quality,
      detail,
      lawnAreaId,
      axis,
      lawnLayout,
    });
    fillInstances(near, nearEntries, TURF_SURFACE_LIFT, terrain, 0, detail);
    writeInstanceColors(near, nearEntries, season, false, true);
    if (near.instanceColor) near.instanceColor.setUsage(THREE.DynamicDrawUsage);
    near.count = nearEntries.length;
    stats.nearEntries = nearEntries.length;
    stats.nearRegenerations += 1;
  };
  const updateNearCell = (force = false) => {
    if (viewX === null || viewZ === null) return;
    const cellX = Math.floor(viewX / NEAR_TURF_CELL_SIZE);
    const cellZ = Math.floor(viewZ / NEAR_TURF_CELL_SIZE);
    if (!force && cellX === generationCellX && cellZ === generationCellZ) return;
    generationCellX = cellX;
    generationCellZ = cellZ;
    regenerateNear();
  };

  return {
    group,
    stats,
    updateView(x: number, z: number) {
      viewX = x;
      viewZ = z;
      applyRange();
      updateNearCell();
    },
    setQuality(next: QualityLevel) {
      if (quality === next) return;
      quality = next;
      applyCounts();
      applyRange();
      updateNearCell(true);
    },
    setSeason(next: Season) {
      if (season === next) return;
      season = next;
      writeTurfCarpetColor(turfCarpetColor.value, season);
      writeInstanceColors(grass, grassEntries, next, false);
      writeInstanceColors(near, nearEntries, next, false, true);
      writeInstanceColors(leaves, leafEntries, next, true);
      leaves.visible = next === "autumn" || next === "winter";
      applyCounts();
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
