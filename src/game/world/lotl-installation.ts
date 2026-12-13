import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import { distance3, LOTL_ROPE_LIGHT_DIAMETER_METERS, polylineLength3, resamplePolyline3, type LotlInstallationLayout, type LotlMiniRun, type LotlPoint, type LotlRopeRun, type LotlZone } from "./lotl-installation-layout";

export interface LotlQualityStats {
  quality: QualityLevel;
  bulbCount: number;
  bulbTriangles: number;
  wireTriangles: number;
  ropeTriangles: number;
  totalTriangles: number;
  drawCalls: number;
  estimatedGeometryBytes: number;
}

export interface LotlInstallation {
  group: THREE.Group;
  readonly statsByTier: Record<QualityLevel, LotlQualityStats>;
  readonly activeStats: LotlQualityStats;
  readonly seasonalPresence: number;
  readonly illumination: number;
  setQuality(level: QualityLevel): void;
  setSeason(season: Season): void;
  setNightAmount(nightAmount: number): void;
  setCameraFocalPixels(focalPixels: number): void;
  dispose(): void;
}

interface QualityPolicy {
  stride: number;
  bulbScale: number;
  wireSpacing: number;
  ropeSpacing: number;
  tubeSides: number;
}

const QUALITY_POLICIES: Record<QualityLevel, QualityPolicy> = {
  low: { stride: 4, bulbScale: 0.165, wireSpacing: 1.25, ropeSpacing: 0.9, tubeSides: 4 },
  medium: { stride: 2, bulbScale: 0.145, wireSpacing: 0.9, ropeSpacing: 0.65, tubeSides: 4 },
  high: { stride: 1, bulbScale: 0.125, wireSpacing: 0.62, ropeSpacing: 0.45, tubeSides: 5 },
};

const ZONE_NUMBERS: Record<LotlZone, number> = {
  "east-railing": 1,
  "west-railing": 2,
  "rotunda-south": 3,
  "rotunda-dome": 4,
};

/**
 * Authored shoulder-season compromise: the cited installation evidence is a
 * December night event, while this partial autumn value is an inference about
 * setup/lead-in rather than a measured installation state.
 */
export const LOTL_AUTUMN_PARTIAL_PRESENCE = 0.45;

export function lotlSeasonalPresence(season: Season): number {
  if (season === "winter") return 1;
  if (season === "autumn") return LOTL_AUTUMN_PARTIAL_PRESENCE;
  return 0;
}

export function lotlNightRamp(nightAmount: number): number {
  const t = Math.min(1, Math.max(0, (nightAmount - 0.12) / (0.65 - 0.12)));
  return t * t * (3 - 2 * t);
}

export function lotlIllumination(season: Season, nightAmount: number): number {
  return lotlSeasonalPresence(season) * lotlNightRamp(nightAmount);
}

export const LOTL_MINIMUM_FULL_QUAD_PIXELS = 2;
// A positive canonical fallback keeps non-browser/unit construction deterministic;
// GameEngine forwards the real drawing-buffer focal length every frame.
export const LOTL_DEFAULT_FOCAL_PIXELS = 768.3928507884664;

export function lotlProjectedFullQuadWidthPx(instanceScale: number, focalPixels: number, viewDepth: number): number {
  return instanceScale * focalPixels / Math.max(0.1, viewDepth);
}

export function lotlBillboardLodScale(instanceScale: number, focalPixels: number, viewDepth: number): number {
  return Math.max(1, LOTL_MINIMUM_FULL_QUAD_PIXELS / lotlProjectedFullQuadWidthPx(instanceScale, focalPixels, viewDepth));
}

export function lotlBillboardEnergyScale(instanceScale: number, focalPixels: number, viewDepth: number): number {
  const lodScale = lotlBillboardLodScale(instanceScale, focalPixels, viewDepth);
  return 1 / (lodScale * lodScale);
}

function hash01(seed: number): number {
  let value = Math.imul(seed + 0x9e3779b9, 0x85ebca6b);
  value ^= value >>> 13;
  value = Math.imul(value, 0xc2b2ae35);
  value ^= value >>> 16;
  return (value >>> 0) / 4294967296;
}

