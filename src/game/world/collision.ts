import type { CollisionHit, CollisionSystem } from "@/game/core/systems";
import type { Vec2, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment, ensureCCW, pointInPolygon, polygonCentroid, simplifyRing } from "./geo";
import { axisYaw, lawnAxis } from "./lawn";
import { resolveBuildingHeight } from "./massing";
import { createTerrainSampler, measureTerrainPad } from "./terrain-sampler";
import { isOHillRetainingLine, OHILL_RETAINING_WALL_HEIGHT } from "./districts/ohill";
import { createBetaBridgeCollisionVolumes, createBetaBridgeLayout } from "./landmarks/beta-bridge-layout";

const CELL_SIZE = 32;
const WALL_HEIGHT = 1.05;
const BARRIER_HEIGHT = 0.85;
/** A mover whose feet are within this of a collider's crown counts as
 * standing on it: the sides stop pushing and the top stays walkable. */
const SURFACE_CLEARANCE = 0.12;
const TERRAIN_COLLISION_STEP = 8;
const PASS_UNDER_BODY_HEIGHT = 2.0;

function densifyPoints(points: readonly Vec2[], maxStep: number, terrain?: ReturnType<typeof createTerrainSampler>): Vec2[] {
  if (points.length < 2) return [...points];
  const dense: Vec2[] = [points[0]!];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const midpointCell = terrain?.cellSizeAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) ?? 0;
    const spacing = midpointCell > 0 ? Math.min(maxStep, Math.max(2, midpointCell * 2)) : maxStep;
    const divisions = Math.max(1, Math.ceil(length / spacing));
    for (let division = 1; division <= divisions; division += 1) {
      const t = division / divisions;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return dense;
}

interface PolyCollider {
  id: string;
  points: Vec2[];
  holes: Vec2[][];
  cx: number;
  cz: number;
  radius: number;
  height: number;
  bottomY: number;
  passUnder?: boolean;
}

interface SegCollider {
  id: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
  height: number;
  bottomY: number;
}

interface Cell {
  polys: PolyCollider[];
  segs: SegCollider[];
}

export interface CollisionOptions {
  cellSize?: number;
}

export interface WorldCollisionSystem extends CollisionSystem {
  readonly colliderCount: number;
  resolveCapsule(x: number, z: number, radius: number, bottomY: number, topY: number): CollisionHit[];
}

function approximateHalfWidth(ring: readonly Vec2[]): number {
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
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

function regularRing(cx: number, cz: number, radius: number, sides: number): Vec2[] {
  const ring: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2;
    ring.push([cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius]);
  }
  return ring;
}

function boxRing(cx: number, cz: number, width: number, depth: number, yaw = 0): Vec2[] {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const ring: Vec2[] = [];
  for (const [x, z] of [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]] as const) {
    ring.push([cx + cos * x + sin * z, cz - sin * x + cos * z]);
  }
  return ring;
}

