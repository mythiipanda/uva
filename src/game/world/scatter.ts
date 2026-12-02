import earcut from "earcut";
import type { Vec2 } from "@/types/world";
import { ensureCCW, mulberry32, signedArea } from "./geo";

export function samplePolygonUniform(outline: readonly Vec2[], count: number, seed: number): Vec2[] {
  if (count <= 0 || outline.length < 3) return [];
  const ring = ensureCCW(outline);
  const flat: number[] = [];
  for (const p of ring) flat.push(p[0], p[1]);
  const indices = earcut(flat, undefined, 2);
  if (indices.length < 3) return [];
  const weights: number[] = [];
  let total = 0;
  for (let i = 0; i + 2 < indices.length; i += 3) {
    const a = indices[i]! * 2;
    const b = indices[i + 1]! * 2;
    const c = indices[i + 2]! * 2;
    const area = Math.abs(
      (flat[b]! - flat[a]!) * (flat[c + 1]! - flat[a + 1]!) -
        (flat[c]! - flat[a]!) * (flat[b + 1]! - flat[a + 1]!),
    ) / 2;
    weights.push(area);
    total += area;
  }
  if (total <= 0) return [];
  const rng = mulberry32(seed);
  const out: Vec2[] = [];
  for (let sample = 0; sample < count; sample += 1) {
    let pick = rng() * total;
    let tri = 0;
    while (tri < weights.length - 1 && pick > weights[tri]!) {
      pick -= weights[tri]!;
      tri += 1;
    }
    const a = indices[tri * 3]! * 2;
    const b = indices[tri * 3 + 1]! * 2;
    const c = indices[tri * 3 + 2]! * 2;
    const r1 = Math.sqrt(rng());
    const r2 = rng();
    const wa = 1 - r1;
    const wb = r1 * (1 - r2);
    const wc = r1 * r2;
    out.push([
      flat[a]! * wa + flat[b]! * wb + flat[c]! * wc,
      flat[a + 1]! * wa + flat[b + 1]! * wb + flat[c + 1]! * wc,
    ]);
  }
  return out;
}

export function polygonArea(outline: readonly Vec2[]): number {
  return Math.abs(signedArea(outline));
}
