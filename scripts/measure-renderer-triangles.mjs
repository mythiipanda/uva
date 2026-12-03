import { readFileSync } from "node:fs";
import process from "node:process";
import * as THREE from "three";
import { createWorldRenderer } from "../src/game/world/index.ts";

function meshTriangles(mesh) {
  const geometry = mesh.geometry;
  const position = geometry.getAttribute("position");
  const baseTriangles = (geometry.index ? geometry.index.count : position.count) / 3;
  return baseTriangles * (mesh instanceof THREE.InstancedMesh ? mesh.count : 1);
}

function measure(root, visibleOnly) {
  let objects = 0;
  let meshes = 0;
  let triangles = 0;
  const visit = (object, parentVisible) => {
    const visible = parentVisible && object.visible;
    if (!visibleOnly || visible) {
      objects += 1;
      if (object instanceof THREE.Mesh) {
        meshes += 1;
        triangles += meshTriangles(object);
      }
    }
    for (const child of object.children) visit(child, visible);
  };
  visit(root, true);
  return { objects, meshes, triangles: Math.round(triangles) };
}

if (process.argv.includes("--help")) {
  process.stdout.write(`${[
    "Usage: npx tsx scripts/measure-renderer-triangles.mjs",
    "Measures exact allocated and initially visible triangle cost in the production world renderer scene graph.",
  ].join("\n")}\n`);
  process.exit(0);
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const renderer = createWorldRenderer(world);
const byRootChild = {};
for (const child of renderer.group.children) {
  byRootChild[child.name || child.type] = measure(child, false);
}
const report = {
  units: {
    objects: "Object3D nodes",
    meshes: "THREE.Mesh nodes",
    triangles: "rendered triangle equivalents; instanced meshes are multiplied by instance count",
  },
  scene: {
    allocated: measure(renderer.group, false),
    initiallyVisible: measure(renderer.group, true),
  },
  byRootChild,
  worldRendererStats: renderer.stats,
};
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
renderer.dispose();
