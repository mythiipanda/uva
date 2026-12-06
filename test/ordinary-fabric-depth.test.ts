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
  computeSelectiveDepthWallRectangles,
  ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS,
  planSelectiveDepthFacade,
  pushBuildingArchitecture,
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

describe("ordinary fabric selective-depth contract", () => {
  it("activates only for the bounded Corner-row cohort with deterministic machine metadata", () => {
    expect(ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS).toEqual([
      "w254297284",
      "w254297282",
      "w254297283",
      "w254297285",
    ]);

    for (const id of ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS) {
      const first = targetPlan(id);
      const second = targetPlan(id);
      expect(first).toEqual(second);
      expect(first.contractVersion).toBe("ordinary-fabric-selective-depth-v1");
      expect(first.wallSubdivisionMode).toBe("scanline-rectangular-subtraction");
      expect(first.finishFrameMode).toBe("none-wall-subdivided");
      expect(first.shaderReconciliationMode).toBe("edge-v-channel-procedural-opening-suppression");
      expect(first.openings.length).toBeGreaterThan(0);
      expect(new Set(first.openings.map((opening) => opening.key)).size).toBe(first.openings.length);
      for (const opening of first.openings) {
        expect(opening.buildingId).toBe(id);
        expect(opening.edgeIndex).toBe(first.edgeIndex);
        expect(opening.exteriorFinishPlaneMeters).toBe(0);
        expect(opening.glassPlaneMeters).toBeCloseTo(-opening.signedRevealDepthMeters, 5);
        expect(opening.jambTriangles).toBe(4);
        expect(opening.headTriangles).toBe(2);
        expect(opening.sillTriangles).toBe(2);
        expect(opening.returnTriangles).toBe(8);
        expect(opening.glassTriangles).toBe(2);
        expect(opening.y1Meters).toBeGreaterThan(opening.y0Meters);
        if (opening.kind === "punched") expect(opening.signedRevealDepthMeters).toBeGreaterThanOrEqual(0.12);
        if (opening.kind === "punched") expect(opening.signedRevealDepthMeters).toBeLessThanOrEqual(0.18);
        if (opening.kind === "storefront") expect(opening.signedRevealDepthMeters).toBeGreaterThanOrEqual(0.2);
        if (opening.kind === "storefront") expect(opening.signedRevealDepthMeters).toBeLessThanOrEqual(0.35);
        if (opening.kind === "entrance") expect(opening.signedRevealDepthMeters).toBeGreaterThanOrEqual(0.25);
        if (opening.kind === "entrance") expect(opening.signedRevealDepthMeters).toBeLessThanOrEqual(0.6);
      }
    }

    const control = world.buildings.find((building) => building.id === "w396641003") ?? world.buildings.find((building) => building.id !== "w254297284");
    if (!control) throw new Error("missing control building");
    const ring = productionSimpleRing(control);
    const height = resolveBuildingHeight(control);
    expect(planSelectiveDepthFacade({ ...control, height }, ring, height, 0)).toBeNull();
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

  it("subtracts opening rectangles from the exterior wall plane without residual wall cells", () => {
    for (const id of ORDINARY_FABRIC_DEPTH_COHORT_BUILDING_IDS) {
      const building = targetBuilding(id);
      const height = resolveBuildingHeight(building);
      const plan = targetPlan(id);
      const rectangles = computeSelectiveDepthWallRectangles(plan.edgeLengthMeters, 0, height, plan.openings);
      expect(rectangles.length * 2).toBe(plan.wallTriangles);
      expect(plan.wallTriangleDelta).toBeGreaterThan(0);
      expect(plan.wallTriangleDelta + plan.openingSolidTriangles).toBeLessThanOrEqual(250);
      for (const rect of rectangles) {
        const along = (rect.u0 + rect.u1) / 2;
        const y = (rect.y0 + rect.y1) / 2;
        for (const opening of plan.openings) {
          const insideX = along > opening.alongMeters - opening.widthMeters / 2 + 1e-4
            && along < opening.alongMeters + opening.widthMeters / 2 - 1e-4;
          const insideY = y > opening.y0Meters + 1e-4 && y < opening.y1Meters - 1e-4;
          expect(insideX && insideY).toBe(false);
        }
      }
    }
  });

  it("emits suppressed wall vertices, no coplanar opening glass, and recessed glass planes", () => {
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
    let suppressedWallVertices = 0;
    let wallVerticesInsideOpenings = 0;
    let coplanarGlassInsideOpenings = 0;

    for (let i = 0; i < solid.positions.length; i += 3) {
      const x = solid.positions[i]!;
      const y = solid.positions[i + 1]!;
      const z = solid.positions[i + 2]!;
      const dx = x - frame.mx;
      const dz = z - frame.mz;
      const along = dx * frame.ux + dz * frame.uz;
      const outward = dx * frame.nx + dz * frame.nz;
      const encodedV = solid.colors[i + 2] ?? 0;
      if ((solid.colors[i] ?? 0) < -0.5 && encodedV > 512) suppressedWallVertices += 1;
      if (Math.abs(outward) < 0.012) {
        for (const opening of plan.openings) {
          const insideX = along > opening.alongMeters - opening.widthMeters / 2 + 0.012
            && along < opening.alongMeters + opening.widthMeters / 2 - 0.012;
          const insideY = y > opening.y0Meters + 0.012 && y < opening.y1Meters - 0.012;
          if ((solid.colors[i] ?? 0) < -0.5 && insideX && insideY) wallVerticesInsideOpenings += 1;
        }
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

    expect(suppressedWallVertices).toBeGreaterThan(0);
    expect(wallVerticesInsideOpenings).toBe(0);
    expect(coplanarGlassInsideOpenings).toBe(0);
  });

  it("adds bounded sign-band, pier, threshold, and parapet rhythm around selective storefront openings", () => {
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
    expect(summary.cornerStorefrontPiers).toBeGreaterThan(0);
    expect(summary.cornerRoofAccents).toBe(3);
    expect(summary.entrances).toBe(1);
    expect(summary.windows).toBeGreaterThan(0);
    expect(solid.triangleCount).toBeLessThan(430);
    const groundOpenings = summary.selectiveDepth?.openings.filter((opening) => opening.kind !== "punched").length ?? 0;
    expect(glazing.triangleCount).toBe((summary.windows + groundOpenings) * 2);
  });

  it("injects shader suppression keyed by the encoded facade v channel", () => {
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
    expect(shader.fragmentShader).toContain("uvaFacadeUv.y -= uvaWallMode * 1024.0");
    expect(shader.fragmentShader).toContain("uvaShaderOpeningScale");
    expect(shader.fragmentShader).toContain("uvaOpeningFill * uvaShaderOpeningScale");
    expect(shader.fragmentShader).toContain("uvaWindowLines * 0.13 * uvaOpeningActive * uvaShaderOpeningScale");
  });
});
