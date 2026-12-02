import * as THREE from "three";
import type { WorldBuilding, WorldSnapshot } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  BRONZE,
  COLUMN_WHITE,
  GLASS,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
  UVA_BLUE,
  UVA_ORANGE,
} from "../materials/palette";
import type { WorldMaterials } from "../render/materials";
import { polygonCentroid } from "./geo";
import { buildGeometry, colorRGB, createSink, mergeStaticGeometries, pushQuad, pushTri, type GeometrySink } from "../render/merge";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap } from "./extrude";
import { mulberry32, hashString } from "./geo";
import { axisCoords, axisYaw, lawnAxis, pavilionSpecs, type LawnAxis, type PavilionSpec } from "./lawn";
import { pushLocalClassicalWindow } from "./architecture-details";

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
  const geo = new THREE.CylinderGeometry(0.34, 0.42, columnHeight, 8);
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
  const geo = new THREE.CylinderGeometry(0.3, 0.36, height, 8);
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
  const axis = lawnAxis(world);
  const yaw = axis ? axisYaw(axis) : 0;

  // Three-step circular stylobate lifts the drum off the plaza.
  for (let i = 0; i < 3; i += 1) {
    rotunda.add(mesh(new THREE.CylinderGeometry(15.8 - i * 0.7, 15.8 - i * 0.7, 0.45, 24), kit.stone, 0, 0.225 + i * 0.45, 0));
  }
  const baseY = 1.35;
  const columnH = 8.6;
  const drumH = 9.6;
  rotunda.add(mesh(new THREE.CylinderGeometry(10.8, 10.95, drumH, 24), kit.brick, 0, baseY + drumH / 2, 0));
  columnRing(rotunda, 0, 0, 12.4, 16, columnH, baseY, kit);

  for (let i = 0; i < 16; i += 1) {
    const angle = ((i + 0.5) / 16) * Math.PI * 2;
    const wrapped = Math.atan2(Math.sin(angle), Math.cos(angle));
    if (Math.abs(wrapped) < 0.68) continue;
    const sx = Math.sin(angle);
    const sz = Math.cos(angle);
    const backing = mesh(new THREE.BoxGeometry(1.34, 2.3, 0.14), kit.white, sx * 10.98, baseY + 4.65, sz * 10.98);
    backing.rotation.y = angle;
    rotunda.add(backing);
    const pane = mesh(new THREE.BoxGeometry(1.02, 1.96, 0.16), kit.dark, sx * 11.06, baseY + 4.65, sz * 11.06);
    pane.rotation.y = angle;
    rotunda.add(pane);
    const sill = mesh(new THREE.BoxGeometry(1.52, 0.16, 0.3), kit.white, sx * 11.1, baseY + 3.43, sz * 11.1);
    sill.rotation.y = angle;
    rotunda.add(sill);
  }

  const dentilGeo = new THREE.BoxGeometry(0.42, 0.26, 0.24);
  for (let i = 0; i < 32; i += 1) {
    const angle = (i / 32) * Math.PI * 2;
    const dentil = mesh(dentilGeo, kit.white, Math.sin(angle) * 12.94, baseY + columnH + 0.04, Math.cos(angle) * 12.94);
    dentil.rotation.y = angle;
    rotunda.add(dentil);
  }
  rotunda.add(mesh(new THREE.CylinderGeometry(12.9, 12.9, 1.0, 24), kit.white, 0, baseY + columnH + 0.5, 0));
  rotunda.add(mesh(new THREE.CylinderGeometry(11.2, 11.2, 1.1, 24), kit.white, 0, baseY + drumH + 0.55, 0));
  const domeBaseY = baseY + drumH + 1.1;
  const dome = mesh(new THREE.SphereGeometry(10.6, 20, 10, 0, Math.PI * 2, 0, Math.PI / 2), kit.white, 0, domeBaseY, 0);
  dome.scale.set(1, 0.82, 1);
  rotunda.add(dome);
  const capY = domeBaseY + 10.6 * 0.82;
  rotunda.add(mesh(new THREE.CylinderGeometry(1.5, 1.75, 0.7, 10), kit.white, 0, capY + 0.35, 0));
  rotunda.add(mesh(new THREE.SphereGeometry(1.75, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2), kit.white, 0, capY + 0.7, 0));
  rotunda.add(mesh(new THREE.CylinderGeometry(0.12, 0.12, 1.7, 6), kit.dark, 0, capY + 1.9, 0));

  // Columned portico faces the Lawn (local +z).
  const porticoZ = 12.6;
  const porticoCol = new THREE.CylinderGeometry(0.36, 0.44, columnH, 8);
  for (let i = 0; i < 6; i += 1) {
    rotunda.add(mesh(porticoCol, kit.white, -6.4 + (12.8 / 5) * i, baseY + columnH / 2, porticoZ));
  }
  rotunda.add(mesh(new THREE.BoxGeometry(15, 1.0, 3.6), kit.white, 0, baseY + columnH + 0.5, porticoZ - 0.3));
  pediment(rotunda, 0, baseY + columnH + 1.0, porticoZ - 0.3, 14.8, 3.2, kit);
  for (let i = 0; i < 4; i += 1) {
    rotunda.add(mesh(new THREE.BoxGeometry(15.2, 0.34, 1.0), kit.stone, 0, baseY - 0.17 - i * 0.34, porticoZ + 1.9 + i * 0.95));
  }
  rotunda.add(mesh(new THREE.BoxGeometry(4.2, 5.2, 0.4), kit.dark, 0, baseY + 2.6, porticoZ - 2.1));
  rotunda.add(mesh(new THREE.BoxGeometry(0.38, 5.45, 0.48), kit.white, -2.32, baseY + 2.72, porticoZ - 2.02));
  rotunda.add(mesh(new THREE.BoxGeometry(0.38, 5.45, 0.48), kit.white, 2.32, baseY + 2.72, porticoZ - 2.02));
  rotunda.add(mesh(new THREE.BoxGeometry(4.95, 0.38, 0.52), kit.white, 0, baseY + 5.36, porticoZ - 2.0));
  rotunda.add(mesh(new THREE.BoxGeometry(0.08, 4.75, 0.46), kit.bronze, 0, baseY + 2.38, porticoZ - 1.96));
  rotunda.add(mesh(new THREE.BoxGeometry(3.3, 0.72, 0.44), kit.glass, 0, baseY + 4.55, porticoZ - 1.95));

  const statueSpot = world.points.find((p) => p.id.includes("jefferson")) ?? {
    position: [0, cz - 18] as [number, number],
  };
  const [sx, sz] = statueSpot.position;
  const statue = new THREE.Group();
  statue.name = "landmark-rotunda-statue";
  statue.add(mesh(new THREE.BoxGeometry(1.6, 1.4, 1.6), kit.stone, 0, 0.7, 0));
  statue.add(mesh(new THREE.CylinderGeometry(0.35, 0.5, 2.2, 8), kit.bronze, 0, 2.5, 0));
  statue.add(mesh(new THREE.SphereGeometry(0.32, 8, 6), kit.bronze, 0, 3.9, 0));
  statue.add(mesh(new THREE.BoxGeometry(1.1, 0.5, 0.3), kit.bronze, 0, 2.9, 0.35));
  const lx = (sx - cx) * Math.cos(yaw) - (sz - cz) * Math.sin(yaw);
  const lz = (sx - cx) * Math.sin(yaw) + (sz - cz) * Math.cos(yaw);
  statue.position.set(lx, 0, lz);
  rotunda.add(statue);

  rotunda.rotation.y = yaw;
  rotunda.position.set(cx, 0, cz);
  group.add(rotunda);
}

