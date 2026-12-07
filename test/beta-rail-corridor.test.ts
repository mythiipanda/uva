import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterAll, describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem, type WorldCollisionSystem } from "../src/game/world/collision";
import {
  BETA_BRIDGE_ABUTMENT_WIDTH,
  createBetaBridgeCollisionVolumes,
  createBetaBridgeLayout,
} from "../src/game/world/landmarks/beta-bridge-layout";
import { buildBetaBridgeLandmark } from "../src/game/world/landmarks/beta-bridge";
import {
  BETA_RAIL_CORRIDOR_ACQUIRED_AT,
  BETA_RAIL_CORRIDOR_LENGTH_METERS,
  BETA_RAIL_CORRIDOR_OSM_WAYS,
  BETA_RAIL_CORRIDOR_PROVENANCE,
  BETA_RAIL_CORRIDOR_SOURCE_ID,
  projectBetaRailEvidencePoint,
} from "../src/game/world/beta-rail-corridor-evidence";
import {
  BETA_RAIL_FOOT_WIDTH_METERS,
  BETA_RAIL_GAUGE_METERS,
  BETA_RAIL_HEAD_HEIGHT_METERS,
  BETA_RAIL_HEAD_WIDTH_METERS,
  BETA_RAIL_TIE_LENGTH_METERS,
  BETA_RAIL_WEB_WIDTH_METERS,
  createBetaRailCenterline,
  createBetaRailCorridorGeometry,
  createBetaRailCorridorModel,
} from "../src/game/world/landmarks/beta-rail-corridor";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import { loadSourceRegistry, OSM_SOURCE_ID } from "../scripts/lib/source-registry";

const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

function colorPresent(attribute: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, hex: number): boolean {
  const expected = new THREE.Color(hex);
  for (let index = 0; index < attribute.count; index += 1) {
    if (
      Math.abs(attribute.getX(index) - expected.r) < 0.002 &&
      Math.abs(attribute.getY(index) - expected.g) < 0.002 &&
      Math.abs(attribute.getZ(index) - expected.b) < 0.002
    ) {
      return true;
    }
  }
  return false;
}

function stationAtS(stations: readonly { s: number }[], target: number): number {
  let bestIndex = 0;
  let bestDistance = Infinity;
  stations.forEach((station, index) => {
    const distance = Math.abs(station.s - target);
    if (distance < bestDistance) {
      bestDistance = distance;
      bestIndex = index;
    }
  });
  return bestIndex;
}

