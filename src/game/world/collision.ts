import type { CollisionHit, CollisionSystem } from "@/game/core/systems";
import type { Vec2, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment, ensureCCW, pointInPolygon, polygonCentroid } from "./geo";
import { resolveBuildingHeight } from "./massing";

const CELL_SIZE = 32;
const WALL_HEIGHT = 1.6;
/** A mover whose feet are within this of a collider's crown counts as
 * standing on it: the sides stop pushing and the top stays walkable. */
const SURFACE_CLEARANCE = 0.12;

interface PolyCollider {
  id: string;
  points: Vec2[];
  cx: number;
  cz: number;
  radius: number;
  height: number;
}

interface SegCollider {
  id: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
  height: number;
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
}

export function createCollisionSystem(world: WorldSnapshot, options: CollisionOptions = {}): WorldCollisionSystem {
  const cellSize = options.cellSize ?? CELL_SIZE;
  const cells = new Map<string, Cell>();
  let colliderCount = 0;

  const cellFor = (x: number, z: number): Cell => {
    const key = `${Math.floor(x / cellSize)},${Math.floor(z / cellSize)}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { polys: [], segs: [] };
      cells.set(key, cell);
    }
    return cell;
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
    for (let x = minX; x <= maxX + cellSize; x += cellSize) {
      for (let z = minZ; z <= maxZ + cellSize; z += cellSize) {
        cellFor(x, z).polys.push(poly);
      }
    }
    colliderCount += 1;
  };

  const insertSeg = (seg: SegCollider): void => {
    const steps = Math.max(1, Math.ceil(Math.hypot(seg.bx - seg.ax, seg.bz - seg.az) / cellSize));
    for (let i = 0; i <= steps; i += 1) {
      const t = i / steps;
      cellFor(seg.ax + (seg.bx - seg.ax) * t, seg.az + (seg.bz - seg.az) * t).segs.push(seg);
    }
    colliderCount += 1;
  };

  for (const building of world.buildings) {
    if (building.footprint.length < 3) continue;
    const points = ensureCCW(building.footprint);
    const [cx, cz] = polygonCentroid(points);
    let radius = 0;
    for (const p of points) {
      radius = Math.max(radius, Math.hypot(p[0] - cx, p[1] - cz));
    }
    insertPoly({ id: building.id, points, cx, cz, radius, height: resolveBuildingHeight(building) });
  }

  for (const line of world.lines) {
    if (line.kind !== "wall" && line.kind !== "barrier") continue;
    const halfWidth = Math.max(0.3, line.width / 2);
    const height = line.kind === "wall" ? WALL_HEIGHT : WALL_HEIGHT * 0.8;
    for (let i = 0; i < line.points.length - 1; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      insertSeg({
        id: `${line.id}#${i}`,
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        halfWidth,
        height,
      });
    }
  }

  const scratchIds = new Set<string>();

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

  return {
    colliderCount,

    resolveCircle(x: number, z: number, radius: number, feetY = 0): CollisionHit[] {
      const hits: CollisionHit[] = [];
      scratchIds.clear();
      gather(x, z, radius + 2, (cell) => {
        for (const poly of cell.polys) {
          if (feetY + SURFACE_CLEARANCE >= poly.height) continue;
          if (scratchIds.has(poly.id)) continue;
          scratchIds.add(poly.id);
          if (Math.hypot(x - poly.cx, z - poly.cz) > radius + poly.radius + 1) continue;
          const inside = pointInPolygon(x, z, poly.points);
          let bestD2 = Infinity;
          let bestNx = 0;
          let bestNz = 0;
          for (let i = 0; i < poly.points.length; i += 1) {
            const a = poly.points[i]!;
            const b = poly.points[(i + 1) % poly.points.length]!;
            const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
            if (close.d2 < bestD2) {
              bestD2 = close.d2;
              const ex = b[0] - a[0];
              const ez = b[1] - a[1];
              const len = Math.hypot(ex, ez) || 1;
              if (inside) {
                bestNx = ez / len;
                bestNz = -ex / len;
              } else {
                const dx = x - close.x;
                const dz = z - close.z;
                const dl = Math.hypot(dx, dz) || 1;
                bestNx = dx / dl;
                bestNz = dz / dl;
              }
            }
          }
          const dist = Math.sqrt(bestD2);
          if (inside) {
            hits.push({ x, z, normalX: bestNx, normalZ: bestNz, depth: radius + dist, id: poly.id });
          } else if (dist < radius) {
            hits.push({ x, z, normalX: bestNx, normalZ: bestNz, depth: radius - dist, id: poly.id });
          }
        }
        for (const seg of cell.segs) {
          if (feetY + SURFACE_CLEARANCE >= seg.height) continue;
          if (scratchIds.has(seg.id)) continue;
          scratchIds.add(seg.id);
          const close = closestPointOnSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
          const reach = radius + seg.halfWidth;
          if (close.d2 >= reach * reach) continue;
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
          hits.push({ x, z, normalX: nx, normalZ: nz, depth: reach - dist, id: seg.id });
        }
      });
      return hits;
    },

    raycastDown(x: number, z: number, fromY: number): number | null {
      let ground = 0;
      let found = false;
      gather(x, z, 1, (cell) => {
        for (const poly of cell.polys) {
          if (pointInPolygon(x, z, poly.points) && poly.height <= fromY + 0.6 && poly.height > ground) {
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