function buildCabell(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  world: WorldSnapshot,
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
  const axis = lawnAxis(world);
  if (axis) g.rotation.y = axisYaw(axis) + Math.PI;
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
  g.add(mesh(new THREE.CylinderGeometry(6, 6, 4, 14), kit.white, 0, 18, -4));
  g.position.set(cx, 0, cz);
  group.add(g);
}

/** Axis-aligned box (walls + top cap) emitted into a triangle sink. */
function pushBox(
  sink: GeometrySink,
  cx: number,
  cz: number,
  w: number,
  d: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const ring: [number, number][] = [
    [cx - w / 2, cz - d / 2],
    [cx + w / 2, cz - d / 2],
    [cx + w / 2, cz + d / 2],
    [cx - w / 2, cz + d / 2],
  ];
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  pushPolygonCap(sink, ring, undefined, y1, hex);
}

/** An octagonal column prism for sinks — same silhouette as an 8-seg cylinder. */
function pushColumnPrism(
  sink: GeometrySink,
  cx: number,
  cz: number,
  radius: number,
  y0: number,
  y1: number,
  hex: number,
): void {
  const ring: [number, number][] = [];
  for (let i = 0; i < 8; i += 1) {
    const a = (i / 8) * Math.PI * 2;
    ring.push([cx + Math.sin(a) * radius, cz + Math.cos(a) * radius]);
  }
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  pushPolygonCap(sink, ring, undefined, y1, hex);
}

