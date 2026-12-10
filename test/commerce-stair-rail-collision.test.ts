import { afterAll, beforeAll, describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createCollisionSystem, type WorldCollisionSystem } from "../src/game/world/collision";
import {
  COMMERCE_MEASURED_STAIR_RAIL_IDS,
  COMMERCE_RAIL_HEIGHT_METERS,
  COMMERCE_RAIL_MOUNT_CLEARANCE_METERS,
  COMMERCE_RAIL_TOP_WIDTH_METERS,
  commerceRailNodeAt,
  commerceStairFrameAt,
  createCommerceRailNodes,
  createCommerceStairCenterline,
} from "../src/game/world/commerce-stair-rail-profile";
import { buildCommercePublicRealm } from "../src/game/world/landmarks/commerce-public-realm";
import { createSink } from "../src/game/render/merge";
import { collectMeasuredStairRuns, type MeasuredStairRun } from "../src/game/world/steps";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;
// The pre-rail world includes the eight bounded NCSEAT1 New Cabell bench
// segments. Keep this exact count so unrelated collision growth remains a
// deliberate review event rather than silent leakage.
const EXACT_BASE_COLLIDER_COUNT = 14_723;
const EXPECTED_BLOCKER_COUNT = 54;
const PLAYER_RADIUS = 0.32;

interface ExpectedRailSegment {
  id: string;
  lineId: string;
  side: -1 | 1;
  index: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  midX: number;
  midZ: number;
  outwardX: number;
  outwardZ: number;
  horizontalLength: number;
  capDeltaY: number;
  bottomY: number;
  topY: number;
}

interface RailExpectations {
  segments: ExpectedRailSegment[];
  perRun: Map<string, { run: MeasuredStairRun; centerlineLength: number; railLength: number; segmentCount: number }>;
}

function collectExpectedRailSegments(): RailExpectations {
  const terrain = createTerrainSampler(world.terrain);
  const measured = collectMeasuredStairRuns(world, terrain).byLineId;
  const segments: ExpectedRailSegment[] = [];
  const perRun = new Map<string, { run: MeasuredStairRun; centerlineLength: number; railLength: number; segmentCount: number }>();
  for (const lineId of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
    const run = measured.get(lineId);
    const centerline = run ? createCommerceStairCenterline(run.centerline) : null;
    if (!run || !centerline) throw new Error(`missing measured Commerce stair ${lineId}`);
    let railLength = 0;
    let segmentCount = 0;
    for (const side of [-1, 1] as const) {
      const nodes = createCommerceRailNodes(run, centerline, side);
      for (let index = 0; index < nodes.length - 1; index += 1) {
        const a = nodes[index]!;
        const b = nodes[index + 1]!;
        const mid = commerceRailNodeAt(nodes, (a.station + b.station) / 2);
        const horizontalLength = Math.hypot(b.x - a.x, b.z - a.z);
        railLength += horizontalLength;
        segmentCount += 1;
        segments.push({
          id: `commerce-rail:${lineId}:${side < 0 ? "negative" : "positive"}:${index}`,
          lineId,
          side,
          index,
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          midX: mid.x,
          midZ: mid.z,
          outwardX: mid.outwardX,
          outwardZ: mid.outwardZ,
          horizontalLength,
          capDeltaY: Math.abs(b.capY - a.capY),
          bottomY: Math.min(a.capY, b.capY) + COMMERCE_RAIL_MOUNT_CLEARANCE_METERS,
          topY: Math.max(a.capY, b.capY) + COMMERCE_RAIL_HEIGHT_METERS,
        });
      }
    }
    perRun.set(lineId, { run, centerlineLength: centerline.length, railLength, segmentCount });
  }
  return { segments, perRun };
}

function railOnlyHits(hits: readonly { id: string }[]): string[] {
  return hits.map((hit) => hit.id).filter((id) => id.startsWith("commerce-rail:"));
}

