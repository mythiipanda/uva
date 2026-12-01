import * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  GLASS,
  STONE,
  UVA_BLUE,
  UVA_ORANGE,
} from "../materials/palette";
import type { WorldMaterials } from "../render/materials";
import { polygonCentroid } from "./geo";
import { buildGeometry, createSink, mergeStaticGeometries } from "../render/merge";
import { pushHipRoof } from "./extrude";
import { pushWallStrip } from "./ribbons";
import { mulberry32, hashString } from "./geo";

export interface LandmarkKit {
  brick: THREE.MeshLambertMaterial;
  brickDark: THREE.MeshLambertMaterial;
  white: THREE.MeshLambertMaterial;
  stone: THREE.MeshLambertMaterial;
  bronze: THREE.MeshLambertMaterial;
  slate: THREE.MeshLambertMaterial;
  glass: THREE.MeshLambertMaterial;
  orange: THREE.MeshLambertMaterial;
  blue: THREE.MeshLambertMaterial;
  grass: THREE.MeshLambertMaterial;
  dark: THREE.MeshLambertMaterial;
  dispose(): void;
}

export function createLandmarkKit(): LandmarkKit {
  const make = (color: number) => new THREE.MeshLambertMaterial({ color });
  const kit = {
    brick: make(BRICK),
    brickDark: make(BRICK_DARK),
    white: make(COLUMN_WHITE),
    stone: make(STONE),
    bronze: make(BRONZE),
    slate: make(0x555b63),
    glass: make(GLASS),
    orange: make(UVA_ORANGE),
    blue: make(UVA_BLUE),
    grass: make(0x557a3d),
    dark: make(0x2c2f36),
    dispose() {
      for (const key of Object.keys(kit) as (keyof LandmarkKit)[]) {
        const m = kit[key];
        if (m && typeof m === "object" && "dispose" in m) (m as THREE.Material).dispose();
      }
    },
  };
  return kit;
}

function mesh(
  geometry: THREE.BufferGeometry,
  material: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(geometry, material);
  m.position.set(x, y, z);
  m.castShadow = true;
  m.receiveShadow = true;
  return m;
}

function columnRing(
  group: THREE.Group,
  cx: number,
  cz: number,
  radius: number,
  count: number,
  columnHeight: number,
  baseY: number,
  kit: LandmarkKit,
): void {
  const geo = new THREE.CylinderGeometry(0.34, 0.42, columnHeight, 10);
  for (let i = 0; i < count; i += 1) {
    const angle = (i / count) * Math.PI * 2;
    group.add(mesh(geo, kit.white, cx + Math.sin(angle) * radius, baseY + columnHeight / 2, cz + Math.cos(angle) * radius));
  }
}

function boxColumns(
  group: THREE.Group,
  x0: number,
  z0: number,
  count: number,
  spacing: number,
  height: number,
  axis: "x" | "z",
  kit: LandmarkKit,
): void {
  const geo = new THREE.CylinderGeometry(0.3, 0.36, height, 10);
  for (let i = 0; i < count; i += 1) {
    const x = axis === "x" ? x0 + i * spacing : x0;
    const z = axis === "z" ? z0 + i * spacing : z0;
    group.add(mesh(geo, kit.white, x, height / 2 + 0.6, z));
  }
}

function pediment(
  group: THREE.Group,
  cx: number,
  y: number,
  z: number,
  width: number,
  depth: number,
  kit: LandmarkKit,
): void {
  const shape = new THREE.Shape();
  shape.moveTo(-width / 2, 0);
  shape.lineTo(width / 2, 0);
  shape.lineTo(0, width * 0.22);
  shape.closePath();
  const geometry = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false });
  geometry.translate(0, 0, -depth / 2);
  const m = mesh(geometry, kit.white, cx, y, z);
  group.add(m);
}

