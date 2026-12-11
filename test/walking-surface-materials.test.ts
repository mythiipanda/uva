import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { CENTRAL_UNIT_PAVER_FIELD_KEY, CENTRAL_UNIT_PAVER_MORTAR_KEY } from "../src/game/materials/palette";
import { createSink } from "../src/game/render/merge";
import {
  CENTRAL_PAVER_JOINT_Y,
  CENTRAL_PAVER_TRANSVERSE_JOINT_WIDTH,
  CENTRAL_PAVER_TRANSVERSE_JOINT_Y,
  MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS,
  PAVER_SURFACE,
  isMeasuredCentralUnitPaverTarget,
  pathSurfaceColor,
  pathSurfaceJointSpec,
} from "../src/game/world/hardscape";
import {
  brickPaverLatticeForWidth,
  encodeCentralUnitPaverMetadataRed,
  pushFlatRibbonTo,
} from "../src/game/world/ribbons";
import type { WorldLine, WorldLineFeature, WorldLineSurface } from "../src/types/world";

const materialsSource = readFileSync("src/game/render/materials.ts", "utf8");
const ribbonsSource = readFileSync("src/game/world/ribbons.ts", "utf8");
const hardscapeSource = readFileSync("src/game/world/hardscape.ts", "utf8");
const proofSource = readFileSync("scripts/proof-walking-surface-materials.mjs", "utf8");

function line(id: string, feature: WorldLineFeature = "footway", surface: WorldLineSurface | undefined = "paving-stones"): WorldLine {
  return {
    id,
    kind: "path",
    width: 2,
    points: [
      [0, 0],
      [32, 0],
    ],
    circulation: surface === undefined ? { feature } : { feature, surface },
  };
}

function linearDistance(a: number, b: number): number {
  const ca = new THREE.Color(a);
  const cb = new THREE.Color(b);
  return Math.hypot(ca.r - cb.r, ca.g - cb.g, ca.b - cb.b);
}

describe("walking-scale hardscape material finish mechanism", () => {
  it("uses finite jittered aggregate grains instead of continuous diamond-lattice noise for walking surfaces", () => {
    expect(materialsSource).toContain("float uvaAggregateSpeckle(vec2 worldUv, float cellsPerMeter");
    expect(materialsSource).toContain("vec2 jitter = (uvaHash22(cell + salt) - 0.5) * 0.52");
    expect(materialsSource).toContain("float uvaAggregateFineFade");
    expect(materialsSource).toContain("float uvaAggregateMediumFade");
    expect(materialsSource).toContain("float uvaAggregateCoarseFade");
    expect(materialsSource).toContain("float uvaWalkingGrain");
    expect(materialsSource).toContain("uvaAggregateSpeckle(uvaDetailUv, 49.0");
    expect(materialsSource).toContain("uvaAggregateSpeckle(uvaDetailUv, 23.0");
    expect(materialsSource).toContain("uvaAggregateSpeckle(uvaDetailUv, 9.5");
  });

  it("keeps hardscape grain amplitude restrained and asphalt/paver responses inside the shared material pathway", () => {
    expect(materialsSource).toContain("uvaHardscapeAggregate * uvaHardscapeUpFacing * 0.2");
    expect(materialsSource).toContain("uvaAsphaltGrain * 0.24");
    expect(materialsSource).toContain("uvaWalkingGrain * 0.105");
    expect(materialsSource).not.toContain("uvaHardscapeAggregate * uvaHardscapeUpFacing * 0.42");
    expect(materialsSource).not.toContain("uvaAsphaltGrain * 0.13");
    expect(materialsSource).toContain("uva-stylized-lambert-v15-");
  });

  it("suppresses contour-like turf blotch amplitude while preserving finite fiber detail", () => {
    expect(materialsSource).toContain("turfCompressionOffLawn");
    expect(materialsSource).toContain("turfCompressionLawn");
    expect(materialsSource).toContain("uvaVegetationMask * uvaGroundFacing");
    expect(materialsSource).toContain("smoothstep(0.12, 0.32, uvaMacroCentered + uvaMiddleCentered * 0.28)");
    expect(materialsSource).toContain("uvaDryPatch * mix(0.18, 0.055, uvaLawnMask)");
    expect(materialsSource).toContain("uvaTurfCellJitter");
    expect(materialsSource).toContain("uvaTurfFiberCentered");
  });
});

