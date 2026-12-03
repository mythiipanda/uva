import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import process from "node:process";
import * as THREE from "three";
import { createWorldMaterials } from "../src/game/render/materials";
import { ensureCCW, polygonCentroid, ringDistance } from "../src/game/world/geo";
import { buildLandmarks } from "../src/game/world/landmarks";
import type { WorldSnapshot } from "../src/types/world";

interface MeasurementOptions {
  iterations: number;
}

function usage(): string {
  return [
    "Usage: npx tsx scripts/measure-newcomb-construction.ts [--iterations=<1..25>]",
    "Measures isolated production Newcomb Hall landmark construction and fingerprints exact mesh output.",
  ].join("\n");
}

function parseArgs(argv: string[]): MeasurementOptions {
  let iterations = 3;
  for (const arg of argv) {
    if (arg === "--help") {
      console.log(usage());
      process.exit(0);
    }
    if (arg.startsWith("--iterations=")) {
      const parsed = Number(arg.slice("--iterations=".length));
      if (!Number.isInteger(parsed) || parsed < 1 || parsed > 25) {
        throw new Error(`iterations must be an integer from 1 through 25\n${usage()}`);
      }
      iterations = parsed;
      continue;
    }
    throw new Error(`Unknown argument ${arg}\n${usage()}`);
  }
  return { iterations };
}

function newcombOnlyWorld(world: WorldSnapshot): WorldSnapshot {
  const building = world.buildings.find((candidate) => candidate.landmarkId === "newcomb-hall");
  const landmark = world.landmarks.find((candidate) => candidate.id === "newcomb-hall");
  if (!building || !landmark) throw new Error("production world is missing Newcomb Hall");
  return {
    ...world,
    buildings: [building],
    landmarks: [landmark],
    lines: world.lines,
    areas: world.areas,
    points: world.points,
    names: world.names,
  };
}

function hashAttribute(hash: ReturnType<typeof createHash>, geometry: THREE.BufferGeometry, name: string): void {
  const attribute = geometry.getAttribute(name);
  if (!attribute) {
    hash.update(`${name}:missing;`);
    return;
  }
  const array = attribute.array as Exclude<typeof attribute.array, readonly number[]>;
  hash.update(name);
  hash.update(Buffer.from(array.buffer, array.byteOffset, array.byteLength));
}

function summarize(object: THREE.Object3D): { fingerprint: string; triangles: number; meshes: number; entrance: unknown; features: unknown } {
  const hash = createHash("sha256");
  let triangles = 0;
  let meshes = 0;
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    meshes += 1;
    const positions = child.geometry.getAttribute("position");
    triangles += positions.count / 3;
    hash.update(child.name);
    hashAttribute(hash, child.geometry, "position");
    hashAttribute(hash, child.geometry, "normal");
    hashAttribute(hash, child.geometry, "color");
  });
  hash.update(JSON.stringify(object.userData.evidenceFrame));
  hash.update(JSON.stringify(object.userData.features));
  return {
    fingerprint: hash.digest("hex"),
    triangles: Math.round(triangles),
    meshes,
    entrance: object.userData.evidenceFrame,
    features: object.userData.features,
  };
}

function disposeObject(object: THREE.Object3D): void {
  object.traverse((child) => {
    if (child instanceof THREE.Mesh) child.geometry.dispose();
  });
}

function productionEntranceStats(world: WorldSnapshot): { entrances: number; boundaryCandidates: number; scoredSegments: number; plazas: number } {
  const building = world.buildings.find((candidate) => candidate.landmarkId === "newcomb-hall")!;
  const [cx, cz] = polygonCentroid(building.footprint);
  const local = ensureCCW(building.footprint).map(([x, z]): [number, number] => [x - cx, z - cz]);
  const entrances = world.points.filter((point) => point.kind === "entrance");
  const boundaryCandidates = entrances.filter((point) => ringDistance(point.position[0] - cx, point.position[1] - cz, local) < 1.35);
  const scoredSegments = world.lines.reduce(
    (count, line) => count + (line.kind === "path" || line.kind === "road" ? Math.max(0, line.points.length - 1) : 0),
    0,
  );
  const plazas = world.areas.filter((area) => area.kind === "plaza").length;
  return { entrances: entrances.length, boundaryCandidates: boundaryCandidates.length, scoredSegments, plazas };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const world = JSON.parse(await readFile(path.join(process.cwd(), "public", "data", "world.json"), "utf8")) as WorldSnapshot;
  const snapshot = newcombOnlyWorld(world);
  const samplesMs: number[] = [];
  const summaries: Array<ReturnType<typeof summarize>> = [];

  for (let iteration = 0; iteration < options.iterations; iteration += 1) {
    const materials = createWorldMaterials();
    const start = performance.now();
    const result = buildLandmarks(snapshot, materials);
    samplesMs.push(performance.now() - start);
    const object = result.group.getObjectByName("landmark-newcomb-hall");
    if (!object) throw new Error("isolated build did not produce Newcomb Hall");
    summaries.push(summarize(object));
    disposeObject(object);
    materials.dispose();
  }

  const first = summaries[0]!;
  for (const summary of summaries.slice(1)) {
    if (summary.fingerprint !== first.fingerprint) throw new Error("Newcomb output fingerprint changed across identical iterations");
  }
  const sorted = [...samplesMs].sort((a, b) => a - b);
  const upperMiddle = Math.floor(sorted.length / 2);
  const medianMs = sorted.length % 2 === 1 ? sorted[upperMiddle]! : (sorted[upperMiddle - 1]! + sorted[upperMiddle]!) / 2;
  const output = {
    iterations: options.iterations,
    samplesMs: samplesMs.map((sample) => Number(sample.toFixed(3))),
    firstMs: Number(samplesMs[0]!.toFixed(3)),
    medianMs: Number(medianMs.toFixed(3)),
    minMs: Number(sorted[0]!.toFixed(3)),
    maxMs: Number(sorted[sorted.length - 1]!.toFixed(3)),
    fingerprint: first.fingerprint,
    triangles: first.triangles,
    meshes: first.meshes,
    entrance: first.entrance,
    features: first.features,
    productionEntrances: productionEntranceStats(world),
  };
  console.log(JSON.stringify(output, null, 2));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
