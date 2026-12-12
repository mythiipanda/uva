import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import worldJson from "../public/data/world.json" with { type: "json" };
import type { WorldBuilding, WorldSnapshot } from "../src/types/world";
import { createFrontageIndex } from "../src/game/world/frontage";
import { ensureCCW, simplifyRing } from "../src/game/world/geo";
import { resolveBuildingHeight } from "../src/game/world/massing";
import {
  planSelectiveDepthFacade,
  pushSelectiveDepthOpening,
  type SelectiveDepthOpeningMetadata,
  type SelectiveDepthPlan,
} from "../src/game/world/architecture-details";
import { colorRGB, createSink, weldSink, type GeometrySink } from "../src/game/render/merge";

const world = worldJson as unknown as WorldSnapshot;
const frontage = createFrontageIndex(world);
const TARGET_ID = "w44528648";
const REVEAL_TRIANGLES = 8;
const REVEAL_SCALAR_COUNT = REVEAL_TRIANGLES * 9;

// Golden geometry/resource hashes measured from the exact base commit
// b4ae523e08c24a929d62a76be510c91edcd8425d with the same target opening and
// emitter inputs, then intentionally updated only for the R3 Hotels E/F pilot:
// the first punched opening is now the exact census-registered bay-zero sash
// rather than the former +160 mm unreconciled exemplar. Entrance hashes remain
// unchanged as an emitter-stability control.
const GOLDEN = {
  punched: {
    revealPositions: "b2702e34ae7e190d7803b73527b18df63bd072bd09a3102a939b0bf6cdd6e4e3",
    revealNormals: "a54d61073d570d3990fb6a4a2b295ed735c80e3ae15d94cf427af0fb591454d2",
    flatRevealColors: "5a452a6f602e31ae736b7235b0c939e769576c995395a92200757797b18244b5",
    fullPositions: "13ae4f2f6d8b52c91618ebc586e475f727b3a3ce3277604cafc151003f29651b",
    fullNormals: "f25fd6e496548fc8fc317495165614610117025a21feb0529a0b53ce37465aa7",
    solidTailColors: "f2a563ca4dda096a94ab5792e9ae1ea1b066924debbcc5768257d282612d7ab7",
    glazingColors: "63c797af9f4de720105fc34723f44f2786bee9c090f5dbb3c832999d8988f0f9",
  },
  entrance: {
    revealPositions: "8d9d2f2ee50bc1ab91aa4c3bb46bee1aaab09070711827de0b9c95f0283c7d3b",
    revealNormals: "a54d61073d570d3990fb6a4a2b295ed735c80e3ae15d94cf427af0fb591454d2",
    flatRevealColors: "abe0e00ed016837456e9ec76ebc4558a4246ba7db695ca6d02a7e7b8c2cdaba8",
    fullPositions: "e6452771532bdb1af1d5a9a3a336d40d551d4038776d6e92ccc3deef570a218e",
    fullNormals: "f25fd6e496548fc8fc317495165614610117025a21feb0529a0b53ce37465aa7",
    solidTailColors: "6d95a534996e1d2b7ff78380ec4ebc28af15798d78b9d3e39b99cdd882cc9804",
    glazingColors: "d57808cabf4bf5c879472fd0f78794fcabebb460575b5f1eef5b385bf84334a9",
  },
} as const;

function hashRounded(values: readonly number[]): string {
  return createHash("sha256").update(JSON.stringify(values.map((value) => Number(value.toFixed(9))))).digest("hex");
}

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

function targetPlan(): SelectiveDepthPlan {
  const building = world.buildings.find((candidate) => candidate.id === TARGET_ID);
  if (!building) throw new Error(`missing ${TARGET_ID}`);
  const ring = productionSimpleRing(building);
  const height = resolveBuildingHeight(building);
  const edgeIndex = frontage.chooseEdgeIndex(ring);
  if (edgeIndex === undefined) throw new Error(`missing front edge for ${TARGET_ID}`);
  const plan = planSelectiveDepthFacade({ ...building, height }, ring, height, edgeIndex);
  if (!plan) throw new Error(`selective depth did not activate for ${TARGET_ID}`);
  return plan;
}

