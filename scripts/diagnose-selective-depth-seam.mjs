import * as THREE from "three";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { ChunkBuilder } from "../src/game/world/chunks.ts";
import { pushBuilding } from "../src/game/world/buildings.ts";
import { createFrontageIndex } from "../src/game/world/frontage.ts";
import { ensureCCW, simplifyRing } from "../src/game/world/geo.ts";
import { resolveBuildingHeight } from "../src/game/world/massing.ts";
import {
  computeSelectiveDepthWallTriangulation,
  planSelectiveDepthFacade,
} from "../src/game/world/architecture-details.ts";

const buildingId = process.argv[2] ?? "w44528648";
const outDir = process.argv[3] ?? ".artifacts/verify-uva/selective-depth-ordinary-fabric-v2/diagnostics";
await mkdir(outDir, { recursive: true });
const world = JSON.parse(await readFile("public/data/world.json", "utf8"));
const building = world.buildings.find((candidate) => candidate.id === buildingId);
if (!building) throw new Error(`missing building ${buildingId}`);
const frontage = createFrontageIndex(world);
const ccwRing = ensureCCW(building.footprint);
let minX = Infinity;
let maxX = -Infinity;
let minZ = Infinity;
let maxZ = -Infinity;
for (const point of ccwRing) {
  minX = Math.min(minX, point[0]);
  maxX = Math.max(maxX, point[0]);
  minZ = Math.min(minZ, point[1]);
  maxZ = Math.max(maxZ, point[1]);
}
const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
const ring = simplifyRing(ccwRing, Math.min(0.5, Math.max(0.15, halfWidth * 0.04)));
const height = resolveBuildingHeight(building);
const edgeIndex = frontage.chooseEdgeIndex(ring);
const plan = planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
if (!plan) throw new Error("selective depth did not activate");
const triangulation = computeSelectiveDepthWallTriangulation(plan.edgeLengthMeters, 0, height, plan.openings);

function edgeKey(a, b) { return a < b ? `${a}:${b}` : `${b}:${a}`; }
function samePoint(a, b, eps = 1e-7) { return Math.abs(a.u - b.u) < eps && Math.abs(a.y - b.y) < eps; }
function pointOnOpenSegment(p, a, b, eps = 1e-7) {
  if (samePoint(p, a, eps) || samePoint(p, b, eps)) return false;
  const abx = b.u - a.u, aby = b.y - a.y;
  const apx = p.u - a.u, apy = p.y - a.y;
  const cross = abx * apy - aby * apx;
  if (Math.abs(cross) > eps * Math.max(1, Math.hypot(abx, aby))) return false;
  const dot = apx * abx + apy * aby;
  return dot > eps && dot < abx * abx + aby * aby - eps;
}

const edgeUse = new Map();
const triangles = [];
let minAngle = 180;
for (let i = 0; i < triangulation.indices.length; i += 3) {
  const ids = [triangulation.indices[i], triangulation.indices[i + 1], triangulation.indices[i + 2]];
  const p = ids.map((id) => triangulation.vertices[id]);
  const lengths = [0, 1, 2].map((k) => Math.hypot(p[(k + 1) % 3].u - p[k].u, p[(k + 1) % 3].y - p[k].y));
  const area = Math.abs((p[1].u - p[0].u) * (p[2].y - p[0].y) - (p[1].y - p[0].y) * (p[2].u - p[0].u)) / 2;
  const longest = Math.max(...lengths);
  const angles = [0, 1, 2].map((k) => {
    const a = p[k], b = p[(k + 1) % 3], c = p[(k + 2) % 3];
    const v1 = [b.u - a.u, b.y - a.y], v2 = [c.u - a.u, c.y - a.y];
    return Math.acos(Math.max(-1, Math.min(1, (v1[0] * v2[0] + v1[1] * v2[1]) / Math.max(1e-12, Math.hypot(...v1) * Math.hypot(...v2))))) * 180 / Math.PI;
  });
  minAngle = Math.min(minAngle, ...angles);
  triangles.push({ index: i / 3, ids, area, longest, minAngle: Math.min(...angles), maxAspect: longest * longest / Math.max(1e-12, area * 4) });
  for (let k = 0; k < 3; k += 1) {
    const key = edgeKey(ids[k], ids[(k + 1) % 3]);
    edgeUse.set(key, (edgeUse.get(key) ?? 0) + 1);
  }
}

const tJunctions = [];
for (const triangle of triangles) {
  for (let k = 0; k < 3; k += 1) {
    const a = triangulation.vertices[triangle.ids[k]];
    const b = triangulation.vertices[triangle.ids[(k + 1) % 3]];
    for (let v = 0; v < triangulation.vertices.length; v += 1) {
      if (triangle.ids.includes(v)) continue;
      const p = triangulation.vertices[v];
      if (pointOnOpenSegment(p, a, b)) tJunctions.push({ triangle: triangle.index, edge: [triangle.ids[k], triangle.ids[(k + 1) % 3]], vertex: v, u: p.u, y: p.y });
    }
  }
}
const internalEdges = [...edgeUse.entries()].filter(([, count]) => count === 2).map(([key]) => key.split(":").map(Number));
const skinnyTriangles = triangles.filter((triangle) => triangle.minAngle < 8 || triangle.longest > 7).sort((a, b) => a.minAngle - b.minAngle).slice(0, 12);