/** Triangular pediment prism with its ridge running along z. */
function pushPediment(
  sink: GeometrySink,
  cx: number,
  cz: number,
  width: number,
  depth: number,
  y0: number,
  apexY: number,
  hex: number,
): void {
  const [r, g, b] = colorRGB(hex);
  const x0 = cx - width / 2;
  const x1 = cx + width / 2;
  const zf = cz + depth / 2;
  const zb = cz - depth / 2;
  pushTri(sink, x0, y0, zf, x1, y0, zf, cx, apexY, zf, 0, 0, 1, r, g, b);
  pushTri(sink, x1, y0, zb, x0, y0, zb, cx, apexY, zb, 0, 0, -1, r, g, b);
  const rise = apexY - y0;
  const slope = Math.hypot(rise, width / 2);
  pushQuad(sink, x0, y0, zf, x0, y0, zb, cx, apexY, zb, cx, apexY, zf, -rise / slope, width / 2 / slope, 0, r, g, b);
  pushQuad(sink, x1, y0, zb, x1, y0, zf, cx, apexY, zf, cx, apexY, zb, rise / slope, width / 2 / slope, 0, r, g, b);
  pushQuad(sink, x0, y0, zf, x1, y0, zf, x1, y0, zb, x0, y0, zb, 0, -1, 0, r, g, b);
}

/**
 * A Lawn pavilion: two-story brick block whose portico faces the Lawn axis.
 * Built in a local frame where +x runs along the axis and +z faces the Lawn.
 * Every part is emitted into one sink, so a pavilion is a single draw call.
 */
