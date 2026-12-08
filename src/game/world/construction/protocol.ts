import type { ChunkSlot } from "../chunks";
import type { GeometryPayload } from "../../render/merge";

export const WORLD_CONSTRUCTION_SCHEMA_VERSION = 1;

export interface WorldInputFingerprint {
  byteLength: number;
  sha256: string;
}

export interface SerializedGeometrySinkFragment {
  stage: number;
  shard: number;
  inputOrder: number;
  order: number;
  key: string;
  slot: ChunkSlot;
  positions: Float64Array;
  normals: Float64Array;
  colors: Float64Array;
  triangleCount: number;
}

export interface ChunkOrderEvent {
  key: string;
  slot: ChunkSlot;
  stage: number;
  shard: number;
  inputOrder: number;
  order: number;
}

export interface ChunkGenerationResult {
  fragments: SerializedGeometrySinkFragment[];
  orderEvents: ChunkOrderEvent[];
}

export interface TerrainHardscapeResult extends ChunkGenerationResult {
  colonnadeSpots: Array<[number, number]>;
  userData: Record<string, unknown>;
}

export interface ReducedChunkResult {
  key: string;
  slot: ChunkSlot;
  payload: GeometryPayload;
}

export interface ReduceChunkJob {
  key: string;
  slot: ChunkSlot;
  fragments: SerializedGeometrySinkFragment[];
}

export type HeightfieldGridKind = "outer" | "inner";

export interface HeightfieldTileJob {
  grid: HeightfieldGridKind;
  tx: number;
  tz: number;
  widthCells: number;
  depthCells: number;
  level: number;
  requestedStep: number;
  edgeSteps: readonly [number, number, number, number];
  edgeStepKey: string;
  forceDense: boolean;
}

export interface HeightfieldTilePayload {
  job: HeightfieldTileJob;
  positions: Float32Array;
  normals: Float32Array;
  colors: Float32Array;
  indices: Uint16Array | Uint32Array;
  boundingSphere: {
    center: [number, number, number];
    radius: number;
  };
}

export type ConstructionWorkerRequest =
  | {
      type: "prepare";
      jobId: number;
      bytes: ArrayBuffer;
    }
  | {
      type: "terrain-hardscape";
      jobId: number;
      initialDistanceScale: number;
    }
  | {
      type: "buildings";
      jobId: number;
      shard: number;
      startIndex: number;
      endIndex: number;
      consumedBuildingIds: string[];
      useAuthoredOHillObservatory: boolean;
    }
  | {
      type: "reduce-chunk";
      jobId: number;
      key: string;
      slot: ChunkSlot;
      fragments: SerializedGeometrySinkFragment[];
    }
  | {
      type: "reduce-chunks";
      jobId: number;
      jobs: ReduceChunkJob[];
    }
  | {
      type: "heightfield-tiles";
      jobId: number;
      initialDistanceScale: number;
      jobs: HeightfieldTileJob[];
    };

export type ConstructionWorkerResponse =
  | {
      type: "ready";
      jobId: number;
      input: WorldInputFingerprint;
      counts: {
        buildings: number;
        areas: number;
        lines: number;
        points: number;
      };
    }
  | {
      type: "terrain-hardscape";
      jobId: number;
      input: WorldInputFingerprint;
      result: TerrainHardscapeResult;
    }
  | {
      type: "buildings";
      jobId: number;
      input: WorldInputFingerprint;
      shard: number;
      result: ChunkGenerationResult;
    }
  | {
      type: "reduce-chunk";
      jobId: number;
      input: WorldInputFingerprint;
      result: ReducedChunkResult;
    }
  | {
      type: "reduce-chunks";
      jobId: number;
      input: WorldInputFingerprint;
      results: ReducedChunkResult[];
    }
  | {
      type: "heightfield-tiles";
      jobId: number;
      input: WorldInputFingerprint;
      tiles: HeightfieldTilePayload[];
    }
  | {
      type: "error";
      jobId: number;
      message: string;
      stack?: string;
    };

export function fragmentTransferables(fragment: SerializedGeometrySinkFragment): Transferable[] {
  return [fragment.positions.buffer, fragment.normals.buffer, fragment.colors.buffer];
}

export function generationTransferables(result: ChunkGenerationResult): Transferable[] {
  return result.fragments.flatMap(fragmentTransferables);
}

export function reducedChunkTransferables(result: ReducedChunkResult): Transferable[] {
  const transferables: Transferable[] = [result.payload.positions.buffer, result.payload.normals.buffer, result.payload.colors.buffer];
  if (result.payload.indices) transferables.push(result.payload.indices.buffer);
  return transferables;
}

export function reducedChunksTransferables(results: readonly ReducedChunkResult[]): Transferable[] {
  return results.flatMap(reducedChunkTransferables);
}

export function heightfieldTransferables(tiles: readonly HeightfieldTilePayload[]): Transferable[] {
  return tiles.flatMap((tile) => [tile.positions.buffer, tile.normals.buffer, tile.colors.buffer, tile.indices.buffer]);
}
