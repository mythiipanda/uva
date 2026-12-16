import * as THREE from "three";
import {
  BRICK,
  BRICK_DARK,
  CENTRAL_UNIT_PAVER_MORTAR_KEY,
  CONCRETE,
  GLASS,
  GRASS,
  NEW_CABELL_COURTYARD_PLANT_DORMANT,
  NEW_CABELL_COURTYARD_PLANT_HIGH,
  NEW_CABELL_COURTYARD_PLANT_LOW,
  NEW_CABELL_COURTYARD_PLANT_MID,
  TRIM_WHITE,
  WATER,
} from "../materials/palette";
import { FACADE_SHADER_OPENING_GRIDS } from "../world/architecture/profiles";
import { newCabellCourtEdgeChainageEndpointsMeters } from "../world/new-cabell-court-edge";
import { centralPaverPackedAtlasTexture, centralPaverTextureActiveUniform } from "./central-paver-texture";
import { curvedBluestonePackedAtlasTexture, curvedBluestoneTextureActiveUniform } from "./curved-bluestone-texture";
import { facadeBrickPackedAtlasTexture, facadeBrickTextureActiveUniform } from "./facade-brick-texture";
import {
  LAWN_NAIP_RESIDUAL_GREENNESS_ENVELOPE,
  LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS,
  LAWN_NAIP_RESIDUAL_L_MAX,
  LAWN_NAIP_RESIDUAL_L_MIN,
  LAWN_NAIP_RESIDUAL_T_MAX,
  LAWN_NAIP_RESIDUAL_T_MIN,
  LAWN_NAIP_RESIDUAL_VEGETATEDNESS_ENVELOPE,
  LAWN_NAIP_RESIDUAL_VEGETATEDNESS_REFERENCE_MEDIAN,
  lawnNaipResidualTexture,
} from "./lawn-naip-residual";

/** Reserved positive-color signatures for the Cobb/Shumway court mineral
 * ownership regions. They are deliberately ordinary non-negative vertex colors
 * (never facade metadata), but their exact narrow hue/luma combinations are
 * unique shader keys so the herringbone response cannot leak onto unrelated
 * horizontal clay or brick surfaces. */
export const COMMERCE_COURT_BRICK_HEX = 0xa45139;
export const COMMERCE_COURT_SLAB_HEX = 0xc7bca7;
/** Reserved vertical masonry ownership key for Commerce terrace retaining
 * arrises. The key is exact-color plus world-envelope plus vertical-normal
 * gated, so the existing brick-course response is narrow to court retaining
 * construction and cannot leak onto facades, caps, or horizontal paving. */
export const COMMERCE_RETAINING_BRICK_HEX = 0x994a38;

export interface WorldMaterials {
  solid: THREE.MeshLambertMaterial;
  water: THREE.MeshLambertMaterial;
  window: THREE.MeshLambertMaterial;
  curtainGlass: THREE.MeshLambertMaterial;
  /** Aggregate subpixel metal-mesh fill for measured New Cabell guards. */
  meshGuard: THREE.MeshLambertMaterial;
  glow: THREE.MeshBasicMaterial;
  accent: THREE.MeshLambertMaterial;
  waterTime: { value: number };
  all: THREE.Material[];
  dispose(): void;
}

export const ATMOSPHERE_UNIFORMS = {
  horizonAway: { value: new THREE.Color(0xb7c9d2) },
  horizonSun: { value: new THREE.Color(0xd8c8aa) },
  sunAzimuth: { value: new THREE.Vector2(0, 1) },
  sunTint: { value: new THREE.Color(0xffedd0) },
  shadeTint: { value: new THREE.Color(0xa8b7c6) },
  bounceTint: { value: new THREE.Color(0xb98a5e) },
  fogDensity: { value: 0.00042 },
  aerialDistanceDensity: { value: 0.00022 },
  aerialHeightDensity: { value: 0.00015 },
  // Authored atmospheric-composition inference bounded by the clear/hazy
  // presets: aerosol forward scatter is a fraction of the already-computed
  // inscattered radiance, while the spectral term is the small wavelength-
  // dependent portion of extinction rather than a global exposure control.
  aerialForwardScatter: { value: 0.5 },
  aerialSpectralExtinction: { value: 0.22 },
  fogMax: { value: 0.8 },
  fogDesat: { value: 0.16 },
  fogHeightFalloff: { value: 0.014 },
  surfaceDetail: { value: 1 },
  goldenAmount: { value: 0 },
  warmLightAmount: { value: 0 },
  nightAmount: { value: 0 },
  lotlWashAmount: { value: 0 },
};


function linearColorGlsl(hex: number): string {
  const color = new THREE.Color(hex);
  return `vec3(${color.r.toFixed(5)}, ${color.g.toFixed(5)}, ${color.b.toFixed(5)})`;
}

function scaledLinearColorGlsl(hex: number, scale: number): string {
  const color = new THREE.Color(hex);
  return `vec3(${(color.r * scale).toFixed(6)}, ${(color.g * scale).toFixed(6)}, ${(color.b * scale).toFixed(6)})`;
}

const FACADE_BRICK_ALBEDO = linearColorGlsl(BRICK);
const FACADE_BRICK_DARK_ALBEDO = linearColorGlsl(BRICK_DARK);
const FACADE_TRIM_ALBEDO = linearColorGlsl(TRIM_WHITE);
const FACADE_STONE_ALBEDO = linearColorGlsl(CONCRETE);
const FACADE_GLASS_ALBEDO = linearColorGlsl(GLASS);
const TURF_REFERENCE_ALBEDO = linearColorGlsl(GRASS);
const NEW_CABELL_COURTYARD_PLANT_LOW_ALBEDO = linearColorGlsl(NEW_CABELL_COURTYARD_PLANT_LOW);
const NEW_CABELL_COURTYARD_PLANT_MID_ALBEDO = linearColorGlsl(NEW_CABELL_COURTYARD_PLANT_MID);
const NEW_CABELL_COURTYARD_PLANT_HIGH_ALBEDO = linearColorGlsl(NEW_CABELL_COURTYARD_PLANT_HIGH);
const NEW_CABELL_COURTYARD_PLANT_DORMANT_ALBEDO = linearColorGlsl(NEW_CABELL_COURTYARD_PLANT_DORMANT);
// The stable albedo is exactly the legacy PAVER_SURFACE hex owned by
// hardscape.ts (0x835147). Metadata vertices cannot use their negative-red
// ownership channels as albedo; the unit-paver shader therefore recenters on
// this unchanged base and adds only zero-mean cell-owned variation.
const CENTRAL_UNIT_PAVER_BASE_ALBEDO = linearColorGlsl(0x835147);
const CENTRAL_UNIT_PAVER_MORTAR_ALBEDO = linearColorGlsl(CENTRAL_UNIT_PAVER_MORTAR_KEY);

/**
 * Exact-owner negative-red metadata key for curved-course bluestone
 * terrace construction.
 * Green/blue carry deterministic terrace chainage/lateral metres. The paving
 * module dimensions are bounded design inference from the Siteworks/unit-paver
 * evidence, not scaled construction measurements.
 */
export const CURVED_BLUESTONE_METADATA_RED = -262144;
export const CURVED_BLUESTONE_BASE_HEX = 0xd8d2c7;
export const CURVED_BLUESTONE_COURSE_WIDTH_METERS = 0.62;
export const CURVED_BLUESTONE_UNIT_LENGTH_METERS = 1.28;
export const CURVED_BLUESTONE_JOINT_WIDTH_METERS = 0.010;
const CURVED_BLUESTONE_BASE_ALBEDO = linearColorGlsl(CURVED_BLUESTONE_BASE_HEX);

/** Exact-owner negative-red roles for the already existing concealed-bench-
 * light recipient triangles. Green/blue use the same curved-walkway
 * chainage/lateral metre convention as curved bluestone. The keys are far
 * outside facade and central-paver metadata ranges and are decoded before the
 * central-paver range so they cannot be misclassified as paving. */
export const NEW_CABELL_BENCH_GRAVEL_METADATA_RED = -270000;
export const NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED = -280000;
export const NEW_CABELL_BENCH_SUPPORT_METADATA_RED = -290000;

/** Exact daytime albedo inputs owned by the recipient triangles before their
 * vertex colors became metadata carriers. The shader reconstructs these same
 * base-color × tint products rather than approximating a warm static recolor. */
export const NEW_CABELL_BENCH_RECESSED_BASE_HEX = 0x343a3b;
export const NEW_CABELL_BENCH_SUPPORT_BASE_HEX = 0xc9c1ae;
export const NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT = 0.78;
export const NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT = 0.92;
export const NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT = 0.92;

/** Concealed linear bench-lighting calibration. The chain endpoints are
 * programmatically derived at module initialization from
 * the owner's bench-domain start/end fractions and the measured curved-
 * walkway profile owned by new-cabell-court-edge.ts; they update automatically
 * with owner geometry. Lateral response, endpoint fade, warm-white color, and
 * normalized irradiance are restrained design inference `[I]` from continuous
 * concealed night wash evidence, not measured photometrics. */
const [
  newCabellBenchLightChainageStartMeters,
  newCabellBenchLightChainageEndMeters,
] = newCabellCourtEdgeChainageEndpointsMeters();

export const NEW_CABELL_BENCH_LIGHTING = {
  chainageStartMeters: newCabellBenchLightChainageStartMeters,
  chainageEndMeters: newCabellBenchLightChainageEndMeters,
  endpointFadeMeters: 0.48,
  lateralCenterMeters: 1.75,
  brightCoreHalfWidthMeters: 0.21,
  walkingZeroOffsetMeters: 1.25,
  plantingZeroOffsetMeters: 0.62,
  walkingSpillStrength: 0.65,
  peakIrradiance: 0.22,
  maxIrradiance: 0.28,
  undersideStrength: 0.62,
  supportStrength: 0.38,
  eveningAzimuthGateStart: 0.02,
  eveningAzimuthGateEnd: 0.2,
  warmWhiteHex: 0xffe0b0,
} as const;

export const NEW_CABELL_BENCH_LIGHT_ROLES = {
  curvedBluestone: 1,
  gravel: 2,
  underside: 3,
  support: 4,
} as const;

export type NewCabellBenchLightRole = typeof NEW_CABELL_BENCH_LIGHT_ROLES[keyof typeof NEW_CABELL_BENCH_LIGHT_ROLES] | 0;

/** Continuous spatial mask mirrored by GLSL. A plateau covers the gravel core;
 * the walking side falls smoothly to exactly zero 1.25 m below bench center,
 * while the planting side uses a shorter 0.62 m falloff. Chainage is never
 * modulated by support posts or cap joints. */
export function newCabellBenchLightSpatialMask(chainageMeters: number, lateralMeters: number): number {
  const c = NEW_CABELL_BENCH_LIGHTING;
  const chainage = smoothstep01(c.chainageStartMeters, c.chainageStartMeters + c.endpointFadeMeters, chainageMeters)
    * (1 - smoothstep01(c.chainageEndMeters - c.endpointFadeMeters, c.chainageEndMeters, chainageMeters));
  const offset = lateralMeters - c.lateralCenterMeters;
  const zeroOffset = offset < 0 ? c.walkingZeroOffsetMeters : c.plantingZeroOffsetMeters;
  const lateralLinear = 1 - smoothstep01(c.brightCoreHalfWidthMeters, zeroOffset, Math.abs(offset));
  // Nonlinear inference [I]: the exact quadratic is mirrored cheaply in GLSL;
  // it keeps the exact zero reach while making the narrow gravel/under-bench
  // core dominate instead of reading as a uniform pale carpet.
  const lateral = lateralLinear * lateralLinear;
  return chainage * lateral;
}

/** Continuous time-of-day ramp mirrored by GLSL: full response from night,
 * plus evening-only low-sun response. The negative solar east component is
 * evening in the owner solar frame, so positive-east morning low sun remains
 * unlit; once nightAmount is full the ramp is full independent of azimuth. */
export function newCabellBenchLightRamp(nightAmount: number, warmLightAmount: number, sunAzimuthX: number): number {
  const c = NEW_CABELL_BENCH_LIGHTING;
  const eveningGate = smoothstep01(c.eveningAzimuthGateStart, c.eveningAzimuthGateEnd, -sunAzimuthX);
  return Math.max(clamp01(nightAmount), clamp01(warmLightAmount) * eveningGate);
}

export interface NewCabellBenchLightingInput {
  chainageMeters: number;
  lateralMeters: number;
  normalY: number;
  role: NewCabellBenchLightRole;
  nightAmount: number;
  warmLightAmount: number;
  sunAzimuthX: number;
}

export interface NewCabellBenchLightingWeights {
  spatialMask: number;
  timeRamp: number;
  upFacing: number;
  downFacing: number;
  verticalFacing: number;
  roleStrength: number;
  orientationWeight: number;
  irradiance: number;
}

/** TypeScript twin of the additive indirect irradiance scalar. Upward ground
 * and gravel are strongest, the down-facing underside is moderate, and vertical
 * support faces are weaker. The scalar is normalized irradiance-equivalent
 * before multiplication by the warm color and exact surface albedo. */
export function newCabellBenchLightingWeights(input: NewCabellBenchLightingInput): NewCabellBenchLightingWeights {
  const c = NEW_CABELL_BENCH_LIGHTING;
  const spatialMask = newCabellBenchLightSpatialMask(input.chainageMeters, input.lateralMeters);
  const timeRamp = newCabellBenchLightRamp(input.nightAmount, input.warmLightAmount, input.sunAzimuthX);
  // Evaluate only the orientation term selected by the exact role. Recipient
  // ownership is per-triangle, so the unselected weights never affect output
  // and calculating all three would be avoidable shader cost.
  let upFacing = 0;
  let downFacing = 0;
  let verticalFacing = 0;
  let roleStrength = 0;
  let orientationWeight = 0;
  if (input.role === NEW_CABELL_BENCH_LIGHT_ROLES.curvedBluestone) {
    upFacing = smoothstep01(0.55, 0.86, input.normalY);
    roleStrength = c.walkingSpillStrength;
    orientationWeight = upFacing;
  } else if (input.role === NEW_CABELL_BENCH_LIGHT_ROLES.gravel) {
    upFacing = smoothstep01(0.55, 0.86, input.normalY);
    roleStrength = 1;
    orientationWeight = upFacing;
  } else if (input.role === NEW_CABELL_BENCH_LIGHT_ROLES.underside) {
    downFacing = smoothstep01(0.18, 0.72, -input.normalY);
    roleStrength = c.undersideStrength;
    orientationWeight = downFacing;
  } else if (input.role === NEW_CABELL_BENCH_LIGHT_ROLES.support) {
    verticalFacing = 1 - smoothstep01(0.34, 0.78, Math.abs(input.normalY));
    roleStrength = c.supportStrength;
    orientationWeight = verticalFacing;
  }
  const irradiance = Math.min(
    c.maxIrradiance,
    spatialMask * timeRamp * orientationWeight * roleStrength * c.peakIrradiance,
  );
  return {
    spatialMask,
    timeRamp,
    upFacing,
    downFacing,
    verticalFacing,
    roleStrength,
    orientationWeight,
    irradiance,
  };
}

const NEW_CABELL_BENCH_WARM_WHITE = linearColorGlsl(NEW_CABELL_BENCH_LIGHTING.warmWhiteHex);
const NEW_CABELL_BENCH_GRAVEL_RECONSTRUCTED_ALBEDO = scaledLinearColorGlsl(NEW_CABELL_BENCH_RECESSED_BASE_HEX, NEW_CABELL_BENCH_GRAVEL_ALBEDO_TINT);
const NEW_CABELL_BENCH_UNDERSIDE_RECONSTRUCTED_ALBEDO = scaledLinearColorGlsl(NEW_CABELL_BENCH_RECESSED_BASE_HEX, NEW_CABELL_BENCH_UNDERSIDE_ALBEDO_TINT);
const NEW_CABELL_BENCH_SUPPORT_RECONSTRUCTED_ALBEDO = scaledLinearColorGlsl(NEW_CABELL_BENCH_SUPPORT_BASE_HEX, NEW_CABELL_BENCH_SUPPORT_ALBEDO_TINT);

/**
 * Calibration constants for the shared two-tone material response. The split is
 * an authored design inference constrained by repo/photo observations, not a
 * physical luminance measurement: CF-003 requires shaded herringbone/trim to
 * remain legible under alternating sun/shadow, while the UVA Today LOTL header
 * photograph shows a broad warm architectural wash rather than isolated dots.
 * The bump values are shallow authored relief calibration rather than measured
 * height: CF-003 proves the herringbone bond/mortar separation but not a bump
 * amplitude, so the paving texture is used only as a low-scale height source
 * and procedural relief derivatives remain clamped against speckle.
 */
export const MATERIAL_RESPONSE_CALIBRATION = {
  shadeIndirectBoost: 0.24,
  shadeGoldenBoost: 0.05,
  shadeFloor: 0.03,
  shadeAlbedoSqrtMix: 0.32,
  brickMidBandInnerPixelPitch: 0.065,
  brickMidBandOuterPixelPitch: 0.3,
  brickMidBandZeroPixelPitch: 0.6,
  turfCompressionOffLawn: 0.72,
  turfCompressionLawn: 0.9,
  lotlWashStrength: 0.27,
  lotlWashColorHex: 0xffad4d,
  textureBumpScale: 0.025,
  proceduralBumpStrength: 2.6,
  proceduralBumpMaxDerivative: 0.055,
} as const;

/**
 * Narrow measured-axis covered-walk interreflection calibration. The strip
 * enclosure and depth origin are the same analytic Lawn-axis covered-strip
 * measurements already used by the rearward sky-occlusion gradient below; the
 * new constants only control a local indirect fill inside that enclosure.
 * Strengths are outgoing-diffuse irradiance equivalents before albedo, with a
 * separate deep value and open-edge value so the fill is strongest at the
 * colonnade opening but remains nonzero beside the rear wall. They are local
 * stylized Lambert calibrations from CF-003, not a claimed radiometric meter.
 */
export const LAWN_COVERED_WALK_LIGHTING = {
  axisOriginX: -0.03877,
  axisOriginZ: 0.44485,
  axisDirectionX: -0.391635,
  axisDirectionZ: 0.920121,
  longitudinalInnerStart: 6,
  longitudinalFullStart: 12,
  longitudinalFullEnd: 198,
  longitudinalOuterEnd: 206,
  lateralInnerStart: 27.2,
  lateralInnerFull: 28.8,
  lateralOuterFull: 34.2,
  lateralOuterEnd: 36,
  depthOpenEdgeAbsL: 29.45,
  depthMax: 3,
  edgeFadeStart: 0.15,
  edgeFadeEnd: 2.65,
  cameraFadeStart: 45,
  cameraFadeEnd: 115,
  nightSuppression: 0.92,
  directShadeStart: 0.012,
  directShadeEnd: 0.085,
  ceilingDeepStrength: 0.07,
  ceilingOpenEdgeStrength: 0.2,
  floorDeepStrength: 0.32,
  floorOpenEdgeStrength: 0.44,
  verticalDeepStrength: 0.08,
  verticalOpenEdgeStrength: 0.13,
  maxTotalStrength: 0.44,
} as const;

