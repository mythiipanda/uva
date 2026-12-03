import type { Vec2 } from "../../src/types/world";

export const METERS_PER_DEGREE_LAT = 111_320;

export interface GeoOrigin {
  lat: number;
  lon: number;
}

export function metersPerDegreeLon(originLat: number): number {
  return METERS_PER_DEGREE_LAT * Math.cos((originLat * Math.PI) / 180);
}

export function projectPoint(lat: number, lon: number, origin: GeoOrigin): Vec2 {
  const x = (lon - origin.lon) * metersPerDegreeLon(origin.lat);
  const z = (origin.lat - lat) * METERS_PER_DEGREE_LAT;
  return [x, z];
}

export function unprojectPoint(x: number, z: number, origin: GeoOrigin): GeoOrigin {
  return {
    lat: origin.lat - z / METERS_PER_DEGREE_LAT,
    lon: origin.lon + x / metersPerDegreeLon(origin.lat),
  };
}

export function quantize(value: number, step = 0.1): number {
  return Math.round(value / step) * step;
}

export function quantizeRing(ring: Vec2[], step = 0.1): Vec2[] {
  return ring.map(([x, z]): Vec2 => [quantize(x, step), quantize(z, step)]);
}

export function signedRingArea(ring: Vec2[]): number {
  let area = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area / 2;
}

export function ringCentroid(ring: Vec2[]): Vec2 {
  let cx = 0;
  let cz = 0;
  let twiceArea = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i];
    const b = ring[(i + 1) % ring.length];
    if (!a || !b) continue;
    const cross = a[0] * b[1] - b[0] * a[1];
    twiceArea += cross;
    cx += (a[0] + b[0]) * cross;
    cz += (a[1] + b[1]) * cross;
  }
  if (Math.abs(twiceArea) < 1e-9) {
    let sx = 0;
    let sz = 0;
    for (const p of ring) {
      sx += p[0];
      sz += p[1];
    }
    const n = Math.max(ring.length, 1);
    return [sx / n, sz / n];
  }
  return [cx / (3 * twiceArea), cz / (3 * twiceArea)];
}

export function pointInRing(point: Vec2, ring: Vec2[]): boolean {
  const [px, pz] = point;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const a = ring[i];
    const b = ring[j];
    if (!a || !b) continue;
    const [ax, az] = a;
    const [bx, bz] = b;
    if (az > pz !== bz > pz && px < ((bx - ax) * (pz - az)) / (bz - az) + ax) {
      inside = !inside;
    }
  }
  return inside;
}

export function dropClosingDuplicate(ring: Vec2[]): Vec2[] {
  const first = ring[0];
  const last = ring[ring.length - 1];
  if (first && last && first[0] === last[0] && first[1] === last[1]) {
    return ring.slice(0, -1);
  }
  return ring;
}
