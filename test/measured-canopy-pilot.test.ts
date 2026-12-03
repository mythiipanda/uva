import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  MEASURED_CANOPY_PILOT_BY_TREE_ID,
  MEASURED_CANOPY_PILOT_EVIDENCE,
  MEASURED_CANOPY_PILOT_PROVENANCE,
} from "../src/game/world/measured-canopy-pilot";
import { measuredCanopyPilotEnabled } from "../src/game/world/measured-canopy-pilot-toggle";
import { planTreeRender, buildVegetation } from "../src/game/world/vegetation";
import { treePlacement } from "../src/game/world/tree-evidence";
import type { WorldSnapshot } from "../src/types/world";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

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

describe("measured canopy visual integration pilot", () => {
  it("commits a deterministic reviewed cohort with explicit dimensions and default-off provenance", () => {
    expect(MEASURED_CANOPY_PILOT_EVIDENCE).toHaveLength(11);
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.defaultEnabled).toBe(false);
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.comparisonQueryParam).toBe("measuredCanopyPilot");
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.sourceEvidenceArtifactSha256).toBe(
      "c71f81e700f5e0ba39e20297e8f72ad37b2bad3e5337cbf8d98d5504c6f7a1bf",
    );
    expect(MEASURED_CANOPY_PILOT_PROVENANCE.sourceEvidenceValidationStatus).toBe("pass-with-warnings");

    const ids = new Set<string>();
    for (const entry of MEASURED_CANOPY_PILOT_EVIDENCE) {
      expect(entry.confidence).toBe(100);
      expect(entry.heightMeters).toBeGreaterThanOrEqual(8);
      expect(entry.heightMeters).toBeLessThanOrEqual(25);
      expect(entry.crownRadiusMeters).toBeGreaterThanOrEqual(2);
      expect(entry.crownRadiusMeters).toBeLessThanOrEqual(7);
      expect(entry.position[0]).toBeGreaterThanOrEqual(MEASURED_CANOPY_PILOT_PROVENANCE.selectionArea.minX);
      expect(entry.position[0]).toBeLessThanOrEqual(MEASURED_CANOPY_PILOT_PROVENANCE.selectionArea.maxX);
      expect(entry.position[1]).toBeGreaterThanOrEqual(MEASURED_CANOPY_PILOT_PROVENANCE.selectionArea.minZ);
      expect(entry.position[1]).toBeLessThanOrEqual(MEASURED_CANOPY_PILOT_PROVENANCE.selectionArea.maxZ);
      expect(entry.treeId).toBe(`measured-canopy-pilot/${entry.candidateId}`);
      expect(MEASURED_CANOPY_PILOT_BY_TREE_ID.get(entry.treeId)).toBe(entry);
      expect(ids.has(entry.treeId)).toBe(false);
      ids.add(entry.treeId);
    }

    const report = readFileSync("data/reports/measured-canopy-pilot-v1.md", "utf8");
    expect(report).toContain("Selected unmatched insertion candidates: **11**");
    expect(report).toContain("minimum pairwise center distance is **18.16 m**");
    expect(report).toContain("minimum crown-edge gap is **9.41 m**");
    expect(report).toContain("evidence artifact recorded mask/join world hash");
    expect(report).toContain("?measuredCanopyPilot=1");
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
    expect(archetypes.get("upright")).toBe(5);
    expect(archetypes.get("rounded")).toBe(1);
    expect(archetypes.get("spreading")).toBe(5);
  });

  it("adds only the pilot instances when enabled while preserving meshes and world payload immutability", () => {
    const worldBefore = readFileSync("public/data/world.json", "utf8");
    const off = buildVegetation(world, undefined, { measuredCanopyPilot: false });
    const on = buildVegetation(world, undefined, { measuredCanopyPilot: true });

    expect(totalInstances(on.group, "tree-trunks-") - totalInstances(off.group, "tree-trunks-")).toBe(11);
    expect(totalInstances(on.group, "tree-canopies-") - totalInstances(off.group, "tree-canopies-")).toBe(11);
    expect(totalInstances(on.group, "tree-far-canopies-") - totalInstances(off.group, "tree-far-canopies-")).toBe(11);

    const offMeshNames = instancedMeshes(off.group, "tree-").map((mesh) => mesh.name).sort();
    const onMeshNames = instancedMeshes(on.group, "tree-").map((mesh) => mesh.name).sort();
    expect(onMeshNames).toEqual(offMeshNames);
    expect(instancedMeshes(on.group, "tree-")).toHaveLength(instancedMeshes(off.group, "tree-").length);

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
});
