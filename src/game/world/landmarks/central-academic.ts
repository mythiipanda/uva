import * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { ARCHITECTURE_SOURCE_CONTEXT, ARCHITECTURE_SOURCE_MANUAL, ARCHITECTURE_SOURCE_TYPOLOGY } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  COLUMN_WHITE,
  GLASS,
  ROOF_DARK,
  ROOF_SLATE,
  STONE,
  TRIM_WHITE,
} from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuad, pushTri, type GeometrySink } from "../../render/merge";
import { pushBuildingArchitecture } from "../architecture-details";
import { pushExtrudedWalls, pushHipRoof, pushPolygonCap } from "../extrude";
import { ensureCCW, simplifyRing } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushBeamBetween } from "./classical";

type Sink = GeometrySink;

interface FacadeFrame {
  index: number;
  x: number;
  z: number;
  tx: number;
  tz: number;
  nx: number;
  nz: number;
  length: number;
}

const ROOF_MEMBRANE = 0x3c4148;
const WINDOW_DARK = 0x1f292e;
const MEMGYM_GLASS = 0x354f5d;
const FRALIN_GLASS = 0x2f4a58;
const MCINTIRE_STUCCO = 0xb1a491;
const MCINTIRE_STUCCO_DARK = 0x776f61;
const STAGE_RECESS = 0x252928;
const CURATED_SOURCE_FLAGS = ARCHITECTURE_SOURCE_MANUAL | ARCHITECTURE_SOURCE_TYPOLOGY | ARCHITECTURE_SOURCE_CONTEXT;

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function collectFacadeEdges(ring: readonly Vec2[]): FacadeFrame[] {
  const edges: FacadeFrame[] = [];
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;
    const tx = dx / length;
    const tz = dz / length;
    edges.push({
      index: i,
      x: (a[0] + b[0]) / 2,
      z: (a[1] + b[1]) / 2,
      tx,
      tz,
      nx: tz,
      nz: -tx,
      length,
    });
  }
  return edges;
}

function directionalEdge(edges: readonly FacadeFrame[], nx: number, nz: number): FacadeFrame | undefined {
  return [...edges]
    .filter((edge) => edge.length > 3 && edge.nx * nx + edge.nz * nz > 0.55)
    .sort((a, b) => (b.length * (b.nx * nx + b.nz * nz)) - (a.length * (a.nx * nx + a.nz * nz)))[0];
}

function northernmostEdge(edges: readonly FacadeFrame[]): FacadeFrame | undefined {
  return [...edges].filter((edge) => edge.length > 3).sort((a, b) => a.z - b.z)[0];
}

function facadePoint(frame: FacadeFrame, along: number, outward: number): Vec2 {
  return [frame.x + frame.tx * along + frame.nx * outward, frame.z + frame.tz * along + frame.nz * outward];
}

function facadePoint3(frame: FacadeFrame, along: number, outward: number, y: number): [number, number, number] {
  const [x, z] = facadePoint(frame, along, outward);
  return [x, y, z];
}

function pushQuadFacing(
  sink: Sink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  dx: number, dy: number, dz: number,
  nx: number, ny: number, nz: number,
  hex: number,
  tint = 1,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, b] = colorRGB(hex);
  if (flip) {
    pushQuad(sink, ax, ay, az, dx, dy, dz, cx, cy, cz, bx, by, bz, nx, ny, nz, r * tint, g * tint, b * tint);
  } else {
    pushQuad(sink, ax, ay, az, bx, by, bz, cx, cy, cz, dx, dy, dz, nx, ny, nz, r * tint, g * tint, b * tint);
  }
}

function pushTriFacing(
  sink: Sink,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  nx: number, ny: number, nz: number,
  hex: number,
  tint = 1,
): void {
  const abx = bx - ax;
  const aby = by - ay;
  const abz = bz - az;
  const acx = cx - ax;
  const acy = cy - ay;
  const acz = cz - az;
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * nx + crossY * ny + crossZ * nz < 0;
  const [r, g, b] = colorRGB(hex);
  if (flip) {
    pushTri(sink, ax, ay, az, cx, cy, cz, bx, by, bz, nx, ny, nz, r * tint, g * tint, b * tint);
  } else {
    pushTri(sink, ax, ay, az, bx, by, bz, cx, cy, cz, nx, ny, nz, r * tint, g * tint, b * tint);
  }
}

