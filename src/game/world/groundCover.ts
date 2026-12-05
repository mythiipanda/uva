import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import type { Vec2, WorldSnapshot } from "@/types/world";
import type { TerrainSampler } from "./terrain-sampler";
import { AUTUMN_FOLIAGE } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { QUALITY_PROFILES } from "../render/quality";
import { hashString, mulberry32, pointInPolygon, ringDistance, simplifyRing, valueNoise2 } from "./geo";
import { axisCoords, axisYaw, lawnAxis, type LawnAxis } from "./lawn";
import { polygonArea, samplePolygonUniform } from "./scatter";
import { findLawnPanelLayout } from "./terrain";
import { createGroundDetailLookup, type GroundDetailLookup } from "./ground-detail";
import { treePlacement } from "./tree-evidence";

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
  ringScale: number;
}

export const STATIC_TURF_TARGET = 900;
export const TURF_CLUMP_TRIANGLE_COUNT = 8;
export const NEAR_TURF_CELL_SIZE = 2;
export const NEAR_TURF_QUALITY_CONFIG: Record<QualityLevel, { radius: number; spacing: number; budget: number }> = {
  low: { radius: 16, spacing: 1.15, budget: 650 },
  medium: { radius: 20, spacing: 1.1, budget: 1050 },
  high: { radius: 24, spacing: 1.05, budget: 1650 },
};

const LEAF_TARGET = 720;
const TURF_SURFACE_LIFT = 0.052;
const COVER_DISTANCE_HYSTERESIS = 64;

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();
const scratchColor = new THREE.Color();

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

export function buildTurfClumpGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (let blade = 0; blade < TURF_CLUMP_TRIANGLE_COUNT; blade += 1) {
    const angle = blade * 2.399963229728653 + (blade % 2 === 0 ? -0.08 : 0.13);
    const rootRadius = 0.012 + (blade % 4) * 0.018;
    const baseX = Math.cos(angle) * rootRadius;
    const baseZ = Math.sin(angle) * rootRadius;
    const leanAngle = angle + Math.sin(blade * 2.17) * 0.58;
    const dx = Math.cos(leanAngle);
    const dz = Math.sin(leanAngle);
    const px = -dz;
    const pz = dx;
    const halfWidth = 0.011 + (blade % 3) * 0.0035;
    const height = 0.78 + ((blade * 37) % 11) * 0.018;
    const lean = 0.075 + ((blade * 19) % 7) * 0.018;
    const tipX = baseX + dx * lean;
    const tipZ = baseZ + dz * lean;
    positions.push(
      baseX - px * halfWidth, 0, baseZ - pz * halfWidth,
      baseX + px * halfWidth, 0, baseZ + pz * halfWidth,
      tipX, height, tipZ,
    );
    colors.push(
      0.42, 0.54, 0.34,
      0.46, 0.58, 0.36,
      1.04, 1.12, 0.82,
    );
  }
  let maxHeight = 0;
  for (let i = 1; i < positions.length; i += 3) maxHeight = Math.max(maxHeight, positions[i]!);
  if (maxHeight > 0) {
    for (let i = 1; i < positions.length; i += 3) positions[i] = positions[i]! / maxHeight;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function buildLeafGeometry(): THREE.BufferGeometry {
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute(
    "position",
    new THREE.Float32BufferAttribute(
      [
        0, 0, -0.105,
        0.075, 0.012, 0,
        0, 0.004, 0.12,
        0, 0, -0.105,
        0, 0.004, 0.12,
        -0.075, 0.01, 0,
      ],
      3,
    ),
  );
  geometry.computeVertexNormals();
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
  if (season === "spring") out.setHSL(0.238 + a * 0.038, 0.4 + b * 0.1, 0.255 + a * 0.07);
  else if (season === "summer") out.setHSL(0.265 + a * 0.032, 0.36 + b * 0.1, 0.225 + a * 0.065);
  else if (season === "autumn") {
    if (kind === "lawn") out.setHSL(0.198 + a * 0.024, 0.28 + b * 0.075, 0.245 + a * 0.052);
    else out.setHSL(0.172 + a * 0.034 - b * 0.018, 0.27 + b * 0.1, 0.24 + a * 0.06);
  } else if (kind === "lawn") out.setHSL(0.15 + a * 0.024, 0.17 + b * 0.055, 0.215 + a * 0.045);
  else out.setHSL(0.105 + a * 0.03, 0.15 + b * 0.06, 0.21 + a * 0.055);
}

function leafColor(season: Season, a: number, b: number, out: THREE.Color): void {
  if (season === "winter") {
    out.setHex(0x594330);
    out.offsetHSL((b - 0.5) * 0.012, (a - 0.5) * 0.05, (a - 0.5) * 0.04);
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
  out.offsetHSL((b - 0.5) * 0.018, (a - 0.5) * 0.08, (b - 0.5) * 0.05);
}

function writeInstanceColors(mesh: THREE.InstancedMesh, entries: readonly CoverEntry[], season: Season, leaf: boolean): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    const rng = mulberry32(entry.seed);
    const a = rng();
    const b = rng();
    if (leaf) leafColor(season, a, b, scratchColor);
    else grassColor(season, a, b, entry.kind, scratchColor);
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
  if (kind === "lawn") return 0.07 + random * 0.09;
  if (kind === "sports") return 0.14 + random * 0.13;
  return 0.12 + random * 0.16;
}

function plantablePlacement(placement: ReturnType<GroundDetailLookup["samplePlacement"]>): boolean {
  return placement.regionKind !== null && !placement.hardscape && placement.corridor <= 0;
}

function collectGrassEntries(world: WorldSnapshot, detail: GroundDetailLookup, lawnAreaId: string | null, axis: LawnAxis | null): CoverEntry[] {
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
          scaleXZ: (kind === "lawn" ? 0.92 : 1.0) + local() * (kind === "lawn" ? 0.32 : 0.44),
          scaleY: heightForKind(kind, local()),
          yaw: kind === "lawn" && axis ? axisYaw(axis) + (local() - 0.5) * 0.36 : local() * Math.PI * 2,
          kind,
          edge: placement.edge,
          ringScale: 1,
        });
        if (entries.length >= STATIC_TURF_TARGET) return entries;
      }
    }
  }
  return entries;
}

