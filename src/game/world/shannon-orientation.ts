import type { Vec2 } from "@/types/world";

export interface ShannonFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

export function shannonFrameFromFootprint(ring: readonly Vec2[]): ShannonFrame {
  let bestLength = -1;
  let dx = 1;
  let dz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const ex = b[0] - a[0];
    const ez = b[1] - a[1];
    const length = Math.hypot(ex, ez);
    if (length > bestLength) {
      bestLength = length;
      dx = ex / length;
      dz = ez / length;
    }
  }
  if (dx < 0) {
    dx = -dx;
    dz = -dz;
  }
  return { ux: dx, uz: dz, vx: dz, vz: -dx };
}

export function shannonFrontDirection(ring: readonly Vec2[]): Vec2 | null {
  if (ring.length < 3) return null;
  const frame = shannonFrameFromFootprint(ring);
  return [frame.vx, frame.vz];
}