function pushPanel(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
  outward: number,
  hex: number,
  tint = 1,
): void {
  const y0 = centerY - height / 2;
  const y1 = centerY + height / 2;
  const [lx, lz] = facadePoint(frame, along - width / 2, outward);
  const [rx, rz] = facadePoint(frame, along + width / 2, outward);
  pushQuadFacing(sink, lx, y0, lz, rx, y0, rz, rx, y1, rz, lx, y1, lz, frame.nx, 0, frame.nz, hex, tint);
}

function pushBoxFrame(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  outward: number,
  width: number,
  depth: number,
  y0: number,
  y1: number,
  hex: number,
  cap = true,
): void {
  const [cx, cz] = facadePoint(frame, along, outward + depth / 2);
  const hw = width / 2;
  const hd = depth / 2;
  const ring: Vec2[] = [
    [cx - frame.tx * hw - frame.nx * hd, cz - frame.tz * hw - frame.nz * hd],
    [cx + frame.tx * hw - frame.nx * hd, cz + frame.tz * hw - frame.nz * hd],
    [cx + frame.tx * hw + frame.nx * hd, cz + frame.tz * hw + frame.nz * hd],
    [cx - frame.tx * hw + frame.nx * hd, cz - frame.tz * hw + frame.nz * hd],
  ];
  pushExtrudedWalls(sink, ring, y0, y1, hex);
  if (cap) pushPolygonCap(sink, ring, undefined, y1, hex);
}

function pushOrientedSteps(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  width: number,
  depth: number,
  stepCount: number,
  topY: number,
  hex: number,
): void {
  const stepDepth = depth / stepCount;
  const drop = topY / stepCount;
  for (let step = 0; step < stepCount; step += 1) {
    const outward = stepDepth * (step + 0.5);
    const y1 = Math.max(0.07, topY - step * drop);
    pushBoxFrame(sink, frame, along, outward - stepDepth / 2, width + step * 0.16, stepDepth + 0.035, 0, y1, hex);
  }
}

function pushSashWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  width: number,
  height: number,
): void {
  pushPanel(solid, frame, along, centerY, width + 0.28, height + 0.28, 0.045, TRIM_WHITE, 0.96);
  pushPanel(glazing, frame, along, centerY, width, height, 0.072, MEMGYM_GLASS, 0.96);
  pushPanel(solid, frame, along, centerY, 0.052, height, 0.094, TRIM_WHITE, 1.0);
  for (const fraction of [-0.18, 0.18]) {
    pushPanel(solid, frame, along, centerY + height * fraction, width, 0.048, 0.096, TRIM_WHITE, 1.0);
  }
  pushBoxFrame(solid, frame, along, 0.02, width + 0.38, 0.14, centerY - height / 2 - 0.17, centerY - height / 2 - 0.06, STONE);
}

function pushArchedWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  baseY: number,
  width: number,
  rectangularHeight: number,
): void {
  const radius = width / 2;
  const springY = baseY + rectangularHeight;
  pushPanel(solid, frame, along, baseY + rectangularHeight / 2, width + 0.32, rectangularHeight + 0.16, 0.04, TRIM_WHITE, 0.94);
  pushPanel(glazing, frame, along, baseY + rectangularHeight / 2, width, rectangularHeight, 0.075, MEMGYM_GLASS, 0.94);

  const segments = 8;
  for (const [radiusScale, sink, hex, outward] of [
    [1.08, solid, TRIM_WHITE, 0.048],
    [1, glazing, MEMGYM_GLASS, 0.082],
  ] as const) {
    const center = facadePoint3(frame, along, outward, springY);
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI;
      const a1 = ((segment + 1) / segments) * Math.PI;
      const p0 = facadePoint3(frame, along + Math.cos(a0) * radius * radiusScale, outward, springY + Math.sin(a0) * radius * radiusScale);
      const p1 = facadePoint3(frame, along + Math.cos(a1) * radius * radiusScale, outward, springY + Math.sin(a1) * radius * radiusScale);
      pushTriFacing(sink, center[0], center[1], center[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], frame.nx, 0, frame.nz, hex, 0.95);
    }
  }

  for (const fraction of [-0.25, 0, 0.25]) {
    pushPanel(solid, frame, along + width * fraction, baseY + rectangularHeight / 2, 0.055, rectangularHeight, 0.105, TRIM_WHITE, 1.0);
  }
  for (const fraction of [0.28, 0.58]) {
    pushPanel(solid, frame, along, baseY + rectangularHeight * fraction, width, 0.055, 0.106, TRIM_WHITE, 1.0);
  }
  pushBoxFrame(solid, frame, along, 0.02, width + 0.42, 0.16, baseY - 0.16, baseY - 0.05, STONE);
}