describe("Beta rail corridor provenance evidence", () => {
  it("preserves both typed OSM ways with node identities, metadata, acquisition, and curation rules", () => {
    expect(BETA_RAIL_CORRIDOR_OSM_WAYS.map((way) => way.id)).toEqual([259324937, 1221880024]);
    expect(BETA_RAIL_CORRIDOR_OSM_WAYS[0]!.nodes).toHaveLength(16);
    expect(BETA_RAIL_CORRIDOR_OSM_WAYS[1]!.nodes).toHaveLength(5);
    expect(BETA_RAIL_CORRIDOR_OSM_WAYS[0]!.nodes.at(-1)!.id).toBe(8267461253);
    expect(BETA_RAIL_CORRIDOR_OSM_WAYS[1]!.nodes[0]!.id).toBe(8267461253);
    for (const way of BETA_RAIL_CORRIDOR_OSM_WAYS) {
      expect(way.timestamp).toBe("2026-08-16T01:28:13Z");
      expect(way.tags.gaugeMillimeters).toBe(1435);
      expect(way.tags.operator).toBe("Buckingham Branch Railroad");
      expect(way.tags.name).toBe("North Mountain Subdivision");
      expect(way.tags.ref).toBe("BBRR");
      expect(way.tags.owner).toBe("Virginia Passenger Rail Authority");
      expect(way.tags.trackRef).toBe("Main Track");
      for (const node of way.nodes) {
        expect(Number.isFinite(node.lat)).toBe(true);
        expect(Number.isFinite(node.lon)).toBe(true);
      }
    }

    expect(BETA_RAIL_CORRIDOR_PROVENANCE.sourceId).toBe(BETA_RAIL_CORRIDOR_SOURCE_ID);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.acquiredAt).toBe(BETA_RAIL_CORRIDOR_ACQUIRED_AT);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.acquisitionMethod).toContain("259324937");
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.acquisitionMethod).toContain("1221880024");
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.curationMethod).toContain("shared node 8267461253");
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.curationMethod).toContain("77.5 m");
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.clippingRules.lateralShiftMeters).toBe(0);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.measuredConstants.gaugeMeters).toBe(1.435);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.tieSpacingMeters).toBe(0.65);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.tieLengthMeters).toBe(2.5);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railFootWidthMeters).toBe(0.14);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railWebWidthMeters).toBe(0.038);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.railHeadHeightMeters).toBe(0.068);
    expect(BETA_RAIL_CORRIDOR_PROVENANCE.designConstants.rationale).toContain("design constants");
  });

  it("derives local coordinates through the documented projection rather than unexplained world-space constants", () => {
    const bridgeNode = BETA_RAIL_CORRIDOR_OSM_WAYS[1]!.nodes[1]!;
    const [x, z] = projectBetaRailEvidencePoint(bridgeNode.lat, bridgeNode.lon);
    expect(x).toBeCloseTo(138.752, 2);
    expect(z).toBeCloseTo(-435.896, 2);
    const layout = createBetaBridgeLayout();
    expect(Math.hypot(x - layout.center[0], z - layout.center[1])).toBeLessThan(2);
  });

  it("links the committed evidence module into the machine-readable source registry", async () => {
    const registry = await loadSourceRegistry();
    const entry = registry.entries.find((candidate) => candidate.id === BETA_RAIL_CORRIDOR_SOURCE_ID);
    expect(entry).toBeTruthy();
    expect(entry!.kind).toBe("derived");
    expect(entry!.derivedFromSourceIds).toContain(OSM_SOURCE_ID);
    expect(entry!.generatedArtifacts.map((artifact) => artifact.path)).toContain("src/game/world/beta-rail-corridor-evidence.ts");
    expect(entry!.endpoints.map((endpoint) => endpoint.url)).toEqual(
      expect.arrayContaining([
        "https://api.openstreetmap.org/api/0.6/way/259324937/full.json",
        "https://api.openstreetmap.org/api/0.6/way/1221880024/full.json",
      ]),
    );
    expect(entry!.acquisition.method).toContain("shared node 8267461253");
    expect(entry!.acquisition.method).toContain("77.5m");
  });
});

describe("Beta rail corridor measured centerline", () => {
  it("clips a continuous 155 m centerline within 2 m of the bridge center using both OSM ways", () => {
    const layout = createBetaBridgeLayout(terrain);
    const centerline = createBetaRailCenterline(layout.center);
    expect(centerline.sourceWayIds).toEqual([259324937, 1221880024]);
    expect(centerline.lengthMeters).toBeCloseTo(BETA_RAIL_CORRIDOR_LENGTH_METERS, 5);
    expect(centerline.nearestToBridge.distance).toBeLessThan(2);
    expect(centerline.nearestToBridge.distance).toBeCloseTo(0.777, 3);
    expect(centerline.stations[0]!.sourceWayId).toBe(259324937);
    expect(centerline.stations[centerline.stations.length - 1]!.sourceWayId).toBe(1221880024);
    expect(centerline.stations[0]!.s).toBeCloseTo(-77.5, 4);
    expect(centerline.stations[centerline.stations.length - 1]!.s).toBeCloseTo(77.5, 4);

    for (let index = 0; index < centerline.stations.length - 1; index += 1) {
      const a = centerline.stations[index]!;
      const b = centerline.stations[index + 1]!;
      const step = Math.hypot(b.x - a.x, b.z - a.z);
      expect(step).toBeGreaterThan(1.45);
      expect(step).toBeLessThan(1.65);
    }
  });

  it("keeps the dominant rail tangent perpendicular to the Beta Bridge roadway within seven degrees", () => {
    const layout = createBetaBridgeLayout(terrain);
    const centerline = createBetaRailCenterline(layout.center);
    const [tx, tz] = centerline.dominantTangentAtBridge;
    const parallelDot = Math.abs(tx * layout.ux + tz * layout.uz);
    const crossingAngle = (Math.acos(Math.min(1, parallelDot)) * 180) / Math.PI;
    expect(crossingAngle).toBeGreaterThan(83);
    expect(crossingAngle).toBeLessThanOrEqual(90);
  });
});

