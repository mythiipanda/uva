import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  MEASURED_CANOPY_PILOT_BY_TREE_ID,
  MEASURED_CANOPY_PILOT_EVIDENCE,
  MEASURED_CANOPY_PILOT_PROVENANCE,
} from "../src/game/world/measured-canopy-pilot";
import { measuredCanopyPilotEnabled } from "../src/game/world/measured-canopy-pilot-toggle";
import { createCollisionSystem } from "../src/game/world/collision";
import { planTreeRender, buildVegetation } from "../src/game/world/vegetation";
import { treePlacement } from "../src/game/world/tree-evidence";
import type { WorldSnapshot } from "../src/types/world";
import type { TreeCanopyMeasurementsArtifact } from "../scripts/lib/measured-canopy-expansion";
import { MEASURED_CANOPY_PILOT_COST_HARNESS, selectMeasuredCanopyPilot } from "../scripts/lib/measured-canopy-pilot";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;
const evidenceArtifact = JSON.parse(readFileSync("data/evidence/tree-canopy-measurements.v1.json", "utf8")) as TreeCanopyMeasurementsArtifact;
const REVIEWED_FIFEVILLE_PILOT_IDS = [
  "lidar-canopy-e7192245-n42133955",
  "lidar-canopy-e7192365-n42134095",
  "lidar-canopy-e7192385-n42134275",
  "lidar-canopy-e7192815-n42134035",
  "lidar-canopy-e7193065-n42135565",
  "lidar-canopy-e7193095-n42134965",
  "lidar-canopy-e7193205-n42135705",
  "lidar-canopy-e7193335-n42133965",
  "lidar-canopy-e7194115-n42135435",
  "lidar-canopy-e7194335-n42135255",
  "lidar-canopy-e7194445-n42135465",
] as const;

function instancedMeshes(group: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name.startsWith(prefix)) meshes.push(object);
  });
  return meshes;
}

function totalInstances(group: THREE.Group, prefix: string): number {
  return instancedMeshes(group, prefix).reduce((sum, mesh) => sum + mesh.count, 0);
}

function instancePositions(group: THREE.Group, prefix: string): Array<[number, number]> {
  const matrix = new THREE.Matrix4();
  const positions: Array<[number, number]> = [];
  for (const mesh of instancedMeshes(group, prefix)) {
    for (let i = 0; i < mesh.count; i += 1) {
      mesh.getMatrixAt(i, matrix);
      positions.push([matrix.elements[12]!, matrix.elements[14]!]);
    }
  }
  return positions;
}

interface SceneCost {
  objects: number;
  meshObjects: number;
  triangles: number;
}

