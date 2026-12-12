import { readFileSync } from "node:fs";
import worldJson from "../public/data/world.json";
import { ChunkBuilder } from "../src/game/world/chunks";
import { buildTerrain } from "../src/game/world/terrain";
import { createTerrainSampler, NEW_CABELL_CURVED_WALKWAY_PROFILE } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";
import { describe, expect, it } from "vitest";
import { createSink } from "../src/game/render/merge";
import {
  CURVED_BLUESTONE_COURSE_WIDTH_METERS,
  CURVED_BLUESTONE_JOINT_WIDTH_METERS,
  CURVED_BLUESTONE_METADATA_RED,
  CURVED_BLUESTONE_UNIT_LENGTH_METERS,
  createWorldMaterials,
} from "../src/game/render/materials";
import {
  NEW_CABELL_WALKWAY_CONCRETE,
  NEW_CABELL_WALKWAY_JOINT_LIFT,
  NEW_CABELL_WALKWAY_SURFACE_LIFT,
  pathSurfaceJointSpec,
  pushPathSurfaceJointsTo,
} from "../src/game/world/hardscape";
import { newCabellBluestoneVertexColor, pushFlatRibbonTo } from "../src/game/world/ribbons";
import type { WorldLine } from "../src/types/world";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const hardscapeSource = readFileSync("src/game/world/hardscape.ts", "utf8");

function measuredLine(id: string): WorldLine {
  return {
    id,
    kind: "path",
    width: 2,
    points: [
      [0, 0],
      [24, 0],
    ],
    circulation: { feature: "footway", surface: "paving-stones" },
  };
}

