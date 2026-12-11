import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ensureCCW, polygonCentroid, simplifyRing } from "../src/game/world/geo";
import { resolveBuildingHeight } from "../src/game/world/massing";
import { ChunkBuilder } from "../src/game/world/chunks";
import { pushBuilding } from "../src/game/world/buildings";
import {
  computeSelectiveDepthWallTriangulation,
  evaluateSelectiveDepthEligibility,
  ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS,
  ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES,
  ORDINARY_FABRIC_DEPTH_REJECTED_CANDIDATES,
  planSelectiveDepthFacade,
  pushBuildingArchitecture,
  selectiveDepthOpeningsOverlap,
  type SelectiveDepthPlan,
} from "../src/game/world/architecture-details";
import { createSink } from "../src/game/render/merge";
import { applyStylizedLighting } from "../src/game/render/materials";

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

function targetBuilding(id: string) {
  const building = world.buildings.find((candidate) => candidate.id === id);
  if (!building) throw new Error(`missing target building ${id}`);
  return building;
}

function targetPlan(id: string): SelectiveDepthPlan {
  const building = targetBuilding(id);
  const ring = productionSimpleRing(building);
  const height = resolveBuildingHeight(building);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  if (edgeIndex === undefined) throw new Error(`missing front edge for ${id}`);
  const plan = planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
  if (!plan) throw new Error(`selective depth did not activate for ${id}`);
  return plan;
}

function edgeFrame(plan: SelectiveDepthPlan) {
  const [[ax, az], [bx, bz]] = plan.edgeEndpoints;
  const ex = bx - ax;
  const ez = bz - az;
  const length = Math.hypot(ex, ez);
  return {
    mx: (ax + bx) / 2,
    mz: (az + bz) / 2,
    ux: ex / length,
    uz: ez / length,
    nx: ez / length,
    nz: -ex / length,
  };
}

function triangulationTjunctions(triangulation: ReturnType<typeof computeSelectiveDepthWallTriangulation>): number[] {
  const offenders: number[] = [];
  const onOpenSegment = (p: { u: number; y: number }, a: { u: number; y: number }, b: { u: number; y: number }) => {
    const abx = b.u - a.u;
    const aby = b.y - a.y;
    const apx = p.u - a.u;
    const apy = p.y - a.y;
    const cross = abx * apy - aby * apx;
    if (Math.abs(cross) > 1e-7 * Math.max(1, Math.hypot(abx, aby))) return false;
    const dot = apx * abx + apy * aby;
    return dot > 1e-7 && dot < abx * abx + aby * aby - 1e-7;
  };
  for (let i = 0; i + 2 < triangulation.indices.length; i += 3) {
    const ids = [triangulation.indices[i]!, triangulation.indices[i + 1]!, triangulation.indices[i + 2]!];
    for (let edge = 0; edge < 3; edge += 1) {
      const aId = ids[edge]!;
      const bId = ids[(edge + 1) % 3]!;
      const a = triangulation.vertices[aId]!;
      const b = triangulation.vertices[bId]!;
      for (let vertex = 0; vertex < triangulation.vertices.length; vertex += 1) {
        if (vertex === aId || vertex === bId) continue;
        if (onOpenSegment(triangulation.vertices[vertex]!, a, b)) offenders.push(vertex);
      }
    }
  }
  return offenders;
}