function geometryTriangles(geometry: THREE.BufferGeometry): number {
  return Math.floor((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3);
}

function collectCost(root: THREE.Object3D, visibleOnly: boolean): SceneCost {
  let objects = 0;
  let meshObjects = 0;
  let triangles = 0;
  function visit(object: THREE.Object3D, ancestorsVisible: boolean): void {
    const visible = ancestorsVisible && object.visible;
    if (!visibleOnly || visible) {
      objects += 1;
      if (object instanceof THREE.Mesh) {
        meshObjects += 1;
        const instances = object instanceof THREE.InstancedMesh ? Math.max(0, object.count) : 1;
        triangles += geometryTriangles(object.geometry) * instances;
      }
    }
    for (const child of object.children) visit(child, visible);
  }
  visit(root, true);
  return { objects, meshObjects, triangles };
}

function costDelta(at: SceneCost, baseline: SceneCost): SceneCost {
  return {
    objects: at.objects - baseline.objects,
    meshObjects: at.meshObjects - baseline.meshObjects,
    triangles: at.triangles - baseline.triangles,
  };
}

function measureVegetationCost(x: number, z: number): { visible: SceneCost; loaded: SceneCost } {
  const off = buildVegetation(world, undefined, { measuredCanopyPilot: false });
  const on = buildVegetation(world, undefined, { measuredCanopyPilot: true });
  off.updateView(x, z);
  on.updateView(x, z);
  for (const vegetation of [off, on]) {
    vegetation.setQuality("medium");
    vegetation.setQuality("high");
  }
  const result = {
    visible: costDelta(collectCost(on.group, true), collectCost(off.group, true)),
    loaded: costDelta(collectCost(on.group, false), collectCost(off.group, false)),
  };
  off.dispose();
  on.dispose();
  return result;
}

describe("measured canopy visual integration pilot", () => {
  it("commits a deterministic multi-area reviewed cohort with explicit dimensions and default-off provenance", () => {
    expect(MEASURED_CANOPY_PILOT_EVIDENCE).toHaveLength(24);
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.defaultEnabled).toBe(false);
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.comparisonQueryParam).toBe("measuredCanopyPilot");
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.sourceEvidenceArtifactSha256).toBe(
      "c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf",
    );
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.worldSha256).toBe("6cb38b95633e151cad1b72e07010a2976a705abba460bcb82151de0805c5262f");
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.sourceEvidenceValidationStatus).toBe("pass-with-warnings");
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.selectionAreas).toHaveLength(4);
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.areaCounts).toEqual([
      { areaId: "central-grounds-southeast-fringe", candidateCount: 2, selectedCount: 2, rejectedCount: 0 },
      { areaId: "northeast-woodland-edge", candidateCount: 10, selectedCount: 7, rejectedCount: 3 },
      { areaId: "east-residential-green-edge", candidateCount: 7, selectedCount: 4, rejectedCount: 3 },
      { areaId: "fifeville-carter-harrison-corridor", candidateCount: 14, selectedCount: 11, rejectedCount: 3 },
    ]);
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.rendererCost).toEqual({
      visibleDetailedTriangleDelta: 2832,
      loadedLodTriangleDelta: 3120,
      pilotCellCount: 6,
      preExistingOsmCellCount: 4,
      newCellCount: 2,
      loadedMeshObjectDelta: 12,
    });

    const ids = new Set<string>();
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(entry.confidence).toBe(100);
      expect(entry.heightMeters).toBeGreaterThanOrEqual(8);
      expect(entry.heightMeters).toBeLessThanOrEqual(25);
      expect(entry.crownRadiusMeters).toBeGreaterThanOrEqual(2);
      expect(entry.crownRadiusMeters).toBeLessThanOrEqual(7);
      expect(
        MEASURED_CANOPY_PILOT_PROVENANCE.selectionAreas.some(
          (area) =>
            entry.position[0] >= area.minX &&
            entry.position[0] <= area.maxX &&
            entry.position[1] >= area.minZ &&
            entry.position[1] <= area.maxZ,
        ),
      ).toBe(true);
      expect(entry.treeId).toBe(`measured-canopy-pilot/${entry.candidateId}`);
      expect(MEASURED_CANOPY_PILOT_BY_TREE_ID.get(entry.treeId)).toBe(entry);
      expect(ids.has(entry.treeId)).toBe(false);
      ids.add(entry.treeId);
    }
    for (const candidateId of REVIEWED_FIFEVILLE_PILOT_IDS) {
      expect(ids.has(`measured-canopy-pilot/${candidateId}`), `retained reviewed Fifeville candidate ${candidateId}`).toBe(true);
    }

    const report = readFileSync("data/reports/measured-canopy-pilot-v1.md", "utf8");
    expect(report).toContain("Selected unmatched insertion candidates: **24**");
    expect(report).toContain("minimum pairwise center distance is **18.16 m**");
    expect(report).toContain("minimum crown-edge gap is **8.33 m**");
    expect(report).toContain("minimum crown-edge gap is **0.64 m** to buildings");
    expect(report).toContain("evidence artifact recorded mask/join world hash");
    expect(report).toContain("6cb38b95633e151cad1b72e07010a2976a705abba460bcb82151de0805c5262f");
    expect(report).toContain("?measuredCanopyPilot=1");
    expect(report).toContain("central-grounds-southeast-fringe");
    expect(report).toContain("`building-edge-below-pilot-margin` | 5");
    for (const measurement of MEASURED_CANOPY_PILOT_COST_HARNESS) {
      expect(report).toContain(
        `| \`${measurement.areaId}\` | ${measurement.x}, ${measurement.z} | +${measurement.visibleObjects} | +${measurement.visibleMeshObjects} | +${measurement.visibleTriangles.toLocaleString("en-US")} |`,
      );
    }
  });

  it("enables the comparison path only for an explicit query value", () => {
    expect(measuredCanopyPilotEnabled("")).toBe(false);
    expect(measuredCanopyPilotEnabled("?measuredCanopyPilot=1")).toBe(true);
    expect(measuredCanopyPilotEnabled("?measuredCanopyPilot=true")).toBe(true);
    expect(measuredCanopyPilotEnabled("?measuredCanopyPilot=0")).toBe(false);
    expect(measuredCanopyPilotEnabled("?other=1")).toBe(false);
  });

  it("uses measured dimensions through the existing render-plan path without colliding with OSM IDs", () => {
    const worldIds = new Set(world.points.map((point) => point.id));
    const archetypes = new Map<string, number>();
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(worldIds.has(entry.treeId)).toBe(false);
      const tree = { id: entry.treeId, position: entry.position, kind: "tree" as const };
      const placement = treePlacement(tree);
      expect(placement.measured).toBe(entry);
      expect(placement.positionCorrected).toBe(true);
      expect(placement.x).toBeCloseTo(entry.position[0], 8);
      expect(placement.z).toBeCloseTo(entry.position[1], 8);

      const plan = planTreeRender(tree, 0, placement);
      expect(plan.targetHeightMeters).toBeCloseTo(entry.heightMeters, 8);
      expect(plan.targetCrownRadiusMeters).toBeCloseTo(entry.crownRadiusMeters, 8);
      archetypes.set(plan.archetype, (archetypes.get(plan.archetype) ?? 0) + 1);
    }
    expect(archetypes.get("upright")).toBe(9);
    expect(archetypes.get("rounded")).toBe(3);
    expect(archetypes.get("spreading")).toBe(12);
  });

  it("keeps central-core candidates excluded and enforces quantitative collision and crown clearances", () => {
    const selection = selectMeasuredCanopyPilot(evidenceArtifact, world);
    expect(selection.entries).toHaveLength(24);
    expect(selection.inAreaCandidateCount).toBe(33);
    expect(selection.rejections).toHaveLength(9);
    expect(selection.centralPriorityCandidates).toHaveLength(4);
    expect(selection.centralPriorityCandidates.every((candidate) => candidate.failures.includes("osm-tree-distance-below-pilot-margin"))).toBe(true);

    const buildingGap = Math.min(
      ...selection.selectedAssessments.map((assessment) => assessment.buildingEdgeDistanceMeters - assessment.crownRadiusMeters),
    );
    const barrierGap = Math.min(
      ...selection.selectedAssessments.map((assessment) => assessment.waterBarrierEdgeDistanceMeters - assessment.crownRadiusMeters),
    );
    const hardscapeGap = Math.min(
      ...selection.selectedAssessments.map((assessment) => assessment.hardscapeAreaEdgeDistanceMeters - assessment.crownRadiusMeters),
    );
    expect(buildingGap).toBeCloseTo(0.64, 2);
    expect(barrierGap).toBeCloseTo(11.66, 2);
    expect(hardscapeGap).toBeCloseTo(11.03, 2);
    expect(buildingGap).toBeGreaterThan(0);
    expect(barrierGap).toBeGreaterThan(0);
    expect(hardscapeGap).toBeGreaterThan(0);

    const collision = createCollisionSystem(world);
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(collision.resolveCircle(entry.position[0], entry.position[1], 0.36), entry.treeId).toEqual([]);
    }
    collision.dispose();
  });

  it("adds only the pilot instances when enabled while preserving world payload immutability", () => {
    const worldBefore = readFileSync("public/data/world.json", "utf8");
    const off = buildVegetation(world, undefined, { measuredCanopyPilot: false });
    const on = buildVegetation(world, undefined, { measuredCanopyPilot: true });

    expect(totalInstances(on.group, "tree-trunks-") - totalInstances(off.group, "tree-trunks-")).toBe(24);
    expect(totalInstances(on.group, "tree-canopies-") - totalInstances(off.group, "tree-canopies-")).toBe(24);
    expect(totalInstances(on.group, "tree-far-canopies-") - totalInstances(off.group, "tree-far-canopies-")).toBe(24);
    expect(instancedMeshes(on.group, "tree-")).toHaveLength(instancedMeshes(off.group, "tree-").length + 12);

    const offMeshNames = new Set(instancedMeshes(off.group, "tree-").map((mesh) => mesh.name));
    const onMeshNames = new Set(instancedMeshes(on.group, "tree-").map((mesh) => mesh.name));
    for (const name of offMeshNames) expect(onMeshNames.has(name)).toBe(true);
    expect([...onMeshNames].filter((name) => !offMeshNames.has(name))).toHaveLength(12);

    const positions = instancePositions(on.group, "tree-trunks-");
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(
        positions.some(([x, z]) => Math.abs(x - entry.position[0]) < 1e-4 && Math.abs(z - entry.position[1]) < 1e-4),
      ).toBe(true);
    }

    off.dispose();
    on.dispose();
    expect(readFileSync("public/data/world.json", "utf8")).toBe(worldBefore);
    expect(world.points.some((point) => point.id.startsWith("measured-canopy-pilot/"))).toBe(false);
  });

  it("matches exact loaded renderer-cost deltas and emits per-area visible-cost harness output", () => {
    for (const viewpoint of MEASURED_CANOPY_PILOT_COST_HARNESS) {
      const measured = measureVegetationCost(viewpoint.x, viewpoint.z);
      console.info(
        `measured-canopy-cost ${JSON.stringify({ areaId: viewpoint.areaId, viewpoint: { x: viewpoint.x, z: viewpoint.z }, visibleDelta: measured.visible, loadedDelta: measured.loaded })}`,
      );
      expect(measured.loaded, `${viewpoint.areaId} loaded cost`).toEqual({ objects: 12, meshObjects: 12, triangles: 3264 });
      expect(measured.visible, `${viewpoint.areaId} visible cost`).toEqual({
        objects: viewpoint.visibleObjects,
        meshObjects: viewpoint.visibleMeshObjects,
        triangles: viewpoint.visibleTriangles,
      });
    }
  }, 15_000);
});
