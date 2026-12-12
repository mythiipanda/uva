import * as THREE from "three";
import { describe, expect, it, vi } from "vitest";
import { AUTUMN_FOLIAGE, BRICK, COLUMN_WHITE, CONCRETE, GLASS, GRASS, GRASS_DARK, PARKING, PATH, PATH_BLEND, PATH_EDGE, ROAD, ROOF_DARK, ROOF_SLATE, SKY_PRESETS, TRIM_WHITE } from "../src/game/materials/palette";
import { AERIAL_SPECTRAL_EXTINCTION_COEFFICIENTS, aerialDirectionalInscatterScale, aerialHeightDensityMultiplier, aerialPerspectiveFogFactor, aerialSpectralTransmissionMultiplier, applyStylizedLighting, ATMOSPHERE_UNIFORMS, createAtmosphericFogChunk, createWorldMaterials } from "../src/game/render/materials";
import { QUALITY_PROFILES, shadowNormalBias } from "../src/game/render/quality";
import { directionalShadowBasis, directionalShadowNormalBiasScale, directionalShadowSoftnessScale, projectOntoShadowBasis } from "../src/game/render/shadows";
import { atmosphereFogDistances, EVENING_ARTIFICIAL_LIGHT_GOLDEN_SCALE, SkyRig } from "../src/game/world/sky";
import { semanticSolarHour, solarPosition } from "../src/game/world/solar";
import { buildCanopyGeometry, buildVegetation, canopyColor, planTreeRender } from "../src/game/world/vegetation";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

type FakeShader = {
  uniforms: Record<string, unknown>;
  vertexShader: string;
  fragmentShader: string;
};

function compileForTest(material: THREE.MeshLambertMaterial, shader: FakeShader): void {
  (material.onBeforeCompile as unknown as (parameters: FakeShader, renderer: null) => void)(shader, null);
}

function srgbHslOfHex(hex: number): { h: number; s: number; l: number } {
  const r = ((hex >> 16) & 255) / 255;
  const g = ((hex >> 8) & 255) / 255;
  const b = (hex & 255) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  return { h: h / 6, s, l };
}

function hslOf(color: THREE.Color): { h: number; s: number; l: number } {
  const hsl = { h: 0, s: 0, l: 0 };
  color.getHSL(hsl);
  return hsl;
}

function linearGlslOfHex(hex: number): string {
  const color = new THREE.Color(hex);
  return `vec3(${color.r.toFixed(5)}, ${color.g.toFixed(5)}, ${color.b.toFixed(5)})`;
}

function fogFactorAtDistance(distance: number, distanceDensity: number, heightDensity: number, maximum: number): number {
  return aerialPerspectiveFogFactor({
    distanceMeters: distance,
    cameraY: 0,
    worldY: 0,
    aerialDistanceDensity: distanceDensity,
    aerialHeightDensity: heightDensity,
    fogHeightFalloff: 0.011,
    fogMax: maximum,
  });
}

function findSun(rig: SkyRig): THREE.DirectionalLight {
  let sun: THREE.DirectionalLight | undefined;
  rig.group.traverse((object) => {
    if (!sun && object instanceof THREE.DirectionalLight && object.shadow.camera.far === 900) sun = object;
  });
  if (!sun) throw new Error("missing sun");
  return sun;
}

function findHemisphere(rig: SkyRig): THREE.HemisphereLight {
  let hemisphere: THREE.HemisphereLight | undefined;
  rig.group.traverse((object) => {
    if (!hemisphere && object instanceof THREE.HemisphereLight) hemisphere = object;
  });
  if (!hemisphere) throw new Error("missing hemisphere light");
  return hemisphere;
}

function treeTestWorld(treeCount: number) {
  const world = emptyWorldSnapshot();
  world.points.push({ id: "tree-center", position: [0, 0], kind: "tree" });
  for (let i = 1; i < treeCount; i += 1) {
    world.points.push({ id: `tree-neighbor-${i}`, position: [(i % 4) * 7 - 10, Math.floor(i / 4) * 7 - 5], kind: "tree" });
  }
  return world;
}

function firstTreeMesh(vegetation: ReturnType<typeof buildVegetation>, prefix: string): THREE.InstancedMesh {
  let mesh: THREE.InstancedMesh | undefined;
  vegetation.group.traverse((object) => {
    if (!mesh && object.name.startsWith(prefix) && object instanceof THREE.InstancedMesh) mesh = object;
  });
  if (!mesh) throw new Error(`missing ${prefix} instances`);
  return mesh;
}

function firstCanopyScale(treeCount: number): THREE.Vector3 {
  const vegetation = buildVegetation(treeTestWorld(treeCount));
  const canopies = firstTreeMesh(vegetation, "tree-canopies");
  const matrix = new THREE.Matrix4();
  const position = new THREE.Vector3();
  const quaternion = new THREE.Quaternion();
  const scale = new THREE.Vector3();
  canopies.getMatrixAt(0, matrix);
  matrix.decompose(position, quaternion, scale);
  vegetation.dispose();
  return scale;
}

