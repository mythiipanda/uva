import type * as THREE from "three";
import type { PlayerTransform, QualityLevel, Season } from "@/types/game";
import type { WorldSnapshot } from "@/types/world";

export interface DisposableSystem {
  dispose(): void;
}

export interface WorldViewContext {
  cameraX?: number;
  cameraZ?: number;
  resolutionScale?: number;
  cameraFocalPixels?: number;
}

export interface WorldRenderSystem extends DisposableSystem {
  readonly group: THREE.Group;
  update(elapsedSeconds: number, quality: QualityLevel, season: Season, view?: WorldViewContext): void;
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
  /** `feetY` lets a collider stop blocking once the mover is already at or
   * above its top surface, so rooftops and wall crowns stay walkable. */
  resolveCircle(x: number, z: number, radius: number, feetY?: number): CollisionHit[];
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
  teleport(x: number, z: number, yaw?: number, groundY?: number): void;
}

export interface WorldSystems {
  world: WorldSnapshot;
  render: WorldRenderSystem;
  collision: CollisionSystem;
}
