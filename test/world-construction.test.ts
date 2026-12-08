import { describe, expect, it } from "vitest";
import { createSink, pushTri, buildGeometryPayload, buildGeometryPayloadFromFragments } from "@/game/render/merge";
import { OrderedChunkBuilder, serializeChunks } from "@/game/world/construction/chunk-recording";

function pushPrecisionTri(sink: ReturnType<typeof createSink>, offset: number): void {
  pushTri(
    sink,
    -265.70000000000001 + offset, -0.0029999999254941914, 26.699999999999999,
    -271.07499999999999 + offset, 0.06199999955296517, 30.225000000000001,
    -269.89999999999998 + offset, 0.06799999941885551, 36.649999999999999,
    0, 1, 0,
    0.25, 0.5, 0.75,
  );
}

describe("ordered world construction recording", () => {
  it("keeps full float64 arithmetic through input-boundary fragments", () => {
    const builder = new OrderedChunkBuilder(128, 1, 2);
    builder.setInputOrder(4);
    pushPrecisionTri(builder.sinkFor(0, 0, "solid"), 0);
    builder.setInputOrder(9);
    pushPrecisionTri(builder.sinkFor(0, 0, "solid"), 1);
    const result = serializeChunks(builder, 1, 2, builder.orderEvents);
    expect(result.fragments).toHaveLength(2);
    expect(result.fragments[0]?.positions).toBeInstanceOf(Float64Array);
    expect(result.fragments[0]?.inputOrder).toBe(4);
    expect(result.fragments[1]?.inputOrder).toBe(9);
    expect(result.fragments[0]?.positions[0]).toBe(-265.70000000000001);
    expect(result.fragments[1]?.positions[0]).toBe(-264.70000000000001);
  });

  it("reduces canonically ordered fragments to the same welded payload as the synchronous sink", () => {
    const syncSink = createSink();
    pushPrecisionTri(syncSink, 0);
    pushPrecisionTri(syncSink, 1);
    const builder = new OrderedChunkBuilder(128, 1, 0);
    builder.setInputOrder(0);
    pushPrecisionTri(builder.sinkFor(0, 0, "solid"), 0);
    builder.setInputOrder(1);
    pushPrecisionTri(builder.sinkFor(0, 0, "solid"), 1);
    const result = serializeChunks(builder, 1, 0, builder.orderEvents);
    const shuffled = [...result.fragments].reverse().sort((a, b) => a.stage - b.stage || a.inputOrder - b.inputOrder || a.shard - b.shard || a.order - b.order);
    const expected = buildGeometryPayload(syncSink);
    const actual = buildGeometryPayloadFromFragments(shuffled);
    expect(actual.triangleCount).toBe(expected.triangleCount);
    expect(actual.vertexCount).toBe(expected.vertexCount);
    expect(actual.uniqueVertexCount).toBe(expected.uniqueVertexCount);
    expect([...actual.positions]).toEqual([...expected.positions]);
    expect(actual.indices ? [...actual.indices] : null).toEqual(expected.indices ? [...expected.indices] : null);
  });
});