describe("designed atmosphere", () => {
  it("matches the analytic height-density integral and preserves its horizontal/clamped limits", () => {
    expect(aerialHeightDensityMultiplier(10, 20, 0.011)).toBeCloseTo(0.8483212485, 8);
    expect(aerialHeightDensityMultiplier(10, 0, 0.011)).toBeCloseTo(0.9469624064, 8);
    expect(aerialHeightDensityMultiplier(10, 10, 0.011)).toBeCloseTo(Math.exp(-0.11), 8);
    expect(aerialHeightDensityMultiplier(-1000, -1000, 0.011)).toBe(1.35);
    expect(aerialHeightDensityMultiplier(1000, 1000, 0.011)).toBe(0.55);
  });

  it("keeps sun-relative inscatter normalized at side scatter and bounded in forward/backscatter", () => {
    const strength = ATMOSPHERE_UNIFORMS.aerialForwardScatter.value;
    expect(strength).toBeCloseTo(0.5, 8);
    expect(aerialDirectionalInscatterScale(0, strength)).toBeCloseTo(1, 8);
    expect(aerialDirectionalInscatterScale(1, strength)).toBeCloseTo(1.58, 8);
    expect(aerialDirectionalInscatterScale(0.5, strength)).toBeCloseTo(1.432554987, 8);
    expect(aerialDirectionalInscatterScale(-0.5, strength)).toBeCloseTo(0.9045410534, 8);
    expect(aerialDirectionalInscatterScale(-1, strength)).toBeCloseTo(0.9590455888, 8);
    expect(aerialDirectionalInscatterScale(1, strength)).toBeGreaterThan(aerialDirectionalInscatterScale(0, strength));
    expect(aerialDirectionalInscatterScale(0, strength)).toBeGreaterThan(aerialDirectionalInscatterScale(-0.5, strength));
    for (const dot of [-1, -0.5, 0, 0.5, 1]) expect(aerialDirectionalInscatterScale(dot, 0)).toBe(1);
    expect(aerialDirectionalInscatterScale(2, strength)).toBe(aerialDirectionalInscatterScale(1, strength));
  });

  it("keeps spectral transmission Rayleigh-derived, zero-mean, and identity at zero optical depth", () => {
    const coefficients = AERIAL_SPECTRAL_EXTINCTION_COEFFICIENTS;
    expect(coefficients[0] + coefficients[1] + coefficients[2]).toBeCloseTo(0, 12);
    expect(coefficients[0]).toBeCloseTo(-0.5776503312, 8);
    expect(coefficients[1]).toBeCloseTo(-0.0196786075, 8);
    expect(coefficients[2]).toBeCloseTo(0.5973289387, 8);
    const opticalDepth = 0.5;
    const extinction = ATMOSPHERE_UNIFORMS.aerialSpectralExtinction.value;
    expect(extinction).toBeCloseTo(0.22, 8);
    const red = aerialSpectralTransmissionMultiplier(opticalDepth, coefficients[0], extinction);
    const green = aerialSpectralTransmissionMultiplier(opticalDepth, coefficients[1], extinction);
    const blue = aerialSpectralTransmissionMultiplier(opticalDepth, coefficients[2], extinction);
    expect(red).toBeCloseTo(1.0656037463, 8);
    expect(green).toBeCloseTo(1.0021669914, 8);
    expect(blue).toBeCloseTo(0.9364059556, 8);
    expect(red * green * blue).toBeCloseTo(1, 10);
    expect(red).toBeGreaterThan(green);
    expect(green).toBeGreaterThan(blue);
    for (const coefficient of coefficients) {
      expect(aerialSpectralTransmissionMultiplier(0, coefficient, extinction)).toBe(1);
    }
  });

  it("keeps the material palette aligned to the UVA design language", () => {
    const luminance = (hex: number) => {
      const color = new THREE.Color(hex);
      return color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
    };
    const brick = new THREE.Color(BRICK);
    const brickHsl = srgbHslOfHex(BRICK);
    expect(brickHsl.h).toBeGreaterThan(0.015);
    expect(brickHsl.h).toBeLessThan(0.055);
    expect(brickHsl.s).toBeLessThan(0.42);
    expect(brick.r - Math.max(brick.g, brick.b)).toBeGreaterThan(0.12);
    expect(srgbHslOfHex(GRASS).h).toBeGreaterThan(0.18);
    expect(srgbHslOfHex(GRASS).h).toBeLessThan(0.27);
    // DESIGN.md specifies lawn #6f9a4a; keep the saturation bounded rather than forcing a grayer conflicting palette.
    expect(GRASS).toBe(0x6f9a4a);
    expect(srgbHslOfHex(GRASS).s).toBeLessThan(0.4);
    expect(srgbHslOfHex(SKY_PRESETS.day.sky).s).toBeLessThan(0.45);
    expect(luminance(COLUMN_WHITE)).toBeGreaterThan(luminance(TRIM_WHITE));
    expect(luminance(TRIM_WHITE)).toBeGreaterThan(luminance(PATH));
    expect(luminance(PATH)).toBeGreaterThan(luminance(BRICK));
    expect(luminance(BRICK)).toBeGreaterThan(luminance(GLASS));
    expect(luminance(GLASS)).toBeGreaterThan(luminance(ROOF_SLATE));
    expect(luminance(ROOF_SLATE)).toBeGreaterThan(luminance(ROOF_DARK));
    expect(luminance(PATH_EDGE)).toBeLessThan(luminance(PATH));
    expect(luminance(PATH_BLEND)).toBeLessThan(luminance(PATH_EDGE));
    const colorDistance = (a: number, b: number) => {
      const ca = new THREE.Color(a);
      const cb = new THREE.Color(b);
      return Math.hypot(ca.r - cb.r, ca.g - cb.g, ca.b - cb.b);
    };
    expect(colorDistance(GRASS_DARK, PATH_BLEND)).toBeLessThan(0.12);
    expect(colorDistance(PATH_BLEND, PATH_EDGE)).toBeLessThan(0.1);
    expect(colorDistance(PATH_BLEND, PATH_EDGE)).toBeLessThan(colorDistance(PATH_EDGE, PATH));
    const blueEdge = (hex: number) => {
      const color = new THREE.Color(hex);
      return color.b - Math.max(color.r, color.g);
    };
    for (const hex of [ROAD, PARKING]) {
      expect(blueEdge(hex)).toBeGreaterThan(0.008);
      expect(blueEdge(hex)).toBeLessThan(0.03);
      expect(luminance(hex)).toBeGreaterThan(0.052);
      expect(luminance(hex)).toBeLessThan(0.13);
    }
    expect(blueEdge(CONCRETE)).toBeLessThan(0);

    const nightSky = new THREE.Color(SKY_PRESETS.night.sky);
    expect(nightSky.b).toBeGreaterThan(nightSky.r * 1.8);
    expect(SKY_PRESETS.night.sky).not.toBe(0);
    const daySun = new THREE.Color(SKY_PRESETS.day.sun);
    expect(daySun.r).toBeGreaterThan(daySun.g);
    expect(daySun.g).toBeGreaterThan(daySun.b);

    for (const hex of Object.values(AUTUMN_FOLIAGE)) {
      const hsl = hslOf(new THREE.Color(hex));
      expect(hsl.s).toBeLessThan(0.95);
      expect(hsl.l).toBeGreaterThan(0.1);
      expect(hsl.l).toBeLessThan(0.36);
      expect(srgbHslOfHex(hex).s).toBeLessThan(0.58);
    }
  });

  it("injects hue-preserving two-tone lighting and directional aerial perspective", () => {
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "full");
    const shader: FakeShader = {
      uniforms: {},
      vertexShader: "#define LAMBERT\n#include <project_vertex>",
      fragmentShader: [
        "#define LAMBERT",
        "#include <lights_lambert_pars_fragment>",
        "#include <color_fragment>",
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "#include <tonemapping_fragment>",
        "#include <fog_fragment>",
      ].join("\n"),
    };

    compileForTest(material, shader);

    expect(shader.vertexShader).toContain("varying vec3 vUvaWorldPosition");
    expect(shader.fragmentShader).toContain("smoothstep( -0.075, 0.3, dotNL )");
    expect(shader.fragmentShader).toContain("uvaAlbedoHue");
    expect(shader.fragmentShader).toContain("uvaValueNoise");
    expect(shader.fragmentShader).toContain(linearGlslOfHex(BRICK));
    expect(shader.fragmentShader).toContain(linearGlslOfHex(GLASS));
    expect(shader.fragmentShader).toContain("uvaCanopyFill");
    expect(shader.fragmentShader).toContain("uvaLeafGreenRatio");
    expect(shader.fragmentShader).toContain("uvaBrickMask");
    expect(shader.fragmentShader).toContain("uvaBrickHue");
    expect(shader.fragmentShader).toContain("uvaRedGreenRatio");
    expect(shader.fragmentShader).toContain("uvaVegetationMask");
    expect(shader.fragmentShader).toContain("uvaGreenRatio");
    expect(shader.fragmentShader).toContain("uvaMineralMask");
    expect(shader.fragmentShader).toContain("uvaChroma");
    expect(shader.fragmentShader).toContain("uvaUpFacing");
    expect(shader.fragmentShader).toContain("uvaMineralTint");
    expect(shader.fragmentShader).toContain("uvaDetailUv * 0.024");
    expect(shader.fragmentShader).toContain("uvaDetailUv * 0.31");
    expect(shader.fragmentShader).toContain("uvaDetailUv * 0.72");
    expect(shader.fragmentShader).toContain("uvaDetailUv * 1.9");
    expect(shader.fragmentShader).toContain("fwidth(uvaDetailUv.x)");
    expect(shader.fragmentShader).toContain("uvaMidFade");
    expect(shader.fragmentShader).toContain("uvaFineFade");
    expect(shader.fragmentShader).toContain("uvaBrushFade");
    expect(shader.fragmentShader).toContain("uvaGritFade");
    expect(shader.fragmentShader).toContain("uvaCourseFade");
    expect(shader.fragmentShader).toContain("if (uvaFineFade > 0.001)");
    expect(shader.fragmentShader).toContain("if (uvaBrushFade > 0.001)");
    expect(shader.fragmentShader).toContain("if (uvaGritFade > 0.001)");
    expect(shader.fragmentShader).toContain("uvaSoilMask");
    expect(shader.fragmentShader).toContain("uvaDryPatch");
    expect(shader.fragmentShader).toContain("uvaMineralAggregate");
    expect(shader.fragmentShader).toContain("uvaAsphaltMask");
    expect(shader.fragmentShader).toContain("uvaAsphaltGrain");
    expect(shader.fragmentShader).toContain("uvaAsphaltWear");
    expect(shader.fragmentShader).toContain("smoothstep(0.018, 0.04, uvaBlueEdge)");
    expect(shader.fragmentShader).toContain("uvaSurfaceDetail > 0.85");
    expect(shader.fragmentShader).toContain("uvaCourseRelief");
    expect(shader.fragmentShader).toContain("uvaCourseLine");
    expect(shader.fragmentShader).toContain("uvaCourseTone");
    expect(shader.fragmentShader).toContain("uvaFacadeLane");
    expect(shader.fragmentShader).toContain("uvaMetaField");
    expect(shader.fragmentShader).toContain("uvaEvidenceScale");
    expect(shader.fragmentShader).toContain("uvaWindowFill");
    expect(shader.fragmentShader).toContain("uvaPlinthCap");
    expect(shader.fragmentShader).toContain("uvaRooflineStrength");
    expect(shader.fragmentShader).toContain("uvaMicroDetailFade");
    expect(shader.fragmentShader).toContain("uvaRoofGrain");
    expect(shader.fragmentShader).toContain("uvaMembraneSeam");
    expect(shader.fragmentShader).toContain("uvaFacadeLitWindow");
    expect(shader.fragmentShader).toContain("uvaFacadeLitRandom");
    expect(shader.fragmentShader).toContain("uvaMidDetailFade * uvaWarmLightAmount * uvaSurfaceDetail");
    expect(shader.fragmentShader).toContain("uvaSurfaceMicroRelief");
    expect(shader.fragmentShader).toContain("uvaSurfaceGrazingSheen");
    expect(shader.fragmentShader).toContain("uvaReliefSignal");
    expect(shader.fragmentShader).toContain("smoothstep(0.18, 0.55, uvaSurfaceDetail)");
    expect(shader.fragmentShader).toContain("uvaRakingLight");
    expect(shader.fragmentShader).toContain("mix(uvaLit, uvaHueLit, 0.14)");
    expect(shader.fragmentShader).toContain("uvaStylized, 0.986");
    expect(shader.uniforms.uvaSurfaceDetail).toBe(ATMOSPHERE_UNIFORMS.surfaceDetail);
    expect(shader.uniforms.uvaWarmLightAmount).toBe(ATMOSPHERE_UNIFORMS.warmLightAmount);
    expect(shader.fragmentShader).toContain("uvaHorizonAway");
    expect(shader.fragmentShader).toContain("uvaUniformDistanceOD = uvaAerialDistanceDensity * uvaDistance");
    expect(shader.fragmentShader).toContain("uvaAnalyticHeightIntegral = uvaDistance * uvaHeightDensity");
    expect(shader.fragmentShader).toContain("uvaLowLevelOD = uvaAerialHeightDensity * uvaAnalyticHeightIntegral");
    expect(shader.fragmentShader).toContain("uvaTotalOpticalDepth = uvaUniformDistanceOD + uvaLowLevelOD");
    expect(shader.fragmentShader).toContain("min(1.0 - exp(-uvaTotalOpticalDepth), uvaFogMax)");
    expect(shader.fragmentShader).not.toContain("uvaFogDensity * uvaFogDensity * uvaDistance * uvaDistance");
    expect(shader.fragmentShader).toContain("uvaFogHeightFalloff");
    expect(shader.fragmentShader).toContain("#ifdef USE_FOG");
    expect(shader.fragmentShader).toContain("uvaFogDesat * uvaFogFactor");
    expect(shader.fragmentShader).toContain("uvaSunwardDot = clamp(dot(uvaFlatDir, uvaSunAzimuth), -1.0, 1.0)");
    expect(shader.fragmentShader).toContain("uvaAerosolDenominator = 1.25 - uvaSunwardDot");
    expect(shader.fragmentShader).toContain("uvaScatterPhase = (0.25 * uvaRayleighPhase + 0.75 * uvaAerosolPhase) / 0.5899922359");
    expect(shader.fragmentShader).toContain("clamp(1.0 + uvaAerialForwardScatter * (uvaScatterPhase - 1.0), 0.86, 1.58)");
    expect(shader.fragmentShader).toContain("uvaHorizonLinear = uvaHorizon * uvaInscatterScale");
    expect(shader.fragmentShader).toContain("vec3 uvaSurfaceLinear = gl_FragColor.rgb;");
    expect(shader.fragmentShader).not.toContain("sRGBTransferEOTF(vec4(gl_FragColor.rgb, 1.0)).rgb");
    expect(shader.fragmentShader).toContain("exp(vec3(0.57765033, 0.01967861, -0.59732894) * (uvaTotalOpticalDepth * uvaAerialSpectralExtinction))");
    expect(shader.fragmentShader).toContain("uvaSurfaceLinear *= uvaTransmission");
    expect(shader.fragmentShader).toContain("dot(uvaSurfaceLinear, vec3(0.2126, 0.7152, 0.0722))");
    expect(shader.fragmentShader).toContain("gl_FragColor.rgb = uvaFoggedLinear;");
    expect(shader.fragmentShader).not.toContain("sRGBTransferOETF(vec4(uvaFoggedLinear, 1.0)).rgb");
    expect(shader.fragmentShader).not.toContain("toneMapping(uvaHorizonLinear)");
    expect(shader.fragmentShader.indexOf("#ifdef USE_FOG")).toBeGreaterThanOrEqual(0);
    expect(shader.fragmentShader.indexOf("#ifdef USE_FOG")).toBeLessThan(shader.fragmentShader.indexOf("#include <tonemapping_fragment>"));
    expect(shader.fragmentShader).not.toContain("#include <fog_fragment>");
    expect(shader.uniforms.uvaHorizonAway).toBe(ATMOSPHERE_UNIFORMS.horizonAway);
    expect(shader.uniforms.uvaFogHeightFalloff).toBe(ATMOSPHERE_UNIFORMS.fogHeightFalloff);
    expect(shader.uniforms.uvaAerialDistanceDensity).toBe(ATMOSPHERE_UNIFORMS.aerialDistanceDensity);
    expect(shader.uniforms.uvaAerialHeightDensity).toBe(ATMOSPHERE_UNIFORMS.aerialHeightDensity);
    expect(shader.uniforms.uvaAerialForwardScatter).toBe(ATMOSPHERE_UNIFORMS.aerialForwardScatter);
    expect(shader.uniforms.uvaAerialSpectralExtinction).toBe(ATMOSPHERE_UNIFORMS.aerialSpectralExtinction);
    material.dispose();
  });


  it("keeps the paver post-output adapter explicit while sharing the same transport math", () => {
    const chunk = createAtmosphericFogChunk("vUvaPaverWorldPosition");
    expect(chunk).toContain("uvaTotalOpticalDepth = uvaUniformDistanceOD + uvaLowLevelOD");
    expect(chunk).toContain("uvaHorizonLinear = uvaHorizon * uvaInscatterScale");
    expect(chunk).toContain("sRGBTransferEOTF(vec4(gl_FragColor.rgb, 1.0)).rgb");
    expect(chunk).toContain("toneMapping(uvaHorizonLinear)");
    expect(chunk).toContain("sRGBTransferOETF(vec4(uvaFoggedLinear, 1.0)).rgb");
  });

  it("uses stable shadow filtering while preserving compression-adaptive aperture guards", () => {
    const makeShader = (): FakeShader => ({
      uniforms: {},
      vertexShader: "#define LAMBERT\n#include <project_vertex>",
      fragmentShader: [
        "#define LAMBERT",
        "#include <shadowmap_pars_fragment>",
        "#include <lights_lambert_pars_fragment>",
        "#include <color_fragment>",
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "#include <fog_fragment>",
      ].join("\n"),
    });
    const material = new THREE.MeshLambertMaterial();
    applyStylizedLighting(material, "full");
    const shader = makeShader();

    compileForTest(material, shader);

    expect(shader.fragmentShader).toContain("float phi = 0.0;");
    expect(shader.fragmentShader).not.toContain("float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;");
    expect(shader.fragmentShader).toContain("uvaCompressionConverge");
    expect(shader.fragmentShader).toContain("uvaAppliedOpeningDetail");
    material.dispose();

    const simpleMaterial = new THREE.MeshLambertMaterial();
    applyStylizedLighting(simpleMaterial, "simple");
    const simpleShader = makeShader();
    compileForTest(simpleMaterial, simpleShader);
    expect(simpleShader.fragmentShader).toContain("float phi = 0.0;");
    expect(simpleShader.fragmentShader).not.toContain("float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;");
    simpleMaterial.dispose();
  });

  it("adds view-dependent glass separation without a specular material chain", () => {
    const materials = createWorldMaterials();
    const shader: FakeShader = {
      uniforms: {},
      vertexShader: "#define LAMBERT\n#include <project_vertex>",
      fragmentShader: [
        "#define LAMBERT",
        "#include <lights_lambert_pars_fragment>",
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "#include <fog_fragment>",
      ].join("\n"),
    };
    compileForTest(materials.window, shader);
    // NCGLAZE1 deliberately adds one opt-in transparent curtain-glass material
    // while leaving the shared opaque punched-window material unchanged; NCMESH2
    // adds exactly one separate matte aggregate mesh-fill material.
    expect(materials.all).toHaveLength(7);
    expect(materials.solid.customProgramCacheKey()).toContain("full");
    expect(materials.window.customProgramCacheKey()).toContain("none");
    expect(materials.water.customProgramCacheKey()).toContain("none");
    expect(shader.fragmentShader).not.toContain("uvaBrickMask");
    expect(shader.fragmentShader).toContain("uvaGlassReflection");
    expect(shader.fragmentShader).toContain("uvaGlassReflectance(uvaGlassFacing");
    expect(shader.fragmentShader).toContain("uvaShadeTint");
    expect(shader.fragmentShader).toContain("uvaHorizonSun");
    expect(shader.fragmentShader).toContain("nightAmount, 0.0, 1.0) * 0.58");
    expect(shader.fragmentShader).not.toContain("uvaMuntinDetail");
    expect(shader.fragmentShader).not.toContain("uvaMullionX");
    expect(shader.fragmentShader).not.toContain("uvaMullionY");
    expect(shader.fragmentShader).toContain("uvaWindowLit");
    expect(shader.fragmentShader).toContain("uvaWindowRandom");
    expect(shader.fragmentShader).toContain("uvaWindowCell");
    expect(shader.fragmentShader).toContain("uvaWindowGlow");
    expect(shader.fragmentShader).toContain("uvaWarmLightAmount * uvaGlassVertical");
    expect(materials.curtainGlass.transparent).toBe(true);
    expect(materials.curtainGlass.depthWrite).toBe(false);
    expect(materials.curtainGlass.customProgramCacheKey()).not.toBe(materials.window.customProgramCacheKey());
    const curtainShader: FakeShader = {
      uniforms: {},
      vertexShader: "#define LAMBERT\n#include <project_vertex>",
      fragmentShader: [
        "#define LAMBERT",
        "#include <lights_lambert_pars_fragment>",
        "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;",
        "#include <fog_fragment>",
      ].join("\n"),
    };
    compileForTest(materials.curtainGlass, curtainShader);
    expect(curtainShader.fragmentShader).toContain("float uvaMuntinDetail = 0.0;");
    expect(curtainShader.fragmentShader).toContain("uvaGlassOpeningReflectance * 10.00");
    materials.dispose();
  });

  it("disables low-quality sun shadows and snaps medium-quality focus in texel steps", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const sun = findSun(rig);
    rig.setQuality("low");
    expect(sun.shadow.mapSize.x).toBe(512);
    expect(sun.shadow.camera.right).toBe(150);
    expect(sun.shadow.camera.projectionMatrix.elements[0]).toBeCloseTo(1 / 150, 5);
    expect(sun.castShadow).toBe(false);
    expect(sun.shadow.needsUpdate).toBe(false);

    rig.setQuality("medium");
    rig.setTimeOfDay(13);
    expect(sun.castShadow).toBe(true);
    const offsetX = sun.position.x - sun.target.position.x;
    const startTarget = sun.target.position.clone();
    const dome = rig.group.getObjectByName("sky-dome") as THREE.Mesh;
    const domeSun = (dome.material as THREE.ShaderMaterial).uniforms.sunDir!.value as THREE.Vector3;
    const domeSunBefore = domeSun.clone();
    sun.shadow.needsUpdate = false;

    let firstStep: THREE.Vector3 | null = null;
    for (let x = 1; x <= 8 && !firstStep; x += 1) {
      if (rig.setShadowFocus(x, 0)) firstStep = sun.target.position.clone();
    }
    expect(firstStep).not.toBeNull();
    const quantum = ((170 * 2) / 1024) * 24;
    const lightOffset = sun.position.clone().sub(sun.target.position);
    const basis = directionalShadowBasis(lightOffset);
    const startProjection = projectOntoShadowBasis(startTarget, basis);
    const stepProjection = projectOntoShadowBasis(firstStep!, basis);
    const lateralStep = Math.hypot(stepProjection.u - startProjection.u, stepProjection.v - startProjection.v);
    expect(lateralStep).toBeCloseTo(quantum, 4);
    expect(sun.position.x - sun.target.position.x).toBeCloseTo(offsetX, 5);
    expect(domeSun.distanceTo(domeSunBefore)).toBeLessThan(0.0001);
    expect(sun.shadow.needsUpdate).toBe(true);
    expect(rig.consumeShadowRefresh()).toBe(true);
    expect(rig.consumeShadowRefresh()).toBe(false);
    rig.dispose();
  });

  it("spaces quality focus rebakes with bounded center error", () => {
    const high = QUALITY_PROFILES.high.shadows;
    const highTexel = (high.extent * 2) / high.mapSize;
    const highQuantum = highTexel * high.focusStepTexels;
    const highThreshold = highTexel * (high.focusStepTexels * 0.5 + high.focusHysteresisTexels);
    expect(highQuantum).toBeCloseTo(5.9375, 8);
    expect(highThreshold).toBeCloseTo(3.7109375, 8);
    expect(highThreshold / high.extent).toBeLessThan(0.02);

    const medium = QUALITY_PROFILES.medium.shadows;
    const mediumTexel = (medium.extent * 2) / medium.mapSize;
    const mediumQuantum = mediumTexel * medium.focusStepTexels;
    const mediumThreshold = mediumTexel * (medium.focusStepTexels * 0.5 + medium.focusHysteresisTexels);
    expect(mediumQuantum).toBeCloseTo(7.96875, 8);
    expect(mediumThreshold).toBeCloseTo(4.98046875, 8);
    expect(mediumThreshold / medium.extent).toBeLessThan(0.03);
    expect(QUALITY_PROFILES.low.shadows.enabled).toBe(false);
  });

  it("holds the baked sun focus through tiny oscillating movement", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const sun = findSun(rig);
    rig.setQuality("medium");
    rig.setTimeOfDay(13);
    rig.consumeShadowRefresh();
    sun.shadow.needsUpdate = false;
    const startTarget = sun.target.position.clone();

    for (let i = 0; i < 16; i += 1) {
      expect(rig.setShadowFocus(i % 2 === 0 ? 0.08 : -0.08, 0)).toBe(false);
    }
    expect(sun.target.position.distanceTo(startTarget)).toBeLessThan(0.000001);
    expect(sun.shadow.needsUpdate).toBe(false);
    expect(rig.consumeShadowRefresh()).toBe(false);
    rig.dispose();
  });

  it("rebakes an accepted focus move without reapplying time-of-day atmosphere", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const sun = findSun(rig);
    rig.setQuality("medium");
    rig.setTimeOfDay(13);
    const applyTimeOfDay = vi.spyOn(rig as unknown as { applyTimeOfDay(): void }, "applyTimeOfDay");
    rig.consumeShadowRefresh();
    sun.shadow.needsUpdate = false;

    expect(rig.setShadowFocus(40, 0)).toBe(true);
    expect(applyTimeOfDay).not.toHaveBeenCalled();
    expect(sun.shadow.needsUpdate).toBe(true);
    expect(rig.consumeShadowRefresh()).toBe(true);
    rig.dispose();
  });

  it("uses conservative texel-scaled bias while preserving the low-quality fallback", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const sun = findSun(rig);
    expect(sun.shadow.bias).toBeCloseTo(-0.00015, 8);
    const depthBiasMeters = -sun.shadow.bias * (sun.shadow.camera.far - sun.shadow.camera.near);
    expect(depthBiasMeters).toBeGreaterThan(0.08);
    expect(depthBiasMeters).toBeLessThan(0.18);

    for (const quality of ["high", "medium"] as const) {
      rig.setQuality(quality);
      const profile = QUALITY_PROFILES[quality].shadows;
      const texel = (profile.extent * 2) / profile.mapSize;
      expect(sun.shadow.normalBias).toBeCloseTo(shadowNormalBias(profile) * directionalShadowNormalBiasScale(ATMOSPHERE_UNIFORMS.goldenAmount.value), 8);
      expect(sun.shadow.normalBias).toBeGreaterThan(texel * 0.25);
      expect(sun.shadow.normalBias).toBeLessThan(texel * 0.5);
    }
    rig.setQuality("low");
    expect(sun.castShadow).toBe(false);
    expect(sun.shadow.needsUpdate).toBe(false);
    rig.dispose();
  });

  it("routes the custom sky shader through renderer tone mapping and color space", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const dome = rig.group.getObjectByName("sky-dome") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    expect(rig.group.getObjectByName("clouds")).toBeUndefined();
    expect(dome.material.fragmentShader).toContain("#include <tonemapping_fragment>");
    expect(dome.material.fragmentShader).toContain("#include <colorspace_fragment>");
    expect(dome.material.fragmentShader.indexOf("#include <tonemapping_fragment>")).toBeLessThan(dome.material.fragmentShader.indexOf("#include <colorspace_fragment>"));
    rig.dispose();
  });

  it("keeps water shimmer on cheap triangle waves rather than sine hashes", () => {
    const materials = createWorldMaterials();
    const shader: FakeShader = {
      uniforms: {},
      vertexShader: THREE.ShaderLib.lambert.vertexShader,
      fragmentShader: THREE.ShaderLib.lambert.fragmentShader,
    };
    compileForTest(materials.water, shader);
    expect(shader.fragmentShader).toContain("uvaWaveA");
    expect(shader.fragmentShader).toContain("fract(");
    expect(shader.fragmentShader).not.toContain("sin(");
    materials.dispose();
  });

  it("uses exponential fog shared with the sky and sun-warmed horizon uniforms", () => {
    const scene = new THREE.Scene();
    const rig = new SkyRig({ scene, fogNear: 300, fogFar: 2000 });
    const sun = findSun(rig);

    rig.setTimeOfDay(9);
    expect(sun.position.x).toBeGreaterThan(0);
    expect(sun.position.z).toBeGreaterThan(0);
    rig.setTimeOfDay(15);
    expect(sun.position.x).toBeLessThan(0);
    expect(sun.position.z).toBeGreaterThan(0);

    rig.setTimeOfDay(12);
    expect(scene.fog).toBeInstanceOf(THREE.FogExp2);
    const dayFog = scene.fog as THREE.FogExp2;
    const dayDensity = dayFog.density;
    expect(dayDensity).toBeGreaterThan(0.00015);
    expect(dayDensity).toBeLessThan(0.001);
    expect(ATMOSPHERE_UNIFORMS.fogDensity.value).toBeCloseTo(dayDensity, 8);
    expect(ATMOSPHERE_UNIFORMS.horizonAway.value.getHex()).not.toBe(
      ATMOSPHERE_UNIFORMS.horizonSun.value.getHex(),
    );

    rig.setTimeOfDay(17.8);
    expect((scene.fog as THREE.FogExp2).density).toBeGreaterThan(dayDensity);
    expect(rig.nightAmount).toBeLessThan(0.25);
    rig.setTimeOfDay(0);
    expect(rig.nightAmount).toBeGreaterThan(0.9);
    rig.dispose();
    expect(scene.fog).toBeNull();
  });

  it("keeps walking-scale views clear while separating campus-scale depth", () => {
    const distances = atmosphereFogDistances(4567);
    expect(distances.fogNear).toBeCloseTo(388.195, 5);
    expect(distances.fogFar).toBeCloseTo(1826.8, 5);

    const scene = new THREE.Scene();
    const rig = new SkyRig({ scene, ...distances });
    rig.setTimeOfDay(12);
    const fog = scene.fog as THREE.FogExp2;
    const density = fog.density;
    const distanceDensity = ATMOSPHERE_UNIFORMS.aerialDistanceDensity.value;
    const heightDensity = ATMOSPHERE_UNIFORMS.aerialHeightDensity.value;
    const maximum = ATMOSPHERE_UNIFORMS.fogMax.value;
    expect(density).toBeGreaterThan(0.00056);
    expect(density).toBeLessThan(0.0007);
    expect(distanceDensity).toBeCloseTo(0.00022 * 0.98, 8);
    expect(heightDensity).toBeCloseTo(0.00015 * 0.98, 8);
    expect(fogFactorAtDistance(50, distanceDensity, heightDensity, maximum)).toBeGreaterThanOrEqual(0.012);
    expect(fogFactorAtDistance(50, distanceDensity, heightDensity, maximum)).toBeLessThanOrEqual(0.024);
    expect(fogFactorAtDistance(170, distanceDensity, heightDensity, maximum)).toBeGreaterThanOrEqual(0.05);
    expect(fogFactorAtDistance(170, distanceDensity, heightDensity, maximum)).toBeLessThanOrEqual(0.075);
    expect(fogFactorAtDistance(300, distanceDensity, heightDensity, maximum)).toBeGreaterThanOrEqual(0.09);
    expect(fogFactorAtDistance(300, distanceDensity, heightDensity, maximum)).toBeLessThanOrEqual(0.125);
    expect(fogFactorAtDistance(800, distanceDensity, heightDensity, maximum)).toBeGreaterThanOrEqual(0.22);
    expect(fogFactorAtDistance(800, distanceDensity, heightDensity, maximum)).toBeLessThanOrEqual(0.3);
    expect(fogFactorAtDistance(1200, distanceDensity, heightDensity, maximum)).toBeGreaterThanOrEqual(0.32);
    expect(fogFactorAtDistance(1200, distanceDensity, heightDensity, maximum)).toBeLessThanOrEqual(0.42);
    expect(fogFactorAtDistance(1200, distanceDensity, heightDensity, maximum)).toBeLessThan(maximum);
    expect(maximum).toBeGreaterThanOrEqual(0.66);
    expect(maximum).toBeLessThanOrEqual(0.72);
    expect(ATMOSPHERE_UNIFORMS.fogDesat.value).toBeCloseTo(0.19, 5);
    rig.dispose();
  });

  it("keeps daylight fill restrained and the sunset sun warm", () => {
    expect(SKY_PRESETS.dawn.fog).toBe(0xc6baae);
    expect(SKY_PRESETS.morning.fog).toBe(0xc4d2d7);
    expect(SKY_PRESETS.day.fog).toBe(0xc3cfd2);
    expect(SKY_PRESETS.afternoon.fog).toBe(0xc4c9c8);
    expect(SKY_PRESETS.sunset.fog).toBe(0xb99b8d);
    expect(SKY_PRESETS.sunset.horizonSun).toBe(0xff8f42);
    expect(SKY_PRESETS.morning.sunIntensity).toBeCloseTo(1.74, 5);
    expect(SKY_PRESETS.morning.hemi).toBeCloseTo(1.04, 5);
    expect(SKY_PRESETS.morning.ambient).toBeCloseTo(0.19, 5);
    expect(SKY_PRESETS.day.sunIntensity).toBeCloseTo(1.72, 5);
    expect(SKY_PRESETS.day.hemi).toBeCloseTo(1.08, 5);
    expect(SKY_PRESETS.day.ambient).toBeCloseTo(0.19, 5);
    expect(SKY_PRESETS.afternoon.sunIntensity).toBeCloseTo(1.68, 5);
    expect(SKY_PRESETS.afternoon.hemi).toBeCloseTo(1.0, 5);
    expect(SKY_PRESETS.afternoon.ambient).toBeCloseTo(0.18, 5);
    for (const name of ["morning", "day", "afternoon"] as const) {
      const preset = SKY_PRESETS[name];
      const sunToFill = preset.sunIntensity / (preset.hemi + preset.ambient);
      expect(sunToFill).toBeGreaterThan(1.28);
      expect(sunToFill).toBeLessThan(1.6);
    }
    expect(SKY_PRESETS.sunset.sun).toBe(0xff9240);
    expect(SKY_PRESETS.dawn.sunIntensity).toBeCloseTo(1.35, 5);
    expect(SKY_PRESETS.dawn.hemi).toBeCloseTo(0.82, 5);
    expect(SKY_PRESETS.dawn.ambient).toBeCloseTo(0.17, 5);
    expect(SKY_PRESETS.sunset.sunIntensity).toBeCloseTo(1.42, 5);
    expect(SKY_PRESETS.sunset.hemi).toBeCloseTo(0.84, 5);
    expect(SKY_PRESETS.sunset.ambient).toBeCloseTo(0.17, 5);
    expect(SKY_PRESETS.sunset.hemi + SKY_PRESETS.sunset.ambient).toBeLessThan(SKY_PRESETS.day.hemi + SKY_PRESETS.day.ambient);
    expect(SKY_PRESETS.night.haze).toBeCloseTo(0.96, 5);
    expect(SKY_PRESETS.dawn.haze).toBeCloseTo(1.04, 5);
    expect(SKY_PRESETS.sunset.haze).toBeCloseTo(1.02, 5);
    expect(SKY_PRESETS.dusk.haze).toBeCloseTo(1.02, 5);

    const luminance = (hex: number) => {
      const color = new THREE.Color(hex);
      return color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
    };
    for (const name of ["dawn", "morning", "day", "afternoon"] as const) {
      expect(luminance(SKY_PRESETS[name].fog)).toBeGreaterThan(luminance(SKY_PRESETS[name].mid) + 0.04);
    }
    const sunsetSun = new THREE.Color(SKY_PRESETS.sunset.sun);
    expect(sunsetSun.r).toBeGreaterThan(sunsetSun.g * 1.45);
    expect(sunsetSun.g).toBeGreaterThan(sunsetSun.b * 1.8);
  });

  it("keeps season and time-of-day atmosphere distinct", () => {
    const distances = atmosphereFogDistances(4567);
    const scene = new THREE.Scene();
    const rig = new SkyRig({ scene, ...distances });
    const sun = findSun(rig);
    rig.setSeason("summer");
    rig.setTimeOfDay(12);
    const summerNoonY = sun.position.y;
    const dayFog = scene.fog as THREE.FogExp2;
    const dayFogHex = dayFog.color.getHex();
    const dayDensity = dayFog.density;
    expect(rig.nightAmount).toBe(0);
    expect(ATMOSPHERE_UNIFORMS.goldenAmount.value).toBe(0);
    const hemisphere = findHemisphere(rig);
    const dayHemisphereWarmth = hemisphere.color.r - hemisphere.color.b;
    expect(hemisphere.groundColor.g).toBeGreaterThan(0.24);
    expect(hemisphere.groundColor.g).toBeLessThan(0.3);
    expect(hemisphere.groundColor.g).toBeGreaterThan(hemisphere.groundColor.r);
    expect(hemisphere.groundColor.r).toBeGreaterThan(hemisphere.groundColor.b);

    rig.setTimeOfDay(semanticSolarHour("sunset", "summer"));
    const sunsetFog = scene.fog as THREE.FogExp2;
    expect(rig.nightAmount).toBeCloseTo(ATMOSPHERE_UNIFORMS.goldenAmount.value * EVENING_ARTIFICIAL_LIGHT_GOLDEN_SCALE, 5);
    expect(rig.nightAmount).toBeGreaterThan(0.24);
    expect(rig.nightAmount).toBeLessThan(0.34);
    expect(ATMOSPHERE_UNIFORMS.nightAmount.value).toBe(0);
    expect(ATMOSPHERE_UNIFORMS.goldenAmount.value).toBeGreaterThan(0.8);
    expect(ATMOSPHERE_UNIFORMS.warmLightAmount.value).toBeGreaterThan(0.45);
    expect(ATMOSPHERE_UNIFORMS.warmLightAmount.value).toBeLessThan(0.7);
    expect(hemisphere.intensity).toBeGreaterThan(0.94);
    expect(hemisphere.intensity).toBeLessThan(1.44);
    expect(dayHemisphereWarmth).toBeLessThan(0);
    expect(hemisphere.color.r - hemisphere.color.b).toBeLessThan(0);
    expect(sun.visible).toBe(true);
    expect(sun.castShadow).toBe(true);
    expect(sunsetFog.density).toBeGreaterThan(dayDensity);
    expect(sunsetFog.color.getHex()).not.toBe(dayFogHex);

    rig.setTimeOfDay(0);
    expect(rig.nightAmount).toBeGreaterThan(0.9);
    expect(ATMOSPHERE_UNIFORMS.warmLightAmount.value).toBeGreaterThan(0.9);
    expect(ATMOSPHERE_UNIFORMS.fogDesat.value).toBeCloseTo(0.1, 5);

    rig.setSeason("winter");
    rig.setTimeOfDay(12);
    expect(rig.nightAmount).toBe(0);
    expect(sun.position.y).toBeLessThan(summerNoonY - 80);
    expect((scene.fog as THREE.FogExp2).density).toBeLessThan(dayDensity * 0.85);
    expect(ATMOSPHERE_UNIFORMS.fogMax.value).toBeLessThan(0.68);
    rig.dispose();
  });

  it("keeps semantic sunset sunlit and shadow-casting in every season", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const sun = findSun(rig);
    expect(sun.shadow.autoUpdate).toBe(false);
    for (const season of ["spring", "summer", "autumn", "winter"] as const) {
      rig.setSeason(season);
      const hour = semanticSolarHour("sunset", season);
      rig.setTimeOfDay(hour);
      const elevation = solarPosition(hour, season).elevationDeg;
      expect(elevation).toBeGreaterThanOrEqual(6);
      expect(elevation).toBeLessThanOrEqual(15);
      expect(sun.visible).toBe(true);
      expect(sun.castShadow).toBe(true);
      expect(sun.intensity).toBeGreaterThan(1.1);
      expect(rig.nightAmount).toBeCloseTo(ATMOSPHERE_UNIFORMS.goldenAmount.value * EVENING_ARTIFICIAL_LIGHT_GOLDEN_SCALE, 5);
      expect(ATMOSPHERE_UNIFORMS.horizonSun.value.r).toBeGreaterThan(ATMOSPHERE_UNIFORMS.horizonSun.value.b * 1.5);
    }
    rig.dispose();
  });

  it("applies quality-dependent shadow softening without changing texel size or bake cadence", () => {
    const rig = new SkyRig({ center: { x: 0, z: 0 } });
    const sun = findSun(rig);
    expect(sun.shadow.radius).toBeCloseTo(QUALITY_PROFILES.high.shadows.radius * directionalShadowSoftnessScale(ATMOSPHERE_UNIFORMS.goldenAmount.value), 5);
    expect(sun.shadow.mapSize.x).toBe(2048);
    rig.setQuality("medium");
    expect(sun.shadow.radius).toBeCloseTo(QUALITY_PROFILES.medium.shadows.radius * directionalShadowSoftnessScale(ATMOSPHERE_UNIFORMS.goldenAmount.value), 5);
    expect(sun.shadow.mapSize.x).toBe(1024);
    expect((sun.shadow.camera.right * 2) / sun.shadow.mapSize.x).toBeCloseTo(0.33203125, 8);
    rig.setQuality("high");
    expect(sun.shadow.radius).toBeCloseTo(QUALITY_PROFILES.high.shadows.radius * directionalShadowSoftnessScale(ATMOSPHERE_UNIFORMS.goldenAmount.value), 5);
    expect(sun.shadow.mapSize.x).toBe(2048);
    expect((sun.shadow.camera.right * 2) / sun.shadow.mapSize.x).toBeCloseTo(0.185546875, 8);
    expect(sun.shadow.autoUpdate).toBe(false);
    rig.dispose();
  });

  it("integrates irregular clouds into the sky dome with warm sun response and quieter nights", () => {
    const rig = new SkyRig();
    expect(rig.group.getObjectByName("clouds")).toBeUndefined();
    const dome = rig.group.getObjectByName("sky-dome") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const material = dome.material;
    expect(material.fragmentShader).toContain("cloudPanorama");
    expect(material.fragmentShader).toContain("cloudTexel");
    expect(material.fragmentShader).toContain("altitudeEnvelope");
    expect(material.fragmentShader).toContain("skyDerivedCloud");
    expect(material.fragmentShader).toContain("horizonSunColor");
    expect(material.fragmentShader).toContain("sunwardCloud");
    expect(material.uniforms.cloudPanorama?.value).toBeInstanceOf(THREE.DataTexture);

    rig.setTimeOfDay(12);
    const dayVisibility = material.uniforms.cloudVisibility!.value as number;
    rig.setTimeOfDay(0);
    const nightVisibility = material.uniforms.cloudVisibility!.value as number;
    expect(dayVisibility).toBeGreaterThan(0.4);
    expect(nightVisibility).toBeLessThan(dayVisibility * 0.2);
    rig.dispose();
  });

  it("keeps panoramic clouds stable without per-frame matrix uploads", () => {
    const rig = new SkyRig();
    const dome = rig.group.getObjectByName("sky-dome") as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
    const visibility = dome.material.uniforms.cloudVisibility!.value as number;
    expect(rig.group.getObjectByName("clouds")).toBeUndefined();
    rig.update(0);
    rig.update(0.1);
    rig.update(0.25);
    expect(dome.material.uniforms.cloudVisibility!.value).toBe(visibility);
    rig.dispose();
  });

  it("keeps atmosphere on the existing lightweight sky rig geometry", () => {
    const rig = new SkyRig();
    let meshObjects = 0;
    let pointsObjects = 0;
    let triangles = 0;
    rig.group.traverse((object) => {
      if (object instanceof THREE.Mesh) {
        meshObjects += 1;
        const index = object.geometry.getIndex();
        const position = object.geometry.getAttribute("position");
        const baseTriangles = Math.floor((index ? index.count : (position?.count ?? 0)) / 3);
        triangles += baseTriangles * (object instanceof THREE.InstancedMesh ? object.count : 1);
      } else if (object instanceof THREE.Points) {
        pointsObjects += 1;
      }
    });
    expect(meshObjects).toBe(1);
    expect(pointsObjects).toBe(2);
    expect(triangles).toBe(528);
    rig.dispose();
  });

  it("gives autumn crowns muted, spatially coherent grove colors instead of neon per-tree noise", () => {
    const nearA = new THREE.Color();
    const nearB = new THREE.Color();
    canopyColor({ id: "tree-a", position: [0, 0], kind: "tree" }, "autumn", nearA);
    canopyColor({ id: "tree-b", position: [2, 0], kind: "tree" }, "autumn", nearB);

    const nearAHsl = hslOf(nearA);
    const nearBHsl = hslOf(nearB);
    const nearHueDelta = Math.abs(nearAHsl.h - nearBHsl.h);
    expect(nearHueDelta).toBeLessThan(0.015);
    expect(nearAHsl.s).toBeLessThan(0.75);
    expect(nearAHsl.l).toBeGreaterThan(0.14);
    expect(nearAHsl.l).toBeLessThan(0.36);

    const hues: number[] = [];
    const sample = new THREE.Color();
    for (let x = 0; x <= 300; x += 2) {
      canopyColor({ id: `tree-grid-${x}`, position: [x, 0], kind: "tree" }, "autumn", sample);
      hues.push(hslOf(sample).h);
    }
    const adjacentDeltas = hues.slice(1).map((hue, index) => Math.abs(hue - hues[index]!));
    const averageAdjacentDelta = adjacentDeltas.reduce((sum, delta) => sum + delta, 0) / adjacentDeltas.length;
    const globalRange = Math.max(...hues) - Math.min(...hues);
    expect(averageAdjacentDelta).toBeLessThan(0.012);
    expect(Math.max(...adjacentDeltas)).toBeLessThan(0.045);
    expect(globalRange).toBeGreaterThan(0.025);

    const repeat = new THREE.Color();
    canopyColor({ id: "tree-a", position: [0, 0], kind: "tree" }, "autumn", repeat);
    expect(repeat.getHex()).toBe(nearA.getHex());
  });

  it("makes open-grown crowns broader and grove crowns more upright within the same archetype", () => {
    const tree = { id: "tree-center", position: [0, 0] as [number, number], kind: "tree" as const };
    const open = planTreeRender(tree, 0);
    const grove = planTreeRender(tree, 1);
    const openSpread = open.canopyXScale / open.canopyYScale;
    const groveSpread = grove.canopyXScale / grove.canopyYScale;
    expect(open.archetype).toBe(grove.archetype);
    expect(openSpread).toBeGreaterThan(groveSpread + 0.02);
    expect(grove.canopyYScale).toBeGreaterThan(open.canopyYScale * 0.82);
  });

  it("keeps measured crown dimensions stable across grove density", () => {
    const tree = { id: "measured-tree", position: [0, 0] as [number, number], kind: "tree" as const };
    const placement = {
      x: 0,
      z: 0,
      measured: {
        osmTreeId: tree.id,
        position: [0, 0] as [number, number],
        heightMeters: 20,
        crownRadiusMeters: 7.5,
        confidence: 100,
        matchDistanceMeters: 0.8,
      },
      positionCorrected: true,
    };
    const open = planTreeRender(tree, 0, placement);
    const grove = planTreeRender(tree, 1, placement);
    expect(open.targetHeightMeters).toBeCloseTo(20, 8);
    expect(grove.targetHeightMeters).toBeCloseTo(20, 8);
    expect(open.targetCrownRadiusMeters).toBeCloseTo(7.5, 8);
    expect(grove.targetCrownRadiusMeters).toBeCloseTo(7.5, 8);
    expect(open.canopyYScale).toBeCloseTo(grove.canopyYScale, 8);
    expect(open.archetype).toBe(grove.archetype);
  });

  it("keeps mature crowns compact enough to frame rather than occlude the Lawn", () => {
    const open = firstCanopyScale(1);
    expect(open.x).toBeLessThan(2.05);
    expect(open.y).toBeLessThan(1.95);
    expect(open.z).toBeLessThan(2.05);

    const geometry = buildCanopyGeometry();
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    const width = bounds.max.x - bounds.min.x;
    const height = bounds.max.y - bounds.min.y;
    const depth = bounds.max.z - bounds.min.z;
    expect(width).toBeLessThan(4.8);
    expect(depth).toBeLessThan(4.2);
    expect(height).toBeLessThan(3.35);
    expect(bounds.min.y).toBeGreaterThan(2.1);
    expect(bounds.max.y).toBeLessThan(6.15);
    expect((geometry.index ? geometry.index.count : geometry.getAttribute("position").count) / 3).toBe(120);
    geometry.dispose();
  });

  it("uses an asymmetric crown silhouette instead of centered stacked cones", () => {
    const geometry = buildCanopyGeometry();
    geometry.computeBoundingBox();
    const bounds = geometry.boundingBox!;
    const xCentering = Math.abs(bounds.min.x + bounds.max.x) / (bounds.max.x - bounds.min.x);
    const zCentering = Math.abs(bounds.min.z + bounds.max.z) / (bounds.max.z - bounds.min.z);
    expect(Math.max(xCentering, zCentering)).toBeGreaterThan(0.025);

    const positions = geometry.getAttribute("position");
    const lower: number[] = [];
    const upper: number[] = [];
    for (let i = 0; i < positions.count; i += 1) {
      const y = positions.getY(i);
      if (y < 3.75) lower.push(positions.getX(i), positions.getZ(i));
      if (y > 4.8) upper.push(positions.getX(i), positions.getZ(i));
    }
    expect(lower.length).toBeGreaterThan(12);
    expect(upper.length).toBeGreaterThan(12);
    geometry.dispose();
  });

  it("extends a branched skeleton into the crown without a large triangle increase", () => {
    const vegetation = buildVegetation(treeTestWorld(1));
    const trunks = firstTreeMesh(vegetation, "tree-trunks");
    const branches = firstTreeMesh(vegetation, "tree-branch-scaffolds");
    trunks.geometry.computeBoundingBox();
    branches.geometry.computeBoundingBox();
    const trunkBounds = trunks.geometry.boundingBox!;
    const branchBounds = branches.geometry.boundingBox!;
    expect(Math.max(trunkBounds.max.y, branchBounds.max.y)).toBeGreaterThan(4.1);
    expect(Math.max(branchBounds.max.x - branchBounds.min.x, branchBounds.max.z - branchBounds.min.z)).toBeGreaterThan(1.7);
    expect((trunks.geometry.getAttribute("position").count + branches.geometry.getAttribute("position").count) / 3).toBeLessThanOrEqual(46);
    vegetation.dispose();
  });

  it("paints value variation into low-poly crown geometry", () => {
    const geometry = buildCanopyGeometry();
    const colorAttribute = geometry.getAttribute("color");
    expect(colorAttribute).toBeInstanceOf(THREE.BufferAttribute);
    expect(colorAttribute.count).toBeGreaterThan(20);

    let minimum = 1;
    let maximum = 0;
    for (let i = 0; i < colorAttribute.count; i += 1) {
      minimum = Math.min(minimum, colorAttribute.getX(i));
      maximum = Math.max(maximum, colorAttribute.getX(i));
    }
    expect(maximum - minimum).toBeGreaterThan(0.18);
    expect(minimum).toBeGreaterThan(0.35);
    geometry.dispose();
  });
});
