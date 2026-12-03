import type { CollisionSystem } from "@/game/core/systems";

const VEHICLE_SURFACE_STEP_UP = 8;

type DownRaycaster = Pick<CollisionSystem, "raycastDown">;

function terrainHeight(raycaster: DownRaycaster, x: number, z: number): number {
  return raycaster.raycastDown(x, z, Number.NEGATIVE_INFINITY) ?? 0;
}

export function sampleNpcGround(raycaster: DownRaycaster, x: number, z: number): number {
  const terrainY = terrainHeight(raycaster, x, z);
  return raycaster.raycastDown(x, z, terrainY) ?? terrainY;
}

export function sampleVehicleGround(raycaster: DownRaycaster, x: number, z: number): number {
  const terrainY = terrainHeight(raycaster, x, z);
  return raycaster.raycastDown(x, z, terrainY + VEHICLE_SURFACE_STEP_UP) ?? terrainY;
}
