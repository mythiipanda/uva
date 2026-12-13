import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import type { Vec2, WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createSink } from "../src/game/render/merge";
import { ChunkBuilder } from "../src/game/world/chunks";
import { planFacadeOpenings, pushBuildingArchitecture, type FacadeOpeningPlan } from "../src/game/world/architecture-details";
import { pushBuilding } from "../src/game/world/buildings";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ensureCCW, polygonCentroid, simplifyRing } from "../src/game/world/geo";
import {
  architectureBuildingWithLawnRangeEvidence,
  LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY,
  LAWN_RANGE_MASSING_EVIDENCE_ENTRIES,
  LAWN_RANGE_MASSING_TARGET_IDS,
  lawnRangeMassingEvidenceFor,
} from "../src/game/world/lawn-range-evidence";
import { resolveBuildingHeight } from "../src/game/world/massing";

const world = worldJson as unknown as WorldSnapshot;
const frontage = createFrontageIndex(world);
const EXPECTED_TARGET_IDS = [
  "w339379991",
  "w339379993",
  "w339379992",
  "w339379990",
  "w339377833",
  "w339377834",
  "w339377828",
  "w339377830",
] as const;

function building(id: string): WorldBuilding {
  const found = world.buildings.find((candidate) => candidate.id === id);
  if (!found) throw new Error(`missing production building ${id}`);
  return found;
}

function productionRing(input: WorldBuilding): [number, number][] {
  const ring = ensureCCW(input.footprint);
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of ring) {
    minX = Math.min(minX, point[0]!);
    maxX = Math.max(maxX, point[0]!);
    minZ = Math.min(minZ, point[1]!);
    maxZ = Math.max(maxZ, point[1]!);
  }
  const halfWidth = Math.min(maxX - minX, maxZ - minZ) / 2;
  const epsilon = Math.min(0.5, Math.max(0.15, halfWidth * 0.04));
  return simplifyRing(ring, epsilon) as [number, number][];
}

function targetPlan(id: string) {
  const input = building(id);
  const ring = productionRing(input);
  const height = resolveBuildingHeight(input);
  const evidence = lawnRangeMassingEvidenceFor(id);
  if (!evidence) throw new Error(`missing evidence for ${id}`);
  const architectureBuilding = architectureBuildingWithLawnRangeEvidence(input, height);
  const frontEdgeIndex = frontage.chooseEdgeIndex(ring);
  const entranceAnchor = frontEdgeIndex === undefined ? undefined : frontage.chooseEntranceAnchor(ring, frontEdgeIndex);
  const plan = planFacadeOpenings(architectureBuilding, ring, height, {
    ...(frontEdgeIndex === undefined ? {} : { frontEdgeIndex }),
    ...(entranceAnchor === undefined ? {} : { entranceAlongMeters: entranceAnchor.centeredAlongMeters }),
    suppressedOpeningEdgeIndices: evidence.simplifiedOpeningEdgeIndices,
    openingTopReserveMeters: evidence.openingTopReserveMeters,
  });
  return { input, ring, height, evidence, architectureBuilding, plan };
}

function pointSegmentDistanceMeters(point: Vec2, a: Vec2, b: Vec2): number {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-10) return Math.hypot(point[0] - a[0], point[1] - a[1]);
  const t = Math.max(0, Math.min(1, ((point[0] - a[0]) * dx + (point[1] - a[1]) * dz) / lengthSquared));
  return Math.hypot(point[0] - (a[0] + dx * t), point[1] - (a[1] + dz * t));
}

function polylineDistanceMeters(point: Vec2, line: Vec2[]): number {
  let best = Infinity;
  for (let index = 0; index + 1 < line.length; index += 1) {
    best = Math.min(best, pointSegmentDistanceMeters(point, line[index]!, line[index + 1]!));
  }
  return best;
}

function edgeDistances(ring: readonly Vec2[], line: Vec2[]): number[] {
  return ring.map((a, index) => {
    const b = ring[(index + 1) % ring.length]!;
    return polylineDistanceMeters([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], line);
  });
}