function pushCircularWindow(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  along: number,
  centerY: number,
  radius: number,
): void {
  const segments = 8;
  for (const [scale, sink, hex, outward] of [
    [1.18, solid, TRIM_WHITE, 0.046],
    [1, glazing, FRALIN_GLASS, 0.08],
  ] as const) {
    const center = facadePoint3(frame, along, outward, centerY);
    for (let segment = 0; segment < segments; segment += 1) {
      const a0 = (segment / segments) * Math.PI * 2;
      const a1 = ((segment + 1) / segments) * Math.PI * 2;
      const p0 = facadePoint3(frame, along + Math.cos(a0) * radius * scale, outward, centerY + Math.sin(a0) * radius * scale);
      const p1 = facadePoint3(frame, along + Math.cos(a1) * radius * scale, outward, centerY + Math.sin(a1) * radius * scale);
      pushTriFacing(sink, center[0], center[1], center[2], p0[0], p0[1], p0[2], p1[0], p1[1], p1[2], frame.nx, 0, frame.nz, hex, 0.96);
    }
  }
  pushPanel(solid, frame, along, centerY, 0.045, radius * 1.5, 0.104, TRIM_WHITE, 1.0);
  pushPanel(solid, frame, along, centerY, radius * 1.5, 0.045, 0.105, TRIM_WHITE, 1.0);
}

function pushOrientedPediment(
  sink: Sink,
  frame: FacadeFrame,
  along: number,
  width: number,
  baseY: number,
  apexY: number,
  outward: number,
  hex: number,
): void {
  const left = facadePoint3(frame, along - width / 2, outward, baseY);
  const right = facadePoint3(frame, along + width / 2, outward, baseY);
  const apex = facadePoint3(frame, along, outward, apexY);
  pushTriFacing(sink, left[0], left[1], left[2], right[0], right[1], right[2], apex[0], apex[1], apex[2], frame.nx, 0, frame.nz, hex, 0.98);
  pushBeamBetween(sink, left, apex, 0.16, hex);
  pushBeamBetween(sink, apex, right, 0.16, hex);
}

function pushGlassStairBay(
  solid: Sink,
  glazing: Sink,
  frame: FacadeFrame,
  width: number,
  y0: number,
  y1: number,
  floorPitch: number,
): void {
  const centerY = (y0 + y1) / 2;
  const height = y1 - y0;
  pushPanel(solid, frame, 0, centerY, width + 0.34, height + 0.24, 0.038, WINDOW_DARK, 0.74);
  pushPanel(glazing, frame, 0, centerY, width, height, 0.072, GLASS, 0.82);
  for (const along of [-width / 4, 0, width / 4]) {
    pushPanel(solid, frame, along, centerY, 0.07, height, 0.098, TRIM_WHITE, 0.94);
  }
  for (let y = y0 + floorPitch; y < y1 - 0.2; y += floorPitch) {
    pushPanel(solid, frame, 0, y, width, 0.075, 0.1, TRIM_WHITE, 0.94);
  }
}

function pushBaseShell(
  solid: Sink,
  ring: readonly Vec2[],
  wallHeight: number,
  skirtDepth: number,
  wallHex = BRICK,
  baseHex = BRICK_DARK,
): void {
  pushExtrudedWalls(solid, ring, -skirtDepth, wallHeight, wallHex);
  pushExtrudedWalls(solid, ring, -skirtDepth, 0.62, baseHex, -0.045);
  pushPolygonCap(solid, ring, undefined, wallHeight + 0.015, ROOF_MEMBRANE);
}

