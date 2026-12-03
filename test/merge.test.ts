import type * as THREE from "three";
import { describe, expect, it } from "vitest";
import { buildGeometry, createSink, pushQuad, pushTri } from "../src/game/render/merge";

interface ExpandedVertex {
  position: [number, number, number];
  normal: [number, number, number];
  color: [number, number, number];
}

function expandedVertices(geometry: THREE.BufferGeometry): ExpandedVertex[] {
  const positions = geometry.getAttribute("position");
  const normals = geometry.getAttribute("normal");
  const colors = geometry.getAttribute("color");
  const order = geometry.index
    ? Array.from(geometry.index.array)
    : Array.from({ length: positions.count }, (_, index) => index);
  return order.map((index) => ({
    position: [positions.getX(index), positions.getY(index), positions.getZ(index)],
    normal: [normals.getX(index), normals.getY(index), normals.getZ(index)],
    color: [colors.getX(index), colors.getY(index), colors.getZ(index)],
  }));
}

function geometryBytes(geometry: THREE.BufferGeometry): number {
  let bytes = geometry.index?.array.byteLength ?? 0;
  for (const attribute of Object.values(geometry.attributes)) bytes += attribute.array.byteLength;
  return bytes;
}

describe("buildGeometry vertex welding", () => {
  it("indexes exact duplicate quad vertices without changing triangle order or attributes", () => {
    const sink = createSink();
    pushQuad(
      sink,
      0, 0, 0,
      4, 0, 0,
      4, 3, 0,
      0, 3, 0,
      0, 0, 1,
      0.5, 0.25, 0.75,
    );

    const geometry = buildGeometry(sink);
    expect(sink.triangleCount).toBe(2);
    expect(geometry.getAttribute("position").count).toBe(4);
    expect(geometry.index?.count).toBe(6);
    expect(geometryBytes(geometry)).toBe(4 * 36 + 6 * 2);
    expect(geometryBytes(geometry)).toBeLessThan(6 * 36);
    expect(expandedVertices(geometry)).toEqual([
      { position: [0, 0, 0], normal: [0, 0, 1], color: [0.5, 0.25, 0.75] },
      { position: [4, 0, 0], normal: [0, 0, 1], color: [0.5, 0.25, 0.75] },
      { position: [4, 3, 0], normal: [0, 0, 1], color: [0.5, 0.25, 0.75] },
      { position: [0, 0, 0], normal: [0, 0, 1], color: [0.5, 0.25, 0.75] },
      { position: [4, 3, 0], normal: [0, 0, 1], color: [0.5, 0.25, 0.75] },
      { position: [0, 3, 0], normal: [0, 0, 1], color: [0.5, 0.25, 0.75] },
    ]);
    expect(geometry.boundingSphere?.center.x).toBe(2);
    expect(geometry.boundingSphere?.center.y).toBe(1.5);
    expect(geometry.boundingSphere?.center.z).toBe(0);
    expect(geometry.boundingSphere?.radius).toBe(2.5);
    geometry.dispose();
  });

  it("keeps vertices distinct when any normal or color component differs", () => {
    const sink = createSink();
    for (let repeat = 0; repeat < 2; repeat += 1) {
      pushTri(sink, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0, 0);
      pushTri(sink, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 0);
      pushTri(sink, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, -1, 1, 0, 0);
    }

    const geometry = buildGeometry(sink);
    expect(sink.triangleCount).toBe(6);
    expect(geometry.getAttribute("position").count).toBe(9);
    expect(geometry.index?.count).toBe(18);
    const expanded = expandedVertices(geometry);
    expect(expanded.map((vertex) => vertex.normal)).toEqual([
      [0, 0, 1], [0, 0, 1], [0, 0, 1],
      [0, 0, 1], [0, 0, 1], [0, 0, 1],
      [0, 0, -1], [0, 0, -1], [0, 0, -1],
      [0, 0, 1], [0, 0, 1], [0, 0, 1],
      [0, 0, 1], [0, 0, 1], [0, 0, 1],
      [0, 0, -1], [0, 0, -1], [0, 0, -1],
    ]);
    expect(expanded.map((vertex) => vertex.color)).toEqual([
      [1, 0, 0], [1, 0, 0], [1, 0, 0],
      [0, 1, 0], [0, 1, 0], [0, 1, 0],
      [1, 0, 0], [1, 0, 0], [1, 0, 0],
      [1, 0, 0], [1, 0, 0], [1, 0, 0],
      [0, 1, 0], [0, 1, 0], [0, 1, 0],
      [1, 0, 0], [1, 0, 0], [1, 0, 0],
    ]);
    geometry.dispose();
  });

  it("does not tolerance-weld distinct positions", () => {
    const distinct = 2 ** -40;
    const sink = createSink();
    for (let repeat = 0; repeat < 2; repeat += 1) {
      pushTri(sink, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1);
      pushTri(sink, distinct, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1);
    }

    const geometry = buildGeometry(sink);
    expect(geometry.getAttribute("position").count).toBe(4);
    expect(geometry.index?.count).toBe(12);
    expect(expandedVertices(geometry).map((vertex) => vertex.position)).toEqual([
      [0, 0, 0], [1, 0, 0], [0, 1, 0],
      [distinct, 0, 0], [1, 0, 0], [0, 1, 0],
      [0, 0, 0], [1, 0, 0], [0, 1, 0],
      [distinct, 0, 0], [1, 0, 0], [0, 1, 0],
    ]);
    geometry.dispose();
  });

  it("keeps non-indexed geometry when indexing would increase the payload", () => {
    const sink = createSink();
    pushTri(sink, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 1, 1);

    const geometry = buildGeometry(sink);
    expect(geometry.index).toBeNull();
    expect(geometry.getAttribute("position").count).toBe(3);
    expect(geometryBytes(geometry)).toBe(3 * 36);
    expect(expandedVertices(geometry).map((vertex) => vertex.position)).toEqual([
      [0, 0, 0], [1, 0, 0], [0, 1, 0],
    ]);
    geometry.dispose();
  });
});
