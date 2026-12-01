import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { polygonCentroid } from "./geo";

/**
 * The Lawn runs on a straight axis from the Rotunda down to Old Cabell Hall.
 * Landmarks, colonnades, and terraces all derive their orientation from this
 * axis rather than world axes.
 */
export interface LawnAxis {
  /** Axis origin (Rotunda position). */
  ox: number;
  oz: number;
  /** Unit direction toward Old Cabell Hall. */
  dx: number;
  dz: number;
  /** Axis length in meters. */
  length: number;
}

export function lawnAxis(world: WorldSnapshot): LawnAxis | null {
  const rotunda = world.landmarks.find((l) => l.id === "rotunda");
  const cabell = world.landmarks.find((l) => l.id === "old-cabell-hall") ?? world.landmarks.find((l) => l.id === "the-lawn");
  if (!rotunda || !cabell) return null;
  const dx = cabell.position[0] - rotunda.position[0];
  const dz = cabell.position[1] - rotunda.position[1];
  const length = Math.hypot(dx, dz);
  if (length < 1) return null;
  return { ox: rotunda.position[0], oz: rotunda.position[1], dx: dx / length, dz: dz / length, length };
}

/** Axis-space coordinates: t along the axis, l lateral (perp = (-dz, dx)). */
export function axisCoords(axis: LawnAxis, x: number, z: number): { t: number; l: number } {
  const rx = x - axis.ox;
  const rz = z - axis.oz;
  return { t: rx * axis.dx + rz * axis.dz, l: rx * -axis.dz + rz * axis.dx };
}

export function axisPoint(axis: LawnAxis, t: number, l: number): Vec2 {
  return [axis.ox + axis.dx * t + -axis.dz * l, axis.oz + axis.dz * t + axis.dx * l];
}

/** Yaw such that local +z maps to the axis direction. */
export function axisYaw(axis: LawnAxis): number {
  return Math.atan2(axis.dx, axis.dz);
}

export interface PavilionSpec {
  id: string;
  building: WorldBuilding | undefined;
  /** Centroid in world space. */
  cx: number;
  cz: number;
  /** Axis-space centroid. */
  t: number;
  l: number;
  /** Axis-space extent along the axis. */
  minT: number;
  maxT: number;
  /** Lateral edge nearest the axis (the colonnade-facing front). */
  frontL: number;
  /** Lateral edge farthest from the axis. */
  backL: number;
  /** Which side of the lawn: +1 east, -1 west. */
  side: 1 | -1;
  height: number;
}

/**
 * Collects the ten Lawn pavilions, preferring real building footprints and
 * falling back to a synthetic box around the landmark position when OSM data
 * lacks a matched footprint (e.g. Pavilion III).
 */
export function pavilionSpecs(world: WorldSnapshot, axis: LawnAxis): PavilionSpec[] {
  const specs: PavilionSpec[] = [];
  for (const landmark of world.landmarks) {
    if (!landmark.id.startsWith("pavilion-")) continue;
    const building = world.buildings.find((b) => b.landmarkId === landmark.id);
    const [cx, cz] = building ? polygonCentroid(building.footprint) : landmark.position;
    const c = axisCoords(axis, cx, cz);
    if (Math.abs(c.l) < 1e-3) continue;
    const side: 1 | -1 = c.l > 0 ? 1 : -1;
    let minT = Infinity;
    let maxT = -Infinity;
    let frontL = Infinity;
    let backL = -Infinity;
    if (building) {
      for (const p of building.footprint) {
        const pc = axisCoords(axis, p[0], p[1]);
        minT = Math.min(minT, pc.t);
        maxT = Math.max(maxT, pc.t);
        frontL = Math.min(frontL, pc.l * side);
        backL = Math.max(backL, pc.l * side);
      }
      frontL *= side;
      backL *= side;
    } else {
      minT = c.t - 8;
      maxT = c.t + 8;
      frontL = c.l - side * 8;
      backL = c.l + side * 8;
    }
    specs.push({
      id: landmark.id,
      building,
      cx,
      cz,
      t: c.t,
      l: c.l,
      minT,
      maxT,
      frontL,
      backL,
      side,
      height: building?.height ?? 9,
    });
  }
  specs.sort((a, b) => a.t - b.t);
  return specs;
}