function buildRotunda(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
  world: WorldSnapshot,
): void {
  const [cx, cz] = position;
  const rotunda = new THREE.Group();
  rotunda.name = "landmark-rotunda";

  for (let i = 0; i < 3; i += 1) {
    rotunda.add(mesh(new THREE.CylinderGeometry(14.2 - i * 0.8, 14.2 - i * 0.8, 0.5, 40), kit.stone, 0, 0.25 + i * 0.5, 0));
  }
  columnRing(rotunda, 0, 0, 11.6, 12, 7.4, 1.5, kit);
  rotunda.add(mesh(new THREE.CylinderGeometry(10.9, 10.9, 9.2, 36), kit.brick, 0, 1.5 + 4.6, 0));
  rotunda.add(mesh(new THREE.CylinderGeometry(11.6, 11.6, 1.1, 36), kit.white, 0, 1.5 + 9.2 + 0.55, 0));
  const dome = mesh(new THREE.SphereGeometry(10.4, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2), kit.white, 0, 12.15, 0);
  dome.scale.set(1, 0.78, 1);
  rotunda.add(dome);
  rotunda.add(mesh(new THREE.CylinderGeometry(1.7, 1.7, 2.6, 14), kit.white, 0, 12.15 + 10.4 * 0.78 + 1.2, 0));
  const lantern = mesh(new THREE.SphereGeometry(1.9, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), kit.white, 0, 12.15 + 10.4 * 0.78 + 2.4, 0);
  rotunda.add(lantern);
  rotunda.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 2.4, 6), kit.dark, 0, 12.15 + 10.4 * 0.78 + 4.4, 0));

  const statueSpot = world.points.find((p) => p.id.includes("jefferson")) ?? {
    position: [0, cz - 18] as [number, number],
  };
  const [sx, sz] = statueSpot.position;
  const statue = new THREE.Group();
  statue.name = "landmark-rotunda-statue";
  statue.add(mesh(new THREE.BoxGeometry(1.6, 1.4, 1.6), kit.stone, 0, 0.7, 0));
  statue.add(mesh(new THREE.CylinderGeometry(0.35, 0.5, 2.2, 10), kit.bronze, 0, 2.5, 0));
  statue.add(mesh(new THREE.SphereGeometry(0.32, 10, 8), kit.bronze, 0, 3.9, 0));
  statue.add(mesh(new THREE.BoxGeometry(1.1, 0.5, 0.3), kit.bronze, 0, 2.9, 0.35));
  statue.position.set(sx - cx, 0, sz - cz);
  rotunda.add(statue);

  rotunda.position.set(cx, 0, cz);
  group.add(rotunda);
}