function smoothstep01(edge0: number, edge1: number, value: number): number {
  const t = Math.min(1, Math.max(0, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function clamp01(value: number): number {
  return Math.min(1, Math.max(0, value));
}

/** TypeScript twin of the Lawn-axis plan coordinates used by the covered-walk
 * shader mask. This is a lighting-domain helper only; it does not alter the
 * world generator or terrain/collision ownership of those measured strips. */
export function lawnCoveredWalkAxisCoords(x: number, z: number): { t: number; l: number } {
  const c = LAWN_COVERED_WALK_LIGHTING;
  const rx = x - c.axisOriginX;
  const rz = z - c.axisOriginZ;
  return {
    t: rx * c.axisDirectionX + rz * c.axisDirectionZ,
    l: rx * -c.axisDirectionZ + rz * c.axisDirectionX,
  };
}

/** Exact smoothstrip enclosure mirrored by GLSL. It is exactly zero beyond
 * the measured longitudinal/lateral colonnade-strip extents. */
export function lawnCoveredWalkStripMask(t: number, l: number): number {
  const c = LAWN_COVERED_WALK_LIGHTING;
  const longitudinal = smoothstep01(c.longitudinalInnerStart, c.longitudinalFullStart, t)
    * (1 - smoothstep01(c.longitudinalFullEnd, c.longitudinalOuterEnd, t));
  const absL = Math.abs(l);
  return longitudinal
    * smoothstep01(c.lateralInnerStart, c.lateralInnerFull, absL)
    * (1 - smoothstep01(c.lateralOuterFull, c.lateralOuterEnd, absL));
}

/** Depth inward from the open colonnade edge used by the existing occlusion
 * gradient and by the new open-edge fill. */
export function lawnCoveredWalkDepth(l: number): number {
  const c = LAWN_COVERED_WALK_LIGHTING;
  return Math.min(c.depthMax, Math.max(0, Math.abs(l) - c.depthOpenEdgeAbsL));
}

export function lawnCoveredWalkOpenEdgeWeight(depth: number): number {
  const c = LAWN_COVERED_WALK_LIGHTING;
  return 1 - smoothstep01(c.edgeFadeStart, c.edgeFadeEnd, depth);
}

export interface CoveredWalkFillInput {
  t: number;
  l: number;
  normalX: number;
  normalY: number;
  normalZ: number;
  directDiffuseLuminance: number;
  albedoLuminance: number;
  cameraDistance: number;
  nightAmount: number;
}

export interface CoveredWalkFillWeights {
  stripMask: number;
  depth: number;
  openEdgeWeight: number;
  shadeWeight: number;
  distanceWeight: number;
  ceiling: number;
  floor: number;
  vertical: number;
  total: number;
}

/** Deterministic twin of the local indirect fill. Direct sun exactly closes
 * the smooth shade gate at directDiffuseLuminance >= 0.085; night and camera
 * distance suppress but do not broaden the measured strip. The total is
 * exactly clamped to maxTotalStrength before common gates are applied. The
 * direct input is albedo-normalized before comparison with the shade gate. */
export function lawnCoveredWalkFillWeights(input: CoveredWalkFillInput): CoveredWalkFillWeights {
  const c = LAWN_COVERED_WALK_LIGHTING;
  const stripMask = lawnCoveredWalkStripMask(input.t, input.l);
  const depth = lawnCoveredWalkDepth(input.l);
  const openEdgeWeight = lawnCoveredWalkOpenEdgeWeight(depth);
  const directIrradianceLuminance = input.directDiffuseLuminance / Math.max(input.albedoLuminance, 0.045);
  const shadeWeight = 1 - smoothstep01(c.directShadeStart, c.directShadeEnd, directIrradianceLuminance);
  const distanceWeight = 1 - smoothstep01(c.cameraFadeStart, c.cameraFadeEnd, input.cameraDistance);
  const daylightWeight = 1 - clamp01(input.nightAmount) * c.nightSuppression;
  const normalLength = Math.hypot(input.normalX, input.normalY, input.normalZ) || 1;
  const nx = input.normalX / normalLength;
  const ny = input.normalY / normalLength;
  const nz = input.normalZ / normalLength;
  const downFacing = smoothstep01(0.18, 0.72, -ny);
  const upFacing = smoothstep01(0.55, 0.86, ny);
  const verticalFacing = 1 - smoothstep01(0.34, 0.78, Math.abs(ny));
  const lateralX = -c.axisDirectionZ;
  const lateralZ = c.axisDirectionX;
  const side = input.l >= 0 ? 1 : -1;
  const openness = clamp01((nx * -side * lateralX) + (nz * -side * lateralZ));
  const verticalOrientation = 0.35 + openness * 0.65;
  const ceilingUnclamped = downFacing * (c.ceilingDeepStrength + (c.ceilingOpenEdgeStrength - c.ceilingDeepStrength) * openEdgeWeight);
  const floorUnclamped = upFacing * (c.floorDeepStrength + (c.floorOpenEdgeStrength - c.floorDeepStrength) * openEdgeWeight);
  const verticalUnclamped = verticalFacing * verticalOrientation * (c.verticalDeepStrength + (c.verticalOpenEdgeStrength - c.verticalDeepStrength) * openEdgeWeight);
  const unclampedTotal = ceilingUnclamped + floorUnclamped + verticalUnclamped;
  const totalScale = unclampedTotal > c.maxTotalStrength && unclampedTotal > 0 ? c.maxTotalStrength / unclampedTotal : 1;
  const common = stripMask * shadeWeight * distanceWeight * daylightWeight * totalScale;
  const ceiling = ceilingUnclamped * common;
  const floor = floorUnclamped * common;
  const vertical = verticalUnclamped * common;
  return {
    stripMask,
    depth,
    openEdgeWeight,
    shadeWeight,
    distanceWeight,
    ceiling,
    floor,
    vertical,
    total: ceiling + floor + vertical,
  };
}

/**
 * Exact band enclosure for the brick mid-scale octave. The smooth interior
 * shoulder avoids a hard popping cutoff, while the mathematical smoothstep is
 * exactly zero at or below 0.02 m/px and at or above 0.6 m/px, so the octave
 * cannot double-count close mortar or print distant corduroy.
 */
export function brickMidBandWeight(pixelPitch: number): number {
  return smoothstep01(0.02, MATERIAL_RESPONSE_CALIBRATION.brickMidBandInnerPixelPitch, pixelPitch)
    * (1 - smoothstep01(MATERIAL_RESPONSE_CALIBRATION.brickMidBandOuterPixelPitch, MATERIAL_RESPONSE_CALIBRATION.brickMidBandZeroPixelPitch, pixelPitch));
}

function fract(value: number): number {
  return value - Math.floor(value);
}

function hash12TestModel(x: number, y: number): number {
  let p3x = fract(x * 0.1031);
  let p3y = fract(y * 0.1031);
  let p3z = fract(x * 0.1031);
  const dot = p3x * (p3y + 33.33) + p3y * (p3z + 33.33) + p3z * (p3x + 33.33);
  p3x += dot;
  p3y += dot;
  p3z += dot;
  return fract((p3x + p3y) * p3z);
}

/** TypeScript twin of the shader's mid-range brick tonal octave at unit
 * weight, used by objective tests to prove the carrier has no systematic
 * albedo-darkening mean. The GLSL keeps the same cell dimensions, salts, wave
 * periods, and amplitude coefficients. */
export function brickMidToneAt(xMeters: number, yMeters: number): number {
  const courseHeight = 0.082;
  const unitLength = 0.24;
  const courseCoordinate = yMeters / (courseHeight * 3);
  const courseIndex = Math.floor(courseCoordinate);
  const unitCoordinate = xMeters / (unitLength * 3) + ((courseIndex + 1000) % 2) * 0.5;
  const unitIndex = Math.floor(unitCoordinate);
  const cellX = unitIndex + 23.7;
  const cellY = courseIndex + 9.2;
  const clusterTone = hash12TestModel(cellX * 1.618034 + 8.9, cellY * 1.618034 + 3.4) - 0.5;
  const clusterWarmth = hash12TestModel(cellY * 2.317 + 15.6, cellX * 2.317 + 6.8) - 0.5;
  const courseWave = Math.sin(Math.PI * 2 * fract(courseCoordinate));
  const unitWave = Math.sin(Math.PI * 2 * fract(unitCoordinate) + clusterWarmth * 0.7);
  return clusterTone * 0.072 + courseWave * 0.022 + unitWave * 0.014;
}

/** Deterministic noon reference used only to keep the shade calibration in a
 * bounded outdoor sun/sky ratio. Values are a stylized Lambert calibration
 * model, not a claimed radiometric measurement of the site. */
export function estimateNoonShadeDiffuseRatio(
  directDiffuse = 1,
  indirectDiffuse = 0.25,
  referenceAlbedo = 0.32,
  shadeResponse = 0.95,
  darkMaterialNeed = 1,
): number {
  const shadedIndirect = indirectDiffuse
    * (1 + shadeResponse * (0.25 + darkMaterialNeed * 0.75) * MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost)
    + Math.sqrt(referenceAlbedo) * MATERIAL_RESPONSE_CALIBRATION.shadeFloor * shadeResponse * darkMaterialNeed;
  return shadedIndirect / (directDiffuse + indirectDiffuse);
}

/** Close-range compression amount mirrored by the GLSL turf cascade. It applies
 * wherever ground-facing mown vegetation is present; the Lawn corridor only
 * increases the strength because its broad mowing signal is most explicitly
 * authored. The shader additionally relaxes this compression toward a weak far
 * value with distance so the baked vertex mowing/wear signal survives in the
 * mid-distance field. */
export function turfCompressionAmount(vegetationMask: number, groundFacing: number, lawnMask: number): number {
  const offLawn = MATERIAL_RESPONSE_CALIBRATION.turfCompressionOffLawn * vegetationMask * groundFacing;
  return offLawn + (MATERIAL_RESPONSE_CALIBRATION.turfCompressionLawn - offLawn) * lawnMask;
}

/** Bounded punched-glazing response calibration. These are restrained
 * rendering constants, not measured radiometry; the GLSL paths below mirror
 * this TypeScript exactly so deterministic tests can pin the contract. */
export const GLASS_RESPONSE_CALIBRATION = {
  normalReflectance: 0.035,
  grazingReflectanceCap: 0.12,
  grazingCurveExponent: 2.2,
  grazingContribution: 0.3,
  sunwardBase: 0.72,
  sunwardRange: 0.28,
  nightReflectionLoss: 0.58,
  openingVariationBase: 0.86,
  openingVariationRange: 0.28,
  backingEdgeSideMax: 0.13,
  backingEdgeHeadMax: 0.19,
  backingEdgeCombinedMax: 0.32,
  backingEdgeFadeStartMeters: 0.018,
  backingEdgeFadeEndMeters: 0.085,
  backingInteriorRed: 0.042,
  backingInteriorGreen: 0.050,
  backingInteriorBlue: 0.055,
  backingNeutralMix: 0.925,
  punchedNeutralMix: 0.94,
  interiorCoolBias: 0.01,
} as const;

/** Bounded opaque punched-glass reflectance. Normal incidence remains small,
 * grazing incidence asymptotes to the hard cap, sun-facing panes receive a
 * restrained boost, and night response is explicitly reduced. */
export function glassReflectance(facing: number, sunward: number, nightAmount: number): number {
  const grazingContribution = GLASS_RESPONSE_CALIBRATION.grazingContribution
    * Math.pow(clamp01(1 - facing), GLASS_RESPONSE_CALIBRATION.grazingCurveExponent);
  const incidence = Math.min(
    GLASS_RESPONSE_CALIBRATION.grazingReflectanceCap,
    GLASS_RESPONSE_CALIBRATION.normalReflectance + grazingContribution,
  );
  return incidence
    * (GLASS_RESPONSE_CALIBRATION.sunwardBase + GLASS_RESPONSE_CALIBRATION.sunwardRange * clamp01(sunward))
    * (1 - clamp01(nightAmount) * GLASS_RESPONSE_CALIBRATION.nightReflectionLoss);
}

/** Deterministic restrained per-opening glazing multiplier mirrored by the
 * opaque punched-window and encoded-backing shader hashes. It is luminance/
 * reflectance variation only, not dirt, divisions, furniture, or a bitmap
 * texture. The excluded legacy curtain path keeps its prior inline response. */
export function glassOpeningLuminanceVariation(openingSeed: number): number {
  return GLASS_RESPONSE_CALIBRATION.openingVariationBase
    + clamp01(openingSeed) * GLASS_RESPONSE_CALIBRATION.openingVariationRange;
}

/** Interior-backing recess shading for shader-owned apertures. Distances are
 * positive inward from the nearest side or the head; the response begins at
 * the aperture edge and fades fully by 85 mm, approximating the real shallow
 * reveal shadow without altering masonry, casing, lintel, or sill. */
export function facadeBackingEdgeShading(sideDistanceMeters: number, headDistanceMeters: number): number {
  const fade = (distance: number) => 1 - smoothstep01(
    GLASS_RESPONSE_CALIBRATION.backingEdgeFadeStartMeters,
    GLASS_RESPONSE_CALIBRATION.backingEdgeFadeEndMeters,
    Math.max(0, distance),
  );
  return Math.min(
    GLASS_RESPONSE_CALIBRATION.backingEdgeCombinedMax,
    GLASS_RESPONSE_CALIBRATION.backingEdgeSideMax * fade(sideDistanceMeters)
      + GLASS_RESPONSE_CALIBRATION.backingEdgeHeadMax * fade(headDistanceMeters),
  );
}

const LOTL_WASH_COLOR = linearColorGlsl(MATERIAL_RESPONSE_CALIBRATION.lotlWashColorHex);

const LAMBERT_OUTGOING = "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;";
const LAMBERT_PARS_INCLUDE = "#include <lights_lambert_pars_fragment>";
const FOG_INCLUDE = "#include <fog_fragment>";
const SHADOWMAP_PARS_INCLUDE = "#include <shadowmap_pars_fragment>";
const STABLE_PCF_SHADOWMAP_PARS = THREE.ShaderChunk.shadowmap_pars_fragment.replaceAll(
  "float phi = interleavedGradientNoise( gl_FragCoord.xy ) * PI2;",
  "float phi = 0.0;",
);

function glslFloat(value: number): string {
  return Number.isInteger(value) ? `${value}.0` : String(value);
}

const FACADE_OPENING_GRID_GLSL = /* glsl */ `
vec4 uvaFacadeOpeningGrid(float index) {
${FACADE_SHADER_OPENING_GRIDS.map((grid, index) => `  if (index < ${glslFloat(index + 0.5)}) return vec4(${glslFloat(grid.floorPitch)}, ${glslFloat(grid.bayPitch)}, ${glslFloat(grid.windowWidth)}, ${glslFloat(grid.windowHeight)});`).join("\n")}
  return vec4(${glslFloat(FACADE_SHADER_OPENING_GRIDS[FACADE_SHADER_OPENING_GRIDS.length - 1]!.floorPitch)}, ${glslFloat(FACADE_SHADER_OPENING_GRIDS[FACADE_SHADER_OPENING_GRIDS.length - 1]!.bayPitch)}, ${glslFloat(FACADE_SHADER_OPENING_GRIDS[FACADE_SHADER_OPENING_GRIDS.length - 1]!.windowWidth)}, ${glslFloat(FACADE_SHADER_OPENING_GRIDS[FACADE_SHADER_OPENING_GRIDS.length - 1]!.windowHeight)});
}
`;

export interface CommerceCourtHerringboneSample {
  vertical: boolean;
  unitU: number;
  unitV: number;
  localU: number;
  localV: number;
  unitIndexU: number;
  unitIndexV: number;
  bandIndex: number;
}

export const COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS = 0.2;
export const COMMERCE_COURT_BRICK_UNIT_THICKNESS_METERS = 0.1;

function positiveModulo(value: number, period: number): number {
  return ((value % period) + period) % period;
}

/**
 * Deterministic TypeScript twin of the narrow Commerce shader herringbone
 * ownership arithmetic. The rotated u/v frame makes the two brick orientations
 * lie at +/-45 degrees in world XZ. Ownership is the exact domino herringbone
 * tiling verified by exact cover: bricks are 1x2 cells on the thickness-unit
 * lattice; residue m = mod(cellU - cellV, 4) classifies each cell as the lower
 * or upper half of a vertical brick (m = 1/0) or the left or right half of a
 * horizontal brick (m = 2/3). Every lattice vertex is a T-junction, which is
 * the defining chevron-interlock signature of true herringbone.
 */
export function commerceCourtHerringboneSample(x: number, z: number): CommerceCourtHerringboneSample {
  const inverseSqrt2 = Math.SQRT1_2;
  const u = (x + z) * inverseSqrt2;
  const v = (z - x) * inverseSqrt2;
  const length = COMMERCE_COURT_BRICK_UNIT_LENGTH_METERS;
  const thickness = COMMERCE_COURT_BRICK_UNIT_THICKNESS_METERS;
  const cellU = Math.floor(u / thickness);
  const cellV = Math.floor(v / thickness);
  const residue = positiveModulo(cellU - cellV, 4);
  const vertical = residue < 2;
  const originCellU = vertical ? cellU : residue === 2 ? cellU : cellU - 1;
  const originCellV = vertical ? (residue === 1 ? cellV : cellV - 1) : cellV;
  const scaleU = vertical ? thickness : length;
  const scaleV = vertical ? length : thickness;
  const originU = originCellU * thickness;
  const originV = originCellV * thickness;
  return {
    vertical,
    unitU: originU,
    unitV: originV,
    localU: u - originU,
    localV: v - originV,
    unitIndexU: originCellU,
    unitIndexV: originCellV,
    bandIndex: Math.floor((cellU + cellV) / 4),
  };
}

export interface CentralUnitPaverHerringboneSample {
  vertical: boolean;
  unitU: number;
  unitV: number;
  localU: number;
  localV: number;
  scaleU: number;
  scaleV: number;
  originCellU: number;
  originCellV: number;
}

/**
 * Deterministic TypeScript twin of the exact-owner central pilot herringbone
 * ownership arithmetic. Coordinates are path-local metres with chainage x and
 * field-centred lateral y, then rotated into a square lattice whose axes lie
 * at +/-45 degrees to the path. The existing runtime brick length is exactly
 * twice the inherited row width; the length itself remains runtime construction
 * inference, not measured evidence. Each rectangular unit is a 1x2 domino on
 * that rotated lattice. Residue m = mod(cellU - cellV, 4) assigns adjacent
 * cell pairs either to a v-long ("vertical") or u-long ("horizontal") domino,
 * producing alternating perpendicular units and T-junction chevrons rather
 * than diagonal stripes. Subtype gating is external exact metadata: this math
 * is never activated by width or lattice coincidence.
 */
export function centralUnitPaverHerringboneSample(
  chainageMeters: number,
  centeredLateralMeters: number,
  brickLengthMeters: number,
): CentralUnitPaverHerringboneSample {
  const inverseSqrt2 = Math.SQRT1_2;
  const u = (chainageMeters + centeredLateralMeters) * inverseSqrt2;
  const v = (centeredLateralMeters - chainageMeters) * inverseSqrt2;
  const thickness = brickLengthMeters * 0.5;
  const cellU = Math.floor(u / thickness);
  const cellV = Math.floor(v / thickness);
  const residue = positiveModulo(cellU - cellV, 4);
  const vertical = residue < 2;
  const originCellU = vertical ? cellU : residue === 2 ? cellU : cellU - 1;
  const originCellV = vertical ? (residue === 1 ? cellV : cellV - 1) : cellV;
  const scaleU = vertical ? thickness : brickLengthMeters;
  const scaleV = vertical ? brickLengthMeters : thickness;
  const unitU = originCellU * thickness;
  const unitV = originCellV * thickness;
  return {
    vertical,
    unitU,
    unitV,
    localU: u - unitU,
    localV: v - unitV,
    scaleU,
    scaleV,
    originCellU,
    originCellV,
  };
}

const TWO_TONE_LAMBERT_PARS = /* glsl */ `
float uvaHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float uvaGlassReflectance(float facing, float sunward, float nightAmount) {
  float grazingContribution = ${glslFloat(GLASS_RESPONSE_CALIBRATION.grazingContribution)}
    * pow(clamp(1.0 - facing, 0.0, 1.0), ${glslFloat(GLASS_RESPONSE_CALIBRATION.grazingCurveExponent)});
  float incidence = min(
    ${glslFloat(GLASS_RESPONSE_CALIBRATION.grazingReflectanceCap)},
    ${glslFloat(GLASS_RESPONSE_CALIBRATION.normalReflectance)} + grazingContribution
  );
  return incidence
    * (${glslFloat(GLASS_RESPONSE_CALIBRATION.sunwardBase)} + ${glslFloat(GLASS_RESPONSE_CALIBRATION.sunwardRange)} * clamp(sunward, 0.0, 1.0))
    * (1.0 - clamp(nightAmount, 0.0, 1.0) * ${glslFloat(GLASS_RESPONSE_CALIBRATION.nightReflectionLoss)});
}

float uvaBackingEdgeFade(float distanceMeters) {
  return 1.0 - smoothstep(
    ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingEdgeFadeStartMeters)},
    ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingEdgeFadeEndMeters)},
    max(distanceMeters, 0.0)
  );
}

vec3 uvaDecodeSrgb(vec3 encoded) {
  vec3 low = encoded / 12.92;
  vec3 high = pow((encoded + 0.055) / 1.055, vec3(2.4));
  return mix(low, high, step(vec3(0.04045), encoded));
}

float uvaValueNoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  float a = uvaHash12(i);
  float b = uvaHash12(i + vec2(1.0, 0.0));
  float c = uvaHash12(i + vec2(0.0, 1.0));
  float d = uvaHash12(i + vec2(1.0, 1.0));
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
}

vec2 uvaHash22(vec2 p) {
  return vec2(uvaHash12(p), uvaHash12(p + vec2(19.19, 7.31)));
}

vec3 uvaPerturbNormalArb(vec3 surfacePosition, vec3 surfaceNormal, vec2 heightDerivative, float faceDirection) {
  vec3 sigmaX = normalize(dFdx(surfacePosition.xyz));
  vec3 sigmaY = normalize(dFdy(surfacePosition.xyz));
  vec3 surfaceN = normalize(surfaceNormal);
  vec3 r1 = cross(sigmaY, surfaceN);
  vec3 r2 = cross(surfaceN, sigmaX);
  float determinant = dot(sigmaX, r1) * faceDirection;
  vec3 gradient = sign(determinant) * (heightDerivative.x * r1 + heightDerivative.y * r2);
  return normalize(abs(determinant) * surfaceN - gradient);
}

// Walking-scale mineral aggregate is built from finite jittered grains rather
// than interpolated value noise. Value noise is useful for broad soil/facade
// weathering, but on flat pavement its square-lattice turning points read as
// diamond patchwork and contour worms. Here each cell contains at most one
// small isotropic aggregate/pore mark with deterministic position, radius, and
// polarity; independent frequencies and offsets prevent a visible global grid.
float uvaAggregateSpeckle(vec2 worldUv, float cellsPerMeter, vec2 salt, float density, float radiusScale) {
  vec2 p = worldUv * cellsPerMeter + salt;
  vec2 cell = floor(p);
  vec2 local = fract(p) - 0.5;
  vec2 jitter = (uvaHash22(cell + salt) - 0.5) * 0.52;
  local -= jitter;
  float seed = uvaHash12(cell * 1.618034 + salt.yx);
  float tone = uvaHash12(cell * 2.317 + salt * 1.71);
  float radius = (0.06 + fract(seed * 17.31) * 0.1) * radiusScale;
  float shape = 1.0 - smoothstep(radius * 0.38, radius, length(local));
  float grainEnabled = step(1.0 - density, seed);
  return shape * grainEnabled * (tone - 0.5) * 2.0;
}

// Turf fiber dash primitive: one jittered, randomly oriented blade-cluster
// dash per cell. Real close-range mown turf is near-complete overlapping blade
// coverage rather than sparse isolated marks, so the walking-scale carrier
// evaluates this at two decorrelated cell scales and widened blades; the
// zero-mean tone response matches the prior single-layer carrier.
float uvaTurfFiberDash(vec2 worldUv, float cellsPerMeter, vec2 salt) {
  vec2 grid = worldUv * cellsPerMeter + salt;
  vec2 cell = floor(grid);
  vec2 uvaTurfCellJitter = vec2(
    uvaHash12(cell * 1.927 + salt + vec2(3.1, 8.2)),
    uvaHash12(cell * 2.531 + salt.yx + vec2(6.7, 1.9))
  ) - 0.5;
  vec2 uv = fract(grid) - 0.5 - uvaTurfCellJitter * 0.46;
  float seed = uvaHash12(cell + salt);
  float toneSeed = uvaHash12(cell * 1.618034 + salt.yx + vec2(7.7, 2.9));
  vec2 direction = normalize(vec2(
    uvaHash12(cell * 1.318 + salt.yx + vec2(2.3, 5.7)) - 0.5,
    seed - 0.5
  ) + vec2(0.001, 0.001));
  vec2 across = vec2(-direction.y, direction.x);
  vec2 local = vec2(dot(uv, direction), dot(uv, across));
  float width = 0.075 + seed * 0.065;
  float core = clamp(1.0 - abs(local.y) / max(width, 0.001), 0.0, 1.0);
  float end = clamp(1.0 - abs(local.x) / 0.37, 0.0, 1.0);
  float shape = smoothstep(0.05, 0.68, core) * smoothstep(0.0, 0.34, end);
  return shape * (toneSeed - 0.5) * 1.28 + (shape - 0.34) * 0.1;
}

// Continuous turf patch primitive: derivative-aware simplex gradient noise
// rather than separable value-noise interpolation. Each triangular simplex
// corner contributes one compact radial kernel times a random gradient dot
// product. The skewed simplex cells and radial fourth-power falloff keep the
// field continuous without the axis-aligned zero-slope lattice faces that
// cubic x/y value interpolation prints as rectangular plateaus on nearly
// planar turf triangles. The 13.0 normalization keeps the octave restrained
// (roughly an eighth-unit peak response) so broad moisture/tuft patchiness
// remains subordinate to the close fibrous carrier.
vec2 uvaTurfSimplexGradient(vec2 cell, vec2 salt) {
  float seed = uvaHash12(cell * 1.618034 + salt + vec2(3.7, 9.2));
  vec2 gradientPair = vec2(seed, fract(seed * 27.619 + 0.37)) - 0.5;
  return normalize(gradientPair + vec2(0.0013, 0.0017));
}

float uvaTurfSincIntegration(float ratio) {
  float x = 3.14159265 * max(ratio, 0.0);
  float x2 = x * x;
  // Eighth-order even Taylor expansion of the central sinc lobe. It matches
  // the analytic sinc response to better than 0.001 over the first lobe without injecting a
  // periodic trigonometric carrier into every material that shares this
  // noise helper chunk, and it intentionally has no oscillatory side lobes.
  float centralLobe = 1.0 - x2 / 6.0 + x2 * x2 / 120.0 - x2 * x2 * x2 / 5040.0 + x2 * x2 * x2 * x2 / 362880.0;
  return x < 3.14159265 ? centralLobe : 0.0;
}

float uvaTurfPixelIntegrationFade(float cellMeters, float pixelPitchX, float pixelPitchY) {
  // Rectangular pixel integration of a smooth octave is continuous even when
  // the footprint covers only a fraction of one kernel: a half-cell footprint
  // already averages away much of that octave's signed contrast. Treating
  // sub-cell ratios as unfiltered leaves compressed grazing turf at nearly
  // full strength and projects isotropic world noise as horizontal plates.
  // The first-order box-filter response of a sinusoidal octave is the central
  // sinc lobe in each screen axis. Keeping only that positive central lobe
  // preserves the correct near-unity response for resolved close grass and the
  // first-zero attenuation near one cell per pixel without reintroducing
  // oscillatory side lobes as compressed turf minifies.
  float ratioX = pixelPitchX / max(cellMeters, 0.0001);
  float ratioY = pixelPitchY / max(cellMeters, 0.0001);
  return clamp(uvaTurfSincIntegration(ratioX) * uvaTurfSincIntegration(ratioY), 0.0, 1.0);
}

float uvaTurfPatchNoise(vec2 worldUv, float cellsPerMeter, vec2 salt) {
  vec2 p = worldUv * cellsPerMeter + salt;
  float skew = (p.x + p.y) * 0.366025403784;
  vec2 cell = floor(p + vec2(skew));
  float unskew = (cell.x + cell.y) * 0.211324865405;
  vec2 x0 = p - (cell - vec2(unskew));
  vec2 middle = x0.x > x0.y ? vec2(1.0, 0.0) : vec2(0.0, 1.0);
  vec2 x1 = x0 - middle + vec2(0.211324865405);
  vec2 x2 = x0 - vec2(1.0) + vec2(0.42264973081);
  vec2 g0 = uvaTurfSimplexGradient(cell, salt);
  vec2 g1 = uvaTurfSimplexGradient(cell + middle, salt);
  vec2 g2 = uvaTurfSimplexGradient(cell + vec2(1.0), salt);
  float w0 = max(0.5 - dot(x0, x0), 0.0);
  float w1 = max(0.5 - dot(x1, x1), 0.0);
  float w2 = max(0.5 - dot(x2, x2), 0.0);
  w0 *= w0;
  w0 *= w0;
  w1 *= w1;
  w1 *= w1;
  w2 *= w2;
  w2 *= w2;
  return (w0 * dot(g0, x0) + w1 * dot(g1, x1) + w2 * dot(g2, x2)) * 13.0;
}

float uvaMetaField(inout float value, float radix) {
  float field = mod(value, radix);
  value = (value - field) / radix;
  return field;
}

float uvaIntervalOverlap(float intervalStart, float intervalEnd, float center, float halfWidth) {
  return max(0.0, min(intervalEnd, center + halfWidth) - max(intervalStart, center - halfWidth));
}

float uvaPixelBoxCoverage(float distanceFromCenter, float halfWidth, float pixelPitch) {
  float footprint = max(pixelPitch, 0.0001);
  float halfPixel = footprint * 0.5;
  float distanceAbs = abs(distanceFromCenter);
  float covered = uvaIntervalOverlap(distanceAbs - halfPixel, distanceAbs + halfPixel, 0.0, halfWidth);
  return clamp(covered / footprint, 0.0, 1.0);
}

float uvaPeriodicBoxCoverage(float centeredCoordinate, float period, float halfWidth, float pixelPitch) {
  float safePeriod = max(period, 0.0001);
  float footprint = max(pixelPitch, 0.0001);
  float width = min(halfWidth * 2.0, safePeriod);
  float fullPeriods = floor(footprint / safePeriod);
  float remainder = footprint - fullPeriods * safePeriod;
  float intervalStart = mod(centeredCoordinate - footprint * 0.5, safePeriod);
  float intervalEnd = intervalStart + remainder;
  float covered = fullPeriods * width;
  covered += clamp(uvaIntervalOverlap(intervalStart, intervalEnd, 0.0, halfWidth), 0.0, width);
  covered += clamp(uvaIntervalOverlap(intervalStart, intervalEnd, safePeriod, halfWidth), 0.0, width);
  covered += clamp(uvaIntervalOverlap(intervalStart, intervalEnd, safePeriod * 2.0, halfWidth), 0.0, width);
  return clamp(covered / footprint, 0.0, 1.0);
}

vec3 uvaFacadeAlbedo(float materialIndex, float seedUnit) {
  vec3 base = ${FACADE_STONE_ALBEDO};
  if (materialIndex < 0.5) {
    base = ${FACADE_BRICK_ALBEDO};
  } else if (materialIndex < 1.5) {
    base = ${FACADE_TRIM_ALBEDO};
  } else if (materialIndex < 2.5) {
    base = ${FACADE_STONE_ALBEDO};
  } else if (materialIndex < 3.5) {
    base = ${FACADE_GLASS_ALBEDO};
  }
  float brightness = 0.955 + seedUnit * 0.085;
  float warmth = (seedUnit - 0.5) * 0.045;
  return vec3(
    min(1.0, base.r * brightness * (1.0 + warmth)),
    min(1.0, base.g * brightness),
    min(1.0, base.b * brightness * (1.0 - warmth * 0.55))
  );
}

${FACADE_OPENING_GRID_GLSL}

varying vec3 vViewPosition;

struct LambertMaterial {
  vec3 diffuseColor;
  float specularStrength;
};

void RE_Direct_Lambert( const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  float dotNL = dot( geometryNormal, directLight.direction );
  float litAmount = smoothstep( -0.075, 0.3, dotNL );
  vec3 irradiance = litAmount * directLight.color;
  reflectedLight.directDiffuse += irradiance * BRDF_Lambert( material.diffuseColor );
}

void RE_IndirectDiffuse_Lambert( const in vec3 irradiance, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in LambertMaterial material, inout ReflectedLight reflectedLight ) {
  vec3 skyFill = irradiance * vec3( 0.94, 0.99, 1.05 );
  float uvaLeafGreenRatio = material.diffuseColor.g / max(max(material.diffuseColor.r, material.diffuseColor.b), 0.0001) - 1.0;
  float uvaCanopyFill = smoothstep(0.04, 0.16, uvaLeafGreenRatio);
  #ifdef UVA_CANOPY_BOUNCE
  uvaCanopyFill = max(uvaCanopyFill, 0.85);
  #endif
  skyFill *= 1.0 + uvaCanopyFill * 0.18;
  skyFill = mix(skyFill, skyFill * vec3(0.93, 1.04, 0.9), uvaCanopyFill * 0.32);
  reflectedLight.indirectDiffuse += skyFill * BRDF_Lambert( material.diffuseColor );
}

#define RE_Direct        RE_Direct_Lambert
#define RE_IndirectDiffuse    RE_IndirectDiffuse_Lambert
`;

const COVERED_WALK_LIGHTING_INPUTS = /* glsl */ `
// Narrow measured Lawn covered-strip lighting domain. These coordinates are
// identical to the existing analytic colonnade-strip sky-occlusion enclosure,
// but they are evaluated before the surface-detail quality branch so texture-
// backed "none" materials such as herringbone receive exactly the same local
// indirect lighting correction without receiving procedural surface noise.
float uvaCoveredWalkCameraDistance = length(vUvaWorldPosition - cameraPosition);
vec2 uvaCoveredWalkAxisOrigin = vec2(${glslFloat(LAWN_COVERED_WALK_LIGHTING.axisOriginX)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.axisOriginZ)});
vec2 uvaCoveredWalkAxisDirection = vec2(${glslFloat(LAWN_COVERED_WALK_LIGHTING.axisDirectionX)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.axisDirectionZ)});
vec2 uvaCoveredWalkRelative = vUvaWorldPosition.xz - uvaCoveredWalkAxisOrigin;
float uvaCoveredWalkT = dot(uvaCoveredWalkRelative, uvaCoveredWalkAxisDirection);
vec2 uvaCoveredWalkLateralDirection = vec2(-uvaCoveredWalkAxisDirection.y, uvaCoveredWalkAxisDirection.x);
float uvaCoveredWalkL = dot(uvaCoveredWalkRelative, uvaCoveredWalkLateralDirection);
float uvaCoveredWalkAbsL = abs(uvaCoveredWalkL);
float uvaCoveredWalkLongitudinal = smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.longitudinalInnerStart)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.longitudinalFullStart)}, uvaCoveredWalkT) * (1.0 - smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.longitudinalFullEnd)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.longitudinalOuterEnd)}, uvaCoveredWalkT));
float uvaCoveredWalkStripMask = uvaCoveredWalkLongitudinal
  * smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.lateralInnerStart)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.lateralInnerFull)}, uvaCoveredWalkAbsL)
  * (1.0 - smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.lateralOuterFull)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.lateralOuterEnd)}, uvaCoveredWalkAbsL));
float uvaCoveredWalkDepth = clamp(uvaCoveredWalkAbsL - ${glslFloat(LAWN_COVERED_WALK_LIGHTING.depthOpenEdgeAbsL)}, 0.0, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.depthMax)});
float uvaCoveredWalkOpenEdge = 1.0 - smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.edgeFadeStart)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.edgeFadeEnd)}, uvaCoveredWalkDepth);
float uvaCoveredWalkDistanceFade = 1.0 - smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.cameraFadeStart)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.cameraFadeEnd)}, uvaCoveredWalkCameraDistance);
// Concealed New Cabell bench-light inputs are compile-safe in every surface
// mode. This is a lighting-transport ownership decode, not procedural surface
// detail, so full/simple/none all decode the same exact negative-red roles and
// reconstruct the same daytime albedos. Unrelated vertices keep role zero and
// skip every bench mask/orientation calculation in the outgoing-light branch.
float uvaBenchLightRole = 0.0;
vec2 uvaBenchLightPath = vec2(0.0);
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
vec3 uvaInputColor = vColor.rgb;
#else
vec3 uvaInputColor = vec3(1.0);
#endif
float uvaCurvedBluestoneLane = 0.0;
vec2 uvaCurvedBluestoneMetadataPath = vec2(0.0);
// One high-magnitude negative-red range gate is only an exact-owner early-out,
// never an ownership classification: positive ordinary albedos, facade metadata
// below 8192, and central-paver metadata far below 200000 skip every curved/bench
// comparison, while ownership inside the gate still requires the exact curved
// or bench integer key. Inside exact-owner recipient triangles the red key is
// uniform across all three vertices, so equality is exact and rasterization
// cannot blend two different role keys within a triangle.
if (uvaInputColor.r < -200000.0) {
  uvaCurvedBluestoneLane = 1.0 - step(0.5, abs(uvaInputColor.r + 262144.0));
  if (uvaCurvedBluestoneLane > 0.5) {
    uvaCurvedBluestoneMetadataPath = uvaInputColor.gb;
    uvaBenchLightRole = ${glslFloat(NEW_CABELL_BENCH_LIGHT_ROLES.curvedBluestone)};
    uvaBenchLightPath = uvaInputColor.gb;
    diffuseColor.rgb = ${CURVED_BLUESTONE_BASE_ALBEDO};
  } else if (uvaInputColor.r == ${glslFloat(NEW_CABELL_BENCH_GRAVEL_METADATA_RED)}) {
    uvaBenchLightRole = ${glslFloat(NEW_CABELL_BENCH_LIGHT_ROLES.gravel)};
    uvaBenchLightPath = uvaInputColor.gb;
    diffuseColor.rgb = ${NEW_CABELL_BENCH_GRAVEL_RECONSTRUCTED_ALBEDO};
  } else if (uvaInputColor.r == ${glslFloat(NEW_CABELL_BENCH_UNDERSIDE_METADATA_RED)}) {
    uvaBenchLightRole = ${glslFloat(NEW_CABELL_BENCH_LIGHT_ROLES.underside)};
    uvaBenchLightPath = uvaInputColor.gb;
    diffuseColor.rgb = ${NEW_CABELL_BENCH_UNDERSIDE_RECONSTRUCTED_ALBEDO};
  } else if (uvaInputColor.r == ${glslFloat(NEW_CABELL_BENCH_SUPPORT_METADATA_RED)}) {
    uvaBenchLightRole = ${glslFloat(NEW_CABELL_BENCH_LIGHT_ROLES.support)};
    uvaBenchLightPath = uvaInputColor.gb;
    diffuseColor.rgb = ${NEW_CABELL_BENCH_SUPPORT_RECONSTRUCTED_ALBEDO};
  }
}
`;

const STYLIZED_OUTGOING = /* glsl */ `
vec3 uvaWorldNormal = normalize(vUvaWorldNormal);
float uvaUpAmount = clamp(uvaWorldNormal.y * 0.5 + 0.5, 0.0, 1.0);
vec3 uvaIndirectTint = mix(uvaBounceTint, uvaShadeTint, uvaUpAmount);
uvaIndirectTint = mix(vec3(1.0), uvaIndirectTint, 0.34 + uvaNightAmount * 0.12);
vec3 uvaDirectTint = mix(vec3(1.0), uvaSunTint, 0.18 + uvaGoldenAmount * 0.2);
vec3 uvaDirect = reflectedLight.directDiffuse * uvaDirectTint * (1.02 + uvaGoldenAmount * 0.08);
vec3 uvaIndirect = reflectedLight.indirectDiffuse * uvaIndirectTint;
vec3 uvaAlbedo = max(diffuseColor.rgb, vec3(0.0));
float uvaAlbedoLum = max(dot(uvaAlbedo, vec3(0.2126, 0.7152, 0.0722)), 0.045);

// Hue-preserving shade fill: dark mineral, brick, turf, slate, and asphalt
// keep their own albedo ratios while receiving a little more sky/ground fill.
// The additive floor uses a square-root albedo mix so shadowed dark materials
// stay legible without lifting already-bright white trim into a flat plastic
// wash. It is suppressed at night, where the LOTL term below owns warmth.
float uvaDirectInputLum = dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722));
float uvaFullyShaded = 1.0 - smoothstep(0.012, 0.085, uvaDirectInputLum);
float uvaRedEdgeResponse = uvaAlbedo.r - max(uvaAlbedo.g, uvaAlbedo.b);
float uvaBlueEdgeResponse = uvaAlbedo.b - max(uvaAlbedo.r, uvaAlbedo.g);
float uvaMaxResponse = max(uvaAlbedo.r, max(uvaAlbedo.g, uvaAlbedo.b));
float uvaMinResponse = min(uvaAlbedo.r, min(uvaAlbedo.g, uvaAlbedo.b));
float uvaChromaResponse = uvaMaxResponse - uvaMinResponse;
float uvaGreenRatioResponse = uvaAlbedo.g / max(max(uvaAlbedo.r, uvaAlbedo.b), 0.0001) - 1.0;
float uvaGroundFacingResponse = smoothstep(0.55, 0.86, uvaWorldNormal.y);
float uvaBrickResponse = smoothstep(0.045, 0.11, uvaRedEdgeResponse) * (1.0 - smoothstep(0.22, 0.38, uvaChromaResponse));
float uvaGrassResponse = smoothstep(0.04, 0.14, uvaGreenRatioResponse) * uvaGroundFacingResponse;
float uvaSlateBlueResponse = smoothstep(0.006, 0.018, uvaBlueEdgeResponse) * (1.0 - smoothstep(0.035, 0.07, uvaChromaResponse));
float uvaDarkValueResponse = smoothstep(0.025, 0.045, uvaAlbedoLum) * (1.0 - smoothstep(0.1, 0.16, uvaAlbedoLum));
float uvaSlateResponse = uvaSlateBlueResponse * uvaDarkValueResponse;
float uvaAsphaltResponse = uvaSlateBlueResponse * uvaDarkValueResponse * uvaGroundFacingResponse;
float uvaMineralDarkResponse = (1.0 - smoothstep(0.045, 0.11, uvaChromaResponse)) * smoothstep(0.025, 0.05, uvaAlbedoLum) * (1.0 - smoothstep(0.18, 0.32, uvaAlbedoLum));
float uvaShadeResponse = clamp(
  uvaBrickResponse * 0.95 + uvaGrassResponse * 0.82 + uvaAsphaltResponse * 0.88 + uvaSlateResponse * 0.68 + uvaMineralDarkResponse * 0.42,
  0.0,
  1.0
);
float uvaShadeDaylight = 1.0 - uvaNightAmount * 0.82;
float uvaDarkMaterialNeed = 1.0 - smoothstep(0.3, 0.62, uvaAlbedoLum);
uvaIndirect *= 1.0 + uvaFullyShaded * uvaShadeResponse * (0.25 + uvaDarkMaterialNeed * 0.75) * (${glslFloat(MATERIAL_RESPONSE_CALIBRATION.shadeIndirectBoost)} + uvaGoldenAmount * ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.shadeGoldenBoost)}) * uvaShadeDaylight;
vec3 uvaAlbedoLift = mix(uvaAlbedo, sqrt(uvaAlbedo), ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.shadeAlbedoSqrtMix)});
uvaIndirect += uvaAlbedoLift * uvaIndirectTint * uvaFullyShaded * uvaDarkMaterialNeed * uvaShadeResponse * ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.shadeFloor)} * uvaShadeDaylight;
uvaIndirect *= 1.0 - uvaSkyOcclusion;
uvaIndirect *= 1.0 + uvaCentralPaverIndirectResidual + uvaCurvedBluestoneIndirectResidual;

// R1WALKMAT2 exact-owner shaded-daylight correction. Curved bluestone is pale
// and warm-neutral, but the generic sky-fill chain made fully shaded interiors
// read saturated blue-gray. This bounded transport correction acts only on the
// exact curved-owner indirect term, only in daylight shade, and only on
// ground-facing stone: it slightly desaturates then warm-rebalances indirect
// response. Direct sun, night lighting, bench-light irradiance, connectors,
// bench/gravel/planting ownership, and global lighting uniforms are untouched.
float uvaCurvedShadeCorrection = uvaCurvedBluestoneLane * uvaFullyShaded * uvaGroundFacingResponse * uvaShadeDaylight;
if (uvaCurvedShadeCorrection > 0.0001) {
  vec3 uvaCurvedIndirectBefore = uvaIndirect;
  float uvaCurvedIndirectLum = dot(uvaCurvedIndirectBefore, vec3(0.2126, 0.7152, 0.0722));
  vec3 uvaCurvedDesaturatedIndirect = mix(uvaCurvedIndirectBefore, vec3(uvaCurvedIndirectLum), 0.16);
  vec3 uvaCurvedWarmIndirect = uvaCurvedDesaturatedIndirect * vec3(1.055, 1.008, 0.955);
  uvaIndirect = mix(uvaCurvedIndirectBefore, uvaCurvedWarmIndirect, clamp(uvaCurvedShadeCorrection * 0.72, 0.0, 0.72));
}

// Covered-walk open-edge sky/interreflection correction. It is intentionally
// evaluated after the existing rearward sky-occlusion gradient, so that
// occlusion remains intact while a separate local indirect transport term
// enters from the open colonnade edge. Down-facing plaster receives warm
// floor/ground bounce; up-facing herringbone receives restrained lateral
// sky/bounce; vertical columns/walls receive a smaller opening-oriented term.
// The scalar strength is exactly capped before the strip, shade, daylight,
// and camera-distance gates, making the correction zero in direct sun and
// exactly zero outside the measured strips.
float uvaCoveredWalkDaylight = 1.0 - uvaNightAmount * ${glslFloat(LAWN_COVERED_WALK_LIGHTING.nightSuppression)};
float uvaCoveredWalkDirectIrradianceLum = uvaDirectInputLum / max(uvaAlbedoLum, 0.045);
float uvaCoveredWalkShade = 1.0 - smoothstep(${glslFloat(LAWN_COVERED_WALK_LIGHTING.directShadeStart)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.directShadeEnd)}, uvaCoveredWalkDirectIrradianceLum);
if (uvaCoveredWalkStripMask > 0.0001 && uvaCoveredWalkShade > 0.0001 && uvaCoveredWalkDistanceFade > 0.0001 && uvaCoveredWalkDaylight > 0.0001) {
  vec3 uvaCoveredWalkNormal = normalize(vUvaWorldNormal);
  float uvaCoveredWalkDownFacing = smoothstep(0.18, 0.72, -uvaCoveredWalkNormal.y);
  float uvaCoveredWalkUpFacing = smoothstep(0.55, 0.86, uvaCoveredWalkNormal.y);
  float uvaCoveredWalkVerticalFacing = 1.0 - smoothstep(0.34, 0.78, abs(uvaCoveredWalkNormal.y));
  float uvaCoveredWalkSide = uvaCoveredWalkL >= 0.0 ? 1.0 : -1.0;
  vec2 uvaCoveredWalkOpenDirection = -uvaCoveredWalkSide * uvaCoveredWalkLateralDirection;
  float uvaCoveredWalkOpenness = clamp(dot(uvaCoveredWalkNormal.xz, uvaCoveredWalkOpenDirection), 0.0, 1.0);
  float uvaCoveredWalkVerticalOrientation = 0.35 + uvaCoveredWalkOpenness * 0.65;
  float uvaCoveredWalkCeilingStrength = uvaCoveredWalkDownFacing * mix(${glslFloat(LAWN_COVERED_WALK_LIGHTING.ceilingDeepStrength)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.ceilingOpenEdgeStrength)}, uvaCoveredWalkOpenEdge);
  float uvaCoveredWalkFloorStrength = uvaCoveredWalkUpFacing * mix(${glslFloat(LAWN_COVERED_WALK_LIGHTING.floorDeepStrength)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.floorOpenEdgeStrength)}, uvaCoveredWalkOpenEdge);
  float uvaCoveredWalkVerticalStrength = uvaCoveredWalkVerticalFacing * uvaCoveredWalkVerticalOrientation * mix(${glslFloat(LAWN_COVERED_WALK_LIGHTING.verticalDeepStrength)}, ${glslFloat(LAWN_COVERED_WALK_LIGHTING.verticalOpenEdgeStrength)}, uvaCoveredWalkOpenEdge);
  float uvaCoveredWalkUnclampedStrength = uvaCoveredWalkCeilingStrength + uvaCoveredWalkFloorStrength + uvaCoveredWalkVerticalStrength;
  float uvaCoveredWalkStrengthScale = uvaCoveredWalkUnclampedStrength > ${glslFloat(LAWN_COVERED_WALK_LIGHTING.maxTotalStrength)} ? ${glslFloat(LAWN_COVERED_WALK_LIGHTING.maxTotalStrength)} / max(uvaCoveredWalkUnclampedStrength, 0.0001) : 1.0;
  vec3 uvaCoveredWalkCeilingTint = mix(vec3(1.0), uvaBounceTint * 1.65, 0.58);
  // The sky vector is chromatic rather than a second occlusion factor: keep
  // its blue component restrained but do not double-count the roof shadow in
  // the tint magnitude.
  vec3 uvaCoveredWalkFloorTint = mix(mix(vec3(1.0), uvaShadeTint, 0.46), uvaBounceTint * 1.25, 0.2);
  vec3 uvaCoveredWalkVerticalTint = mix(uvaCoveredWalkFloorTint, uvaCoveredWalkCeilingTint, 0.32);
  vec3 uvaCoveredWalkIrradiance =
    uvaCoveredWalkCeilingTint * uvaCoveredWalkCeilingStrength +
    uvaCoveredWalkFloorTint * uvaCoveredWalkFloorStrength +
    uvaCoveredWalkVerticalTint * uvaCoveredWalkVerticalStrength;
  uvaIndirect += uvaAlbedo * uvaCoveredWalkIrradiance * uvaCoveredWalkStrengthScale * uvaCoveredWalkStripMask * uvaCoveredWalkShade * uvaCoveredWalkDistanceFade * uvaCoveredWalkDaylight;
}

// Concealed New Cabell bench lighting [I]: not a luminaire or emissive strip,
// but a continuous local indirect irradiance term on exact-owner recipient
// metadata. Chainage is continuous through support posts and cap joints; the
// asymmetric lateral core/spill uses the curved-walkway chain/lateral convention.
if (uvaBenchLightRole > 0.5) {
  float uvaBenchLateralOffset = uvaBenchLightPath.y - ${glslFloat(NEW_CABELL_BENCH_LIGHTING.lateralCenterMeters)};
  float uvaBenchLateralZero = uvaBenchLateralOffset < 0.0 ? ${glslFloat(NEW_CABELL_BENCH_LIGHTING.walkingZeroOffsetMeters)} : ${glslFloat(NEW_CABELL_BENCH_LIGHTING.plantingZeroOffsetMeters)};
  // Cheap exact-domain early-out: outside the open chain interval or beyond
  // the asymmetric zero offsets the smoothed mask is mathematically zero, so
  // broad curved-walkway recipients do not pay the smoothstep/orientation cost.
  if (uvaBenchLightPath.x > ${glslFloat(NEW_CABELL_BENCH_LIGHTING.chainageStartMeters)}
    && uvaBenchLightPath.x < ${glslFloat(NEW_CABELL_BENCH_LIGHTING.chainageEndMeters)}
    && abs(uvaBenchLateralOffset) < uvaBenchLateralZero) {
    float uvaBenchChainageMask = smoothstep(${glslFloat(NEW_CABELL_BENCH_LIGHTING.chainageStartMeters)}, ${glslFloat(NEW_CABELL_BENCH_LIGHTING.chainageStartMeters + NEW_CABELL_BENCH_LIGHTING.endpointFadeMeters)}, uvaBenchLightPath.x)
      * (1.0 - smoothstep(${glslFloat(NEW_CABELL_BENCH_LIGHTING.chainageEndMeters - NEW_CABELL_BENCH_LIGHTING.endpointFadeMeters)}, ${glslFloat(NEW_CABELL_BENCH_LIGHTING.chainageEndMeters)}, uvaBenchLightPath.x));
    float uvaBenchLateralMask = 1.0 - smoothstep(${glslFloat(NEW_CABELL_BENCH_LIGHTING.brightCoreHalfWidthMeters)}, uvaBenchLateralZero, abs(uvaBenchLateralOffset));
    float uvaBenchSpatialMask = uvaBenchChainageMask * uvaBenchLateralMask * uvaBenchLateralMask;
    float uvaBenchEveningGate = smoothstep(${glslFloat(NEW_CABELL_BENCH_LIGHTING.eveningAzimuthGateStart)}, ${glslFloat(NEW_CABELL_BENCH_LIGHTING.eveningAzimuthGateEnd)}, -uvaSunAzimuth.x);
    float uvaBenchTimeRamp = max(clamp(uvaNightAmount, 0.0, 1.0), clamp(uvaWarmLightAmount, 0.0, 1.0) * uvaBenchEveningGate);
    float uvaBenchRoleStrength = 0.0;
    float uvaBenchOrientationWeight = 0.0;
    if (uvaBenchLightRole < 1.5) {
      float uvaBenchUpFacing = smoothstep(0.55, 0.86, uvaWorldNormal.y);
      uvaBenchRoleStrength = ${glslFloat(NEW_CABELL_BENCH_LIGHTING.walkingSpillStrength)};
      uvaBenchOrientationWeight = uvaBenchUpFacing;
    } else if (uvaBenchLightRole < 2.5) {
      float uvaBenchUpFacing = smoothstep(0.55, 0.86, uvaWorldNormal.y);
      uvaBenchRoleStrength = 1.0;
      uvaBenchOrientationWeight = uvaBenchUpFacing;
    } else if (uvaBenchLightRole < 3.5) {
      float uvaBenchDownFacing = smoothstep(0.18, 0.72, -uvaWorldNormal.y);
      uvaBenchRoleStrength = ${glslFloat(NEW_CABELL_BENCH_LIGHTING.undersideStrength)};
      uvaBenchOrientationWeight = uvaBenchDownFacing;
    } else {
      float uvaBenchVerticalFacing = 1.0 - smoothstep(0.34, 0.78, abs(uvaWorldNormal.y));
      uvaBenchRoleStrength = ${glslFloat(NEW_CABELL_BENCH_LIGHTING.supportStrength)};
      uvaBenchOrientationWeight = uvaBenchVerticalFacing;
    }
    float uvaBenchIrradiance = min(
      ${glslFloat(NEW_CABELL_BENCH_LIGHTING.maxIrradiance)},
      uvaBenchSpatialMask * uvaBenchTimeRamp * uvaBenchOrientationWeight * uvaBenchRoleStrength * ${glslFloat(NEW_CABELL_BENCH_LIGHTING.peakIrradiance)}
    );
    uvaIndirect += uvaAlbedo * ${NEW_CABELL_BENCH_WARM_WHITE} * uvaBenchIrradiance;
  }
}

float uvaIndirectLum = dot(uvaIndirect, vec3(0.2126, 0.7152, 0.0722));
float uvaBounceMask = pow(clamp(1.0 - abs(uvaWorldNormal.y), 0.0, 1.0), 1.6);
uvaIndirect += uvaAlbedo * uvaBounceTint * uvaIndirectLum * uvaBounceMask * (0.2 + uvaGoldenAmount * 0.22);
vec3 uvaLit = uvaDirect + uvaIndirect;

// LOTL/event wash is deliberately an albedo-modulated indirect response in
// this shared shader, not a parallel dynamic-light system. Brick carries the
// strongest red response, warm white trim remains brighter but less saturated,
// and ground/slate receive only a small spill so the night sky and Lawn retain
// their dark event mood.
float uvaVerticalResponse = 1.0 - smoothstep(0.35, 0.82, abs(uvaWorldNormal.y));
float uvaTrimResponse = smoothstep(0.42, 0.66, uvaAlbedoLum) * (1.0 - smoothstep(0.14, 0.28, uvaChromaResponse));
float uvaLotlMaterialResponse = clamp(
  uvaBrickResponse * (0.5 + uvaVerticalResponse * 0.5) * 0.78 +
    uvaTrimResponse * (0.45 + uvaVerticalResponse * 0.55) * 0.62 +
    uvaSlateResponse * 0.22 + uvaGrassResponse * 0.08 + uvaAsphaltResponse * 0.12,
  0.0,
  1.0
);
uvaLit += uvaAlbedo * ${LOTL_WASH_COLOR} * uvaLotlWashAmount * uvaLotlMaterialResponse * ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.lotlWashStrength)};

vec3 uvaAlbedoHue = uvaAlbedo / uvaAlbedoLum;
float uvaLitLum = dot(uvaLit, vec3(0.2126, 0.7152, 0.0722));
vec3 uvaHueLit = uvaAlbedoHue * uvaLitLum;
vec3 uvaStylized = mix(uvaLit, uvaHueLit, 0.14);
float uvaStylizedLum = dot(uvaStylized, vec3(0.2126, 0.7152, 0.0722));
uvaStylized = max(vec3(0.0), mix(vec3(uvaStylizedLum), uvaStylized, 0.986));
vec3 uvaViewDirection = normalize(cameraPosition - vUvaWorldPosition);
float uvaRakingLight = 0.34 + uvaGoldenAmount * 0.58 + uvaWarmLightAmount * 0.1;
uvaStylized *= 1.0 + uvaSurfaceMicroRelief * uvaRakingLight;
float uvaGrazing = pow(clamp(1.0 - abs(dot(uvaWorldNormal, uvaViewDirection)), 0.0, 1.0), 2.15);
float uvaSheenAmount = uvaGrazing * uvaSurfaceGrazingSheen * (0.42 + uvaGoldenAmount * 0.95) * (1.0 - uvaNightAmount * 0.35);
vec3 uvaSheenTint = mix(uvaShadeTint, uvaSunTint, clamp(0.3 + uvaGoldenAmount * 0.46, 0.0, 1.0));
uvaStylized += uvaSheenTint * uvaSheenAmount * (0.35 + uvaAlbedoLum * 0.65);
vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;
`;

// Full facade solid is the only owner that can contain encoded shader-backing
// apertures. Keep the expensive view-dependent backing response out of the
// shared simple/minimal lighting path used by vegetation, water, props, and
// geometric panes; outside exact backing fragments the dynamic branch is cold.
const STYLIZED_OUTGOING_WITH_BACKING = STYLIZED_OUTGOING.replace(
  "vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;",
  `vec3 uvaBackingReflection = vec3(0.0);
if (uvaBackingGlassMask > 0.0001) {
  vec3 uvaBackingView = normalize(cameraPosition - vUvaWorldPosition);
  float uvaBackingFacing = abs(dot(uvaWorldNormal, uvaBackingView));
  vec2 uvaBackingAzimuth = uvaWorldNormal.xz / max(length(uvaWorldNormal.xz), 0.001);
  float uvaBackingSunward = max(dot(uvaBackingAzimuth, uvaSunAzimuth), 0.0);
  float uvaBackingVertical = 1.0 - smoothstep(0.35, 0.75, abs(uvaWorldNormal.y));
  float uvaBackingReflectance = uvaGlassReflectance(uvaBackingFacing, uvaBackingSunward, uvaNightAmount);
  float uvaBackingReflectVariation = ${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationBase)} + uvaBackingGlassReflectSeed * ${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationRange)};
  vec3 uvaBackingReflectionTint = mix(uvaShadeTint, uvaHorizonSun, clamp(uvaBackingSunward * 0.38 + uvaGoldenAmount * 0.12, 0.0, 1.0));
  uvaBackingReflection = uvaBackingReflectionTint * uvaBackingReflectance * uvaBackingReflectVariation * uvaBackingVertical * uvaBackingGlassMask;
}
uvaStylized += uvaBackingReflection;
vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;`,
);

const SURFACE_DETAIL_COLOR = /* glsl */ `
#include <color_fragment>
${COVERED_WALK_LIGHTING_INPUTS}
float uvaFacadeLane = 0.0;
vec2 uvaFacadeUv = vec2(0.0);
float uvaGeometricOpeningOwner = 0.0;
float uvaSuppressProceduralOpenings = 0.0;
float uvaSurfaceMicroRelief = 0.0;
float uvaSurfaceGrazingSheen = 0.0;
float uvaSurfaceBumpHeight = 0.0;
float uvaSurfaceBumpStrength = 0.0;
float uvaSkyOcclusion = 0.0;
vec3 uvaFacadeBrickTangentNormal = vec3(0.0, 0.0, 1.0);
float uvaFacadeBrickNormalWeight = 0.0;
float uvaFacadeBrickDetailWeight = 0.0;
float uvaFacadeBrickRoughness = 0.9;
vec3 uvaCentralPaverTangentNormal = vec3(0.0, 0.0, 1.0);
vec3 uvaCentralPaverWorldTangent = vec3(1.0, 0.0, 0.0);
vec3 uvaCentralPaverWorldBitangent = vec3(0.0, 0.0, 1.0);
float uvaCentralPaverNormalWeight = 0.0;
float uvaCentralPaverIndirectResidual = 0.0;
float uvaCurvedBluestoneIndirectResidual = 0.0;
float uvaBackingGlassMask = 0.0;
float uvaBackingGlassReflectSeed = 0.5;
float uvaOpeningIndex = 0.0;
float uvaMaterialIndex = 2.0;
float uvaConfidenceIndex = 3.0;
float uvaRooflineIndex = 5.0;
float uvaHeightQ = 0.0;
float uvaOpeningGridIndex = 0.0;
float uvaSeedUnit = 0.5;
float uvaCentralPaverLane = 0.0;
vec2 uvaCentralPaverPath = vec2(0.0);
float uvaCentralPaverRowCount = 0.0;
float uvaCentralPaverRowWidth = 0.0;
float uvaCentralPaverBrickLength = 0.0;
float uvaCentralPaverFieldHalf = 0.0;
float uvaCentralPaverHerringboneSubtype = 0.0;
// Curved-course bluestone and concealed bench-light ownership are decoded in
// the shared mode-independent lighting input above. Full detail consumes the
// same interpolated chainage/lateral coordinates for procedural mineral joints;
// simple/none receive the lighting/albedo transport without receiving that
// procedural detail.
// Central paver metadata lives in a negative-red integer range far above the
// facade range (facade magnitude <8192; paver magnitude >12288 plus row data).
// Green/blue remain small affine physical coordinates, so ordinary vertex-color
// interpolation preserves chainage/lateral through terrain-conformance splits.
if (uvaInputColor.r < -10000.0 && uvaCurvedBluestoneLane < 0.5 && uvaBenchLightRole < 0.5) {
  float uvaCentralPaverPacked = floor(-uvaInputColor.r + 0.5) - 12288.0;
  uvaCentralPaverRowCount = floor(uvaCentralPaverPacked / 16384.0);
  float uvaCentralPaverBrickUnitsPacked = uvaCentralPaverPacked - uvaCentralPaverRowCount * 16384.0;
  float uvaCentralPaverPackedSubtype = floor(uvaCentralPaverBrickUnitsPacked / 8192.0);
  float uvaCentralPaverBrickUnits = uvaCentralPaverBrickUnitsPacked - uvaCentralPaverPackedSubtype * 8192.0;
  if (uvaCentralPaverRowCount >= 3.5 && uvaCentralPaverRowCount <= 6.5 && uvaCentralPaverBrickUnits > 1000.0 && uvaCentralPaverBrickUnits < 8192.0 && uvaCentralPaverPackedSubtype < 1.5) {
    uvaCentralPaverLane = 1.0;
    uvaCentralPaverHerringboneSubtype = uvaCentralPaverPackedSubtype;
    uvaCentralPaverBrickLength = uvaCentralPaverBrickUnits / 10000.0;
    uvaCentralPaverRowWidth = uvaCentralPaverBrickLength * 0.5;
    uvaCentralPaverFieldHalf = uvaCentralPaverRowWidth * uvaCentralPaverRowCount * 0.5;
    uvaCentralPaverPath = uvaInputColor.gb;
    diffuseColor.rgb = ${CENTRAL_UNIT_PAVER_BASE_ALBEDO};
  }
}
if (uvaInputColor.r < -0.5 && uvaCentralPaverLane < 0.5 && uvaCurvedBluestoneLane < 0.5 && uvaBenchLightRole < 0.5) {
  uvaFacadeLane = 1.0;
  uvaFacadeUv = uvaInputColor.gb;
  // Facade metadata is split by numerical scale. The red channel carries only
  // height/grid/seed below 8192, so rasterizer interpolation roundoff cannot
  // cross its integer field boundaries. Discrete opening/material/confidence/
  // roofline digits ride in 64-meter guarded bands inside facade V; wall-mode
  // ownership remains far above them at a 65536 stride. Decoding recenters V
  // before any height, mortar, opening, or pixel-pitch calculation consumes it.
  float uvaWallMode = floor((uvaFacadeUv.y + 61440.0) / 65536.0);
  uvaGeometricOpeningOwner = mod(uvaWallMode, 2.0);
  uvaSuppressProceduralOpenings = step(2.0, uvaWallMode);
  uvaFacadeUv.y -= uvaWallMode * 65536.0;
  float uvaFacadeDetailCode = floor((48.0 - uvaFacadeUv.y) / 64.0);
  uvaFacadeUv.y += uvaFacadeDetailCode * 64.0;
  uvaRooflineIndex = floor(uvaFacadeDetailCode / 160.0);
  float uvaFacadeDetailRemainder = uvaFacadeDetailCode - uvaRooflineIndex * 160.0;
  uvaConfidenceIndex = floor(uvaFacadeDetailRemainder / 40.0);
  uvaFacadeDetailRemainder -= uvaConfidenceIndex * 40.0;
  uvaMaterialIndex = floor(uvaFacadeDetailRemainder / 8.0);
  uvaOpeningIndex = uvaFacadeDetailRemainder - uvaMaterialIndex * 8.0;
  float uvaMeta = floor(-uvaInputColor.r - 0.5);
  uvaHeightQ = uvaMetaField(uvaMeta, 64.0);
  uvaOpeningGridIndex = uvaMetaField(uvaMeta, 64.0);
  uvaSeedUnit = clamp(uvaMeta, 0.0, 1.0);
  float uvaWallHeight = max(uvaHeightQ * 0.5, 2.0);
  float uvaWallLift = clamp((uvaFacadeUv.y + 1.6) / (uvaWallHeight + 1.6), 0.0, 1.0);
  diffuseColor.rgb = uvaFacadeAlbedo(uvaMaterialIndex, uvaSeedUnit) * mix(0.82, 1.035, uvaWallLift);
}
if (uvaSurfaceDetail > 0.001) {
  vec3 uvaDetailNormal = normalize(vUvaWorldNormal);
  vec2 uvaDetailUv = abs(uvaDetailNormal.y) > 0.55
    ? vec2(vUvaWorldPosition.x * 0.86 - vUvaWorldPosition.z * 0.5, vUvaWorldPosition.x * 0.5 + vUvaWorldPosition.z * 0.86)
    : (abs(uvaDetailNormal.x) > abs(uvaDetailNormal.z) ? vec2(vUvaWorldPosition.z, vUvaWorldPosition.y) : vec2(vUvaWorldPosition.x, vUvaWorldPosition.y));
  if (uvaFacadeLane > 0.5) uvaDetailUv = uvaFacadeUv;
  float uvaDetailDistance = length(vUvaWorldPosition - cameraPosition);
  float uvaDetailPixelPitchX = fwidth(uvaDetailUv.x);
  float uvaDetailPixelPitchY = fwidth(uvaDetailUv.y);
  float uvaDetailPixelPitch = max(uvaDetailPixelPitchX, uvaDetailPixelPitchY);
  float uvaMacroFade = 1.0 - smoothstep(3.5, 9.0, uvaDetailPixelPitch);
  float uvaMidFade = (1.0 - smoothstep(120.0, 320.0, uvaDetailDistance)) * (1.0 - smoothstep(0.38, 1.15, uvaDetailPixelPitch));
  float uvaHighDetail = smoothstep(0.82, 0.96, uvaSurfaceDetail);
  float uvaFineFade = uvaHighDetail * (1.0 - smoothstep(32.0, 110.0, uvaDetailDistance)) * (1.0 - smoothstep(0.12, 0.34, uvaDetailPixelPitch));
  float uvaBrushFade = uvaHighDetail * (1.0 - smoothstep(8.0, 32.0, uvaDetailDistance)) * (1.0 - smoothstep(0.035, 0.11, uvaDetailPixelPitch));
  float uvaGritFade = uvaHighDetail * (1.0 - smoothstep(5.0, 22.0, uvaDetailDistance)) * (1.0 - smoothstep(0.018, 0.055, uvaDetailPixelPitch));
  float uvaCourseFade = uvaHighDetail * (1.0 - smoothstep(12.0, 42.0, uvaDetailDistance)) * (1.0 - smoothstep(0.018, 0.055, uvaDetailPixelPitch));
  float uvaDetailMacro = uvaValueNoise(uvaDetailUv * 0.024 + vec2(5.9, 1.7));
  float uvaDetailMiddle = uvaValueNoise(uvaDetailUv * 0.31 + vec2(7.1, 3.7));
  float uvaDetailFine = uvaDetailMiddle;
  float uvaDetailBrush = uvaDetailMiddle;
  float uvaDetailGrit = 0.5;
  float uvaCourseRelief = 1.0;
  if (uvaSurfaceDetail > 0.85) {
    if (uvaFineFade > 0.001) uvaDetailFine = uvaValueNoise(uvaDetailUv * 0.72 + vec2(2.3, 9.2));
    if (uvaBrushFade > 0.001) uvaDetailBrush = uvaValueNoise(uvaDetailUv * 1.9 + vec2(8.6, 4.4));
    if (uvaGritFade > 0.001) {
      vec2 uvaGritCell = mod(floor(uvaDetailUv * 6.5), 512.0);
      uvaDetailGrit = uvaHash12(uvaGritCell + vec2(11.7, 4.3));
    }
    if (uvaCourseFade > 0.001) {
      float uvaCoursePosition = uvaDetailUv.y * 12.0;
      float uvaCourseIndex = floor(uvaCoursePosition);
      float uvaCourseLine = smoothstep(0.86, 0.985, abs(fract(uvaCoursePosition) - 0.5) * 2.0);
      float uvaCourseTone = 0.972 + fract(uvaCourseIndex * 0.618033) * 0.045;
      uvaCourseRelief = uvaCourseTone - uvaCourseLine * 0.042;
    }
  }
  float uvaAggregateFineFade = uvaHighDetail * (1.0 - smoothstep(4.5, 18.0, uvaDetailDistance)) * (1.0 - smoothstep(0.006, 0.019, uvaDetailPixelPitch));
  float uvaAggregateMediumFade = uvaHighDetail * (1.0 - smoothstep(8.0, 32.0, uvaDetailDistance)) * (1.0 - smoothstep(0.012, 0.04, uvaDetailPixelPitch));
  float uvaAggregateCoarseFade = uvaHighDetail * (1.0 - smoothstep(16.0, 64.0, uvaDetailDistance)) * (1.0 - smoothstep(0.026, 0.14, uvaDetailPixelPitch));
  float uvaAggregateFine = 0.0;
  float uvaAggregateMedium = 0.0;
  float uvaAggregateCoarse = 0.0;
  if (uvaAggregateFineFade > 0.001) uvaAggregateFine = uvaAggregateSpeckle(uvaDetailUv, 49.0, vec2(13.7, 4.9), 0.5, 0.9) * uvaAggregateFineFade;
  if (uvaAggregateMediumFade > 0.001) uvaAggregateMedium = uvaAggregateSpeckle(uvaDetailUv, 23.0, vec2(5.1, 17.3), 0.55, 1.05) * uvaAggregateMediumFade;
  if (uvaAggregateCoarseFade > 0.001) uvaAggregateCoarse = uvaAggregateSpeckle(uvaDetailUv, 9.5, vec2(21.9, 8.3), 0.62, 1.3) * uvaAggregateCoarseFade;
  float uvaWalkingGrain = uvaAggregateFine * 0.5 + uvaAggregateMedium * 0.34 + uvaAggregateCoarse * 0.22;
  // Mineral pore occlusion is a separate sparse negative signal from the
  // signed aggregate grains above: cast stone, concrete, and pale trim have
  // tiny dark pores as well as mineral flecks. It stays pixel- and distance-
  // faded so the marks never become grunge or a readable repeating texture.
  float uvaVerticalMineralPoreFade = uvaHighDetail
    * (1.0 - smoothstep(4.0, 16.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.007, 0.022, uvaDetailPixelPitch))
    * (1.0 - smoothstep(0.45, 0.75, abs(uvaDetailNormal.y)));
  float uvaHardscapePoreFade = uvaHighDetail
    * (1.0 - smoothstep(5.0, 20.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.008, 0.026, uvaDetailPixelPitch))
    * smoothstep(0.72, 0.94, uvaDetailNormal.y);
  float uvaMineralPore = 0.0;
  float uvaHardscapePore = 0.0;
  if (max(uvaVerticalMineralPoreFade, uvaHardscapePoreFade) > 0.001) {
    float uvaPoreShape = -abs(uvaAggregateSpeckle(uvaDetailUv, 37.0, vec2(31.7, 12.9), 0.32, 0.72));
    uvaMineralPore = uvaPoreShape * uvaVerticalMineralPoreFade;
    uvaHardscapePore = uvaPoreShape * uvaHardscapePoreFade;
  }
  float uvaCameraDistance = uvaDetailDistance;
  float uvaMicroDetailFade = 1.0 - smoothstep(24.0, 72.0, uvaCameraDistance);
  float uvaNearDetailFade = 1.0 - smoothstep(70.0, 220.0, uvaCameraDistance);
  float uvaMidDetailFade = 1.0 - smoothstep(190.0, 540.0, uvaCameraDistance);
  float uvaMacroNoise = mix(0.5, uvaDetailMacro, smoothstep(0.18, 0.55, uvaSurfaceDetail));
  float uvaMacroCentered = (uvaMacroNoise - 0.5) * uvaMacroFade;
  float uvaMiddleCentered = (uvaDetailMiddle - 0.5) * uvaMidFade;
  float uvaFineCentered = (uvaDetailFine - 0.5) * uvaFineFade;
  float uvaBrushCentered = (uvaDetailBrush - 0.5) * uvaBrushFade;
  float uvaGritCentered = (uvaDetailGrit - 0.5) * uvaGritFade;
  float uvaDetailNoise = clamp(0.5 + uvaMacroCentered * 0.5 + uvaMiddleCentered * 0.34 + uvaFineCentered * 0.16, 0.0, 1.0);
  vec3 uvaBase = diffuseColor.rgb;
  float uvaLuma = dot(uvaBase, vec3(0.2126, 0.7152, 0.0722));
  float uvaRedEdge = uvaBase.r - max(uvaBase.g, uvaBase.b);
  float uvaBlueEdge = uvaBase.b - max(uvaBase.r, uvaBase.g);
  float uvaMaxChannel = max(uvaBase.r, max(uvaBase.g, uvaBase.b));
  float uvaChroma = uvaMaxChannel - min(uvaBase.r, min(uvaBase.g, uvaBase.b));
  float uvaVertical = 1.0 - smoothstep(0.45, 0.75, abs(uvaDetailNormal.y));
  float uvaUpFacing = smoothstep(0.2, 0.72, uvaDetailNormal.y);
  float uvaGroundFacing = smoothstep(0.55, 0.86, uvaDetailNormal.y);
  float uvaHardscapeUpFacing = smoothstep(0.72, 0.94, uvaDetailNormal.y);
  float uvaGreenRatio = uvaBase.g / max(max(uvaBase.r, uvaBase.b), 0.0001) - 1.0;
  float uvaRedGreenRatio = uvaBase.r / max(uvaBase.g, 0.0001);
  float uvaBrickHue = smoothstep(2.5, 3.3, uvaRedGreenRatio)
    * (1.0 - smoothstep(5.2, 6.2, uvaRedGreenRatio));
  // Fired-clay ownership is hue-direction keyed to the exact brick palette
  // rather than absolute red-edge/chroma magnitude. Uniform face tints scale
  // all channels together and previously erased ownership on shaded masonry;
  // normalized hue directions are invariant to that physical tinting while
  // remaining far from mulch/soil hues. A red/green ratio guard is a second
  // independent soil/autumn-leaf exclusion.
  vec3 uvaBaseHueDirection = uvaBase / max(length(uvaBase), 0.0001);
  float uvaBrickPaletteDistance = min(
    distance(uvaBaseHueDirection, normalize(${FACADE_BRICK_ALBEDO})),
    distance(uvaBaseHueDirection, normalize(${FACADE_BRICK_DARK_ALBEDO}))
  );
  float uvaBrickPaletteKey = 1.0 - smoothstep(0.025, 0.055, uvaBrickPaletteDistance);
  float uvaBrickRatioGuard = smoothstep(2.35, 2.65, uvaRedGreenRatio) * (1.0 - smoothstep(5.1, 6.1, uvaRedGreenRatio));
  float uvaBrickMask = uvaBrickPaletteKey * uvaBrickRatioGuard * uvaVertical;
  float uvaVegetationMask = smoothstep(0.04, 0.16, uvaGreenRatio) * (0.35 + 0.65 * smoothstep(0.25, 0.75, uvaDetailNormal.y));
  // New Cabell's courtyard shrubs are woody/leafy planting, not mown turf.
  // Exact positive color-family keys plus the tight court envelope keep this
  // ownership narrow despite the deterministic tint variation on individual
  // mound facets. The mask preserves the shrub albedo family while excluding
  // it from the turf-color compression/cascade below.
  float uvaNewCabellCourtRegion = smoothstep(-162.2, -161.7, vUvaWorldPosition.x)
    * (1.0 - smoothstep(-116.8, -116.3, vUvaWorldPosition.x))
    * smoothstep(315.3, 315.8, vUvaWorldPosition.z)
    * (1.0 - smoothstep(339.7, 340.2, vUvaWorldPosition.z));
  float uvaNewCabellPlantNearestKey = min(
    min(distance(uvaInputColor, ${NEW_CABELL_COURTYARD_PLANT_LOW_ALBEDO}), distance(uvaInputColor, ${NEW_CABELL_COURTYARD_PLANT_MID_ALBEDO})),
    min(distance(uvaInputColor, ${NEW_CABELL_COURTYARD_PLANT_HIGH_ALBEDO}), distance(uvaInputColor, ${NEW_CABELL_COURTYARD_PLANT_DORMANT_ALBEDO}))
  );
  float uvaNewCabellPlantKey = 1.0 - smoothstep(0.026, 0.052, uvaNewCabellPlantNearestKey);
  float uvaNewCabellPlantingMask = uvaNewCabellPlantKey * uvaNewCabellCourtRegion * uvaVegetationMask;
  float uvaGlassMask = smoothstep(0.018, 0.04, uvaBlueEdge);
  float uvaNeutral = 1.0 - smoothstep(0.15, 0.23, uvaChroma);
  float uvaMidLuma = smoothstep(0.025, 0.065, uvaLuma) * (1.0 - smoothstep(0.6, 0.76, uvaLuma));
  float uvaSoilMask = smoothstep(0.035, 0.07, uvaLuma) * (1.0 - smoothstep(0.24, 0.31, uvaLuma))
    * smoothstep(0.04, 0.085, uvaChroma) * (1.0 - smoothstep(0.1, 0.28, uvaGreenRatio))
    * uvaGroundFacing * (1.0 - max(uvaBrickMask, uvaGlassMask));
  float uvaAsphaltBlue = smoothstep(0.008, 0.016, uvaBlueEdge) * (1.0 - smoothstep(0.03, 0.046, uvaBlueEdge));
  float uvaAsphaltLuma = smoothstep(0.052, 0.068, uvaLuma) * (1.0 - smoothstep(0.105, 0.13, uvaLuma));
  float uvaAsphaltMask = uvaAsphaltBlue * uvaAsphaltLuma * (1.0 - smoothstep(0.034, 0.05, uvaChroma)) * uvaHardscapeUpFacing * (1.0 - uvaGlassMask);
  // Warm cast concrete/cement is a distinct high-luma pavement case. Pale warm
  // concrete (for example linearized sRGB 0xf0e4c8: luma about 0.782, red edge
  // about 0.096, red/green ratio about 1.123) is both above the neutral mineral
  // luma gate and far below the red brick ratio, so without this general mask it
  // falls through every aggregate/pore/binder response. The hue gates are
  // deliberately narrow: white painted trim/columns have much less blue
  // suppression (lower red/blue ratio), brick is much redder, vegetation/soil/
  // asphalt/glass are excluded by
  // hue, luma, orientation, and the owning masks. Only strongly up-facing
  // pavement receives the cast-cement finish; vertical cast-in-place concrete
  // would need separate evidence and is intentionally not claimed here.
  float uvaWarmCastConcreteRedEdge = smoothstep(0.068, 0.092, uvaRedEdge) * (1.0 - smoothstep(0.14, 0.2, uvaRedEdge));
  float uvaWarmCastConcreteLuma = smoothstep(0.66, 0.76, uvaLuma) * (1.0 - smoothstep(0.9, 0.985, uvaLuma));
  float uvaWarmCastConcreteChroma = smoothstep(0.16, 0.24, uvaChroma) * (1.0 - smoothstep(0.36, 0.5, uvaChroma));
  float uvaRedBlueRatio = uvaBase.r / max(uvaBase.b, 0.0001);
  float uvaWarmCastConcreteRatio = smoothstep(1.075, 1.1, uvaRedGreenRatio) * (1.0 - smoothstep(1.18, 1.3, uvaRedGreenRatio));
  float uvaWarmCastConcreteBlueSuppression = smoothstep(1.32, 1.42, uvaRedBlueRatio) * (1.0 - smoothstep(1.65, 1.9, uvaRedBlueRatio));
  float uvaWarmCastConcreteMask = uvaWarmCastConcreteRedEdge * uvaWarmCastConcreteLuma * uvaWarmCastConcreteChroma * uvaWarmCastConcreteRatio * uvaWarmCastConcreteBlueSuppression
    * uvaHardscapeUpFacing
    * (1.0 - max(max(uvaBrickMask, uvaVegetationMask), uvaGlassMask))
    * (1.0 - uvaAsphaltMask) * (1.0 - uvaSoilMask);
  float uvaEncodedPaintedTrimMask = uvaFacadeLane * step(0.5, uvaMaterialIndex) * (1.0 - step(1.5, uvaMaterialIndex));
  float uvaPaintedTrimLuma = smoothstep(0.5, 0.64, uvaLuma) * (1.0 - smoothstep(0.88, 0.98, uvaLuma));
  float uvaPaintedTrimMask = max(
    uvaEncodedPaintedTrimMask,
    uvaNeutral * uvaPaintedTrimLuma * uvaVertical
      * (1.0 - max(max(uvaBrickMask, uvaVegetationMask), uvaGlassMask))
      * (1.0 - max(uvaAsphaltMask, uvaSoilMask))
  );
  float uvaMineralMask = uvaNeutral * uvaMidLuma * (0.3 + 0.7 * uvaUpFacing)
    * (1.0 - max(max(uvaBrickMask, uvaVegetationMask), uvaGlassMask))
    * (1.0 - uvaAsphaltMask) * (1.0 - uvaSoilMask * 0.55);

  // Narrow positive-color Commerce court ownership keys. The exact hex colors
  // are reserved for this lane, and a conservative world-space court envelope
  // is a second independent gate: even a future accidental hex reuse elsewhere
  // cannot activate herringbone outside the Cobb/Shumway mineral court.
  float uvaCommerceCourtRegion = smoothstep(15.2, 15.7, vUvaWorldPosition.x)
    * (1.0 - smoothstep(56.2, 56.8, vUvaWorldPosition.x))
    * smoothstep(335.7, 336.2, vUvaWorldPosition.z)
    * (1.0 - smoothstep(364.7, 365.3, vUvaWorldPosition.z));
  float uvaCommerceBrickKey = 1.0 - smoothstep(0.004, 0.016, distance(uvaInputColor, ${linearColorGlsl(COMMERCE_COURT_BRICK_HEX)}));
  float uvaCommerceSlabKey = 1.0 - smoothstep(0.004, 0.016, distance(uvaInputColor, ${linearColorGlsl(COMMERCE_COURT_SLAB_HEX)}));
  float uvaCommerceRetainingKey = 1.0 - smoothstep(0.004, 0.016, distance(uvaInputColor, ${linearColorGlsl(COMMERCE_RETAINING_BRICK_HEX)}));
  float uvaCommerceRetainingMask = uvaCommerceRetainingKey * uvaCommerceCourtRegion * uvaVertical;
  float uvaCommerceBrickMask = uvaCommerceBrickKey * uvaCommerceCourtRegion * uvaHardscapeUpFacing;
  float uvaCommerceSlabMask = uvaCommerceSlabKey * uvaCommerceCourtRegion * uvaHardscapeUpFacing;
  // Positive exact-color ownership for the already emitted target mortar
  // ribbons. Field ownership is stricter still: the negative-red affine metadata
  // lane decoded before the facade branch. Neither key is a broad red-hue mask.
  float uvaCentralPaverMortarKey = 1.0 - smoothstep(0.0024, 0.004, distance(uvaInputColor, ${CENTRAL_UNIT_PAVER_MORTAR_ALBEDO}));
  float uvaCentralPaverMortarMask = uvaCentralPaverMortarKey * uvaHardscapeUpFacing * (1.0 - uvaFacadeLane) * (1.0 - uvaCentralPaverLane);
  float uvaCentralPaverMicroRelief = 0.0;
  float uvaCurvedBluestoneMicroRelief = 0.0;
  // Retaining arrises reuse the repository's existing brick-unit/mortar/course
  // response rather than adding geometric brick courses, another material, or
  // a barcode-like overlay. Exact color, court envelope, and vertical-normal
  // ownership all gate the transfer into the general brick mask.
  uvaBrickMask = max(uvaBrickMask, uvaCommerceRetainingMask);
  float uvaCommerceJointCoverage = 0.0;
  float uvaCommerceMicroRelief = 0.0;

  // Derived from the measured OSM Lawn axis used by the world generator
  // (origin [-0.0388, 0.4449], direction [-0.3916, 0.9201]). The same axis
  // already owns the continuous mowing-lane response below; here it also
  // supplies a narrow analytic covered-walk sky-visibility approximation.
  vec2 uvaLawnAxisOrigin = vec2(-0.03877, 0.44485);
  vec2 uvaLawnAxisDirection = vec2(-0.391635, 0.920121);
  vec2 uvaLawnRelative = vUvaWorldPosition.xz - uvaLawnAxisOrigin;
  float uvaLawnT = dot(uvaLawnRelative, uvaLawnAxisDirection);
  // Lateral position uses the same orientation as the world generator's
  // axisCoords (l = rx * dz - rz * dx) so the continuous mowing lanes below
  // stay in phase with the terrain vertex-color lanes; the colonnade response
  // only consumes abs(l) and the unchanged axial coordinate.
  float uvaLawnL = dot(uvaLawnRelative, vec2(uvaLawnAxisDirection.y, -uvaLawnAxisDirection.x));
  float uvaLawnLongitudinal = smoothstep(22.0, 30.0, uvaLawnT) * (1.0 - smoothstep(304.0, 312.0, uvaLawnT));
  float uvaLawnCorridorMask = uvaLawnLongitudinal * (1.0 - smoothstep(43.0, 52.0, abs(uvaLawnL)));
  float uvaLawnMask = uvaLawnCorridorMask * uvaGroundFacing * uvaVegetationMask;

  // Restrained analytic sky visibility/contact response. No bitmap or uniform
  // AO is involved: the term is nonzero only inside the measured long covered-
  // walk strips (or at the authored base of an encoded facade), is driven by
  // surface normal plus height/depth gradients, is clamped, and fades with
  // camera distance. The colonnade terrain profile is a smooth low-order
  // approximation of the terrain-following centerline; its purpose is only a
  // conservative contact falloff, not terrain reconstruction. Depth is measured
  // inward from the open Lawn-facing edge, so ceilings darken toward the rear
  // wall rather than receiving a flat dark band.
  float uvaColonnadeLongitudinal = smoothstep(6.0, 12.0, uvaLawnT) * (1.0 - smoothstep(198.0, 206.0, uvaLawnT));
  float uvaColonnadeAbsL = abs(uvaLawnL);
  float uvaColonnadeStripMask = uvaColonnadeLongitudinal
    * smoothstep(27.2, 28.8, uvaColonnadeAbsL)
    * (1.0 - smoothstep(34.2, 36.0, uvaColonnadeAbsL));
  // Positive/negative l are east/west, while abs(l) increases outward from the
  // open Lawn edge toward the rear wall on both sides. Depth therefore must not
  // be sign-flipped per side: zero at the column/opening line, maximum beside
  // the rear wall.
  float uvaColonnadeDepth = clamp(uvaColonnadeAbsL - 29.45, 0.0, 3.0);
  float uvaColonnadeDepthOcclusion = smoothstep(0.25, 2.45, uvaColonnadeDepth);
  float uvaApproxColonnadeGrade = 0.15
    + smoothstep(12.0, 42.0, uvaLawnT)
    - smoothstep(92.0, 112.0, uvaLawnT)
    - 1.1 * smoothstep(175.0, 198.0, uvaLawnT);
  float uvaHeightAboveApproxGrade = max(vUvaWorldPosition.y - uvaApproxColonnadeGrade, 0.0);
  float uvaVerticalSurface = 1.0 - smoothstep(0.34, 0.78, abs(uvaDetailNormal.y));
  float uvaDownFacingSurface = smoothstep(0.18, 0.72, -uvaDetailNormal.y);
  float uvaBaseContact = (1.0 - smoothstep(0.06, 0.82, uvaHeightAboveApproxGrade)) * uvaVerticalSurface;
  float uvaCapitalContact = smoothstep(2.42, 2.86, uvaHeightAboveApproxGrade)
    * (1.0 - smoothstep(3.04, 3.32, uvaHeightAboveApproxGrade)) * uvaVerticalSurface;
  float uvaFacadeBaseContact = uvaFacadeLane * (1.0 - smoothstep(0.04, 0.72, uvaFacadeUv.y)) * step(-0.25, uvaFacadeUv.y) * uvaVertical;
  float uvaContactDistanceFade = 1.0 - smoothstep(45.0, 120.0, uvaDetailDistance);
  float uvaColonnadeSkyOcclusion = (
    uvaDownFacingSurface * uvaColonnadeDepthOcclusion * 0.22 +
    uvaGroundFacing * uvaColonnadeDepthOcclusion * 0.1 +
    uvaBaseContact * 0.16 + uvaCapitalContact * 0.1
  ) * uvaColonnadeStripMask;
  uvaSkyOcclusion = clamp((uvaColonnadeSkyOcclusion + uvaFacadeBaseContact * 0.11) * uvaContactDistanceFade, 0.0, 0.3);
  vec3 uvaGray = vec3(uvaLuma);
  vec3 uvaDetailColor = uvaBase;
  vec3 uvaBrickColor = uvaGray + (uvaBase - uvaGray) * (0.78 + uvaDetailNoise * 0.14);
  uvaBrickColor *= 0.94 + uvaDetailNoise * 0.1;
  uvaBrickColor *= mix(1.0, uvaCourseRelief, uvaBrickMask * uvaCourseFade);
  // Brick-unit finish at a restrained measured walking scale. UVA Georgian/
  // Jeffersonian brickwork reads as individual fired units only near the
  // walker: approximately 82 mm courses with 240 mm stretcher units and a
  // half-unit running bond. The unit tone and warm/cool variation are zero-
  // mean cell hashes rather than a bitmap, while the mortar lines use the
  // pixel-coverage helper so close joints are legible without turning into
  // distant corduroy or broad facade darkening.
  float uvaBrickCourseHeight = 0.082;
  float uvaBrickUnitLength = 0.24;
  // Horizontal bed joints and stretcher-length vertical joints resolve
  // independently on oblique facades. Using the max pixel pitch for every term
  // incorrectly erases still-legible horizontal courses as soon as the wall
  // turns away from the walker, which is why courtyard brick read as flat
  // orange despite measured-course machinery. Unit-tone ownership uses the
  // pixel-area pitch so compressed but still visible bricks keep restrained
  // tonal separation; bed-course ownership depends on vertical pitch alone.
  float uvaBrickDetailAreaPitch = sqrt(max(uvaDetailPixelPitchX * uvaDetailPixelPitchY, 0.0000001));
  float uvaBrickDetailFade = uvaBrickMask * uvaMicroDetailFade * (1.0 - smoothstep(0.018, 0.065, uvaBrickDetailAreaPitch));
  float uvaBrickCourseDetailFade = uvaBrickMask * uvaMicroDetailFade * (1.0 - smoothstep(0.018, 0.055, uvaDetailPixelPitchY));
  // Stretcher-length vertical joints alias into continuous barcode columns
  // well before the 82 mm bed courses do. Fade that directional term earlier;
  // the horizontal courses and near-field running-bond units remain intact.
  float uvaBrickVerticalDetailFade = uvaBrickMask * uvaMicroDetailFade * (1.0 - smoothstep(0.012, 0.038, uvaDetailPixelPitchX));
  float uvaBrickMortarCoverage = 0.0;
  float uvaBrickMortarVerticalCoverage = 0.0;
  // Exact metadata ownership for the photographic donor is independent of
  // positive-color hue inference. It is computed before the procedural brick
  // branch so an encoded brick facade cannot lose donor ownership merely
  // because a future palette/confidence term moves outside the hue heuristic.
  float uvaEncodedBrickVertical = 1.0 - smoothstep(0.24, 0.48, abs(uvaDetailNormal.y));
  float uvaEncodedFacadeBrick = uvaFacadeLane
    * (1.0 - step(0.5, uvaMaterialIndex))
    * uvaEncodedBrickVertical
    * uvaFacadeBrickAtlasActive;
  float uvaFacadeBrickEvidenceScale = uvaConfidenceIndex < 1.5 ? 1.0 : (uvaConfidenceIndex < 2.5 ? 0.62 : 0.18);
  float uvaFacadeBrickTextureFade = uvaEncodedFacadeBrick
    * uvaFacadeBrickEvidenceScale
    * smoothstep(0.38, 0.68, uvaSurfaceDetail)
    * uvaMicroDetailFade
    * (1.0 - smoothstep(0.016, 0.058, uvaBrickDetailAreaPitch));
  if (max(uvaFacadeBrickTextureFade, max(uvaBrickDetailFade, max(uvaBrickCourseDetailFade, uvaBrickVerticalDetailFade))) > 0.001) {
    vec2 uvaBrickOrientationSalt = abs(uvaDetailNormal.x) > abs(uvaDetailNormal.z) ? vec2(3.7, 11.2) : vec2(17.1, 5.3);
    float uvaBrickCourseCoordinate = uvaDetailUv.y / uvaBrickCourseHeight;
    float uvaBrickCourseIndex = floor(uvaBrickCourseCoordinate);
    float uvaBrickBondOffset = mod(uvaBrickCourseIndex + 1000.0, 2.0) * uvaBrickUnitLength * 0.5;
    float uvaBrickUnitCoordinate = (uvaDetailUv.x + uvaBrickBondOffset) / uvaBrickUnitLength;
    float uvaBrickUnitIndex = floor(uvaBrickUnitCoordinate);
    vec2 uvaBrickUnitCell = vec2(uvaBrickUnitIndex, uvaBrickCourseIndex) + uvaBrickOrientationSalt;
    float uvaBrickUnitToneSeed = uvaHash12(uvaBrickUnitCell * 1.618034 + vec2(4.7, 9.1));
    float uvaBrickUnitWarmthSeed = uvaHash12(uvaBrickUnitCell.yx * 2.317 + vec2(13.3, 2.6));
    float uvaBrickUnitTone = 0.945 + uvaBrickUnitToneSeed * 0.11;
    float uvaBrickUnitWarmth = (uvaBrickUnitWarmthSeed - 0.5) * 0.052;
    vec3 uvaBrickUnitColor = uvaBrickColor * vec3(
      uvaBrickUnitTone * (1.0 + uvaBrickUnitWarmth),
      uvaBrickUnitTone,
      uvaBrickUnitTone * (1.0 - uvaBrickUnitWarmth * 0.62)
    );
    uvaBrickColor = mix(uvaBrickColor, uvaBrickUnitColor, uvaBrickDetailFade);
    uvaBrickMortarCoverage = uvaPeriodicBoxCoverage(uvaDetailUv.y, uvaBrickCourseHeight, 0.005, uvaDetailPixelPitchY);
    uvaBrickMortarVerticalCoverage = uvaPeriodicBoxCoverage(uvaDetailUv.x + uvaBrickBondOffset, uvaBrickUnitLength, 0.005, uvaDetailPixelPitchX);
    float uvaBrickMortarHorizontal = clamp(uvaBrickMortarCoverage, 0.0, 1.0) * uvaBrickCourseDetailFade;
    float uvaBrickMortarVertical = clamp(uvaBrickMortarVerticalCoverage, 0.0, 1.0) * uvaBrickVerticalDetailFade;
    // Low retaining arrises are often seen in shade and have only a handful
    // of courses; keep the same mortar color/scale as facades but retain a
    // slightly stronger horizontal-course signal inside their exact owned
    // mask. This is a narrow visibility correction, not a second masonry
    // system or a barcode overlay.
    uvaBrickColor = mix(uvaBrickColor, vec3(0.34, 0.295, 0.235), uvaBrickMortarHorizontal * (0.24 + uvaCommerceRetainingMask * 0.08));
    uvaBrickColor = mix(uvaBrickColor, vec3(0.34, 0.295, 0.235), uvaBrickMortarVertical * 0.2);

    // R1FACADE2 exact-owner photographic mineral detail. Ownership is the
    // decoded negative-red facade lane plus material index zero plus a vertical
    // facade normal; the positive-hue brick mask remains only the procedural
    // ownership path and is never used to opt other brick into the donor. The
    // donor is sampled inside the already computed 0.240 m x 0.082 m running-
    // bond cell, so it cannot introduce a second wall-scale lattice.
    if (uvaFacadeBrickTextureFade > 0.0005) {
      float uvaFacadeVariantOffset = floor(uvaSeedUnit * 15.999)
        + uvaOpeningGridIndex * 3.0
        + (abs(uvaDetailNormal.x) > abs(uvaDetailNormal.z) ? 5.0 : 11.0);
      float uvaFacadeBrickVariant = mod(uvaBrickUnitIndex * 5.0 + uvaBrickCourseIndex * 7.0 + uvaFacadeVariantOffset, 16.0);
      vec2 uvaFacadeBrickCell = vec2(mod(uvaFacadeBrickVariant, 4.0), floor(uvaFacadeBrickVariant / 4.0));
      vec2 uvaFacadeBrickLocal = vec2(fract(uvaBrickUnitCoordinate), fract(uvaBrickCourseCoordinate));
      // The atlas cells are already mortar-free brick interiors. A fixed
      // interior inset keeps bilinear samples away from unrelated neighboring
      // variants while still spanning essentially the full procedural unit;
      // donor texel edges therefore never become masonry joints.
      vec2 uvaFacadeBrickDonorLocal = vec2(0.035, 0.055) + uvaFacadeBrickLocal * vec2(0.93, 0.89);
      vec2 uvaFacadeBrickAtlasUv = (uvaFacadeBrickCell * vec2(128.0, 64.0) + uvaFacadeBrickDonorLocal * vec2(128.0, 64.0)) / vec2(1024.0, 256.0);
      vec4 uvaFacadeBrickColorSample = texture2D(uvaFacadeBrickPackedAtlas, uvaFacadeBrickAtlasUv);
      vec4 uvaFacadeBrickNormalAoSample = texture2D(uvaFacadeBrickPackedAtlas, uvaFacadeBrickAtlasUv + vec2(0.5, 0.0));
      vec3 uvaFacadeBrickPhoto = uvaDecodeSrgb(uvaFacadeBrickColorSample.rgb);
      float uvaFacadeBrickPhotoLum = max(dot(uvaFacadeBrickPhoto, vec3(0.2126, 0.7152, 0.0722)), 0.025);
      // Offline grading mean-normalizes donor interiors to the UVA brick
      // family. Divide by that measured mean so the donor contributes signed
      // mineral luminance/chroma residual rather than palette, exposure, or
      // wall-scale staining; existing deterministic unit tone and warmth stay
      // authoritative underneath it.
      float uvaFacadeBrickLumRatio = clamp(1.0 + (uvaFacadeBrickPhotoLum / 0.1257 - 1.0) * 1.9, 0.78, 1.22);
      vec3 uvaFacadeBrickChromaRatio = clamp(uvaFacadeBrickPhoto / vec3(0.2986, 0.0817, 0.0521), 0.84, 1.16);
      vec3 uvaFacadeBrickModulation = mix(vec3(uvaFacadeBrickLumRatio), uvaFacadeBrickChromaRatio, 0.32);
      float uvaFacadeBrickMortarInterior = 1.0 - clamp(max(uvaBrickMortarCoverage, uvaBrickMortarVerticalCoverage) * 1.65, 0.0, 1.0);
      float uvaFacadeBrickDetailMask = uvaFacadeBrickTextureFade * uvaFacadeBrickMortarInterior;
      float uvaFacadeBrickAoRatio = clamp(1.0 + (uvaFacadeBrickNormalAoSample.a - 0.956) * 0.65, 0.92, 1.05);
      vec3 uvaFacadeBrickPhotographicColor = uvaBrickColor * uvaFacadeBrickModulation * uvaFacadeBrickAoRatio;
      uvaBrickColor = mix(uvaBrickColor, uvaFacadeBrickPhotographicColor, uvaFacadeBrickDetailMask);
      vec3 uvaFacadeBrickSampleNormal = uvaFacadeBrickNormalAoSample.rgb * 2.0 - 1.0;
      uvaFacadeBrickTangentNormal = normalize(vec3(uvaFacadeBrickSampleNormal.xy * 0.42, max(uvaFacadeBrickSampleNormal.z, 0.42)));
      uvaFacadeBrickNormalWeight = uvaFacadeBrickDetailMask;
      uvaFacadeBrickDetailWeight = uvaFacadeBrickDetailMask;
      uvaFacadeBrickRoughness = uvaFacadeBrickColorSample.a;
    }
  }
  // Mid-range brick cascade octave. The close per-unit/mortar carrier above
  // correctly minifies away, but real fired-clay facades retain restrained
  // course-group shadowing and multi-unit tonal clustering at walking
  // distances. Horizontal course rhythm resolves with vertical pixel pitch,
  // while two-dimensional tone clustering integrates over the pixel area;
  // using the maximum pitch for both would erase the entire cascade on the
  // oblique courtyard walls. Every component remains albedo-zero-mean and is
  // exactly zero outside the pixel-pitch band mirrored by brickMidBandWeight.
  float uvaBrickMidCourseWeight = smoothstep(0.02, ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.brickMidBandInnerPixelPitch)}, uvaDetailPixelPitchY)
    * (1.0 - smoothstep(${glslFloat(MATERIAL_RESPONSE_CALIBRATION.brickMidBandOuterPixelPitch)}, ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.brickMidBandZeroPixelPitch)}, uvaDetailPixelPitchY));
  float uvaBrickMidAreaPitch = sqrt(max(uvaDetailPixelPitchX * uvaDetailPixelPitchY, 0.0000001));
  float uvaBrickMidClusterWeight = smoothstep(0.02, ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.brickMidBandInnerPixelPitch)}, uvaBrickMidAreaPitch)
    * (1.0 - smoothstep(${glslFloat(MATERIAL_RESPONSE_CALIBRATION.brickMidBandOuterPixelPitch)}, ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.brickMidBandZeroPixelPitch)}, uvaBrickMidAreaPitch));
  float uvaBrickMidDistanceFade = 1.0 - smoothstep(42.0, 95.0, uvaDetailDistance);
  float uvaBrickMidCourseFade = uvaBrickMask * uvaBrickMidCourseWeight * uvaBrickMidDistanceFade;
  float uvaBrickMidClusterFade = uvaBrickMask * uvaBrickMidClusterWeight * uvaBrickMidDistanceFade;
  if (max(uvaBrickMidCourseFade, uvaBrickMidClusterFade) > 0.001) {
    vec2 uvaBrickMidOrientationSalt = abs(uvaDetailNormal.x) > abs(uvaDetailNormal.z) ? vec2(23.7, 9.2) : vec2(7.1, 19.3);
    float uvaBrickMidCourseCoordinate = uvaDetailUv.y / (uvaBrickCourseHeight * 3.0);
    float uvaBrickMidCourseIndex = floor(uvaBrickMidCourseCoordinate);
    float uvaBrickMidUnitCoordinate = uvaDetailUv.x / (uvaBrickUnitLength * 3.0) + mod(uvaBrickMidCourseIndex + 1000.0, 2.0) * 0.5;
    float uvaBrickMidUnitIndex = floor(uvaBrickMidUnitCoordinate);
    vec2 uvaBrickMidCell = vec2(uvaBrickMidUnitIndex, uvaBrickMidCourseIndex) + uvaBrickMidOrientationSalt;
    float uvaBrickMidClusterTone = uvaHash12(uvaBrickMidCell * 1.618034 + vec2(8.9, 3.4)) - 0.5;
    float uvaBrickMidClusterWarmth = uvaHash12(uvaBrickMidCell.yx * 2.317 + vec2(15.6, 6.8)) - 0.5;
    float uvaBrickMidCourseWave = sin(6.2831853 * fract(uvaBrickMidCourseCoordinate));
    float uvaBrickMidUnitWave = sin(6.2831853 * fract(uvaBrickMidUnitCoordinate) + uvaBrickMidClusterWarmth * 0.7);
    float uvaBrickMidCourseTone = uvaBrickMidCourseWave * 0.022 * uvaBrickMidCourseFade;
    float uvaBrickMidClusterToneScaled = (uvaBrickMidClusterTone * 0.072 + uvaBrickMidUnitWave * 0.014) * uvaBrickMidClusterFade;
    float uvaBrickMidWarmthTone = uvaBrickMidClusterWarmth * uvaBrickMidClusterFade;
    float uvaBrickMidTone = uvaBrickMidCourseTone + uvaBrickMidClusterToneScaled;
    uvaBrickColor *= vec3(
      1.0 + uvaBrickMidTone + uvaBrickMidWarmthTone * 0.038,
      1.0 + uvaBrickMidTone * 0.92,
      1.0 + uvaBrickMidTone * 0.84 - uvaBrickMidWarmthTone * 0.026
    );
  }
  uvaDetailColor = mix(uvaDetailColor, uvaBrickColor, uvaBrickMask);
  float uvaVegetationTone = uvaMacroCentered * 0.72 + uvaMiddleCentered * 0.42 + uvaFineCentered * 0.14;
  vec2 uvaTurfP = vUvaWorldPosition.xz;
  vec2 uvaTurfScreenDerivativeX = dFdx(uvaTurfP);
  vec2 uvaTurfScreenDerivativeY = dFdy(uvaTurfP);
  float uvaTurfPixelPitchX = length(uvaTurfScreenDerivativeX);
  float uvaTurfPixelPitchY = length(uvaTurfScreenDerivativeY);
  // Walking views compress the ground footprint almost entirely along the
  // view direction. The broad clump/sward/meadow responses are nominally
  // isotropic turf-area patch fields, so their pixel-integration filter uses
  // the geometric-mean footprint rather than the across-view axis alone. A
  // signed patch averaged over a highly elongated pixel loses contrast in
  // proportion to the integrated ground area; using only the narrow across
  // axis leaves those unresolved patches at full strength and lets their
  // compressed projection read as horizontal rectangular plates.
  float uvaTurfPixelPitch = sqrt(max(uvaTurfPixelPitchX * uvaTurfPixelPitchY, 0.0000001));
  float uvaTurfFiberFade = uvaGroundFacing
    * (1.0 - smoothstep(10.0, 36.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.008, 0.028, uvaTurfPixelPitch));
  // Decorrelated clump-scale fibers. The prior global axis-aligned pair of
  // phase waves encoded the mowing direction as high-frequency stripes and
  // minified into diagonal corduroy. These finite jittered dashes use the same
  // clump scale as the near turf carrier but have random cell orientation.
  // Two decorrelated dash scales plus a rotated-lattice filler octave. The
  // sparse low-frequency dash coverage leaves most close pixels at zero fiber
  // signal and lets turf read as flat plastic within arm's reach. The 27-48
  // cells/m scales hand off directly to the exact-owned near carrier. Mown
  // grass instead has near-complete overlapping blade coverage; the second
  // finer layer and the filler octave
  // supply that continuous grain while the dash layers keep the fibrous
  // directionality. The filler's rotated lattice breaks the axis-aligned
  // diamond patchwork a single value-noise octave would print on flat ground.
  float uvaTurfFiberA = uvaTurfFiberDash(uvaTurfP, 27.0, vec2(4.1, 9.3));
  float uvaTurfFiberB = uvaTurfFiberDash(uvaTurfP, 37.5, vec2(11.7, 3.4));
  vec2 uvaTurfFillUv = vec2(uvaTurfP.x * 0.866 - uvaTurfP.y * 0.5, uvaTurfP.x * 0.5 + uvaTurfP.y * 0.866);
  float uvaTurfFill = uvaValueNoise(uvaTurfFillUv * 48.0 + vec2(9.4, 2.2)) - 0.5;
  float uvaTurfFiberCentered = (uvaTurfFiberA + uvaTurfFiberB * 0.72 + uvaTurfFill * 0.5) * uvaTurfFiberFade;
  // Scale-cascaded clump grain. At glancing walking angles the centimetre
  // fiber carrier correctly minifies away within a few meters (its dashes
  // shrink below a pixel), but the prior cascade then left a dead zone: the
  // sward octave also faded out well inside the band the player actually
  // looks at, so eye-level turf read as uninterrupted flat plastic. Real mown
  // turf keeps visible tuft-scale grain at every walking distance; what
  // changes with distance is the grain size, not its presence. This 16 cm
  // clump octave bridges fiber and sward scales with its own pixel-pitch
  // window so the cascade hands off instead of dropping out.
  float uvaTurfClumpFade = uvaGroundFacing
    * (1.0 - smoothstep(8.0, 32.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.025, 0.08, uvaTurfPixelPitch))
    * uvaTurfPixelIntegrationFade(1.0 / 6.3, uvaTurfPixelPitchX, uvaTurfPixelPitchY);
  float uvaTurfClumpNoise = 0.0;
  if (uvaTurfClumpFade > 0.0005) uvaTurfClumpNoise = uvaTurfPatchNoise(uvaTurfFillUv, 6.3, vec2(4.9, 17.2));
  float uvaTurfClumpCentered = uvaTurfClumpNoise * uvaTurfClumpFade * 1.0;
  // Separate broad sward clumps from the centimetre-scale fibers. Real turf
  // is not uniform even inside a mowing lane, but the separation is only a
  // few percent of albedo. The compact kernels are continuous and spatially
  // irregular rather than interpolated lattice plates; their rotation differs
  // from the clump/meadow distribution so independent scales cannot accrete
  // into a single rectangular lattice pattern.
  float uvaTurfSwardFade = uvaGroundFacing
    * (1.0 - smoothstep(16.0, 80.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.1, 0.39, uvaTurfPixelPitch))
    * uvaTurfPixelIntegrationFade(1.0 / 1.28, uvaTurfPixelPitchX, uvaTurfPixelPitchY);
  vec2 uvaTurfSwardUv = vec2(uvaTurfP.x * 0.891007 + uvaTurfP.y * 0.45399, -uvaTurfP.x * 0.45399 + uvaTurfP.y * 0.891007);
  float uvaTurfSwardNoise = 0.0;
  if (uvaTurfSwardFade > 0.0005) uvaTurfSwardNoise = uvaTurfPatchNoise(uvaTurfSwardUv, 1.28, vec2(18.4, 6.2));
  float uvaTurfSwardCentered = uvaTurfSwardNoise * uvaTurfSwardFade * 1.0;
  // Far grazing-field meadow grain. Down the Lawn the ground plane compresses
  // vertically to a large pixel pitch within a few meters of the walker, so
  // every finer cascade minifies out over most of an eye-level frame. Real
  // turf at that scale is still not flat: mowing care, moisture, and soil
  // variation print broad tonal patchiness that remains visible to the far
  // end of a lawn panel. This octave is intentionally in the multi-metre
  // moisture/soil-care range (about 3.6 m), broader than individual tuft or
  // carrier scales but still much smaller than a mowing pass. Its kernels
  // preserve natural tonal patchiness without printing the bilinear
  // value-noise lattice as axis-aligned patchwork on the nearly planar
  // heightfield carrier.
  float uvaTurfMeadowFade = uvaGroundFacing
    * (1.0 - smoothstep(60.0, 220.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.3, 0.8, uvaTurfPixelPitch))
    * uvaTurfPixelIntegrationFade(1.0 / 0.28, uvaTurfPixelPitchX, uvaTurfPixelPitchY);
  float uvaTurfMeadowNoise = 0.0;
  if (uvaTurfMeadowFade > 0.0005) uvaTurfMeadowNoise = uvaTurfPatchNoise(uvaTurfFillUv, 0.28, vec2(23.1, 8.8));
  float uvaTurfMeadowCentered = uvaTurfMeadowNoise * uvaTurfMeadowFade * 1.2;
  // Minification grain. Interpolated noise cannot survive grazing minification
  // (its lattice aliases into contour structure), but a white hash cell has no
  // lattice to corrupt: once its 1.6 cm cells shrink below a pixel, each pixel
  // simply samples uncorrelated blade-scale luminance variance, which is
  // exactly what camera integration over real turf blade tips produces. This
  // is the only cascade term without a hard pixel-pitch cutoff; its continuous
  // integration response still attenuates with footprint area. Without that
  // residual blade-variance term every smoother octave hands off to bare
  // albedo and the eye-level Lawn reads as flat plastic beyond a few meters
  // regardless of how much near detail exists.
  float uvaTurfGrainFade = uvaGroundFacing
    * (1.0 - smoothstep(80.0, 300.0, uvaDetailDistance));
  vec2 uvaTurfGrainCell = mod(floor(uvaTurfFillUv * 63.0), 512.0);
  float uvaTurfGrainCentered = (uvaHash12(uvaTurfGrainCell + vec2(26.3, 14.1)) - 0.5) * uvaTurfGrainFade
    * uvaTurfPixelIntegrationFade(1.0 / 63.0, uvaTurfPixelPitchX, uvaTurfPixelPitchY);
  // The 5.4 m mowing lane width is an authored maintenance-scale inference
  // already used by the terrain vertex colors; here it is continuous rather
  // than triangle-interpolated. Match the terrain vertex-color mowing lanes
  // exactly: terrain measures lateral position from the Lawn polygon minimum
  // and alternates the phase by half a lane in successive pedestrian panels.
  // Keeping the continuous shader lanes in phase lets the distance-relaxed
  // vertex signal reinforce rather than cancel this replacement stripe field.
  float uvaLawnPanelIndex = step(75.9189, uvaLawnT) + step(105.8485, uvaLawnT) + step(174.2531, uvaLawnT);
  float uvaMowingLane = (uvaLawnL + 29.4553) / 5.4 + mod(uvaLawnPanelIndex, 2.0) * 0.5;
  float uvaMowingLaneIndex = floor(uvaMowingLane);
  float uvaMowingPhase = uvaMowingLane - uvaMowingLaneIndex;
  float uvaMowingCenter = smoothstep(0.04, 0.2, uvaMowingPhase) * (1.0 - smoothstep(0.8, 0.96, uvaMowingPhase));
  float uvaMowingLightPass = 1.0 - step(0.5, mod(uvaMowingLaneIndex + 1000.0, 2.0));
  float uvaLawnMowing = mix(-0.78, 1.0, uvaMowingLightPass) * uvaMowingCenter * uvaLawnMask;
  vec3 uvaVegetationColor = uvaGray + (uvaBase - uvaGray) * (0.86 + uvaMacroNoise * 0.1 + uvaDetailMiddle * 0.055);
  // Vertex terrain colors carry the important broad mowing/wear signal, but on
  // the triangulated Lawn their raw interpolation also reads as large angular
  // paper patches at close range. Keep that close-range compression at the
  // calibrated strength, then relax it with distance: beyond the close carrier
  // handoff the baked mowing lanes, wear, and hue noise are the very
  // mid-distance structure the walker needs, and flattening them to reference
  // albedo reads as plastic.
  float uvaTurfCompressionNear = mix(${glslFloat(MATERIAL_RESPONSE_CALIBRATION.turfCompressionOffLawn)} * uvaVegetationMask * uvaGroundFacing * (1.0 - uvaNewCabellPlantingMask), ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.turfCompressionLawn)}, uvaLawnMask);
  float uvaTurfCompressionFar = mix(0.08 * uvaVegetationMask * uvaGroundFacing * (1.0 - uvaNewCabellPlantingMask), 0.18, uvaLawnMask);
  float uvaTurfCompressionDistance = smoothstep(6.0, 24.0, uvaDetailDistance);
  float uvaTurfCompression = mix(uvaTurfCompressionNear, uvaTurfCompressionFar, uvaTurfCompressionDistance);
  uvaVegetationColor = mix(uvaVegetationColor, ${TURF_REFERENCE_ALBEDO}, uvaTurfCompression);
  uvaVegetationColor *= vec3(1.0 + uvaLawnMowing * 0.046, 1.0 + uvaLawnMowing * 0.04, 1.0 + uvaLawnMowing * 0.027);
  // Measured UVA Lawn macro-composition residual. The texture is not an
  // aerial brightness map: R is a zero-mean residual in the average log
  // green/red and green/blue ratio and G is a zero-mean NDVI vegetatedness
  // residual, each normalized by its own measured q05/q95 envelope offline.
  // Reapplying that measured envelope here is a unit conversion back to the
  // dimensionless residual, not an artistic amplitude control. Sampling is
  // hard-owned by the existing Lawn grass mask and panel domain; paths,
  // hardscape, non-Lawn grass, and all vertical surfaces execute no read.
  if (uvaLawnMask > 0.001
    && uvaLawnT >= ${glslFloat(LAWN_NAIP_RESIDUAL_T_MIN)} && uvaLawnT < ${glslFloat(LAWN_NAIP_RESIDUAL_T_MAX)}
    && uvaLawnL >= ${glslFloat(LAWN_NAIP_RESIDUAL_L_MIN)} && uvaLawnL < ${glslFloat(LAWN_NAIP_RESIDUAL_L_MAX)}) {
    vec2 uvaLawnNaipUv = vec2(
      (uvaLawnT - ${glslFloat(LAWN_NAIP_RESIDUAL_T_MIN)}) / ${glslFloat(LAWN_NAIP_RESIDUAL_T_MAX - LAWN_NAIP_RESIDUAL_T_MIN)},
      (uvaLawnL - ${glslFloat(LAWN_NAIP_RESIDUAL_L_MIN)}) / ${glslFloat(LAWN_NAIP_RESIDUAL_L_MAX - LAWN_NAIP_RESIDUAL_L_MIN)}
    );
    vec2 uvaLawnNaipResidualSample = (texture2D(uvaLawnNaipResidual, uvaLawnNaipUv).rg * 255.0 - 128.0) / 127.0;
    // The measurement panel is a finite owned window, not a repeatable tile.
    // Feather only the outer high-pass-sigma margin (5m, inside the measured
    // 2-20m band) so the finite registration boundary cannot print as a seam;
    // the interior response remains the unscaled measured residual.
    float uvaLawnNaipBoundaryFade = smoothstep(${glslFloat(LAWN_NAIP_RESIDUAL_T_MIN)}, ${glslFloat(LAWN_NAIP_RESIDUAL_T_MIN + LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS)}, uvaLawnT)
      * (1.0 - smoothstep(${glslFloat(LAWN_NAIP_RESIDUAL_T_MAX - LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS)}, ${glslFloat(LAWN_NAIP_RESIDUAL_T_MAX)}, uvaLawnT))
      * smoothstep(${glslFloat(LAWN_NAIP_RESIDUAL_L_MIN)}, ${glslFloat(LAWN_NAIP_RESIDUAL_L_MIN + LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS)}, uvaLawnL)
      * (1.0 - smoothstep(${glslFloat(LAWN_NAIP_RESIDUAL_L_MAX - LAWN_NAIP_RESIDUAL_HIGH_PASS_SIGMA_METERS)}, ${glslFloat(LAWN_NAIP_RESIDUAL_L_MAX)}, uvaLawnL));
    float uvaLawnNaipResponseMask = uvaLawnMask * uvaLawnNaipBoundaryFade;
    float uvaLawnNaipGreenness = uvaLawnNaipResidualSample.r * ${glslFloat(LAWN_NAIP_RESIDUAL_GREENNESS_ENVELOPE)} * uvaLawnNaipResponseMask;
    float uvaLawnNaipVegetatedness = uvaLawnNaipResidualSample.g * (${glslFloat(LAWN_NAIP_RESIDUAL_VEGETATEDNESS_ENVELOPE)} / ${glslFloat(LAWN_NAIP_RESIDUAL_VEGETATEDNESS_REFERENCE_MEDIAN)}) * uvaLawnNaipResponseMask;
    // The greenness measurement is the mean of log(g/r) and log(g/b). Equal
    // opposite exponential factors reproduce exactly that measured first-order
    // chromatic composition change without borrowing luminance from the photo.
    uvaVegetationColor *= vec3(
      exp(-uvaLawnNaipGreenness * 0.5),
      exp(uvaLawnNaipGreenness * 0.5),
      exp(-uvaLawnNaipGreenness * 0.5)
    );
    // NDVI is independent red/NIR vegetatedness evidence rather than another
    // visible-light ratio. Dividing its absolute residual by the measured
    // maintained-turf reference median is a unit conversion to relative
    // vegetatedness departure, not an artistic gain. Apply it only as chroma
    // preservation/saturation:
    // positive vegetatedness strengthens the existing turf hue vector and
    // negative residual weakens it, with no uniform brightness copy.
    float uvaLawnNaipLuma = max(dot(uvaVegetationColor, vec3(0.2126, 0.7152, 0.0722)), 0.0001);
    uvaVegetationColor = mix(vec3(uvaLawnNaipLuma), uvaVegetationColor, exp(uvaLawnNaipVegetatedness));
  }
  // Leaf-cluster finish for the exactly owned New Cabell shrub layer. The
  // response uses two independent 3D-position-projected noise scales rather
  // than turf dashes, fades before minification, and preserves the authored
  // olive/dormant hue family. It is zero outside the courtyard key/envelope.
  float uvaShrubLeafFade = uvaNewCabellPlantingMask
    * (1.0 - smoothstep(8.0, 28.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.012, 0.045, uvaDetailPixelPitch));
  float uvaShrubLeafClump = 0.0;
  float uvaShrubLeafFine = 0.0;
  if (uvaShrubLeafFade > 0.0005) {
    vec2 uvaShrubLeafUv = vec2(
      vUvaWorldPosition.x * 0.82 + vUvaWorldPosition.y * 0.57,
      vUvaWorldPosition.z * 0.82 - vUvaWorldPosition.y * 0.45
    );
    uvaShrubLeafClump = uvaValueNoise(uvaShrubLeafUv * 7.5 + vec2(4.7, 13.1)) - 0.5;
    uvaShrubLeafFine = uvaValueNoise(uvaShrubLeafUv * 17.0 + vec2(18.2, 6.4)) - 0.5;
  }
  vec3 uvaShrubColor = uvaGray + (uvaBase - uvaGray) * (0.96 + uvaDetailMiddle * 0.035);
  uvaShrubColor *= 1.0 + uvaShrubLeafFade * (uvaShrubLeafClump * 0.3 + uvaShrubLeafFine * 0.14) + uvaMacroCentered * 0.035;
  uvaShrubColor.r *= 1.0 + uvaShrubLeafFade * uvaShrubLeafClump * 0.065;
  uvaShrubColor.g *= 1.0 + uvaShrubLeafFade * uvaShrubLeafFine * 0.046;
  uvaShrubColor.b *= 1.0 - uvaShrubLeafFade * uvaShrubLeafClump * 0.06;
  uvaVegetationColor = mix(uvaVegetationColor, uvaShrubColor, uvaNewCabellPlantingMask);
  float uvaTurfCascadeOwner = 1.0 - uvaNewCabellPlantingMask;
  // Walking-scale ground finish: maintained turf is never albedo-flat over
  // 2-12 m because mowing care, moisture, and soil depth vary continuously.
  // The continuous world-space macro/middle noise already computed above is
  // non-periodic (no tiling/corduroy mechanism) and distance-faded; lifting
  // its restrained amplitude only on ground-facing turf keeps tree canopy and
  // the distant field unchanged while removing the flat-plastic mid-field.
  uvaVegetationColor *= 1.0 + uvaVegetationTone * (0.1 + uvaGroundFacing * 0.07) + uvaBrushCentered * uvaGroundFacing * 0.012 + (uvaTurfFiberCentered * 0.17 + uvaTurfClumpCentered * 0.16 + uvaTurfSwardCentered * 0.095 + uvaTurfMeadowCentered * 0.082 + uvaTurfGrainCentered * 0.076) * uvaTurfCascadeOwner;
  float uvaVegetationPatchNoise = (uvaMacroCentered * 0.68 + uvaMiddleCentered * 0.44) * uvaGroundFacing;
  float uvaVegetationHueNoise = (uvaFineCentered * 0.7 + uvaBrushCentered * 0.12) * uvaGroundFacing;
  uvaVegetationColor.r *= 1.0 + uvaVegetationPatchNoise * 0.046 + uvaVegetationHueNoise * 0.038 + (uvaTurfFiberCentered * 0.055 + uvaTurfClumpCentered * 0.044 + uvaTurfSwardCentered * 0.064 + uvaTurfMeadowCentered * 0.05 + uvaTurfGrainCentered * 0.018) * uvaTurfCascadeOwner;
  uvaVegetationColor.g *= 1.0 + uvaVegetationPatchNoise * 0.03 + (uvaTurfFiberCentered * 0.025 + uvaTurfClumpCentered * 0.02 + uvaTurfSwardCentered * 0.031 + uvaTurfMeadowCentered * 0.022 + uvaTurfGrainCentered * 0.01) * uvaTurfCascadeOwner;
  uvaVegetationColor.b *= 1.0 - uvaVegetationPatchNoise * 0.046 - uvaVegetationHueNoise * 0.038 - (uvaTurfFiberCentered * 0.045 + uvaTurfClumpCentered * 0.036 + uvaTurfSwardCentered * 0.056 + uvaTurfMeadowCentered * 0.044 + uvaTurfGrainCentered * 0.016) * uvaTurfCascadeOwner;
  float uvaDryPatch = smoothstep(0.12, 0.32, uvaMacroCentered + uvaMiddleCentered * 0.28) * uvaGroundFacing * uvaTurfCascadeOwner;
  uvaVegetationColor = mix(uvaVegetationColor, uvaVegetationColor * vec3(1.1, 1.015, 0.76), uvaDryPatch * mix(0.18, 0.055, uvaLawnMask));
  uvaDetailColor = mix(uvaDetailColor, uvaVegetationColor, uvaVegetationMask * (1.0 - uvaBrickMask));
  float uvaSoilTone = uvaMacroCentered * 0.45 + uvaMiddleCentered * 0.32 + uvaFineCentered * 0.18 + uvaBrushCentered * 0.12;
  vec3 uvaSoilColor = uvaGray + (uvaDetailColor - uvaGray) * (0.9 + uvaDetailMiddle * 0.08);
  uvaSoilColor *= 1.0 + uvaSoilTone * 0.13 + uvaGritCentered * 0.025;
  uvaSoilColor = mix(uvaSoilColor, uvaSoilColor * vec3(1.06, 0.99, 0.88), smoothstep(-0.02, 0.18, uvaMacroCentered) * 0.18);
  uvaDetailColor = mix(uvaDetailColor, uvaSoilColor, uvaSoilMask * 0.85);
  vec3 uvaMineralTint = mix(vec3(0.978, 0.995, 1.022), vec3(1.022, 1.0, 0.972), uvaMacroNoise);
  float uvaMineralAggregate = uvaMiddleCentered * 0.28 + uvaFineCentered * 0.34 + uvaWalkingGrain * 0.86;
  float uvaHardscapeAggregate = uvaWalkingGrain;
  float uvaPavementBinderFade = uvaHardscapeUpFacing
    * (1.0 - smoothstep(24.0, 100.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.12, 0.38, uvaDetailPixelPitch));
  float uvaPavementBinderCentered = (uvaValueNoise(uvaDetailUv * 1.65 + vec2(8.6, 19.4)) - 0.5) * uvaPavementBinderFade;
  vec3 uvaMineralColor = uvaDetailColor * uvaMineralTint * (1.0 + uvaMacroCentered * 0.018 + uvaMineralAggregate * 0.088 + uvaPavementBinderCentered * 0.12 + uvaMineralPore * 0.036 + uvaHardscapePore * 0.048 + uvaHardscapeAggregate * uvaHardscapeUpFacing * 0.2);
  uvaDetailColor = mix(uvaDetailColor, uvaMineralColor, uvaMineralMask * 0.8);
  // Pale cement binder varies at trowel/panel scale rather than as soil-like
  // mottling. Keep the tonal terms zero-mean, low-amplitude, and both distance-
  // and pixel-pitch-faded; finite aggregate and sparse pores supply the close
  // mineral read while the mean albedo remains unchanged enough for physical
  // sawcut joints and panel edges to stay legible.
  float uvaWarmCastConcreteBinderFade = uvaHighDetail * uvaHardscapeUpFacing
    * (1.0 - smoothstep(18.0, 72.0, uvaDetailDistance))
    * (1.0 - smoothstep(0.04, 0.14, uvaDetailPixelPitch));
  float uvaWarmCastConcreteBinderCentered = (uvaValueNoise(uvaDetailUv * 0.58 + vec2(14.2, 3.6)) - 0.5) * uvaWarmCastConcreteBinderFade;
  vec3 uvaWarmCastConcreteColor = uvaGray + (uvaDetailColor - uvaGray) * (0.975 + uvaDetailMiddle * 0.025);
  uvaWarmCastConcreteColor *= 1.0
    + uvaMacroCentered * 0.008
    + uvaMiddleCentered * 0.018
    + uvaFineCentered * 0.018
    + uvaWalkingGrain * 0.068
    + uvaPavementBinderCentered * 0.052
    + uvaWarmCastConcreteBinderCentered * 0.038
    + uvaHardscapePore * 0.046;
  uvaWarmCastConcreteColor.r *= 1.0 + uvaWarmCastConcreteBinderCentered * 0.016 + uvaFineCentered * 0.006;
  uvaWarmCastConcreteColor.b *= 1.0 - uvaWarmCastConcreteBinderCentered * 0.014 - uvaFineCentered * 0.005;
  uvaDetailColor = mix(uvaDetailColor, uvaWarmCastConcreteColor, uvaWarmCastConcreteMask * 0.72);
  float uvaPaintedTrimFinish = uvaMiddleCentered * 0.018 + uvaFineCentered * 0.02 + uvaBrushCentered * 0.028 + uvaMineralPore * 0.026;
  vec3 uvaPaintedTrimColor = uvaGray + (uvaDetailColor - uvaGray) * (0.985 + uvaDetailMiddle * 0.015);
  uvaPaintedTrimColor *= 1.0 + uvaPaintedTrimFinish;
  uvaDetailColor = mix(uvaDetailColor, uvaPaintedTrimColor, uvaPaintedTrimMask * 0.56);
  float uvaClayMask = smoothstep(0.055, 0.1, uvaRedEdge) * uvaBrickHue
    * (1.0 - smoothstep(0.18, 0.3, uvaChroma)) * uvaHardscapeUpFacing * (1.0 - uvaGlassMask);
  // The exact metadata-owned central paver field must not inherit the shared
  // continuous clay noise cascade. Its replacement below is cell-owned.
  uvaClayMask *= 1.0 - uvaCentralPaverLane;
  vec3 uvaClayColor = uvaGray + (uvaDetailColor - uvaGray) * (0.92 + uvaDetailMiddle * 0.08);
  uvaClayColor *= 1.0 + uvaMiddleCentered * 0.03 + uvaFineCentered * 0.04 + uvaWalkingGrain * 0.105 + uvaPavementBinderCentered * 0.09 + uvaHardscapePore * 0.058;
  uvaDetailColor = mix(uvaDetailColor, uvaClayColor, uvaClayMask * 0.8);

  if (uvaCurvedBluestoneLane > 0.5) {
    // Curved-course bluestone terrace ownership. The chainage/lateral lattice is
    // continuous across the owned ribbon/court construction; transverse joints
    // restart per course with a half-unit running-bond stagger, so they never form
    // the prior full-width concrete grid. Dimensions are bounded inference from
    // the Siteworks/photo evidence, not measured construction facts.
    vec2 uvaCurvedPath = uvaCurvedBluestoneMetadataPath;
    float uvaCurvedCourseWidth = ${glslFloat(CURVED_BLUESTONE_COURSE_WIDTH_METERS)};
    float uvaCurvedUnitLength = ${glslFloat(CURVED_BLUESTONE_UNIT_LENGTH_METERS)};
    float uvaCurvedJointHalfWidth = ${glslFloat(CURVED_BLUESTONE_JOINT_WIDTH_METERS)} * 0.5;
    float uvaCurvedCourseCoordinate = (uvaCurvedPath.y + uvaCurvedCourseWidth * 0.5) / uvaCurvedCourseWidth;
    float uvaCurvedCourseIndex = floor(uvaCurvedCourseCoordinate);
    float uvaCurvedStagger = mod(uvaCurvedCourseIndex + 1000.0, 2.0) * uvaCurvedUnitLength * 0.5;
    float uvaCurvedUnitCoordinate = (uvaCurvedPath.x + uvaCurvedStagger) / uvaCurvedUnitLength;
    float uvaCurvedUnitIndex = floor(uvaCurvedUnitCoordinate);
    float uvaCurvedLocalV = (uvaCurvedCourseCoordinate - uvaCurvedCourseIndex) * uvaCurvedCourseWidth;
    float uvaCurvedLocalU = (uvaCurvedUnitCoordinate - uvaCurvedUnitIndex) * uvaCurvedUnitLength;
    vec2 uvaCurvedUnitLocal = vec2(uvaCurvedLocalU / uvaCurvedUnitLength, uvaCurvedLocalV / uvaCurvedCourseWidth);
    vec2 uvaCurvedCell = vec2(uvaCurvedUnitIndex, uvaCurvedCourseIndex);
    float uvaCurvedToneSeed = uvaHash12(uvaCurvedCell * 1.618034 + vec2(9.7, 14.1));
    float uvaCurvedWarmthSeed = uvaHash12(uvaCurvedCell.yx * 2.317 + vec2(19.3, 5.6));
    vec2 uvaCurvedPathDx = dFdx(uvaCurvedPath);
    vec2 uvaCurvedPathDy = dFdy(uvaCurvedPath);
    float uvaCurvedPathPitch = max(length(uvaCurvedPathDx), length(uvaCurvedPathDy));
    float uvaCurvedPitchU = max(fwidth(uvaCurvedPath.x), 0.0001);
    float uvaCurvedPitchV = max(fwidth(uvaCurvedPath.y), 0.0001);
    float uvaCurvedUnitFade = (1.0 - smoothstep(0.08, 0.22, uvaCurvedPathPitch))
      * (1.0 - smoothstep(70.0, 165.0, uvaDetailDistance));

    // R1WALKMAT2 exact-owner single-fetch photographic mineral interior
    // residual. The donor cells are joint-free interiors from CC0 large-format
    // mineral tile. This inset only prevents bilinear cross-variant bleed; the
    // runtime lattice, physical slab dimensions, and joints remain unchanged
    // owners. RGB is not display color: the offline packer has already baked
    // the final bounded luminance/chroma modulation residual around 0.5, so
    // the active fragment path performs one atlas fetch and a short linear
    // decode instead of sRGB transfer math, a second normal/AO fetch, or a
    // donor tangent-frame lighting bend.
    float uvaCurvedAtlasPitchFade = 1.0 - smoothstep(0.018, 0.06, uvaCurvedPathPitch);
    float uvaCurvedAtlasMask = uvaCurvedBluestoneLane
      * uvaCurvedBluestoneAtlasActive
      * smoothstep(0.72, 0.94, uvaDetailNormal.y)
      * smoothstep(0.82, 0.96, uvaSurfaceDetail)
      * uvaCurvedAtlasPitchFade;
    float uvaCurvedMicroAtlasMask = uvaCurvedAtlasMask
      * (1.0 - smoothstep(5.0, 14.0, uvaDetailDistance));

    // Cost architecture: once the packed residual owns close interior detail,
    // do not merely darken the redundant synthetic aggregate/cleft cascade —
    // skip its hash-heavy work entirely. The procedural cascade remains the
    // permanent fallback and transition residual when the atlas is inactive,
    // timed out, quality-gated off, or faded by pixel pitch/distance.
    float uvaCurvedProceduralResidualWeight = 1.0 - smoothstep(0.08, 0.32, uvaCurvedAtlasMask);
    float uvaCurvedFineFade = (1.0 - smoothstep(0.007, 0.022, uvaCurvedPathPitch))
      * (1.0 - smoothstep(7.0, 24.0, uvaDetailDistance));
    float uvaCurvedCleftFade = (1.0 - smoothstep(0.025, 0.085, uvaCurvedPathPitch))
      * (1.0 - smoothstep(10.0, 34.0, uvaDetailDistance));
    float uvaCurvedGrain = 0.0;
    float uvaCurvedCleft = 0.0;
    // Evaluate each hash-heavy fallback only inside the narrow spatial/LOD
    // domain where its result can be nonzero. In particular, distant terrace
    // pixels no longer pay aggregate hash work merely because the atlas is
    // faded out, and close active pixels do not pay it merely for a fallback
    // that the packed residual has replaced.
    if (uvaCurvedProceduralResidualWeight * uvaCurvedFineFade > 0.001) {
      uvaCurvedGrain = uvaAggregateSpeckle(uvaCurvedPath, 34.0, vec2(17.1, 6.9), 0.42, 0.72) * uvaCurvedFineFade * uvaCurvedProceduralResidualWeight;
    }
    if (uvaCurvedProceduralResidualWeight * uvaCurvedCleftFade > 0.001) {
      uvaCurvedCleft = (uvaValueNoise(vec2(
        uvaCurvedLocalU * 1.9 + uvaCurvedToneSeed * 3.7,
        uvaCurvedLocalV * 4.1 + uvaCurvedWarmthSeed * 2.9 + uvaCurvedCourseIndex * 0.173
      )) - 0.5) * uvaCurvedCleftFade * uvaCurvedProceduralResidualWeight;
    }
    float uvaCurvedMineralMicro = uvaCurvedGrain * 0.022 + uvaCurvedCleft * 0.018;
    float uvaCurvedTone = 0.965 + uvaCurvedToneSeed * 0.07;
    float uvaCurvedWarmth = (uvaCurvedWarmthSeed - 0.5) * 0.046;

    vec3 uvaCurvedUnitColor = ${CURVED_BLUESTONE_BASE_ALBEDO} * vec3(
      uvaCurvedTone * (1.0 + uvaCurvedWarmth),
      uvaCurvedTone * (0.994 + uvaCurvedWarmthSeed * 0.01),
      uvaCurvedTone * (0.992 - uvaCurvedWarmth * 0.52)
    );
    // The procedural cleft/grain terms are already zero where photographic
    // residual ownership is active; they remain the permanent fallback and
    // narrow transition detail without doubling donor pores into speckle.
    uvaCurvedUnitColor *= 1.0 + uvaCurvedMineralMicro;

    if (uvaCurvedAtlasMask > 0.0005) {
      float uvaCurvedVariant = mod(uvaCurvedUnitIndex * 5.0 + uvaCurvedCourseIndex * 7.0, 16.0);
      vec2 uvaCurvedVariantCell = vec2(mod(uvaCurvedVariant, 4.0), floor(uvaCurvedVariant / 4.0));
      vec2 uvaCurvedDonorLocal = vec2(0.018, 0.028) + uvaCurvedUnitLocal * vec2(0.964, 0.944);
      vec2 uvaCurvedAtlasUv = (uvaCurvedVariantCell * vec2(128.0, 64.0) + uvaCurvedDonorLocal * vec2(128.0, 64.0)) / vec2(512.0, 256.0);
      vec4 uvaCurvedPackedSample = texture2D(uvaCurvedBluestonePackedAtlas, uvaCurvedAtlasUv);
      // MODULATION_ENCODE_SCALE=3.2 from the reproducible packer. The baked
      // residual is zero-centered linear byte data, so this reciprocal decode
      // preserves R1WALKMAT1's restrained residual amplitude without pow/dot/
      // color-management work in every covered fragment.
      vec3 uvaCurvedModulation = clamp(vec3(1.0) + (uvaCurvedPackedSample.rgb - vec3(0.5)) * 0.3125, vec3(0.92), vec3(1.08));
      uvaCurvedUnitColor = mix(uvaCurvedUnitColor, uvaCurvedUnitColor * uvaCurvedModulation, uvaCurvedAtlasMask);
      // SCALAR_ENCODE_SCALE=2.4. Positive scalar means raised/rough mineral
      // microrelief; negative means occluded pore/cleft. It feeds only the
      // existing scalar procedural bump/indirect path, where the shallow seam
      // relief is already represented; Lambert has no roughness/PBR channel.
      float uvaCurvedScalarRelief = (uvaCurvedPackedSample.a - 0.5) * 0.41666667;
      uvaCurvedBluestoneMicroRelief += uvaCurvedScalarRelief * 0.026 * uvaCurvedMicroAtlasMask;
      uvaCurvedBluestoneIndirectResidual = clamp(uvaCurvedScalarRelief * 0.024, -0.03, 0.03) * uvaCurvedMicroAtlasMask;
    }

    // Physical shallow seams: the nominal 10 mm core remains exactly unchanged,
    // but its response is warm-neutral, narrow, and recessive rather than a blue
    // printed pinstripe. A restrained 10 mm arris zone carries shallow contact
    // occlusion/wear without a bright halo, decal, coplanar geometry, or broad
    // longitudinal graphic band.
    float uvaCurvedEdgeU = min(uvaCurvedLocalU, uvaCurvedUnitLength - uvaCurvedLocalU);
    float uvaCurvedEdgeV = min(uvaCurvedLocalV, uvaCurvedCourseWidth - uvaCurvedLocalV);
    float uvaCurvedTransverseJoint = uvaPixelBoxCoverage(uvaCurvedEdgeU, uvaCurvedJointHalfWidth, uvaCurvedPitchU);
    float uvaCurvedCourseJoint = uvaPixelBoxCoverage(uvaCurvedEdgeV, uvaCurvedJointHalfWidth, uvaCurvedPitchV);
    float uvaCurvedJointCoverage = max(uvaCurvedTransverseJoint, uvaCurvedCourseJoint) * uvaCurvedUnitFade;
    float uvaCurvedArrisWidth = 0.010;
    float uvaCurvedTransverseArris = max(0.0, uvaPixelBoxCoverage(uvaCurvedEdgeU, uvaCurvedJointHalfWidth + uvaCurvedArrisWidth, uvaCurvedPitchU) - uvaCurvedTransverseJoint);
    float uvaCurvedCourseArris = max(0.0, uvaPixelBoxCoverage(uvaCurvedEdgeV, uvaCurvedJointHalfWidth + uvaCurvedArrisWidth, uvaCurvedPitchV) - uvaCurvedCourseJoint);
    float uvaCurvedArrisCoverage = clamp(max(uvaCurvedTransverseArris, uvaCurvedCourseArris), 0.0, 1.0) * uvaCurvedUnitFade;
    vec3 uvaCurvedWornInteriorColor = uvaCurvedUnitColor * (1.0 - uvaCurvedArrisCoverage * 0.018);
    uvaCurvedWornInteriorColor.r *= 1.0 + uvaCurvedArrisCoverage * 0.006;
    uvaCurvedWornInteriorColor.b *= 1.0 - uvaCurvedArrisCoverage * 0.004;
    vec3 uvaCurvedSeamColor = ${CURVED_BLUESTONE_BASE_ALBEDO} * vec3(0.70, 0.685, 0.66) * (1.0 + uvaCurvedGrain * 0.012);
    vec3 uvaCurvedPaverColor = mix(uvaCurvedWornInteriorColor, uvaCurvedSeamColor, uvaCurvedJointCoverage);
    uvaDetailColor = mix(uvaDetailColor, uvaCurvedPaverColor, uvaCurvedUnitFade);
    uvaCurvedBluestoneMicroRelief += (uvaCurvedToneSeed - 0.5) * 0.014 * uvaCurvedUnitFade
      + uvaCurvedMineralMicro * 0.2
      - uvaCurvedJointCoverage * 0.028
      - uvaCurvedArrisCoverage * 0.012;
  }

  if (uvaCentralPaverLane > 0.5) {
    // Subtype zero is exactly the legacy running-bond lattice emitted by
    // pushBrickPaverConstructionTo: rows are owned across lateral metres and
    // alternate rows offset their station cells by half a brick. In subtype
    // zero this is not a second mortar lattice; the existing narrow geometric
    // ribbons remain the boundary owner there. Subtype one is
    // the exact-owner R1PATHPILOT1 herringbone correction. Both interpretations
    // preserve the inherited 2:1 runtime construction dimensions; those
    // dimensions remain inference, not measured evidence.
    float uvaCentralPaverUnitIndex = 0.0;
    float uvaCentralPaverRowIndex = 0.0;
    vec2 uvaCentralPaverUnitLocal = vec2(0.0);
    vec2 uvaCentralPaverCell = vec2(0.0);
    float uvaCentralPaverJointCoverage = 0.0;
    float uvaCentralPaverHerringboneVertical = 0.0;
    vec2 uvaCentralPaverPathDx = dFdx(uvaCentralPaverPath);
    vec2 uvaCentralPaverPathDy = dFdy(uvaCentralPaverPath);
    float uvaCentralPaverPathPitch = sqrt(max(length(uvaCentralPaverPathDx) * length(uvaCentralPaverPathDy), 0.0000001));
    float uvaCentralPaverUnitFade = (1.0 - smoothstep(0.09, 0.24, uvaCentralPaverPathPitch))
      * (1.0 - smoothstep(70.0, 165.0, uvaDetailDistance));
    if (uvaCentralPaverHerringboneSubtype > 0.5) {
      // Exact algebraic domino cover mirrored by centralUnitPaverHerringboneSample.
      // The rotated square-lattice axes lie at +/-45 degrees to the path frame;
      // each brick is a 1x2 domino, alternating u-long and v-long. Neighboring
      // ends meet as T-junction chevrons rather than continuous diagonal stripes,
      // running bond, basketweave, parquet squares, or noise.
      vec2 uvaCentralPaverCenteredPath = vec2(uvaCentralPaverPath.x, uvaCentralPaverPath.y - uvaCentralPaverFieldHalf);
      vec2 uvaCentralPaverRotated = vec2(
        (uvaCentralPaverCenteredPath.x + uvaCentralPaverCenteredPath.y) * 0.70710678,
        (uvaCentralPaverCenteredPath.y - uvaCentralPaverCenteredPath.x) * 0.70710678
      );
      float uvaCentralPaverThick = uvaCentralPaverBrickLength * 0.5;
      float uvaCentralPaverCellU = floor(uvaCentralPaverRotated.x / max(uvaCentralPaverThick, 0.0001));
      float uvaCentralPaverCellV = floor(uvaCentralPaverRotated.y / max(uvaCentralPaverThick, 0.0001));
      float uvaCentralPaverResidue = mod(uvaCentralPaverCellU - uvaCentralPaverCellV, 4.0);
      float uvaCentralPaverVertical = 1.0 - step(2.0, uvaCentralPaverResidue);
      uvaCentralPaverHerringboneVertical = uvaCentralPaverVertical;
      float uvaCentralPaverIsUpper = 1.0 - step(0.5, uvaCentralPaverResidue);
      float uvaCentralPaverIsRight = step(2.5, uvaCentralPaverResidue);
      float uvaCentralPaverOriginCellU = mix(uvaCentralPaverCellU - uvaCentralPaverIsRight, uvaCentralPaverCellU, uvaCentralPaverVertical);
      float uvaCentralPaverOriginCellV = mix(uvaCentralPaverCellV, uvaCentralPaverCellV - uvaCentralPaverIsUpper, uvaCentralPaverVertical);
      float uvaCentralPaverUnitU = uvaCentralPaverOriginCellU * uvaCentralPaverThick;
      float uvaCentralPaverUnitV = uvaCentralPaverOriginCellV * uvaCentralPaverThick;
      float uvaCentralPaverScaleU = mix(uvaCentralPaverThick * 2.0, uvaCentralPaverThick, uvaCentralPaverVertical);
      float uvaCentralPaverScaleV = mix(uvaCentralPaverThick, uvaCentralPaverThick * 2.0, uvaCentralPaverVertical);
      float uvaCentralPaverLocalU = uvaCentralPaverRotated.x - uvaCentralPaverUnitU;
      float uvaCentralPaverLocalV = uvaCentralPaverRotated.y - uvaCentralPaverUnitV;
      uvaCentralPaverUnitIndex = uvaCentralPaverOriginCellU;
      uvaCentralPaverRowIndex = uvaCentralPaverOriginCellV;
      // Donor cells are landscape 2:1 brick interiors. Horizontal dominoes use
      // them directly. Vertical dominoes use the proper +90-degree rotation
      // (v,1-u), not a transpose/reflection: donor +x follows physical +v and
      // donor +y follows physical -u, preserving handedness while reusing the
      // same packed atlas without another texture or variant image.
      uvaCentralPaverUnitLocal = mix(
        vec2(uvaCentralPaverLocalU / max(uvaCentralPaverScaleU, 0.0001), uvaCentralPaverLocalV / max(uvaCentralPaverScaleV, 0.0001)),
        vec2(uvaCentralPaverLocalV / max(uvaCentralPaverScaleV, 0.0001), 1.0 - uvaCentralPaverLocalU / max(uvaCentralPaverScaleU, 0.0001)),
        uvaCentralPaverVertical
      );
      uvaCentralPaverCell = vec2(
        uvaCentralPaverOriginCellU + uvaCentralPaverVertical * 19.0,
        uvaCentralPaverOriginCellV - uvaCentralPaverVertical * 7.0
      );
      // UVA's institutional brick-paving standard corroborates narrow 1/8-inch
      // butt joints, but that dimension is not claimed as an exact-way as-built
      // measurement. The shader uses it only as a bounded mineral-joint visual
      // calibration; edge T-junction ownership remains the algebraic evidence
      // correction. Pixel-box integration keeps close joints legible while
      // compressing them away before they shimmer at glancing angles.
      float uvaCentralPaverJointHalfWidth = 0.0016;
      float uvaCentralPaverEdgeU = min(uvaCentralPaverLocalU, uvaCentralPaverScaleU - uvaCentralPaverLocalU);
      float uvaCentralPaverEdgeV = min(uvaCentralPaverLocalV, uvaCentralPaverScaleV - uvaCentralPaverLocalV);
      float uvaCentralPaverPitchU = max(fwidth(uvaCentralPaverRotated.x), 0.0001);
      float uvaCentralPaverPitchV = max(fwidth(uvaCentralPaverRotated.y), 0.0001);
      float uvaCentralPaverSeamU = uvaPixelBoxCoverage(uvaCentralPaverEdgeU, uvaCentralPaverJointHalfWidth, uvaCentralPaverPitchU);
      float uvaCentralPaverSeamV = uvaPixelBoxCoverage(uvaCentralPaverEdgeV, uvaCentralPaverJointHalfWidth, uvaCentralPaverPitchV);
      float uvaCentralPaverJointFade = (1.0 - smoothstep(0.014, 0.048, uvaCentralPaverPathPitch))
        * (1.0 - smoothstep(32.0, 90.0, uvaDetailDistance));
      uvaCentralPaverJointCoverage = clamp(max(uvaCentralPaverSeamU, uvaCentralPaverSeamV), 0.0, 1.0) * uvaCentralPaverJointFade;
    } else {
      float uvaCentralPaverRowCoordinate = uvaCentralPaverPath.y / max(uvaCentralPaverRowWidth, 0.0001);
      uvaCentralPaverRowIndex = clamp(floor(uvaCentralPaverRowCoordinate), 0.0, uvaCentralPaverRowCount - 1.0);
      float uvaCentralPaverStagger = mod(uvaCentralPaverRowIndex + 1000.0, 2.0) * uvaCentralPaverBrickLength * 0.5;
      float uvaCentralPaverUnitCoordinate = (uvaCentralPaverPath.x + uvaCentralPaverStagger) / max(uvaCentralPaverBrickLength, 0.0001);
      uvaCentralPaverUnitIndex = floor(uvaCentralPaverUnitCoordinate);
      uvaCentralPaverUnitLocal = vec2(fract(uvaCentralPaverUnitCoordinate), fract(uvaCentralPaverRowCoordinate));
      uvaCentralPaverCell = vec2(uvaCentralPaverUnitIndex, uvaCentralPaverRowIndex);
    }
    float uvaCentralPaverToneSeed = uvaHash12(uvaCentralPaverCell * 1.618034 + vec2(6.7, 12.1));
    float uvaCentralPaverWarmthSeed = uvaHash12(uvaCentralPaverCell.yx * 2.317 + vec2(17.3, 4.6));
    // Keep deterministic unit identity, but halve the synthetic unit-level
    // luminance/warmth spread so broad red rectangles no longer overpower the
    // restrained interior mineral residual. Ownership and hash positions are
    // unchanged; only their tonal amplitude is harmonized.
    float uvaCentralPaverTone = 0.96 + uvaCentralPaverToneSeed * 0.08;
    float uvaCentralPaverWarmth = (uvaCentralPaverWarmthSeed - 0.5) * 0.04;
    float uvaCentralPaverMicro = uvaWalkingGrain * 0.022 + uvaHardscapePore * 0.012;
    vec3 uvaCentralPaverUnitColor = ${CENTRAL_UNIT_PAVER_BASE_ALBEDO} * vec3(
      uvaCentralPaverTone * (1.0 + uvaCentralPaverWarmth),
      uvaCentralPaverTone * (0.992 + uvaCentralPaverWarmthSeed * 0.014),
      uvaCentralPaverTone * (0.988 - uvaCentralPaverWarmth * 0.58)
    );
    uvaCentralPaverUnitColor *= 1.0 + uvaCentralPaverMicro;

    // R1PATH1 exact-owner photographic mineral interior residual. The donor
    // cells are mortar-free interiors and this inset only avoids bilinear bleed
    // between variants; it does not draw a donor lattice or alter the physical
    // lattice scale. Luminance/chroma are bounded residuals over the existing
    // deterministic warm unit color, never species/palette replacement.
    float uvaCentralPaverAtlasPitchFade = 1.0 - smoothstep(0.018, 0.06, uvaCentralPaverPathPitch);
    float uvaCentralPaverAtlasMask = uvaCentralPaverLane
      * uvaCentralPaverAtlasActive
      * smoothstep(0.72, 0.94, uvaDetailNormal.y)
      * smoothstep(0.82, 0.96, uvaSurfaceDetail)
      * uvaCentralPaverAtlasPitchFade;
    if (uvaCentralPaverAtlasMask > 0.0005) {
      float uvaCentralPaverVariant = mod(uvaCentralPaverUnitIndex * 5.0 + uvaCentralPaverRowIndex * 7.0, 16.0);
      vec2 uvaCentralPaverVariantCell = vec2(mod(uvaCentralPaverVariant, 4.0), floor(uvaCentralPaverVariant / 4.0));
      vec2 uvaCentralPaverDonorLocal = vec2(0.018, 0.028) + uvaCentralPaverUnitLocal * vec2(0.964, 0.944);
      vec2 uvaCentralPaverAtlasUv = (uvaCentralPaverVariantCell * vec2(128.0, 64.0) + uvaCentralPaverDonorLocal * vec2(128.0, 64.0)) / vec2(1024.0, 256.0);
      vec4 uvaCentralPaverColorSample = texture2D(uvaCentralPaverPackedAtlas, uvaCentralPaverAtlasUv);
      vec4 uvaCentralPaverNormalAoSample = texture2D(uvaCentralPaverPackedAtlas, uvaCentralPaverAtlasUv + vec2(0.5, 0.0));
      vec3 uvaCentralPaverPhoto = uvaDecodeSrgb(uvaCentralPaverColorSample.rgb);
      float uvaCentralPaverPhotoLum = max(dot(uvaCentralPaverPhoto, vec3(0.2126, 0.7152, 0.0722)), 0.025);
      float uvaCentralPaverLumRatio = clamp(1.0 + (uvaCentralPaverPhotoLum / 0.1116509 - 1.0) * 0.65, 0.88, 1.12);
      vec3 uvaCentralPaverChromaRatio = clamp(uvaCentralPaverPhoto / vec3(0.2269659, 0.0822827, 0.0630100), 0.88, 1.12);
      vec3 uvaCentralPaverModulation = mix(vec3(uvaCentralPaverLumRatio), uvaCentralPaverChromaRatio, 0.2);
      vec3 uvaCentralPaverPhotographicColor = uvaCentralPaverUnitColor * uvaCentralPaverModulation;
      uvaCentralPaverUnitColor = mix(uvaCentralPaverUnitColor, uvaCentralPaverPhotographicColor, uvaCentralPaverAtlasMask);
      vec3 uvaCentralPaverSampleNormal = uvaCentralPaverNormalAoSample.rgb * 2.0 - 1.0;
      // The tangent frame below is rotated with the domino, so the donor normal
      // components are consumed in their own texture tangent axes here rather
      // than transposed. This preserves the same handed +90-degree orientation
      // as the color donor coordinates for vertical units.
      uvaCentralPaverTangentNormal = normalize(vec3(uvaCentralPaverSampleNormal.xy * 0.22, max(uvaCentralPaverSampleNormal.z, 0.5)));
      uvaCentralPaverNormalWeight = uvaCentralPaverAtlasMask;
      // AO is indirect-only signed microocclusion, not a direct albedo stain;
      // the signed response is hard-capped at ±5% after attenuation.
      uvaCentralPaverIndirectResidual = clamp((uvaCentralPaverNormalAoSample.a - 0.94) * 0.28, -0.05, 0.05) * uvaCentralPaverAtlasMask;
      // Lambert has no roughness channel. The scalar only modulates the
      // existing microrelief response weakly and inversely; there is no
      // specular/PBR split.
      float uvaCentralPaverPhotoResidual = uvaCentralPaverLumRatio - 1.0;
      float uvaCentralPaverRoughnessResidual = uvaCentralPaverColorSample.a - 0.9;
      uvaCentralPaverMicroRelief += (uvaCentralPaverPhotoResidual * 0.025 - uvaCentralPaverRoughnessResidual * 0.018) * uvaCentralPaverAtlasMask;
      // Chainage/lateral tangent frame from the same interpolated physical
      // coordinates. On horizontal walk ribbons this frame is stable; the
      // normal weight remains weak so derivative noise cannot dominate joints.
      vec3 uvaCentralPaverWorldDx = dFdx(vUvaWorldPosition);
      vec3 uvaCentralPaverWorldDy = dFdy(vUvaWorldPosition);
      float uvaCentralPaverFrameDet = uvaCentralPaverPathDx.x * uvaCentralPaverPathDy.y - uvaCentralPaverPathDy.x * uvaCentralPaverPathDx.y;
      if (abs(uvaCentralPaverFrameDet) > 0.00000001) {
        vec3 uvaCentralPaverTangentWorld = (uvaCentralPaverWorldDx * uvaCentralPaverPathDy.y - uvaCentralPaverWorldDy * uvaCentralPaverPathDx.y) / uvaCentralPaverFrameDet;
        vec3 uvaCentralPaverBitangentWorld = (-uvaCentralPaverWorldDx * uvaCentralPaverPathDy.x + uvaCentralPaverWorldDy * uvaCentralPaverPathDx.x) / uvaCentralPaverFrameDet;
        vec3 uvaCentralPaverGeometricWorldNormal = normalize(vUvaWorldNormal);
        uvaCentralPaverTangentWorld -= uvaCentralPaverGeometricWorldNormal * dot(uvaCentralPaverTangentWorld, uvaCentralPaverGeometricWorldNormal);
        uvaCentralPaverBitangentWorld -= uvaCentralPaverGeometricWorldNormal * dot(uvaCentralPaverBitangentWorld, uvaCentralPaverGeometricWorldNormal);
        if (dot(uvaCentralPaverTangentWorld, uvaCentralPaverTangentWorld) > 0.000001 && dot(uvaCentralPaverBitangentWorld, uvaCentralPaverBitangentWorld) > 0.000001) {
          vec3 uvaCentralPaverChainageWorld = normalize(uvaCentralPaverTangentWorld);
          vec3 uvaCentralPaverLateralWorld = normalize(uvaCentralPaverBitangentWorld);
          uvaCentralPaverWorldTangent = uvaCentralPaverChainageWorld;
          uvaCentralPaverWorldBitangent = uvaCentralPaverLateralWorld;
          if (uvaCentralPaverHerringboneSubtype > 0.5) {
            // In path-local coordinates the rotated domino axes are
            // U=(chainage+lateral)/sqrt2 and V=(lateral-chainage)/sqrt2.
            // Horizontal dominoes use donor axes (+U,+V). Vertical dominoes
            // use the handed +90-degree donor axes (+V,-U), exactly matching
            // the (v,1-u) color-donor rotation above.
            vec3 uvaCentralPaverDominoU = normalize(uvaCentralPaverChainageWorld + uvaCentralPaverLateralWorld);
            vec3 uvaCentralPaverDominoV = normalize(uvaCentralPaverLateralWorld - uvaCentralPaverChainageWorld);
            uvaCentralPaverWorldTangent = mix(uvaCentralPaverDominoU, uvaCentralPaverDominoV, uvaCentralPaverHerringboneVertical);
            uvaCentralPaverWorldBitangent = mix(uvaCentralPaverDominoV, -uvaCentralPaverDominoU, uvaCentralPaverHerringboneVertical);
          }
        }
      }
    }
    if (uvaCentralPaverJointCoverage > 0.0001) {
      // Narrow mineral/sand butt joints in the exact herringbone subtype. The
      // color stays warm and shallow rather than black dashed paint; negative
      // microrelief is bounded and only reinforces the already flush/recessed
      // reading. Legacy running-bond subtype zero has exactly zero coverage.
      vec3 uvaCentralHerringboneJointColor = vec3(0.31, 0.235, 0.165) * (0.94 + uvaCentralPaverToneSeed * 0.1 + uvaCentralPaverMicro * 0.3);
      uvaCentralPaverUnitColor = mix(uvaCentralPaverUnitColor, uvaCentralHerringboneJointColor, uvaCentralPaverJointCoverage);
      uvaCentralPaverMicroRelief -= uvaCentralPaverJointCoverage * 0.024;
    }
    uvaDetailColor = mix(uvaDetailColor, uvaCentralPaverUnitColor, uvaCentralPaverUnitFade);
    uvaCentralPaverMicroRelief += (uvaCentralPaverToneSeed - 0.5) * 0.013 * uvaCentralPaverUnitFade + uvaCentralPaverMicro * 0.3;
  }
  if (uvaCentralPaverMortarMask > 0.001) {
    // Warm sand/lime mineral mortar, restrained rather than near-black. Only
    // finite close aggregate/pore terms modulate it; no broad binder or cloudy
    // weathering octave is layered into the exact target construction.
    float uvaCentralPaverJointTone = uvaWalkingGrain * 0.036 + uvaHardscapePore * 0.022;
    vec3 uvaCentralPaverJointColor = vec3(0.132, 0.092, 0.064) * (1.0 + uvaCentralPaverJointTone);
    uvaDetailColor = mix(uvaDetailColor, uvaCentralPaverJointColor, uvaCentralPaverMortarMask);
    uvaCentralPaverMicroRelief += uvaCentralPaverJointTone * 0.24 * uvaCentralPaverMortarMask;
  }
  float uvaAsphaltGrain = uvaWalkingGrain * 1.05 + uvaFineCentered * 0.08;
  float uvaAsphaltWear = uvaMacroCentered * 0.2 + uvaMiddleCentered * 0.16;
  vec3 uvaAsphaltColor = uvaGray + (uvaDetailColor - uvaGray) * (0.93 + uvaDetailMiddle * 0.025);
  uvaAsphaltColor *= 1.0 + uvaAsphaltWear * 0.032 + uvaAsphaltGrain * 0.24 + uvaPavementBinderCentered * 0.18 + uvaHardscapePore * 0.11;
  uvaDetailColor = mix(uvaDetailColor, uvaAsphaltColor, uvaAsphaltMask);
  // Cobb/Shumway hybrid mineral court: geometry owns only the continuous
  // support, macro material boundaries, terraces, and sparse control joints.
  // This keyed branch owns the inferred small-unit herringbone field and the
  // subordinate hairlines inside pale slab bands. Brick-unit length is 0.2 m
  // and thickness 0.1 m (exact 2:1 domino ratio), within the evidence-audit
  // 0.1-0.3 m small-unit range but explicitly inferred rather than measured.
  // Unit arithmetic is world-stable in horizontal XZ and implements the exact
  // domino herringbone tiling verified by the TypeScript twin exact-cover scan.
  vec2 uvaCommerceWorldP = vUvaWorldPosition.xz;
  vec2 uvaCommerceDx = dFdx(uvaCommerceWorldP);
  vec2 uvaCommerceDy = dFdy(uvaCommerceWorldP);
  float uvaCommercePixelPitch = sqrt(max(length(uvaCommerceDx) * length(uvaCommerceDy), 0.0000001));
  float uvaCommerceJointFade = (1.0 - smoothstep(0.018, 0.052, uvaCommercePixelPitch))
    * (1.0 - smoothstep(42.0, 95.0, uvaDetailDistance));
  float uvaCommerceUnitFade = (1.0 - smoothstep(0.06, 0.19, uvaCommercePixelPitch))
    * (1.0 - smoothstep(105.0, 210.0, uvaDetailDistance));
  if (uvaCommerceBrickMask * uvaCommerceUnitFade > 0.001) {
    // 45-degree domino axes. Constants are exact algebraic rotation factors;
    // orientation is a linear dot-product frame, not a trigonometric wave.
    vec2 uvaCommerceRotated = vec2(
      (uvaCommerceWorldP.x + uvaCommerceWorldP.y) * 0.70710678,
      (uvaCommerceWorldP.y - uvaCommerceWorldP.x) * 0.70710678
    );
    float uvaCommerceUThick = 0.1;
    float uvaCommerceCellU = floor(uvaCommerceRotated.x / uvaCommerceUThick);
    float uvaCommerceCellV = floor(uvaCommerceRotated.y / uvaCommerceUThick);
    float uvaCommerceResidue = mod(uvaCommerceCellU - uvaCommerceCellV, 4.0);
    float uvaCommerceVertical = 1.0 - step(2.0, uvaCommerceResidue);
    float uvaCommerceIsUpper = 1.0 - step(0.5, uvaCommerceResidue);
    float uvaCommerceIsRight = step(2.5, uvaCommerceResidue);
    float uvaCommerceOriginCellU = mix(uvaCommerceCellU - uvaCommerceIsRight, uvaCommerceCellU, uvaCommerceVertical);
    float uvaCommerceOriginCellV = mix(uvaCommerceCellV, uvaCommerceCellV - uvaCommerceIsUpper, uvaCommerceVertical);
    float uvaCommerceUnitU = uvaCommerceOriginCellU * uvaCommerceUThick;
    float uvaCommerceUnitV = uvaCommerceOriginCellV * uvaCommerceUThick;
    float uvaCommerceUnitScaleU = mix(uvaCommerceUThick * 2.0, uvaCommerceUThick, uvaCommerceVertical);
    float uvaCommerceUnitScaleV = mix(uvaCommerceUThick, uvaCommerceUThick * 2.0, uvaCommerceVertical);
    float uvaCommerceUnitIndexU = uvaCommerceOriginCellU;
    float uvaCommerceUnitIndexV = uvaCommerceOriginCellV;
    vec2 uvaCommerceUnitId = vec2(uvaCommerceUnitIndexU + uvaCommerceVertical * 19.0, uvaCommerceUnitIndexV - uvaCommerceVertical * 7.0);
    float uvaCommerceToneSeed = uvaHash12(uvaCommerceUnitId * 1.618034 + vec2(4.2, 11.7));
    float uvaCommerceWarmSeed = uvaHash12(uvaCommerceUnitId.yx * 2.317 + vec2(15.1, 3.9));
    float uvaCommerceTone = 0.935 + uvaCommerceToneSeed * 0.13;
    float uvaCommerceWarmth = (uvaCommerceWarmSeed - 0.5) * 0.075;
    vec3 uvaCommerceBrickColor = uvaInputColor * vec3(
      uvaCommerceTone * (1.0 + uvaCommerceWarmth),
      uvaCommerceTone * (0.985 + uvaCommerceWarmSeed * 0.025),
      uvaCommerceTone * (0.965 - uvaCommerceWarmth * 0.58)
    );
    float uvaCommerceMaskStrength = uvaCommerceBrickMask * uvaCommerceUnitFade;
    uvaDetailColor = mix(uvaDetailColor, uvaCommerceBrickColor, uvaCommerceMaskStrength);
    float uvaCommerceJointWidth = 0.008;
    float uvaCommerceLocalU = uvaCommerceRotated.x - uvaCommerceUnitU;
    float uvaCommerceLocalV = uvaCommerceRotated.y - uvaCommerceUnitV;
    float uvaCommerceEdgeU = min(uvaCommerceLocalU, uvaCommerceUnitScaleU - uvaCommerceLocalU);
    float uvaCommerceEdgeV = min(uvaCommerceLocalV, uvaCommerceUnitScaleV - uvaCommerceLocalV);
    float uvaCommerceSeamU = 1.0 - smoothstep(uvaCommerceJointWidth * 0.45, uvaCommerceJointWidth, uvaCommerceEdgeU);
    float uvaCommerceSeamV = 1.0 - smoothstep(uvaCommerceJointWidth * 0.45, uvaCommerceJointWidth, uvaCommerceEdgeV);
    float uvaCommerceJoint = clamp(max(uvaCommerceSeamU, uvaCommerceSeamV), 0.0, 1.0)
      * uvaCommerceBrickMask * uvaCommerceJointFade;
    // Warm narrow sand/lime joints: deliberately not broad black stripes.
    vec3 uvaCommerceJointColor = vec3(0.49, 0.405, 0.295) * (0.9 + uvaCommerceToneSeed * 0.16);
    uvaDetailColor = mix(uvaDetailColor, uvaCommerceJointColor, uvaCommerceJoint * 0.62);
    uvaCommerceJointCoverage += uvaCommerceJoint;
    uvaCommerceMicroRelief += (uvaCommerceToneSeed - 0.5) * 0.045 * uvaCommerceMaskStrength - uvaCommerceJoint * 0.055;
  }
  if (uvaCommerceSlabMask * uvaCommerceUnitFade > 0.001) {
    // Inferred large-format stone/slab hairlines at 0.72 m nominal spacing.
    // These stay narrow and low contrast so they remain subordinate to the
    // geometrically owned sparse control joints and macroscopic band edges.
    float uvaSlabPitch = 0.72;
    float uvaSlabJointWidth = 0.006;
    vec2 uvaSlabCell = floor(uvaCommerceWorldP / uvaSlabPitch);
    vec2 uvaSlabLocal = mod(uvaCommerceWorldP, vec2(uvaSlabPitch));
    vec2 uvaSlabEdge = min(uvaSlabLocal, vec2(uvaSlabPitch) - uvaSlabLocal);
    float uvaSlabToneSeed = uvaHash12(uvaSlabCell * 1.618034 + vec2(8.4, 5.9));
    float uvaSlabTone = 0.965 + uvaSlabToneSeed * 0.055;
    vec3 uvaSlabColor = uvaInputColor * vec3(uvaSlabTone * 1.005, uvaSlabTone, uvaSlabTone * 0.985);
    float uvaSlabMaskStrength = uvaCommerceSlabMask * uvaCommerceUnitFade;
    uvaDetailColor = mix(uvaDetailColor, uvaSlabColor, uvaSlabMaskStrength);
    float uvaSlabHairline = clamp(max(
      1.0 - smoothstep(uvaSlabJointWidth * 0.45, uvaSlabJointWidth, uvaSlabEdge.x),
      1.0 - smoothstep(uvaSlabJointWidth * 0.45, uvaSlabJointWidth, uvaSlabEdge.y)
    ), 0.0, 1.0) * uvaCommerceSlabMask * uvaCommerceJointFade;
    uvaDetailColor = mix(uvaDetailColor, vec3(0.43, 0.395, 0.325), uvaSlabHairline * 0.34);
    uvaCommerceJointCoverage += uvaSlabHairline * 0.65;
    uvaCommerceMicroRelief += (uvaSlabToneSeed - 0.5) * 0.022 * uvaSlabMaskStrength - uvaSlabHairline * 0.035;
  }
  float uvaBrickMortarRelief = max(uvaBrickMortarCoverage, uvaBrickMortarVerticalCoverage) * uvaBrickDetailFade;
  float uvaCentralContinuousSuppress = max(max(uvaCentralPaverLane, uvaCentralPaverMortarMask), uvaCurvedBluestoneLane);
  float uvaSharedContinuousRelief = (uvaMiddleCentered * 0.14 + uvaFineCentered * 0.08 + uvaWalkingGrain * 0.42 + uvaBrushCentered * 0.1 + uvaTurfFiberCentered * 0.28 + uvaMineralPore * 0.09 + uvaHardscapePore * 0.12) * (1.0 - uvaCentralContinuousSuppress);
  float uvaReliefSignal = uvaSharedContinuousRelief - uvaBrickMortarRelief * 0.038 + uvaCommerceMicroRelief + uvaCentralPaverMicroRelief + uvaCurvedBluestoneMicroRelief;
  float uvaReliefMask = clamp(uvaMineralMask * 0.72 + uvaWarmCastConcreteMask * 0.68 + uvaAsphaltMask * 0.86 + uvaBrickMask * 0.42 + uvaClayMask * 0.58 + uvaCentralPaverLane * 0.52 + uvaCentralPaverMortarMask * 0.38 + uvaCurvedBluestoneLane * 0.5 + uvaPaintedTrimMask * 0.54 + uvaVegetationMask * uvaGroundFacing * 0.45 + uvaSoilMask * 0.38 + uvaCommerceBrickMask * 0.74 + uvaCommerceSlabMask * 0.68, 0.0, 1.0);
  float uvaWarmCastConcreteRelief = uvaWarmCastConcreteBinderCentered * 0.16 * uvaWarmCastConcreteMask;
  uvaSurfaceMicroRelief = clamp((uvaReliefSignal * uvaReliefMask + uvaWarmCastConcreteRelief) * uvaNearDetailFade, -0.16, 0.16);
  // Mineral and masonry retain only a weak grazing response, and that response
  // is gated by the same micro-surface signal rather than applied as a uniform
  // plastic sheen over flat albedo.
  float uvaSheenTextureGate = clamp(0.68 + uvaWalkingGrain * 0.62 + uvaMiddleCentered * 0.18 + uvaTurfFiberCentered * 0.14 + uvaMineralPore * 0.18, 0.42, 1.0);
  float uvaFacadeBrickRoughnessResponse = mix(1.0, clamp(1.08 - uvaFacadeBrickRoughness * 0.24, 0.82, 1.04), uvaFacadeBrickDetailWeight);
  uvaSurfaceGrazingSheen = (uvaMineralMask * 0.018 + uvaWarmCastConcreteMask * 0.014 + uvaAsphaltMask * 0.013 + uvaClayMask * 0.012 + uvaBrickMask * 0.006 * uvaFacadeBrickRoughnessResponse + uvaPaintedTrimMask * 0.009) * uvaMicroDetailFade * uvaSheenTextureGate;
  float uvaSharedProceduralSurfaceHeight = (uvaMiddleCentered * 0.16
    + uvaFineCentered * 0.075
    + uvaBrushCentered * 0.065
    + uvaWalkingGrain * 0.04
    + uvaTurfFiberCentered * 0.12
    + uvaTurfSwardCentered * 0.035
    + uvaPavementBinderCentered * 0.06
    + uvaWarmCastConcreteBinderCentered * 0.075
    + uvaMineralPore * 0.08
    + uvaHardscapePore * 0.1) * (1.0 - uvaCentralContinuousSuppress);
  float uvaProceduralSurfaceHeight = uvaSharedProceduralSurfaceHeight
    - uvaBrickMortarRelief * 0.13
    + uvaCommerceMicroRelief * 0.62
    + uvaCentralPaverMicroRelief * 0.55
    + uvaCurvedBluestoneMicroRelief * 0.58
    - uvaCommerceJointCoverage * 0.035;
  uvaSurfaceBumpHeight = clamp(uvaProceduralSurfaceHeight, -0.09, 0.09);
  uvaSurfaceBumpStrength = uvaReliefMask * uvaNearDetailFade * ${glslFloat(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpStrength)};

  if (uvaFacadeLane > 0.5) {
    vec4 uvaOpeningGrid = uvaFacadeOpeningGrid(uvaOpeningGridIndex);
    float uvaFloorPitch = uvaOpeningGrid.x;
    float uvaBayPitch = uvaOpeningGrid.y;
    float uvaAlignedPunched = (uvaOpeningIndex > 0.5 && uvaOpeningIndex < 1.5 && uvaConfidenceIndex < 1.5) ? 1.0 : 0.0;
    float uvaHeightTop = max(uvaHeightQ * 0.5, 2.0);
    float uvaEvidenceScale = uvaConfidenceIndex < 1.5 ? 1.0 : (uvaConfidenceIndex < 2.5 ? 0.62 : 0.18);
    float uvaShaderOpeningScale = uvaEvidenceScale * (1.0 - uvaGeometricOpeningOwner) * (1.0 - uvaSuppressProceduralOpenings);
    
    float uvaVerticalMask = smoothstep(0.72, 1.05, uvaFacadeUv.y) * (1.0 - smoothstep(uvaHeightTop - 0.52, uvaHeightTop - 0.08, uvaFacadeUv.y));
    float uvaFacadeY = max(uvaFacadeUv.y, 0.0);
    float uvaFloorDistance = abs(fract(uvaFacadeY / uvaFloorPitch + 0.5) - 0.5) * uvaFloorPitch;
    float uvaFloorLine = 1.0 - smoothstep(0.025, 0.078, uvaFloorDistance);
    float uvaFloorStrength = 0.025;
    float uvaOpeningFill = 0.0;
    float uvaOpeningFrame = 0.0;
    float uvaOpeningWidth = 0.0;
    float uvaOpeningHeight = 0.0;
    if (uvaOpeningIndex > 0.5 && uvaOpeningIndex < 1.5) {
      uvaFloorStrength = 0.105;
      uvaOpeningWidth = uvaOpeningGrid.z;
      uvaOpeningHeight = uvaOpeningGrid.w;
      uvaOpeningFill = 0.3;
      uvaOpeningFrame = 0.15;
    } else if (uvaOpeningIndex > 1.5 && uvaOpeningIndex < 2.5) {
      uvaFloorStrength = 0.145;
      uvaOpeningWidth = uvaBayPitch * 0.72;
      uvaOpeningHeight = min(1.45, uvaFloorPitch * 0.43);
      uvaOpeningFill = 0.34;
      uvaOpeningFrame = 0.16;
    } else if (uvaOpeningIndex > 2.5 && uvaOpeningIndex < 3.5) {
      uvaFloorStrength = 0.1;
      uvaOpeningWidth = uvaBayPitch * 0.82;
      uvaOpeningHeight = uvaFloorPitch * 0.62;
      uvaOpeningFill = 0.38;
      uvaOpeningFrame = 0.14;
    } else if (uvaOpeningIndex > 3.5 && uvaOpeningIndex < 4.5) {
      uvaFloorStrength = 0.11;
      uvaOpeningWidth = min(1.0, uvaBayPitch * 0.34);
      uvaOpeningHeight = min(1.5, uvaFloorPitch * 0.46);
      uvaOpeningFill = 0.28;
      uvaOpeningFrame = 0.15;
    } else if (uvaOpeningIndex > 4.5 && uvaOpeningIndex < 5.5) {
      uvaFloorStrength = 0.18;
    } else if (uvaOpeningIndex > 5.5 && uvaOpeningIndex < 6.5) {
      uvaFloorStrength = 0.045;
      uvaOpeningWidth = 0.74;
      uvaOpeningHeight = 1.0;
      uvaOpeningFill = 0.11;
      uvaOpeningFrame = 0.08;
    } else if (uvaOpeningIndex > 6.5) {
      uvaFloorStrength = 0.115;
      uvaOpeningWidth = min(1.42, uvaBayPitch * 0.48);
      uvaOpeningHeight = min(1.72, uvaFloorPitch * 0.52);
      uvaOpeningFill = 0.32;
      uvaOpeningFrame = 0.16;
    }
    uvaDetailColor *= 1.0 - uvaFloorLine * uvaFloorStrength * uvaEvidenceScale * uvaVerticalMask * uvaMidDetailFade;
    uvaOpeningWidth = max(uvaOpeningWidth, 0.1);
    uvaOpeningHeight = max(uvaOpeningHeight, 0.1);

    float uvaXInBay = (fract(uvaFacadeUv.x / uvaBayPitch + 0.5) - 0.5) * uvaBayPitch;
    float uvaFloorIndex = floor(uvaFacadeY / uvaFloorPitch);
    float uvaYInFloor = uvaFacadeY - uvaFloorIndex * uvaFloorPitch;
    float uvaCenterY = 1.76;
    float uvaYFromCenter = uvaYInFloor - uvaCenterY;
    float uvaOpeningPixelPitchX = max(fwidth(uvaFacadeUv.x), 0.0001);
    float uvaOpeningPixelPitchY = max(fwidth(uvaFacadeUv.y), 0.0001);
    float uvaOpeningLineFadeX = 1.0 - smoothstep(0.028, 0.085, uvaOpeningPixelPitchX);
    float uvaOpeningLineFadeY = 1.0 - smoothstep(0.028, 0.085, uvaOpeningPixelPitchY);
    float uvaOpeningFrameFade = min(uvaOpeningLineFadeX, uvaOpeningLineFadeY);
    float uvaWindowCoordinateX = uvaFacadeUv.x;
    float uvaWindowCoordinateY = uvaFacadeY - uvaCenterY;
    float uvaXOuter = uvaPeriodicBoxCoverage(uvaWindowCoordinateX, uvaBayPitch, uvaOpeningWidth * 0.5 + 0.045, uvaOpeningPixelPitchX);
    float uvaYOuter = uvaPeriodicBoxCoverage(uvaWindowCoordinateY, uvaFloorPitch, uvaOpeningHeight * 0.5 + 0.045, uvaOpeningPixelPitchY);
    float uvaXCore = uvaPeriodicBoxCoverage(uvaWindowCoordinateX, uvaBayPitch, max(0.04, uvaOpeningWidth * 0.5 - 0.0185), uvaOpeningPixelPitchX);
    float uvaYCore = uvaPeriodicBoxCoverage(uvaWindowCoordinateY, uvaFloorPitch, max(0.04, uvaOpeningHeight * 0.5 - 0.0185), uvaOpeningPixelPitchY);
    float uvaBayPixels = uvaBayPitch / max(uvaOpeningPixelPitchX, 0.0001);
    float uvaAperturePixelsX = uvaOpeningWidth / max(uvaOpeningPixelPitchX, 0.0001);
    float uvaApertureContrast = mix(0.08, 1.0, smoothstep(6.0, 14.0, uvaAperturePixelsX));
    float uvaCompressionConverge = 1.0 - smoothstep(4.0, 11.0, uvaAperturePixelsX);
    float uvaXOuterDuty = min((uvaOpeningWidth + 0.09) / uvaBayPitch, 1.0);
    float uvaXCoreDuty = min(max(0.08, uvaOpeningWidth - 0.037) / uvaBayPitch, 1.0);
    uvaXOuter = mix(uvaXOuter, uvaXOuterDuty, uvaCompressionConverge);
    uvaXCore = mix(uvaXCore, uvaXCoreDuty, uvaCompressionConverge);
    float uvaWindowOuter = uvaXOuter * uvaYOuter * uvaVerticalMask;
    float uvaWindowCore = uvaXCore * uvaYCore * uvaVerticalMask;
    float uvaWindowFrame = clamp(uvaWindowOuter - uvaWindowCore, 0.0, 1.0);
    float uvaOpeningActive = step(0.001, uvaOpeningFill);
    float uvaWindowFill = uvaWindowCore * uvaOpeningFill * uvaShaderOpeningScale * uvaMidDetailFade;
    float uvaWindowOccupancyX = 1.0 - smoothstep(uvaOpeningWidth * 0.5 + 0.055, uvaOpeningWidth * 0.5 + 0.095, abs(uvaXInBay));
    float uvaWindowOccupancyY = 1.0 - smoothstep(uvaOpeningHeight * 0.5 + 0.055, uvaOpeningHeight * 0.5 + 0.095, abs(uvaYFromCenter));
    float uvaWindowOpeningCoverage = clamp(uvaWindowOccupancyX * uvaWindowOccupancyY * uvaVerticalMask * uvaOpeningActive * uvaShaderOpeningScale, 0.0, 1.0);
    float uvaAppliedOpeningDetail = 1.0;
    float uvaBayIndex = floor(uvaFacadeUv.x / uvaBayPitch + 0.5);
    float uvaOpeningCellSeed = uvaHash12(vec2(uvaBayIndex * 1.71 + uvaOpeningGridIndex * 5.13, uvaFloorIndex * 3.37 + uvaSeedUnit * 11.0));
    // Shader-only openings are opaque interior backing with the same restrained
    // reflectance language as geometric punched panes. The base starts at the
    // bounded dark interior calibration, then is compressed toward luminance so
    // the shaded opening reads dark/neutral rather than as a cyan sticker.
    float uvaBackingOpeningVariation = ${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationBase)} + uvaOpeningCellSeed * ${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationRange)};
    vec3 uvaBackingInteriorBase = vec3(${glslFloat(GLASS_RESPONSE_CALIBRATION.backingInteriorRed)}, ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingInteriorGreen)}, ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingInteriorBlue)}) * uvaBackingOpeningVariation;
    float uvaBackingInteriorLuminance = dot(uvaBackingInteriorBase, vec3(0.2126, 0.7152, 0.0722));
    vec3 uvaBackingNeutralInterior = vec3(uvaBackingInteriorLuminance) * vec3(${glslFloat(1 - GLASS_RESPONSE_CALIBRATION.interiorCoolBias)}, 1.0, ${glslFloat(1 + GLASS_RESPONSE_CALIBRATION.interiorCoolBias)});
    vec3 uvaBackingGlass = mix(uvaBackingInteriorBase, uvaBackingNeutralInterior, ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingNeutralMix)});
    float uvaBackingSideDistance = max(uvaOpeningWidth * 0.5 - abs(uvaXInBay), 0.0);
    float uvaBackingHeadDistance = max(uvaOpeningHeight * 0.5 - uvaYFromCenter, 0.0);
    float uvaBackingEdgeShade = min(
      ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingEdgeCombinedMax)},
      ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingEdgeSideMax)} * uvaBackingEdgeFade(uvaBackingSideDistance)
        + ${glslFloat(GLASS_RESPONSE_CALIBRATION.backingEdgeHeadMax)} * uvaBackingEdgeFade(uvaBackingHeadDistance)
    );
    uvaBackingGlass *= 1.0 - uvaBackingEdgeShade;
    float uvaBackingFill = clamp(uvaWindowFill * uvaApertureContrast * 3.5, 0.0, 0.98);
    uvaBackingGlassMask = uvaBackingFill;
    uvaBackingGlassReflectSeed = uvaHash12(vec2(uvaFloorIndex * 4.73 + uvaOpeningGridIndex * 2.19, uvaBayIndex * 1.37 + uvaSeedUnit * 17.0));
    uvaDetailColor = mix(uvaDetailColor, uvaBackingGlass, uvaBackingFill);
    float uvaFacadeLitRandom = uvaHash12(vec2(uvaBayIndex + uvaSeedUnit * 19.0 + uvaOpeningGridIndex * 3.0, uvaFloorIndex * 7.0 + uvaSeedUnit * 31.0));
    float uvaFacadeLitBrightness = uvaHash12(vec2(uvaFloorIndex * 11.0 + uvaSeedUnit * 13.0, uvaBayIndex * 3.0 + uvaSeedUnit * 23.0 + uvaOpeningGridIndex));
    float uvaFacadeLitWindow = step(0.82, uvaFacadeLitRandom) * uvaWindowCore * uvaOpeningActive * uvaShaderOpeningScale * uvaMidDetailFade * uvaWarmLightAmount * uvaSurfaceDetail * uvaApertureContrast;
    totalEmissiveRadiance += vec3(0.62, 0.22, 0.035) * (0.35 + uvaFacadeLitBrightness * 0.45) * uvaFacadeLitWindow * 0.38;
    vec3 uvaCasingColor = mix(uvaDetailColor, vec3(0.68, 0.64, 0.535), 0.68) * (0.94 + uvaOpeningCellSeed * 0.05);
    float uvaJambFrame = clamp(uvaXOuter - uvaXCore, 0.0, 1.0) * uvaYCore * uvaVerticalMask;
    float uvaHeadSillFrame = uvaXOuter * clamp(uvaYOuter - uvaYCore, 0.0, 1.0) * uvaVerticalMask;
    float uvaCasingShape = clamp(uvaHeadSillFrame * 1.3 + uvaJambFrame * 0.06, 0.0, 1.0);
    float uvaCasingAmount = uvaCasingShape * uvaOpeningFrame * uvaShaderOpeningScale * uvaMidDetailFade * uvaOpeningFrameFade * uvaApertureContrast;
    uvaDetailColor = mix(uvaDetailColor, uvaCasingColor, clamp(uvaCasingAmount * 4.2, 0.0, 0.68));

    float uvaLintelHorizontal = uvaPeriodicBoxCoverage(uvaWindowCoordinateX, uvaBayPitch, uvaOpeningWidth * 0.5 + 0.09, uvaOpeningPixelPitchX);
    float uvaLintel = uvaPixelBoxCoverage(uvaYFromCenter - uvaOpeningHeight * 0.5 - 0.1, 0.055, uvaOpeningPixelPitchY) * uvaLintelHorizontal;
    float uvaSill = uvaPixelBoxCoverage(uvaYFromCenter + uvaOpeningHeight * 0.5 + 0.1, 0.055, uvaOpeningPixelPitchY) * uvaLintelHorizontal;
    uvaDetailColor *= 1.0 - uvaLintel * 0.06 * uvaOpeningActive * uvaShaderOpeningScale * uvaNearDetailFade * uvaOpeningLineFadeY * uvaAppliedOpeningDetail * uvaApertureContrast;
    uvaDetailColor *= 1.0 + uvaSill * 0.04 * uvaOpeningActive * uvaShaderOpeningScale * uvaNearDetailFade * uvaOpeningLineFadeY * uvaAppliedOpeningDetail * uvaApertureContrast;


    float uvaContact = (1.0 - smoothstep(0.02, 0.72, uvaFacadeUv.y)) * step(-0.25, uvaFacadeUv.y);
    float uvaPlinthCap = 1.0 - smoothstep(0.025, 0.07, abs(uvaFacadeUv.y - 0.72));
    uvaDetailColor *= 1.0 - uvaContact * 0.105 * uvaMidDetailFade;
    uvaDetailColor *= 1.0 - uvaPlinthCap * 0.07 * uvaEvidenceScale * uvaNearDetailFade;

    float uvaTopDistance = uvaHeightTop - uvaFacadeUv.y;
    float uvaTopShadow = (1.0 - smoothstep(0.05, 0.62, uvaTopDistance)) * step(0.0, uvaTopDistance);
    float uvaRooflineStrength = 0.0;
    if (uvaRooflineIndex < 0.5) uvaRooflineStrength = 0.12;
    else if (uvaRooflineIndex < 1.5) uvaRooflineStrength = 0.085;
    else if (uvaRooflineIndex < 2.5) uvaRooflineStrength = 0.1;
    else if (uvaRooflineIndex < 3.5) uvaRooflineStrength = 0.09;
    else if (uvaRooflineIndex < 4.5) uvaRooflineStrength = 0.075;
    uvaDetailColor *= 1.0 - uvaTopShadow * uvaRooflineStrength * uvaEvidenceScale * uvaMidDetailFade;

    if (uvaMaterialIndex < 0.5) {
      float uvaBrickCourse = floor(uvaFacadeUv.y * 12.0);
      float uvaBrickOffset = mod(uvaBrickCourse, 2.0) * 0.12;
      float uvaBrickJointFade = (1.0 - smoothstep(0.006, 0.026, uvaOpeningPixelPitchX)) * (1.0 - uvaAlignedPunched);
      float uvaVerticalJoint = uvaPeriodicBoxCoverage(uvaFacadeUv.x + uvaBrickOffset, 0.24, 0.012, uvaOpeningPixelPitchX) * uvaBrickJointFade;
      uvaDetailColor *= 1.0 - uvaVerticalJoint * 0.045 * uvaMicroDetailFade * (1.0 - uvaWindowOpeningCoverage);
    }
  }

  float uvaRoofDistance = min(
    distance(uvaBase, vec3(0.03955, 0.05286, 0.07036)),
    distance(uvaBase, vec3(0.02029, 0.02732, 0.03689))
  );
  float uvaRoofMask = (1.0 - smoothstep(0.01, 0.04, uvaRoofDistance)) * smoothstep(0.22, 0.48, uvaDetailNormal.y);
  if (uvaRoofMask > 0.001) {
    float uvaRoofGrain = uvaValueNoise(vUvaWorldPosition.xz * 1.7 + vec2(4.2, 8.4));
    uvaDetailColor *= mix(1.0, 0.945 + uvaRoofGrain * 0.095, uvaRoofMask * uvaNearDetailFade);
    vec2 uvaSlopeDirection = uvaDetailNormal.xz;
    float uvaSlopeLength = length(uvaSlopeDirection);
    float uvaSlopeAmount = smoothstep(0.08, 0.28, uvaSlopeLength);
    float uvaCourseCoordinate = dot(vUvaWorldPosition.xz, uvaSlopeDirection / max(uvaSlopeLength, 0.001));
    float uvaRoofCourseDistance = abs(fract(uvaCourseCoordinate / 0.34 + 0.5) - 0.5) * 0.34;
    float uvaRoofCourse = 1.0 - smoothstep(0.012, 0.04, uvaRoofCourseDistance);
    uvaDetailColor *= 1.0 - uvaRoofCourse * 0.055 * uvaRoofMask * uvaSlopeAmount * uvaNearDetailFade;
    float uvaFlatRoof = smoothstep(0.86, 0.97, uvaDetailNormal.y);
    float uvaMembraneX = abs(fract(vUvaWorldPosition.x / 3.8 + 0.5) - 0.5) * 3.8;
    float uvaMembraneZ = abs(fract(vUvaWorldPosition.z / 3.8 + 0.5) - 0.5) * 3.8;
    float uvaMembraneSeam = max(
      1.0 - smoothstep(0.018, 0.055, uvaMembraneX),
      1.0 - smoothstep(0.018, 0.055, uvaMembraneZ)
    );
    uvaDetailColor *= 1.0 - uvaMembraneSeam * 0.045 * uvaRoofMask * uvaFlatRoof * uvaMidDetailFade;
  }

  diffuseColor.rgb = mix(uvaBase, uvaDetailColor, uvaSurfaceDetail);

}
`;

const SIMPLE_SURFACE_DETAIL_COLOR = /* glsl */ `
#include <color_fragment>
${COVERED_WALK_LIGHTING_INPUTS}
float uvaSurfaceMicroRelief = 0.0;
float uvaSurfaceGrazingSheen = 0.0;
float uvaSurfaceBumpHeight = 0.0;
float uvaSurfaceBumpStrength = 0.0;
float uvaSkyOcclusion = 0.0;
vec3 uvaFacadeBrickTangentNormal = vec3(0.0, 0.0, 1.0);
float uvaFacadeBrickNormalWeight = 0.0;
vec3 uvaCentralPaverTangentNormal = vec3(0.0, 0.0, 1.0);
vec3 uvaCentralPaverWorldTangent = vec3(1.0, 0.0, 0.0);
vec3 uvaCentralPaverWorldBitangent = vec3(0.0, 0.0, 1.0);
float uvaCentralPaverNormalWeight = 0.0;
float uvaCentralPaverIndirectResidual = 0.0;
float uvaCurvedBluestoneIndirectResidual = 0.0;
if (uvaSurfaceDetail > 0.001) {
  vec3 uvaDetailNormal = normalize(vUvaWorldNormal);
  vec2 uvaDetailUv = abs(uvaDetailNormal.y) > 0.55
    ? vec2(vUvaWorldPosition.x * 0.86 - vUvaWorldPosition.z * 0.5, vUvaWorldPosition.x * 0.5 + vUvaWorldPosition.z * 0.86)
    : (abs(uvaDetailNormal.x) > abs(uvaDetailNormal.z) ? vec2(vUvaWorldPosition.z, vUvaWorldPosition.y) : vec2(vUvaWorldPosition.x, vUvaWorldPosition.y));
  float uvaDetailDistance = length(vUvaWorldPosition - cameraPosition);
  float uvaDetailPixelPitch = max(fwidth(uvaDetailUv.x), fwidth(uvaDetailUv.y));
  float uvaMacroFade = 1.0 - smoothstep(3.5, 9.0, uvaDetailPixelPitch);
  float uvaMidFade = (1.0 - smoothstep(120.0, 320.0, uvaDetailDistance)) * (1.0 - smoothstep(0.38, 1.15, uvaDetailPixelPitch));
  float uvaDetailMacro = uvaValueNoise(uvaDetailUv * 0.024 + vec2(5.9, 1.7));
  float uvaDetailMiddle = uvaValueNoise(uvaDetailUv * 0.31 + vec2(7.1, 3.7));
  float uvaMacroWeight = smoothstep(0.18, 0.55, uvaSurfaceDetail);
  float uvaMacroCentered = (mix(0.5, uvaDetailMacro, uvaMacroWeight) - 0.5) * uvaMacroFade;
  float uvaMiddleCentered = (uvaDetailMiddle - 0.5) * uvaMidFade;
  diffuseColor.rgb *= 1.0 + uvaMacroCentered * 0.045 + uvaMiddleCentered * 0.065;
  float uvaNearDetailFade = 1.0 - smoothstep(70.0, 220.0, uvaDetailDistance);
  float uvaMicroDetailFade = 1.0 - smoothstep(24.0, 72.0, uvaDetailDistance);
  uvaSurfaceMicroRelief = clamp(uvaMiddleCentered * 0.24 * uvaNearDetailFade, -0.08, 0.08);
  uvaSurfaceGrazingSheen = 0.006 * uvaMicroDetailFade;
}
`;

const MINIMAL_SURFACE_DETAIL_COLOR = /* glsl */ `
#include <color_fragment>
${COVERED_WALK_LIGHTING_INPUTS}
float uvaSurfaceMicroRelief = 0.0;
float uvaSurfaceGrazingSheen = 0.0;
float uvaSurfaceBumpHeight = 0.0;
float uvaSurfaceBumpStrength = 0.0;
float uvaSkyOcclusion = 0.0;
vec3 uvaFacadeBrickTangentNormal = vec3(0.0, 0.0, 1.0);
float uvaFacadeBrickNormalWeight = 0.0;
vec3 uvaCentralPaverTangentNormal = vec3(0.0, 0.0, 1.0);
vec3 uvaCentralPaverWorldTangent = vec3(1.0, 0.0, 0.0);
vec3 uvaCentralPaverWorldBitangent = vec3(0.0, 0.0, 1.0);
float uvaCentralPaverNormalWeight = 0.0;
float uvaCentralPaverIndirectResidual = 0.0;
float uvaCurvedBluestoneIndirectResidual = 0.0;
`;

export interface AerialPerspectiveFogSample {
  distanceMeters: number;
  cameraY: number;
  worldY: number;
  aerialDistanceDensity: number;
  aerialHeightDensity: number;
  fogHeightFalloff: number;
  fogMax: number;
}

/** TypeScript twin of the analytic density multiplier in the shared GLSL fog
 * chunk. The multiplier is dimensionless; multiplying it by ray length gives
 * the low-level optical-path integral in meters. */
export function aerialHeightDensityMultiplier(cameraY: number, worldY: number, fogHeightFalloff: number): number {
  const falloff = Math.max(fogHeightFalloff, 0.0001);
  const rayRise = worldY - cameraY;
  const density = Math.abs(rayRise) < 0.001
    ? Math.exp(-falloff * cameraY)
    : (Math.exp(-falloff * cameraY) - Math.exp(-falloff * worldY)) / (falloff * rayRise);
  return Math.min(1.35, Math.max(0.55, density));
}

/** Deterministic twin of the custom material extinction curve: uniform
 * distance optical depth plus the height-integrated low-level optical depth. */
export function aerialPerspectiveFogFactor(sample: AerialPerspectiveFogSample): number {
  const uniformDistanceOD = sample.aerialDistanceDensity * sample.distanceMeters;
  const analyticHeightIntegral = sample.distanceMeters * aerialHeightDensityMultiplier(sample.cameraY, sample.worldY, sample.fogHeightFalloff);
  const lowLevelOD = sample.aerialHeightDensity * analyticHeightIntegral;
  return Math.min(1 - Math.exp(-(uniformDistanceOD + lowLevelOD)), sample.fogMax);
}

/** Zero-mean Rayleigh slope coefficients for representative red/green/blue
 * wavelengths (650/530/470 nm), normalized against green and then mean-
 * centered. Their exact sum is zero, so the spectral transmission redistributes
 * chromatic extinction around the PR114 scalar optical depth rather than adding
 * an exposure control. */
export const AERIAL_SPECTRAL_EXTINCTION_COEFFICIENTS = [-0.57765033, -0.01967861, 0.59732894] as const;

/** Dimensionless sun-relative single-scatter scale mirrored exactly in GLSL.
 * Extinction remains direction independent; this term only apportions the
 * radiance scattered into the view ray. The approximation combines the
 * symmetric Rayleigh `(1 + cos²θ)` lobe with a moderate aerosol
 * Henyey-Greenstein lobe (`g = 0.5`, 75% aerosol weight chosen for the hazy
 * UVA preset range). Both phase lobes omit the same positive normalization
 * factor, which cancels when the mixture is normalized to exactly one at side
 * scatter, thereby preserving PR114's perpendicular/near-field calibration. The finite clamp is
 * a whiteout guard for exact sun alignment rather than a distance retune. */
export function aerialDirectionalInscatterScale(sunwardDot: number, forwardScatterAmount: number): number {
  const cosTheta = Math.max(-1, Math.min(1, sunwardDot));
  const aerosolG = 0.5;
  const aerosolWeight = 0.75;
  const rayleighWeight = 1 - aerosolWeight;
  const gg = aerosolG * aerosolG;
  const denominator = 1 + gg - 2 * aerosolG * cosTheta;
  const aerosolPhase = (1 - gg) / (denominator * Math.sqrt(denominator));
  const rayleighPhase = 0.75 * (1 + cosTheta * cosTheta);
  const sideDenominator = 1 + gg;
  const sideAerosolPhase = (1 - gg) / (sideDenominator * Math.sqrt(sideDenominator));
  const sidePhase = rayleighWeight * 0.75 + aerosolWeight * sideAerosolPhase;
  const normalizedPhase = (rayleighWeight * rayleighPhase + aerosolWeight * aerosolPhase) / sidePhase;
  return Math.max(0.86, Math.min(1.58, 1 + forwardScatterAmount * (normalizedPhase - 1)));
}

/** Spectrally dependent surface-transmission multiplier relative to the
 * scalar PR114 extinction partition. Positive coefficients extinct more
 * strongly; the coefficient vector above is zero-mean, making the multiplier
 * exactly one at zero optical depth and preventing a systematic exposure shift. */
export function aerialSpectralTransmissionMultiplier(totalOpticalDepth: number, spectralCoefficient: number, spectralExtinction: number): number {
  return Math.exp(-totalOpticalDepth * spectralExtinction * spectralCoefficient);
}

export const ATMOSPHERIC_FOG_UNIFORM_DECLARATIONS = /* glsl */ `
uniform vec3 uvaHorizonAway;
uniform vec3 uvaHorizonSun;
uniform vec2 uvaSunAzimuth;
uniform float uvaFogDensity;
uniform float uvaAerialDistanceDensity;
uniform float uvaAerialHeightDensity;
uniform float uvaAerialForwardScatter;
uniform float uvaAerialSpectralExtinction;
uniform float uvaFogMax;
uniform float uvaFogDesat;
uniform float uvaFogHeightFalloff;
`;

export function bindAtmosphericFogUniforms(uniforms: Record<string, THREE.IUniform>): void {
  uniforms.uvaHorizonAway = ATMOSPHERE_UNIFORMS.horizonAway;
  uniforms.uvaHorizonSun = ATMOSPHERE_UNIFORMS.horizonSun;
  uniforms.uvaSunAzimuth = ATMOSPHERE_UNIFORMS.sunAzimuth;
  uniforms.uvaFogDensity = ATMOSPHERE_UNIFORMS.fogDensity;
  uniforms.uvaAerialDistanceDensity = ATMOSPHERE_UNIFORMS.aerialDistanceDensity;
  uniforms.uvaAerialHeightDensity = ATMOSPHERE_UNIFORMS.aerialHeightDensity;
  uniforms.uvaAerialForwardScatter = ATMOSPHERE_UNIFORMS.aerialForwardScatter;
  uniforms.uvaAerialSpectralExtinction = ATMOSPHERE_UNIFORMS.aerialSpectralExtinction;
  uniforms.uvaFogMax = ATMOSPHERE_UNIFORMS.fogMax;
  uniforms.uvaFogDesat = ATMOSPHERE_UNIFORMS.fogDesat;
  uniforms.uvaFogHeightFalloff = ATMOSPHERE_UNIFORMS.fogHeightFalloff;
}

/** Shared directional aerial-extinction chunk. The world-position expression
 * is the only material-local input so Lambert world materials and the
 * photographic colonnade paver cannot drift into separate fog models. The
 * scene-linear adapter is used by the owned Lambert materials before tone
 * mapping; the post-output adapter is retained for the photographic paver
 * integration point. Both adapters evaluate the same optical depth, spectral
 * extinction, desaturation, and inscatter model. */
export function createAtmosphericFogChunk(worldPositionExpression: string, transferAdapter: "scene-linear" | "post-output" = "post-output"): string {
  const decodeSurface = transferAdapter === "scene-linear"
    ? "vec3 uvaSurfaceLinear = gl_FragColor.rgb;"
    : "vec3 uvaSurfaceLinear = sRGBTransferEOTF(vec4(gl_FragColor.rgb, 1.0)).rgb;";
  const toneMapHorizon = transferAdapter === "scene-linear"
    ? ""
    : `#if defined( TONE_MAPPING )
  uvaHorizonLinear = toneMapping(uvaHorizonLinear);
#endif`;
  const encodeOutput = transferAdapter === "scene-linear"
    ? "gl_FragColor.rgb = uvaFoggedLinear;"
    : "gl_FragColor.rgb = sRGBTransferOETF(vec4(uvaFoggedLinear, 1.0)).rgb;";
  const spectralTransmissionCoefficients = AERIAL_SPECTRAL_EXTINCTION_COEFFICIENTS.map((coefficient) => glslFloat(-coefficient)).join(", ");
  return /* glsl */ `
#ifdef USE_FOG
vec3 uvaRay = ${worldPositionExpression} - cameraPosition;
float uvaDistance = length(uvaRay);
if (uvaDistance > 0.001) {
  vec3 uvaDir = uvaRay / uvaDistance;
  float uvaFlatLength = max(length(uvaDir.xz), 0.0001);
  vec2 uvaFlatDir = uvaDir.xz / uvaFlatLength;
  float uvaSunwardDot = clamp(dot(uvaFlatDir, uvaSunAzimuth), -1.0, 1.0);
  float uvaToSun = max(uvaSunwardDot, 0.0);
  uvaToSun = uvaToSun * uvaToSun * uvaToSun;
  vec3 uvaHorizon = mix(uvaHorizonAway, uvaHorizonSun, uvaToSun);
  float uvaAerosolDenominator = 1.25 - uvaSunwardDot;
  float uvaAerosolPhase = 0.75 / (uvaAerosolDenominator * sqrt(uvaAerosolDenominator));
  float uvaRayleighPhase = 0.75 * (1.0 + uvaSunwardDot * uvaSunwardDot);
  float uvaScatterPhase = (0.25 * uvaRayleighPhase + 0.75 * uvaAerosolPhase) / 0.5899922359;
  float uvaInscatterScale = clamp(1.0 + uvaAerialForwardScatter * (uvaScatterPhase - 1.0), 0.86, 1.58);
  float uvaRayRise = ${worldPositionExpression}.y - cameraPosition.y;
  float uvaFalloff = max(uvaFogHeightFalloff, 0.0001);
  float uvaHeightDensity;
  if (abs(uvaRayRise) < 0.001) {
    uvaHeightDensity = exp(-uvaFalloff * cameraPosition.y);
  } else {
    uvaHeightDensity = (exp(-uvaFalloff * cameraPosition.y) - exp(-uvaFalloff * ${worldPositionExpression}.y)) / (uvaFalloff * uvaRayRise);
  }
  uvaHeightDensity = clamp(uvaHeightDensity, 0.55, 1.35);
  float uvaUniformDistanceOD = uvaAerialDistanceDensity * uvaDistance;
  float uvaAnalyticHeightIntegral = uvaDistance * uvaHeightDensity;
  float uvaLowLevelOD = uvaAerialHeightDensity * uvaAnalyticHeightIntegral;
  float uvaTotalOpticalDepth = uvaUniformDistanceOD + uvaLowLevelOD;
  float uvaFogFactor = min(1.0 - exp(-uvaTotalOpticalDepth), uvaFogMax);
  // Apply zero-mean spectral transmission and mix transmitted surface radiance
  // against directionally scaled inscatter in linear light. Lambert materials
  // invoke this before tone mapping; the paver's fixed integration point uses
  // the post-output adapter rather than adding a pass.
  ${decodeSurface}
  vec3 uvaTransmission = exp(vec3(${spectralTransmissionCoefficients}) * (uvaTotalOpticalDepth * uvaAerialSpectralExtinction));
  uvaSurfaceLinear *= uvaTransmission;
  vec3 uvaHorizonLinear = uvaHorizon * uvaInscatterScale;
${toneMapHorizon}
  vec3 uvaGrey = vec3(dot(uvaSurfaceLinear, vec3(0.2126, 0.7152, 0.0722)));
  uvaSurfaceLinear = mix(uvaSurfaceLinear, uvaGrey, uvaFogDesat * uvaFogFactor);
  vec3 uvaFoggedLinear = mix(uvaSurfaceLinear, uvaHorizonLinear, uvaFogFactor);
  ${encodeOutput}
}
#endif
`;
}

export const ATMOSPHERIC_FOG = createAtmosphericFogChunk("vUvaWorldPosition", "scene-linear");

export type StylizedSurfaceDetailMode = "full" | "simple" | "none";

export function applyStylizedLighting(material: THREE.MeshLambertMaterial, surfaceDetailMode: StylizedSurfaceDetailMode = "simple"): void {
  if (surfaceDetailMode === "none" && material.map && !material.bumpMap) {
    material.bumpMap = material.map;
    material.bumpScale = MATERIAL_RESPONSE_CALIBRATION.textureBumpScale;
  }
  material.onBeforeCompile = (shader) => {
    bindAtmosphericFogUniforms(shader.uniforms);
    shader.uniforms.uvaSunTint = ATMOSPHERE_UNIFORMS.sunTint;
    shader.uniforms.uvaShadeTint = ATMOSPHERE_UNIFORMS.shadeTint;
    shader.uniforms.uvaBounceTint = ATMOSPHERE_UNIFORMS.bounceTint;
    shader.uniforms.uvaSurfaceDetail = ATMOSPHERE_UNIFORMS.surfaceDetail;
    shader.uniforms.uvaGoldenAmount = ATMOSPHERE_UNIFORMS.goldenAmount;
    shader.uniforms.uvaWarmLightAmount = ATMOSPHERE_UNIFORMS.warmLightAmount;
    shader.uniforms.uvaNightAmount = ATMOSPHERE_UNIFORMS.nightAmount;
    shader.uniforms.uvaLotlWashAmount = ATMOSPHERE_UNIFORMS.lotlWashAmount;
    shader.uniforms.uvaFacadeBrickPackedAtlas = { value: facadeBrickPackedAtlasTexture() };
    shader.uniforms.uvaFacadeBrickAtlasActive = facadeBrickTextureActiveUniform();
    shader.uniforms.uvaCentralPaverPackedAtlas = { value: centralPaverPackedAtlasTexture() };
    shader.uniforms.uvaCentralPaverAtlasActive = centralPaverTextureActiveUniform();
    shader.uniforms.uvaCurvedBluestonePackedAtlas = { value: curvedBluestonePackedAtlasTexture() };
    shader.uniforms.uvaCurvedBluestoneAtlasActive = curvedBluestoneTextureActiveUniform();
    shader.uniforms.uvaLawnNaipResidual = { value: lawnNaipResidualTexture() };
    shader.vertexShader = shader.vertexShader
      .replace("#define LAMBERT", "#define LAMBERT\nvarying vec3 vUvaWorldPosition;\nvarying vec3 vUvaWorldNormal;")
      .replace(
        "#include <defaultnormal_vertex>",
        `#include <defaultnormal_vertex>
        {
          vec3 uvaObjectNormal = objectNormal;
          #ifdef USE_BATCHING
            uvaObjectNormal = mat3(batchingMatrix) * uvaObjectNormal;
          #endif
          #ifdef USE_INSTANCING
            uvaObjectNormal = mat3(instanceMatrix) * uvaObjectNormal;
          #endif
          vUvaWorldNormal = normalize(mat3(modelMatrix) * uvaObjectNormal);
        }`,
      )
      .replace(
        "#include <project_vertex>",
        `#include <project_vertex>
        {
          vec4 uvaWorldPosition = vec4(transformed, 1.0);
          #ifdef USE_BATCHING
            uvaWorldPosition = batchingMatrix * uvaWorldPosition;
          #endif
          #ifdef USE_INSTANCING
            uvaWorldPosition = instanceMatrix * uvaWorldPosition;
          #endif
          uvaWorldPosition = modelMatrix * uvaWorldPosition;
          vUvaWorldPosition = uvaWorldPosition.xyz;
        }`,
      );
    if (surfaceDetailMode !== "none") {
      shader.fragmentShader = shader.fragmentShader.replace(SHADOWMAP_PARS_INCLUDE, STABLE_PCF_SHADOWMAP_PARS);
    }
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#define LAMBERT",
        `#define LAMBERT
        varying vec3 vUvaWorldPosition;
        varying vec3 vUvaWorldNormal;
        ${ATMOSPHERIC_FOG_UNIFORM_DECLARATIONS}
        uniform vec3 uvaSunTint;
        uniform vec3 uvaShadeTint;
        uniform vec3 uvaBounceTint;
        uniform float uvaSurfaceDetail;
        uniform float uvaGoldenAmount;
        uniform float uvaWarmLightAmount;
        uniform float uvaNightAmount;
        uniform float uvaLotlWashAmount;
        uniform sampler2D uvaFacadeBrickPackedAtlas;
        uniform float uvaFacadeBrickAtlasActive;
        uniform sampler2D uvaCentralPaverPackedAtlas;
        uniform float uvaCentralPaverAtlasActive;
        uniform sampler2D uvaCurvedBluestonePackedAtlas;
        uniform float uvaCurvedBluestoneAtlasActive;
        uniform sampler2D uvaLawnNaipResidual;`,
      )
      .replace(LAMBERT_PARS_INCLUDE, TWO_TONE_LAMBERT_PARS)
      .replace(
        "#include <normal_fragment_maps>",
        `#include <normal_fragment_maps>
        vec2 uvaProceduralBumpDerivative = vec2(dFdx(uvaSurfaceBumpHeight), dFdy(uvaSurfaceBumpHeight)) * uvaSurfaceBumpStrength;
        uvaProceduralBumpDerivative = clamp(
          uvaProceduralBumpDerivative,
          vec2(-${glslFloat(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpMaxDerivative)}),
          vec2(${glslFloat(MATERIAL_RESPONSE_CALIBRATION.proceduralBumpMaxDerivative)})
        );
        normal = uvaPerturbNormalArb(-vViewPosition, normal, uvaProceduralBumpDerivative, faceDirection);
        if (uvaFacadeBrickNormalWeight > 0.0001) {
          vec3 uvaFacadeBrickWorldNormal = normalize(vUvaWorldNormal) * faceDirection;
          vec3 uvaFacadeBrickWorldTangent = normalize(cross(vec3(0.0, 1.0, 0.0), uvaFacadeBrickWorldNormal));
          vec3 uvaFacadeBrickWorldBitangent = normalize(cross(uvaFacadeBrickWorldNormal, uvaFacadeBrickWorldTangent));
          vec3 uvaFacadeBrickTangentView = normalize(mat3(viewMatrix) * uvaFacadeBrickWorldTangent);
          vec3 uvaFacadeBrickBitangentView = normalize(mat3(viewMatrix) * uvaFacadeBrickWorldBitangent);
          vec3 uvaFacadeBrickNormalView = normalize(
            uvaFacadeBrickTangentView * uvaFacadeBrickTangentNormal.x
            + uvaFacadeBrickBitangentView * uvaFacadeBrickTangentNormal.y
            + normal * max(uvaFacadeBrickTangentNormal.z, 0.35)
          );
          normal = normalize(mix(normal, uvaFacadeBrickNormalView, clamp(uvaFacadeBrickNormalWeight * 0.8, 0.0, 0.8)));
        }
        if (uvaCentralPaverNormalWeight > 0.0001) {
          vec3 uvaCentralPaverTangentView = normalize(mat3(viewMatrix) * uvaCentralPaverWorldTangent);
          vec3 uvaCentralPaverBitangentView = normalize(mat3(viewMatrix) * uvaCentralPaverWorldBitangent);
          vec3 uvaCentralPaverNormalView = normalize(
            uvaCentralPaverTangentView * uvaCentralPaverTangentNormal.x
            + uvaCentralPaverBitangentView * uvaCentralPaverTangentNormal.y
            + normal * max(uvaCentralPaverTangentNormal.z, 0.5)
          );
          normal = normalize(mix(normal, uvaCentralPaverNormalView, clamp(uvaCentralPaverNormalWeight * 0.35, 0.0, 0.35)));
        }
`,
      )
      .replace(
        "#include <color_fragment>",
        surfaceDetailMode === "full"
          ? SURFACE_DETAIL_COLOR
          : surfaceDetailMode === "simple"
            ? SIMPLE_SURFACE_DETAIL_COLOR
            : MINIMAL_SURFACE_DETAIL_COLOR,
      )
      .replace(LAMBERT_OUTGOING, surfaceDetailMode === "full" ? STYLIZED_OUTGOING_WITH_BACKING : STYLIZED_OUTGOING)
      .replace("#include <tonemapping_fragment>", `${ATMOSPHERIC_FOG}
        #include <tonemapping_fragment>`)
      .replace(FOG_INCLUDE, "");
  };
  // Keep the established material-response cache lineage explicit while adding
  // the v21 central-paver photographic residual response; the composed key
  // remains unique per shader generation and surface-detail mode.
  material.customProgramCacheKey = () => `uva-stylized-lambert-v15-material-response-v23-curved-bluestone-single-fetch-r4atm2c-scene-linear-spectral-inscatter-${surfaceDetailMode}`;
  material.userData.uvaStylizedLightingVersion = 20;
}

export function hasStylizedLighting(material: THREE.MeshLambertMaterial): boolean {
  return material.userData.uvaStylizedLightingVersion === 20 && Object.prototype.hasOwnProperty.call(material, "onBeforeCompile");
}

export function applyStylizedLightingToObject(root: THREE.Object3D): void {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const materials = Array.isArray(object.material) ? object.material : [object.material];
    for (const material of materials) {
      if (material instanceof THREE.MeshLambertMaterial && !hasStylizedLighting(material)) applyStylizedLighting(material);
    }
  });
}

