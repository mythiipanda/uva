import { readFileSync } from "node:fs";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import type { WorldSnapshot } from "../src/types/world";
import {
  ASH_BARK_GREEN_PILOT_TREE_IDS,
  ASH_BARK_METADATA_GREEN_BASE,
  ASH_BARK_METADATA_VARIANT_COUNT,
  ASH_BARK_METADATA_WHITE_BASE,
  ASH_BARK_PARAMETERS,
  ASH_BARK_PILOT_TREE_IDS,
  ASH_BARK_WHITE_PILOT_TREE_IDS,
  ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS,
  ashBarkHeight01,
  buildVegetation,
  planTreeRender,
} from "../src/game/world/vegetation";
import { treePlacement } from "../src/game/world/tree-evidence";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8")) as WorldSnapshot;

function instancedMeshes(group: THREE.Group, prefix: string): THREE.InstancedMesh[] {
  const meshes: THREE.InstancedMesh[] = [];
  group.traverse((object) => {
    if (object instanceof THREE.InstancedMesh && object.name.startsWith(prefix)) meshes.push(object);
  });
  return meshes;
}

function spectralPeak(values: number[], lengthMeters: number, minFrequency: number, maxFrequency: number): { spacingMeters: number; magnitude: number } {
  let best = { spacingMeters: 0, magnitude: 0 };
  for (let frequency = minFrequency; frequency <= maxFrequency; frequency += 0.2) {
    let real = 0;
    let imaginary = 0;
    for (let index = 0; index < values.length; index += 1) {
      const x = (index / values.length) * lengthMeters;
      real += values[index]! * Math.cos(-Math.PI * 2 * frequency * x);
      imaginary += values[index]! * Math.sin(-Math.PI * 2 * frequency * x);
    }
    const magnitude = Math.hypot(real, imaginary) / values.length;
    if (magnitude > best.magnitude) best = { spacingMeters: 1 / frequency, magnitude };
  }
  return best;
}