const chunks = new ChunkBuilder();
pushBuilding(chunks, building, frontage);
const built = chunks.build({ solid: new THREE.MeshBasicMaterial(), water: new THREE.MeshBasicMaterial(), window: new THREE.MeshBasicMaterial() });
const [[ax, az], [bx, bz]] = plan.edgeEndpoints;
const ex = bx - ax, ez = bz - az, len = Math.hypot(ex, ez);
const frame = { mx: (ax + bx) / 2, mz: (az + bz) / 2, ux: ex / len, uz: ez / len, nx: ez / len, nz: -ex / len };
const solidMesh = built.cells.flatMap((cell) => Object.values(cell.meshes)).find((mesh) => mesh.name.endsWith("solid"));
const glazingMesh = built.cells.flatMap((cell) => Object.values(cell.meshes)).find((mesh) => mesh.name.endsWith("window"));
const pos = solidMesh.geometry.getAttribute("position");
const col = solidMesh.geometry.getAttribute("color");
let facadeVertices = 0;
let coplanarNonFacadeVertices = 0;
const coplanarExamples = [];
for (let i = 0; i < pos.count; i += 1) {
  const dx = pos.getX(i) - frame.mx, dz = pos.getZ(i) - frame.mz;
  const outward = dx * frame.nx + dz * frame.nz;
  const along = dx * frame.ux + dz * frame.uz;
  if (Math.abs(outward) < 0.0005 && Math.abs(along) <= plan.edgeLengthMeters / 2 + 0.05 && pos.getY(i) >= -0.05 && pos.getY(i) <= height + 0.05) {
    if (col.getX(i) < -0.5) facadeVertices += 1;
    else {
      coplanarNonFacadeVertices += 1;
      if (coplanarExamples.length < 12) coplanarExamples.push({ vertex: i, along, y: pos.getY(i), outward, color: [col.getX(i), col.getY(i), col.getZ(i)] });
    }
  }
}

function raycastFacadePoint(u, y) {
  const origin = new THREE.Vector3(frame.mx + frame.ux * u + frame.nx * 1.7, y, frame.mz + frame.uz * u + frame.nz * 1.7);
  const raycaster = new THREE.Raycaster(origin, new THREE.Vector3(-frame.nx, 0, -frame.nz), 0, 4);
  return raycaster.intersectObjects([solidMesh, glazingMesh], false).map((hit) => ({
    object: hit.object.name,
    faceIndex: hit.faceIndex,
    distance: Number(hit.distance.toFixed(5)),
    point: { x: Number(hit.point.x.toFixed(5)), y: Number(hit.point.y.toFixed(5)), z: Number(hit.point.z.toFixed(5)) },
  }));
}
const probeTriangle = skinnyTriangles[0] ?? triangles[0];
const pa = triangulation.vertices[triangulation.indices[probeTriangle.index * 3]];
const pb = triangulation.vertices[triangulation.indices[probeTriangle.index * 3 + 1]];
const raycastProfile = [];
for (let step = 0; step <= 24; step += 1) {
  const t = step / 24;
  const u = pa.u + (pb.u - pa.u) * t;
  const y = pa.y + (pb.y - pa.y) * t;
  raycastProfile.push({ label: "on-diagonal", t, u, y, hits: raycastFacadePoint(u, y) });
  if (step % 6 === 0) raycastProfile.push({ label: "adjacent-clean", t, u: u + 0.025, y, hits: raycastFacadePoint(u + 0.025, y) });
}

const report = {
  buildingId,
  mechanismDiagnostic: "selective-depth facade mesh coplanarity, ray-hit, T-junction, and triangle-quality analysis",
  plan: { openings: plan.openings.length, wallTriangles: plan.wallTriangles, edgeLengthMeters: plan.edgeLengthMeters },
  triangulation: {
    vertices: triangulation.vertices.length,
    triangles: triangulation.triangleCount,
    minAngleDegrees: minAngle,
    skinnyTriangles,
    tJunctionCount: tJunctions.length,
    tJunctions: tJunctions.slice(0, 30),
    internalEdgeCount: internalEdges.length,
    boundaryEdgeCount: [...edgeUse.values()].filter((count) => count === 1).length,
  },
  coplanarity: {
    facadeVerticesOnPlane: facadeVertices,
    coplanarNonFacadeVertices,
    toleranceMeters: 0.0005,
    examples: coplanarExamples,
  },
  raycast: {
    probeTriangle,
    start: pa,
    end: pb,
    profile: raycastProfile,
    interpretation: "solid mesh hits identify the wall layer; window mesh hits identify glazing. Multiple hits at near-identical distance indicate coplanar overlap; zero hits on-wall indicate a geometric gap.",
  },
};
const reportPath = path.join(outDir, `${buildingId}-seam-diagnostic.json`);
await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`);
console.log(JSON.stringify({ reportPath, tJunctions: tJunctions.length, minAngleDegrees: minAngle, skinnyTriangles: skinnyTriangles.length, coplanarNonFacadeVertices, probeHits: raycastProfile[0]?.hits?.length ?? 0 }, null, 2));