describe("central walking-surface unit-paver ownership", () => {
  it("routes only the conservative rhythmic measured central inventory to the target keys", () => {
    expect(MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS).toHaveLength(16);
    for (const id of ["w267801639", "w267801642", "w267801636", "w1204081216", "w338430109"]) {
      expect(MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS).toContain(id);
      expect(isMeasuredCentralUnitPaverTarget(line(id, "footway", id === "w338430109" ? "brick" : "paving-stones"))).toBe(true);
    }
    for (const id of ["w1027221130", "w267801594", "w267801599", "w19779353", "w879956819", "w1203805727", "w247330765"]) {
      expect(MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS).not.toContain(id);
      expect(isMeasuredCentralUnitPaverTarget(line(id))).toBe(false);
    }
    expect(pathSurfaceColor(line("w267801639"))).toBe(CENTRAL_UNIT_PAVER_FIELD_KEY);
    expect(pathSurfaceJointSpec(line("w267801639"))?.hex).toBe(CENTRAL_UNIT_PAVER_MORTAR_KEY);
    expect(pathSurfaceColor(line("generic-paver-proof"))).toBe(PAVER_SURFACE);
    expect(pathSurfaceJointSpec(line("generic-paver-proof"))?.hex).toBe(0x583f38);
  });

  it("keeps positive semantic keys separated from legacy replacement paving colors", () => {
    expect(linearDistance(CENTRAL_UNIT_PAVER_FIELD_KEY, PAVER_SURFACE)).toBeGreaterThan(0.012);
    expect(linearDistance(CENTRAL_UNIT_PAVER_MORTAR_KEY, 0x583f38)).toBeGreaterThan(0.012);
  });

  it("encodes constant negative-red metadata plus affine physical chainage/lateral coordinates", () => {
    const lattice = brickPaverLatticeForWidth(2);
    expect(lattice).not.toBeNull();
    expect(lattice?.rowCount).toBe(5);
    expect(lattice?.rowWidth).toBeCloseTo(0.3216, 5);
    expect(lattice?.brickLength).toBeCloseTo(0.6432, 5);
    const red = encodeCentralUnitPaverMetadataRed(lattice!);
    expect(red).toBe(-100640);
    expect(Math.abs(red!)).toBeGreaterThan(8192);

    const sink = createSink();
    pushFlatRibbonTo(
      [
        [0, 0],
        [4, 0],
        [8, 2],
      ],
      2,
      0.078,
      CENTRAL_UNIT_PAVER_FIELD_KEY,
      () => sink,
      91,
      1,
    );
    expect(sink.colors.length).toBeGreaterThan(0);
    const reds = sink.colors.filter((_, index) => index % 3 === 0);
    const greens = sink.colors.filter((_, index) => index % 3 === 1);
    const blues = sink.colors.filter((_, index) => index % 3 === 2);
    expect(new Set(reds).size).toBe(1);
    expect(reds[0]).toBe(red);
    expect(Math.min(...greens)).toBe(0);
    expect(Math.max(...greens)).toBeCloseTo(4 + Math.hypot(4, 2), 6);
    expect(Math.min(...blues)).toBeCloseTo(-1 + lattice!.fieldHalf, 6);
    expect(Math.max(...blues)).toBeCloseTo(1 + lattice!.fieldHalf, 6);
    expect(ribbonsSource).toContain("No continuous vertex tint is applied to these vertices");
  });

  it("narrows and flushes only the exact target joint family without changing ribbon counts", () => {
    expect(CENTRAL_PAVER_JOINT_Y - 0.078).toBeCloseTo(0.003, 6);
    expect(CENTRAL_PAVER_TRANSVERSE_JOINT_Y - 0.078).toBeCloseTo(0.0038, 6);
    expect(CENTRAL_PAVER_TRANSVERSE_JOINT_WIDTH).toBeCloseTo(0.012, 6);
    expect(hardscapeSource).toContain("spec.hex === CENTRAL_UNIT_PAVER_MORTAR_KEY");
    expect(hardscapeSource).toContain("targetCentral ? CENTRAL_PAVER_TRANSVERSE_JOINT_WIDTH : spec.depth");
    expect(hardscapeSource).toContain("targetCentral ? CENTRAL_PAVER_JOINT_Y : PAVER_JOINT_Y");
  });

  it("decodes integer path-local cell ownership and excludes broad continuous noise from the target response", () => {
    expect(materialsSource).toContain("uvaInputColor.r < -10000.0");
    expect(materialsSource).toContain("uvaCentralPaverPath = uvaInputColor.gb");
    expect(materialsSource).toContain("uvaCentralPaverUnitIndex = floor");
    expect(materialsSource).toContain("uvaCentralPaverCell * 1.618034");
    expect(materialsSource).toContain("uvaClayMask *= 1.0 - uvaCentralPaverLane");
    expect(materialsSource).toContain("uvaSharedContinuousRelief");
    expect(materialsSource).toContain("1.0 - uvaCentralContinuousSuppress");
    expect(materialsSource).not.toContain("uvaPavementBinderCentered * 0.42");
    expect(materialsSource).toContain("vec3(0.132, 0.092, 0.064)");
    expect(materialsSource).toContain("not a second mortar lattice");
    expect(materialsSource).toContain("uvaCentralPaverPackedAtlas");
    expect(materialsSource).toContain("uvaCentralPaverAtlasActive");
    expect(materialsSource).toContain("mod(uvaCentralPaverUnitIndex * 5.0 + uvaCentralPaverRowIndex * 7.0, 16.0)");
    expect(materialsSource).toContain("vec2(0.018, 0.028) + uvaCentralPaverUnitLocal * vec2(0.964, 0.944)");
  });

  it("captures the required matched proof family with serialized Vulkan browser ownership", () => {
    for (const id of [
      "central-lawn-main-paver-field",
      "central-crosswalk-brick-pavers",
      "close-turf-path-edge",
      "south-lawn-chain-paver-field",
      "central-unit-paver-mineral-close",
      "central-unit-paver-glancing-mineral",
      "central-concrete-control-w223462140",
      "new-cabell-pale-concrete-control",
      "commerce-ruppel-replacement-control",
      "central-lawn-colonnade-paving",
      "west-main-asphalt-concrete-control",
      "canonical-pavilion-v-colonnade-composition",
    ]) {
      expect(proofSource).toContain(`\"${id}\"`);
    }
    expect(proofSource).toContain('LOCK_DIR = "/tmp/uva-browser-proof.lock"');
    expect(proofSource).toContain('HEAVY_LOCK_DIR = "/tmp/uva-heavy-validation.lock"');
    expect(proofSource).toContain('"--use-angle=vulkan"');
    expect(proofSource).toContain('"--enable-features=Vulkan"');
    expect(proofSource).toContain('"--ignore-gpu-blocklist"');
    expect(proofSource).toContain('"--enable-gpu"');
    expect(proofSource).toContain("UVA_PROOF_HIDE_LOCAL_AVATAR_QUERY_PARAM");
    expect(proofSource).toContain("UVA_PROOF_HIDE_NPCS_QUERY_PARAM");
    expect(proofSource).toContain("discoveredLandmarks: landmarkIds");
    expect(proofSource).toContain("--compare");
    expect(proofSource).toContain("canonicalPositionsSha256");
    expect(proofSource).toContain("canonicalNormalsSha256");
    expect(proofSource).toContain("indicesSha256");
    expect(proofSource).toContain("targetPass");
    expect(proofSource).toContain("controlsPass");
    expect(proofSource).toContain("rendererCostPass");
    expect(proofSource).toContain("geometryPass");
    expect(proofSource).toContain("framePass");
    expect(proofSource).toContain("r1path1-central-unit-paver-photo-v1");
    expect(proofSource).toContain("textures exactly +1 active central atlas");
    expect(proofSource).toContain("centralPaverAtlasStatusPass");
    expect(proofSource).toContain("variantCensusPass");
    expect(proofSource).toContain("atlasCorrelationPass");
    expect(proofSource).toContain("meanHighPassResidualRatio >= 1.12");
    expect(proofSource).toContain("ownershipTargetPass");
    expect(proofSource).toContain("frequencyTargetPass");
    expect(proofSource).toContain("maxPixelScaleLuminanceDeltaRms <= 0.004");
    expect(proofSource).toContain("minMesoToPixelLuminanceDeltaRmsRatio >= 1.05");
    expect(proofSource).toContain("meanFlatUnitShareRatio <= 0.55");
    expect(proofSource).toContain("rendererDeltaMax(\"textures\") === 1");
  });
});
