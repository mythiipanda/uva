import * as THREE from "three";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json";
import { createWorldMaterials } from "../src/game/render/materials";
import { buildLandmarks } from "../src/game/world/landmarks";
import {
  MCINTIRE_CHEEK_FRAGMENT_COUNT,
  MCINTIRE_CHEEK_STONE,
  MCINTIRE_STEP_RISER,
  MCINTIRE_STEP_NOSING_LIFT_METERS,
  MCINTIRE_STEP_RISER_HEIGHT_METERS,
  MCINTIRE_STEP_RISER_RUN_METERS,
  MCINTIRE_STEP_TREAD,
} from "../src/game/world/landmarks/mcintire";
import { createTerrainSampler } from "../src/game/world/terrain-sampler";
import type { WorldSnapshot } from "../src/types/world";

const world = worldJson as unknown as WorldSnapshot;

function buildMcIntire() {
  const materials = createWorldMaterials();
  const result = buildLandmarks(world, materials, createTerrainSampler(world.terrain));
  const landmark = result.group.getObjectByName("landmark-mcintire-amphitheatre") as THREE.Group;
  expect(landmark).toBeTruthy();
  return { materials, landmark };
}

function colorDistance(actual: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, index: number, hex: number): number {
  const expected = new THREE.Color(hex);
  return Math.max(
    Math.abs(actual.getX(index) - expected.r),
    Math.abs(actual.getY(index) - expected.g),
    Math.abs(actual.getZ(index) - expected.b),
  );
}

describe("McIntire curved stone step mechanism", () => {
  it("uses separated tread, sloped stone riser, nosing, and cheek-fragment geometry rather than grass stripe materials", () => {
    const { materials, landmark } = buildMcIntire();
    let treadVertices = 0;
    let riserVertices = 0;
    let upwardRiserVertices = 0;
    let cheekVertices = 0;
    let saturatedGreenVertices = 0;

    landmark.traverse((child) => {
      if (!(child instanceof THREE.Mesh)) return;
      const position = child.geometry.getAttribute("position");
      const normal = child.geometry.getAttribute("normal");
      const color = child.geometry.getAttribute("color");
      for (let index = 0; index < position.count; index += 1) {
        const treadDistance = colorDistance(color, index, MCINTIRE_STEP_TREAD);
        const riserDistance = colorDistance(color, index, MCINTIRE_STEP_RISER);
        const cheekDistance = colorDistance(color, index, MCINTIRE_CHEEK_STONE);
        if (treadDistance < 0.045 && treadDistance < riserDistance && normal.getY(index) > 0.7) treadVertices += 1;
        if (riserDistance < 0.045 && riserDistance < treadDistance) {
          riserVertices += 1;
          if (riserDistance < 0.03 && normal.getY(index) > 0.7) upwardRiserVertices += 1;
        }
        if (cheekDistance < 0.045) cheekVertices += 1;
        if (color.getY(index) > color.getX(index) * 1.08 && color.getY(index) > color.getZ(index) * 1.12) {
          saturatedGreenVertices += 1;
        }
      }
    });

    expect(treadVertices).toBeGreaterThan(500);
    expect(riserVertices).toBeGreaterThan(700);
    /* The riser is a shallow stone bevel rather than a backface-culled vertical
       decal; selective arrival faces split into continuous lower bevels and short
       non-coplanar stone noses without floating overlay strips. Weathered tinting
       makes exact color ownership ambiguous at segment edges, so the mechanical
       gate counts the strongly matching upward bevel/nosing vertices. */
    expect(upwardRiserVertices).toBeGreaterThan(400);
    expect(MCINTIRE_STEP_RISER_RUN_METERS).toBeGreaterThanOrEqual(0.08);
    expect(MCINTIRE_STEP_RISER_RUN_METERS).toBeLessThanOrEqual(0.2);
    expect(MCINTIRE_STEP_NOSING_LIFT_METERS).toBeGreaterThanOrEqual(0.006);
    expect(MCINTIRE_STEP_NOSING_LIFT_METERS).toBeLessThanOrEqual(0.02);
    const treadColor = new THREE.Color(MCINTIRE_STEP_TREAD);
    const riserColor = new THREE.Color(MCINTIRE_STEP_RISER);
    const colorSeparation = Math.hypot(
      treadColor.r - riserColor.r,
      treadColor.g - riserColor.g,
      treadColor.b - riserColor.b,
    );
    expect(colorSeparation).toBeGreaterThan(0.075);
    expect(cheekVertices).toBeGreaterThanOrEqual(MCINTIRE_CHEEK_FRAGMENT_COUNT * 4);
    expect(saturatedGreenVertices).toBe(0);
    /* These are seating terraces, not egress stair risers: each radial row is a
       deep occupiable stone platform, so a roughly foot-high seating riser is
       physically plausible. The exact height remains interpretive inference. */
    const bowl = landmark.userData.provenance.seatingBowl;
    const tierDepth = (bowl.outerRadiusMeters - bowl.innerRadiusMeters) / bowl.tierCount;
    expect(tierDepth).toBeGreaterThan(1.5);
    expect(MCINTIRE_STEP_RISER_HEIGHT_METERS).toBeGreaterThanOrEqual(0.24);
    expect(MCINTIRE_STEP_RISER_HEIGHT_METERS).toBeLessThanOrEqual(0.36);
    materials.dispose();
  });

  it("records honest evidence classification for measured and inferred bowl properties", () => {
    const { materials, landmark } = buildMcIntire();
    expect(landmark.userData.features).toMatchObject({
      continuousCurvedStoneStepBowl: true,
      alternatingGrassSeatingStripes: false,
      radialAccessAisles: 3,
      stoneCheekBalustradeFragments: MCINTIRE_CHEEK_FRAGMENT_COUNT,
      outerLawnBeyondBowl: true,
    });
    expect(landmark.userData.provenance.seatingBowl.construction).toContain("continuous curved weathered concrete/stone treads");
    expect(landmark.userData.provenance.seatingBowl.evidenceClassification).toContain("interpretive inference");
    expect(landmark.userData.evidenceSources).toContain("https://commons.wikimedia.org/wiki/File:University_of_Virginia_Amphitheater.jpg");
    materials.dispose();
  });
});
