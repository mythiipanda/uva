import * as THREE from "three";
import { buildGeometry, createSink, type GeometrySink } from "../render/merge";

export type ChunkSlot = "solid" | "water" | "window";

export interface BuiltChunkCell {
  /** World-space center of the cell. */
  x: number;
  z: number;
  /** Meshes that were emitted for this cell, keyed by slot. */
  meshes: Partial<Record<ChunkSlot, THREE.Mesh>>;
}

export interface ChunkSinkSnapshot {
  key: string;
  slot: ChunkSlot;
  sink: GeometrySink;
}

export class ChunkBuilder {
  private readonly size: number;
  private readonly sinks = new Map<string, Map<ChunkSlot, GeometrySink>>();

  constructor(size = 128) {
    this.size = size;
  }

  get cellSize(): number {
    return this.size;
  }

  keyFor(x: number, z: number): string {
    return `${Math.floor(x / this.size)},${Math.floor(z / this.size)}`;
  }

  sinkFor(x: number, z: number, slot: ChunkSlot): GeometrySink {
    const key = this.keyFor(x, z);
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

  /** Canonical insertion-order view used by construction reducers. This does
   * not copy geometry; callers invoke it only after the owning generation
   * stage has finished appending to the builder. */
  snapshotSinks(): ChunkSinkSnapshot[] {
    const snapshots: ChunkSinkSnapshot[] = [];
    for (const [key, slots] of this.sinks) {
      for (const [slot, sink] of slots) snapshots.push({ key, slot, sink });
    }
    return snapshots;
  }

  build(materials: Record<ChunkSlot, THREE.Material>): { group: THREE.Group; triangles: number; cells: BuiltChunkCell[] } {
    const group = new THREE.Group();
    group.name = "world-chunks";
    const cells: BuiltChunkCell[] = [];
    let triangles = 0;
    for (const [key, slots] of this.sinks) {
      const cell = new THREE.Group();
      cell.name = `chunk-${key}`;
      const built: BuiltChunkCell = { x: 0, z: 0, meshes: {} };
      const comma = key.indexOf(",");
      built.x = (Number(key.slice(0, comma)) + 0.5) * this.size;
      built.z = (Number(key.slice(comma + 1)) + 0.5) * this.size;
      for (const [slot, sink] of slots) {
        if (sink.triangleCount === 0) continue;
        const mesh = new THREE.Mesh(buildGeometry(sink), materials[slot]);
        mesh.name = `chunk-${key}-${slot}`;
        mesh.castShadow = slot === "solid";
        mesh.receiveShadow = true;
        cell.add(mesh);
        built.meshes[slot] = mesh;
        triangles += sink.triangleCount;
      }
      cells.push(built);
      group.add(cell);
    }
    return { group, triangles, cells };
  }
}
