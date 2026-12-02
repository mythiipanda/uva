import * as THREE from "three";
import type { Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";
import { applyStylizedLighting } from "../render/materials";
import { hashString, mulberry32, simplifyRing } from "./geo";
import { axisCoords, lawnAxis } from "./lawn";
import { polygonArea, samplePolygonUniform } from "./scatter";

export interface GroundCoverSystem {
  group: THREE.Group;
  setSeason(season: Season): void;
  dispose(): void;
}

const TUFT_TARGET = 1450;
const LEAF_TARGET = 1050;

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
  for (let blade = 0; blade < 3; blade += 1) {
    const angle = (blade / 3) * Math.PI + 0.22;
    const dx = Math.cos(angle);
    const dz = Math.sin(angle);
    const px = -dz;
    const pz = dx;
    const width = 0.055 + blade * 0.012;
    const height = 0.34 + blade * 0.07;
    const lean = 0.06 + blade * 0.025;
    const baseX = dx * blade * 0.025;
    const baseZ = dz * blade * 0.025;
    positions.push(
      baseX - px * width, 0, baseZ - pz * width,
      baseX + px * width, 0, baseZ + pz * width,
      baseX + dx * lean, height, baseZ + dz * lean,
    );
    colors.push(0.52, 0.62, 0.42, 0.55, 0.66, 0.43, 1.0, 1.04, 0.78);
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
  if (season === "spring") out.setHSL(0.25 + a * 0.055, 0.46 + b * 0.16, 0.32 + a * 0.12);
  else if (season === "summer") out.setHSL(0.285 + a * 0.045, 0.42 + b * 0.17, 0.28 + a * 0.1);
  else if (season === "autumn") out.setHSL(0.16 + a * 0.065, 0.34 + b * 0.18, 0.3 + a * 0.11);
  else out.setHSL(0.11 + a * 0.035, 0.17 + b * 0.08, 0.29 + a * 0.08);
}

function leafColor(season: Season, a: number, b: number, out: THREE.Color): void {
  if (season === "winter") out.setHSL(0.065 + a * 0.025, 0.28 + b * 0.12, 0.19 + a * 0.08);
  else if (a < 0.16) out.setHSL(0.97 + b * 0.025, 0.52 + a * 0.8, 0.3 + b * 0.12);
  else if (a < 0.62) out.setHSL(0.055 + b * 0.035, 0.66 + a * 0.2, 0.35 + b * 0.13);
  else out.setHSL(0.12 + b * 0.035, 0.6 + a * 0.18, 0.38 + b * 0.12);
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
    const samples = samplePolygonUniform(simplified, count, hashString(candidate.area.id));
    const rng = mulberry32(hashString(candidate.area.id) ^ 0x9e3779b9);
    for (const sample of samples) {
      entries.push({
        x: sample[0],
        z: sample[1],
        seed: Math.floor(rng() * 0xffffffff),
        scale: 0.72 + rng() * 0.88,
        yaw: rng() * Math.PI * 2,
      });
      if (entries.length >= TUFT_TARGET) return entries;
    }
  }
  return entries;
}

function collectLeafEntries(world: WorldSnapshot): CoverEntry[] {
  const axis = lawnAxis(world);
  const entries: CoverEntry[] = [];
  for (const tree of world.points) {
    if (tree.kind !== "tree" || !isCoreGrassPosition(axis, tree.position[0], tree.position[1])) continue;
    const rng = mulberry32(hashString(tree.id) ^ 0x51ab34f1);
    const drops = 1 + Math.floor(rng() * 3);
    for (let i = 0; i < drops; i += 1) {
      const angle = rng() * Math.PI * 2;
      const radius = 0.35 + rng() * 2.5;
      entries.push({
        x: tree.position[0] + Math.cos(angle) * radius,
        z: tree.position[1] + Math.sin(angle) * radius,
        seed: Math.floor(rng() * 0xffffffff),
        scale: 0.7 + rng() * 0.85,
        yaw: rng() * Math.PI * 2,
      });
      if (entries.length >= LEAF_TARGET) return entries;
    }
  }
  return entries;
}

function fillInstances(mesh: THREE.InstancedMesh, entries: CoverEntry[], y: number): void {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!;
    scratchEuler.set(0, entry.yaw, 0);
    scratchQuat.setFromEuler(scratchEuler);
    scratchPos.set(entry.x, y, entry.z);
    scratchScale.set(entry.scale, entry.scale, entry.scale);
    scratchMatrix.compose(scratchPos, scratchQuat, scratchScale);
    mesh.setMatrixAt(i, scratchMatrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
}

export function buildGroundCover(world: WorldSnapshot): GroundCoverSystem {
  const group = new THREE.Group();
  group.name = "ground-cover";
  const disposables: { dispose(): void }[] = [];

  const grassEntries = collectGrassEntries(world);
  const leafEntries = collectLeafEntries(world);

  const grassGeometry = buildTuftGeometry();
  const grassMaterial = new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide });
  applyStylizedLighting(grassMaterial);
  const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, Math.max(1, grassEntries.length));
  grass.name = "grass-tufts";
  grass.count = grassEntries.length;
  grass.receiveShadow = true;
  fillInstances(grass, grassEntries, 0.025);
  group.add(grass);
  disposables.push(grassGeometry, grassMaterial);

  const leafGeometry = buildLeafGeometry();
  const leafMaterial = new THREE.MeshLambertMaterial({ side: THREE.DoubleSide });
  applyStylizedLighting(leafMaterial);
  const leaves = new THREE.InstancedMesh(leafGeometry, leafMaterial, Math.max(1, leafEntries.length));
  leaves.name = "fallen-leaves";
  leaves.count = leafEntries.length;
  leaves.receiveShadow = true;
  fillInstances(leaves, leafEntries, 0.105);
  group.add(leaves);
  disposables.push(leafGeometry, leafMaterial);

  let season: Season | null = null;
  return {
    group,
    setSeason(next: Season) {
      if (season === next) return;
      season = next;
      writeInstanceColors(grass, grassEntries, next, false);
      writeInstanceColors(leaves, leafEntries, next, true);
      leaves.visible = next === "autumn" || next === "winter";
      leaves.count = next === "autumn" ? leafEntries.length : Math.floor(leafEntries.length * 0.38);
    },
    dispose() {
      for (const item of disposables) item.dispose();
    },
  };
}