export function createCollisionSystem(world: WorldSnapshot, options: CollisionOptions = {}): WorldCollisionSystem {
  const cellSize = options.cellSize ?? CELL_SIZE;
  const axis = lawnAxis(world);
  const terrain = createTerrainSampler(world.terrain);
  const cells = new Map<string, Cell>();
  let colliderCount = 0;

  const cellFor = (cx: number, cz: number): Cell => {
    const key = `${cx},${cz}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { polys: [], segs: [] };
      cells.set(key, cell);
    }
    return cell;
  };

  const insertCells = (minX: number, minZ: number, maxX: number, maxZ: number, insert: (cell: Cell) => void): void => {
    const minCX = Math.floor(minX / cellSize);
    const maxCX = Math.floor(maxX / cellSize);
    const minCZ = Math.floor(minZ / cellSize);
    const maxCZ = Math.floor(maxZ / cellSize);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        insert(cellFor(cx, cz));
      }
    }
  };

  const insertPoly = (poly: PolyCollider): void => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of poly.points) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
    insertCells(minX, minZ, maxX, maxZ, (cell) => {
      cell.polys.push(poly);
    });
    colliderCount += 1;
  };

  const insertSeg = (seg: SegCollider): void => {
    insertCells(
      Math.min(seg.ax, seg.bx) - seg.halfWidth,
      Math.min(seg.az, seg.bz) - seg.halfWidth,
      Math.max(seg.ax, seg.bx) + seg.halfWidth,
      Math.max(seg.az, seg.bz) + seg.halfWidth,
      (cell) => {
        cell.segs.push(seg);
      },
    );
    colliderCount += 1;
  };

  for (const building of world.buildings) {
    if (building.footprint.length < 3) continue;
    const outer = ensureCCW(building.footprint);
    const [sourceCx, sourceCz] = polygonCentroid(outer);
    let points: Vec2[];
    let holes: Vec2[][] = [];
    if (building.landmarkId === "rotunda") {
      points = regularRing(sourceCx, sourceCz, 11.1, 24);
    } else if (building.landmarkId === "shannon-library") {
      const epsilon = 0.12;
      points = ensureCCW(simplifyRing(outer, epsilon));
      holes = (building.holes ?? [])
        .filter((hole) => hole.length >= 3)
        .map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
        .filter((hole) => hole.length >= 3);
    } else if (building.landmarkId === "john-paul-jones-arena") {
      points = regularRing(sourceCx, sourceCz, 60, 28);
    } else if (building.landmarkId === "old-cabell-hall" && axis) {
      let minX = Infinity;
      let maxX = -Infinity;
      let minZ = Infinity;
      let maxZ = -Infinity;
      for (const p of outer) {
        minX = Math.min(minX, p[0]);
        maxX = Math.max(maxX, p[0]);
        minZ = Math.min(minZ, p[1]);
        maxZ = Math.max(maxZ, p[1]);
      }
      points = boxRing(sourceCx, sourceCz, maxX - minX, maxZ - minZ, axisYaw(axis) + Math.PI);
    } else {
      const epsilon = building.landmarkId?.startsWith("pavilion-")
        ? 0
        : Math.min(0.5, Math.max(0.15, approximateHalfWidth(outer) * 0.04));
      points = ensureCCW(simplifyRing(outer, epsilon));
      if (!building.landmarkId?.startsWith("pavilion-")) {
        holes = (building.holes ?? [])
          .filter((hole) => hole.length >= 3)
          .map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
          .filter((hole) => hole.length >= 3);
      }
    }
    if (points.length < 3) continue;
    const [cx, cz] = polygonCentroid(points);
    let radius = 0;
    for (const p of points) {
      radius = Math.max(radius, Math.hypot(p[0] - cx, p[1] - cz));
    }
    const pad = measureTerrainPad(terrain, outer);
    insertPoly({
      id: building.id,
      points,
      holes,
      cx,
      cz,
      radius,
      height: pad.base + resolveBuildingHeight(building),
      bottomY: pad.base - pad.skirtDepth,
    });
  }

  if (world.landmarks.some((landmark) => landmark.id === "beta-bridge")) {
    const layout = createBetaBridgeLayout(terrain);
    for (const volume of createBetaBridgeCollisionVolumes(layout)) {
      const points = ensureCCW(volume.points);
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) {
        radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      }
      insertPoly({
        id: volume.id,
        points,
        holes: [],
        cx,
        cz,
        radius,
        height: volume.topY,
        bottomY: volume.bottomY,
        passUnder: volume.passUnder,
      });
    }
  }

  for (const line of world.lines) {
    if (line.kind !== "wall" && line.kind !== "barrier") continue;
    if (line.width <= 0) continue;
    const halfWidth = line.width / 2;
    const wallHeight = line.kind === "wall" ? (isOHillRetainingLine(line.id) ? OHILL_RETAINING_WALL_HEIGHT : WALL_HEIGHT) : BARRIER_HEIGHT;
    const collisionPoints = terrain.hasTerrain ? densifyPoints(line.points, TERRAIN_COLLISION_STEP, terrain) : line.points;
    for (let i = 0; i < collisionPoints.length - 1; i += 1) {
      const a = collisionPoints[i]!;
      const b = collisionPoints[i + 1]!;
      const groundA = terrain.sampleHeight(a[0], a[1]);
      const groundB = terrain.sampleHeight(b[0], b[1]);
      const ground = (groundA + groundB) / 2;
      insertSeg({
        id: `${line.id}#${i}`,
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        halfWidth,
        height: ground + wallHeight,
        bottomY: Math.min(groundA, groundB),
      });
    }
  }

  const scratchIds = new Set<string>();
  let boundaryD2 = Infinity;
  let boundaryNx = 0;
  let boundaryNz = 0;
  let boundaryCloseX = 0;
  let boundaryCloseZ = 0;

  const scanBoundary = (ring: readonly Vec2[], hole: boolean, x: number, z: number): void => {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const ex = b[0] - a[0];
      const ez = b[1] - a[1];
      const len = Math.hypot(ex, ez);
      if (len < 1e-6) continue;
      const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
      if (close.d2 < boundaryD2) {
        const outwardX = ez / len;
        const outwardZ = -ex / len;
        boundaryD2 = close.d2;
        boundaryCloseX = close.x;
        boundaryCloseZ = close.z;
        boundaryNx = hole ? -outwardX : outwardX;
        boundaryNz = hole ? -outwardZ : outwardZ;
      }
    }
  };

  const gather = (x: number, z: number, radius: number, cb: (cell: Cell) => void): void => {
    const minCX = Math.floor((x - radius) / cellSize);
    const maxCX = Math.floor((x + radius) / cellSize);
    const minCZ = Math.floor((z - radius) / cellSize);
    const maxCZ = Math.floor((z + radius) / cellSize);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const cell = cells.get(`${cx},${cz}`);
        if (cell) cb(cell);
      }
    }
  };

  const polyCircleHit = (poly: PolyCollider, x: number, z: number, radius: number): CollisionHit | null => {
    if (Math.hypot(x - poly.cx, z - poly.cz) > radius + poly.radius + 1) return null;
    const insideOuter = pointInPolygon(x, z, poly.points);
    let insideHole = false;
    for (const hole of poly.holes) {
      if (pointInPolygon(x, z, hole)) {
        insideHole = true;
        break;
      }
    }
    const inSolid = insideOuter && !insideHole;
    boundaryD2 = Infinity;
    boundaryNx = 0;
    boundaryNz = 0;
    scanBoundary(poly.points, false, x, z);
    for (const hole of poly.holes) {
      scanBoundary(hole, true, x, z);
    }
    if (boundaryD2 === Infinity) return null;
    const dist = Math.sqrt(boundaryD2);
    let nx = boundaryNx;
    let nz = boundaryNz;
    if (!inSolid) {
      const dx = x - boundaryCloseX;
      const dz = z - boundaryCloseZ;
      const dl = Math.hypot(dx, dz);
      if (dl > 1e-4) {
        nx = dx / dl;
        nz = dz / dl;
      }
    }
    if (inSolid) return { x, z, normalX: nx, normalZ: nz, depth: radius + dist, id: poly.id };
    if (dist < radius) return { x, z, normalX: nx, normalZ: nz, depth: radius - dist, id: poly.id };
    return null;
  };

  const segCircleHit = (seg: SegCollider, x: number, z: number, radius: number): CollisionHit | null => {
    const close = closestPointOnSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const reach = radius + seg.halfWidth;
    if (close.d2 >= reach * reach) return null;
    const dist = Math.sqrt(close.d2);
    let nx: number;
    let nz: number;
    if (dist > 1e-4) {
      nx = (x - close.x) / dist;
      nz = (z - close.z) / dist;
    } else {
      const ex = seg.bx - seg.ax;
      const ez = seg.bz - seg.az;
      const len = Math.hypot(ex, ez) || 1;
      nx = ez / len;
      nz = -ex / len;
    }
    return { x, z, normalX: nx, normalZ: nz, depth: reach - dist, id: seg.id };
  };

  const overlapsVertical = (bottomA: number, topA: number, bottomB: number, topB: number): boolean =>
    bottomA < topB && topA > bottomB;

  return {
    colliderCount,

    resolveCircle(x: number, z: number, radius: number, feetY = 0): CollisionHit[] {
      const hits: CollisionHit[] = [];
      scratchIds.clear();
      gather(x, z, radius, (cell) => {
        for (const poly of cell.polys) {
          if (poly.passUnder && feetY + PASS_UNDER_BODY_HEIGHT < poly.bottomY) continue;
          if (feetY + SURFACE_CLEARANCE >= poly.height) continue;
          if (scratchIds.has(poly.id)) continue;
          scratchIds.add(poly.id);
          const hit = polyCircleHit(poly, x, z, radius);
          if (hit) hits.push(hit);
        }
        for (const seg of cell.segs) {
          if (feetY + SURFACE_CLEARANCE >= seg.height) continue;
          if (scratchIds.has(seg.id)) continue;
          scratchIds.add(seg.id);
          const hit = segCircleHit(seg, x, z, radius);
          if (hit) hits.push(hit);
        }
      });
      return hits;
    },

    resolveCapsule(x: number, z: number, radius: number, bottomY: number, topY: number): CollisionHit[] {
      const hits: CollisionHit[] = [];
      scratchIds.clear();
      gather(x, z, radius, (cell) => {
        for (const poly of cell.polys) {
          if (!overlapsVertical(bottomY, topY, poly.bottomY, poly.height)) continue;
          if (scratchIds.has(poly.id)) continue;
          scratchIds.add(poly.id);
          const hit = polyCircleHit(poly, x, z, radius);
          if (hit) hits.push(hit);
        }
        for (const seg of cell.segs) {
          if (!overlapsVertical(bottomY, topY, seg.bottomY, seg.height)) continue;
          if (scratchIds.has(seg.id)) continue;
          scratchIds.add(seg.id);
          const hit = segCircleHit(seg, x, z, radius);
          if (hit) hits.push(hit);
        }
      });
      return hits;
    },

    raycastDown(x: number, z: number, fromY: number): number | null {
      let ground = terrain.sampleHeight(x, z);
      let found = true;
      gather(x, z, 0, (cell) => {
        for (const poly of cell.polys) {
          if (!pointInPolygon(x, z, poly.points)) continue;
          let insideHole = false;
          for (const hole of poly.holes) {
            if (pointInPolygon(x, z, hole)) {
              insideHole = true;
              break;
            }
          }
          if (!insideHole && poly.height <= fromY + 0.6 && poly.height > ground) {
            ground = poly.height;
            found = true;
          }
        }
        for (const seg of cell.segs) {
          const close = closestPointOnSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
          if (close.d2 <= seg.halfWidth * seg.halfWidth && seg.height <= fromY + 0.6 && seg.height > ground) {
            ground = seg.height;
            found = true;
          }
        }
      });
      return found ? ground : 0;
    },

    dispose(): void {
      cells.clear();
    },
  };
}