describe("measured exact-species ash bark pilot", () => {
  it("locks the approved seven-tree species cohort and measured section-8 parameter envelopes", () => {
    expect(ASH_BARK_GREEN_PILOT_TREE_IDS).toEqual(["n3465657226", "n3465656973"]);
    expect(ASH_BARK_WHITE_PILOT_TREE_IDS).toEqual(["n3465657225", "n3465657211", "n3465657195", "n3465656987", "n3465656980"]);
    expect(ASH_BARK_PILOT_TREE_IDS).toHaveLength(7);
    expect(new Set(ASH_BARK_PILOT_TREE_IDS).size).toBe(7);

    expect(ASH_BARK_PARAMETERS.green.fineSpacingMeters).toBeGreaterThanOrEqual(0.014);
    expect(ASH_BARK_PARAMETERS.green.fineSpacingMeters).toBeLessThanOrEqual(0.027);
    expect(ASH_BARK_PARAMETERS.green.coarseSpacingMeters).toBeGreaterThanOrEqual(0.041);
    expect(ASH_BARK_PARAMETERS.green.coarseSpacingMeters).toBeLessThanOrEqual(0.052);
    expect(ASH_BARK_PARAMETERS.green.crestWidthMeters).toBeGreaterThanOrEqual(0.016);
    expect(ASH_BARK_PARAMETERS.green.crestWidthMeters).toBeLessThanOrEqual(0.039);
    expect(ASH_BARK_PARAMETERS.green.apertureWidthMeters).toBeGreaterThanOrEqual(0.005);
    expect(ASH_BARK_PARAMETERS.green.apertureWidthMeters).toBeLessThanOrEqual(0.013);
    expect(ASH_BARK_PARAMETERS.green.verticalPitchMeters).toBeGreaterThanOrEqual(0.1);
    expect(ASH_BARK_PARAMETERS.green.verticalPitchMeters).toBeLessThanOrEqual(0.16);

    expect(ASH_BARK_PARAMETERS.white.fineSpacingMeters).toBeGreaterThanOrEqual(0.019);
    expect(ASH_BARK_PARAMETERS.white.fineSpacingMeters).toBeLessThanOrEqual(0.041);
    expect(ASH_BARK_PARAMETERS.white.coarseSpacingMeters).toBeGreaterThanOrEqual(0.031);
    expect(ASH_BARK_PARAMETERS.white.coarseSpacingMeters).toBeLessThanOrEqual(0.045);
    expect(ASH_BARK_PARAMETERS.white.crestWidthMeters).toBeGreaterThanOrEqual(0.011);
    expect(ASH_BARK_PARAMETERS.white.crestWidthMeters).toBeLessThanOrEqual(0.022);
    expect(ASH_BARK_PARAMETERS.white.apertureWidthMeters).toBeGreaterThanOrEqual(0.002);
    expect(ASH_BARK_PARAMETERS.white.apertureWidthMeters).toBeLessThanOrEqual(0.005);
    expect(ASH_BARK_PARAMETERS.white.verticalPitchMeters).toBeGreaterThan(ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS[0]);
    expect(ASH_BARK_PARAMETERS.white.verticalPitchMeters).toBeLessThan(ASH_BARK_WHITE_VERTICAL_PITCH_SENSITIVITY_METERS[1]);
    for (const params of Object.values(ASH_BARK_PARAMETERS)) {
      expect(params.reliefDepthMeters).toBeGreaterThanOrEqual(0.004);
      expect(params.reliefDepthMeters).toBeLessThanOrEqual(0.02);
    }
  });

  it("emits exact negative-red trunk metadata only for the seven approved ash instances", () => {
    const vegetation = buildVegetation(world);
    const targets = ASH_BARK_PILOT_TREE_IDS.map((id) => {
      const tree = world.points.find((point) => point.id === id && point.kind === "tree");
      expect(tree).toBeTruthy();
      const plan = planTreeRender(tree!, 0, treePlacement(tree!));
      return { id, x: plan.x, z: plan.z, species: ASH_BARK_GREEN_PILOT_TREE_IDS.includes(id as never) ? "green" : "white" };
    });
    const found = new Map<string, { species: string; widthScale: number; heightScale: number; distance: number }>();
    let negativeMetadataInstances = 0;
    let positiveInstances = 0;
    for (const mesh of instancedMeshes(vegetation.group, "tree-trunks-")) {
      const colors = mesh.instanceColor?.array as Float32Array | undefined;
      expect(colors).toBeTruthy();
      const matrices = mesh.instanceMatrix.array as Float32Array;
      for (let index = 0; index < mesh.count; index += 1) {
        const red = colors![index * 3]!;
        if (red >= 0) {
          positiveInstances += 1;
          continue;
        }
        negativeMetadataInstances += 1;
        const key = Math.floor(-red + 0.5);
        const species = key >= ASH_BARK_METADATA_GREEN_BASE && key < ASH_BARK_METADATA_WHITE_BASE
          ? "green"
          : key >= ASH_BARK_METADATA_WHITE_BASE && key < ASH_BARK_METADATA_WHITE_BASE + ASH_BARK_METADATA_VARIANT_COUNT
            ? "white"
            : "invalid";
        expect(species).not.toBe("invalid");
        const x = matrices[index * 16 + 12]!;
        const z = matrices[index * 16 + 14]!;
        let best: (typeof targets)[number] | null = null;
        let bestDistance = Infinity;
        for (const target of targets) {
          const distance = Math.hypot(target.x - x, target.z - z);
          if (distance < bestDistance) {
            bestDistance = distance;
            best = target;
          }
        }
        expect(best).toBeTruthy();
        expect(bestDistance).toBeLessThan(0.001);
        expect(species).toBe(best!.species);
        expect(found.has(best!.id)).toBe(false);
        found.set(best!.id, { species, widthScale: colors![index * 3 + 1]!, heightScale: colors![index * 3 + 2]!, distance: bestDistance });
      }
    }
    expect(negativeMetadataInstances).toBe(7);
    expect(positiveInstances).toBeGreaterThan(negativeMetadataInstances);
    expect([...found.keys()].sort()).toEqual([...ASH_BARK_PILOT_TREE_IDS].sort());
    for (const row of found.values()) {
      expect(row.widthScale).toBeGreaterThan(0.7);
      expect(row.widthScale).toBeLessThan(1.9);
      expect(row.heightScale).toBeGreaterThan(0.9);
      expect(row.heightScale).toBeLessThan(2.3);
    }
    // Branch scaffold and winter wood instance colors remain ordinary positive
    // albedo; the metadata path is trunk-only and cannot leak into winter LOD.
    for (const mesh of [
      ...instancedMeshes(vegetation.group, "tree-branch-scaffolds-"),
      ...instancedMeshes(vegetation.group, "tree-winter-"),
    ]) {
      const colors = mesh.instanceColor?.array as Float32Array | undefined;
      if (!colors) continue;
      for (let index = 0; index < mesh.count; index += 1) expect(colors[index * 3]!).toBeGreaterThanOrEqual(0);
    }
    vegetation.dispose();
  });

  it("keeps the procedural heightfield physical, bounded, multi-scale, and non-repeating", () => {
    for (const species of ["green", "white"] as const) {
      const params = ASH_BARK_PARAMETERS[species];
      const a = ashBarkHeight01(species, 0.13, 0.72, 0.31);
      const b = ashBarkHeight01(species, 0.131, 0.72, 0.31);
      const c = ashBarkHeight01(species, 0.13, 0.73, 0.31);
      const d = ashBarkHeight01(species, 0.13, 0.72, 0.67);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
      expect(Math.abs(a - b) + Math.abs(a - c)).toBeGreaterThan(0.00001);
      expect(a).not.toBe(d);
      const referenceRadius = species === "green" ? 0.5 : 0.42;
      const seamY = 0.8;
      const seamA = ashBarkHeight01(species, -Math.PI * referenceRadius, seamY, 0.31, referenceRadius);
      const seamB = ashBarkHeight01(species, Math.PI * referenceRadius, seamY, 0.31, referenceRadius);
      expect(Math.abs(seamA - seamB)).toBeLessThan(0.000001);
      let min = 1;
      let max = 0;
      const profile: number[] = [];
      for (let step = 0; step <= 2400; step += 1) {
        const s = (step / 2400) * 0.72;
        const value = ashBarkHeight01(species, s, 0.8, 0.31);
        profile.push(value);
        min = Math.min(min, value);
        max = Math.max(max, value);
      }
      expect(max - min).toBeGreaterThan(0.72);
      expect((max - min) * params.reliefDepthMeters).toBeLessThanOrEqual(0.02);
      expect((max - min) * params.reliefDepthMeters).toBeGreaterThanOrEqual(0.004);

      // Prove the exact integer angular frequencies used for seam continuity
      // still round to measured physical spacing at this representative trunk
      // radius; the artifact covers all seven exact pilot width scales.
      const circumference = Math.PI * 2 * referenceRadius;
      const fineFrequency = Math.max(8, Math.round(circumference / params.fineSpacingMeters));
      const coarseFrequency = Math.max(3, Math.round(circumference / params.coarseSpacingMeters));
      const integerFineSpacing = circumference / fineFrequency;
      const integerCoarseSpacing = circumference / coarseFrequency;
      const fineEnvelope: [number, number] = species === "green" ? [0.014, 0.027] : [0.019, 0.041];
      const coarseEnvelope: [number, number] = species === "green" ? [0.041, 0.052] : [0.031, 0.045];
      expect(integerFineSpacing).toBeGreaterThanOrEqual(fineEnvelope[0]);
      expect(integerFineSpacing).toBeLessThanOrEqual(fineEnvelope[1]);
      expect(integerCoarseSpacing).toBeGreaterThanOrEqual(coarseEnvelope[0]);
      expect(integerCoarseSpacing).toBeLessThanOrEqual(coarseEnvelope[1]);

      // Spectral separation is the meaningful multi-scale assertion. Counting
      // raw local maxima is not: branching/merging deliberately creates split
      // secondary crests, so a naive crest count confuses successful branching
      // with missing periodic structure.
      const finePeak = spectralPeak(profile, 0.72, 1 / fineEnvelope[1], 1 / fineEnvelope[0]);
      const coarsePeak = spectralPeak(profile, 0.72, 1 / coarseEnvelope[1], 1 / coarseEnvelope[0]);
      expect(finePeak.spacingMeters).toBeGreaterThanOrEqual(fineEnvelope[0]);
      expect(finePeak.spacingMeters).toBeLessThanOrEqual(fineEnvelope[1]);
      expect(coarsePeak.spacingMeters).toBeGreaterThanOrEqual(coarseEnvelope[0]);
      expect(coarsePeak.spacingMeters).toBeLessThanOrEqual(coarseEnvelope[1]);
      expect(finePeak.magnitude).toBeGreaterThan(0.01);
      expect(coarsePeak.magnitude).toBeGreaterThan(0.01);
    }
  });

  it("compiles the measured response only into the existing trunk material path", () => {
    const vegetation = buildVegetation(world);
    const trunk = instancedMeshes(vegetation.group, "tree-trunks-")[0]!;
    const material = trunk.material as THREE.MeshLambertMaterial;
    // Exercise the production-composed Lambert shader, not a toy stock-include
    // fixture: stylized lighting owns the first replacement layer, bark detail
    // wraps it second, and trunk close fade wraps that third.
    const shader = {
      uniforms: {} as Record<string, unknown>,
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    (material.onBeforeCompile as unknown as (target: typeof shader, renderer: null) => void)(shader, null);
    expect(shader.vertexShader).toContain("vUvaTrunkInstanceColor = instanceColor");
    expect(shader.fragmentShader).toContain("uvaAshHeight01");
    expect(shader.fragmentShader).toContain("Physical cylindrical coordinates in metres");
    expect(shader.fragmentShader).toContain("floor(-vUvaTrunkInstanceColor.r + 0.5)");
    expect(shader.fragmentShader).toContain("uvaAshBarkHeightMeters");
    expect(shader.fragmentShader).toContain("uvaPerturbNormalArb");
    expect(shader.fragmentShader).toContain("uvaBarkLongWave");
    expect(shader.fragmentShader.indexOf("if (uvaAshSpecies > 0.5)")).toBeLessThan(shader.fragmentShader.indexOf("float uvaBarkLongWave"));
    const ashDecodeIndex = shader.fragmentShader.indexOf("floor(-vUvaTrunkInstanceColor.r + 0.5)");
    const sanitizeIndex = shader.fragmentShader.indexOf("if (vUvaTrunkInstanceColor.r < -0.5) uvaInputColor = vec3(0.24, 0.17, 0.11);");
    const inputIndex = shader.fragmentShader.indexOf("vec3 uvaInputColor = vColor.rgb;");
    expect(ashDecodeIndex).toBeGreaterThanOrEqual(0);
    expect(inputIndex).toBeGreaterThanOrEqual(0);
    expect(sanitizeIndex).toBeGreaterThan(inputIndex);
    // Exact negative ash metadata is neutralized before every negative-red
    // monolithic facade/paver classifier in the composed trunk shader. This is
    // trunk-local sanitization, not broad positive-color ownership.
    const facadeCascadeIndex = shader.fragmentShader.indexOf("if (uvaInputColor.r < -10000.0");
    if (facadeCascadeIndex >= 0) expect(facadeCascadeIndex).toBeGreaterThan(sanitizeIndex);
    else expect(shader.fragmentShader).not.toContain("uvaFacadeLane");
    expect(shader.fragmentShader).not.toContain("texture2D(uvaAsh");
    expect(shader.fragmentShader).not.toContain("texture(uvaAsh");
    expect(material.customProgramCacheKey()).toContain("measured-ash");
    vegetation.dispose();
  });
});