function applyGlassReflection(material: THREE.MeshLambertMaterial, reflectionScale = 1, includeMuntins = true): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
  // Opaque punched panes neutralize their diffuse interior toward luminance.
  // Continuous curtain glass is explicitly outside this pilot: reflectionScale
  // other than one preserves the prior legacy response/math exactly rather than
  // retuning that separate transparent owner through the punched-glass pilot.
  const punchedInteriorResponse = reflectionScale === 1;
  const openingLuminanceExpression = punchedInteriorResponse
    ? `${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationBase)} + uvaGlassOpeningSeed * ${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationRange)}`
    : "0.92 + uvaGlassOpeningSeed * 0.16";
  const openingReflectanceExpression = punchedInteriorResponse
    ? `${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationBase)} + uvaGlassReflectSeed * ${glslFloat(GLASS_RESPONSE_CALIBRATION.openingVariationRange)}`
    : "0.92 + uvaGlassReflectSeed * 0.16";
  const muntinDetailExpression = includeMuntins
    ? "smoothstep(0.85, 1.0, uvaSurfaceDetail) * (1.0 - smoothstep(70.0, 220.0, length(cameraPosition - vUvaWorldPosition)))"
    : "0.0";
  const interiorResponse = punchedInteriorResponse
    ? `float uvaGlassInteriorLuminance = dot(uvaStylized, vec3(0.2126, 0.7152, 0.0722));
      vec3 uvaGlassNeutralInterior = vec3(uvaGlassInteriorLuminance) * vec3(${glslFloat(1 - GLASS_RESPONSE_CALIBRATION.interiorCoolBias)}, 1.0, ${glslFloat(1 + GLASS_RESPONSE_CALIBRATION.interiorCoolBias)});
      vec3 uvaGlassInterior = mix(uvaStylized, uvaGlassNeutralInterior, ${glslFloat(GLASS_RESPONSE_CALIBRATION.punchedNeutralMix)}) * uvaGlassOpeningLuminance;`
    : "vec3 uvaGlassInterior = uvaStylized * (1.0 - uvaMuntin * 0.08);";
  const legacyReflectionPrelude = punchedInteriorResponse
    ? ""
    : `float uvaGlassGrazing = pow(clamp(1.0 - uvaGlassFacing, 0.0, 1.0), 1.45);
      vec3 uvaGlassTint = mix(vec3(0.045, 0.085, 0.105), vec3(0.12, 0.15, 0.15), uvaGlassSunward);
      uvaGlassTint *= uvaGlassOpeningLuminance;
      float uvaMuntinDetail = ${muntinDetailExpression};
      float uvaMullionX = smoothstep(0.86, 0.97, abs(fract(uvaGlassDetailUv.x * 1.9) - 0.5) * 2.0);
      float uvaMullionY = smoothstep(0.88, 0.98, abs(fract(uvaGlassDetailUv.y * 1.35) - 0.5) * 2.0);
      float uvaMuntin = max(uvaMullionX, uvaMullionY * 0.65) * uvaMuntinDetail * uvaGlassVertical;`;
  const reflectionResponse = punchedInteriorResponse
    ? `float uvaGlassReflectanceAmount = uvaGlassReflectance(uvaGlassFacing, uvaGlassSunward, uvaNightAmount);
      vec3 uvaGlassReflectionTint = mix(uvaShadeTint, uvaHorizonSun, clamp(uvaGlassSunward * 0.38 + uvaGoldenAmount * 0.12, 0.0, 1.0));
      vec3 uvaGlassReflection = uvaGlassReflectionTint * uvaGlassReflectanceAmount * uvaGlassVertical * uvaGlassOpeningReflectance * ${reflectionScale.toFixed(2)};`
    : `vec3 uvaGlassReflection = uvaGlassTint * uvaGlassVertical * (0.22 + uvaGlassGrazing * 0.78) * (0.45 + uvaGlassSunward * 0.55) * (1.0 - uvaNightAmount * 0.58);
      uvaGlassReflection *= uvaGlassOpeningReflectance * ${reflectionScale.toFixed(2)};
      uvaGlassReflection *= 1.0 - uvaMuntin * 0.22;`;
  const litThreshold = punchedInteriorResponse ? "0.82" : "0.58";
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.fragmentShader = shader.fragmentShader.replace(
      "vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;",
      `vec3 uvaGlassNormal = normalize(vUvaWorldNormal);
      vec3 uvaGlassView = normalize(cameraPosition - vUvaWorldPosition);
      float uvaGlassFacing = abs(dot(uvaGlassNormal, uvaGlassView));
      vec2 uvaGlassAzimuth = uvaGlassNormal.xz / max(length(uvaGlassNormal.xz), 0.001);
      float uvaGlassSunward = max(dot(uvaGlassAzimuth, uvaSunAzimuth), 0.0);
      float uvaGlassVertical = 1.0 - smoothstep(0.35, 0.75, abs(uvaGlassNormal.y));
      vec2 uvaGlassDetailUv = abs(uvaGlassNormal.y) > 0.55
        ? vUvaWorldPosition.xz
        : (abs(uvaGlassNormal.x) > abs(uvaGlassNormal.z) ? vec2(vUvaWorldPosition.z, vUvaWorldPosition.y) : vec2(vUvaWorldPosition.x, vUvaWorldPosition.y));
      // Merged window geometry does not carry the authoring opening index into
      // this material. Use a coarse stable world/projection cell instead: the
      // cell is large enough that one sash normally owns one identity, small
      // enough that adjacent bays usually differ, and salted by orientation so
      // parallel facades do not share one response. This is restrained
      // luminance/reflectance variation only; no divisions, grime, interiors,
      // or texture carrier are invented.
      float uvaGlassOrientationSalt = abs(uvaGlassNormal.x) > abs(uvaGlassNormal.z) ? 3.1 : 7.7;
      vec2 uvaWindowCell = floor(uvaGlassDetailUv * vec2(0.46, 0.58) + vec2(19.7, 7.3) + vec2(uvaGlassOrientationSalt));
      float uvaGlassOpeningSeed = uvaHash12(uvaWindowCell * vec2(1.317, 2.119) + vec2(41.2, 5.7));
      float uvaGlassReflectSeed = uvaHash12(uvaWindowCell.yx * vec2(2.113, 1.571) + vec2(9.4, 27.6));
      float uvaGlassOpeningLuminance = ${openingLuminanceExpression};
      float uvaGlassOpeningReflectance = ${openingReflectanceExpression};
      ${legacyReflectionPrelude}
      ${interiorResponse}
      ${reflectionResponse}
      float uvaWindowRandom = uvaHash12(uvaWindowCell + vec2(17.0, 31.0));
      float uvaWindowBrightness = uvaHash12(uvaWindowCell.yx + vec2(13.0, 7.0));
      float uvaWindowLit = step(${litThreshold}, uvaWindowRandom) * (0.52 + uvaWindowBrightness * 0.48) * uvaWarmLightAmount * uvaGlassVertical;
      vec3 uvaWindowGlow = vec3(0.62, 0.22, 0.035) * uvaWindowLit * (0.42 + uvaNightAmount * 0.18);
      vec3 outgoingLight = uvaGlassInterior + uvaGlassReflection + totalEmissiveRadiance * uvaWindowLit + uvaWindowGlow;`,
    );
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-glass-v11-r${reflectionScale}${includeMuntins ? "" : "-structural"}`;
}

function applyWaterShimmer(material: THREE.MeshLambertMaterial, waterTime: { value: number }): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.uniforms.uvaWaterTime = waterTime;
    shader.fragmentShader = shader.fragmentShader
      .replace("#define LAMBERT", "#define LAMBERT\nuniform float uvaWaterTime;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float uvaWaveA = abs(fract(vUvaWorldPosition.x * 0.047 + uvaWaterTime * 0.075) - 0.5) * 2.0;
        float uvaWaveB = abs(fract(vUvaWorldPosition.z * 0.063 - uvaWaterTime * 0.052) - 0.5) * 2.0;
        float uvaWaveC = abs(fract((vUvaWorldPosition.x + vUvaWorldPosition.z) * 0.018 + uvaWaterTime * 0.031) - 0.5) * 2.0;
        float uvaRipple = (uvaWaveA + uvaWaveB + uvaWaveC) / 3.0 - 0.5;
        diffuseColor.rgb *= 0.965 + uvaRipple * 0.055;
        diffuseColor.rgb += vec3(0.012, 0.034, 0.042) * (0.5 + uvaRipple);`,
      )
      .replace(
        "#include <envmap_fragment>",
        `float uvaSparkleSeed = uvaWaveA * uvaWaveB * (0.65 + 0.35 * uvaWaveC);
        float uvaSparkle = smoothstep(0.16, 0.24, uvaSparkleSeed);
        float uvaSunAmount = clamp(dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722)) * 2.4, 0.0, 1.0);
        outgoingLight += vec3(0.1, 0.16, 0.17) * uvaSparkle * uvaSunAmount;
        #include <envmap_fragment>`,
      );
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-water-v7`;
}

export function createWorldMaterials(): WorldMaterials {
  const solid = new THREE.MeshLambertMaterial({ vertexColors: true });
  const water = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.82,
  });
  water.color.setHex(WATER);
  const window = new THREE.MeshLambertMaterial({
    vertexColors: true,
    emissive: new THREE.Color(0xffb44d),
    emissiveIntensity: 0,
  });
  // NCGLAZE1 opt-in continuous curtain-wall glazing. The shared opaque window
  // material remains unchanged for punched windows; this dedicated material is
  // only attached when a landmark explicitly emits a transparent glazing sink.
  const curtainGlass = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
  });
  // NCMESH2 aggregate transparent metal-mesh fill. This is deliberately a
  // plain matte Lambert material: no curtain-glass reflection/glow shader,
  // alpha texture, perforation texture, emissive term, or image carrier. The
  // 0.28 opacity is a bounded subpixel-openness representation, not a surveyed
  // optical measurement; DoubleSide is required because thin guard panels are
  // walked past from both sides, and forceSinglePass keeps that one merged
  // object to one transparent draw call instead of three.js' default
  // two-pass double-sided transparent submission.
  const meshGuard = new THREE.MeshLambertMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.28,
    depthWrite: false,
    side: THREE.DoubleSide,
    forceSinglePass: true,
  });
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  const accent = new THREE.MeshLambertMaterial({ vertexColors: true });
  const waterTime = { value: 0 };
  applyStylizedLighting(solid, "full");
  applyStylizedLighting(water, "none");
  applyWaterShimmer(water, waterTime);
  applyStylizedLighting(window, "none");
  applyGlassReflection(window, 1, false);
  applyStylizedLighting(curtainGlass, "none");
  // Continuous architectural glass reflects a broad sky field, unlike small
  // punched panes. Because ordinary transparent blending attenuates the whole
  // fragment by the transmission alpha, the curtain-wall reflection term is
  // scaled up as a bounded stylization so floor slabs remain visible through
  // the sheet without the enclosure collapsing back into a flat navy sticker.
  // The punched-window shader's procedural muntin approximation is disabled
  // here because this landmark already emits the real structural frame grid.
  applyGlassReflection(curtainGlass, 10.0, false);
  applyStylizedLighting(accent, "simple");
  const all: THREE.Material[] = [solid, water, window, curtainGlass, meshGuard, glow, accent];
  return {
    solid,
    water,
    window,
    curtainGlass,
    meshGuard,
    glow,
    accent,
    waterTime,
    all,
    dispose() {
      for (const material of all) material.dispose();
    },
  };
}
