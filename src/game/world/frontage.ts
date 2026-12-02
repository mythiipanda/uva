import type { Vec2, WorldSnapshot } from "@/types/world";
import { ensureCCW } from "./geo";

const CELL_SIZE = 24;
const ACCESS_RADIUS = 18;
const ENTRANCE_RADIUS = 3.4;
const MIN_FRONTAGE_LENGTH = 5.2;

interface AccessSegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  width: number;
  road: boolean;
  stamp: number;
}

interface EntrancePoint {
  x: number;
  z: number;
  stamp: number;
}

export interface FrontageIndex {
  chooseEdgeIndex(ring: readonly Vec2[]): number | undefined;
}

function cellKey(cx: number, cz: number): string {
  return `${cx},${cz}`;
}

function clipSegmentRange(p: number, q: number, state: { t0: number; t1: number }): boolean {
  if (Math.abs(p) < 1e-12) return q >= 0;
  const t = q / p;
  if (p < 0) {
    if (t > state.t1) return false;
    if (t > state.t0) state.t0 = t;
  } else {
    if (t < state.t0) return false;
    if (t < state.t1) state.t1 = t;
  }
  return true;
}

function segmentIntersectsCell(segment: AccessSegment, cx: number, cz: number): boolean {
  const minX = cx * CELL_SIZE;
  const maxX = minX + CELL_SIZE;
  const minZ = cz * CELL_SIZE;
  const maxZ = minZ + CELL_SIZE;
  const state = { t0: 0, t1: 1 };
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  return (
    clipSegmentRange(-dx, segment.ax - minX, state) &&
    clipSegmentRange(dx, maxX - segment.ax, state) &&
    clipSegmentRange(-dz, segment.az - minZ, state) &&
    clipSegmentRange(dz, maxZ - segment.az, state)
  );
}

function insertSegment(grid: Map<string, AccessSegment[]>, segment: AccessSegment): void {
  const minX = Math.min(segment.ax, segment.bx);
  const maxX = Math.max(segment.ax, segment.bx);
  const minZ = Math.min(segment.az, segment.bz);
  const maxZ = Math.max(segment.az, segment.bz);
  const cx0 = Math.floor(minX / CELL_SIZE);
  const cx1 = Math.floor(maxX / CELL_SIZE);
  const cz0 = Math.floor(minZ / CELL_SIZE);
  const cz1 = Math.floor(maxZ / CELL_SIZE);
  for (let cx = cx0; cx <= cx1; cx += 1) {
    for (let cz = cz0; cz <= cz1; cz += 1) {
      if (!segmentIntersectsCell(segment, cx, cz)) continue;
      const key = cellKey(cx, cz);
      let bucket = grid.get(key);
      if (!bucket) {
        bucket = [];
        grid.set(key, bucket);
      }
      bucket.push(segment);
    }
  }
}

function insertPoint(grid: Map<string, EntrancePoint[]>, point: EntrancePoint): void {
  const key = cellKey(Math.floor(point.x / CELL_SIZE), Math.floor(point.z / CELL_SIZE));
  let bucket = grid.get(key);
  if (!bucket) {
    bucket = [];
    grid.set(key, bucket);
  }
  bucket.push(point);
}

function nearestOnSegment(
  px: number,
  pz: number,
  segment: AccessSegment,
): { distance2: number; x: number; z: number } {
  const dx = segment.bx - segment.ax;
  const dz = segment.bz - segment.az;
  const length2 = dx * dx + dz * dz;
  const t = length2 < 1e-8 ? 0 : Math.max(0, Math.min(1, ((px - segment.ax) * dx + (pz - segment.az) * dz) / length2));
  const x = segment.ax + dx * t;
  const z = segment.az + dz * t;
  const ox = px - x;
  const oz = pz - z;
  return { distance2: ox * ox + oz * oz, x, z };
}

