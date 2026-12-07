import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { createCollisionSystem } from "../src/game/world/collision";
import {
  createTerrainSampler,
  measureTerrainPad,
  SCOTT_TERRAIN_GRADING,
  scottTerrainGradingDatum,
} from "../src/game/world/terrain-sampler";
import type { WorldHeightGrid, WorldSnapshot, WorldTerrain } from "../src/types/world";

const outPath = process.argv[2] ?? ".artifacts/verify-uva/scott-terrain-grading.json";
const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const terrain = world.terrain;
if (!terrain?.inner) throw new Error("production terrain with inner grid required");

function smoothstep01(value: number): number {
  const t = Math.min(Math.max(value, 0), 1);
  return t * t * (3 - 2 * t);
}

function triangulate(h00: number, h10: number, h01: number, h11: number, tx: number, tz: number): number {
  if (tx + tz <= 1) return h00 + (h10 - h00) * tx + (h01 - h00) * tz;
  const u = 1 - tx;
  const v = 1 - tz;
  return h11 + (h01 - h11) * u + (h10 - h11) * v;
}

function sampleGrid(grid: WorldHeightGrid, x: number, z: number): number {
  const fx = Math.min(Math.max((x - grid.originX) / grid.cellSize, 0), grid.cols - 1);
  const fz = Math.min(Math.max((z - grid.originZ) / grid.cellSize, 0), grid.rows - 1);
  const x0 = Math.min(Math.floor(fx), grid.cols - 2);
  const z0 = Math.min(Math.floor(fz), grid.rows - 2);
  const x1 = x0 + 1;
  const z1 = z0 + 1;
  const h = (gx: number, gz: number) => grid.heights[gz * grid.cols + gx] ?? 0;
  return triangulate(h(x0, z0), h(x1, z0), h(x0, z1), h(x1, z1), fx - x0, fz - z0);
}

/** Independent pre-change reference sampler for evidence only; runtime code uses the shared graded sampler. */
function sampleRawTerrain(source: WorldTerrain, x: number, z: number): number {
  const inner = source.inner!;
  const minX = inner.originX;
  const minZ = inner.originZ;
  const maxX = inner.originX + (inner.cols - 1) * inner.cellSize;
  const maxZ = inner.originZ + (inner.rows - 1) * inner.cellSize;
  if (x < minX || x > maxX || z < minZ || z > maxZ) return sampleGrid(source, x, z);
  const blend = inner.blendMeters;
  const heightAt = (gx: number, gz: number): number => {
    const nx = minX + gx * inner.cellSize;
    const nz = minZ + gz * inner.cellSize;
    const innerHeight = inner.heights[gz * inner.cols + gx] ?? 0;
    const distanceInside = Math.min(nx - minX, maxX - nx, nz - minZ, maxZ - nz);
    const weight = smoothstep01(distanceInside / blend);
    if (weight >= 1) return innerHeight;
    const outerHeight = sampleGrid(source, nx, nz);
    return weight <= 0 ? outerHeight : outerHeight + (innerHeight - outerHeight) * weight;
  };
  const fx = Math.min(Math.max((x - minX) / inner.cellSize, 0), inner.cols - 1);
  const fz = Math.min(Math.max((z - minZ) / inner.cellSize, 0), inner.rows - 1);
  const x0 = Math.min(Math.floor(fx), inner.cols - 2);
  const z0 = Math.min(Math.floor(fz), inner.rows - 2);
  const z1 = z0 + 1;
  return triangulate(heightAt(x0, z0), heightAt(x0 + 1, z0), heightAt(x0, z1), heightAt(x0 + 1, z1), fx - x0, fz - z0);
}

function worldPoint(u: number, v: number): [number, number] {
  return [
    SCOTT_TERRAIN_GRADING.centerX + u * SCOTT_TERRAIN_GRADING.ux + v * SCOTT_TERRAIN_GRADING.vx,
    SCOTT_TERRAIN_GRADING.centerZ + u * SCOTT_TERRAIN_GRADING.uz + v * SCOTT_TERRAIN_GRADING.vz,
  ];
}

