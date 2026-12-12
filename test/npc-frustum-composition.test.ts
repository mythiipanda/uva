import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createSeededRng } from "../src/game/npc/schedule";
import { createNpcSystem } from "../src/game/npc/system";
import type { NpcContext, NpcState } from "../src/game/npc/types";
import type { WorldSnapshot } from "../src/types/world";
import { projectNpcProofPoint } from "../src/game/core/GameEngine";

const world = worldJson as unknown as WorldSnapshot;
const PRODUCTION_SEED = 1819;
const ROBUSTNESS_SEEDS = [1, 3, 5, 7, 9] as const;
const SIMULATION_HZ = 10;
const HALF_ANGLE_DEG = 35;
const INITIAL_SPAWN = { x: -61.56, z: 144.46 } as const;

type InternalWalker = NpcState & { pathId?: string; plazaId?: string };

interface ProofView {
  id: string;
  x: number;
  z: number;
  yaw: number;
}

const VIEWS: ProofView[] = [
  { id: "rotunda-east-colonnade-life", x: -17.121, z: 64.196, yaw: -1.308997 },
  { id: "lawn-axis-north-to-rotunda", x: -66.114, z: 156.073, yaw: -0.40151 },
  { id: "lawn-crossing-corridor", x: -66.114, z: 156.073, yaw: -2.356194 },
  { id: "commerce-cobb-actual-walk", x: 25, z: 317, yaw: -1.123479 },
  { id: "new-cabell-west-circulation", x: -204, z: 345, yaw: 0.587393 },
  { id: "engineering-mae-corridor", x: -648, z: 337, yaw: -1.047198 },
];

function npcCtx(x: number, z: number): NpcContext {
  return { playerX: x, playerZ: z, clock: { hourOfDay: 12, season: "autumn" } };
}

function walkers(system: ReturnType<typeof createNpcSystem>): InternalWalker[] {
  return system.npcs.filter((npc) => npc.kind === "walker") as InternalWalker[];
}

function signedAngleDeg(view: Pick<ProofView, "x" | "z" | "yaw">, x: number, z: number): number {
  // Corrected world-bearing convention: yaw=0 faces negative Z.
  const forwardX = -Math.sin(view.yaw);
  const forwardZ = -Math.cos(view.yaw);
  const vectorX = x - view.x;
  const vectorZ = z - view.z;
  return Math.atan2(
    forwardX * vectorZ - forwardZ * vectorX,
    forwardX * vectorX + forwardZ * vectorZ,
  ) * 180 / Math.PI;
}

function angularPrimary(view: ProofView, walker: InternalWalker): boolean {
  const distance = Math.hypot(walker.x - view.x, walker.z - view.z);
  return distance >= 8 && distance <= 45 && Math.abs(signedAngleDeg(view, walker.x, walker.z)) <= HALF_ANGLE_DEG;
}

function exactCapture(view: ProofView, current: InternalWalker[], simulationTimeSeconds: number) {
  const rows = current.map((walker) => {
    const distanceM = Math.hypot(walker.x - view.x, walker.z - view.z);
    const signed = signedAngleDeg(view, walker.x, walker.z);
    return {
      id: walker.id,
      kind: walker.kind,
      activity: walker.activity,
      x: walker.x,
      z: walker.z,
      heading: walker.heading,
      owner: walker.pathId ? `path:${walker.pathId}` : walker.plazaId ? `plaza:${walker.plazaId}` : "unowned",
      distanceM,
      signedAngleDeg: signed,
      primaryAngular: distanceM >= 8 && distanceM <= 45 && Math.abs(signed) <= HALF_ANGLE_DEG,
    };
  });
  return {
    simulationTimeSeconds,
    rows,
    primaryAngularCount: rows.filter((row) => row.primaryAngular).length,
    finite: rows.every((row) => Number.isFinite(row.x) && Number.isFinite(row.z) && Number.isFinite(row.heading)),
  };
}