function collectLeafEntries(world: WorldSnapshot): CoverEntry[] {
  const axis = lawnAxis(world);
  const entries: CoverEntry[] = [];
  for (const tree of world.points) {
    if (tree.kind !== "tree") continue;
    const placement = treePlacement(tree);
    if (!isCoreGrassPosition(axis, placement.x, placement.z)) continue;
    const rng = mulberry32(hashString(tree.id) ^ 0x51ab34f1);
    const drops = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < drops; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 0.45 + Math.pow(rng(), 0.72) * 4.4;
      entries.push({
        x: placement.x + Math.cos(angle) * radius,
        z: placement.z + Math.sin(angle) * radius,
        seed: Math.floor(rng() * 0xffffffff),
        scaleXZ: 0.7 + rng() * 0.85,
        scaleY: 0.7 + rng() * 0.85,
        yaw: rng() * Math.PI * 2,
        kind: "grass",
        edge: 0,
        ringScale: 1,
      });
      if (entries.length >= LEAF_TARGET) return entries;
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
      const jx = gridRandom(ix, iz, 11);
      const jz = gridRandom(ix, iz, 23);
      const x = (ix + 0.18 + jx * 0.64) * config.spacing;
      const z = (iz + 0.18 + jz * 0.64) * config.spacing;
      const distance = Math.hypot(x - cellX, z - cellZ);
      if (distance > config.radius) continue;
      const placement = options.detail.samplePlacement(x, z);
      if (!plantablePlacement(placement)) continue;
      const kind = turfKindFor(placement.regionKind, placement.regionId, options.lawnAreaId ?? null);
      if (!kind) continue;
      const seed = (Math.imul(ix, 73856093) ^ Math.imul(iz, 19349663) ^ 0x4f1bbcdd) >>> 0;
      const rng = mulberry32(seed);
      const selectNoise = rng();
      const clumpNoise = valueNoise2(x * 0.19 + 4.8, z * 0.19 - 2.1);
      const baseKeep = kind === "lawn" ? 0.94 : kind === "sports" ? 0.88 : 0.84;
      const edgeBoost = placement.edge * (kind === "lawn" ? 0.05 : 0.12);
      const clumpAdjustment = kind === "lawn" ? (clumpNoise - 0.5) * 0.035 : (clumpNoise - 0.5) * 0.14;
      const wearPenalty = placement.wear * (kind === "lawn" ? 0.3 : 0.42);
      if (selectNoise > clamp01(baseKeep + edgeBoost + clumpAdjustment - wearPenalty)) continue;
      const scaleNoise = rng();
      const heightNoise = rng();
      const yawNoise = rng();
      const yaw = kind === "lawn" && options.axis
        ? axisYaw(options.axis) + (yawNoise - 0.5) * 0.3
        : yawNoise * Math.PI * 2;
      entries.push({
        x,
        z,
        seed,
        scaleXZ: (kind === "lawn" ? 0.9 : 1.0) + scaleNoise * (kind === "lawn" ? 0.34 : 0.48),
        scaleY: heightForKind(kind, heightNoise),
        yaw,
        kind,
        edge: placement.edge,
        ringScale: 1 - smoothstep(config.radius * 0.76, config.radius, distance) * 0.78,
      });
    }
  }
  if (entries.length > config.budget) {
    entries.sort((a, b) => a.seed - b.seed);
    entries.length = config.budget;
  }
  return entries;
}