function buildPavilion(
  group: THREE.Group,
  _kit: LandmarkKit,
  spec: PavilionSpec,
  materials: WorldMaterials,
  axis: LawnAxis,
): void {
  const g = new THREE.Group();
  g.name = `landmark-${spec.id}`;
  const w = Math.max(10, spec.maxT - spec.minT);
  const d = Math.max(8, spec.backL - spec.frontL);
  const h = Math.max(7, spec.height);
  const frontZ = spec.side * (spec.l - spec.frontL);

  const sink = createSink();
  let ring: [number, number][];
  if (spec.building) {
    // Local frame: +z faces the Lawn, +x runs along the axis *toward the
    // Rotunda for east pavilions* — the group's yaw maps local +z onto the
    // inward direction, which flips the handedness of x for side=+1, so the
    // t offset must be scaled by side as well.
    ring = spec.building.footprint.map((p) => {
      const c = axisCoords(axis, p[0], p[1]);
      return [spec.side * (spec.t - c.t), spec.side * (spec.l - c.l)] as [number, number];
    });
  } else {
    ring = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]];
  }
  pushExtrudedWalls(sink, ring, 0, h, BRICK);
  pushExtrudedWalls(sink, ring, h - 0.5, h, TRIM_WHITE, -0.08);
  pushHipRoof(sink, ring, h, Math.min(3, Math.min(w, d) * 0.3), ROOF_SLATE);

  // Stone plinth.
  pushBox(sink, 0, 0, w + 0.7, d + 0.7, 0, 0.6, STONE);

  // Portico on the Lawn-facing front: column row, entablature, pediment,
  // steps, and door.
  const colH = Math.min(6.2, h * 0.58);
  const cols = Math.max(4, Math.min(8, Math.round(w / 3.6)));
  for (let i = 0; i < cols; i += 1) {
    pushColumnPrism(sink, -w * 0.32 + (w * 0.64 * i) / (cols - 1), frontZ + 1.1, 0.32, 0.6, 0.6 + colH, COLUMN_WHITE);
  }
  pushBox(sink, 0, frontZ + 1.1, w * 0.8, 2.4, colH + 0.62, colH + 1.48, COLUMN_WHITE);
  pushPediment(sink, 0, frontZ + 1.1, w * 0.8, 2.2, colH + 1.48, colH + 1.48 + w * 0.8 * 0.22, COLUMN_WHITE);
  for (let i = 0; i < 3; i += 1) {
    pushBox(sink, 0, frontZ + 2.6 + i * 0.85, w * 0.84, 1.0, 0.27 - i * 0.22, 0.49 - i * 0.22, STONE);
  }
  pushBox(sink, 0, frontZ + 0.05, 1.7, 0.3, 0.6, 3.7, 0x2c2f36);
  pushBox(sink, -1.02, frontZ + 0.07, 0.2, 0.2, 0.6, 3.95, COLUMN_WHITE);
  pushBox(sink, 1.02, frontZ + 0.07, 0.2, 0.2, 0.6, 3.95, COLUMN_WHITE);
  pushBox(sink, 0, frontZ + 0.07, 2.25, 0.22, 3.82, 4.08, COLUMN_WHITE);
  pushBox(sink, w * 0.28, -d * 0.2, 0.9, 0.9, h + 0.4, h + 2.8, BRICK_DARK);

  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  const seed = hashString(`${spec.id}:windows`);
  const floorYs = h > 8 ? [2.35, Math.min(h - 2.15, 5.7)] : [Math.min(2.35, h * 0.42)];
  const frontBays = Math.max(2, Math.min(5, Math.floor((w - 3.2) / 2.65)));
  for (const y of floorYs) {
    for (let i = 0; i < frontBays; i += 1) {
      const x = -w * 0.32 + (w * 0.64 * i) / Math.max(1, frontBays - 1);
      if (y === floorYs[0] && Math.abs(x) < 1.35) continue;
      pushLocalClassicalWindow(sink, x, frontZ, 1, 0, 0, 1, y, 0.84, 1.46, seed + i * 31 + Math.round(y * 17));
    }
    for (let i = 0; i < frontBays; i += 1) {
      const x = -w * 0.32 + (w * 0.64 * i) / Math.max(1, frontBays - 1);
      pushLocalClassicalWindow(sink, x, minZ, 1, 0, 0, -1, y, 0.84, 1.46, seed + 700 + i * 31 + Math.round(y * 17));
    }
    if (d > 8.2) {
      for (const side of [-1, 1] as const) {
        const x = side < 0 ? minX : maxX;
        for (const zFrac of [-0.24, 0.24]) {
          const z = (minZ + maxZ) / 2 + zFrac * d;
          pushLocalClassicalWindow(sink, x, z, 0, 1, side, 0, y, 0.8, 1.38, seed + 1400 + side * 7 + Math.round(zFrac * 100) + Math.round(y * 17));
        }
      }
    }
  }

  const body = new THREE.Mesh(buildGeometry(sink), materials.solid);
  body.castShadow = true;
  body.receiveShadow = true;
  g.add(body);

  // Local +z faces the axis, so yaw maps +z onto the inward direction.
  const faceX = spec.side * axis.dz;
  const faceZ = -spec.side * axis.dx;
  g.rotation.y = Math.atan2(faceX, faceZ);
  g.position.set(spec.cx, 0, spec.cz);
  group.add(g);
}

/**
 * The Lawn's cross-axis grade steps, built in axis space so they follow the
 * real Rotunda–Cabell corridor instead of world axes. The serpentine garden
 * walls come from OSM wall data, so they are not synthesized here.
 */
