import { readFileSync } from "node:fs";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials.ts";
import { createWorldRenderer } from "../src/game/world/index.ts";
import { buildLandmarks } from "../src/game/world/landmarks.ts";
import { SCOTT_STADIUM_FRAME } from "../src/game/world/landmarks/athletic.ts";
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
    const triangles = Math.round((geometry.index ? geometry.index.count : positions.count) / 3);
    byMesh.push({
      name: child.name || "(unnamed)",
      materialType: child.material.type,
      triangles,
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

function colorHex(r, g, b) {
  const color = new THREE.Color();
  color.setRGB(r, g, b, THREE.LinearSRGBColorSpace);
  return `0x${color.getHex(THREE.SRGBColorSpace).toString(16).padStart(6, "0")}`;
}

function triangleCornerIndex(geometry, corner) {
  return geometry.index ? geometry.index.getX(corner) : corner;
}

function measureColorSurfaces(root, include) {
  const surfaces = new Map();
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  const ab = new THREE.Vector3();
  const ac = new THREE.Vector3();
  let triangles = 0;
  let area = 0;
  root.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    const positions = child.geometry.getAttribute("position");
    const colors = child.geometry.getAttribute("color");
    const cornerCount = child.geometry.index ? child.geometry.index.count : positions.count;
    for (let corner = 0; corner < cornerCount; corner += 3) {
      const ia = triangleCornerIndex(child.geometry, corner);
      const ib = triangleCornerIndex(child.geometry, corner + 1);
      const ic = triangleCornerIndex(child.geometry, corner + 2);
      a.fromBufferAttribute(positions, ia);
      b.fromBufferAttribute(positions, ib);
      c.fromBufferAttribute(positions, ic);
      ab.subVectors(b, a);
      ac.subVectors(c, a);
      const triangleArea = ab.cross(ac).length() / 2;
      const centroid = {
        x: (a.x + b.x + c.x) / 3,
        y: (a.y + b.y + c.y) / 3,
        z: (a.z + b.z + c.z) / 3,
      };
      if (include && !include(centroid)) continue;
      const hex = colorHex(
        (colors.getX(ia) + colors.getX(ib) + colors.getX(ic)) / 3,
        (colors.getY(ia) + colors.getY(ib) + colors.getY(ic)) / 3,
        (colors.getZ(ia) + colors.getZ(ib) + colors.getZ(ic)) / 3,
      );
      const current = surfaces.get(hex) ?? { hex, triangles: 0, area: 0 };
      current.triangles += 1;
      current.area += triangleArea;
      surfaces.set(hex, current);
      triangles += 1;
      area += triangleArea;
    }
  });
  return {
    triangles,
    area,
    colors: [...surfaces.values()]
      .sort((left, right) => right.area - left.area)
      .map((surface) => ({ ...surface, area: Number(surface.area.toFixed(3)) })),
  };
}

function scottFrameUv(x, z) {
  return {
    u: x * SCOTT_STADIUM_FRAME.ux + z * SCOTT_STADIUM_FRAME.uz,
    v: x * SCOTT_STADIUM_FRAME.vx + z * SCOTT_STADIUM_FRAME.vz,
  };
}

function northArrivalStructure(centroid) {
  const { u, v } = scottFrameUv(centroid.x, centroid.z);
  return Math.abs(u) <= 24 && v >= 99.3 && v <= 106.8 && centroid.y >= 5.7 && centroid.y <= 29.2;
}

function videoBoardRear(centroid) {
  const { u, v } = scottFrameUv(centroid.x, centroid.z);
  return Math.abs(u) <= 21 && v >= 103.7 && v <= 106.8 && centroid.y >= 9.4 && centroid.y <= 29.2;
}

function videoBoardUndercroft(centroid) {
  const { u, v } = scottFrameUv(centroid.x, centroid.z);
  return Math.abs(u) <= 10 && v >= 99.3 && v <= 106.8 && centroid.y >= 5.7 && centroid.y <= 10.2;
}

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const scottLandmark = world.landmarks.find((landmark) => landmark.id === "scott-stadium");
if (!scottLandmark) throw new Error("scott-stadium is missing from public/data/world.json");

const isolatedWorld = emptyWorldSnapshot();
isolatedWorld.landmarks.push(JSON.parse(JSON.stringify(scottLandmark)));
const materials = createWorldMaterials();
const landmarks = buildLandmarks(isolatedWorld, materials);
const isolatedScott = landmarks.group.getObjectByName("landmark-scott-stadium");
if (!isolatedScott) throw new Error("landmark-scott-stadium was not built");
const isolated = {
  ...measureObject(isolatedScott),
  triangleBudget: isolatedScott.userData.triangleBudget,
  colorSurfaces: measureColorSurfaces(isolatedScott),
  northArrivalStructure: measureColorSurfaces(isolatedScott, northArrivalStructure),
  videoBoardRear: measureColorSurfaces(isolatedScott, videoBoardRear),
  videoBoardUndercroft: measureColorSurfaces(isolatedScott, videoBoardUndercroft),
};
materials.dispose();

const renderer = createWorldRenderer(world);
const productionScott = renderer.group.getObjectByName("landmark-scott-stadium");
if (!productionScott) throw new Error("landmark-scott-stadium is missing from the production renderer");
const productionScene = measureObject(renderer.group);
const production = {
  scott: measureObject(productionScott),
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
    area: "square meters of triangle surface in local landmark coordinates",
    bytes: "CPU-side typed-array bytes in unique geometries, including indices",
  },
  isolated,
  production,
}, null, 2)}\n`);
