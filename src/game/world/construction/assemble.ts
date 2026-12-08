import * as THREE from "three";
import type { GeometryPayload } from "../../render/merge";
import { geometryFromPayload } from "../../render/merge";
import type { BuiltChunkCell, ChunkSlot } from "../chunks";
import type { ChunkOrderEvent } from "./protocol";

function eventOrder(a: ChunkOrderEvent, b: ChunkOrderEvent): number {
  return a.stage - b.stage || a.inputOrder - b.inputOrder || a.shard - b.shard || a.order - b.order;
}

export function canonicalChunkOrder(events: readonly ChunkOrderEvent[]): Array<{ key: string; slots: ChunkSlot[] }> {
  const byCell = new Map<string, ChunkOrderEvent[]>();
  for (const event of events) {
    const existing = byCell.get(event.key);
    if (existing) existing.push(event);
    else byCell.set(event.key, [event]);
  }
  const orderedKeys = [...byCell.entries()]
    .map(([key, cellEvents]) => ({ key, first: [...cellEvents].sort(eventOrder)[0]!, events: cellEvents }))
    .sort((a, b) => eventOrder(a.first, b.first));
  return orderedKeys.map(({ key, events }) => ({
    key,
    slots: [...events]
      .sort(eventOrder)
      .map((event) => event.slot)
      .filter((slot, index, slots) => slots.indexOf(slot) === index),
  }));
}

export function firstUseOrderEventsFromFragments(fragments: readonly import("./protocol").SerializedGeometrySinkFragment[]): ChunkOrderEvent[] {
  const firstBySink = new Map<string, ChunkOrderEvent>();
  for (const fragment of [...fragments].sort(eventOrder)) {
    const id = `${fragment.key}|${fragment.slot}`;
    if (firstBySink.has(id)) continue;
    firstBySink.set(id, {
      key: fragment.key,
      slot: fragment.slot,
      stage: fragment.stage,
      shard: fragment.shard,
      inputOrder: fragment.inputOrder,
      order: fragment.order,
    });
  }
  return [...firstBySink.values()];
}

const yieldAssemblyTask = (): Promise<void> => new Promise((resolve) => {
  if (typeof MessageChannel === "undefined") {
    setTimeout(resolve, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    resolve();
  };
  channel.port2.postMessage(null);
});

export interface CanonicalChunkAssembly {
  group: THREE.Group;
  triangles: number;
  cells: BuiltChunkCell[];
  chunkCount: number;
}

export type ReducedChunkPayloadSource =
  | ReadonlyMap<string, GeometryPayload>
  | ((id: string) => GeometryPayload | Promise<GeometryPayload>);

export async function assembleCanonicalChunks(
  orderEvents: readonly ChunkOrderEvent[],
  payloads: ReducedChunkPayloadSource,
  materials: Record<ChunkSlot, THREE.Material>,
  cellSize: number,
  shouldYield?: () => boolean,
): Promise<CanonicalChunkAssembly> {
  const group = new THREE.Group();
  group.name = "world-chunks";
  const cells: BuiltChunkCell[] = [];
  const ordered = canonicalChunkOrder(orderEvents);
  let triangles = 0;
  let assembledSinceYield = 0;
  for (const { key, slots } of ordered) {
    const cell = new THREE.Group();
    cell.name = `chunk-${key}`;
    const comma = key.indexOf(",");
    const built: BuiltChunkCell = {
      x: (Number(key.slice(0, comma)) + 0.5) * cellSize,
      z: (Number(key.slice(comma + 1)) + 0.5) * cellSize,
      meshes: {},
    };
    for (const slot of slots) {
      const id = `${key}|${slot}`;
      const payload = typeof payloads === "function" ? await payloads(id) : payloads.get(id);
      if (!payload) throw new Error(`missing reduced chunk payload ${key}/${slot}`);
      if (payload.triangleCount === 0) continue;
      const mesh = new THREE.Mesh(geometryFromPayload(payload), materials[slot]);
      mesh.name = `chunk-${key}-${slot}`;
      mesh.castShadow = slot === "solid";
      mesh.receiveShadow = true;
      cell.add(mesh);
      built.meshes[slot] = mesh;
      triangles += payload.triangleCount;
      assembledSinceYield += 1;
    }
    cells.push(built);
    group.add(cell);
    if (assembledSinceYield >= 32 && shouldYield?.() !== false) {
      assembledSinceYield = 0;
      await yieldAssemblyTask();
    }
  }
  return { group, triangles, cells, chunkCount: ordered.length };
}