function buildCabell(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-old-cabell-hall";
  const w = building ? footprintSize(building)[0] : 44;
  const d = building ? footprintSize(building)[1] : 18;
  const h = building?.height ?? 14;
  g.add(mesh(new THREE.BoxGeometry(w, h, d), kit.brick, 0, h / 2, 0));
  const front = d / 2;
  boxColumns(g, -w * 0.28, front + 2.2, 8, (w * 0.56) / 7, h * 0.62, "x", kit);
  g.add(mesh(new THREE.BoxGeometry(w * 0.72, 1.1, 4.6), kit.white, 0, h * 0.62 + 1.1, front + 2.2));
  pediment(g, 0, h * 0.62 + 1.65, front + 2.2, w * 0.72, 4.4, kit);
  for (let i = 0; i < 4; i += 1) {
      g.add(mesh(new THREE.BoxGeometry(w * 0.8, 0.32, 5.2 + i * 0.9), kit.stone, 0, 0.16 + i * 0.32, front + 3.4 + i * 0.45));
  }
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildShannon(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-shannon-library";
  g.add(mesh(new THREE.BoxGeometry(46, 16, 30), kit.white, 0, 8, 0));
  boxColumns(g, -17, 16.8, 8, 4.85, 11, "x", kit);
  g.add(mesh(new THREE.BoxGeometry(40, 1.4, 5), kit.white, 0, 12.4, 16.8));
  pediment(g, 0, 13.1, 16.8, 40, 4.6, kit);
  g.add(mesh(new THREE.CylinderGeometry(6, 6, 4, 18), kit.white, 0, 18, -4));
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildPavilion(
  group: THREE.Group,
  kit: LandmarkKit,
  building: WorldBuilding,
  materials: WorldMaterials,
): void {
  const centroid = polygonCentroid(building.footprint);
  const [cx, cz] = centroid;
  const [w, d] = footprintSize(building);
  const h = building.height;
  const g = new THREE.Group();
  g.name = `landmark-pavilion-${building.id}`;
  g.add(mesh(new THREE.BoxGeometry(w, h, d), kit.brick, 0, h / 2, 0));
  const sink = createSink();
  const shifted = building.footprint.map((p) => [p[0] - cx, p[1] - cz] as [number, number]);
  pushHipRoof(sink, shifted, h, Math.min(2.8, Math.min(w, d) * 0.32), 0x4a4f57);
  const roof = new THREE.Mesh(buildGeometry(sink), materials.solid);
  roof.castShadow = true;
  g.add(roof);
  const cols = Math.max(3, Math.round(w / 3));
  boxColumns(g, -w * 0.32, d / 2 + 1.1, cols, (w * 0.64) / (cols - 1), h * 0.55, "x", kit);
  g.add(mesh(new THREE.BoxGeometry(w * 0.78, 0.8, 2.6), kit.white, 0, h * 0.55 + 0.95, d / 2 + 1.1));
  pediment(g, 0, h * 0.55 + 1.35, d / 2 + 1.1, w * 0.78, 2.4, kit);
  g.add(mesh(new THREE.BoxGeometry(w * 0.9, 0.35, 3.4), kit.stone, 0, 0.18, d / 2 + 1.6));
  g.rotation.y = cx < 0 ? Math.PI / 2 : -Math.PI / 2;
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildLawnTerraces(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-the-lawn";
  for (const dz of [-55, 0, 55]) {
    g.add(mesh(new THREE.BoxGeometry(46, 0.5, 1.6), kit.stone, 0, 0.25, dz));
    g.add(mesh(new THREE.BoxGeometry(46, 0.14, 0.4), kit.white, 0, 0.56, dz));
  }
  for (const side of [-1, 1]) {
    for (const offset of [30, 39]) {
      const pts: [number, number][] = [];
      for (let z = -100; z <= 100; z += 4) {
        pts.push([side * (offset + Math.sin(z * 0.35) * 2.2), z]);
      }
      const sink = createSink();
      pushWallStrip(sink, pts, 0.45, 1.05, BRICK_DARK);
      const wallMesh = new THREE.Mesh(buildGeometry(sink), kit.brickDark);
      wallMesh.castShadow = true;
      g.add(wallMesh);
    }
  }
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildMemorial(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-memorial-to-enslaved-laborers";
  const outer = new THREE.CylinderGeometry(16, 16, 3.4, 48, 1, true, Math.PI * 0.15, Math.PI * 1.55);
  const inner = new THREE.CylinderGeometry(12.4, 12.4, 2.6, 48, 1, true, Math.PI * 0.85, Math.PI * 1.6);
  const stoneDouble = new THREE.MeshLambertMaterial({ color: STONE, side: THREE.DoubleSide });
  g.add(mesh(outer, stoneDouble, 0, 1.7, 0));
  g.add(mesh(inner, stoneDouble, 0, 1.3, 0));
  g.add(mesh(new THREE.CylinderGeometry(11.8, 11.8, 0.12, 40), new THREE.MeshLambertMaterial({ color: 0xa89e8e }), 0, 0.06, 0));
  const ring = mesh(new THREE.TorusGeometry(14.2, 0.25, 8, 48, Math.PI * 1.5), kit.bronze, 0, 0.5, 0);
  ring.rotation.x = Math.PI / 2;
  g.add(ring);
  g.position.set(cx, 0, cz);
  group.add(g);
}

const PAINT_COLORS = [0xe57200, 0x232d4b, 0xd43d2a, 0xf3d03e, 0x47a04a, 0x8f4fa8, 0xf0efe8];

function buildBetaBridge(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-beta-bridge";
  g.add(mesh(new THREE.BoxGeometry(26, 1.6, 7), kit.stone, 0, 2.4, 0));
  g.add(mesh(new THREE.BoxGeometry(4, 1.2, 9), kit.stone, -13.5, 1.4, 0));
  g.add(mesh(new THREE.BoxGeometry(4, 1.2, 9), kit.stone, 13.5, 1.4, 0));
  for (const side of [-1, 1]) {
    g.add(mesh(new THREE.BoxGeometry(24, 1.15, 0.5), kit.white, 0, 3.9, side * 3.2));
    const rng = mulberry32(hashString("beta-bridge-paint") + side);
    for (let i = 0; i < 6; i += 1) {
      const color = PAINT_COLORS[Math.floor(rng() * PAINT_COLORS.length)]!;
      const slab = mesh(
        new THREE.BoxGeometry(3 + rng() * 4, 0.9, 0.12),
        new THREE.MeshLambertMaterial({ color }),
        (rng() - 0.5) * 19,
        3.9,
        side * (3.2 + 0.32 + i * 0.02),
      );
      g.add(slab);
    }
  }
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildScottStadium(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-scott-stadium";
  const field = mesh(new THREE.CylinderGeometry(58, 58, 0.4, 36), kit.grass, 0, 0.2, 0);
  field.scale.set(1.45, 1, 1);
  g.add(field);
  for (const [r, h, y] of [
    [96, 15, 7.5],
    [80, 11, 5.5],
    [64, 7, 3.5],
  ] as const) {
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r - 2, h, 36, 1, true),
      r === 96 ? kit.brick : kit.blue,
    );
    shell.scale.set(1.45, 1, 1);
    shell.position.y = y;
    shell.material.side = THREE.DoubleSide;
    shell.castShadow = true;
    g.add(shell);
  }
  g.add(mesh(new THREE.BoxGeometry(4, 20, 14), kit.dark, -118, 10, 0));
  g.add(mesh(new THREE.BoxGeometry(0.6, 12, 12), kit.orange, -115.6, 11, 0));
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildJPJ(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-john-paul-jones-arena";
  g.add(mesh(new THREE.CylinderGeometry(58, 60, 22, 40), kit.white, 0, 11, 0));
  g.add(mesh(new THREE.CylinderGeometry(60.5, 60.5, 2.4, 40), kit.brick, 0, 1.2, 0));
  g.add(mesh(new THREE.CylinderGeometry(58.6, 58.6, 3.4, 40), kit.blue, 0, 18.4, 0));
  const roof = mesh(new THREE.SphereGeometry(58, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2), kit.slate, 0, 22, 0);
  roof.scale.set(1, 0.32, 1);
  g.add(roof);
  g.add(mesh(new THREE.BoxGeometry(18, 8, 3), kit.glass, 0, 4, 59));
  g.position.set(cx, 0, cz);
  group.add(g);
}

function buildHomerStatue(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-homer-statue";
  g.add(mesh(new THREE.CylinderGeometry(1.4, 1.8, 2.4, 10), kit.stone, 0, 1.2, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.55, 0.75, 1.4, 10), kit.bronze, 0, 3.0, 0));
  g.add(mesh(new THREE.SphereGeometry(0.42, 10, 8), kit.bronze, 0, 4.0, 0));
  g.position.set(cx, 0, cz);
  group.add(g);
}

function footprintSize(building: WorldBuilding): [number, number] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of building.footprint) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  return [maxX - minX, maxZ - minZ];
}

type LandmarkBuilder = (
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  world: WorldSnapshot,
) => void;

const LANDMARK_BUILDERS: Record<string, LandmarkBuilder> = {
  rotunda: (g, kit, pos, _b, world) => buildRotunda(g, kit, pos, world),
  "the-lawn": (g, kit, pos) => buildLawnTerraces(g, kit, pos),
  "old-cabell-hall": (g, kit, pos, b) => buildCabell(g, kit, pos, b),
  "shannon-library": (g, kit, pos) => buildShannon(g, kit, pos),
  "memorial-to-enslaved-laborers": (g, kit, pos) => buildMemorial(g, kit, pos),
  "beta-bridge": (g, kit, pos) => buildBetaBridge(g, kit, pos),
  "scott-stadium": (g, kit, pos) => buildScottStadium(g, kit, pos),
  "john-paul-jones-arena": (g, kit, pos) => buildJPJ(g, kit, pos),
};

export const LANDMARK_OVERRIDE_IDS = Object.keys(LANDMARK_BUILDERS);

export interface LandmarkBuildResult {
  group: THREE.Group;
  consumedBuildingIds: Set<string>;
}

interface MaterialBucket {
  material: THREE.Material;
  colored: boolean;
  castShadow: boolean;
  receiveShadow: boolean;
  geometries: THREE.BufferGeometry[];
}

/**
 * Collapses a static landmark group's many small meshes into one mesh per
 * material bucket so each landmark costs a handful of draw calls instead of
 * dozens. Geometry is baked into landmark-local space; the landmark group
 * transform is preserved.
 */
function mergeStaticLandmark(group: THREE.Group): void {
  group.updateMatrixWorld(true);
  const inverseRoot = new THREE.Matrix4().copy(group.matrixWorld).invert();
  const intoLocal = new THREE.Matrix4();
  const buckets = new Map<string, MaterialBucket>();
  const originals = new Set<THREE.BufferGeometry>();
  group.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || Array.isArray(object.material)) return;
    const material = object.material;
    const colored = object.geometry.hasAttribute("color");
    const key = `${material.uuid}:${colored ? "c" : "p"}`;
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = { material, colored, castShadow: false, receiveShadow: false, geometries: [] };
      buckets.set(key, bucket);
    }
    bucket.castShadow ||= object.castShadow;
    bucket.receiveShadow ||= object.receiveShadow;
    const geometry = object.geometry.clone();
    originals.add(object.geometry);
    geometry.applyMatrix4(intoLocal.multiplyMatrices(inverseRoot, object.matrixWorld));
    bucket.geometries.push(geometry);
  });
  if (buckets.size === 0) return;
  group.clear();
  for (const bucket of buckets.values()) {
    const merged = new THREE.Mesh(mergeStaticGeometries(bucket.geometries, bucket.colored), bucket.material);
    merged.name = `${group.name}-merged`;
    merged.castShadow = bucket.castShadow;
    merged.receiveShadow = bucket.receiveShadow;
    group.add(merged);
    for (const geometry of bucket.geometries) geometry.dispose();
  }
  for (const geometry of originals) geometry.dispose();
}

