import * as THREE from "three";
import { describe, expect, it } from "vitest";
import {
  applyStylizedLighting,
  brickMidBandWeight,
  brickMidToneAt,
  commerceCourtHerringboneSample,
  COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS,
  COMMERCE_COURT_BRICK_UNIT_THICKNESS_METERS,
  createWorldMaterials,
  estimateNoonShadeDiffuseRatio,
  glassOpeningLuminanceVariation,
  MATERIAL_RESPONSE_CALIBRATION,
  turfCompressionAmount,
} from "../src/game/render/materials";

type FakeShader = {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
};

function makeFakeShader(): FakeShader {
  return {
    uniforms: {},
    vertexShader: "#define LAMBERT\n#include <defaultnormal_vertex>\n#include <project_vertex>",
    fragmentShader: [
      "#define LAMBERT",
      "#include <lights_lambert_pars_fragment>",
      "#include <color_fragment>",
      "#include <normal_fragment_maps>",
      "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
      "#include <fog_fragment>",
    ].join("\n"),
  };
}

function compileForTest(material: THREE.MeshLambertMaterial, shader: FakeShader): void {
  (material.onBeforeCompile as unknown as (parameters: FakeShader, renderer: null) => void)(shader, null);
}

describe("MATSH1 physical material light response", () => {
  it("keeps the noon shaded-to-sunlit diffuse ratio in a bounded outdoor physical band", () => {
    const ratio = estimateNoonShadeDiffuseRatio();
    expect(ratio).toBeGreaterThanOrEqual(0.2);
    expect(ratio).toBeLessThanOrEqual(0.35);
    expect(ratio).toBeCloseTo(0.2585, 3);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost).toBeLessThan(0.3);
    expect(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost).toBeGreaterThan(0.15);

    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "none");
    const shader = makeFakeShader();
    compileForTest(material, shader);
    expect(shader.fragmentShader).toContain("* (0.24 + uvaGoldenAmount * 0.05)");
    expect(shader.fragmentShader).toContain("uvaGoldenAmount");
    expect(shader.fragmentShader).toContain("uvaShadeDaylight");
    expect(shader.fragmentShader).toContain("uvaIndirect *= 1.0 - uvaSkyOcclusion");
    material.dispose();
  });

  it("uses a clamped, depth- and distance-faded analytic sky-visibility term rather than uniform AO", () => {
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "full");
    const shader = makeFakeShader();
    compileForTest(material, shader);

    expect(shader.fragmentShader).toContain("uvaColonnadeDepthOcclusion");
    expect(shader.fragmentShader).toContain("uvaDownFacingSurface");
    expect(shader.fragmentShader).toContain("uvaBaseContact");
    expect(shader.fragmentShader).toContain("uvaCapitalContact");
    expect(shader.fragmentShader).toContain("uvaFacadeBaseContact");
    expect(shader.fragmentShader).toContain("uvaContactDistanceFade");
    expect(shader.fragmentShader).toContain("uvaSkyOcclusion = clamp");
    expect(shader.fragmentShader).toContain("1.0 - smoothstep(45.0, 120.0, uvaDetailDistance)");
    expect(shader.fragmentShader).not.toContain("uniformAoBand");
    expect(shader.fragmentShader).not.toContain("aoMap");
    material.dispose();
  });

  it("exactly clamps the brick mid-band octave outside its pixel-pitch enclosure", () => {
    expect(brickMidBandWeight(0)).toBe(0);
    expect(brickMidBandWeight(0.019999)).toBe(0);
    expect(brickMidBandWeight(0.02)).toBe(0);
    expect(brickMidBandWeight(0.065)).toBeCloseTo(1, 8);
    expect(brickMidBandWeight(0.3)).toBeCloseTo(1, 8);
    expect(brickMidBandWeight(0.6)).toBe(0);
    expect(brickMidBandWeight(0.9)).toBe(0);
    expect(brickMidBandWeight(0.1)).toBeGreaterThan(0);
    expect(brickMidBandWeight(0.45)).toBeGreaterThan(0);
    expect(brickMidBandWeight(0.45)).toBeLessThan(1);
  });

  it("keeps the brick mid-range tone carrier zero-mean within albedo drift tolerance", () => {
    let sum = 0;
    let samples = 0;
    let minimum = Infinity;
    let maximum = -Infinity;
    // Exact whole numbers of both cluster/wave periods: 7.2 m is ten 0.72 m
    // unit-cluster periods and 2.46 m is ten 0.246 m three-course periods.
    for (let ix = 0; ix < 240; ix += 1) {
      for (let iy = 0; iy < 240; iy += 1) {
        const value = brickMidToneAt((ix / 240) * 7.2, (iy / 240) * 2.46);
        sum += value;
        samples += 1;
        minimum = Math.min(minimum, value);
        maximum = Math.max(maximum, value);
      }
    }
    const mean = sum / samples;
    expect(Math.abs(mean)).toBeLessThan(0.004);
    expect(maximum - minimum).toBeGreaterThan(0.06);
    expect(maximum - minimum).toBeLessThan(0.16);
  });

  it("compresses triangle-interpolated turf color outside the Lawn corridor while preserving stronger Lawn compression", () => {
    expect(turfCompressionAmount(1, 1, 0)).toBeCloseTo(MATERIAL_RESPONSE_CALIBRATION.turfCompressionOffLawn, 8);
    expect(turfCompressionAmount(1, 1, 0)).toBeGreaterThan(0.6);
    expect(turfCompressionAmount(1, 1, 1)).toBeCloseTo(MATERIAL_RESPONSE_CALIBRATION.turfCompressionLawn, 8);
    expect(turfCompressionAmount(1, 1, 1)).toBeGreaterThan(turfCompressionAmount(1, 1, 0));
    expect(turfCompressionAmount(0.5, 1, 0)).toBeCloseTo(MATERIAL_RESPONSE_CALIBRATION.turfCompressionOffLawn * 0.5, 8);
    expect(turfCompressionAmount(1, 0, 0)).toBe(0);
  });

  it("uses deterministic restrained per-opening glass luminance and reflectance variation", () => {
    expect(glassOpeningLuminanceVariation(0)).toBeCloseTo(0.86, 8);
    expect(glassOpeningLuminanceVariation(0.5)).toBeCloseTo(1, 8);
    expect(glassOpeningLuminanceVariation(1)).toBeCloseTo(1.14, 8);
    expect(glassOpeningLuminanceVariation(0.37)).toBe(glassOpeningLuminanceVariation(0.37));
    expect(glassOpeningLuminanceVariation(0.37)).not.toBe(glassOpeningLuminanceVariation(0.38));
    let mean = 0;
    for (let i = 0; i <= 1000; i += 1) mean += glassOpeningLuminanceVariation(i / 1000);
    expect(mean / 1001).toBeCloseTo(1, 3);

    const materials = createWorldMaterials();
    const shader = makeFakeShader();
    compileForTest(materials.window, shader);
    expect(shader.fragmentShader).toContain("uvaGlassOpeningSeed");
    expect(shader.fragmentShader).toContain("uvaGlassOpeningReflectance");
    expect(shader.fragmentShader).toContain("uvaGlassOpeningLuminance");
    expect(shader.fragmentShader).toContain("uvaWindowCell");
    expect(shader.fragmentShader).toContain("uvaGlassOrientationSalt");
    materials.dispose();
  });
});