interface BulbSample {
  position: LotlPoint;
  scale: number;
  zone: number;
  phase: number;
  warmth: number;
}

function collectBulbSamples(miniRuns: readonly LotlMiniRun[], policy: QualityPolicy): BulbSample[] {
  const samples: BulbSample[] = [];
  let sequence = 0;
  for (const run of miniRuns) {
    const positions = resamplePolyline3(run.centerline, run.bulbSpacingMeters * policy.stride);
    for (const position of positions) {
      samples.push({
        position,
        scale: policy.bulbScale * (0.94 + hash01(sequence) * 0.12),
        zone: ZONE_NUMBERS[run.zone],
        phase: hash01(sequence + 7919),
        warmth: hash01(sequence + 104729),
      });
      sequence += 1;
    }
  }
  return samples;
}

function countResampledPolylinePoints(points: readonly LotlPoint[], spacing: number): number {
  if (points.length < 2 || spacing <= 0) return points.length;
  const totalLength = polylineLength3(points);
  if (totalLength <= 0) return 1;

  let count = 1;
  let target = spacing;
  let traversed = 0;
  let lastSampleX = points[0]![0];
  let lastSampleY = points[0]![1];
  let lastSampleZ = points[0]![2];
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]!;
    const end = points[index]!;
    const segmentLength = distance3(start, end);
    if (segmentLength <= 0) continue;
    const segmentEnd = traversed + segmentLength;
    while (target <= segmentEnd + 1e-7) {
      const t = (target - traversed) / segmentLength;
      lastSampleX = start[0] + (end[0] - start[0]) * t;
      lastSampleY = start[1] + (end[1] - start[1]) * t;
      lastSampleZ = start[2] + (end[2] - start[2]) * t;
      count += 1;
      target += spacing;
    }
    traversed = segmentEnd;
  }

  const last = points[points.length - 1]!;
  const tailGap = Math.hypot(last[0] - lastSampleX, last[1] - lastSampleY, last[2] - lastSampleZ);
  if (tailGap > spacing * 0.28) count += 1;
  return count;
}

function countTubeTriangles(runs: readonly (LotlMiniRun | LotlRopeRun)[], spacing: number, sides: number): number {
  let triangles = 0;
  for (const run of runs) {
    const pointCount = countResampledPolylinePoints(run.centerline, spacing);
    if (pointCount >= 2) triangles += (pointCount - 1) * sides * 2;
  }
  return triangles;
}

function computeQualityStats(layout: LotlInstallationLayout, quality: QualityLevel): LotlQualityStats {
  const policy = QUALITY_POLICIES[quality];
  const bulbCount = layout.miniRuns.reduce(
    (total, run) => total + countResampledPolylinePoints(run.centerline, run.bulbSpacingMeters * policy.stride),
    0,
  );
  const bulbTriangles = bulbCount * 2;
  const wireTriangles = countTubeTriangles(layout.miniRuns, policy.wireSpacing, 4);
  const ropeTriangles = countTubeTriangles(layout.ropeRuns, policy.ropeSpacing, policy.tubeSides);
  const bulbBytes = (bulbCount * 7 + 20) * 4;
  const tubeBytes = (wireTriangles + ropeTriangles) * 9 * 4;
  return {
    quality,
    bulbCount,
    bulbTriangles,
    wireTriangles,
    ropeTriangles,
    totalTriangles: bulbTriangles + wireTriangles + ropeTriangles,
    drawCalls: 3,
    estimatedGeometryBytes: bulbBytes + tubeBytes,
  };
}

