import { describe, expect, it } from "vitest";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";
import type { InputFrame } from "../src/game/core/systems";
import { createInputFrame } from "../src/game/input/types";
import { PERF_COUNTER_IDS, PERF_PHASE_IDS, PERF_ATTRIBUTION_SCHEMA_VERSION, perfAttribution } from "../src/game/perf/attribution";
import { createPlayerController } from "../src/game/player/PlayerController";
import { createFlatCollision } from "../src/game/player/flatCollision";
import { createWorldMaterials } from "../src/game/render/materials";
import { ChunkBuilder } from "../src/game/world/chunks";
import { createCollisionSystem } from "../src/game/world/collision";
import { buildTerrain } from "../src/game/world/terrain";
import type { WorldSnapshot } from "../src/types/world";

function frame(overrides: Partial<InputFrame> = {}): InputFrame {
  return { ...createInputFrame(), ...overrides };
}

function resetRecorder(enabled = false): void {
  perfAttribution.reset();
  perfAttribution.configure({ enabled, userTiming: false, capacity: 8 });
}

function runInstrumentedMovement(enabled: boolean): {
  transform: { x: number; y: number; z: number; yaw: number; pitch: number };
  samples: ReturnType<typeof perfAttribution.snapshot>["samples"];
} {
  resetRecorder(enabled);
  const collision = createFlatCollision();
  const controller = createPlayerController({ spawn: { x: 0, y: 0, z: 0, yaw: 0 } });
  const input = frame({ moveZ: 1, sprint: true });
  for (let index = 0; index < 12; index += 1) {
    perfAttribution.beginFrame(index * 16.7);
    controller.update(1 / 60, input, collision);
    perfAttribution.endFrame();
  }
  const { x, y, z, yaw, pitch } = controller.transform;
  return { transform: { x, y, z, yaw, pitch }, samples: perfAttribution.snapshot().samples };
}

function wallWorld(): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: -100, minZ: -100, maxX: 100, maxZ: 100 };
  world.lines.push({ id: "instrumented-wall", points: [[4, -10], [4, 10]], kind: "wall", width: 0.5 });
  return world;
}

function flatWorld(cols: number, rows: number): WorldSnapshot {
  const world = emptyWorldSnapshot();
  world.bounds = { minX: 0, minZ: 0, maxX: (cols - 1) * 10, maxZ: (rows - 1) * 10 };
  world.terrain = {
    cellSize: 10,
    originX: 0,
    originZ: 0,
    cols,
    rows,
    heights: new Array(cols * rows).fill(0),
  };
  return world;
}

