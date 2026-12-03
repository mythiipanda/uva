import type { Vec2, WorldSnapshot } from "@/types/world";
import { polygonDistance, signedArea } from "./geo";

function distancePointToSegment(px: number, pz: number, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const length2 = dx * dx + dz * dz;
  const t = length2 > 0 ? Math.max(0, Math.min(1, ((px - a[0]) * dx + (pz - a[1]) * dz) / length2)) : 0;
  const x = a[0] + dx * t;
  const z = a[1] + dz * t;
  return Math.hypot(px - x, pz - z);
}

export function entranceCirculationScore(world: Pick<WorldSnapshot, "lines" | "areas">, x: number, z: number): number {
  let pathScore = 0;
  for (const line of world.lines) {
    if (line.kind !== "path" && line.kind !== "road") continue;
    let nearest = Infinity;
    let length = 0;
    for (let i = 0; i + 1 < line.points.length; i += 1) {
      nearest = Math.min(nearest, distancePointToSegment(x, z, line.points[i]!, line.points[i + 1]!));
      length += Math.hypot(line.points[i + 1]![0] - line.points[i]![0], line.points[i + 1]![1] - line.points[i]![1]);
    }
    if (nearest < 10) pathScore += ((10 - nearest) * line.width * Math.min(length, 60)) / 10;
  }

  let plazaScore = 0;
  for (const area of world.areas) {
    if (area.kind !== "plaza") continue;
    const distance = polygonDistance(x, z, area.outline, area.holes ?? []);
    if (distance < 25) plazaScore += Math.abs(signedArea(area.outline)) / (1 + distance);
  }
  return pathScore + plazaScore;
}