function fillInstances(mesh: THREE.InstancedMesh, entries: readonly CoverEntry[], y: number, terrain?: TerrainSampler): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    scratchEuler.set(0, entry.yaw, 0);
    scratchQuat.setFromEuler(scratchEuler);
    scratchPos.set(entry.x, y + (terrain?.sampleHeight(entry.x, entry.z) ?? 0), entry.z);
    const widthScale = entry.scaleXZ * entry.ringScale;
    scratchScale.set(widthScale, entry.scaleY * entry.ringScale, widthScale);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    mesh.setMatrixAt(i, scratchMatrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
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

  const grassEntries = prepareEntries(collectGrassEntries(world, detail, lawnAreaId, axis));
  const leafEntries = prepareEntries(collectLeafEntries(world));
  const coverBounds = measureEntries([...grassEntries, ...leafEntries]);

  const turfGeometry = buildTurfClumpGeometry();
  const turfMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x101a08, emissiveIntensity: 0.13 });
  applyStylizedLighting(turfMaterial);
  const grass = new THREE.InstancedMesh(turfGeometry, turfMaterial, Math.max(1, grassEntries.length));
  grass.name = "grass-tufts";
  grass.count = grassEntries.length;
  grass.receiveShadow = true;
  grass.frustumCulled = false;
  fillInstances(grass, grassEntries, TURF_SURFACE_LIFT, terrain);
  writeInstanceColors(grass, grassEntries, "summer", false);
  group.add(grass);

  const nearCapacity = Math.max(...Object.values(NEAR_TURF_QUALITY_CONFIG).map((config) => config.budget));
  const near = new THREE.InstancedMesh(turfGeometry, turfMaterial, nearCapacity);
  near.name = "near-turf-clumps";
  near.count = 0;
  near.receiveShadow = true;
  near.frustumCulled = false;
  near.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  group.add(near);
  disposables.push(turfGeometry, turfMaterial);

  const leafGeometry = buildLeafGeometry();
  const leafMaterial = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  applyStylizedLighting(leafMaterial);
  const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, Math.max(1, leafEntries.length));
  leaves.name = "fallen-leaves";
  leaves.count = leafEntries.length;
  leaves.receiveShadow = true;
  fillInstances(leaves, leafEntries, 0.105, terrain);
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
