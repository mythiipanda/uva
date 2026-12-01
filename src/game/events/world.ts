import type { Vec2, WorldLandmark, WorldPoint } from "@/types/world";
import type { EventContext, GameplayWorld } from "./types";

export function distance2D(ax: number, az: number, bx: number, bz: number): number {
  return Math.hypot(ax - bx, az - bz);
}

export function landmarkById(world: GameplayWorld, id: string): WorldLandmark | undefined {
  return world.landmarks.find((landmark) => landmark.id === id);
}

export function pointById(world: GameplayWorld, id: string): WorldPoint | undefined {
  return world.points.find((point) => point.id === id);
}

/** A catalog position that prefers an anchored landmark, then an anchored
 * world point, then a raw coordinate fallback. `offset` nudges the result
 * so secrets sit beside their anchor rather than dead-center on it. */
export interface Anchor {
  landmarkId?: string;
  pointId?: string;
  at: Vec2;
  offset?: Vec2;
}

export function resolveAnchor(world: GameplayWorld, anchor: Anchor): Vec2 {
  let base = anchor.at;
  if (anchor.pointId) {
    const point = pointById(world, anchor.pointId);
    if (point) base = point.position;
    else if (anchor.landmarkId) {
      const landmark = landmarkById(world, anchor.landmarkId);
      if (landmark) base = landmark.position;
    }
  } else if (anchor.landmarkId) {
    const landmark = landmarkById(world, anchor.landmarkId);
    if (landmark) base = landmark.position;
  }
  const offset = anchor.offset ?? [0, 0];
  return [base[0] + offset[0], base[1] + offset[1]];
}

export interface AnchorRadius {
  position: Vec2;
  radius: number;
}

/** Resolve a landmark position and radius, falling back when absent. */
export function anchorRadius(
  world: GameplayWorld,
  landmarkId: string,
  fallback: AnchorRadius,
): AnchorRadius {
  const landmark = landmarkById(world, landmarkId);
  if (!landmark) return fallback;
  return { position: landmark.position, radius: landmark.radius };
}

/** True when the player is within a landmark's radius times scale. */
export function withinLandmark(
  world: GameplayWorld,
  ctx: EventContext,
  landmarkId: string,
  scale: number,
  fallback: AnchorRadius,
): boolean {
  const target = anchorRadius(world, landmarkId, fallback);
  return (
    distance2D(ctx.playerX, ctx.playerZ, target.position[0], target.position[1]) <=
    target.radius * scale
  );
}
