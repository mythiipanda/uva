import * as THREE from "three";
import { createNpcObject, npcVisualAssetStats, syncNpcObject } from "../src/game/npc/factories";
import type { NpcActivity, NpcKind, NpcState } from "../src/game/npc/types";

interface Cost {
  objects: number;
  meshes: number;
  triangles: number;
  geometries: number;
  materials: number;
}

interface CostReport {
  allocated: Cost;
  detailVisible: Cost;
  silhouetteVisible: Cost;
}

const ACTIVITIES: Record<NpcKind, NpcActivity> = {
  walker: "walking",
  sitter: "sitting",
  frisbee: "playing",
  singer: "singing",
  shuttle: "driving",
  mascot: "wandering",
  jogger: "jogging",
  heckler: "taunting",
};

function measure(root: THREE.Object3D, visibleOnly: boolean): Cost {
  let objects = 0;
  let meshes = 0;
  let triangles = 0;
  const geometries = new Set<string>();
  const materials = new Set<string>();

  const visit = (object: THREE.Object3D, parentVisible: boolean): void => {
    const visible = parentVisible && object.visible;
    if (!visibleOnly || visible) {
      objects += 1;
      if (object instanceof THREE.Mesh) {
        meshes += 1;
        const position = object.geometry.getAttribute("position");
        triangles += object.geometry.index ? object.geometry.index.count / 3 : position.count / 3;
        geometries.add(object.geometry.uuid);
        const objectMaterials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of objectMaterials) materials.add(material.uuid);
      }
    }
    for (const child of object.children) visit(child, visible);
  };

  visit(root, true);
  return { objects, meshes, triangles, geometries: geometries.size, materials: materials.size };
}

function speedForKind(kind: NpcKind): number {
  if (kind === "jogger") return 3.1;
  if (kind === "mascot") return 1.8;
  if (kind === "heckler") return 1.6;
  if (kind === "shuttle") return 7.5;
  return 1.5;
}

function sampleNpc(kind: NpcKind, serial: number): NpcState {
  return {
    id: `npc-${serial}`,
    kind,
    x: 0,
    z: 0,
    heading: 0,
    speed: speedForKind(kind),
    activity: ACTIVITIES[kind],
    phase: 0,
  };
}

function objectAtLod(kind: NpcKind, serial: number, cameraDistance: number): { object: THREE.Group; npc: NpcState } {
  const npc = sampleNpc(kind, serial);
  const object = createNpcObject(npc);
  syncNpcObject(object, npc, 0, 0, cameraDistance);
  return { object, npc };
}

function usesStrideVariants(kind: NpcKind): boolean {
  return kind === "walker" || kind === "jogger" || kind === "mascot";
}

function warmStrideVariants(object: THREE.Group, npc: NpcState, serial: number, cameraDistance: number): void {
  if (!usesStrideVariants(npc.kind) || cameraDistance >= 45) return;
  for (let phase = 0; phase <= 12; phase += 0.19) {
    npc.phase = phase;
    syncNpcObject(object, npc, phase / 60, 0, cameraDistance);
  }
  npc.phase = serial * 0.73;
  syncNpcObject(object, npc, 13 / 60, 0, cameraDistance);
}

function measureKind(kind: NpcKind): CostReport {
  const allocated = measure(objectAtLod(kind, 0, 20).object, false);
  const detailVisible = measure(objectAtLod(kind, 0, 20).object, true);
  const silhouetteVisible = measure(objectAtLod(kind, 0, 60).object, true);
  return { allocated, detailVisible, silhouetteVisible };
}

function measureScene(counts: Partial<Record<NpcKind, number>>, cameraDistance: number, visibleOnly: boolean): Cost {
  const root = new THREE.Group();
  let serial = 0;
  for (const [kind, count] of Object.entries(counts) as [NpcKind, number][]) {
    for (let i = 0; i < count; i += 1) {
      const { object, npc } = objectAtLod(kind, serial, cameraDistance);
      warmStrideVariants(object, npc, serial, cameraDistance);
      root.add(object);
      serial += 1;
    }
  }
  return measure(root, visibleOnly);
}

function measureSyncCpu(counts: Partial<Record<NpcKind, number>>, frames = 1200): { npcs: number; frames: number; totalMs: number; microsecondsPerNpcFrame: number } {
  const entries: { object: THREE.Group; npc: NpcState }[] = [];
  let serial = 0;
  for (const [kind, count] of Object.entries(counts) as [NpcKind, number][]) {
    for (let i = 0; i < count; i += 1) {
      const sample = objectAtLod(kind, serial, 20);
      warmStrideVariants(sample.object, sample.npc, serial, 20);
      entries.push(sample);
      serial += 1;
    }
  }

  const started = performance.now();
  for (let frame = 0; frame < frames; frame += 1) {
    const elapsed = frame / 60;
    for (const { object, npc } of entries) {
      npc.phase += 0.065;
      npc.heading += 0.002;
      syncNpcObject(object, npc, elapsed, 0, 20);
    }
  }
  const totalMs = performance.now() - started;
  return {
    npcs: entries.length,
    frames,
    totalMs,
    microsecondsPerNpcFrame: (totalMs * 1000) / (entries.length * frames),
  };
}

const ambientCore: Partial<Record<NpcKind, number>> = {
  walker: 20,
  sitter: 6,
  frisbee: 2,
  singer: 5,
  jogger: 4,
  shuttle: 1,
};

const gameplayPeak: Partial<Record<NpcKind, number>> = {
  ...ambientCore,
  mascot: 3,
  heckler: 1,
};

const kinds: NpcKind[] = ["walker", "sitter", "frisbee", "singer", "jogger", "mascot", "heckler", "shuttle"];
const report = {
  units: {
    objects: "Object3D nodes",
    meshes: "THREE.Mesh nodes",
    triangles: "geometry triangles",
    geometries: "unique geometry instances",
    materials: "unique material instances",
  },
  perNpc: Object.fromEntries(kinds.map((kind) => [kind, measureKind(kind)])),
  ambientCoreWorstCase: {
    composition: ambientCore,
    detailVisible: measureScene(ambientCore, 20, true),
    silhouetteVisible: measureScene(ambientCore, 60, true),
    allocated: measureScene(ambientCore, 20, false),
  },
  gameplayPeakWorstCase: {
    composition: gameplayPeak,
    detailVisible: measureScene(gameplayPeak, 20, true),
    silhouetteVisible: measureScene(gameplayPeak, 60, true),
    allocated: measureScene(gameplayPeak, 20, false),
  },
  sharedCacheAfterWorstCase: npcVisualAssetStats(),
  ambientCoreDetailSyncCpu: measureSyncCpu(ambientCore),
};

console.log(JSON.stringify(report, null, 2));
