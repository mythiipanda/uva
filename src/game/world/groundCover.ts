import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import type { Vec2, WorldSnapshot } from "@/types/world";
import type { TerrainSampler } from "./terrain-sampler";
import { GRASS, GRASS_DARK, GRASS_DRY } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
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

const TURF_SURFACE_LIFT = 0.0095;
const STATIC_TURF_SURFACE_LIFT = 0.0065;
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
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uvaTurfCornerHeights", cornerHeights);
  geometry.setAttribute("uvaTurfCornerNormalX", cornerNormalX);
  geometry.setAttribute("uvaTurfCornerNormalY", cornerNormalY);
  geometry.setAttribute("uvaTurfCornerNormalZ", cornerNormalZ);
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
    out.setHex(GRASS);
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

function writeInstanceColors(mesh: THREE.InstancedMesh, entries: readonly CoverEntry[], season: Season, leaf: boolean): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const rng = mulberry32(entry.seed);
    const a = rng();
    const b = rng();
    if (leaf) {
      leafLitterColor(season, a, b, scratchColor);
    } else {
      grassColor(season, 0.5, 0.5, entry.kind, scratchColor);
      const wear = clamp01(entry.wear);
      const edge = clamp01(entry.edge);
      if (wear > 0) scratchColor.lerp(turfWornColor, Math.min(0.16, wear * 0.14));
      const tonalCompression = (1 + entry.mowing * 0.042) * (1 - edge * 0.008) * (1 - wear * 0.015);
      scratchColor.multiplyScalar(Math.max(0.9, tonalCompression));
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
  const entries: CoverEntry[] = [];
  const minX = Math.floor((cellX - config.radius) / config.spacing);
  const maxX = Math.ceil((cellX + config.radius) / config.spacing);
  const minZ = Math.floor((cellZ - config.radius) / config.spacing);
  const maxZ = Math.ceil((cellZ + config.radius) / config.spacing);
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
      const wearPenalty = placement.wear * (kind === "lawn" ? 0.18 : 0.3);
      if (selectNoise > clamp01(1 - wearPenalty)) continue;
      const radialKeep = 1 - smoothstep(config.radius * 0.86, config.radius * 0.985, distance) * 0.78;
      if (rng() > radialKeep) continue;
      const heightNoise = rng();
      entries.push({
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
        ringScale: 1 - smoothstep(config.radius * 0.9, config.radius, distance) * 0.12,
      });
    }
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
): void {
  const cornerHeights = mesh.geometry.getAttribute("uvaTurfCornerHeights") as THREE.InstancedBufferAttribute | undefined;
  const cornerNormalX = mesh.geometry.getAttribute("uvaTurfCornerNormalX") as THREE.InstancedBufferAttribute | undefined;
  const cornerNormalY = mesh.geometry.getAttribute("uvaTurfCornerNormalY") as THREE.InstancedBufferAttribute | undefined;
  const cornerNormalZ = mesh.geometry.getAttribute("uvaTurfCornerNormalZ") as THREE.InstancedBufferAttribute | undefined;
  const cornerSignX = [-1, 1, 1, -1];
  const cornerSignZ = [-1, -1, 1, 1];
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
    let dhdx = 0;
    let dhdz = 0;
    if (terrain) {
      const span = Math.max(terrain.cellSizeAt(entry.x, entry.z), 0.001);
      dhdx = (terrain.sampleHeight(entry.x + span, entry.z) - terrain.sampleHeight(entry.x - span, entry.z)) / (span * 2);
      dhdz = (terrain.sampleHeight(entry.x, entry.z + span) - terrain.sampleHeight(entry.x, entry.z - span)) / (span * 2);
    }
    for (let corner = 0; corner < 4; corner += 1) {
      // Use the local tangent plane rather than four independently sampled
      // corner heights. Exact corner sampling makes each carrier fold along its
      // triangulation diagonal on nonlinear terrain, which is the angular paper
      // quilt visible at walking eye height. The tangent plane remains
      // terrain-conforming within the small carrier while preserving a planar
      // mown surface; finer grass texture is continuous shader detail instead.
      heights[corner] = dhdx * cornerSignX[corner]! * halfWidth + dhdz * cornerSignZ[corner]! * halfWidth;
    }
    if (cornerHeights) cornerHeights.setXYZW(i, heights[0], heights[1], heights[2], heights[3]);
    if (cornerNormalX && cornerNormalY && cornerNormalZ) {
      const objectNormalX: [number, number, number, number] = [0, 0, 0, 0];
      const objectNormalY: [number, number, number, number] = [1, 1, 1, 1];
      const objectNormalZ: [number, number, number, number] = [0, 0, 0, 0];
      if (terrain) {
        const invLength = 1 / Math.hypot(dhdx, 1, dhdz);
        const normalX = -dhdx * widthScale * invLength;
        const normalY = invLength;
        const normalZ = -dhdz * widthScale * invLength;
        for (let corner = 0; corner < 4; corner += 1) {
          // instanceMatrix scales X/Z but not Y. Scaling the horizontal object
          // normal by width is exactly canceled by the inverse-transpose instance
          // transform, leaving the world normal on the terrain tangent plane.
          objectNormalX[corner] = normalX;
          objectNormalY[corner] = normalY;
          objectNormalZ[corner] = normalZ;
        }
      }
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
    shader.vertexShader = shader.vertexShader
      .replace(
        "#define LAMBERT",
        `#define LAMBERT
        attribute vec4 uvaTurfCornerHeights;
        attribute vec4 uvaTurfCornerNormalX;
        attribute vec4 uvaTurfCornerNormalY;
        attribute vec4 uvaTurfCornerNormalZ;`,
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
        }`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#define LAMBERT",
        `#define LAMBERT
        uniform vec3 uvaTurfCarpetColor;`,
      )
      .replace(
        "float uvaSurfaceMicroRelief = 0.0;",
        `float uvaTurfDistance = length(vUvaWorldPosition - cameraPosition);
        vec2 uvaTurfP = vUvaWorldPosition.xz;
        float uvaTurfFine = uvaValueNoise(uvaTurfP * 17.0 + vec2(3.7, 8.1));
        float uvaTurfFiberNoise = uvaValueNoise(uvaTurfP * 33.0 + vec2(9.4, 1.6));
        float uvaTurfMiddle = uvaValueNoise(uvaTurfP * 4.6 + vec2(6.2, 2.8));
        vec2 uvaTurfFiberDirection = vec2(-0.391635, 0.920121);
        float uvaTurfFiberPhaseA = dot(uvaTurfP, uvaTurfFiberDirection) * 31.0 + uvaTurfFiberNoise * 7.4;
        float uvaTurfFiberPhaseB = dot(uvaTurfP, vec2(-uvaTurfFiberDirection.y, uvaTurfFiberDirection.x)) * 23.0 + uvaTurfFiberNoise * 5.1;
        float uvaTurfFiberA = smoothstep(0.2, 0.92, 1.0 - abs(fract(uvaTurfFiberPhaseA) * 2.0 - 1.0));
        float uvaTurfFiberB = smoothstep(0.28, 0.94, 1.0 - abs(fract(uvaTurfFiberPhaseB) * 2.0 - 1.0));
        float uvaTurfFiber = uvaTurfFiberA * 0.68 + uvaTurfFiberB * 0.1;
        float uvaTurfGrain = uvaTurfFine * 0.42 + uvaTurfFiber * 0.58;
        float uvaTurfPixelPitch = length(vec2(fwidth(uvaTurfP.x), fwidth(uvaTurfP.y)));
        float uvaTurfFineFade = 1.0 - smoothstep(0.012, 0.045, uvaTurfPixelPitch);
        float uvaTurfDetailFade = (1.0 - smoothstep(5.5, 16.0, uvaTurfDistance)) * uvaTurfFineFade;
        float uvaTurfGrainCentered = (uvaTurfGrain - 0.5) * uvaTurfDetailFade;
        float uvaTurfMiddleCentered = (uvaTurfMiddle - 0.5) * (1.0 - smoothstep(8.0, 24.0, uvaTurfDistance));
        float uvaTurfDistanceFade = smoothstep(5.5, 16.0, uvaTurfDistance);
        diffuseColor.rgb = mix(diffuseColor.rgb, uvaTurfCarpetColor, uvaTurfDistanceFade * 0.78);
        diffuseColor.rgb *= 1.0 + uvaTurfGrainCentered * 0.11 + uvaTurfMiddleCentered * 0.02;
        diffuseColor.rgb += vec3(0.009, 0.014, 0.001) * uvaTurfGrainCentered;
        float uvaSurfaceMicroRelief = clamp(uvaTurfGrainCentered * 0.15 + uvaTurfMiddleCentered * 0.018, -0.08, 0.08);`,
      );
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-turf-distance-fade-v3`;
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
  fillInstances(grass, grassEntries, STATIC_TURF_SURFACE_LIFT, terrain, 0.0015);
  writeInstanceColors(grass, grassEntries, "summer", false);
  group.add(grass);

  const nearCapacity = Math.max(...Object.values(NEAR_TURF_QUALITY_CONFIG).map((config) => config.budget));
  const nearTurfGeometry = buildTurfClumpGeometry(nearCapacity);
  for (const attributeName of ["uvaTurfCornerHeights", "uvaTurfCornerNormalX", "uvaTurfCornerNormalY", "uvaTurfCornerNormalZ"]) {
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
    fillInstances(near, nearEntries, TURF_SURFACE_LIFT, terrain);
    writeInstanceColors(near, nearEntries, season, false);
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
      writeInstanceColors(near, nearEntries, next, false);
      writeInstanceColors(leaves, leafEntries, next, true);
      leaves.visible = next === "autumn" || next === "winter";
      applyCounts();
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