function measureContinuousBrowserOrder(seed: number) {
  // Logical cohort history deliberately matches the browser proof: one system,
  // normal initial spawn, then the six proof teleports in order with no NPC
  // reset. Fixed 10Hz timing is an approximation, not claimed bit-equivalence
  // to nondeterministic browser rAF/load timing.
  const system = createNpcSystem(world, { rng: createSeededRng(seed) });
  const ctx = npcCtx(INITIAL_SPAWN.x, INITIAL_SPAWN.z);
  system.update(0, ctx);
  const initialTotal = walkers(system).length;
  let previousIds = new Set(walkers(system).map((walker) => walker.id));
  let simulationTimeSeconds = 0;
  for (let frame = 0; frame < 25; frame += 1) {
    system.update(1 / SIMULATION_HZ, ctx);
    simulationTimeSeconds += 1 / SIMULATION_HZ;
  }

  const rows = [];
  let finiteViolations = 0;
  for (const [viewIndex, view] of VIEWS.entries()) {
    ctx.playerX = view.x;
    ctx.playerZ = view.z;
    const exactCaptures: Record<string, ReturnType<typeof exactCapture>> = {};
    const owners = new Set<string>();
    let angularSamples = 0;
    let angularCountSum = 0;
    let occupiedAngularSamples = 0;
    let closeInitialPlacementWithin30m = 0;
    let closeReplacementPopInsWithin30m = 0;
    for (let frame = 1; frame <= 350; frame += 1) {
      system.update(1 / SIMULATION_HZ, ctx);
      simulationTimeSeconds += 1 / SIMULATION_HZ;
      const current = walkers(system);
      for (const walker of current) {
        if (!Number.isFinite(walker.x) || !Number.isFinite(walker.z) || !Number.isFinite(walker.heading)) finiteViolations += 1;
        if (!previousIds.has(walker.id) && Math.hypot(walker.x - view.x, walker.z - view.z) < 30) {
          if (frame <= 10) closeInitialPlacementWithin30m += 1;
          else closeReplacementPopInsWithin30m += 1;
        }
        const owner = walker.pathId ? `path:${walker.pathId}` : walker.plazaId ? `plaza:${walker.plazaId}` : null;
        if (owner) owners.add(owner);
      }
      previousIds = new Set(current.map((walker) => walker.id));
      const angularCount = current.filter((walker) => angularPrimary(view, walker)).length;
      angularSamples += 1;
      angularCountSum += angularCount;
      if (angularCount > 0) occupiedAngularSamples += 1;
      const label = frame === 50 ? "t05" : frame === 200 ? "t20" : frame === 350 ? "t35" : null;
      if (label) exactCaptures[label] = exactCapture(view, current, simulationTimeSeconds);
    }
    rows.push({
      view,
      viewIndex,
      exactCaptures,
      owners,
      meanAngularCount: angularCountSum / angularSamples,
      angularTimeWithAnyPct: (100 * occupiedAngularSamples) / angularSamples,
      closeInitialPlacementWithin30m,
      closeReplacementPopInsWithin30m,
    });
  }
  return { seed, initialTotal, finalTotal: walkers(system).length, finiteViolations, rows, simulationTimeSeconds };
}

function measureEstablishedStaticPopIns(view: ProofView, seed: number): number {
  const system = createNpcSystem(world, { rng: createSeededRng(seed) });
  const ctx = npcCtx(view.x, view.z);
  system.update(0, ctx);
  let previousIds = new Set(walkers(system).map((walker) => walker.id));
  let closeReplacementPopIns = 0;
  for (let frame = 1; frame <= 350; frame += 1) {
    system.update(1 / SIMULATION_HZ, ctx);
    const current = walkers(system);
    for (const walker of current) {
      if (!previousIds.has(walker.id) && Math.hypot(walker.x - view.x, walker.z - view.z) < 30) closeReplacementPopIns += 1;
    }
    previousIds = new Set(current.map((walker) => walker.id));
  }
  return closeReplacementPopIns;
}