describe("New Cabell curved bluestone unit ownership", () => {
  it("uses the bounded inferred large-format module disclosed by the lane", () => {
    expect(CURVED_BLUESTONE_COURSE_WIDTH_METERS).toBeCloseTo(0.62, 8);
    expect(CURVED_BLUESTONE_UNIT_LENGTH_METERS).toBeCloseTo(1.28, 8);
    expect(CURVED_BLUESTONE_JOINT_WIDTH_METERS).toBeCloseTo(0.010, 8);
    expect(CURVED_BLUESTONE_COURSE_WIDTH_METERS).toBeGreaterThanOrEqual(0.55);
    expect(CURVED_BLUESTONE_COURSE_WIDTH_METERS).toBeLessThanOrEqual(0.70);
    expect(CURVED_BLUESTONE_UNIT_LENGTH_METERS).toBeGreaterThanOrEqual(1.1);
    expect(CURVED_BLUESTONE_UNIT_LENGTH_METERS).toBeLessThanOrEqual(1.5);
    expect(CURVED_BLUESTONE_JOINT_WIDTH_METERS).toBeGreaterThanOrEqual(0.008);
    expect(CURVED_BLUESTONE_JOINT_WIDTH_METERS).toBeLessThanOrEqual(0.012);
  });

  it("routes only the measured bluestone terrace IDs away from thin-concrete construction", () => {
    for (const id of ["w879956818", "w879956819", "w879956821"]) {
      expect(pathSurfaceJointSpec(measuredLine(id))?.construction, id).toBe("new-cabell-bluestone-units");
    }
    for (const id of ["w879956826", "w879956827"]) {
      expect(pathSurfaceJointSpec(measuredLine(id))?.construction, id).toBe("new-cabell-thin-concrete");
    }
    expect(hardscapeSource).not.toContain("new-cabell-bluestone-units\");\n    return pushNewCabellThinConcreteConstructionTo");
  });

  it("emits constant exact-owner negative-red metadata with physical chainage/lateral coordinates", () => {
    const origin = NEW_CABELL_CURVED_WALKWAY_PROFILE[0]!;
    const [u0, v0] = newCabellBluestoneVertexColor(origin.x, origin.z).slice(1) as [number, number];
    expect(u0).toBeCloseTo(0, 6);
    expect(v0).toBeCloseTo(0, 6);

    const sink = createSink();
    pushFlatRibbonTo(
      NEW_CABELL_CURVED_WALKWAY_PROFILE.slice(0, 4).map((point) => [point.x, point.z] as [number, number]),
      2,
      NEW_CABELL_WALKWAY_SURFACE_LIFT,
      NEW_CABELL_WALKWAY_CONCRETE,
      () => sink,
      17,
      1,
      undefined,
      true,
    );
    expect(sink.colors.length).toBeGreaterThan(0);
    const reds = sink.colors.filter((_, index) => index % 3 === 0);
    const greens = sink.colors.filter((_, index) => index % 3 === 1);
    const blues = sink.colors.filter((_, index) => index % 3 === 2);
    expect(new Set(reds).size).toBe(1);
    expect(reds[0]).toBe(CURVED_BLUESTONE_METADATA_RED);
    expect(Math.min(...greens)).toBeGreaterThanOrEqual(-0.001);
    expect(Math.max(...greens)).toBeGreaterThan(10);
    expect(Math.min(...blues)).toBeLessThanOrEqual(-0.95);
    expect(Math.max(...blues)).toBeGreaterThanOrEqual(0.95);
    for (const value of [...greens, ...blues]) expect(Number.isFinite(value)).toBe(true);
  });

  it("removes the false continuous geometric rails and transverse control strips from target construction", () => {
    const spec = pathSurfaceJointSpec(measuredLine("w879956819"));
    expect(spec?.construction).toBe("new-cabell-bluestone-units");
    const sink = createSink();
    const count = pushPathSurfaceJointsTo(
      [
        [0, 0],
        [32, 0],
      ],
      2,
      spec!,
      () => sink,
    );
    expect(count).toBeGreaterThan(0);
    expect(sink.triangleCount).toBeGreaterThan(0);
    const ys = sink.positions.filter((_, index) => index % 3 === 1);
    expect(ys.some((y) => Math.abs(y - NEW_CABELL_WALKWAY_JOINT_LIFT) < 0.0001)).toBe(false);
    expect(ys.some((y) => Math.abs(y - (NEW_CABELL_WALKWAY_JOINT_LIFT - 0.0006)) < 0.0001)).toBe(false);
    expect(hardscapeSource).toContain("pushNewCabellBluestoneConstructionTo");
    expect(hardscapeSource).toContain("no raised geometric");
  });

  it("keeps exact-owner metadata on the measured terrace and out of the w879956826/w879956827 controls", () => {
    const world = worldJson as unknown as WorldSnapshot;
    const sampler = createTerrainSampler(world.terrain);
    const materials = createWorldMaterials();
    const chunks = new ChunkBuilder(128);
    buildTerrain(world, chunks, materials, sampler, { groundDetail: false });
    let terraceMetadataVertices = 0;
    let controlMetadataVertices = 0;
    for (const snapshot of chunks.snapshotSinks()) {
      if (snapshot.slot !== "solid") continue;
      const { positions, colors } = snapshot.sink;
      for (let index = 0; index + 2 < positions.length; index += 3) {
        if (Math.abs(colors[index]! - CURVED_BLUESTONE_METADATA_RED) >= 1) continue;
        const x = positions[index]!;
        const z = positions[index + 2]!;
        if (x >= -143 && x <= -135 && z >= 330 && z <= 336) terraceMetadataVertices += 1;
        if (x >= -162 && x <= -152 && z >= 300 && z <= 313) controlMetadataVertices += 1;
      }
    }
    expect(terraceMetadataVertices).toBeGreaterThan(20);
    expect(controlMetadataVertices).toBe(0);
    materials.dispose();
  });

  it("decodes only the exact negative-red owner and staggered interrupted transverse joints in the shader", () => {
    expect(materialsSource).toContain("abs(uvaInputColor.r + 262144.0)");
    // The high-magnitude gate is a whole-scene early-out only; it cannot
    // classify ownership by itself. Ownership still requires the exact curved
    // integer key and assignment inside the gated exact-owner branch.
    expect(materialsSource).toContain("if (uvaInputColor.r < -200000.0) {");
    expect(materialsSource).toContain("uvaCurvedBluestoneLane = 1.0 - step(0.5, abs(uvaInputColor.r + 262144.0));");
    expect(materialsSource).toContain("uvaCurvedBluestoneMetadataPath = uvaInputColor.gb;");
    expect(materialsSource).toContain("vec2 uvaCurvedPath = uvaCurvedBluestoneMetadataPath");
    expect(materialsSource).not.toContain("uvaNewCabellTerracePathCoordinate");
    expect(materialsSource).toContain("uvaCurvedStagger = mod(uvaCurvedCourseIndex + 1000.0, 2.0)");
    expect(materialsSource).toContain("uvaCurvedTransverseJoint");
    expect(materialsSource).toContain("uvaCurvedCourseJoint");
    expect(materialsSource).toContain("0.965 + uvaCurvedToneSeed * 0.07");
    // R1WALKMAT2 intentionally recesses the same 10 mm joint more shallowly
    // (0.028 rather than the old printed 0.045) so the seam remains physical
    // without becoming a blue pinstripe; keep pinning the exact revised owner
    // constant rather than merely requiring any nonzero joint response.
    expect(materialsSource).toContain("uvaCurvedJointCoverage * 0.028");
  });
});
