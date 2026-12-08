import type { GeometrySink } from "../../render/merge";
import { ChunkBuilder, type ChunkSlot } from "../chunks";
import type { ChunkGenerationResult, ChunkOrderEvent, SerializedGeometrySinkFragment } from "./protocol";

/** ChunkBuilder with deterministic first-use metadata. The metadata records
 * canonical input order only; it never depends on worker completion order. */
export class OrderedChunkBuilder extends ChunkBuilder {
  readonly orderEvents: ChunkOrderEvent[] = [];
  private readonly seenSlots = new Set<string>();
  private currentInputOrder = 0;
  public usesInputSegments = false;
  private segmentOpen = false;
  private segmentStarts = new Map<string, { positionLength: number; triangleCount: number }>();
  readonly inputSegments: Array<{
    inputOrder: number;
    key: string;
    slot: ChunkSlot;
    positionStart: number;
    positionEnd: number;
    triangleCount: number;
  }> = [];

  constructor(
    size: number,
    private readonly stage: number,
    private readonly shard: number,
  ) {
    super(size);
  }

  setInputOrder(inputOrder: number): void {
    this.usesInputSegments = true;
    this.finishInput();
    this.currentInputOrder = inputOrder;
    this.segmentOpen = true;
    this.segmentStarts = new Map();
    for (const snapshot of this.snapshotSinks()) {
      this.segmentStarts.set(`${snapshot.key}|${snapshot.slot}`, {
        positionLength: snapshot.sink.positions.length,
        triangleCount: snapshot.sink.triangleCount,
      });
    }
  }

  finishInput(): void {
    if (!this.segmentOpen) return;
    for (const snapshot of this.snapshotSinks()) {
      const id = `${snapshot.key}|${snapshot.slot}`;
      const start = this.segmentStarts.get(id) ?? { positionLength: 0, triangleCount: 0 };
      const positionEnd = snapshot.sink.positions.length;
      if (positionEnd === start.positionLength) continue;
      this.inputSegments.push({
        inputOrder: this.currentInputOrder,
        key: snapshot.key,
        slot: snapshot.slot,
        positionStart: start.positionLength,
        positionEnd,
        triangleCount: snapshot.sink.triangleCount - start.triangleCount,
      });
    }
    this.segmentOpen = false;
    this.segmentStarts = new Map();
  }

  override sinkFor(x: number, z: number, slot: ChunkSlot): GeometrySink {
    const key = this.keyFor(x, z);
    const seenKey = `${key}|${slot}`;
    if (!this.seenSlots.has(seenKey)) {
      this.seenSlots.add(seenKey);
      this.orderEvents.push({
        key,
        slot,
        stage: this.stage,
        shard: this.shard,
        inputOrder: this.currentInputOrder,
        order: this.orderEvents.length,
      });
    }
    return super.sinkFor(x, z, slot);
  }
}

export function serializeChunks(builder: ChunkBuilder, stage: number, shard: number, orderEvents: ChunkOrderEvent[]): ChunkGenerationResult {
  const fragments: SerializedGeometrySinkFragment[] = [];
  if (builder instanceof OrderedChunkBuilder && builder.usesInputSegments) {
    builder.finishInput();
    const snapshots = new Map(builder.snapshotSinks().map((snapshot) => [`${snapshot.key}|${snapshot.slot}`, snapshot]));
    for (const [order, segment] of builder.inputSegments.entries()) {
      const snapshot = snapshots.get(`${segment.key}|${segment.slot}`);
      if (!snapshot) throw new Error(`missing ordered chunk sink ${segment.key}/${segment.slot}`);
      const vertexCount = (segment.positionEnd - segment.positionStart) / 3;
      fragments.push({
        stage,
        shard,
        inputOrder: segment.inputOrder,
        order,
        key: segment.key,
        slot: segment.slot,
        positions: Float64Array.from(snapshot.sink.positions.slice(segment.positionStart, segment.positionEnd)),
        normals: Float64Array.from(snapshot.sink.normals.slice(segment.positionStart, segment.positionEnd)),
        colors: Float64Array.from(snapshot.sink.colors.slice(segment.positionStart, segment.positionEnd)),
        triangleCount: segment.triangleCount,
      });
      if (vertexCount % 3 !== 0) throw new Error(`partial vertex in ordered chunk sink ${segment.key}/${segment.slot}`);
    }
    for (const snapshot of builder.snapshotSinks()) {
      if (snapshot.sink.triangleCount !== 0) continue;
      fragments.push({
        stage,
        shard,
        inputOrder: orderEvents.find((event) => event.key === snapshot.key && event.slot === snapshot.slot)?.inputOrder ?? 0,
        order: fragments.length,
        key: snapshot.key,
        slot: snapshot.slot,
        positions: new Float64Array(0),
        normals: new Float64Array(0),
        colors: new Float64Array(0),
        triangleCount: 0,
      });
    }
    return { fragments, orderEvents };
  }
  for (const [order, snapshot] of builder.snapshotSinks().entries()) {
    fragments.push({
      stage,
      shard,
      inputOrder: 0,
      order,
      key: snapshot.key,
      slot: snapshot.slot,
      positions: Float64Array.from(snapshot.sink.positions),
      normals: Float64Array.from(snapshot.sink.normals),
      colors: Float64Array.from(snapshot.sink.colors),
      triangleCount: snapshot.sink.triangleCount,
    });
  }
  return { fragments, orderEvents };
}