describe("Commerce measured stair rail collision ownership", () => {
  let collision: WorldCollisionSystem;
  let expectations: RailExpectations;

  beforeAll(() => {
    collision = createCollisionSystem(world);
    expectations = collectExpectedRailSegments();
  });

  afterAll(() => {
    collision.dispose();
  });

  it("registers one thin blocker for every visual rail segment at exact shared stations and elevations", () => {
    const terrain = createTerrainSampler(world.terrain);
    const cobb = world.buildings.find((building) => building.id === "w1290085119");
    const shumway = world.buildings.find((building) => building.id === "w1290085120");
    const visualStats = buildCommercePublicRealm(world, createSink(), createSink(), terrain, cobb, shumway);

    expect(expectations.segments).toHaveLength(EXPECTED_BLOCKER_COUNT);
    expect(collision.colliderCount).toBe(EXACT_BASE_COLLIDER_COUNT + EXPECTED_BLOCKER_COUNT);
    expect(visualStats.measuredStairRails.map((scan) => scan.railSegments)).toEqual([16, 28, 10]);
    for (const scan of visualStats.measuredStairRails) {
      const expected = expectations.perRun.get(scan.lineId)!;
      expect(expected.segmentCount).toBe(scan.railSegments);
      expect(expected.railLength).toBeCloseTo(scan.railLengthMeters, 2);
      expect(expected.centerlineLength).toBeCloseTo(scan.stairLengthMeters, 2);
    }

    const missing: string[] = [];
    const planLeakage: string[] = [];
    const verticalLeakage: string[] = [];
    const matchedIds = new Set<string>();
    let registrationProbes = 0;
    for (const segment of expectations.segments) {
      const centerHits = collision.resolveCapsule(
        segment.midX,
        segment.midZ,
        0.01,
        segment.bottomY + 0.02,
        segment.topY - 0.01,
      );
      registrationProbes += 1;
      if (!centerHits.some((hit) => hit.id === segment.id)) missing.push(segment.id);
      else matchedIds.add(segment.id);

      for (const lateral of [-0.08, 0.08]) {
        const x = segment.midX + segment.outwardX * lateral;
        const z = segment.midZ + segment.outwardZ * lateral;
        const hits = collision.resolveCapsule(x, z, 0.01, segment.bottomY + 0.02, segment.topY - 0.01);
        registrationProbes += 1;
        if (hits.some((hit) => hit.id === segment.id)) planLeakage.push(`${segment.id}:${lateral}`);
      }
      for (const [bottom, top, label] of [
        [segment.bottomY - 0.07, segment.bottomY - 0.02, "below"],
        [segment.topY + 0.02, segment.topY + 0.07, "above"],
      ] as const) {
        const hits = collision.resolveCapsule(segment.midX, segment.midZ, 0.01, bottom, top);
        registrationProbes += 1;
        if (hits.some((hit) => hit.id === segment.id)) verticalLeakage.push(`${segment.id}:${label}`);
      }
    }

    const maximumCapDelta = Math.max(...expectations.segments.map((segment) => segment.capDeltaY));
    console.log("commerce-rail-collision-registration", JSON.stringify({
      baselineColliders: EXACT_BASE_COLLIDER_COUNT,
      colliderCount: collision.colliderCount,
      colliderDelta: collision.colliderCount - EXACT_BASE_COLLIDER_COUNT,
      blockerSegments: expectations.segments.length,
      perRunSegments: Object.fromEntries([...expectations.perRun].map(([id, value]) => [id, value.segmentCount])),
      registrationProbes,
      matchedIds: matchedIds.size,
      missing: missing.length,
      planLeakage: planLeakage.length,
      verticalLeakage: verticalLeakage.length,
      railHalfWidth: COMMERCE_RAIL_TOP_WIDTH_METERS / 2,
      maximumSegmentCapDeltaY: Number(maximumCapDelta.toFixed(4)),
    }));
    expect(missing).toEqual([]);
    expect(matchedIds.size).toBe(EXPECTED_BLOCKER_COUNT);
    expect(planLeakage).toEqual([]);
    expect(verticalLeakage).toEqual([]);
  }, 120_000);

  it("blocks continuous lateral movement through every rail side without closing the inside walking edge", () => {
    const terrain = createTerrainSampler(world.terrain);
    const measured = collectMeasuredStairRuns(world, terrain).byLineId;
    const scanRows: Array<Record<string, number | string>> = [];
    let scanLines = 0;
    let samples = 0;
    let gaps = 0;
    for (const lineId of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
      const run = measured.get(lineId)!;
      const centerline = createCommerceStairCenterline(run.centerline)!;
      for (const side of [-1, 1] as const) {
        const nodes = createCommerceRailNodes(run, centerline, side);
        const sideId = side < 0 ? "negative" : "positive";
        for (const fraction of [0.25, 0.5, 0.75] as const) {
          const station = centerline.length * fraction;
          const node = commerceRailNodeAt(nodes, station);
          const insideX = node.x - node.outwardX * 0.46;
          const insideZ = node.z - node.outwardZ * 0.46;
          const supportY = collision.raycastDown(insideX, insideZ, 80);
          expect(supportY, `${lineId}/${sideId}/${fraction} inside support`).not.toBeNull();
          let firstRailDistance: number | null = null;
          let lastRailDistance: number | null = null;
          let lineGaps = 0;
          let endClear = true;
          for (let sample = 0; sample <= 60; sample += 1) {
            const distance = -0.46 + (0.92 * sample) / 60;
            const x = node.x + node.outwardX * distance;
            const z = node.z + node.outwardZ * distance;
            const hits = collision.resolveCircle(x, z, PLAYER_RADIUS, supportY!);
            samples += 1;
            const blocked = hits.some((hit) => hit.id.startsWith(`commerce-rail:${lineId}:${sideId}:`));
            if (blocked) {
              if (firstRailDistance === null) firstRailDistance = distance;
              lastRailDistance = distance;
            } else {
              if (firstRailDistance !== null && lastRailDistance !== null && distance < 0.36) lineGaps += 1;
              if (Math.abs(distance) > 0.45) endClear = endClear && !blocked;
            }
          }
          gaps += lineGaps;
          scanLines += 1;
          scanRows.push({
            lineId,
            side: sideId,
            fraction,
            firstRailDistance: Number((firstRailDistance ?? Number.NaN).toFixed(3)),
            lastRailDistance: Number((lastRailDistance ?? Number.NaN).toFixed(3)),
            gaps: lineGaps,
          });
          expect(firstRailDistance, `${lineId}/${sideId}/${fraction} no rail contact`).not.toBeNull();
          expect(firstRailDistance!, `${lineId}/${sideId}/${fraction} late contact`).toBeLessThanOrEqual(-0.32);
          expect(lastRailDistance!, `${lineId}/${sideId}/${fraction} early exit`).toBeGreaterThanOrEqual(0.32);
          expect(lineGaps, `${lineId}/${sideId}/${fraction} tunneled through rail`).toBe(0);
          expect(endClear, `${lineId}/${sideId}/${fraction} rail over-wide`).toBe(true);
        }
      }
    }
    console.log("commerce-rail-collision-lateral-scan", JSON.stringify({
      scanLines,
      samples,
      gaps,
      rows: scanRows,
    }));
    expect(scanLines).toBe(18);
    expect(samples).toBe(18 * 61);
    expect(gaps).toBe(0);
  }, 120_000);

  it("preserves forward stair movement, endpoint entry, support heights, and ordinary control surfaces", () => {
    const terrain = createTerrainSampler(world.terrain);
    const measured = collectMeasuredStairRuns(world, terrain).byLineId;
    let forwardProbes = 0;
    let endpointProbes = 0;
    for (const lineId of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
      const run = measured.get(lineId)!;
      const centerline = createCommerceStairCenterline(run.centerline)!;
      const insideOffset = run.width / 2 - 0.38;
      for (const fraction of [0.1, 0.5, 0.9] as const) {
        const frame = commerceStairFrameAt(centerline, centerline.length * fraction);
        for (const lateral of [0, insideOffset, -insideOffset] as const) {
          const x = frame.x + frame.nx * lateral;
          const z = frame.z + frame.nz * lateral;
          const supportY = collision.raycastDown(x, z, 80);
          expect(supportY, `${lineId}/${fraction}/${lateral} walking support`).not.toBeNull();
          const hits = collision.resolveCapsule(x, z, PLAYER_RADIUS, supportY! + 0.03, supportY! + 1.75);
          forwardProbes += 1;
          expect(hits, `${lineId}/${fraction}/${lateral} forward movement blocked`).toEqual([]);
        }
      }

      for (const endStation of [0, centerline.length] as const) {
        const frame = commerceStairFrameAt(centerline, endStation);
        const tangentX = -frame.nz;
        const tangentZ = frame.nx;
        for (const along of [-0.6, 0, 0.6] as const) {
          const x = frame.x + tangentX * along;
          const z = frame.z + tangentZ * along;
          const supportY = collision.raycastDown(x, z, 80) ?? terrain.sampleHeight(x, z);
          const hits = collision.resolveCapsule(x, z, PLAYER_RADIUS, supportY + 0.03, supportY + 1.75);
          endpointProbes += 1;
          expect(hits, `${lineId}/${endStation}/${along} endpoint blocked`).toEqual([]);
        }
      }
    }

    const expectedTreadHeights: Record<string, Array<[number, number, number]>> = {
      w341343968: [
        [-32.60178571428572, 368.74642857142857, -16.945232142857137],
        [-30.637500000000003, 363.675, -16.462553571428536],
        [-28.673214285714288, 358.60357142857146, -15.979874999999936],
        [-27.298214285714288, 355.05357142857144, -15.641999999999914],
      ],
      w341343974: [
        [-14.304039512369396, 346.07701772533375, -15.429512195121951],
        [-23.42092512116539, 342.3772144135897, -12.872195121951222],
        [-32.46743975577399, 338.50826475853694, -10.314878048780493],
        [-38.49844951217972, 335.9289649885018, -8.610000000000005],
      ],
      w339366938: [
        [-35.911764705882355, 386.25, -19.17029411764706],
        [-36.14705882352941, 381.25, -17.543235294117647],
        [-36.28823529411765, 378.25, -16.567],
      ],
    };
    let supportProbes = 0;
    for (const [lineId, probes] of Object.entries(expectedTreadHeights)) {
      for (const [x, z, expected] of probes) {
        const supportY = collision.raycastDown(x, z, 80);
        supportProbes += 1;
        expect(supportY, `${lineId} support missing`).not.toBeNull();
        expect(supportY!, `${lineId} support regression`).toBeCloseTo(expected, 9);
      }
    }

    const courtControls = [
      [-8, 342, -15.450000000000001],
      [2, 343, -13.934999999999999],
      [14, 340.5, -13.955635905266874],
      [25, 344, -13.898],
      [31, 357, -13.898],
      [34, 359, -13.898],
    ] as const;
    let courtProbes = 0;
    for (const [x, z, expected] of courtControls) {
      const supportY = collision.raycastDown(x, z, 80);
      courtProbes += 1;
      expect(supportY).not.toBeNull();
      expect(supportY!).toBeCloseTo(expected, 9);
      expect(collision.resolveCapsule(x, z, PLAYER_RADIUS, supportY! + 0.03, supportY! + 1.75)).toEqual([]);
    }

    let grassProbes = 0;
    for (const lineId of COMMERCE_MEASURED_STAIR_RAIL_IDS) {
      const run = measured.get(lineId)!;
      const centerline = createCommerceStairCenterline(run.centerline)!;
      for (const side of [-1, 1] as const) {
        const nodes = createCommerceRailNodes(run, centerline, side);
        const node = commerceRailNodeAt(nodes, centerline.length * 0.5);
        const x = node.x + node.outwardX * 0.8;
        const z = node.z + node.outwardZ * 0.8;
        const terrainY = terrain.sampleHeight(x, z);
        const supportY = collision.raycastDown(x, z, 80);
        grassProbes += 1;
        expect(supportY).not.toBeNull();
        expect(supportY!, `${lineId}/${side} grass support changed`).toBeCloseTo(terrainY, 9);
        expect(collision.resolveCapsule(x, z, PLAYER_RADIUS, supportY! + 0.03, supportY! + 1.75), `${lineId}/${side} grass collision`).toEqual([]);
      }
    }

    console.log("commerce-rail-collision-access-scan", JSON.stringify({
      forwardProbes,
      endpointProbes,
      supportProbes,
      courtProbes,
      grassProbes,
    }));
    expect(forwardProbes).toBe(27);
    expect(endpointProbes).toBe(18);
    expect(supportProbes).toBe(11);
    expect(courtProbes).toBe(6);
    expect(grassProbes).toBe(6);
  }, 120_000);
});
