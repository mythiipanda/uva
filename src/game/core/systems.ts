import type * as THREE from "three";
import type { PlayerTransform, QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";

export interface DisposableSystem {
  dispose(): void;
}

export interface WorldRenderSystem extends DisposableSystem {
  readonly group: THREE.Group;
  update(elapsedSeconds: number, quality: QualityLevel, season: Season, cameraX?: number, cameraZ?: number): void;
}

export interface CollisionHit {
  x: number;
  z: number;
  normalX: number;
  normalZ: number;
  depth: number;
  id: string;
}

export interface CollisionSystem extends DisposableSystem {
  resolveCircle(x: number, z: number, radius: number): CollisionHit[];
  raycastDown(x: number, z: number, fromY: number): number | null;
}

export interface InputFrame {
  moveX: number;
  moveZ: number;
  sprint: boolean;
  jumpPressed: boolean;
  jumpHeld: boolean;
  interactPressed: boolean;
  primaryActionPressed: boolean;
  cameraDeltaX: number;
  cameraDeltaY: number;
}

export interface PlayerControllerSystem extends DisposableSystem {
  readonly transform: PlayerTransform;
  update(dt: number, input: InputFrame, collision: CollisionSystem): void;
  teleport(x: number, z: number, yaw?: number): void;
}

export interface WorldSystems {
  world: WorldSnapshot;
  render: WorldRenderSystem;
  collision: CollisionSystem;
}