function colonnadeLine(id: string): Vec2[] {
  const lineId = id.startsWith("w339379") ? "w267801594" : "w267801599";
  const line = world.lines.find((candidate) => candidate.id === lineId);
  if (!line) throw new Error(`missing colonnade centerline ${lineId}`);
  return line.points;
}

describe("exact Lawn connector one-story massing evidence", () => {
  it("contains exactly the approved eight-ID cohort with bounded one-story evidence and no expansion", () => {
    expect(LAWN_RANGE_MASSING_TARGET_IDS).toEqual([...EXPECTED_TARGET_IDS]);
    expect(new Set(LAWN_RANGE_MASSING_TARGET_IDS).size).toBe(8);
    expect(LAWN_RANGE_MASSING_EVIDENCE_ENTRIES).toHaveLength(8);
    const forbidden = new Set(["w339377826", "w339379986", "w44528089", "w44528648"]);
    for (const entry of LAWN_RANGE_MASSING_EVIDENCE_ENTRIES) {
      expect(EXPECTED_TARGET_IDS).toContain(entry.buildingId);
      expect(forbidden.has(entry.buildingId)).toBe(false);
      expect(entry.wallPlateMeters).toBe(3.05);
      expect(entry.effectiveLevels).toBe(1);
      expect(entry.maximumWallPlateMeters).toBe(3.35);
      expect(entry.openingTopReserveMeters).toBe(0.42);
      expect(entry.evidenceLabel).toContain("HABS VA,2-CHAR,1B");
      expect(entry.inferenceLabel).toContain("bounded construction inference");
    }
  });

  it("resolves exact target wallplates and leaves pavilion, hotel, and ordinary two-level controls unchanged", () => {
    for (const id of EXPECTED_TARGET_IDS) {
      expect(resolveBuildingHeight(building(id))).toBe(3.05);
    }
    expect(resolveBuildingHeight(building("w339377826"))).toBeCloseTo(11.7, 8);
    expect(resolveBuildingHeight(building("w339379986"))).toBeCloseTo(11.7, 8);
    expect(resolveBuildingHeight(building("w44528089"))).toBeCloseTo(7.1, 8);
    expect(resolveBuildingHeight(building("w44528648"))).toBeCloseTo(8.3, 8);
    expect(resolveBuildingHeight(building("w673015937"))).toBeCloseTo(8.3, 8);
  });

  it("pins packed and production-simplified colonnade ownership edges by measured centerline proximity", () => {
    const expectedPacked = new Map<string, number[]>([
      ["w339379991", [2]],
      ["w339379993", [2]],
      ["w339379992", [2]],
      ["w339379990", [3]],
      ["w339377833", [3, 4]],
      ["w339377834", [3, 4]],
      ["w339377828", [3, 4]],
      ["w339377830", [3, 4]],
    ]);
    const expectedSimplified = new Map<string, number[]>([
      ["w339379991", [2]],
      ["w339379993", [2]],
      ["w339379992", [2]],
      ["w339379990", [3]],
      ["w339377833", [0]],
      ["w339377834", [0]],
      ["w339377828", [0]],
      ["w339377830", [0]],
    ]);
    for (const id of EXPECTED_TARGET_IDS) {
      const input = building(id);
      const evidence = lawnRangeMassingEvidenceFor(id)!;
      const line = colonnadeLine(id);
      expect([...evidence.colonnadeOpeningEdgeIndices]).toEqual(expectedPacked.get(id));
      expect([...evidence.simplifiedOpeningEdgeIndices]).toEqual(expectedSimplified.get(id));

      const packedDistances = edgeDistances(input.footprint, line);
      for (const edgeIndex of evidence.colonnadeOpeningEdgeIndices) {
        expect(packedDistances[edgeIndex]!).toBeLessThan(2);
      }
      for (const [edgeIndex, distance] of packedDistances.entries()) {
        if (!evidence.colonnadeOpeningEdgeIndices.includes(edgeIndex)) expect(distance).toBeGreaterThan(3);
      }

      const simplified = productionRing(input);
      const simplifiedDistances = edgeDistances(simplified, line);
      for (const edgeIndex of evidence.simplifiedOpeningEdgeIndices) {
        expect(simplifiedDistances[edgeIndex]!).toBeLessThan(2);
      }
      for (const [edgeIndex, distance] of simplifiedDistances.entries()) {
        if (!evidence.simplifiedOpeningEdgeIndices.includes(edgeIndex)) expect(distance).toBeGreaterThan(3);
      }
    }
  });

  it("uses effective one-level opening plans with no upper or above-wall cells and preserves non-colonnade ground openings", () => {
    for (const id of EXPECTED_TARGET_IDS) {
      const { height, evidence, architectureBuilding, plan } = targetPlan(id);
      expect(height).toBe(3.05);
      expect(architectureBuilding.levels).toBe(1);
      if (!plan) {
        expect(building(id).architecture?.opening).toBe("sparse");
        continue;
      }
      const openings = plan.edges.flatMap((edge) => edge.openings.map((opening) => ({ edge, opening })));
      expect(openings.length).toBeGreaterThan(0);
      for (const { edge, opening } of openings) {
        expect(opening.floor).toBe(0);
        expect(opening.centerYMeters).toBeCloseTo(1.76, 8);
        expect(opening.centerYMeters + opening.heightMeters / 2).toBeLessThanOrEqual(height + 1e-6);
        expect(evidence.simplifiedOpeningEdgeIndices).not.toContain(edge.edgeIndex);
      }
    }
    const punched = targetPlan("w339379990");
    expect(punched.plan).not.toBeNull();
    expect(punched.plan?.edges.some((edge) => edge.edgeIndex !== 3 && edge.openings.length > 0)).toBe(true);
    expect(punched.plan?.edges.find((edge) => edge.edgeIndex === 3)?.openings).toEqual([]);
  });

  it("suppresses only duplicate colonnade-frontage windows/entrances while preserving rear ground openings", () => {
    const expectedWindowCounts = new Map<string, number>([
      ["w339379991", 1],
      ["w339379993", 1],
      ["w339379992", 1],
      ["w339379990", 1],
      ["w339377833", 1],
      ["w339377834", 1],
      ["w339377828", 2],
      ["w339377830", 2],
    ]);
    for (const id of EXPECTED_TARGET_IDS) {
      const { ring, height, evidence, architectureBuilding, plan } = targetPlan(id);
      const solid = createSink();
      const glazing = createSink();
      const summary = pushBuildingArchitecture(solid, glazing, architectureBuilding, ring, height, {
        suppressedOpeningEdgeIndices: evidence.simplifiedOpeningEdgeIndices,
        openingTopReserveMeters: evidence.openingTopReserveMeters,
        ...(plan ? { openingPlan: plan } : { openingPlan: null }),
      });
      expect(summary.windows).toBe(expectedWindowCounts.get(id));
      expect(summary.entrances).toBe(0);
      expect(glazing.triangleCount).toBeGreaterThan(0);
      for (let triangle = 0; triangle < glazing.triangleCount; triangle += 1) {
        const offset = triangle * 9;
        const x = (glazing.positions[offset]! + glazing.positions[offset + 3]! + glazing.positions[offset + 6]!) / 3;
        const z = (glazing.positions[offset + 2]! + glazing.positions[offset + 5]! + glazing.positions[offset + 8]!) / 3;
        for (const edgeIndex of evidence.simplifiedOpeningEdgeIndices) {
          const a = ring[edgeIndex]!;
          const b = ring[(edgeIndex + 1) % ring.length]!;
          expect(pointSegmentDistanceMeters([x, z], a, b)).toBeGreaterThan(2.5);
        }
      }
    }
  });

  it("keeps ordinary non-target entrance generation unchanged by the suppression plumbing", () => {
    const input = building("w673015937");
    const solid = createSink();
    const glazing = createSink();
    const summary = pushBuildingArchitecture(solid, glazing, input, ensureCCW(input.footprint), resolveBuildingHeight(input), {});
    expect(summary.entrances).toBe(1);
    expect(summary.windows).toBeGreaterThan(0);
  });

  it("keeps vertical encoded wall tops at or below the evidence cap and roofs finite with positive rise", () => {
    for (const id of EXPECTED_TARGET_IDS) {
      const input = building(id);
      const chunks = new ChunkBuilder();
      pushBuilding(chunks, input);
      const ring = ensureCCW(input.footprint);
      const centroid = polygonCentroid(ring);
      const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
      let maxY = -Infinity;
      let finite = true;
      let maxEncodedVerticalWallY = -Infinity;
      let encodedVerticalWallTriangles = 0;
      for (let triangle = 0; triangle < solid.triangleCount; triangle += 1) {
        const positionOffset = triangle * 9;
        const normalOffset = triangle * 9;
        const ys = [solid.positions[positionOffset + 1]!, solid.positions[positionOffset + 4]!, solid.positions[positionOffset + 7]!];
        for (let vertex = 0; vertex < 9; vertex += 1) finite &&= Number.isFinite(solid.positions[positionOffset + vertex]!);
        maxY = Math.max(maxY, ...ys);
        const encoded = solid.colors[positionOffset]! < -0.5 && solid.colors[positionOffset + 3]! < -0.5 && solid.colors[positionOffset + 6]! < -0.5;
        const vertical = Math.abs(solid.normals[normalOffset + 1]!) < 1e-6;
        if (encoded && vertical) {
          encodedVerticalWallTriangles += 1;
          maxEncodedVerticalWallY = Math.max(maxEncodedVerticalWallY, ...ys);
        }
      }
      expect(finite).toBe(true);
      expect(encodedVerticalWallTriangles).toBeGreaterThan(0);
      expect(maxEncodedVerticalWallY).toBeLessThanOrEqual(3.05 + 1e-6);
      expect(maxY).toBeGreaterThan(3.05 + 0.5);
    }
  });

  it("keeps deterministic pre-chimney shell/detail triangles plus the exact appended chimney budget", () => {
    const preChimneyTriangles = new Map<string, number>([
      ["w339379991", 28],
      ["w339379993", 28],
      ["w339379992", 28],
      ["w339379990", 58],
      ["w339377833", 28],
      ["w339377834", 28],
      ["w339377828", 32],
      ["w339377830", 32],
    ]);
    for (const id of EXPECTED_TARGET_IDS) {
      const input = building(id);
      const chunks = new ChunkBuilder();
      pushBuilding(chunks, input);
      const ring = ensureCCW(input.footprint);
      const centroid = polygonCentroid(ring);
      const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
      const glazing = chunks.sinkFor(centroid[0], centroid[1], "window");
      const evidence = lawnRangeMassingEvidenceFor(id)!;
      expect(solid.triangleCount + glazing.triangleCount).toBe(
        preChimneyTriangles.get(id)! + evidence.chimneys.count * LAWN_RANGE_CHIMNEY_TRIANGLES_PER_CHIMNEY,
      );
    }
  });

  it("produces byte-stable repeated target generation summaries", () => {
    const generateDigest = () => {
      const hash = createHash("sha256");
      const layout: Array<Record<string, number>> = [];
      for (const id of EXPECTED_TARGET_IDS) {
        const chunks = new ChunkBuilder();
        pushBuilding(chunks, building(id));
        const ring = ensureCCW(building(id).footprint);
        const centroid = polygonCentroid(ring);
        for (const kind of ["solid", "window"] as const) {
          const sink = chunks.sinkFor(centroid[0], centroid[1], kind);
          hash.update(new Uint8Array(new Float32Array(sink.positions).buffer));
          hash.update(new Uint8Array(new Float32Array(sink.normals).buffer));
          hash.update(new Uint8Array(new Float32Array(sink.colors).buffer));
          layout.push({ id: Number(id.slice(1)), kind: kind === "solid" ? 0 : 1, triangles: sink.triangleCount, positions: sink.positions.length });
        }
      }
      hash.update(JSON.stringify(layout));
      return hash.digest("hex");
    };
    expect(generateDigest()).toBe(generateDigest());
  });
});
