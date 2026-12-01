import type { CollisionHit, CollisionSystem } from "@/game/core/systems";

export function createFlatCollision(groundY = 0): CollisionSystem {
  const hits: CollisionHit[] = [];
  return {
    resolveCircle(): CollisionHit[] {
      return hits;
    },
    raycastDown(): number | null {
      return groundY;
    },
    dispose(): void {},
  };
}