function localRing(building: WorldBuilding | undefined, cx: number, cz: number, fallbackWidth: number, fallbackDepth: number, epsilon: number): Vec2[] {
  const source = building?.footprint && building.footprint.length >= 3
    ? building.footprint
    : [
      [cx - fallbackWidth / 2, cz - fallbackDepth / 2],
      [cx + fallbackWidth / 2, cz - fallbackDepth / 2],
      [cx + fallbackWidth / 2, cz + fallbackDepth / 2],
      [cx - fallbackWidth / 2, cz + fallbackDepth / 2],
    ] as Vec2[];
  const shifted = source.map(([x, z]): Vec2 => [x - cx, z - cz]);
  return simplifyRing(ensureCCW(shifted), epsilon);
}

function projectedRoofRing(ring: readonly Vec2[], frame: FacadeFrame, inset = 0.8): { ring: Vec2[]; width: number; depth: number; center: Vec2 } {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const [x, z] of ring) {
    const u = x * frame.tx + z * frame.tz;
    const v = x * frame.nx + z * frame.nz;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  minU += inset;
  maxU -= inset;
  minV += inset;
  maxV -= inset;
  const point = (u: number, v: number): Vec2 => [u * frame.tx + v * frame.nx, u * frame.tz + v * frame.nz];
  return {
    ring: [point(minU, minV), point(maxU, minV), point(maxU, maxV), point(minU, maxV)],
    width: maxU - minU,
    depth: maxV - minV,
    center: point((minU + maxU) / 2, (minV + maxV) / 2),
  };
}

function finishLandmark(
  group: THREE.Group,
  name: string,
  cx: number,
  cz: number,
  solid: Sink,
  glazing: Sink,
  materials: WorldMaterials,
  features: Record<string, number | boolean | string>,
  evidenceSources: readonly string[],
): void {
  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = `${name}-body`;
  body.castShadow = true;
  body.receiveShadow = true;
  const landmark = new THREE.Group();
  landmark.name = name;
  landmark.add(body);
  if (glazing.triangleCount > 0) {
    const glass = new THREE.Mesh(buildGeometry(glazing), materials.window);
    glass.name = `${name}-glass`;
    glass.castShadow = false;
    glass.receiveShadow = true;
    landmark.add(glass);
  }
  landmark.userData.features = features;
  landmark.userData.evidenceQuality = "curated-public-evidence-inferred-dimensions";
  landmark.userData.evidenceSources = [...evidenceSources];
  landmark.position.set(cx, 0, cz);
  group.add(landmark);
}

function baseArchitecture(typology: "classical-academic" | "georgian-revival", opening: "punched" | "blank" | "punched-large", entrance: "recessed" | "portico" | "none"): NonNullable<WorldBuilding["architecture"]> {
  return {
    typology,
    opening,
    groundFloor: opening === "blank" ? "blank" : "punched",
    trim: "painted-white",
    roofline: "cornice",
    entrance,
    confidence: "manual",
    sourceFlags: CURATED_SOURCE_FLAGS,
    featureFlags: 0,
  };
}