function createBulbGeometry(samples: readonly BulbSample[]): { geometry: THREE.InstancedBufferGeometry; bytes: number } {
  const geometry = new THREE.InstancedBufferGeometry();
  geometry.name = "lotl-bulb-quad";
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array([
    -0.5, -0.5, 0,
    0.5, -0.5, 0,
    0.5, 0.5, 0,
    -0.5, 0.5, 0,
  ]), 3));
  geometry.setAttribute("uv", new THREE.BufferAttribute(new Float32Array([
    0, 0,
    1, 0,
    1, 1,
    0, 1,
  ]), 2));
  geometry.setIndex([0, 1, 2, 0, 2, 3]);

  const positions = new Float32Array(samples.length * 3);
  const scales = new Float32Array(samples.length);
  const zones = new Float32Array(samples.length);
  const phases = new Float32Array(samples.length);
  const warmth = new Float32Array(samples.length);
  samples.forEach((sample, index) => {
    positions[index * 3] = sample.position[0];
    positions[index * 3 + 1] = sample.position[1];
    positions[index * 3 + 2] = sample.position[2];
    scales[index] = sample.scale;
    zones[index] = sample.zone;
    phases[index] = sample.phase;
    warmth[index] = sample.warmth;
  });
  geometry.setAttribute("instancePosition", new THREE.InstancedBufferAttribute(positions, 3));
  geometry.setAttribute("instanceScale", new THREE.InstancedBufferAttribute(scales, 1));
  geometry.setAttribute("instanceZone", new THREE.InstancedBufferAttribute(zones, 1));
  geometry.setAttribute("instancePhase", new THREE.InstancedBufferAttribute(phases, 1));
  geometry.setAttribute("instanceWarmth", new THREE.InstancedBufferAttribute(warmth, 1));
  geometry.instanceCount = samples.length;
  geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 900);
  const bytes = (positions.length + scales.length + zones.length + phases.length + warmth.length + 12 + 8) * 4;
  return { geometry, bytes };
}

const BULB_VERTEX_SHADER = `
attribute vec3 instancePosition;
attribute float instanceScale;
attribute float instanceZone;
attribute float instancePhase;
attribute float instanceWarmth;
varying vec2 vUv;
varying float vWarmth;
varying float vPhase;
varying float vZone;
varying float vEnergyScale;
uniform float uFocalPixels;
#include <fog_pars_vertex>
void main() {
  vUv = uv;
  vWarmth = instanceWarmth;
  vPhase = instancePhase;
  vZone = instanceZone;
  vec4 mvCenter = modelViewMatrix * vec4(instancePosition, 1.0);
  // Renderer screen-support compensation, not measured bulb optics: unresolved
  // additive quads are expanded only enough to retain raster support, while
  // vEnergyScale preserves inverse-area screen energy instead of brightening
  // each bulb.
  float widthPx = instanceScale * uFocalPixels / max(0.1, -mvCenter.z);
  float lodScale = max(1.0, 2.0 / widthPx);
  vEnergyScale = 1.0 / (lodScale * lodScale);
  float offsetScale = instanceScale * lodScale;
  vec3 cameraRight = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 cameraUp = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 worldPosition = instancePosition + (cameraRight * position.x + cameraUp * position.y) * offsetScale;
  vec4 mvPosition = modelViewMatrix * vec4(worldPosition, 1.0);
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}
`;

