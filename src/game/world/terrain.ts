import * as THREE from "three";
import type { WorldSnapshot, WorldArea, WorldLine } from "@/types/world";
import {
  BRICK_DARK,
  CONSTRUCTION,
  GRASS,
  GRASS_DARK,
  PARKING,
  PATH,
  PLAZA,
  ROAD,
  SPORTS,
  STONE,
  TRIM_WHITE,
  WATER,
  WOOD_AREA,
} from "../materials/palette";
import type { WorldMaterials } from "../render/materials";
import type { ChunkBuilder } from "./chunks";
import { pushPolygonCapTo } from "./extrude";
import { simplifyPolyline, simplifyRing } from "./geo";
import { pushFlatRibbonTo, pushWallStripTo } from "./ribbons";

const AREA_COLORS: Record<WorldArea["kind"], number> = {
  grass: GRASS,
  plaza: PLAZA,
  water: WATER,
  wood: WOOD_AREA,
  parking: PARKING,
  sports: SPORTS,
  construction: CONSTRUCTION,
};

const AREA_HEIGHTS: Record<WorldArea["kind"], number> = {
  grass: 0.0,
  plaza: 0.05,
  water: 0.02,
  wood: 0.03,
  parking: 0.06,
  sports: 0.04,
  construction: 0.06,
};

const LINE_COLORS: Record<WorldLine["kind"], number> = {
  road: ROAD,
  path: PATH,
  wall: BRICK_DARK,
  barrier: STONE,
  water: WATER,
};

export interface TerrainResult {
  group: THREE.Group;
}

export function buildTerrain(world: WorldSnapshot, chunks: ChunkBuilder, materials: WorldMaterials): TerrainResult {
  const group = new THREE.Group();
  group.name = "terrain";

  buildBaseGround(world, group, materials);

  for (const area of world.areas) {
    if (area.outline.length < 3) continue;
    const color = AREA_COLORS[area.kind] ?? PLAZA;
    const y = AREA_HEIGHTS[area.kind] ?? 0.04;
    const slot = area.kind === "water" ? "water" : "solid";
    const outline = simplifyRing(area.outline, 0.4);
    const holes = area.holes?.map((hole) => simplifyRing(hole, 0.4));
    pushPolygonCapTo(outline, holes, y, color, (x, z) => chunks.sinkFor(x, z, slot));
  }

  const colonnadeSpots: [number, number][] = [];
  const solidSink = (x: number, z: number) => chunks.sinkFor(x, z, "solid");
  for (const line of world.lines) {
    if (line.points.length < 2) continue;
    if (line.id.startsWith("colonnade")) {
      pushFlatRibbonTo(line.points, line.width, 0.07, PATH, solidSink);
      pushFlatRibbonTo(line.points, line.width + 1.2, 3.05, TRIM_WHITE, solidSink);
      pushWallStripTo(line.points, line.width + 1.2, 0.3, TRIM_WHITE, 3.05, solidSink);
      collectColonnadeColumns(line, colonnadeSpots);
      continue;
    }
    if (line.kind === "wall" || line.kind === "barrier") {
      const height = line.kind === "wall" ? 1.05 : 0.85;
      pushWallStripTo(line.points, line.width, height, LINE_COLORS[line.kind], 0, solidSink);
      continue;
    }
    const slot = line.kind === "water" ? "water" : "solid";
    const y = line.kind === "road" ? 0.08 : line.kind === "water" ? 0.03 : 0.09;
    const epsilon = Math.min(0.75, Math.max(0.3, line.width * 0.12));
    const points = simplifyPolyline(line.points, epsilon);
    pushFlatRibbonTo(points, line.width, y, LINE_COLORS[line.kind], (x, z) => chunks.sinkFor(x, z, slot));
  }

  if (colonnadeSpots.length > 0) {
    group.add(buildColonnadeColumns(colonnadeSpots, materials));
  }

  return { group };
}

function buildBaseGround(world: WorldSnapshot, group: THREE.Group, materials: WorldMaterials): void {
  const margin = 160;
  const { minX, minZ, maxX, maxZ } = world.bounds;
  const geometry = new THREE.PlaneGeometry(maxX - minX + margin * 2, maxZ - minZ + margin * 2, 1, 1);
  geometry.rotateX(-Math.PI / 2);
  const mesh = new THREE.Mesh(geometry, materials.solid);
  const color = new Float32Array(geometry.getAttribute("position").count * 3);
  const base = new THREE.Color(GRASS_DARK);
  for (let i = 0; i < color.length; i += 3) {
    color[i] = base.r;
    color[i + 1] = base.g;
    color[i + 2] = base.b;
  }
  geometry.setAttribute("color", new THREE.BufferAttribute(color, 3));
  mesh.position.set((minX + maxX) / 2, -0.09, (minZ + maxZ) / 2);
  mesh.receiveShadow = true;
  mesh.name = "ground-base";
  group.add(mesh);
}

function collectColonnadeColumns(line: WorldLine, out: [number, number][]): void {
  const spacing = 4.5;
  for (let i = 0; i < line.points.length - 1; i += 1) {
    const a = line.points[i]!;
    const b = line.points[i + 1]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const len = Math.hypot(dx, dz);
    if (len < 1e-6) continue;
    const nx = dz / len;
    const nz = -dx / len;
    const offset = line.width / 2 - 0.35;
    const count = Math.max(1, Math.floor(len / spacing));
    for (let s = 0; s <= count; s += 1) {
      const t = s / count;
      const x = a[0] + dx * t;
      const z = a[1] + dz * t;
      out.push([x + nx * offset, z + nz * offset]);
      out.push([x - nx * offset, z - nz * offset]);
    }
  }
}

let columnGeometry: THREE.CylinderGeometry | null = null;

function buildColonnadeColumns(spots: [number, number][], materials: WorldMaterials): THREE.InstancedMesh {
  if (!columnGeometry) {
    columnGeometry = new THREE.CylinderGeometry(0.16, 0.2, 3.05, 6);
    columnGeometry.translate(0, 3.05 / 2, 0);
  }
  const white = materials.accent.clone();
  white.vertexColors = false;
  white.color.setHex(TRIM_WHITE);
  const mesh = new THREE.InstancedMesh(columnGeometry, white, spots.length);
  mesh.name = "colonnade-columns";
  const matrix = new THREE.Matrix4();
  for (let i = 0; i < spots.length; i += 1) {
    matrix.makeTranslation(spots[i]![0], 0, spots[i]![1]);
    mesh.setMatrixAt(i, matrix);
  }
  mesh.instanceMatrix.needsUpdate = true;
  mesh.castShadow = true;
  return mesh;
}
