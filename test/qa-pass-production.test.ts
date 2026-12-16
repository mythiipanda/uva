import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { frameDurationsFromAttributionSamples, QA_PRODUCTION_POSES } from "../scripts/lib/qa-pass-production";
import { axisCoords, lawnAxis } from "../src/game/world/lawn";
import { buildLawnSection, colonnadeStripEdgesAt } from "../src/game/world/lawn-section";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));
const axis = lawnAxis(world);
const terrain = createTerrainSampler(world.terrain);
const section = buildLawnSection(world, terrain);
const collision = createCollisionSystem(world);

function pose(id: string) {
  const found = QA_PRODUCTION_POSES.find(([poseId]) => poseId === id)?.[1];
  expect(found, id).toBeDefined();
  if (!found) throw new Error(`missing pose ${id}`);
  return found;
}

describe("production QA frame extraction", () => {
  it("reads durationMs from production perf-attribution samples", () => {
    expect(frameDurationsFromAttributionSamples([
      { durationMs: 4.25 },
      { durationMs: 0 },
      { durationMs: Number.NaN },
      { durationMs: -1 },
      {},
      null,
    ])).toEqual([4.25, 0]);
  });
});

describe("production QA colonnade poses", () => {
  it.each([
    ["02-close-east-colonnade-walking", 1],
    ["04-west-covered-colonnade-interior", -1],
  ] as const)("keeps %s inside the measured covered strip and collision-free", (id, side) => {
    expect(axis).not.toBeNull();
    expect(section).not.toBeNull();
    if (!axis || !section) return;
    const destination = pose(id);
    const coords = axisCoords(axis, destination.x, destination.z);
    const strip = section.colonnadeStrips[side];
    expect(strip, `strip side ${side}`).toBeDefined();
    if (!strip) return;
    const edges = colonnadeStripEdgesAt(strip, coords.t);
    expect(edges, `strip edges at t=${coords.t}`).not.toBeNull();
    if (!edges) return;
    const minL = Math.min(edges.frontL, edges.rearL);
    const maxL = Math.max(edges.frontL, edges.rearL);
    expect(coords.l).toBeGreaterThan(minL + 0.35);
    expect(coords.l).toBeLessThan(maxL - 0.35);
    expect(destination.groundY).toBeDefined();
    expect(Math.abs((destination.groundY ?? 0) - terrain.sampleHeight(destination.x, destination.z))).toBeLessThan(0.02);
    expect(collision.resolveCircle(destination.x, destination.z, 0.34, destination.groundY ?? 0)).toEqual([]);
  });
});
