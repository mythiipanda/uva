import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { ARCHITECTURE_SOURCE_ENTRANCE, ARCHITECTURE_SOURCE_HEIGHT, ARCHITECTURE_SOURCE_MANUAL, ARCHITECTURE_SOURCE_TYPOLOGY } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { pushBuildingArchitecture } from "../src/game/world/architecture-details";
import { simplifyRing } from "../src/game/world/geo";
import { MCCORMICK_GEORGIAN_DORM_ENTRANCES } from "../src/game/world/mccormick-georgian-dorm";
import { MEASURED_BUILDING_HEIGHT_BY_ID } from "../src/game/world/measured-building-evidence";
import type { FacadeEntranceEvidencePack } from "../scripts/lib/facade-entrance-evidence";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const evidencePack = JSON.parse(readFileSync("data/evidence/facade-entrance/mccormick-georgian-dorm.v1.json", "utf8")) as FacadeEntranceEvidencePack;
const cohort = ["w338429403", "w44528132", "w44528094"] as const;
const expectedHeights = { w338429403: 10.8, w44528132: 11.2, w44528094: 14.1 } as const;
const baselineTriangles = { w338429403: 166, w44528132: 166, w44528094: 166 } as const;

function building(id: string) {
  const value = world.buildings.find((candidate) => candidate.id === id);
  if (!value) throw new Error(`missing ${id}`);
  return value;
}

function productionRing(id: string) {
  const footprint = building(id).footprint;
  const xs = footprint.map((point) => point[0]);
  const zs = footprint.map((point) => point[1]);
  const halfWidth = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...zs) - Math.min(...zs)) / 2;
  return simplifyRing(footprint, Math.min(0.5, Math.max(0.15, halfWidth * 0.04)));
}

function nearestEdge(position: readonly [number, number], ring: readonly (readonly number[])[]) {
  let best: { index: number; distance: number; interiorClearance: number; length: number } | undefined;
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0]! - a[0]!;
    const dz = b[1]! - a[1]!;
    const length = Math.hypot(dx, dz);
    const ux = dx / length;
    const uz = dz / length;
    const raw = (position[0] - a[0]!) * ux + (position[1] - a[1]!) * uz;
    const along = Math.max(0, Math.min(length, raw));
    const distance = Math.hypot(position[0] - (a[0]! + ux * along), position[1] - (a[1]! + uz * along));
    const candidate = { index, distance, interiorClearance: Math.min(along, length - along), length };
    if (!best || candidate.distance < best.distance || (candidate.distance === best.distance && candidate.length > best.length)) best = candidate;
  }
  return best!;
}

describe("bounded McCormick Georgian dormitory cohort", () => {
  it("integrates the original three measured dormitory rows, adds the six R5 scalar rows, and corrects only the original landmark typology", () => {
    for (const id of cohort) {
      const target = building(id);
      expect(target.height).toBeCloseTo(expectedHeights[id], 5);
      expect(target.architecture).toMatchObject({ typology: "georgian-revival", confidence: "manual", opening: "punched", trim: "painted-white", roofline: "eave", entrance: "recessed" });
      const flags = target.architecture?.sourceFlags ?? 0;
      for (const flag of [ARCHITECTURE_SOURCE_HEIGHT, ARCHITECTURE_SOURCE_MANUAL, ARCHITECTURE_SOURCE_TYPOLOGY, ARCHITECTURE_SOURCE_ENTRANCE]) expect(flags & flag).not.toBe(0);
      expect(MEASURED_BUILDING_HEIGHT_BY_ID.get(id)).toMatchObject({ confidence: 100, target: "peak", heightMeters: expectedHeights[id] });
    }
    const r5MeasuredHeights = { w44528229: 13.2, w44528738: 11.0, w44528235: 11.4, w338429291: 11.2, w44528657: 11.6, w338429292: 11.0 } as const;
    for (const [id, heightMeters] of Object.entries(r5MeasuredHeights)) {
      expect(MEASURED_BUILDING_HEIGHT_BY_ID.get(id)).toMatchObject({ confidence: 100, target: "peak", heightMeters });
      expect(building(id).architecture?.typology).toBe("small-house");
    }
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.has("w338429400")).toBe(false);
    expect(building("w338429400").architecture?.typology).toBe("small-house");
    expect(MEASURED_BUILDING_HEIGHT_BY_ID.get("w44528094")?.measuredPeakMeters).toBe(19.62);
  });

  it("keeps exact OSM entrance anchors on production facade edges without cross-corner snapping", () => {
    for (const [id, anchors] of Object.entries(MCCORMICK_GEORGIAN_DORM_ENTRANCES)) {
      const ring = productionRing(id);
      const record = evidencePack.records.find((candidate) => candidate.target.buildingId === id);
      const evidenceEntrances = record?.facades.flatMap((facade) => facade.entrances) ?? [];
      expect(evidenceEntrances.map((entrance) => `${entrance.osmElementId}:${entrance.positionLocal[0]},${entrance.positionLocal[1]}`).sort()).toEqual(
        anchors.map((anchor) => `${anchor.osmNodeId}:${anchor.position[0]},${anchor.position[1]}`).sort(),
      );
      for (const anchor of anchors) {
        const point = world.points.find((candidate) => candidate.id === anchor.osmNodeId);
        expect(point?.position[0]).toBeCloseTo(anchor.position[0], 5);
        expect(point?.position[1]).toBeCloseTo(anchor.position[1], 5);
        const join = nearestEdge(anchor.position, ring);
        expect(join.distance).toBeLessThanOrEqual(0.25);
        expect(join.length).toBeGreaterThan(4);
      }
    }
  });

  it("uses restrained multi-floor punched dormitory detail within the bounded cost uplift", () => {
    for (const id of cohort) {
      const target = building(id);
      const ring = productionRing(id);
      const run = () => {
        const solid = createSink();
        const glazing = createSink();
        const summary = pushBuildingArchitecture(solid, glazing, target, ring, target.height);
        return { solid, glazing, summary };
      };
      const first = run();
      const second = run();
      expect(first.summary.style).toBe("residential");
      expect(first.summary.windows).toBeGreaterThan(7);
      expect(first.summary.windows).toBeLessThanOrEqual(28);
      expect(first.summary.entrances).toBe(MCCORMICK_GEORGIAN_DORM_ENTRANCES[id]!.length);
      expect(first.summary.secondaryEntrances).toBe(0);
      expect(first.summary).toEqual(second.summary);
      expect(first.solid.triangleCount).toBe(second.solid.triangleCount);
      expect(first.glazing.triangleCount).toBe(second.glazing.triangleCount);
      const combined = first.solid.triangleCount + first.glazing.triangleCount;
      const uplift = combined - baselineTriangles[id];
      expect(uplift).toBeLessThan(350);
      expect(uplift).toBeLessThan(600);
      expect(first.glazing.triangleCount).toBe(first.summary.windows * 2);
    }
  });
});
