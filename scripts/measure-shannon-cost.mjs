import { readFileSync } from "node:fs";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createWorldRenderer } from "../src/game/world/index.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { emptyWorldSnapshot } from "./lib/world-schema.ts";

function measureObject(root) {
  const byMesh = [];
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const triangles = child.geometry.index ? child.geometry.index.count / 3 : positions.count / 3;
    byMesh.push({
      name: child.name || "(unnamed)",
      triangles: Math.round(triangles),
      vertices: positions.count,
    });
  });
  return {
    meshes: byMesh.length,
    triangles: byMesh.reduce((sum, mesh) => sum + mesh.triangles, 0),
    vertices: byMesh.reduce((sum, mesh) => sum + mesh.vertices, 0),
    byMesh,
  };
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const shannonBuilding = world.buildings.find((building) => building.landmarkId === "shannon-library");
const shannonLandmark = world.landmarks.find((landmark) => landmark.id === "shannon-library");
if (!shannonBuilding || !shannonLandmark) throw new Error("Shannon Library is missing from public/data/world.json");

const clone = (value) => JSON.parse(JSON.stringify(value));
const isolatedWorld = emptyWorldSnapshot();
isolatedWorld.buildings.push(clone(shannonBuilding));
isolatedWorld.landmarks.push(clone(shannonLandmark));

const materials = createWorldMaterials();
const landmarks = buildLandmarks(isolatedWorld, materials);
const shannon = landmarks.group.getObjectByName("landmark-shannon-library");
if (!shannon) throw new Error("landmark-shannon-library was not built");
const isolated = measureObject(shannon);
materials.dispose();

const renderer = createWorldRenderer(world);
const sceneCost = measureObject(renderer.group);
const scene = {
  triangles: sceneCost.triangles,
  meshes: sceneCost.meshes,
  vertices: sceneCost.vertices,
  landmarkGroups: renderer.stats.landmarkGroups,
  architectureTriangles: renderer.stats.triangles,
};
renderer.dispose();

process.stdout.write(`${JSON.stringify({
  shannon: isolated,
  scene,
}, null, 2)}\n`);