describe("NPC live-proof attribution instrumentation model", () => {
  it("uses the corrected world-bearing formula", () => {
    const view = { x: 10, z: 20, yaw: 0 } as const;
    expect(signedAngleDeg(view, 10, 15)).toBeCloseTo(0, 8);
    expect(signedAngleDeg(view, 15, 20)).toBeCloseTo(90, 8);
    expect(signedAngleDeg(view, 5, 20)).toBeCloseTo(-90, 8);
    expect(signedAngleDeg(view, 10, 25)).toBeCloseTo(180, 8);
  });

  it("matches Three.js perspective projection including explicit clip-w division", () => {
    const camera = new THREE.PerspectiveCamera(70, 1280 / 800, 0.1, 500);
    camera.position.set(10, 2, 20);
    camera.lookAt(10, 1.7, 15);
    camera.updateMatrixWorld(true);
    camera.matrixWorldInverse.copy(camera.matrixWorld).invert();

    const point = new THREE.Vector3(10, 1.7, 15);
    const proofProjected = projectNpcProofPoint(camera, point.x, point.y, point.z, 1280, 800);
    const projected = point.clone().project(camera);
    const viewPoint = point.clone().applyMatrix4(camera.matrixWorldInverse);
    const clip = new THREE.Vector4(point.x, point.y, point.z, 1)
      .applyMatrix4(camera.matrixWorldInverse)
      .applyMatrix4(camera.projectionMatrix);
    const manual = {
      x: clip.x / clip.w,
      y: clip.y / clip.w,
      z: clip.z / clip.w,
    };
    expect(projected.x).toBeCloseTo(manual.x, 8);
    expect(projected.y).toBeCloseTo(manual.y, 8);
    expect(projected.z).toBeCloseTo(manual.z, 8);
    expect(proofProjected.ndcX).toBeCloseTo(manual.x, 8);
    expect(proofProjected.ndcY).toBeCloseTo(manual.y, 8);
    expect(proofProjected.ndcZ).toBeCloseTo(manual.z, 8);
    expect(proofProjected.frameLabel).toBe("in-frame");
    expect(proofProjected.screenX).toBeCloseTo(640, 4);
    expect(proofProjected.screenY).toBeCloseTo(400, 4);
    expect(viewPoint.z).toBeLessThan(0);
    expect(Math.abs(projected.x)).toBeLessThan(0.001);
    expect(Math.abs(projected.y)).toBeLessThan(0.001);
    expect(Math.abs(projected.z)).toBeLessThanOrEqual(1);
    expect(projectNpcProofPoint(camera, 14.8, 1.7, 15, 1280, 800).frameLabel).toBe("edge");
    expect(projectNpcProofPoint(camera, 20, 1.7, 15, 1280, 800).frameLabel).toBe("out-of-frame");
    expect(projectNpcProofPoint(camera, 10, 1.7, 25, 1280, 800).frameLabel).toBe("behind-camera");
  });

  it("keeps the browser capture-state integrity contract explicit", async () => {
    const fs = await import("node:fs/promises");
    const engineSource = await fs.readFile(new URL("../src/game/core/GameEngine.ts", import.meta.url), "utf8");
    const proofSource = await fs.readFile(new URL("../scripts/proof-npc-population-volume.mjs", import.meta.url), "utf8");
    expect(engineSource).toContain("getProofCaptureState");
    expect(engineSource).toContain("getNpcProofState");
    expect(proofSource).toContain("proofHideLocalAvatar !== true");
    expect(proofSource).toContain("localAvatarGroupVisible !== false");
    expect(proofSource).toContain("proofHideNpcs !== false");
    expect(proofSource).toContain("npcGroupVisible !== true");
    expect(proofSource).toContain('captureAt("t05", 5000)');
    expect(proofSource).toContain('captureAt("t20", 20000)');
    expect(proofSource).toContain('captureAt("t35", 35000)');
  });

  it("records aligned continuous-cohort exact captures, owner attribution, finite state, and angular consistency", () => {
    for (const seed of [PRODUCTION_SEED, ...ROBUSTNESS_SEEDS]) {
      const measured = measureContinuousBrowserOrder(seed);
      expect(measured.initialTotal, `seed ${seed} initial class-rush cohort`).toBe(50);
      expect(measured.finalTotal, `seed ${seed} final cohort remains populated`).toBeGreaterThan(0);
      expect(measured.finiteViolations, `seed ${seed} finite walker state`).toBe(0);
      expect(measured.rows.map((row) => row.view.id)).toEqual(VIEWS.map((view) => view.id));
      expect(measured.simulationTimeSeconds).toBeCloseTo(212.5, 5);

      for (const row of measured.rows) {
        expect(Object.keys(row.exactCaptures).sort(), `${row.view.id} exact capture keys`).toEqual(["t05", "t20", "t35"]);
        expect(row.owners.size, `${row.view.id} path/plaza owner evidence`).toBeGreaterThan(0);
        expect(row.meanAngularCount).toBeGreaterThanOrEqual(0);
        expect(Number.isFinite(row.meanAngularCount)).toBe(true);
        expect(row.angularTimeWithAnyPct).toBeGreaterThanOrEqual(0);
        expect(row.angularTimeWithAnyPct).toBeLessThanOrEqual(100);
        expect(Number.isInteger(row.closeInitialPlacementWithin30m)).toBe(true);
        expect(Number.isInteger(row.closeReplacementPopInsWithin30m)).toBe(true);
        let previousTime = row.viewIndex === 0 ? 2.5 : 2.5 + row.viewIndex * 35;
        for (const label of ["t05", "t20", "t35"] as const) {
          const capture = row.exactCaptures[label]!;
          expect(capture.finite, `${row.view.id}/${label} finite exact capture`).toBe(true);
          expect(capture.simulationTimeSeconds, `${row.view.id}/${label} continuous monotonic capture time`).toBeGreaterThan(previousTime);
          previousTime = capture.simulationTimeSeconds;
          for (const npc of capture.rows) {
            expect(npc.signedAngleDeg).toBeCloseTo(signedAngleDeg(row.view, npc.x, npc.z), 8);
            expect(npc.primaryAngular).toBe(
              npc.distanceM >= 8 && npc.distanceM <= 45 && Math.abs(npc.signedAngleDeg) <= HALF_ANGLE_DEG,
            );
            expect(npc.owner === "unowned" || npc.owner.startsWith("path:") || npc.owner.startsWith("plaza:")).toBe(true);
          }
        }
      }
    }
  }, 120_000);

  it("has no close replacement pop-ins after an established fixed-locality cohort", () => {
    // Continuous cross-district teleport placement is reported separately as
    // lifecycle evidence. The stable-cohort integrity check remains exact: once
    // a fixed locality has established its cohort, ordinary updates must not
    // manufacture close replacement pedestrians.
    for (const view of VIEWS) {
      expect(measureEstablishedStaticPopIns(view, PRODUCTION_SEED), `${view.id} established-cohort close pop-ins`).toBe(0);
    }
  }, 120_000);
});