function angularDistance(a: number, b: number): number {
  const difference = Math.abs(((a % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2) - (((b % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2)));
  return Math.min(difference, Math.PI * 2 - difference);
}

function rimHeight(theta: number): number {
  const arcStart = (142 * Math.PI) / 180;
  const arcEnd = ((360 + 38) * Math.PI) / 180;
  const taperRadians = (34 * Math.PI) / 180;
  const southLift = Math.max(0, -Math.sin(theta));
  const full = 16.7 + southLift * 5.4;
  const endDistance = Math.min(angularDistance(theta, arcStart), angularDistance(theta, arcEnd));
  const t = Math.min(1, endDistance / taperRadians);
  return 7.4 + (full - 7.4) * (t * t * (3 - 2 * t));
}

function seatY(theta: number, t: number): number {
  return 1.15 + (rimHeight(theta) - 1.15) * Math.pow(t, 1.12);
}

const sampler = createTerrainSampler(terrain);
const datum = scottTerrainGradingDatum(terrain);
const collision = createCollisionSystem(world);
const degrees = [150, 180, 210, 240, 270, 300, 330, 360, 390];
const radiusUs = [40, 58, 76, 86];
const bowlSamples = [];
for (const degree of degrees) {
  const theta = (degree * Math.PI) / 180;
  for (const radiusU of radiusUs) {
    const t = (radiusU - 32) / (84 - 32);
    const radiusV = 72 + (114 - 72) * t;
    const u = Math.cos(theta) * radiusU;
    const v = -8 + Math.sin(theta) * radiusV;
    const [x, z] = worldPoint(u, v);
    const before = sampleRawTerrain(terrain, x, z);
    const after = sampler.sampleHeight(x, z);
    const seatLocalY = seatY(theta, t);
    const seatAbsoluteY = datum + seatLocalY;
    bowlSamples.push({
      degree,
      radiusU,
      planU: Number(u.toFixed(4)),
      planV: Number(v.toFixed(4)),
      x: Number(x.toFixed(4)),
      z: Number(z.toFixed(4)),
      terrainBefore: Number(before.toFixed(4)),
      terrainAfter: Number(after.toFixed(4)),
      seatAbsoluteY: Number(seatAbsoluteY.toFixed(4)),
      terrainMinusSeatBefore: Number((before - seatAbsoluteY).toFixed(4)),
      terrainMinusSeatAfter: Number((after - seatAbsoluteY).toFixed(4)),
    });
  }
}

const padSamples = [[0, 49], [0, 70], [0, 96], [0, 105], [0, 120], [-30, 105], [30, 105]].map(([u, v]) => {
  const [x, z] = worldPoint(u!, v!);
  return {
    planU: u,
    planV: v,
    x: Number(x.toFixed(4)),
    z: Number(z.toFixed(4)),
    terrainBefore: Number(sampleRawTerrain(terrain, x, z).toFixed(4)),
    terrainAfter: Number(sampler.sampleHeight(x, z).toFixed(4)),
    collisionRaycast: Number((collision.raycastDown(x, z, 40) ?? Number.NaN).toFixed(4)),
  };
});

const outsideSamples = [[0, 160], [130, 0], [-130, 0], [0, -160]].map(([u, v]) => {
  const [x, z] = worldPoint(u!, v!);
  const before = sampleRawTerrain(terrain, x, z);
  const after = sampler.sampleHeight(x, z);
  return { planU: u, planV: v, x, z, terrainBefore: before, terrainAfter: after, delta: after - before };
});

const overlappingBuilding = world.buildings.find((building) => building.id === "w44528259");
const artifact = {
  schema: "scott-terrain-grading-proof-v1",
  generatedAt: new Date().toISOString(),
  coordinateContract: {
    center: [SCOTT_TERRAIN_GRADING.centerX, SCOTT_TERRAIN_GRADING.centerZ],
    frame: {
      ux: SCOTT_TERRAIN_GRADING.ux,
      uz: SCOTT_TERRAIN_GRADING.uz,
      vx: SCOTT_TERRAIN_GRADING.vx,
      vz: SCOTT_TERRAIN_GRADING.vz,
    },
    seatDatums: "seatAbsoluteY = raw center terrain datum + Scott local seatY; positive terrainMinusSeat means terrain above that row surface",
  },
  datum,
  bowlSamples,
  padSamples,
  outsideSamples,
  boundaryContinuity: (() => {
    let worst = { z: 0, outside: 0, inside: 0, delta: 0 };
    for (let z = 320; z <= 700; z += 1) {
      const outside = sampler.sampleHeight(-1000.001, z);
      const inside = sampler.sampleHeight(-999.999, z);
      const delta = Math.abs(outside - inside);
      if (delta > worst.delta) worst = { z, outside, inside, delta };
    }
    return worst;
  })(),
  duplicateNonLandmarkStadiumMass: overlappingBuilding
    ? (() => {
        const pad = measureTerrainPad(sampler, overlappingBuilding.footprint);
        return {
          id: overlappingBuilding.id,
          height: overlappingBuilding.height,
          kind: overlappingBuilding.kind,
          landmarkId: overlappingBuilding.landmarkId ?? null,
          padBase: pad.base,
          extrusionTop: pad.base + overlappingBuilding.height,
          note: "out-of-scope OSM athletics mass still contributes collision/rendering over the detailed Scott landmark; it is not evidence of terrain-only failure",
        };
      })()
    : null,
};
mkdirSync(dirname(outPath), { recursive: true });
writeFileSync(outPath, `${JSON.stringify(artifact, null, 2)}\n`);
collision.dispose();
console.log(JSON.stringify({ outPath, datum, bowlSamples: bowlSamples.length, worstBoundaryDelta: artifact.boundaryContinuity.delta }));