function edgeFromPlan(plan: SelectiveDepthPlan) {
  const [[ax, az], [bx, bz]] = plan.edgeEndpoints;
  const dx = bx - ax;
  const dz = bz - az;
  const length = Math.hypot(dx, dz);
  const ux = dx / length;
  const uz = dz / length;
  return {
    index: plan.edgeIndex,
    ax,
    az,
    bx,
    bz,
    mx: (ax + bx) / 2,
    mz: (az + bz) / 2,
    ux,
    uz,
    nx: uz,
    nz: -ux,
    length,
  };
}

function emitTargetOpening(kind: "punched" | "entrance") {
  const plan = targetPlan();
  const opening = plan.openings.find((candidate) => candidate.kind === kind);
  if (!opening) throw new Error(`missing ${kind} opening`);
  const edge = edgeFromPlan(plan);
  const solid = createSink();
  const glazing = createSink();
  pushSelectiveDepthOpening(solid, glazing, edge, opening, 0xffffff);
  return { plan, opening, edge, solid, glazing };
}

interface RevealQuadSummary {
  innerMean: number;
  outerMean: number;
  separationRatio: number;
  sameDepthSpread: number;
  hueSpread: number;
}

function summarizeRevealQuad(
  solid: GeometrySink,
  opening: SelectiveDepthOpeningMetadata,
  edge: ReturnType<typeof edgeFromPlan>,
  quadIndex: number,
): RevealQuadSummary {
  const innerRed: number[] = [];
  const outerRed: number[] = [];
  const greenHueSignatures: number[] = [];
  const blueHueSignatures: number[] = [];
  for (let vertex = 0; vertex < 6; vertex += 1) {
    const scalar = quadIndex * 18 + vertex * 3;
    const x = solid.positions[scalar]!;
    const z = solid.positions[scalar + 2]!;
    const outward = (x - edge.mx) * edge.nx + (z - edge.mz) * edge.nz;
    const red = solid.colors[scalar]!;
    const green = solid.colors[scalar + 1]!;
    const blue = solid.colors[scalar + 2]!;
    greenHueSignatures.push(green / red);
    blueHueSignatures.push(blue / red);
    const innerDistance = Math.abs(outward - opening.glassPlaneMeters);
    const outerDistance = Math.abs(outward - opening.exteriorFinishPlaneMeters);
    expect(Math.min(innerDistance, outerDistance)).toBeLessThan(0.000001);
    (innerDistance < outerDistance ? innerRed : outerRed).push(red);
  }
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length;
  const spread = (values: number[]) => Math.max(...values) - Math.min(...values);
  const innerMean = mean(innerRed);
  const outerMean = mean(outerRed);
  return {
    innerMean,
    outerMean,
    separationRatio: outerMean / innerMean,
    sameDepthSpread: Math.max(spread(innerRed), spread(outerRed)),
    hueSpread: Math.max(spread(greenHueSignatures), spread(blueHueSignatures)),
  };
}