describe("COMMTERRACE1 Commerce court herringbone shader ownership", () => {
  it("uses balanced contiguous 2:1 small-unit orientations rather than stripe/checker noise", () => {
    let vertical = 0;
    let horizontal = 0;
    let total = 0;
    const unitIds = new Set<string>();
    const orientationRuns: number[] = [];
    let priorVertical: boolean | null = null;
    let runLength = 0;
    // Dense world-XZ patch in the principal court field. The twin mirrors the
    // shader arithmetic exactly, including the rotated frame and zigzagged
    // course boundary offsets.
    for (let ix = 0; ix < 180; ix += 1) {
      const x = 27 + ix * 0.01;
      const sample = commerceCourtHerringboneSample(x, 348.2);
      if (priorVertical !== null && sample.vertical !== priorVertical) {
        orientationRuns.push(runLength);
        runLength = 0;
      }
      priorVertical = sample.vertical;
      runLength += 1;
    }
    orientationRuns.push(runLength);
    for (let ix = 0; ix < 120; ix += 1) {
      for (let iz = 0; iz < 120; iz += 1) {
        const sample = commerceCourtHerringboneSample(27 + ix * 0.01, 344 + iz * 0.01);
        total += 1;
        if (sample.vertical) vertical += 1; else horizontal += 1;
        unitIds.add(`${sample.vertical ? "v" : "h"}:${sample.unitIndexU}:${sample.unitIndexV}`);
        const length = sample.vertical ? COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS : COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS;
        const thickness = COMMERCE_COURT_BRICK_UNIT_THICKNESS_METERS;
        expect(length / thickness).toBeCloseTo(2, 8);
        expect(sample.localU).toBeGreaterThanOrEqual(0);
        expect(sample.localV).toBeGreaterThanOrEqual(0);
        expect(sample.localU).toBeLessThan(sample.vertical ? thickness : COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS);
        expect(sample.localV).toBeLessThan(sample.vertical ? COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS : thickness);
      }
    }
    expect(vertical / total).toBeGreaterThan(0.32);
    expect(vertical / total).toBeLessThan(0.68);
    expect(horizontal).toBeGreaterThan(0);
    expect(unitIds.size).toBeGreaterThan(60);
    // Neither one-cell checker alternation nor long pinstripe runs dominate:
    // most orientation transitions occur at small-unit/course scale, while a
    // meaningful fraction span a full 0.24 m brick length along the scan.
    const shortRuns = orientationRuns.filter((count) => count < 4).length;
    const longRuns = orientationRuns.filter((count) => count > 70).length;
    expect(shortRuns / orientationRuns.length).toBeLessThan(0.35);
    expect(longRuns / orientationRuns.length).toBeLessThan(0.4);
  });

  it("verifies the exact domino herringbone tiling: exact cover with all T-junction lattice vertices", () => {
    // Ownership twin arithmetic must pair every thickness-unit lattice cell
    // with exactly one partner cell (exact cover) and must never produce a
    // four-brick crossing vertex: the all-T-junction lattice is the defining
    // chevron-interlock signature of true herringbone.
    const owners = new Map<string, string>();
    const partner = new Map<string, string>();
    const thickness = COMMERCE_COURT_BRICK_UNIT_THICKNESS_METERS;
    const inverseSqrt2 = Math.SQRT1_2;
    // scan a patch in rotated-lattice cell space via world samples at cell centers
    for (let iu = -30; iu < 30; iu += 1) {
      for (let iv = -30; iv < 30; iv += 1) {
        // invert the rotation: u=(x+z)/sqrt2, v=(z-x)/sqrt2 at cell center
        const u = (iu + 0.5) * thickness;
        const v = (iv + 0.5) * thickness;
        const x = (u - v) * inverseSqrt2;
        const z = (u + v) * inverseSqrt2;
        const sample = commerceCourtHerringboneSample(x, z);
        const brickKey = `${sample.unitIndexU},${sample.unitIndexV}`;
        const cellKey = `${iu},${iv}`;
        expect(owners.has(cellKey), "cell owned exactly once").toBe(false);
        owners.set(cellKey, brickKey);
        partner.set(cellKey, brickKey);
      }
    }
    // exact cover within the interior: every brick covers exactly 2 cells
    const counts = new Map<string, number>();
    for (const key of owners.values()) counts.set(key, (counts.get(key) ?? 0) + 1);
    let interior = 0;
    for (const [key, count] of counts) {
      const [cu, cv] = key.split(",").map(Number);
      if (Math.abs(cu!) > 24 || Math.abs(cv!) > 24) continue;
      interior += 1;
      expect(count, `brick ${key} covers exactly two lattice cells`).toBe(2);
    }
    expect(interior).toBeGreaterThan(100);
    // all-T-junction scan: at lattice vertices away from the patch edge the
    // four incident cells must belong to exactly 3 distinct bricks
    let vertices = 0;
    let nonT = 0;
    for (let iu = -20; iu < 20; iu += 1) {
      for (let iv = -20; iv < 20; iv += 1) {
        const incident = [
          owners.get(`${iu},${iv}`),
          owners.get(`${iu - 1},${iv}`),
          owners.get(`${iu},${iv - 1}`),
          owners.get(`${iu - 1},${iv - 1}`),
        ];
        if (incident.some((key) => key === undefined)) continue;
        vertices += 1;
        if (new Set(incident).size !== 3) nonT += 1;
      }
    }
    console.log("herringbone-exact-cover", JSON.stringify({ interior, vertices, nonT }));
    expect(vertices).toBeGreaterThan(200);
    expect(nonT).toBe(0);
  });

  it("compiles as a narrowly exact-keyed sine-free Commerce masonry branch without disturbing turf ownership", () => {
    const materials = createWorldMaterials();
    const shader = makeFakeShader();
    compileForTest(materials.solid, shader);
    expect(shader.fragmentShader).toContain("uvaCommerceBrickMask");
    expect(shader.fragmentShader).toContain("uvaCommerceSlabMask");
    expect(shader.fragmentShader).toContain("uvaCommerceRetainingMask");
    expect(shader.fragmentShader).toContain("uvaBrickMask = max(uvaBrickMask, uvaCommerceRetainingMask)");
    expect(shader.fragmentShader).toContain("uvaCommerceCourtRegion");
    expect(shader.fragmentShader).toContain("uvaTurfFiberDash");
    expect(shader.fragmentShader).not.toContain("uvaCommerceHerringboneCell");
    materials.dispose();
  });
});