export function createFrontageIndex(world: Pick<WorldSnapshot, "lines" | "points">): FrontageIndex {
  const segmentGrid = new Map<string, AccessSegment[]>();
  const entranceGrid = new Map<string, EntrancePoint[]>();

  for (const line of world.lines) {
    if (line.kind !== "road" && line.kind !== "path") continue;
    for (let i = 0; i + 1 < line.points.length; i += 1) {
      const a = line.points[i]!;
      const b = line.points[i + 1]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-5) continue;
      insertSegment(segmentGrid, {
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        width: line.width,
        road: line.kind === "road",
        stamp: -1,
      });
    }
  }

  for (const point of world.points) {
    if (point.kind !== "entrance") continue;
    insertPoint(entranceGrid, { x: point.position[0], z: point.position[1], stamp: -1 });
  }

  let stamp = 0;

  function scanSegments(x: number, z: number, radius: number, visit: (segment: AccessSegment) => void): void {
    stamp += 1;
    const mark = stamp;
    const cx0 = Math.floor((x - radius) / CELL_SIZE);
    const cx1 = Math.floor((x + radius) / CELL_SIZE);
    const cz0 = Math.floor((z - radius) / CELL_SIZE);
    const cz1 = Math.floor((z + radius) / CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const bucket = segmentGrid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const segment of bucket) {
          if (segment.stamp === mark) continue;
          segment.stamp = mark;
          visit(segment);
        }
      }
    }
  }

  function scanEntrances(x: number, z: number, radius: number, visit: (point: EntrancePoint) => boolean | void): boolean {
    stamp += 1;
    const mark = stamp;
    const cx0 = Math.floor((x - radius) / CELL_SIZE);
    const cx1 = Math.floor((x + radius) / CELL_SIZE);
    const cz0 = Math.floor((z - radius) / CELL_SIZE);
    const cz1 = Math.floor((z + radius) / CELL_SIZE);
    for (let cx = cx0; cx <= cx1; cx += 1) {
      for (let cz = cz0; cz <= cz1; cz += 1) {
        const bucket = entranceGrid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (const point of bucket) {
          if (point.stamp === mark) continue;
          point.stamp = mark;
          if (visit(point) === true) return true;
        }
      }
    }
    return false;
  }

  function ringCenterAndRadius(ring: readonly Vec2[], padding: number): { x: number; z: number; radius: number } {
    let cx = 0;
    let cz = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of ring) {
      cx += p[0];
      cz += p[1];
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
    cx /= ring.length;
    cz /= ring.length;
    return { x: cx, z: cz, radius: Math.hypot(maxX - minX, maxZ - minZ) / 2 + padding };
  }

  function entrancesNear(ring: readonly Vec2[]): EntrancePoint[] {
    const query = ringCenterAndRadius(ring, ENTRANCE_RADIUS);
    const points: EntrancePoint[] = [];
    scanEntrances(query.x, query.z, query.radius, (point) => {
      points.push(point);
    });
    return points;
  }

  function edgeHasMappedEntrance(
    entrances: readonly EntrancePoint[],
    ax: number,
    az: number,
    ux: number,
    uz: number,
    nx: number,
    nz: number,
    length: number,
  ): boolean {
    for (const point of entrances) {
      const rx = point.x - ax;
      const rz = point.z - az;
      const along = rx * ux + rz * uz;
      const outward = rx * nx + rz * nz;
      if (along >= -0.5 && along <= length + 0.5 && Math.abs(outward) <= 1.8) return true;
    }
    return false;
  }

  function nearestAccess(
    ax: number,
    az: number,
    ux: number,
    uz: number,
    nx: number,
    nz: number,
    length: number,
  ): { distance: number; road: boolean } | null {
    let bestDistance = Infinity;
    let bestRoad = false;
    const sx = ax + ux * length * 0.5;
    const sz = az + uz * length * 0.5;
    scanSegments(sx, sz, ACCESS_RADIUS, (segment) => {
      const nearest = nearestOnSegment(sx, sz, segment);
      const outward = (nearest.x - sx) * nx + (nearest.z - sz) * nz;
      if (outward < -0.2) return;
      const distance = Math.max(0, Math.sqrt(nearest.distance2) - segment.width * 0.5);
      if (distance < bestDistance) {
        bestDistance = distance;
        bestRoad = segment.road;
      }
    });
    return Number.isFinite(bestDistance) ? { distance: bestDistance, road: bestRoad } : null;
  }

  return {
    chooseEdgeIndex(ring: readonly Vec2[]): number | undefined {
      const ccw = ensureCCW(ring);
      const entrances = entrancesNear(ccw);
      let bestIndex: number | undefined;
      let bestScore = Infinity;
      for (let i = 0; i < ccw.length; i += 1) {
        const a = ccw[i]!;
        const b = ccw[(i + 1) % ccw.length]!;
        const dx = b[0] - a[0];
        const dz = b[1] - a[1];
        const length = Math.hypot(dx, dz);
        if (length < MIN_FRONTAGE_LENGTH) continue;
        const ux = dx / length;
        const uz = dz / length;
        const nx = uz;
        const nz = -ux;
        const mappedEntrance = edgeHasMappedEntrance(entrances, a[0], a[1], ux, uz, nx, nz, length);
        const access = nearestAccess(a[0], a[1], ux, uz, nx, nz, length);
        if (!mappedEntrance && (!access || access.distance > ACCESS_RADIUS - 1)) continue;
        const distance = access?.distance ?? 8;
        const lengthReward = Math.min(length, 24) * 0.22;
        const score = distance - lengthReward - (access?.road ? 0.35 : 0) - (mappedEntrance ? 20 : 0);
        if (score < bestScore) {
          bestScore = score;
          bestIndex = i;
        }
      }
      return bestIndex;
    },
  };
}