describe("ordinary fabric selective-depth v2 contract", () => {
  it("keeps the documented cohort anchors deterministic while corrective eligibility expands beyond them", () => {
    expect(ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS).toEqual([
      "w254297284",
      "w254297282",
      "w254297283",
      "w254297285",
      "w676432332",
      "w264230384",
      "w264230379",
      "w264230380",
      "w253736694",
      "w396640876",
      "w396641010",
      "w304724615",
      "w396640962",
      "w396640963",
      "w396640965",
      "w396640967",
      "w396641012",
      "w44528648",
      "w44528089",
    ]);
    expect(new Set(ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS).size).toBe(ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS.length);
    expect(ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES.map((entry) => entry.buildingId)).toEqual(ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS);
    expect(ORDINARY_FABRIC_DEPTH_REJECTED_CANDIDATES.length).toBeGreaterThanOrEqual(5);
    expect(new Set(ORDINARY_FABRIC_DEPTH_REJECTED_CANDIDATES.map((candidate) => candidate.buildingId)).size)
      .toBe(ORDINARY_FABRIC_DEPTH_REJECTED_CANDIDATES.length);

    for (const entry of ORDINARY_FABRIC_DEPTH_COHORT_ENTRIES) {
      const building = targetBuilding(entry.buildingId);
      const ring = productionSimpleRing(building);
      const height = resolveBuildingHeight(building);
      const edgeIndex = frontage.chooseEdgeIndex(ring);
      if (edgeIndex === undefined) throw new Error(`missing front edge for ${entry.buildingId}`);
      const eligibility = evaluateSelectiveDepthEligibility({ ...building, height }, ring, height, edgeIndex);
      expect(eligibility.code).toBe("active");
      expect(eligibility.mode).toBe(entry.role.startsWith("punched-masonry") ? "punched-masonry" : "storefront");

      const first = targetPlan(entry.buildingId);
      const second = targetPlan(entry.buildingId);
      expect(first).toEqual(second);
      expect(first.contractVersion).toBe("ordinary-fabric-selective-depth-v2");
      expect(first.mode).toBe(eligibility.mode);
      expect(first.wallSubdivisionMode).toBe("earcut-conforming-pier-spandrel-triangulation");
      expect(first.finishFrameMode).toBe("restrained-projecting-trim");
      expect(first.shaderReconciliationMode).toBe("geometric-holes-over-continuous-procedural-rhythm");
      expect(first.openings.length).toBeGreaterThan(0);
      expect(new Set(first.openings.map((opening) => opening.key)).size).toBe(first.openings.length);
      expect(selectiveDepthOpeningsOverlap(first.edgeLengthMeters, 0, height, first.openings)).toBe(false);
      expect(first.addedTriangles).toBe(first.wallTriangleDelta + first.openingSolidTriangles + first.openingGlazingTriangles);
      expect(first.addedTriangles).toBeLessThanOrEqual(480);
      expect(first.frameTriangles).toBe(first.openings.reduce((sum, opening) => sum + opening.frameTriangles, 0));
      for (const opening of first.openings) {
        expect(opening.buildingId).toBe(entry.buildingId);
        expect(opening.edgeIndex).toBe(first.edgeIndex);
        expect(opening.exteriorFinishPlaneMeters).toBe(0);
        expect(opening.glassPlaneMeters).toBeCloseTo(-opening.signedRevealDepthMeters, 5);
        expect(opening.jambTriangles).toBe(4);
        expect(opening.headTriangles).toBe(2);
        expect(opening.sillTriangles).toBe(2);
        expect(opening.solidTriangles).toBe(8 + opening.frameTriangles);
        expect(opening.glassTriangles).toBe(2);
        expect(opening.y1Meters).toBeGreaterThan(opening.y0Meters);
        if (opening.kind === "punched") expect([6, 8, 10, 12]).toContain(opening.frameTriangles);
        if (opening.kind === "punched") expect(opening.signedRevealDepthMeters).toBeGreaterThanOrEqual(0.12);
        if (opening.kind === "punched") expect(opening.signedRevealDepthMeters).toBeLessThanOrEqual(0.18);
        if (opening.kind === "storefront") expect(opening.frameTriangles).toBe(0);
        if (opening.kind === "storefront") expect(opening.signedRevealDepthMeters).toBeGreaterThanOrEqual(0.2);
        if (opening.kind === "storefront") expect(opening.signedRevealDepthMeters).toBeLessThanOrEqual(0.35);
        if (opening.kind === "entrance") expect(opening.signedRevealDepthMeters).toBeGreaterThanOrEqual(0.25);
        if (opening.kind === "entrance") expect(opening.signedRevealDepthMeters).toBeLessThanOrEqual(0.6);
      }
    }

    for (const wertlandSmallHouseId of ["w304724615", "w396640962", "w396640963", "w396640965", "w396640967", "w396641012"]) {
      const plan = targetPlan(wertlandSmallHouseId);
      expect(plan.mode).toBe("punched-masonry");
      expect(plan.openings.some((opening) => opening.kind === "entrance" && opening.signedRevealDepthMeters >= 0.25)).toBe(true);
      expect(plan.openings.filter((opening) => opening.kind === "punched").length).toBeGreaterThanOrEqual(3);
    }

    for (const mergedRowId of ["w264230379", "w264230380"]) {
      const mergedPlan = targetPlan(mergedRowId);
      const ground = mergedPlan.openings.filter((opening) => opening.kind !== "punched");
      const widths = new Set(ground.map((opening) => opening.widthMeters));
      const centers = ground.map((opening) => opening.alongMeters).sort((a, b) => a - b);
      const spacings = centers.slice(1).map((center, index) => Number((center - centers[index]!).toFixed(5)));
      expect(widths.size).toBeGreaterThan(2);
      expect(new Set(spacings).size).toBeGreaterThan(1);
      expect(Math.min(...spacings)).toBeGreaterThan(2.2);
    }

    const control = targetBuilding("w396641003");
    const ring = productionSimpleRing(control);
    const height = resolveBuildingHeight(control);
    expect(planSelectiveDepthFacade({ ...control, height }, ring, height, 0)).toBeNull();
  });

  it("expands corrective depth across ordinary non-landmark fabric while retaining unsafe-input guards", () => {
    const active: Array<{ building: WorldBuilding; plan: SelectiveDepthPlan }> = [];
    for (const building of world.buildings) {
      if (building.kind === "landmark" || building.landmarkId) continue;
      const ring = productionSimpleRing(building);
      const height = resolveBuildingHeight(building);
      const edgeIndex = frontage.chooseEdgeIndex(ring);
      if (edgeIndex === undefined) continue;
      const plan = planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
      if (plan) active.push({ building, plan });
    }

    // The rejected v2 lane deepened only 19 curated anchors, while ordinary
    // academic/residential blocks remained flat shader boxes. The corrective
    // system is therefore typology/evidence-driven rather than an allowlist.
    expect(active.length).toBeGreaterThan(1000);
    expect(active.filter(({ building }) => !ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS.includes(building.id)).length)
      .toBeGreaterThan(950);
    expect(active.every(({ plan }) => plan.openings.length > 0)).toBe(true);
    expect(active.every(({ plan }) => plan.addedTriangles <= 480)).toBe(true);
    expect(active.some(({ plan }) => {
      const upperRows = new Set(plan.openings.filter((opening) => opening.kind === "punched")
        .map((opening) => Math.round((opening.y0Meters + opening.y1Meters) / 2)));
      return upperRows.size >= 2;
    })).toBe(true);

    const fallback = active.filter(({ building }) => building.architecture?.confidence === "fallback");
    expect(fallback).toEqual([]);
  });

  it("scales authored depth by evidence confidence and suppresses fallback evidence", () => {
    const base = targetBuilding("w254297284");
    const ring = productionSimpleRing(base);
    const height = resolveBuildingHeight(base);
    const edgeIndex = frontage.chooseEdgeIndex(ring);
    if (edgeIndex === undefined || !base.architecture) throw new Error("missing confidence test input");
    const explicit = planSelectiveDepthFacade({
      ...base,
      height,
      architecture: { ...base.architecture, confidence: "explicit" },
    }, ring, height, edgeIndex);
    const inferred = targetPlan("w254297284");
    const fallback = planSelectiveDepthFacade({
      ...base,
      height,
      architecture: { ...base.architecture, confidence: "fallback" },
    }, ring, height, edgeIndex);
    if (!explicit) throw new Error("explicit plan did not activate");
    const explicitStorefront = explicit.openings.find((opening) => opening.kind === "storefront");
    const inferredStorefront = inferred.openings.find((opening) => opening.kind === "storefront");
    const explicitEntrance = explicit.openings.find((opening) => opening.kind === "entrance");
    const inferredEntrance = inferred.openings.find((opening) => opening.kind === "entrance");
    expect(explicitStorefront?.signedRevealDepthMeters).toBeGreaterThan(inferredStorefront?.signedRevealDepthMeters ?? 0);
    expect(explicitEntrance?.signedRevealDepthMeters).toBeGreaterThan(inferredEntrance?.signedRevealDepthMeters ?? 0);
    expect(fallback).toBeNull();
  });

  it("uses one conforming facade triangulation with rectangular holes and no scanline T-junction bands", () => {
    for (const id of ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS) {
      const building = targetBuilding(id);
      const height = resolveBuildingHeight(building);
      const plan = targetPlan(id);
      const triangulation = computeSelectiveDepthWallTriangulation(plan.edgeLengthMeters, 0, height, plan.openings);
      expect(triangulation.triangleCount).toBe(plan.wallTriangles);
      expect(triangulation.holeCount).toBe(plan.openings.length);
      expect(triangulation.triangleCount).toBeGreaterThanOrEqual(2 + triangulation.holeCount * 2);
      expect(triangulation.triangleCount).toBeLessThanOrEqual(2 + triangulation.holeCount * 28);
      expect(triangulation.indices.length % 3).toBe(0);
      let coveredArea = 0;
      expect(plan.wallTriangleDelta).toBeGreaterThan(0);
      for (let i = 0; i + 2 < triangulation.indices.length; i += 3) {
        const a = triangulation.vertices[triangulation.indices[i]!]!;
        const b = triangulation.vertices[triangulation.indices[i + 1]!]!;
        const c = triangulation.vertices[triangulation.indices[i + 2]!]!;
        const signed = (b.u - a.u) * (c.y - a.y) - (b.y - a.y) * (c.u - a.u);
        expect(signed).toBeLessThan(0);
        const area = Math.abs(signed) / 2;
        coveredArea += area;
        const longest = Math.max(
          Math.hypot(b.u - a.u, b.y - a.y),
          Math.hypot(c.u - b.u, c.y - b.y),
          Math.hypot(a.u - c.u, a.y - c.y),
        );
        expect(longest).toBeLessThan(42);
        expect(area).toBeGreaterThan(0.025);
        const along = (a.u + b.u + c.u) / 3;
        const y = (a.y + b.y + c.y) / 3;
        for (const opening of plan.openings) {
          const insideX = along > opening.alongMeters - opening.widthMeters / 2 + 0.02
            && along < opening.alongMeters + opening.widthMeters / 2 - 0.02;
          const insideY = y > opening.y0Meters + 0.02 && y < opening.y1Meters - 0.02;
          expect(insideX && insideY).toBe(false);
        }
      }
      const wallArea = plan.edgeLengthMeters * height;
      const holeArea = plan.openings.reduce((sum, opening) => sum + opening.widthMeters * (opening.y1Meters - opening.y0Meters), 0);
      expect(coveredArea).toBeCloseTo(wallArea - holeArea, 5);
    }
    expect(() => computeSelectiveDepthWallTriangulation(10, 0, 8, [
      { alongMeters: 0, widthMeters: 2, y0Meters: 1, y1Meters: 3 },
      { alongMeters: 0.5, widthMeters: 2, y0Meters: 1.5, y1Meters: 3.5 },
    ])).toThrow(/overlap/);
  });

  it("emits no coplanar residual wall or glass inside geometric openings", () => {
    const id = "w254297284";
    const building = targetBuilding(id);
    const ring = productionSimpleRing(building);
    const height = resolveBuildingHeight(building);
    const edgeIndex = frontage.chooseEdgeIndex(ring);
    if (edgeIndex === undefined) throw new Error("missing front edge");
    const plan = planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
    if (!plan) throw new Error("plan did not activate");
    const chunks = new ChunkBuilder();
    pushBuilding(chunks, building, frontage);
    const centroid = polygonCentroid(ring);
    const solid = chunks.sinkFor(centroid[0], centroid[1], "solid");
    const glazing = chunks.sinkFor(centroid[0], centroid[1], "window");
    const frame = edgeFrame(plan);
    let exteriorWallVertices = 0;
    let wallVerticesInsideOpenings = 0;
    let coplanarGlassInsideOpenings = 0;
    const selectiveWallEncodedV: number[] = [];

    for (let i = 0; i < solid.positions.length; i += 3) {
      const x = solid.positions[i]!;
      const y = solid.positions[i + 1]!;
      const z = solid.positions[i + 2]!;
      const dx = x - frame.mx;
      const dz = z - frame.mz;
      const along = dx * frame.ux + dz * frame.uz;
      const outward = dx * frame.nx + dz * frame.nz;
      const isFacadeWallVertex = (solid.colors[i] ?? 0) < -0.5 && Math.abs(outward) < 0.012;
      if (!isFacadeWallVertex) continue;
      if (Math.abs(along) <= plan.edgeLengthMeters / 2 + 0.02) {
        exteriorWallVertices += 1;
        selectiveWallEncodedV.push(solid.colors[i + 2] ?? 0);
      }
      for (const opening of plan.openings) {
        const insideX = along > opening.alongMeters - opening.widthMeters / 2 + 0.012
          && along < opening.alongMeters + opening.widthMeters / 2 - 0.012;
        const insideY = y > opening.y0Meters + 0.012 && y < opening.y1Meters - 0.012;
        if (insideX && insideY) wallVerticesInsideOpenings += 1;
      }
    }

    for (const opening of plan.openings) {
      const glassCorners = new Set<string>();
      for (let i = 0; i < glazing.positions.length; i += 3) {
        const x = glazing.positions[i]!;
        const y = glazing.positions[i + 1]!;
        const z = glazing.positions[i + 2]!;
        const dx = x - frame.mx;
        const dz = z - frame.mz;
        const along = dx * frame.ux + dz * frame.uz;
        const outward = dx * frame.nx + dz * frame.nz;
        const insideX = along >= opening.alongMeters - opening.widthMeters / 2 - 0.012
          && along <= opening.alongMeters + opening.widthMeters / 2 + 0.012;
        const insideY = y >= opening.y0Meters - 0.012 && y <= opening.y1Meters + 0.012;
        if (!insideX || !insideY) continue;
        if (Math.abs(outward - opening.glassPlaneMeters) < 0.012) {
          glassCorners.add(`${along.toFixed(3)}:${y.toFixed(3)}:${outward.toFixed(3)}`);
        }
        const strictX = along > opening.alongMeters - opening.widthMeters / 2 + 0.012
          && along < opening.alongMeters + opening.widthMeters / 2 - 0.012;
        const strictY = y > opening.y0Meters + 0.012 && y < opening.y1Meters - 0.012;
        if (strictX && strictY && Math.abs(outward) < 0.012) coplanarGlassInsideOpenings += 1;
      }
      expect(glassCorners.size).toBeGreaterThanOrEqual(4);
    }

    expect(exteriorWallVertices).toBeGreaterThan(0);
    // The surviving wall keeps normal facade-space V coordinates so the
    // continuous procedural punched rhythm remains legible between the true
    // geometric recesses. Owner-mode backing uses the guarded high facade-V
    // stride rather than overlapping this normal-wall coordinate range.
    expect(Math.max(...selectiveWallEncodedV)).toBeLessThan(512);
    expect(wallVerticesInsideOpenings).toBe(0);
    expect(coplanarGlassInsideOpenings).toBe(0);
  });

  it("keeps storefront streetwall detail bounded while retaining applied-window coverage", () => {
    const id = "w254297284";
    const building = targetBuilding(id);
    const ring = productionSimpleRing(building);
    const height = resolveBuildingHeight(building);
    const edgeIndex = frontage.chooseEdgeIndex(ring);
    if (edgeIndex === undefined) throw new Error("missing front edge");
    const solid = createSink();
    const glazing = createSink();
    const summary = pushBuildingArchitecture(solid, glazing, { ...building, height }, ring, height, { frontEdgeIndex: edgeIndex });

    expect(summary.selectiveDepth?.buildingId).toBe(id);
    expect(summary.selectiveDepth?.mode).toBe("storefront");
    expect(summary.cornerStorefrontPiers).toBeGreaterThan(0);
    expect(summary.cornerRoofAccents).toBe(3);
    expect(summary.entrances).toBe(1);
    expect(summary.windows).toBeGreaterThan(0);
    expect(summary.selectiveDepth?.addedTriangles ?? Infinity).toBeLessThanOrEqual(300);
    expect(solid.triangleCount).toBeLessThan(620);
    const groundOpenings = summary.selectiveDepth?.openings.filter((opening) => opening.kind !== "punched").length ?? 0;
    expect(glazing.triangleCount).toBe((summary.windows + groundOpenings) * 2);
  });

  it("keeps encoded wall-mode shader suppression available for geometric-opening edges", () => {
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "full");
    const shader = {
      uniforms: {},
      vertexShader: "#define LAMBERT\n#include <project_vertex>",
      fragmentShader: [
        "#define LAMBERT",
        "#include <lights_lambert_pars_fragment>",
        "#include <color_fragment>",
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "#include <fog_fragment>",
      ].join("\n"),
    };
    (material.onBeforeCompile as unknown as (parameters: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.fragmentShader).toContain("uvaGeometricOpeningOwner");
    expect(shader.fragmentShader).toContain("uvaFacadeUv.y -= uvaWallMode * 65536.0");
    expect(shader.fragmentShader).toContain("uvaShaderOpeningScale");
    expect(shader.fragmentShader).toContain("uvaOpeningFill * uvaShaderOpeningScale");
    expect(shader.fragmentShader).toContain("uvaBackingFill = clamp(uvaWindowFill * uvaApertureContrast * 3.5");
    expect(shader.fragmentShader).toContain("uvaShaderOpeningScale");
    expect(shader.fragmentShader).not.toContain("uvaWindowLines");
  });
});