describe("Beta rail corridor geometry model", () => {
  it("uses measured gauge and restrained single-track design constants", () => {
    const layout = createBetaBridgeLayout(terrain);
    const model = createBetaRailCorridorModel(layout, terrain);
    const { diagnostics, geometry } = createBetaRailCorridorGeometry(model, layout, terrain);
    expect(diagnostics.gaugeMeters).toBeCloseTo(1.435, 6);
    expect(BETA_RAIL_GAUGE_METERS).toBe(1.435);
    expect(diagnostics.gaugeMeters + BETA_RAIL_HEAD_WIDTH_METERS).toBeCloseTo(1.505, 6);
    expect(BETA_RAIL_HEAD_WIDTH_METERS).toBeCloseTo(0.07, 6);
    expect(BETA_RAIL_FOOT_WIDTH_METERS).toBeCloseTo(0.14, 6);
    expect(BETA_RAIL_WEB_WIDTH_METERS).toBeCloseTo(0.038, 6);
    expect(BETA_RAIL_HEAD_HEIGHT_METERS).toBeCloseTo(0.068, 6);
    expect(diagnostics.railFootWidthMeters).toBeCloseTo(0.14, 6);
    expect(diagnostics.railWebWidthMeters).toBeCloseTo(0.038, 6);
    expect(diagnostics.railHeadHeightMeters).toBeCloseTo(0.068, 6);
    expect(diagnostics.tieSpacingMeters).toBeCloseTo(0.65, 2);
    expect(Math.abs(diagnostics.tieSpacingMeters - 0.65)).toBeLessThanOrEqual(0.05);
    expect(diagnostics.tieLengthMeters).toBe(2.5);
    expect(BETA_RAIL_TIE_LENGTH_METERS).toBeGreaterThanOrEqual(2.4);
    expect(BETA_RAIL_TIE_LENGTH_METERS).toBeLessThanOrEqual(2.6);
    expect(diagnostics.tieCount).toBe(238);
    expect(diagnostics.corridorLengthMeters).toBeCloseTo(155, 5);
    expect(diagnostics.railContinuousStationCount).toBe(101);
    expect(diagnostics.triangleCount).toBeLessThanOrEqual(7500);
    expect(diagnostics.triangleCount).toBeGreaterThan(3500);
    expect(geometry.getAttribute("position").count).toBeGreaterThan(0);
    geometry.dispose();
  });

  it("keeps the rail formation smooth while remaining close to measured terrain", () => {
    const layout = createBetaBridgeLayout(terrain);
    const model = createBetaRailCorridorModel(layout, terrain);
    expect(model.formationMaxDeviationFromTerrain).toBeLessThanOrEqual(0.28);
    expect(model.maxFormationGrade).toBeLessThan(0.03);
    const bridgeIndex = stationAtS(model.stations, 0);
    const bridgeStation = model.stations[bridgeIndex]!;
    expect(bridgeStation.terrainY).toBeLessThan(-13.5);
    expect(bridgeStation.terrainY).toBeGreaterThan(-14.4);
    expect(bridgeStation.formationY).toBeCloseTo(bridgeStation.terrainY, 1);
  });

  it("keeps ballast on a fixed rail formation while burying or skirting terrain contact", () => {
    const layout = createBetaBridgeLayout(terrain);
    const model = createBetaRailCorridorModel(layout, terrain);
    const { diagnostics, geometry } = createBetaRailCorridorGeometry(model, layout, terrain);
    expect(diagnostics.ballastOuterLiftAtStations.min).toBeLessThan(0);
    expect(diagnostics.ballastOuterLiftAtStations.min).toBeGreaterThan(-1.8);
    expect(diagnostics.ballastOuterLiftAtStations.max).toBeLessThan(0.35);
    expect(diagnostics.ballastOuterLiftAtMidpoints.min).toBeGreaterThan(-1.6);
    expect(diagnostics.ballastOuterLiftAtMidpoints.max).toBeLessThan(0.35);
    expect(diagnostics.wingwallBottomRelativeToTerrain.max).toBeLessThanOrEqual(0);
    expect(diagnostics.wingwallBottomRelativeToTerrain.min).toBeGreaterThanOrEqual(-0.25);
    geometry.dispose();
  });
});