describe("selective-depth facade reveal gradients", () => {
  it("locks exact census-registered punched and unchanged entrance emitter geometry", () => {
    for (const kind of ["punched", "entrance"] as const) {
      const { solid, glazing } = emitTargetOpening(kind);
      const golden = GOLDEN[kind];
      expect(solid.triangleCount).toBe(14);
      expect(glazing.triangleCount).toBe(2);
      expect(hashRounded(solid.positions.slice(0, REVEAL_SCALAR_COUNT))).toBe(golden.revealPositions);
      expect(hashRounded(solid.normals.slice(0, REVEAL_SCALAR_COUNT))).toBe(golden.revealNormals);
      expect(hashRounded(solid.positions)).toBe(golden.fullPositions);
      expect(hashRounded(solid.normals)).toBe(golden.fullNormals);
      expect(hashRounded(solid.colors.slice(0, REVEAL_SCALAR_COUNT))).not.toBe(golden.flatRevealColors);
      expect(hashRounded(solid.colors.slice(REVEAL_SCALAR_COUNT))).toBe(golden.solidTailColors);
      expect(hashRounded(glazing.colors)).toBe(golden.glazingColors);
      // Welding includes vertex color identity. Matching endpoint colors keep
      // the same four unique vertices per reveal quad, so the production
      // indexed vertex/index counts are unchanged rather than merely similar.
      expect(weldSink(solid).uniqueCount).toBe(28);
      expect(weldSink(solid).indices.length).toBe(42);
    }
  });

  it("creates restrained legibility-lifted inner-darkening gradients only across the four reveal quads", () => {
    const { solid, opening, edge } = emitTargetOpening("punched");
    const [revealRed] = colorRGB(0x20282c);
    const orientation = [1, 0.94, 0.82, 0.9];
    const summaries = orientation.map((_, quadIndex) => summarizeRevealQuad(solid, opening, edge, quadIndex));

    for (const [quadIndex, summary] of summaries.entries()) {
      expect(summary.innerMean).toBeLessThan(summary.outerMean);
      expect(summary.separationRatio).toBeGreaterThan(1.08);
      expect(summary.separationRatio).toBeLessThan(1.22);
      expect(summary.sameDepthSpread).toBeLessThan(1e-9);
      expect(summary.hueSpread).toBeLessThan(1e-8);
      // The legacy flat response is so dark that even a physically plausible
      // inner/outer ratio quantizes away on shaded masonry. The contract is
      // therefore not mean preservation: lift the reveal response by the
      // restrained factor used in production while keeping the two endpoints
      // symmetrically distributed around that local reveal-only mean. Visual
      // proof must still show dark recesses rather than pale painted bands.
      const expectedLiftedMean = revealRed * 0.78 * 2 * orientation[quadIndex]!;
      expect(Math.abs((summary.innerMean + summary.outerMean) / 2 - expectedLiftedMean)).toBeLessThan(1e-7);
      expect(summary.innerMean).toBeGreaterThan(expectedLiftedMean * 0.86);
      expect(summary.outerMean).toBeLessThan(expectedLiftedMean * 1.14);
    }

    // Head and side jambs carry the stronger occlusion cue; the sky-facing
    // sill remains present but shallower, avoiding a painted rectangular ring.
    expect(summaries[2]!.separationRatio).toBeGreaterThan(summaries[0]!.separationRatio);
    expect(summaries[0]!.separationRatio).toBeGreaterThan(summaries[3]!.separationRatio);
    expect(summaries[2]!.innerMean).toBeLessThan(summaries[3]!.innerMean);
  });

  it("preserves the entrance/storefront depth hierarchy while keeping deeper entrances bounded", () => {
    const punched = emitTargetOpening("punched");
    const entrance = emitTargetOpening("entrance");
    const punchedJamb = summarizeRevealQuad(punched.solid, punched.opening, punched.edge, 0);
    const entranceJamb = summarizeRevealQuad(entrance.solid, entrance.opening, entrance.edge, 0);
    const entranceHead = summarizeRevealQuad(entrance.solid, entrance.opening, entrance.edge, 2);

    expect(entrance.opening.signedRevealDepthMeters).toBeGreaterThan(punched.opening.signedRevealDepthMeters);
    expect(entranceJamb.separationRatio).toBeGreaterThan(punchedJamb.separationRatio);
    expect(entranceJamb.separationRatio).toBeLessThan(1.24);
    expect(entranceHead.separationRatio).toBeLessThan(1.27);
    expect(entranceJamb.sameDepthSpread).toBeLessThan(1e-9);
    expect(entranceJamb.hueSpread).toBeLessThan(1e-8);
  });
});
