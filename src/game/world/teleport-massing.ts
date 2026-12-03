import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { ensureCCW, polygonCentroid } from "./geo";
import { axisYaw, lawnAxis, pavilionSpecs } from "./lawn";
import { ellipseRingInWorld, JPJ_ARENA_FRAME, planPoint, SCOTT_STADIUM_FRAME, type PlanFrame } from "./landmarks/athletic";
import { createBetaBridgeCollisionVolumes, createBetaBridgeLayout } from "./landmarks/beta-bridge-layout";
import { pavilionVisualAnchor, pavilionVisualDimensions } from "./landmarks/pavilion";
import { resolveBuildingHeight } from "./massing";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

export interface TeleportMassingVolume {
  id: string;
  landmarkId?: string;
  source: "building" | "landmark";
  points: Vec2[];
  holes: Vec2[][];
  bottomY: number;
  topY: number;
  standoff: number;
  cx: number;
  cz: number;
  radius: number;
}

export function teleportMassingVolumesForLandmark(volumes: readonly TeleportMassingVolume[], landmarkId: string): TeleportMassingVolume[] {
  const authored = volumes.filter((volume) => volume.source === "landmark" && volume.landmarkId === landmarkId);
  if (authored.length > 0) return authored;
  return volumes.filter((volume) => volume.source === "building" && volume.landmarkId === landmarkId);
}

function orientedPoint(cx: number, cz: number, yaw: number, x: number, z: number): Vec2 {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  return [cx + cos * x + sin * z, cz - sin * x + cos * z];
}

function orientedBoxRing(cx: number, cz: number, yaw: number, centerX: number, centerZ: number, width: number, depth: number): Vec2[] {
  const ring: Vec2[] = [];
  for (const [x, z] of [
    [-width / 2, -depth / 2],
    [width / 2, -depth / 2],
    [width / 2, depth / 2],
    [-width / 2, depth / 2],
  ] as const) {
    ring.push(orientedPoint(cx, cz, yaw, centerX + x, centerZ + z));
  }
  return ring;
}

function planBoxRing(
  cx: number,
  cz: number,
  frame: PlanFrame,
  centerU: number,
  centerV: number,
  widthU: number,
  widthV: number,
): Vec2[] {
  const ring: Vec2[] = [];
  for (const [u, v] of [
    [-widthU / 2, -widthV / 2],
    [widthU / 2, -widthV / 2],
    [widthU / 2, widthV / 2],
    [-widthU / 2, widthV / 2],
  ] as const) {
    const [x, z] = planPoint(frame, centerU + u, centerV + v);
    ring.push([cx + x, cz + z]);
  }
  return ring;
}

function ellipseRing(cx: number, cz: number, radiusX: number, radiusZ: number, sides: number): Vec2[] {
  const ring: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2;
    ring.push([cx + Math.cos(angle) * radiusX, cz + Math.sin(angle) * radiusZ]);
  }
  return ring;
}

function makeVolume(
  id: string,
  source: TeleportMassingVolume["source"],
  points: Vec2[],
  bottomY: number,
  topY: number,
  standoff: number,
  holes: Vec2[][] = [],
  landmarkId?: string,
): TeleportMassingVolume {
  const [cx, cz] = polygonCentroid(points);
  let radius = 0;
  for (const point of points) {
    radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
  }
  return { id, ...(landmarkId === undefined ? {} : { landmarkId }), source, points, holes, bottomY, topY, standoff, cx, cz, radius };
}

function padMeasure(terrain: TerrainSampler, building: WorldBuilding | undefined, x: number, z: number): { base: number; skirtDepth: number } {
  return building ? measureTerrainPad(terrain, ensureCCW(building.footprint)) : { base: terrain.sampleHeight(x, z), skirtDepth: 1.6 };
}

/**
 * Conservative horizontal massing used only for teleport placement. It is
 * deliberately distinct from the runtime collision set: players may walk under
 * open colonnades and the Beta Bridge deck, but a teleport arrival must appear
 * outside those structures rather than materializing underneath them.
 */