describe("Beta rail corridor rendering and gameplay isolation", () => {
  let collision: WorldCollisionSystem | null = null;

  afterAll(() => {
    collision?.dispose();
    collision = null;
  });

  it("adds exactly one static merged corridor draw call while preserving the three repaint-aware bridge meshes", () => {
    const materials = createWorldMaterials();
    const root = new THREE.Group();
    buildBetaBridgeLandmark(root, materials, terrain);
    expect(root.children).toHaveLength(2);

    const bridge = root.getObjectByName("landmark-beta-bridge");
    const corridor = root.getObjectByName("landmark-beta-rail-corridor");
    expect(bridge).toBeInstanceOf(THREE.Group);
    expect(corridor).toBeInstanceOf(THREE.Mesh);
    expect(bridge!.children).toHaveLength(3);
    const repaintRoles = bridge!.children.map((child) => child.userData.betaBridgePaintRole).filter(Boolean).sort();
    expect(repaintRoles).toEqual(["accent", "base"]);

    const corridorMesh = corridor as THREE.Mesh;
    expect(corridorMesh.material).toBe(materials.solid);
    expect(corridorMesh.userData.betaBridgePaintRole).toBeUndefined();
    expect(corridorMesh.userData.repaintable).toBe(false);
    expect(corridorMesh.userData.staticPaintStrata).toBe(true);
    expect(corridorMesh.userData.osmWayIds).toEqual([259324937, 1221880024]);
    expect(corridorMesh.userData.triangleCount).toBeLessThanOrEqual(7500);
    expect(corridorMesh.userData.tieCount).toBe(238);

    const color = corridorMesh.geometry.getAttribute("color");
    expect(colorPresent(color, 0x47443f)).toBe(true);
    expect(colorPresent(color, 0x777b74)).toBe(true);
    expect(colorPresent(color, 0x46362c)).toBe(true);
    expect(colorPresent(color, 0x73776d)).toBe(true);
    expect(colorPresent(color, 0xa8a397)).toBe(true);
    expect(colorPresent(color, 0x989389)).toBe(true);
    expect(colorPresent(color, 0x607987)).toBe(true);
    expect(colorPresent(color, 0x906255)).toBe(true);
    expect(colorPresent(color, 0xa79261)).toBe(true);

    corridorMesh.geometry.computeBoundingBox();
    const box = corridorMesh.geometry.boundingBox!;
    expect(Number.isFinite(box.min.x)).toBe(true);
    expect(box.max.x - box.min.x).toBeGreaterThan(100);
    expect(box.max.z - box.min.z).toBeGreaterThan(70);
    materials.dispose();
  });

  it("does not alter the existing collision-volume contract or obstruct the central underpass capsule", () => {
    const layout = createBetaBridgeLayout(terrain);
    expect(createBetaBridgeCollisionVolumes(layout)).toHaveLength(5);
    expect(layout.halfLength - BETA_BRIDGE_ABUTMENT_WIDTH).toBeGreaterThan(8);
    const model = createBetaRailCorridorModel(layout, terrain);
    collision ??= createCollisionSystem(world);
    for (const s of [-4, 0, 4]) {
      const station = model.stations[stationAtS(model.stations, s)]!;
      const ground = terrain.sampleHeight(station.x, station.z);
      expect(collision.resolveCircle(station.x, station.z, 0.36, ground)).toEqual([]);
      expect(collision.resolveCapsule(station.x, station.z, 0.36, ground, ground + 1.68)).toEqual([]);
    }
  });
});
