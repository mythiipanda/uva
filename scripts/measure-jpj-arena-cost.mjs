import { readFileSync } from "node:fs";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createWorldRenderer } from "../src/game/world/index.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";

function attributeBytes(attribute) {
  if ("array" in attribute) return attribute.array.byteLength;
  return attribute.data.array.byteLength;
}

function measureObject(root) {
  const byMesh = [];
  const seenGeometries = new Set();
  let objects = 0;
  let storedVertices = 0;
  let storedIndices = 0;
  let attributeBytesTotal = 0;
  let indexBytes = 0;
  root.traverse((child) => {
    objects += 1;
    if (!(child instanceof THREE.Mesh)) return;
    const geometry = child.geometry;
    const positions = geometry.getAttribute("position");
    const geometryTriangles = (geometry.index ? geometry.index.count : positions.count) / 3;
    const instances = child instanceof THREE.InstancedMesh ? child.count : 1;
    const triangles = Math.round(geometryTriangles * instances);
    byMesh.push({
      name: child.name || "(unnamed)",
      materialType: child.material.type,
      triangles,
      instances,
      vertices: positions.count,
      indices: geometry.index?.count ?? 0,
    });
    if (seenGeometries.has(geometry.uuid)) return;
    seenGeometries.add(geometry.uuid);
    storedVertices += positions.count;
    storedIndices += geometry.index?.count ?? 0;
    for (const attribute of Object.values(geometry.attributes)) attributeBytesTotal += attributeBytes(attribute);
    indexBytes += geometry.index?.array.byteLength ?? 0;
  });
  const triangles = byMesh.reduce((sum, mesh) => sum + mesh.triangles, 0);
  return {
    objects,
    meshes: byMesh.length,
    triangles,
    storedVertices,
    storedIndices,
    attributeBytes: attributeBytesTotal,
    indexBytes,
    totalBytes: attributeBytesTotal + indexBytes,
    byMesh,
  };
}

function triangleCornerIndex(geometry, corner) {
  return geometry.index ? geometry.index.getX(corner) : corner;
}

function countTrianglesWhere(root, include) {
  let triangles = 0;
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const cornerCount = child.geometry.index ? child.geometry.index.count : positions.count;
    for (let corner = 0; corner < cornerCount; corner += 3) {
      let x = 0;
      let y = 0;
      let z = 0;
      for (const offset of [0, 1, 2]) {
        const index = triangleCornerIndex(child.geometry, corner + offset);
        x += positions.getX(index) / 3;
        y += positions.getY(index) / 3;
        z += positions.getZ(index) / 3;
      }
      if (include({ x, y, z })) triangles += 1;
    }
  });
  return triangles;
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const jpjLandmark = world.landmarks.find((landmark) => landmark.id === "john-paul-jones-arena");
const jpjBuilding = world.buildings.find((building) => building.landmarkId === "john-paul-jones-arena");
if (!jpjLandmark || !jpjBuilding) throw new Error("john-paul-jones-arena is missing from public/data/world.json");

const isolatedWorld = emptyWorldSnapshot();
isolatedWorld.landmarks.push(JSON.parse(JSON.stringify(jpjLandmark)));
isolatedWorld.buildings.push(JSON.parse(JSON.stringify(jpjBuilding)));
const materials = createWorldMaterials();
const landmarks = buildLandmarks(isolatedWorld, materials);
const isolatedJpj = landmarks.group.getObjectByName("landmark-john-paul-jones-arena");
if (!isolatedJpj) throw new Error("landmark-john-paul-jones-arena was not built");
const isolated = {
  ...measureObject(isolatedJpj),
  triangleBudget: isolatedJpj.userData.triangleBudget,
  features: isolatedJpj.userData.features,
  westEntryEnvelopeTriangles: countTrianglesWhere(
    isolatedJpj,
    ({ x, y }) => x < -46 && y > 0.1 && y < 10.2,
  ),
};
materials.dispose();

const renderer = createWorldRenderer(world);
const productionJpj = renderer.group.getObjectByName("landmark-john-paul-jones-arena");
if (!productionJpj) throw new Error("landmark-john-paul-jones-arena is missing from the production renderer");
const productionScene = measureObject(renderer.group);
const production = {
  jpj: measureObject(productionJpj),
  scene: {
    objects: productionScene.objects,
    meshes: productionScene.meshes,
    triangles: productionScene.triangles,
    storedVertices: productionScene.storedVertices,
    storedIndices: productionScene.storedIndices,
    totalBytes: productionScene.totalBytes,
  },
  rendererStats: renderer.stats,
};
renderer.dispose();

process.stdout.write(`${JSON.stringify({
  units: {
    objects: "Object3D nodes including groups",
    meshes: "THREE.Mesh nodes",
    triangles: "rendered triangle equivalents",
    bytes: "CPU-side typed-array bytes in unique geometries, including indices",
  },
  isolated,
  production,
}, null, 2)}\n`);
