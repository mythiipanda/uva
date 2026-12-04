import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import type { Vec2, WorldSnapshot } from "@/types/world";
import type { TerrainSampler } from "./terrain-sampler";
import { AUTUMN_FOLIAGE } from "../materials/palette";
import { applyStylizedLighting } from "../render/materials";
import { QUALITY_PROFILES } from "../render/quality";
import { hashString, mulberry32, pointInPolygon, ringDistance, simplifyRing, valueNoise2 } from "./geo";
import { axisCoords, lawnAxis } from "./lawn";
import { polygonArea, samplePolygonUniform } from "./scatter";
import { treePlacement } from "./tree-evidence";

export interface GroundCoverSystem {
  group: THREE.Group;
  updateView(x: number, z: number): void;
  setQuality(quality: QualityLevel): void;
  setSeason(season: Season): void;
  dispose(): void;
}

const TUFT_TARGET = 1850;
const LEAF_TARGET = 720;
const COVER_DISTANCE_HYSTERESIS = 64;

const scratchMatrix = new THREE.Matrix4();
const scratchPos = new THREE.Vector3();
const scratchQuat = new THREE.Quaternion();
const scratchScale = new THREE.Vector3();
const scratchEuler = new THREE.Euler();
const scratchColor = new THREE.Color();

interface CoverEntry {
  x: number;
  z: number;
  seed: number;
  scale: number;
  yaw: number;
}

function buildTuftGeometry(): THREE.BufferGeometry {
  const positions: number[] = [];
  const colors: number[] = [];
  for (let blade = 0; blade < 6; blade += 1) {
    const angle = (blade / 6) * Math.PI * 1.65 + 0.18;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const px = -dz;
    const pz = dx;
    const width = 0.105 + blade * 0.012;
    const height = 0.34 + blade * 0.045;
    const lean = 0.055 + blade * 0.02;
    const baseX = dx * blade * 0.022;
    const baseZ = dz * blade * 0.022;
    const tipWidth = width * 0.2;
    const tipX = baseX + dx * lean;
    const tipZ = baseZ + dz * lean;
    positions.push(
      baseX - px * width, 0, baseZ - pz * width,
      baseX + px * width, 0, baseZ + pz * width,
      tipX + px * tipWidth, height, tipZ + pz * tipWidth,
      baseX - px * width, 0, baseZ - pz * width,
      tipX + px * tipWidth, height, tipZ + pz * tipWidth,
      tipX - px * tipWidth, height, tipZ - pz * tipWidth,
    );
    colors.push(
      0.52, 0.62, 0.42,
      0.56, 0.67, 0.44,
      0.96, 1.04, 0.76,
      0.52, 0.62, 0.42,
      0.96, 1.04, 0.76,
      1.0, 1.08, 0.8,
    );
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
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

function grassColor(season: Season, a: number, b: number, out: THREE.Color): void {
  if (season === "spring") out.setHSL(0.245 + a * 0.045, 0.42 + b * 0.12, 0.27 + a * 0.08);
  else if (season === "summer") out.setHSL(0.275 + a * 0.04, 0.38 + b * 0.12, 0.235 + a * 0.08);
  else if (season === "autumn") out.setHSL(0.115 + a * 0.035, 0.25 + b * 0.08, 0.28 + a * 0.06);
  else out.setHSL(0.095 + a * 0.03, 0.16 + b * 0.06, 0.22 + a * 0.06);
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

function writeInstanceColors(mesh: THREE.InstancedMesh, entries: CoverEntry[], season: Season, leaf: boolean): void {
  for (let i = 0; i < entries.length; i += 1) {
    const rng = mulberry32(entries[i]!.seed);
    const a = rng();
    const b = rng();
    if (leaf) leafColor(season, a, b, scratchColor);
    else grassColor(season, a, b, scratchColor);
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

function collectGrassEntries(world: WorldSnapshot): CoverEntry[] {
  const axis = lawnAxis(world);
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
    const count = Math.max(3, Math.floor((candidate.size / totalSize) * TUFT_TARGET));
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
        entries.push({
          x,
          z,
          seed: Math.floor(rng() * 0xffffffff),
          scale: 0.48 + rng() * 0.5,
          yaw: rng() * Math.PI * 2,
        });
        if (entries.length >= TUFT_TARGET) return entries;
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
        scale: 0.7 + rng() * 0.85,
        yaw: rng() * Math.PI * 2,
      });
      if (entries.length >= LEAF_TARGET) return entries;
    }
  }
  return entries;
}

function fillInstances(mesh: THREE.InstancedMesh, entries: CoverEntry[], y: number, terrain?: TerrainSampler): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    scratchEuler.set(0, entry.yaw, 0);
    scratchQuat.setFromEuler(scratchEuler);
    scratchPos.set(entry.x, y + (terrain?.sampleHeight(entry.x, entry.z) ?? 0), entry.z);
    scratchScale.set(entry.scale, entry.scale, entry.scale);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    mesh.setMatrixAt(i, scratchMatrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

function prepareEntries(entries: CoverEntry[]): CoverEntry[] {
  return entries.sort((a, b) => a.seed - b.seed);
}

function measureEntries(entries: CoverEntry[]): { x: number; z: number; radius: number } | null {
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

export function buildGroundCover(world: WorldSnapshot, terrain?: TerrainSampler): GroundCoverSystem {
  const group = new THREE.Group();
  group.name = "ground-cover";
  const disposables: { dispose(): void }[] = [];

  const grassEntries = prepareEntries(collectGrassEntries(world));
  const leafEntries = prepareEntries(collectLeafEntries(world));
  const coverBounds = measureEntries([...grassEntries, ...leafEntries]);

  const grassGeometry = buildTuftGeometry();
  const grassMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: 0x101a08, emissiveIntensity: 0.22 });
  applyStylizedLighting(grassMaterial);
  const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, Math.max(1, grassEntries.length));
  grass.name = "grass-tufts";
  grass.count = grassEntries.length;
  grass.receiveShadow = true;
  fillInstances(grass, grassEntries, 0.025, terrain);
  group.add(grass);
  disposables.push(grassGeometry, grassMaterial);

  const leafGeometry = buildLeafGeometry();
  const leafMaterial = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  applyStylizedLighting(leafMaterial);
  const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, Math.max(1, leafEntries.length));
  leaves.name = "fallen-leaves";
  leaves.count = leafEntries.length;
  leaves.receiveShadow = true;
  fillInstances(leaves, leafEntries, 0.105, terrain);
  group.add(leaves);
  disposables.push(leafGeometry, leafMaterial);

  let season: Season | null = null;
  let quality: QualityLevel = "high";
  let inRange = true;
  let viewX: number | null = null;
  let viewZ: number | null = null;
  const scaledCount = (count: number) => (count === 0 ? 0 : Math.max(1, Math.floor(count * QUALITY_PROFILES[quality].groundCoverDensity)));
  const applyCounts = () => {
    grass.count = scaledCount(grassEntries.length);
    if (season) leaves.count = season === "autumn" ? scaledCount(leafEntries.length) : Math.floor(scaledCount(leafEntries.length) * 0.38);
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
  return {
    group,
    updateView(x: number, z: number) {
      viewX = x;
      viewZ = z;
      applyRange();
    },
    setQuality(next: QualityLevel) {
      if (quality === next) return;
      quality = next;
      applyCounts();
      applyRange();
    },
    setSeason(next: Season) {
      if (season === next) return;
      season = next;
      writeInstanceColors(grass, grassEntries, next, false);
      writeInstanceColors(leaves, leafEntries, next, true);
      leaves.visible = next === "autumn" || next === "winter";
      applyCounts();
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
