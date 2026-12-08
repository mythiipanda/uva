import { createHash } from "node:crypto";
import * as THREE from "three";
import type { WorldRenderer } from "../index";
import type { WorldCollisionSystem } from "../collision";
import type { WorldSnapshot } from "@/types/world";

export interface CanonicalGeometryFingerprint {
  attributeCount: number;
  vertexCount: number;
  indexCount: number;
  indexType: string;
  positionSha256: string;
  normalSha256: string;
  colorSha256: string;
  indexSha256: string;
  boundingSphere: [number, number, number, number] | null;
}

export interface CanonicalObjectFingerprint {
  name: string;
  type: string;
  childIndex: number;
  matrixAutoUpdate: boolean;
  visible: boolean;
  position: [number, number, number];
  quaternion: [number, number, number, number];
  scale: [number, number, number];
  castShadow: boolean;
  receiveShadow: boolean;
  material?: Record<string, unknown>;
  geometry?: CanonicalGeometryFingerprint;
  instanceCount?: number;
  instanceMatrixSha256?: string;
  instanceColorSha256?: string;
  children: CanonicalObjectFingerprint[];
}

function hashArrayView(view: ArrayBufferView | undefined): string {
  const hash = createHash("sha256");
  if (view && view.byteLength > 0) hash.update(Buffer.from(view.buffer, view.byteOffset, view.byteLength));
  return hash.digest("hex");
}

function vector3Parts(vector: THREE.Vector3): [number, number, number] {
  return [vector.x, vector.y, vector.z];
}

function materialFingerprint(material: THREE.Material | THREE.Material[] | undefined): Record<string, unknown> | undefined {
  if (!material || Array.isArray(material)) {
    return material?.map((entry) => materialFingerprint(entry)) as unknown as Record<string, unknown> | undefined;
  }
  const colored = material as THREE.Material & { color?: THREE.Color; emissive?: THREE.Color; vertexColors?: boolean; opacity?: number };
  return {
    type: material.type,
    name: material.name,
    vertexColors: colored.vertexColors === true,
    transparent: material.transparent,
    opacity: colored.opacity,
    side: material.side,
    color: colored.color ? [colored.color.r, colored.color.g, colored.color.b] : undefined,
    emissive: colored.emissive ? [colored.emissive.r, colored.emissive.g, colored.emissive.b] : undefined,
  };
}

export function fingerprintGeometry(geometry: THREE.BufferGeometry): CanonicalGeometryFingerprint {
  const position = geometry.getAttribute("position");
  const normal = geometry.getAttribute("normal");
  const color = geometry.getAttribute("color");
  const index = geometry.getIndex();
  const sphere = geometry.boundingSphere;
  return {
    attributeCount: Object.keys(geometry.attributes).length,
    vertexCount: position?.count ?? 0,
    indexCount: index?.count ?? 0,
    indexType: index ? index.array.constructor.name : "none",
    positionSha256: hashArrayView(position?.array as ArrayBufferView | undefined),
    normalSha256: hashArrayView(normal?.array as ArrayBufferView | undefined),
    colorSha256: hashArrayView(color?.array as ArrayBufferView | undefined),
    indexSha256: hashArrayView(index?.array as ArrayBufferView | undefined),
    boundingSphere: sphere ? [...vector3Parts(sphere.center), sphere.radius] : null,
  };
}

export function fingerprintObject(object: THREE.Object3D, childIndex = 0): CanonicalObjectFingerprint {
  const mesh = object as THREE.Mesh;
  const instanced = object as THREE.InstancedMesh;
  const isMesh = (object as { isMesh?: boolean }).isMesh === true || (object as { isPoints?: boolean }).isPoints === true;
  const result: CanonicalObjectFingerprint = {
    name: object.name,
    type: object.type,
    childIndex,
    matrixAutoUpdate: object.matrixAutoUpdate,
    visible: object.visible,
    position: vector3Parts(object.position),
    quaternion: [object.quaternion.x, object.quaternion.y, object.quaternion.z, object.quaternion.w],
    scale: vector3Parts(object.scale),
    castShadow: object.castShadow,
    receiveShadow: object.receiveShadow,
    children: object.children.map((child, index) => fingerprintObject(child, index)),
  };
  if (isMesh) {
    result.geometry = fingerprintGeometry(mesh.geometry);
    const material = materialFingerprint(mesh.material);
    if (material !== undefined) result.material = material;
  }
  if ((object as { isInstancedMesh?: boolean }).isInstancedMesh === true) {
    result.instanceCount = instanced.count;
    result.instanceMatrixSha256 = hashArrayView(instanced.instanceMatrix.array as ArrayBufferView);
    if (instanced.instanceColor) result.instanceColorSha256 = hashArrayView(instanced.instanceColor.array as ArrayBufferView);
  }
  return result;
}

export function fingerprintWorldRenderer(renderer: WorldRenderer): Record<string, unknown> {
  return {
    stats: renderer.stats,
    materialCount: renderer.materials.all.length,
    materials: renderer.materials.all.map((material) => materialFingerprint(material)),
    root: fingerprintObject(renderer.group),
  };
}

function canonicalHitValues(hits: readonly { x: number; z: number; normalX: number; normalZ: number; depth: number; id?: string }[]): unknown[] {
  return hits.map((hit) => [hit.id, hit.x, hit.z, hit.normalX, hit.normalZ, hit.depth]);
}

export function fingerprintCollisionSystem(collision: WorldCollisionSystem, world: WorldSnapshot): Record<string, unknown> {
  const probes: Array<[number, number]> = [];
  const minX = world.bounds.minX;
  const maxX = world.bounds.maxX;
  const minZ = world.bounds.minZ;
  const maxZ = world.bounds.maxZ;
  for (let ix = 0; ix < 17; ix += 1) {
    for (let iz = 0; iz < 17; iz += 1) {
      probes.push([minX + ((maxX - minX) * ix) / 16, minZ + ((maxZ - minZ) * iz) / 16]);
    }
  }
  probes.push([0, 0], [12.8, 0], [-120, 40], [180, -220], [-300, 260]);
  return {
    colliderCount: collision.colliderCount,
    probes: probes.map(([x, z]) => ({
      x,
      z,
      raycastDown: collision.raycastDown(x, z, 500),
      resolveCircle: canonicalHitValues(collision.resolveCircle(x, z, 0.42, collision.raycastDown(x, z, 500) ?? 0)),
      resolveCapsule: canonicalHitValues(collision.resolveCapsule(x, z, 0.42, (collision.raycastDown(x, z, 500) ?? 0) + 0.1, (collision.raycastDown(x, z, 500) ?? 0) + 1.8)),
    })),
  };
}
