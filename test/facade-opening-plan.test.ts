import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ensureCCW, polygonCentroid, simplifyRing } from "../src/game/world/geo";
import { resolveBuildingHeight } from "../src/game/world/massing";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import {
  facadeOpeningOwnershipRectanglesOverlap,
  planFacadeOpenings,
  pushBuildingArchitecture,
  REPETITIVE_TERRACE_BAY_DEPTH_PILOT,
  type FacadeOpeningPlan,
} from "../src/game/world/architecture-details";
import {
  encodeFacadeShaderColorR,
  encodeFacadeShaderMeta,
  FACADE_SHADER_OPENING_GRIDS,
  facadeOpeningGridCentimeterKey,
  facadeShaderOpeningGridIndex,
  resolveFacade,
} from "../src/game/world/architecture/profiles";
import { createSink } from "../src/game/render/merge";
import { decodeWorldPack } from "../src/game/world/pack";

const world = worldJson as unknown as WorldSnapshot;
const frontage = createFrontageIndex(world);

function productionSimpleRing(building: WorldBuilding): [number, number][] {
  const ring = ensureCCW(building.footprint);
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

function productionOpeningPlan(id: string): { building: WorldBuilding; ring: [number, number][]; height: number; plan: FacadeOpeningPlan } {
  const building = world.buildings.find((candidate) => candidate.id === id);
  if (!building) throw new Error(`missing ${id}`);
  const ring = productionSimpleRing(building);
  const height = resolveBuildingHeight(building);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  const entrance = edgeIndex === undefined ? undefined : frontage.chooseEntranceAnchor(ring, edgeIndex);
  const plan = planFacadeOpenings({ ...building, height }, ring, height, {
    ...(edgeIndex === undefined ? {} : { frontEdgeIndex: edgeIndex }),
    ...(entrance === undefined ? {} : { entranceAlongMeters: entrance.centeredAlongMeters }),
  });
  if (!plan) throw new Error(`opening plan did not activate for ${id}`);
  return { building, ring, height, plan };
}

function syntheticBuilding(): WorldBuilding {
  return {
    id: "opening-plan-synthetic",
    footprint: [[0, 0], [12, 0], [12, 9], [0, 9]],
    height: 10,
    kind: "academic",
    roof: "hipped",
    material: "brick",
    architecture: {
      typology: "classical-academic",
      opening: "punched",
      groundFloor: "punched",
      trim: "painted-white",
      roofline: "cornice",
      entrance: "none",
      confidence: "manual",
      sourceFlags: 0,
      featureFlags: 0,
      floorPitch: 3.55,
      bayPitch: 3.25,
      windowWidth: 1.05,
      windowHeight: 1.8,
    },
  };
}

describe("facade opening ownership census", () => {
  it("is deterministic, uniquely keyed, sorted, and overlap-free", () => {
    const { building, ring, height } = productionOpeningPlan("w1290085119");
    const first = planFacadeOpenings({ ...building, height }, ring, height, { frontEdgeIndex: 0 });
    const second = planFacadeOpenings({ ...building, height }, ring, height, { frontEdgeIndex: 0 });
    expect(second).toEqual(first);
    expect(first?.contractVersion).toBe("facade-opening-ownership-v1");
    if (!first) return;
    for (const edge of first.edges) {
      const keys = edge.openings.map((opening) => opening.key);
      expect(new Set(keys).size).toBe(keys.length);
      const sorted = [...edge.openings].sort((a, b) =>
        a.edgeIndex - b.edgeIndex || a.floor - b.floor || a.bay - b.bay || a.alongMeters - b.alongMeters || a.key.localeCompare(b.key)
      );
      expect(edge.openings.map((opening) => opening.key)).toEqual(sorted.map((opening) => opening.key));
      expect(facadeOpeningOwnershipRectanglesOverlap(edge.openings)).toBe(false);
      for (const opening of edge.openings) {
        expect(["applied-geometric", "deep-geometric", "shader-backing", "omitted"]).toContain(opening.representation);
      }
    }
  });

  it("keeps the two measured academic opening parameter fixtures exact", () => {
    const first = productionOpeningPlan("w1290085119").plan;
    expect([first.floorPitch, first.bayPitch, first.openingWidth, first.openingHeight]).toEqual([3.55, 3.25, 1.05, 1.8]);
    const second = productionOpeningPlan("w341343965").plan;
    expect([second.floorPitch, second.bayPitch, second.openingWidth, second.openingHeight]).toEqual([3.55, 3.5, 1.15, 2]);
    for (const plan of [first, second]) {
      for (const edge of plan.edges) {
        for (const opening of edge.openings.filter((candidate) => candidate.bay >= 0 && candidate.floor >= 0)) {
          const floorSteps = (opening.centerYMeters - 1.76) / plan.floorPitch;
          expect(Math.abs(floorSteps - Math.round(floorSteps))).toBeLessThan(1e-5);
          const baySteps = (opening.alongMeters + edge.xPhase) / plan.bayPitch;
          expect(Math.abs(baySteps - Math.round(baySteps))).toBeLessThan(1e-5);
        }
      }
    }
  });


  it("converts the bounded Hotels E/F repetitive sash census into exact deep openings", () => {
    for (const id of REPETITIVE_TERRACE_BAY_DEPTH_PILOT.buildingIds) {
      const { plan } = productionOpeningPlan(id);
      if (!plan.selectiveDepth) throw new Error(`missing selective depth for ${id}`);
      const frontEdge = plan.edges.find((edge) => edge.edgeIndex === plan.selectiveDepth!.edgeIndex);
      if (!frontEdge) throw new Error(`missing front edge census for ${id}`);
      const plannedPilot = plan.selectiveDepth.openings.filter((opening) => opening.kind === "punched");
      const deepPunched = frontEdge.openings.filter((opening) =>
        opening.representation === "deep-geometric" && opening.casingKind === "punched"
      );
      expect(plannedPilot.length).toBe(7);
      expect(deepPunched.length).toBe(7);
      expect(plannedPilot.every((opening) => opening.repetitiveBayDepthPilot === REPETITIVE_TERRACE_BAY_DEPTH_PILOT.id)).toBe(true);
      expect(frontEdge.openings.some((opening) => opening.representation === "applied-geometric")).toBe(false);
      const entranceOwnedOmission = frontEdge.openings.filter((opening) => opening.representation === "omitted" && opening.casingKind === "punched");
      expect(entranceOwnedOmission.length).toBe(1);
      expect(entranceOwnedOmission[0]?.floor).toBe(0);

      // Exact rhythm reconciliation: every deep sash remains on the manual
      // Hotels A-F 2.90 m floor / 2.45 m bay lattice and keeps the in-repo
      // 0.78 x 1.34 m sash dimensions. Four evidence-backed bays produce
      // four upper sash plus three lower sash because the entrance owns one
      // ground-floor bay; no extra repetitive column is invented.
      for (const opening of deepPunched) {
        expect(opening.widthMeters).toBeCloseTo(0.78, 8);
        expect(opening.heightMeters).toBeCloseTo(1.34, 8);
        const floorSteps = (opening.centerYMeters - 1.76) / 2.9;
        expect(Math.abs(floorSteps - Math.round(floorSteps))).toBeLessThan(1e-5);
        const baySteps = (opening.alongMeters + frontEdge.xPhase) / 2.45;
        expect(Math.abs(baySteps - Math.round(baySteps))).toBeLessThan(1e-5);
      }
      expect(new Set(deepPunched.map((opening) => opening.centerYMeters))).toEqual(new Set([1.76, 4.66]));
      expect(plan.selectiveDepth.addedTriangles).toBe(168);
    }
  });

  it("does not extrapolate the Hotels E/F pilot into low terrace-range hotels or unrelated punched fabric", () => {
    for (const id of ["w44528211", "w44528561", "w44528636", "w44528358", "w1290085119"]) {
      const { plan } = productionOpeningPlan(id);
      const openings = plan.selectiveDepth?.openings ?? [];
      expect(openings.some((opening) => opening.repetitiveBayDepthPilot === REPETITIVE_TERRACE_BAY_DEPTH_PILOT.id)).toBe(false);
    }
  });

  it("round-trips metadata representative values and remains inside the exact 24-bit float boundary", () => {
    const { building, height } = productionOpeningPlan("w1290085119");
    const facade = resolveFacade({ ...building, height });
    const index = facadeShaderOpeningGridIndex(facade.floorPitch, facade.bayPitch, facade.windowWidth, facade.windowHeight);
    const meta = encodeFacadeShaderMeta(facade, "brick", height, 1);
    let remaining = meta;
    const field = (radix: number) => {
      const value = remaining % radix;
      remaining = (remaining - value) / radix;
      return value;
    };
    expect(field(8)).toBe(1);
    expect(field(8)).toBe(0);
    expect(field(4)).toBe(1);
    expect(field(8)).toBe(0);
    expect(field(64)).toBe(Math.round(height * 2));
    expect(field(64)).toBe(index);
    expect(field(2)).toBe(1);
    expect(remaining).toBe(0);
    expect(meta).toBeLessThan(2 ** 24);
    expect(Math.fround(encodeFacadeShaderColorR(meta))).toBe(encodeFacadeShaderColorR(meta));
    expect(Math.fround(encodeFacadeShaderColorR(2 ** 24 - 1))).toBe(encodeFacadeShaderColorR(2 ** 24 - 1));
    expect(encodeFacadeShaderMeta(facade, "brick", 2, 0)).toBeGreaterThanOrEqual(0);
  });

  it("scans shipped world facades with zero nearest-match substitutions and at most 64 exact combinations", () => {
    const keys = new Set<string>();
    for (const building of world.buildings) {
      const facade = resolveFacade(building);
      keys.add(facadeOpeningGridCentimeterKey(facade.floorPitch, facade.bayPitch, facade.windowWidth, facade.windowHeight));
    }
    const tableKeys = new Set(FACADE_SHADER_OPENING_GRIDS.map((grid) =>
      facadeOpeningGridCentimeterKey(grid.floorPitch, grid.bayPitch, grid.windowWidth, grid.windowHeight)
    ));
    expect(tableKeys.size).toBe(FACADE_SHADER_OPENING_GRIDS.length);
    expect(FACADE_SHADER_OPENING_GRIDS.length).toBeLessThanOrEqual(64);
    for (const key of keys) expect(tableKeys.has(key)).toBe(true);
    const packedWorld = decodeWorldPack(readFileSync("public/data/world.bin"));
    const packedKeys = new Set(packedWorld.buildings.map((building) => {
      const facade = resolveFacade(building);
      return facadeOpeningGridCentimeterKey(facade.floorPitch, facade.bayPitch, facade.windowWidth, facade.windowHeight);
    }));
    for (const key of packedKeys) expect(tableKeys.has(key)).toBe(true);
    expect(keys.has("355/325/105/180")).toBe(true);
    expect(keys.has("355/350/115/200")).toBe(true);
  });

  it("emits applied glazing only at planned applied centers within one millimetre", () => {
    const building = syntheticBuilding();
    const ring = building.footprint as [number, number][];
    const plan = planFacadeOpenings(building, ring, 10, { frontEdgeIndex: 0 });
    if (!plan) throw new Error("synthetic plan did not activate");
    const solid = createSink();
    const glazing = createSink();
    pushBuildingArchitecture(solid, glazing, building, ring, 10, {
      frontEdgeIndex: 0,
      skipEntrance: true,
      skipRoofline: true,
      openingPlan: plan,
    });
    const planned = plan.edges.flatMap((edge) => edge.openings.filter((opening) => opening.representation === "applied-geometric")
      .map((opening) => ({ edgeIndex: edge.edgeIndex, opening })));
    expect(planned.length).toBeGreaterThan(0);
    expect(glazing.triangleCount).toBe(planned.length * 2);

    const edgeFrames = new Map(plan.edges.map((edgePlan) => {
      const a = ring[edgePlan.edgeIndex]!;
      const b = ring[(edgePlan.edgeIndex + 1) % ring.length]!;
      const dx = b[0]! - a[0]!;
      const dz = b[1]! - a[1]!;
      const length = Math.hypot(dx, dz);
      return [edgePlan.edgeIndex, {
        mx: (a[0]! + b[0]!) / 2,
        mz: (a[1]! + b[1]!) / 2,
        ux: dx / length,
        uz: dz / length,
      }];
    }));
    const centers: Array<{ edgeIndex: number; along: number; y: number }> = [];
    for (let start = 0; start + 17 < glazing.positions.length; start += 18) {
      const xs: number[] = [];
      const ys: number[] = [];
      const zs: number[] = [];
      for (let i = start; i < start + 18; i += 3) {
        xs.push(glazing.positions[i]!);
        ys.push(glazing.positions[i + 1]!);
        zs.push(glazing.positions[i + 2]!);
      }
      const cx = (Math.min(...xs) + Math.max(...xs)) / 2;
      const cy = (Math.min(...ys) + Math.max(...ys)) / 2;
      const cz = (Math.min(...zs) + Math.max(...zs)) / 2;
      let best: { edgeIndex: number; along: number; distance: number } | undefined;
      for (const [edgeIndex, frame] of edgeFrames) {
        const along = (cx - frame.mx) * frame.ux + (cz - frame.mz) * frame.uz;
        const distance = Math.hypot(cx - (frame.mx + frame.ux * along), cz - (frame.mz + frame.uz * along));
        if (!best || distance < best.distance) best = { edgeIndex, along, distance };
      }
      if (!best) throw new Error("missing glazing edge frame");
      centers.push({ edgeIndex: best.edgeIndex, along: best.along, y: cy });
    }
    expect(centers.length).toBe(planned.length);
    const used = new Set<string>();
    for (const center of centers) {
      const matches = planned.filter(({ edgeIndex, opening }) =>
        edgeIndex === center.edgeIndex
        && Math.abs(opening.alongMeters - center.along) <= 0.001
        && Math.abs(opening.centerYMeters - center.y) <= 0.001
      );
      expect(matches.length).toBe(1);
      used.add(matches[0]!.opening.key);
    }
    expect(used.size).toBe(planned.length);
  });

  it("keeps normal-mode planar wall vertices out of applied and deep ownership apertures", () => {
    const id = "w1290085119";
    const { ring, plan } = productionOpeningPlan(id);
    const building = world.buildings.find((candidate) => candidate.id === id)!;
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, building, frontage);
    const centroid = polygonCentroid(ring);
    const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
    let normalVerticesInsideApplied = 0;
    let coplanarVerticesInsideDeepAperture = 0;
    let inspected = 0;
    for (const edgePlan of plan.edges) {
      const a = ring[edgePlan.edgeIndex]!;
      const b = ring[(edgePlan.edgeIndex + 1) % ring.length]!;
      const ex = b[0]! - a[0]!;
      const ez = b[1]! - a[1]!;
      const length = Math.hypot(ex, ez);
      const frame = {
        mx: (a[0]! + b[0]!) / 2,
        mz: (a[1]! + b[1]!) / 2,
        ux: ex / length,
        uz: ez / length,
        nx: ez / length,
        nz: -ex / length,
      };
      for (let i = 0; i < solid.positions.length; i += 3) {
        if ((solid.colors[i] ?? 0) >= -0.5) continue;
        const x = solid.positions[i]!;
        const y = solid.positions[i + 1]!;
        const z = solid.positions[i + 2]!;
        const dx = x - frame.mx;
        const dz = z - frame.mz;
        const along = dx * frame.ux + dz * frame.uz;
        const outward = dx * frame.nx + dz * frame.nz;
        if (Math.abs(outward) > 0.018 || Math.abs(along) > length / 2 + 0.02) continue;
        inspected += 1;
        const encodedV = solid.colors[i + 2] ?? 0;
        const normalMode = encodedV < 512;
        for (const opening of edgePlan.openings) {
          const insideOwnershipX = along > opening.alongMeters - opening.ownershipWidthMeters / 2 + 0.015
            && along < opening.alongMeters + opening.ownershipWidthMeters / 2 - 0.015;
          const ownershipY0 = opening.centerYMeters - opening.ownershipHeightMeters / 2;
          const ownershipY1 = opening.centerYMeters + opening.ownershipHeightMeters / 2;
          const insideOwnershipY = y > ownershipY0 + 0.015 && y < ownershipY1 - 0.015;
          if (normalMode && opening.representation === "applied-geometric" && insideOwnershipX && insideOwnershipY) {
            normalVerticesInsideApplied += 1;
          }
          const insideApertureX = along > opening.alongMeters - opening.widthMeters / 2 + 0.015
            && along < opening.alongMeters + opening.widthMeters / 2 - 0.015;
          const insideApertureY = y > opening.centerYMeters - opening.heightMeters / 2 + 0.015
            && y < opening.centerYMeters + opening.heightMeters / 2 - 0.015;
          if (opening.representation === "deep-geometric" && insideApertureX && insideApertureY) {
            coplanarVerticesInsideDeepAperture += 1;
          }
        }
      }
    }
    expect(inspected).toBeGreaterThan(0);
    expect(normalVerticesInsideApplied).toBe(0);
    expect(coplanarVerticesInsideDeepAperture).toBe(0);
  });

  it("covers omitted punched cells with owner-mode backing instead of procedural openings", () => {
    const id = "r16631959";
    const { ring, plan } = productionOpeningPlan(id);
    const omitted = plan.edges.flatMap((edgePlan) => edgePlan.openings
      .filter((opening) => opening.representation === "omitted")
      .map((opening) => ({ edgePlan, opening })));
    expect(omitted.length).toBeGreaterThan(0);
    const building = world.buildings.find((candidate) => candidate.id === id)!;
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, building, frontage);
    const centroid = polygonCentroid(ring);
    const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
    let normalInsideOmitted = 0;
    let ownerBackingVertices = 0;
    for (const { edgePlan, opening } of omitted) {
      const geometric = edgePlan.openings.filter((candidate) => candidate !== opening
        && (candidate.representation === "applied-geometric" || candidate.representation === "deep-geometric"));
      if (facadeOpeningOwnershipRectanglesOverlap([opening, ...geometric])) continue;
      const a = ring[edgePlan.edgeIndex]!;
      const b = ring[(edgePlan.edgeIndex + 1) % ring.length]!;
      const ex = b[0]! - a[0]!;
      const ez = b[1]! - a[1]!;
      const length = Math.hypot(ex, ez);
      const mx = (a[0]! + b[0]!) / 2;
      const mz = (a[1]! + b[1]!) / 2;
      const ux = ex / length;
      const uz = ez / length;
      const nx = ez / length;
      const nz = -ex / length;
      const x0 = opening.alongMeters - opening.ownershipWidthMeters / 2;
      const x1 = opening.alongMeters + opening.ownershipWidthMeters / 2;
      const y0 = opening.centerYMeters - opening.ownershipHeightMeters / 2;
      const y1 = opening.centerYMeters + opening.ownershipHeightMeters / 2;
      for (let i = 0; i < solid.positions.length; i += 3) {
        if ((solid.colors[i] ?? 0) >= -0.5) continue;
        const x = solid.positions[i]!;
        const y = solid.positions[i + 1]!;
        const z = solid.positions[i + 2]!;
        const dx = x - mx;
        const dz = z - mz;
        const along = dx * ux + dz * uz;
        const outward = dx * nx + dz * nz;
        if (Math.abs(outward) > 0.018) continue;
        const insideStrict = along > x0 + 0.01 && along < x1 - 0.01 && y > y0 + 0.01 && y < y1 - 0.01;
        const insideClosed = along >= x0 - 0.01 && along <= x1 + 0.01 && y >= y0 - 0.01 && y <= y1 + 0.01;
        const encodedV = solid.colors[i + 2] ?? 0;
        if (encodedV < 512 && insideStrict) normalInsideOmitted += 1;
        if (encodedV >= 1024 && insideClosed) ownerBackingVertices += 1;
      }
    }
    expect(normalInsideOmitted).toBe(0);
    expect(ownerBackingVertices).toBeGreaterThan(0);
  });

});