function buildLawnTerraces(
  group: THREE.Group,
  kit: LandmarkKit,
  position: readonly [number, number],
  _building: WorldBuilding | undefined,
  world: WorldSnapshot,
): void {
  const [cx, cz] = position;
  const g = new THREE.Group();
  g.name = "landmark-the-lawn";
  const axis = lawnAxis(world);
  if (!axis) {
    g.position.set(cx, 0, cz);
    group.add(g);
    return;
  }
  const specs = pavilionSpecs(world, axis);
  let westEdge = -24;
  let eastEdge = 34;
  for (const spec of specs) {
    if (spec.side < 0) westEdge = Math.max(westEdge, spec.frontL);
    else eastEdge = Math.min(eastEdge, spec.frontL);
  }
  const midL = (westEdge + eastEdge) / 2;
  const span = eastEdge - westEdge - 2;

  // Steps sit in a holder rotated onto the axis: local z = t, local x = -l.
  const holder = new THREE.Group();
  holder.rotation.y = axisYaw(axis);
  holder.position.set(axis.ox, 0, axis.oz);
  for (const t of [95, 160, 225]) {
    holder.add(mesh(new THREE.BoxGeometry(span, 0.5, 1.6), kit.stone, -midL, 0.25, t));
    holder.add(mesh(new THREE.BoxGeometry(span, 0.14, 0.4), kit.white, -midL, 0.56, t));
  }
  g.add(holder);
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
  const outer = new THREE.CylinderGeometry(16, 16, 3.4, 32, 1, true, Math.PI * 0.15, Math.PI * 1.55);
  const inner = new THREE.CylinderGeometry(12.4, 12.4, 2.6, 32, 1, true, Math.PI * 0.85, Math.PI * 1.6);
  const stoneDouble = new THREE.MeshLambertMaterial({ color: STONE, side: THREE.DoubleSide });
  g.add(mesh(outer, stoneDouble, 0, 1.7, 0));
  g.add(mesh(inner, stoneDouble, 0, 1.3, 0));
  g.add(mesh(new THREE.CylinderGeometry(11.8, 11.8, 0.12, 32), new THREE.MeshLambertMaterial({ color: 0xa89e8e }), 0, 0.06, 0));
  const ring = mesh(new THREE.TorusGeometry(14.2, 0.25, 6, 32, Math.PI * 1.5), kit.bronze, 0, 0.5, 0);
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
  const field = mesh(new THREE.CylinderGeometry(58, 58, 0.4, 28), kit.grass, 0, 0.2, 0);
  field.scale.set(1.45, 1, 1);
  g.add(field);
  for (const [r, h, y] of [
    [96, 15, 7.5],
    [80, 11, 5.5],
    [64, 7, 3.5],
  ] as const) {
    const shell = new THREE.Mesh(
      new THREE.CylinderGeometry(r, r - 2, h, 28, 1, true),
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
  g.add(mesh(new THREE.CylinderGeometry(58, 60, 22, 28), kit.white, 0, 11, 0));
  g.add(mesh(new THREE.CylinderGeometry(60.5, 60.5, 2.4, 28), kit.brick, 0, 1.2, 0));
  g.add(mesh(new THREE.CylinderGeometry(58.6, 58.6, 3.4, 28), kit.blue, 0, 18.4, 0));
  const roof = mesh(new THREE.SphereGeometry(58, 28, 10, 0, Math.PI * 2, 0, Math.PI / 2), kit.slate, 0, 22, 0);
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
  g.add(mesh(new THREE.CylinderGeometry(1.4, 1.8, 2.4, 8), kit.stone, 0, 1.2, 0));
  g.add(mesh(new THREE.CylinderGeometry(0.55, 0.75, 1.4, 8), kit.bronze, 0, 3.0, 0));
  g.add(mesh(new THREE.SphereGeometry(0.42, 8, 6), kit.bronze, 0, 4.0, 0));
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
  "the-lawn": buildLawnTerraces,
  "old-cabell-hall": (g, kit, pos, b, world) => buildCabell(g, kit, pos, b, world),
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

  const axis = lawnAxis(world);
  const pavilions = new Map<string, PavilionSpec>();
  const pavilionGroup = new THREE.Group();
  pavilionGroup.name = "landmark-pavilions";
  if (axis) {
    for (const spec of pavilionSpecs(world, axis)) pavilions.set(spec.id, spec);
  }

  for (const landmark of world.landmarks) {
    const pavilion = pavilions.get(landmark.id);
    if (pavilion && axis) {
      if (pavilion.building) consumed.add(pavilion.building.id);
      buildPavilion(pavilionGroup, kit, pavilion, materials, axis);
      continue;
    }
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
    }
  }

  if (pavilionGroup.children.length > 0) group.add(pavilionGroup);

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