describe("production performance attribution recorder", () => {
  it("is a no-output no-op while disabled", () => {
    resetRecorder(false);
    perfAttribution.beginFrame(0);
    perfAttribution.beginPhase("input-read");
    perfAttribution.count("fixedSubsteps", 10);
    perfAttribution.endPhase("input-read");
    perfAttribution.endFrame();

    const state = perfAttribution.state();
    expect(state.enabled).toBe(false);
    expect(state.ringSamples).toBe(0);
    expect(state.totalFramesRecorded).toBe(0);
    expect(perfAttribution.snapshot().samples).toEqual([]);
  });

  it("emits versioned monotonic rAF-aligned frame samples with counters and ring overflow metadata", () => {
    perfAttribution.reset();
    perfAttribution.configure({ enabled: true, userTiming: false, capacity: 3 });

    for (let index = 0; index < 4; index += 1) {
      const rafMs = 1000 + index * 16.7;
      perfAttribution.beginFrame(rafMs);
      perfAttribution.beginPhase("input-read");
      perfAttribution.count("fixedSubsteps", 2);
      perfAttribution.endPhase("input-read");
      if (index === 1) perfAttribution.markShadowRenderIncluded();
      perfAttribution.endFrame();
    }

    const snapshot = perfAttribution.snapshot();
    expect(snapshot.schemaVersion).toBe(PERF_ATTRIBUTION_SCHEMA_VERSION);
    expect(snapshot.kind).toBe("uva-production-perf-attribution");
    expect(snapshot.capacity).toBe(3);
    expect(snapshot.ringSamples).toBe(3);
    expect(snapshot.totalFramesRecorded).toBe(4);
    expect(snapshot.overflowDroppedSamples).toBe(1);
    expect(snapshot.phaseIds).toEqual(PERF_PHASE_IDS);
    expect(snapshot.counterIds).toEqual(PERF_COUNTER_IDS);
    expect(snapshot.samples.map((sample) => sample.frameIndex)).toEqual([2, 3, 4]);
    for (const [index, sample] of snapshot.samples.entries()) {
      expect(sample.schemaVersion).toBe(PERF_ATTRIBUTION_SCHEMA_VERSION);
      expect(sample.rafTimestampMs).toBeCloseTo(1000 + (index + 1) * 16.7, 5);
      expect(sample.startedAtMs).toBeLessThanOrEqual(sample.endedAtMs);
      expect(sample.durationMs).toBeGreaterThanOrEqual(0);
      expect(sample.phases["input-read"]).toBeGreaterThanOrEqual(0);
      expect(sample.counters.fixedSubsteps).toBe(2);
      expect(sample.counters.collisionRaycastDownCalls).toBe(0);
    }
    expect(snapshot.samples[0]?.shadowRenderIncluded).toBe(true);
    expect(snapshot.samples[1]?.shadowRenderIncluded).toBe(false);
    expect(snapshot.unavailablePhases["scene-render-enqueue"]).toContain("WebGLRenderer.render");
  });

  it("produces identical deterministic movement transforms disabled and enabled", () => {
    const disabled = runInstrumentedMovement(false);
    const enabled = runInstrumentedMovement(true);

    expect(disabled.samples).toEqual([]);
    expect(enabled.transform).toEqual(disabled.transform);
    expect(enabled.samples.length).toBeGreaterThan(0);
    expect(enabled.samples.some((sample) => sample.counters.fixedSubsteps > 0)).toBe(true);
    expect(enabled.samples.some((sample) => sample.phases["movement-fixed-substeps"] !== undefined)).toBe(true);
    perfAttribution.setEnabled(false);
    perfAttribution.reset();
  });

  it("preserves collision query results while recording query and candidate counters", () => {
    const collision = createCollisionSystem(wallWorld());
    resetRecorder(false);
    const disabledHits = collision.resolveCircle(3.8, 0, 0.5, 0);
    const disabledGround = collision.raycastDown(3.8, 0, 4);

    resetRecorder(true);
    perfAttribution.beginFrame(2000);
    const enabledHits = collision.resolveCircle(3.8, 0, 0.5, 0);
    const enabledGround = collision.raycastDown(3.8, 0, 4);
    perfAttribution.endFrame();

    expect(enabledHits).toEqual(disabledHits);
    expect(enabledGround).toBe(disabledGround);
    const sample = perfAttribution.snapshot().samples[0];
    expect(sample?.counters.collisionResolveCircleCalls).toBe(1);
    expect(sample?.counters.collisionRaycastDownCalls).toBe(1);
    expect(sample?.counters.terrainHeightSampleQueries).toBe(1);
    expect(sample?.counters.collisionCandidateIterations).toBeGreaterThan(0);
    expect(sample?.phases["collision-query"]).toBeGreaterThanOrEqual(0);
    collision.dispose();
    perfAttribution.setEnabled(false);
    perfAttribution.reset();
  });

  it("records terrain LOD evaluation and rebuild work only inside enabled frames", () => {
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrain = buildTerrain(flatWorld(33, 33), chunks, materials);

    resetRecorder(false);
    perfAttribution.beginFrame(100);
    terrain.updateView(150, 150);
    perfAttribution.endFrame();
    expect(perfAttribution.snapshot().samples).toEqual([]);

    resetRecorder(true);
    perfAttribution.beginFrame(200);
    terrain.updateView(2000, 160);
    perfAttribution.endFrame();

    const sample = perfAttribution.snapshot().samples[0];
    expect(sample?.counters.terrainLodTilesEvaluated).toBeGreaterThan(0);
    expect(sample?.counters.terrainTileRebuilds).toBeGreaterThan(0);
    expect(sample?.counters.terrainTrianglesRebuilt).toBeGreaterThan(0);
    expect(sample?.phases["terrain-lod-update"]).toBeGreaterThanOrEqual(0);
    expect(sample?.phases["terrain-tile-rebuild"]).toBeGreaterThanOrEqual(0);
    materials.dispose();
    perfAttribution.setEnabled(false);
    perfAttribution.reset();
  });
});