export function buildLandmarks(world: WorldSnapshot, materials: WorldMaterials): LandmarkBuildResult {
  const group = new THREE.Group();
  group.name = "landmarks";
  const kit = createLandmarkKit();
  const consumed = new Set<string>();
  const buildingsByLandmark = new Map<string, WorldBuilding>();
  for (const building of world.buildings) {
    if (building.landmarkId) buildingsByLandmark.set(building.landmarkId, building);
  }

  for (const landmark of world.landmarks) {
    const builder = LANDMARK_BUILDERS[landmark.id];
    if (!builder) continue;
    const building = buildingsByLandmark.get(landmark.id);
    if (building) consumed.add(building.id);
    const position = building ? polygonCentroid(building.footprint) : landmark.position;
    builder(group, kit, position, building, world);
  }

  for (const building of world.buildings) {
    if (consumed.has(building.id)) continue;
    const builder = building.landmarkId ? LANDMARK_BUILDERS[building.landmarkId] : undefined;
    if (builder) {
      consumed.add(building.id);
      builder(
        group,
        kit,
        polygonCentroid(building.footprint),
        building,
        world,
      );
      continue;
    }
    if (building.id.startsWith("pavilion")) {
      consumed.add(building.id);
      buildPavilion(group, kit, building, materials);
    }
  }

  const homer = world.points.find((p) => p.id.includes("homer"));
  if (homer) buildHomerStatue(group, kit, homer.position);

  for (const child of group.children) {
    // Beta Bridge paint slabs are recolored live and must stay separate meshes.
    if (child instanceof THREE.Group && child.name !== "landmark-beta-bridge") {
      mergeStaticLandmark(child);
    }
  }

  return { group, consumedBuildingIds: consumed };
}