const BULB_FRAGMENT_SHADER = `
uniform float uIntensity;
varying vec2 vUv;
varying float vWarmth;
varying float vPhase;
varying float vZone;
varying float vEnergyScale;
#include <fog_pars_fragment>
void main() {
  vec2 centered = vUv * 2.0 - 1.0;
  float radius2 = dot(centered, centered);
  float core = 1.0 - smoothstep(0.018, 0.16, radius2);
  // Authored visual calibration, not measured bulb optics: the halo reaches
  // zero at normalized radius 0.60 (radius-squared 0.36), so high-quality
  // adjacent halos retain frontal clearance at the authored 105 mm pitch.
  float halo = 1.0 - smoothstep(0.03, 0.36, radius2);
  float alpha = min((core * 0.88 + halo * 0.24) * uIntensity * vEnergyScale, 1.0);
  if (alpha < 0.005) discard;
  vec3 haloColor = vec3(1.0, 0.46, 0.09);
  vec3 coreColor = vec3(1.0, 0.80, 0.42);
  vec3 color = mix(haloColor, coreColor, clamp(core * 1.7, 0.0, 1.0));
  color *= 0.93 + vWarmth * 0.14;
  gl_FragColor = vec4(color, alpha);
  #include <fog_fragment>
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

function createBulbMaterial(): THREE.ShaderMaterial {
  const uniforms = {
    uIntensity: { value: 0 },
    uFocalPixels: { value: LOTL_DEFAULT_FOCAL_PIXELS },
    ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog),
  };
  return new THREE.ShaderMaterial({
    name: "lotl-instanced-warm-bulbs",
    uniforms,
    vertexShader: BULB_VERTEX_SHADER,
    fragmentShader: BULB_FRAGMENT_SHADER,
    transparent: true,
    depthWrite: false,
    depthTest: true,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    fog: true,
  });
}

function normalize3(vector: [number, number, number]): [number, number, number] {
  const length = Math.hypot(vector[0], vector[1], vector[2]) || 1;
  return [vector[0] / length, vector[1] / length, vector[2] / length];
}

function cross3(a: readonly [number, number, number], b: readonly [number, number, number]): [number, number, number] {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

function tangentAt(points: readonly LotlPoint[], index: number): [number, number, number] {
  const previous = points[Math.max(0, index - 1)]!;
  const next = points[Math.min(points.length - 1, index + 1)]!;
  return normalize3([next[0] - previous[0], next[1] - previous[1], next[2] - previous[2]]);
}

function appendTubeRun(positions: number[], centerline: readonly LotlPoint[], radius: number, sides: number): void {
  if (centerline.length < 2) return;
  const rings = centerline.map((point, index) => {
    const tangent = tangentAt(centerline, index);
    const reference: [number, number, number] = Math.abs(tangent[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const first = normalize3(cross3(tangent, reference));
    const second = normalize3(cross3(first, tangent));
    const ring: LotlPoint[] = [];
    for (let side = 0; side < sides; side += 1) {
      const angle = (side / sides) * Math.PI * 2;
      const offsetA = Math.cos(angle) * radius;
      const offsetB = Math.sin(angle) * radius;
      ring.push([
        point[0] + first[0] * offsetA + second[0] * offsetB,
        point[1] + first[1] * offsetA + second[1] * offsetB,
        point[2] + first[2] * offsetA + second[2] * offsetB,
      ]);
    }
    return ring;
  });

  const pushVertex = (point: LotlPoint) => positions.push(point[0], point[1], point[2]);
  for (let segment = 1; segment < rings.length; segment += 1) {
    const before = rings[segment - 1]!;
    const after = rings[segment]!;
    for (let side = 0; side < sides; side += 1) {
      const nextSide = (side + 1) % sides;
      pushVertex(before[side]!);
      pushVertex(after[side]!);
      pushVertex(after[nextSide]!);
      pushVertex(before[side]!);
      pushVertex(after[nextSide]!);
      pushVertex(before[nextSide]!);
    }
  }
}

function createTubeGeometry(
  runs: readonly (LotlMiniRun | LotlRopeRun)[],
  radius: number,
  spacing: number,
  sides: number,
  name: string,
): { geometry: THREE.BufferGeometry; triangles: number; bytes: number } {
  const positions: number[] = [];
  for (const run of runs) appendTubeRun(positions, resamplePolyline3(run.centerline, spacing), radius, sides);
  const geometry = new THREE.BufferGeometry();
  geometry.name = name;
  geometry.setAttribute("position", new THREE.BufferAttribute(new Float32Array(positions), 3));
  geometry.computeBoundingSphere();
  return { geometry, triangles: positions.length / 9, bytes: positions.length * 4 };
}

function createWireMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    name: "lotl-dark-cord",
    color: 0x171009,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    fog: true,
  });
}

function createRopeMaterial(): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({
    name: "lotl-warm-rope-light",
    color: 0xffad4d,
    transparent: true,
    opacity: 0,
    depthWrite: false,
    depthTest: true,
    fog: true,
  });
}

export function createLotlInstallation(
  layout: LotlInstallationLayout,
  options: { quality?: QualityLevel; season?: Season; nightAmount?: number } = {},
): LotlInstallation {
  const group = new THREE.Group();
  group.name = "lighting-of-the-lawn-installation";

  const bulbMaterial = createBulbMaterial();
  const wireMaterial = createWireMaterial();
  const ropeMaterial = createRopeMaterial();
  const statsByTier = {} as Record<QualityLevel, LotlQualityStats>;
  for (const tier of ["low", "medium", "high"] as const) statsByTier[tier] = computeQualityStats(layout, tier);

  type Variant = { quality: QualityLevel; bulbs: THREE.Mesh; wire: THREE.Mesh; rope: THREE.Mesh };

  const buildVariant = (level: QualityLevel): Variant => {
    const policy = QUALITY_POLICIES[level];
    const bulbSamples = collectBulbSamples(layout.miniRuns, policy);
    const bulbGeometry = createBulbGeometry(bulbSamples);
    const bulbs = new THREE.Mesh(bulbGeometry.geometry, bulbMaterial);
    bulbs.name = `lotl-mini-bulbs-${level}`;
    bulbs.frustumCulled = false;
    bulbs.renderOrder = 42;

    const wireGeometry = createTubeGeometry(layout.miniRuns, 0.0065, policy.wireSpacing, 4, `lotl-wire-${level}`);
    const wire = new THREE.Mesh(wireGeometry.geometry, wireMaterial);
    wire.name = `lotl-wire-${level}`;
    wire.renderOrder = 40;

    const ropeGeometry = createTubeGeometry(layout.ropeRuns, LOTL_ROPE_LIGHT_DIAMETER_METERS * 0.5, policy.ropeSpacing, policy.tubeSides, `lotl-rope-${level}`);
    const rope = new THREE.Mesh(ropeGeometry.geometry, ropeMaterial);
    rope.name = `lotl-rope-light-${level}`;
    rope.renderOrder = 41;

    for (const mesh of [bulbs, wire, rope]) mesh.matrixAutoUpdate = false;
    return { quality: level, bulbs, wire, rope };
  };

  const disposeVariant = (variant: Variant) => {
    group.remove(variant.wire, variant.rope, variant.bulbs);
    variant.bulbs.geometry.dispose();
    variant.wire.geometry.dispose();
    variant.rope.geometry.dispose();
  };

  let quality: QualityLevel = options.quality ?? "high";
  let season: Season = options.season ?? "winter";
  let nightAmount = Math.min(1, Math.max(0, options.nightAmount ?? 1));
  let activeStats = statsByTier[quality];
  let seasonalPresence = 0;
  let illumination = 0;
  let variant: Variant | null = null;

  const syncGeometry = () => {
    if (seasonalPresence <= 0.001) {
      if (variant) {
        disposeVariant(variant);
        variant = null;
      }
      return;
    }
    if (variant?.quality === quality) return;
    if (variant) disposeVariant(variant);
    variant = buildVariant(quality);
    group.add(variant.wire, variant.rope, variant.bulbs);
  };

  const sync = () => {
    activeStats = statsByTier[quality];
    seasonalPresence = lotlSeasonalPresence(season);
    illumination = lotlIllumination(season, nightAmount);
    syncGeometry();
    group.visible = seasonalPresence > 0.001;
    bulbMaterial.uniforms.uIntensity!.value = illumination;
    // Daylight/shoulder-season hardware should read as thin dark infrastructure,
    // not pale scaffold arcs. Opacity is driven by the illumination ramp rather
    // than the season-scaled illumination value so winter dusk can warm up while
    // autumn setup remains physically restrained.
    const lampRamp = lotlNightRamp(nightAmount);
    wireMaterial.opacity = seasonalPresence * (0.16 + lampRamp * 0.28);
    ropeMaterial.opacity = seasonalPresence * (0.02 + lampRamp * 0.865);
  };

  sync();

  return {
    group,
    get statsByTier() {
      return statsByTier;
    },
    get activeStats() {
      return activeStats;
    },
    get seasonalPresence() {
      return seasonalPresence;
    },
    get illumination() {
      return illumination;
    },
    setQuality(level: QualityLevel) {
      quality = level;
      sync();
    },
    setSeason(nextSeason: Season) {
      season = nextSeason;
      sync();
    },
    setNightAmount(nextNightAmount: number) {
      nightAmount = Math.min(1, Math.max(0, nextNightAmount));
      sync();
    },
    setCameraFocalPixels(focalPixels: number) {
      if (!Number.isFinite(focalPixels) || focalPixels <= 0) return;
      bulbMaterial.uniforms.uFocalPixels!.value = focalPixels;
    },
    dispose() {
      if (variant) {
        disposeVariant(variant);
        variant = null;
      }
      bulbMaterial.dispose();
      wireMaterial.dispose();
      ropeMaterial.dispose();
    },
  };
}
