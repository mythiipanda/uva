import { readFileSync } from "node:fs";
import * as THREE from "three";
import { afterAll, describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import { createWorldMaterials } from "../src/game/render/materials";
import { createCollisionSystem, type WorldCollisionSystem } from "../src/game/world/collision";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import {
  SOUTHLAWN_SEQUENCE_BUILDING_EVIDENCE,
  SOUTHLAWN_SEQUENCE_LINE_EVIDENCE,
  SOUTHLAWN_SEQUENCE_PROOF_ANCHORS,
  SOUTHLAWN_SEQUENCE_PROVENANCE,
  SOUTHLAWN_SEQUENCE_SOURCE_ID,
  SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS,
  auditSouthlawnSequenceEvidence,
  southlawnLineEvidence,
  southlawnTreatmentDecision,
} from "../src/game/world/landmarks/southlawn-sequence-evidence";
import {
  buildSouthlawnSequenceLandmark,
  createSouthlawnSequenceGeometry,
  createSouthlawnSequenceModel,
} from "../src/game/world/landmarks/southlawn-sequence";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const world = JSON.parse(readFileSync(new URL("../public/data/world.json", import.meta.url), "utf8")) as WorldSnapshot;
const terrain = createTerrainSampler(world.terrain);

describe("South Lawn sequence evidence contract", () => {
  it("freezes measured, conflict, and missing-evidence classifications", () => {
    expect(SOUTHLAWN_SEQUENCE_PROVENANCE.sourceId).toBe(SOUTHLAWN_SEQUENCE_SOURCE_ID);
    expect(SOUTHLAWN_SEQUENCE_PROVENANCE.evidenceVersion).toBe(3);
    expect(southlawnLineEvidence("w273581524")?.classification).toBe("measured");
    expect(southlawnLineEvidence("w273581524")?.use).toBe("proof-anchor");
    expect(southlawnLineEvidence("w341343967")?.classification).toBe("conflict");
    expect(southlawnLineEvidence("w341343967")?.facts?.osmStepCount).toBe(30);
    expect(southlawnLineEvidence("w339366956")?.classification).toBe("measured");
    expect(southlawnLineEvidence("jpa-crossing-at-w339366956-w931720399")?.classification).toBe("missing-evidence");
    expect(new Set(SOUTHLAWN_SEQUENCE_LINE_EVIDENCE.map((entry) => entry.classification))).toEqual(new Set(["measured", "conflict", "missing-evidence"]));
    expect(new Set(SOUTHLAWN_SEQUENCE_BUILDING_EVIDENCE.map((entry) => entry.classification))).toEqual(new Set(["measured", "derived"]));
  });

  it("audits the shipped world without inventing the Jefferson Park Avenue crossing", () => {
    const audit = auditSouthlawnSequenceEvidence(world);
    const byId = new Map(audit.map((entry) => [entry.id, entry]));
    for (const id of ["w273581524", "w341343967", "w339366956", "w339385939", "w339385940", "w326167074"]) {
      expect(byId.get(id)?.present).toBe(true);
    }
    expect(byId.get("jpa-crossing-at-w339366956-w931720399")?.present).toBe(false);
  });

  it("keeps exact machine-readable walking proof anchors", () => {
    expect(SOUTHLAWN_SEQUENCE_PROOF_ANCHORS.map((anchor) => anchor.id)).toEqual([
      "cabell-release",
      "paver-to-stair-threshold",
      "east-stair-run",
      "sloped-scholastic-walk",
      "jpa-missing-crossing-north",
    ]);
    expect(SOUTHLAWN_SEQUENCE_PROOF_ANCHORS[1]?.player).toEqual([-89.74, 303.69]);
    expect(SOUTHLAWN_SEQUENCE_PROOF_ANCHORS[3]?.player).toEqual([-87.94, 346.32]);
    expect(SOUTHLAWN_SEQUENCE_PROOF_ANCHORS[4]?.diagnosticGap).toBe(true);
  });

  it("makes the v3 admission and omission model explicit", () => {
    expect(SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS.map((decision) => decision.id)).toEqual([
      "scholastic-walk-edge-inlays",
      "scholastic-walk-control-inlays",
      "east-stair-tread-edge-inlays",
      "cabell-release-edge-inlays",
      "paver-link-edge-inlays",
      "full-width-threshold-inlays",
    ]);
    expect(SOUTHLAWN_SEQUENCE_TREATMENT_DECISIONS.filter((decision) => decision.admission === "admit").map((decision) => decision.id)).toEqual([
      "scholastic-walk-edge-inlays",
      "scholastic-walk-control-inlays",
      "east-stair-tread-edge-inlays",
    ]);
    expect(southlawnTreatmentDecision("cabell-release-edge-inlays")?.admission).toBe("omit");
    expect(southlawnTreatmentDecision("paver-link-edge-inlays")?.reason).toMatch(/already reads as brick pavers/);
    expect(southlawnTreatmentDecision("full-width-threshold-inlays")?.reason).toMatch(/withheld/);
  });
});

describe("South Lawn sequence flush connective geometry", () => {
  it("admits only coherent scholastic-walk and measured-stair inlays", () => {
    const model = createSouthlawnSequenceModel(world, terrain);
    expect(model.sourceId).toBe(SOUTHLAWN_SEQUENCE_SOURCE_ID);
    expect(model.stair.lineId).toBe("w341343967");
    expect(model.stair.semanticStepCount).toBe(30);
    expect(model.stair.inclineEvidence).toBe("conflicts");
    expect(model.slope.treatedAs).toBe("sloped-terrace-walk");
    expect(model.slope.intermediateStairsInvented).toBe(false);
    expect(model.slope.treatmentStartStation).toBeCloseTo(1.2, 6);
    expect(model.slope.treatmentEndStation).toBeGreaterThan(63);
    expect(model.slope.treatmentEndStation).toBeLessThan(65);
    expect(model.missingEvidence).toContain("jpa-crossing-at-w339366956-w931720399");
    expect(model.collisionVolumesAdded).toBe(0);
    expect(model.admissions).toEqual({
      scholasticEdgeInlays: true,
      scholasticControlInlays: true,
      measuredStairTreadInlays: true,
    });
    expect(model.omissions).toEqual({
      cabellReleaseEdgeInlays: "v2-junction-fragments",
      paverLinkEdgeInlays: "redundant-on-brick-paver-field",
      fullWidthThresholdInlays: "clean-alignment-not-proven",
    });

    const continuous = model.surfaceBands.filter((band) => band.role === "continuous-edge-inlay");
    const controls = model.surfaceBands.filter((band) => band.role === "transverse-control-inlay");
    expect(continuous.map((band) => band.id)).toEqual([
      "scholastic-walk-edge-inlay-negative",
      "scholastic-walk-edge-inlay-positive",
    ]);
    expect(model.surfaceBands.some((band) => band.lineId === "w223462140" || band.lineId === "w273581524")).toBe(false);
    expect(model.surfaceBands.some((band) => band.id.includes("threshold") || band.id.includes("paver") || band.id.includes("release"))).toBe(false);
    expect(model.surfaceBands.every((band) => band.evidenceClass === "derived")).toBe(true);
    expect(continuous).toHaveLength(2);
    expect(continuous.every((band) => band.lineId === "w339366956")).toBe(true);
    expect(continuous.every((band) => band.lengthMeters > 60)).toBe(true);
    expect(continuous.reduce((sum, band) => sum + band.lengthMeters, 0)).toBeGreaterThan(120);
    expect(controls).toHaveLength(15);
    expect(controls.every((band) => band.lineId === "w339366956" && band.lengthMeters === 0.24)).toBe(true);
    expect(controls.every((band) => band.widthMeters < 2)).toBe(true);
    for (const band of controls) {
      const center = (band.startStation + band.endStation) / 2;
      expect(center / 4.2).toBeCloseTo(Math.round(center / 4.2), 8);
      expect(band.startStation).toBeGreaterThanOrEqual(model.slope.treatmentStartStation);
      expect(band.endStation).toBeLessThanOrEqual(model.slope.treatmentEndStation);
    }

    const slopeWidth = world.lines.find((line) => line.id === "w339366956")!.width;
    for (const band of continuous) {
      expect(Math.abs(band.lateralCenter) + band.widthMeters / 2).toBeLessThan(slopeWidth / 2);
    }
    expect(model.stairInlays).toHaveLength(1);
    expect(model.stairInlays[0]?.treadCount).toBeGreaterThanOrEqual(28);
    expect(() => createSouthlawnSequenceModel(emptyWorldSnapshot(), terrain)).toThrow(/missing measured circulation line/);
  });

  it("merges into one low-cost static draw call and stays within flush relief limits", () => {
    const model = createSouthlawnSequenceModel(world, terrain);
    const { geometry, diagnostics } = createSouthlawnSequenceGeometry(model, terrain, world);
    expect(diagnostics.drawCalls).toBe(1);
    expect(diagnostics.triangleCount).toBeGreaterThan(150);
    expect(diagnostics.triangleCount).toBeLessThanOrEqual(598);
    expect(diagnostics.stairTreadInlayCount).toBeGreaterThanOrEqual(56);
    expect(diagnostics.transverseControlInlayCount).toBe(15);
    expect(diagnostics.omittedSurfaceTreatments).toBe(3);
    expect(diagnostics.surfaceLiftAbovePathMeters).toBeCloseTo(0.018, 6);
    expect(diagnostics.maxVerticalReliefMeters).toBeLessThanOrEqual(0.018);
    expect(diagnostics.collisionVolumesAdded).toBe(0);
    expect(diagnostics.raisedObstructionsAdded).toBe(0);
    expect(geometry.getAttribute("position").count).toBeGreaterThan(0);
    geometry.dispose();

    const materials = createWorldMaterials();
    const root = new THREE.Group();
    const mesh = buildSouthlawnSequenceLandmark(root, world, materials, terrain);
    expect(root.children).toHaveLength(1);
    expect(mesh).toBeInstanceOf(THREE.Mesh);
    if (!mesh) throw new Error("South Lawn sequence mesh missing in production world");
    expect(mesh.name).toBe("landmark-southlawn-sequence");
    expect(mesh.userData.sourceId).toBe(SOUTHLAWN_SEQUENCE_SOURCE_ID);
    expect(mesh.userData.triangleCount).toBe(diagnostics.triangleCount);
    expect(mesh.userData.drawCalls).toBe(1);
    expect(mesh.userData.terrainRegraded).toBe(false);
    expect(mesh.userData.collisionVolumesAdded).toBe(0);
    expect(mesh.userData.raisedObstructionsAdded).toBe(0);
    expect(mesh.userData.intermediateStairsInvented).toBe(false);
    expect(mesh.userData.features.noRaisedCheekOrCurbBlocks).toBe(true);
    expect(mesh.userData.features.cabellReleaseEdgeInlaysOmitted).toBe(true);
    expect(mesh.userData.features.paverLinkEdgeInlaysOmitted).toBe(true);
    expect(mesh.userData.features.fullWidthThresholdInlaysOmitted).toBe(true);
    materials.dispose();
  });
});

describe("South Lawn scholastic-walk host surface", () => {
  it("keeps the measured concrete footway flush with terrain along the treated stations", () => {
    const line = world.lines.find((candidate) => candidate.id === "w339366956");
    expect(line).toBeDefined();
    const cumulative = [0];
    let length = 0;
    for (let index = 0; index < line!.points.length - 1; index += 1) {
      const a = line!.points[index]!;
      const b = line!.points[index + 1]!;
      length += Math.hypot(b[0] - a[0], b[1] - a[1]);
      cumulative.push(length);
    }
    const frameAt = (station: number): { x: number; z: number } => {
      let index = 0;
      while (index < cumulative.length - 2 && cumulative[index + 1]! < station) index += 1;
      const a = line!.points[index]!;
      const b = line!.points[index + 1]!;
      const segmentLength = Math.max(1e-7, cumulative[index + 1]! - cumulative[index]!);
      const t = (station - cumulative[index]!) / segmentLength;
      return { x: a[0] + (b[0] - a[0]) * t, z: a[1] + (b[1] - a[1]) * t };
    };

    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    const terrainGeometry = buildTerrain(world, chunks, materials, terrain);
    terrainGeometry.updateView(-90, 350);
    const built = chunks.build({ solid: materials.solid, water: materials.water, window: materials.window });
    const root = new THREE.Group();
    root.add(built.group, terrainGeometry.group);
    root.updateMatrixWorld(true);

    const raycaster = new THREE.Raycaster();
    const down = new THREE.Vector3(0, -1, 0);
    const samples: Array<{ station: number; mesh: string; lift: number }> = [];
    for (const station of [8, 16, 24, 32, 40, 48, 56, 64]) {
      const { x, z } = frameAt(station);
      const terrainY = terrain.sampleHeight(x, z);
      raycaster.set(new THREE.Vector3(x, terrainY + 3, z), down);
      const hit = raycaster.intersectObject(root, true)[0];
      expect(hit).toBeDefined();
      samples.push({ station, mesh: hit!.object.name, lift: hit!.point.y - terrainY });
    }

    expect(samples.every((sample) => sample.mesh.endsWith("-solid"))).toBe(true);
    for (const sample of samples) {
      expect(sample.lift, `station ${sample.station}`).toBeGreaterThanOrEqual(0.064);
      expect(sample.lift, `station ${sample.station}`).toBeLessThanOrEqual(0.092);
    }

    built.group.traverse((object) => {
      if (object instanceof THREE.Mesh) object.geometry.dispose();
    });
    terrainGeometry.group.traverse((object) => {
      if (object instanceof THREE.Mesh || object instanceof THREE.InstancedMesh) object.geometry.dispose();
    });
    materials.dispose();
  }, 30_000);
});

describe("South Lawn sequence collision and grounding expectations", () => {
  let collision: WorldCollisionSystem | null = null;

  afterAll(() => {
    collision?.dispose();
    collision = null;
  });

  it("introduces no collision violations on the four collision-free walking frames", () => {
    collision ??= createCollisionSystem(world);
    for (const anchor of SOUTHLAWN_SEQUENCE_PROOF_ANCHORS.slice(0, 4)) {
      const [x, z] = anchor.player;
      const terrainY = terrain.sampleHeight(x, z);
      const groundY = collision.raycastDown(x, z, terrainY + 3) ?? terrainY;
      expect(Number.isFinite(groundY)).toBe(true);
      expect(groundY - terrainY).toBeGreaterThanOrEqual(-0.05);
      expect(groundY - terrainY).toBeLessThan(0.35);
      expect(collision.resolveCircle(x, z, 0.62, groundY)).toEqual([]);
      expect(collision.resolveCapsule(x, z, 0.62, groundY + 0.03, groundY + 1.95)).toEqual([]);
    }
  });
});