export function buildNewCabellLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 88, 62, 0.5);
  const edges = collectFacadeEdges(ring);
  const height = building?.height ?? 27.2;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, height, Math.max(1.8, pad.skirtDepth));

  const south = directionalEdge(edges, 0, 1) ?? edges.reduce((best, edge) => (edge.length > (best?.length ?? -1) ? edge : best), undefined as FacadeFrame | undefined);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w339366929",
      footprint: ring,
      height,
      kind: "landmark",
      roof: "flat",
      material: "brick",
    }),
    footprint: ring,
    height,
    architecture: {
      ...baseArchitecture("classical-academic", "punched", "recessed"),
      floorPitch: 4.05,
      bayPitch: 3.2,
      windowWidth: 1.0,
      windowHeight: 1.55,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, height, {
    ...(south ? { frontEdgeIndex: south.index } : {}),
  });

  if (south) {
    for (const along of [-2.7, -0.9, 0.9, 2.7]) {
      pushBoxFrame(solid, south, along, 0.34, 0.28, 0.28, 0.18, 3.42, COLUMN_WHITE);
    }
    pushBoxFrame(solid, south, 0, 0.08, 7.4, 1.38, 3.36, 3.78, TRIM_WHITE);
    pushBoxFrame(solid, south, 0, 0.02, 7.75, 1.55, 3.76, 3.94, ROOF_SLATE);
    pushOrientedSteps(solid, south, 0, 6.6, 1.7, 4, 0.42, STONE);

    for (const side of [-1, 1]) {
      const terraceAlong = side * Math.min(12, south.length * 0.22);
      pushBoxFrame(solid, south, terraceAlong, -2.55, 7.2, 0.13, height + 0.04, height + 0.78, TRIM_WHITE);
      for (const end of [-1, 1]) {
        pushBoxFrame(solid, south, terraceAlong + end * 3.55, -2.55, 0.13, 2.25, height + 0.04, height + 0.78, TRIM_WHITE);
      }
    }
  }

  const north = northernmostEdge(edges);
  if (north) {
    pushGlassStairBay(solid, glazing, north, clamp(north.length * 0.52, 4.6, 6.2), 1.0, height - 3.1, 4.05);
  }

  const west = directionalEdge(edges, -1, 0);
  if (west) {
    const start = facadePoint3(west, -Math.min(13, west.length * 0.28), 0.62, 0.35);
    const end = facadePoint3(west, Math.min(7, west.length * 0.18), 0.62, 12.2);
    pushBeamBetween(solid, start, end, 0.2, TRIM_WHITE);
    const steps = 13;
    for (let step = 0; step < steps; step += 1) {
      const t = (step + 0.5) / steps;
      const along = -Math.min(13, west.length * 0.28) + (Math.min(7, west.length * 0.18) + Math.min(13, west.length * 0.28)) * t;
      const y = 0.35 + (12.2 - 0.35) * t;
      pushBoxFrame(solid, west, along, 0.46, 1.05, 0.34, y - 0.055, y + 0.055, STONE, false);
    }
    pushBoxFrame(solid, west, Math.min(7, west.length * 0.18) + 0.6, 0.18, 2.2, 1.05, 12.05, 12.32, STONE);
  }

  finishLandmark(group, "landmark-new-cabell-hall", cx, cz, solid, glazing, materials, {
    sixStoryBrickClassroomMass: true,
    northGlassCentralStair: true,
    southEntryPorch: true,
    southTopFloorTerraces: 2,
    westCourtyardExteriorStair: true,
    measuredFacade: false,
  }, [
    "https://facilities.virginia.edu/centennial/projects/new-cabell-hall-renovation",
    "https://www.ahfc.org/uvas-new-cabell-hall-renovation/",
    "https://artsandsciences.virginia.edu/news/opening-doors-cabell",
  ]);
}

export function buildFralinMuseumLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 30, 32, 0.5);
  const edges = collectFacadeEdges(ring);
  const wallHeight = 9.05;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wallHeight, Math.max(1.8, pad.skirtDepth));

  const front = directionalEdge(edges, 1, 0.2) ?? directionalEdge(edges, 1, 0);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528133",
      footprint: ring,
      height: wallHeight,
      kind: "landmark",
      roof: "hipped",
      material: "brick",
    }),
    footprint: ring,
    height: wallHeight,
    roof: "hipped",
    material: "brick",
    architecture: {
      ...baseArchitecture("classical-academic", "punched", "none"),
      floorPitch: 3.65,
      bayPitch: 3.4,
      windowWidth: 1.05,
      windowHeight: 1.75,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wallHeight, {
    skipEntrance: true,
    ...(front ? { frontEdgeIndex: front.index } : {}),
  });

  if (front) {
    const roof = projectedRoofRing(ring, front, 1.15);
    pushHipRoof(solid, roof.ring, wallHeight + 0.02, 2.35, ROOF_SLATE, ROOF_DARK);

    pushBoxFrame(solid, front, 0, 0.03, 7.15, 1.0, 0.32, 7.65, BRICK);
    pushBoxFrame(solid, front, 0, 0.03, 7.6, 1.12, 7.28, 7.72, TRIM_WHITE);
    pushOrientedPediment(solid, front, 0, 7.9, 7.72, 9.58, 1.15, COLUMN_WHITE);
    pushArchedWindow(solid, glazing, front, 0, 0.62, 2.35, 3.2);
    pushPanel(solid, front, 0, 1.55, 1.55, 2.05, 0.115, WINDOW_DARK, 0.72);
    for (const along of [-5.15, -2.15, 2.15]) {
      pushCircularWindow(solid, glazing, front, along, 5.65, 0.58);
    }
    for (const along of [-5.2, 5.2]) {
      pushSashWindow(solid, glazing, front, along, 2.88, 1.72, 3.05);
    }
    pushOrientedSteps(solid, front, 0, 6.2, 2.2, 5, 0.52, STONE);
  }

  finishLandmark(group, "landmark-fralin-museum", cx, cz, solid, glazing, materials, {
    neoclassicalEastFront: true,
    hippedSlateRoof: true,
    pedimentedEntranceBay: true,
    archedEntranceSurround: true,
    circularWindows: 3,
    measuredFacade: false,
  }, [
    "https://explore.lib.virginia.edu/exhibits/show/architecture-after-jefferson/item/341",
    "https://explore.lib.virginia.edu/files/original/000002985_0001_2037f0c37d.jpg",
  ]);
}

export function buildMemorialGymnasiumLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 34, 94, 0.5);
  const edges = collectFacadeEdges(ring);
  const wingHeight = 9.25;
  const centralHeight = 14.15;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wingHeight, Math.max(1.8, pad.skirtDepth));

  const east = directionalEdge(edges, 1, 0) ?? edges.reduce((best, edge) => (edge.length > (best?.length ?? -1) ? edge : best), undefined as FacadeFrame | undefined);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528512",
      footprint: ring,
      height: centralHeight,
      kind: "landmark",
      roof: "custom",
      material: "brick",
    }),
    footprint: ring,
    height: wingHeight,
    architecture: {
      ...baseArchitecture("classical-academic", "blank", "none"),
      floorPitch: 3.35,
      bayPitch: 5.6,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wingHeight, {
    skipEntrance: true,
    ...(east ? { frontEdgeIndex: east.index } : {}),
  });

  let archedWindows = 0;
  let sashWindows = 0;
  if (east) {
    const depth = 31;
    pushBoxFrame(solid, east, 0, -depth, 56, depth, wingHeight - 0.05, centralHeight, BRICK);
    const [roofCx, roofCz] = facadePoint(east, 0, -depth / 2);
    const roofRing: Vec2[] = [
      [roofCx - east.tx * 28 - east.nx * depth / 2, roofCz - east.tz * 28 - east.nz * depth / 2],
      [roofCx + east.tx * 28 - east.nx * depth / 2, roofCz + east.tz * 28 - east.nz * depth / 2],
      [roofCx + east.tx * 28 + east.nx * depth / 2, roofCz + east.tz * 28 + east.nz * depth / 2],
      [roofCx - east.tx * 28 + east.nx * depth / 2, roofCz - east.tz * 28 + east.nz * depth / 2],
    ];
    pushHipRoof(solid, roofRing, centralHeight, 1.75, ROOF_SLATE, ROOF_DARK);

    for (const along of [-27.5, -16.5, -5.5, 5.5, 16.5, 27.5]) {
      pushBoxFrame(solid, east, along, 0.02, 1.08, 0.52, 0.38, 12.15, COLUMN_WHITE);
      pushBoxFrame(solid, east, along, 0.0, 1.46, 0.62, 11.62, 12.22, TRIM_WHITE);
      pushBoxFrame(solid, east, along, 0.0, 1.32, 0.6, 0.34, 0.88, STONE);
    }

    for (const along of [-22, -11, 0, 11, 22]) {
      pushArchedWindow(solid, glazing, east, along, 3.25, 8.15, 5.9);
      pushOrientedPediment(solid, east, along, 9.3, 12.35, 14.2, 0.18, TRIM_WHITE);
      pushPanel(solid, east, along, 1.75, 2.0, 2.3, 0.12, WINDOW_DARK, 0.7);
      archedWindows += 1;
    }
    pushPanel(solid, east, 0, 1.58, 2.15, 2.5, 0.14, WINDOW_DARK, 0.66);
    pushOrientedSteps(solid, east, 0, 5.4, 1.7, 4, 0.38, STONE);

    for (const side of [-1, 1]) {
      for (const along of [32.5, 37.5, 42.5]) {
        for (const centerY of [2.55, 6.25]) {
          pushSashWindow(solid, glazing, east, side * along, centerY, 0.92, 1.38);
          sashWindows += 1;
        }
      }
    }
  }

  finishLandmark(group, "landmark-memorial-gymnasium", cx, cz, solid, glazing, materials, {
    eastNamelessFieldFacade: true,
    giantEngagedColumnBays: 5,
    archedWindows,
    pedimentedBays: 5,
    wingSashWindows: sashWindows,
    slateRoofscape: true,
    measuredFacade: false,
  }, [
    "https://explore.lib.virginia.edu/items/show/200",
    "https://explore.lib.virginia.edu/items/show/335",
    "https://explore.lib.virginia.edu/files/original/000002992_0001_f03bccce4d.jpg",
    "https://explore.lib.virginia.edu/files/original/000002993_0001_83855f541f.jpg",
  ]);
}

export function buildMcIntireAmphitheatreLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const ring = localRing(building, cx, cz, 46, 10, 0.5);
  const edges = collectFacadeEdges(ring);
  const wallHeight = 6.5;
  const pavilionHeight = building?.height ?? 8.3;
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { skirtDepth: 1.8 };
  const solid = createSink();
  const glazing = createSink();
  pushBaseShell(solid, ring, wallHeight, Math.max(1.8, pad.skirtDepth), MCINTIRE_STUCCO, MCINTIRE_STUCCO_DARK);

  const stageFront = directionalEdge(edges, 0, -1);
  const detailed: WorldBuilding = {
    ...(building ?? {
      id: "w44528583",
      footprint: ring,
      height: pavilionHeight,
      kind: "landmark",
      roof: "flat",
      material: "concrete",
    }),
    footprint: ring,
    height: wallHeight,
    material: "concrete",
    architecture: {
      ...baseArchitecture("classical-academic", "blank", "none"),
      floorPitch: 3.1,
      bayPitch: 4.8,
    },
  };
  pushBuildingArchitecture(solid, glazing, detailed, ring, wallHeight, {
    skipEntrance: true,
    ...(stageFront ? { frontEdgeIndex: stageFront.index } : {}),
  });

  let recessedPanels = 0;
  for (const edge of edges) {
    if (edge.nz > -0.65 || edge.length < 5) continue;
    const count = Math.max(1, Math.floor(edge.length / 5.4));
    for (let index = 0; index < count; index += 1) {
      const along = (index - (count - 1) / 2) * Math.min(4.4, edge.length / Math.max(1, count));
      pushPanel(solid, edge, along, 3.55, 1.58, 5.15, 0.045, MCINTIRE_STUCCO_DARK, 0.9);
      pushPanel(solid, edge, along, 3.47, 1.18, 4.72, 0.078, STAGE_RECESS, 0.82);
      pushPanel(solid, edge, along, 6.12, 1.7, 0.18, 0.096, TRIM_WHITE, 0.92);
      recessedPanels += 1;
    }
  }

  if (stageFront) {
    let minU = Infinity;
    let maxU = -Infinity;
    for (const [x, z] of ring) {
      const u = (x - stageFront.x) * stageFront.tx + (z - stageFront.z) * stageFront.tz;
      minU = Math.min(minU, u);
      maxU = Math.max(maxU, u);
    }
    const depth = 8.2;
    for (const along of [minU + 3.55, maxU - 3.55]) {
      pushBoxFrame(solid, stageFront, along, -depth, 7.1, depth, wallHeight - 0.04, pavilionHeight, MCINTIRE_STUCCO);
      pushBoxFrame(solid, stageFront, along, -depth - 0.05, 7.45, depth + 0.16, pavilionHeight - 0.02, pavilionHeight + 0.18, TRIM_WHITE);
      for (const side of [-1, 1]) {
        pushBoxFrame(solid, stageFront, along + side * 3.18, 0.02, 0.36, 0.26, 0.45, pavilionHeight - 0.18, MCINTIRE_STUCCO_DARK, false);
      }
    }
  }

  finishLandmark(group, "landmark-mcintire-amphitheatre", cx, cz, solid, glazing, materials, {
    classicalSkeneWall: true,
    steppedSkeneEndPavilions: 2,
    stageFacingRecessedPanels: recessedPanels,
    blankOpenAirStageStructure: true,
    inventedFenestration: false,
    measuredFacade: false,
  }, [
    "https://explore.lib.virginia.edu/items/show/136",
    "https://explore.lib.virginia.edu/files/original/iv-11_000003490_0003_ae00977eb7.jpg",
    "https://uvamagazine.org/photos/mcintire_amphitheatre",
    "https://theatreconsultants.org/downloads/challenge-2021/UVA-ASTC-Final-Presentation-2021-sml.pdf",
  ]);
}
