import { readFileSync } from "node:fs";
import process from "node:process";
import * as THREE from "three";
import { createWorldRenderer } from "../src/game/world/index.ts";

function emptyMeasurement() {
  return {
    meshes: 0,
    uniqueGeometries: 0,
    meshTriangles: 0,
    drawTriangles: 0,
    storedVertices: 0,
    triangleCornerVertices: 0,
    storedIndices: 0,
    attributeBytes: 0,
    indexBytes: 0,
    totalBytes: 0,
  };
}

function attributeBytes(attribute) {
  if ("array" in attribute) return attribute.array.byteLength;
  return attribute.data.array.byteLength;
}

function measure(root, include) {
  const result = emptyMeasurement();
  const seen = new Set();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh) || !include(object)) return;
    result.meshes += 1;
    const geometry = object.geometry;
    const position = geometry.getAttribute("position");
    const triangles = Math.floor((geometry.index ? geometry.index.count : position.count) / 3);
    result.meshTriangles += triangles;
    result.drawTriangles += triangles * (object instanceof THREE.InstancedMesh ? object.count : 1);
    if (seen.has(geometry.uuid)) return;
    seen.add(geometry.uuid);
    result.uniqueGeometries += 1;
    result.storedVertices += position.count;
    result.triangleCornerVertices += geometry.index ? geometry.index.count : position.count;
    result.storedIndices += geometry.index?.count ?? 0;
    for (const attribute of Object.values(geometry.attributes)) {
      result.attributeBytes += attributeBytes(attribute);
    }
    result.indexBytes += geometry.index?.array.byteLength ?? 0;
  });
  result.totalBytes = result.attributeBytes + result.indexBytes;
  return result;
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const renderer = createWorldRenderer(world);
const isChunk = (mesh) => mesh.name.startsWith("chunk-") && /-(solid|water|window)$/.test(mesh.name);
const isChunkSlot = (slot) => (mesh) => mesh.name.startsWith("chunk-") && mesh.name.endsWith(`-${slot}`);
const isLandmark = (mesh) => mesh.name.startsWith("landmark-");

const report = {
  units: {
    meshTriangles: "sum of geometry triangles once per mesh",
    drawTriangles: "meshTriangles multiplied by InstancedMesh count",
    storedVertices: "position attribute rows in unique geometries",
    triangleCornerVertices: "unindexed-equivalent vertex rows implied by draw order in unique geometries",
    storedIndices: "index rows in unique geometries",
    bytes: "CPU-side typed-array bytes in unique geometries, including indices",
  },
  world: {
    buildings: world.buildings.length,
    areas: world.areas.length,
    lines: world.lines.length,
    points: world.points.length,
  },
  rendererStats: renderer.stats,
  allRendererGeometry: measure(renderer.group, () => true),
  mergedStaticChunks: measure(renderer.group, isChunk),
  solidChunks: measure(renderer.group, isChunkSlot("solid")),
  waterChunks: measure(renderer.group, isChunkSlot("water")),
  windowChunks: measure(renderer.group, isChunkSlot("window")),
  landmarkMeshes: measure(renderer.group, isLandmark),
};
renderer.dispose();
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
