import * as THREE from "three";
import { buildGeometry, createSink, type GeometrySink } from "../render/merge";

export type ChunkSlot = "solid" | "water" | "window";

export class ChunkBuilder {
  private readonly size: number;
  private readonly sinks = new Map<string, Map<ChunkSlot, GeometrySink>>();

  constructor(size = 256) {
    this.size = size;
  }

  sinkFor(x: number, z: number, slot: ChunkSlot): GeometrySink {
    const key = `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
    let slots = this.sinks.get(key);
    if (!slots) {
      slots = new Map();
      this.sinks.set(key, slots);
    }
    let sink = slots.get(slot);
    if (!sink) {
      sink = createSink();
      slots.set(slot, sink);
    }
    return sink;
  }

  get chunkCount(): number {
    return this.sinks.size;
  }

  build(materials: Record<ChunkSlot, THREE.Material>): { group: THREE.Group; triangles: number } {
    const group = new THREE.Group();
    group.name = "world-chunks";
    let triangles = 0;
    for (const [key, slots] of this.sinks) {
      const cell = new THREE.Group();
      cell.name = `chunk-${key}`;
      for (const [slot, sink] of slots) {
        if (sink.triangleCount === 0) continue;
        const mesh = new THREE.Mesh(buildGeometry(sink), materials[slot]);
        mesh.name = `chunk-${key}-${slot}`;
        mesh.castShadow = slot === "solid";
        mesh.receiveShadow = true;
        cell.add(mesh);
        triangles += sink.triangleCount;
      }
      group.add(cell);
    }
    return { group, triangles };
  }
}