export function createTeleportMassingVolumes(world: WorldSnapshot, terrain: TerrainSampler): TeleportMassingVolume[] {
  const volumes: TeleportMassingVolume[] = [];
  const landmarks = new Map(world.landmarks.map((landmark) => [landmark.id, landmark]));
  const buildings = new Map<string, WorldBuilding>();
  for (const building of world.buildings) {
    if (building.landmarkId) buildings.set(building.landmarkId, building);
  }

  for (const building of world.buildings) {
    if (building.footprint.length < 3) continue;
    const outer = ensureCCW(building.footprint);
    const holes = (building.holes ?? [])
      .filter((hole) => hole.length >= 3)
      .map((hole) => ensureCCW(hole));
    const pad = measureTerrainPad(terrain, outer);
    volumes.push(makeVolume(
      `building:${building.id}`,
      "building",
      outer,
      pad.base - pad.skirtDepth,
      pad.base + resolveBuildingHeight(building),
      0.35,
      holes,
      building.landmarkId,
    ));
  }

  const axis = lawnAxis(world);
  if (axis) {
    for (const spec of pavilionSpecs(world, axis)) {
      const dimensions = pavilionVisualDimensions(spec);
      const anchor = pavilionVisualAnchor(spec, axis);
      const faceX = -spec.side * axis.dz;
      const faceZ = spec.side * axis.dx;
      const yaw = Math.atan2(faceX, faceZ);
      const back = -dimensions.depth / 2 - 0.45;
      const front = dimensions.depth / 2 + 4.25;
      const centerZ = (back + front) / 2;
      const base = spec.building
        ? measureTerrainPad(terrain, spec.building.footprint).base
        : terrain.sampleHeight(spec.cx, spec.cz);
      volumes.push(makeVolume(
        spec.id,
        "landmark",
        orientedBoxRing(anchor.cx, anchor.cz, yaw, 0, centerZ, dimensions.width + 0.9, front - back),
        base - 1.8,
        base + dimensions.height + 3.2,
        0.7,
        [],
        spec.id,
      ));
    }
  }

  const rotunda = landmarks.get("rotunda");
  if (rotunda) {
    const building = buildings.get("rotunda");
    const [cx, cz] = rotunda.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    volumes.push(makeVolume(
      "rotunda-terrace",
      "landmark",
      ellipseRing(cx, cz, 14.35, 14.35, 40),
      base - Math.max(2.1, pad.skirtDepth),
      base + 21.5,
      1,
      [],
      "rotunda",
    ));
    if (axis) {
      volumes.push(makeVolume(
        "rotunda-portico",
        "landmark",
        orientedBoxRing(cx, cz, axisYaw(axis), 0, 15.1, 17.8, 8.4),
        base - 0.4,
        base + 14.2,
        0.8,
        [],
        "rotunda",
      ));
    }
  }

  const cabell = landmarks.get("old-cabell-hall");
  if (cabell && axis) {
    const building = buildings.get("old-cabell-hall");
    const [cx, cz] = cabell.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    const yaw = axisYaw(axis) + Math.PI;
    volumes.push(makeVolume(
      "old-cabell-front",
      "landmark",
      orientedBoxRing(cx, cz, yaw, 0, 2.7, 69, 26.6),
      base - pad.skirtDepth,
      base + 14.3,
      0.8,
      [],
      "old-cabell-hall",
    ));
    volumes.push(makeVolume(
      "old-cabell-rear",
      "landmark",
      orientedBoxRing(cx, cz, yaw, 0, -18.3, 35.5, 23.2),
      base - pad.skirtDepth,
      base + 15.2,
      0.7,
      [],
      "old-cabell-hall",
    ));
  }

  const shannon = landmarks.get("shannon-library");
  const shannonBuilding = buildings.get("shannon-library");
  if (shannon && shannonBuilding?.footprint && shannonBuilding.footprint.length >= 3) {
    const outer = ensureCCW(shannonBuilding.footprint);
    const holes = (shannonBuilding.holes ?? [])
      .filter((hole) => hole.length >= 3)
      .map((hole) => ensureCCW(hole));
    const pad = measureTerrainPad(terrain, outer);
    volumes.push(makeVolume(
      "shannon-library",
      "landmark",
      outer,
      pad.base - pad.skirtDepth,
      pad.base + 20.5,
      0.8,
      holes,
      "shannon-library",
    ));
  }

  const arena = landmarks.get("john-paul-jones-arena");
  if (arena) {
    const building = buildings.get("john-paul-jones-arena");
    const [cx, cz] = building ? polygonCentroid(building.footprint) : arena.position;
    const pad = padMeasure(terrain, building, cx, cz);
    const base = pad.base;
    const bottom = base - Math.max(2.4, pad.skirtDepth);
    volumes.push(makeVolume(
      "john-paul-jones-arena-drum",
      "landmark",
      ellipseRingInWorld(cx, cz, JPJ_ARENA_FRAME, -5.3, 1.4, 62.8, 59.8, 64),
      bottom,
      base + 23.8,
      0.8,
      [],
      "john-paul-jones-arena",
    ));
    volumes.push(makeVolume(
      "john-paul-jones-arena-service-wing",
      "landmark",
      planBoxRing(cx, cz, JPJ_ARENA_FRAME, -5.3 + 78, 1.4 - 1, 51, 38),
      bottom,
      base + 11.3,
      0.7,
      [],
      "john-paul-jones-arena",
    ));
    volumes.push(makeVolume(
      "john-paul-jones-arena-south-dock",
      "landmark",
      planBoxRing(cx, cz, JPJ_ARENA_FRAME, -5.3 + 5, 1.4 + 59 + 7.2, 28, 9.5),
      base - 0.6,
      base + 5.0,
      0.5,
      [],
      "john-paul-jones-arena",
    ));
  }

  const stadium = landmarks.get("scott-stadium");
  if (stadium) {
    const [cx, cz] = stadium.position;
    const base = terrain.sampleHeight(cx, cz);
    volumes.push(makeVolume(
      "scott-stadium-bowl",
      "landmark",
      ellipseRingInWorld(cx, cz, SCOTT_STADIUM_FRAME, 0, -8, 85.2, 115.2, 72),
      base - 2.6,
      base + 22.4,
      0.8,
      [],
      "scott-stadium",
    ));
  }

  const bridge = landmarks.get("beta-bridge");
  if (bridge) {
    const layout = createBetaBridgeLayout(terrain);
    for (const volume of createBetaBridgeCollisionVolumes(layout)) {
      volumes.push(makeVolume(
        volume.id,
        "landmark",
        ensureCCW(volume.points),
        volume.bottomY,
        volume.topY,
        volume.id === "beta-bridge-deck" ? 0.7 : 0.5,
        [],
        "beta-bridge",
      ));
    }
  }

  return volumes;
}
