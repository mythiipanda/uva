import * as THREE from "three";
import type { QualityLevel } from "@/types/game";

export const LEAF_CANOPY_UNIFORMS = {
  time: { value: 0 },
  windStrength: { value: 1 },
  flutterStrength: { value: 1 },
  thinStart: { value: 296 },
  thinEnd: { value: 441 },
  closeStart: { value: 0.55 },
  closeEnd: { value: 2.25 },
  viewPosition: { value: new THREE.Vector3(0, 1.55, 0) },
  shapeAtlas: { value: null as THREE.DataTexture | null },
  shapeDetailOffset: { value: 0 },
  photoAtlas: { value: null as THREE.Texture | null },
  photoActive: { value: 0 },
  // x/z are live tree-center world coordinates, z is the live measured crown
  // radius retained as diagnostic evidence only (never ownership), and w is 1
  // for a resolved pilot. Ownership uses tight center equality in the vertex shader.
  photoPilotTargets: { value: [new THREE.Vector4(), new THREE.Vector4(), new THREE.Vector4()] },
};

export interface LeafCanopyQualitySettings {
  windStrength: number;
  flutterStrength: number;
  thinStart: number;
  thinEnd: number;
}

export function leafCanopyQualitySettings(quality: QualityLevel, vegetationNearDistance: number): LeafCanopyQualitySettings {
  if (quality === "medium") {
    return {
      windStrength: 0.68,
      flutterStrength: 0.38,
      thinStart: vegetationNearDistance * 0.72,
      thinEnd: vegetationNearDistance * 1.08,
    };
  }
  if (quality === "low") {
    return {
      windStrength: 0,
      flutterStrength: 0,
      thinStart: vegetationNearDistance * 0.55,
      thinEnd: vegetationNearDistance * 0.9,
    };
  }
  return {
    windStrength: 1,
    flutterStrength: 1,
    thinStart: vegetationNearDistance * 0.78,
    thinEnd: vegetationNearDistance * 1.16,
  };
}

export function configureLeafCanopyQuality(quality: QualityLevel, vegetationNearDistance: number): void {
  const settings = leafCanopyQualitySettings(quality, vegetationNearDistance);
  LEAF_CANOPY_UNIFORMS.windStrength.value = settings.windStrength;
  LEAF_CANOPY_UNIFORMS.flutterStrength.value = settings.flutterStrength;
  LEAF_CANOPY_UNIFORMS.thinStart.value = settings.thinStart;
  LEAF_CANOPY_UNIFORMS.thinEnd.value = settings.thinEnd;
  LEAF_CANOPY_UNIFORMS.shapeDetailOffset.value = quality === "high" ? 0 : 18;
}

export function setLeafCanopyTime(elapsedSeconds: number): void {
  LEAF_CANOPY_UNIFORMS.time.value = elapsedSeconds;
}

export function setLeafCanopyPhotoPilotTargets(targets: readonly { x: number; z: number; crownRadiusMeters: number }[]): void {
  const values = LEAF_CANOPY_UNIFORMS.photoPilotTargets.value;
  for (let index = 0; index < values.length; index += 1) {
    const target = targets[index];
    if (target) values[index]!.set(target.x, target.z, Math.max(0.5, target.crownRadiusMeters), 1);
    else values[index]!.set(0, 0, 0, 0);
  }
}

/** Copies the main camera position into the shared canopy uniforms immediately
 * before a baked shadow pass. Shadow cameras replace the built-in
 * cameraPosition uniform, so depth shaders need this explicit main-view copy
 * when matching camera-dependent card visibility. */
export function syncLeafCanopyShadowView(camera: THREE.Camera): void {
  LEAF_CANOPY_UNIFORMS.viewPosition.value.setFromMatrixPosition(camera.matrixWorld);
}

const LEAF_MAP_FRAGMENT = /* glsl */ `
#ifdef USE_MAP
  // The shell is a closed outward-wound volume. Hardware front-face culling
  // removes its far side before raster work; retain this fragment guard as a
  // semantic backstop for depth/edge cases while sparse cards also use their
  // outward-facing winding as the authored exterior surface.
  bool uvaShellMass = vUvaLeaf.x < -1.5;
  if (uvaShellMass && !gl_FrontFacing) discard;
  // aLeafCenter.w is the world-scale card radius after instance scaling. Use
  // it to repeat cluster detail at an approximately constant walking-scale leaf
  // size instead of stretching one cluster across a 3–5 m measured-crown card.
  // Keep the repeat scale at branchlet/clump size rather than individual
  // leaf-particle size. Excess tiling was legible as high-frequency confetti
  // on large measured crown cards even though the texture itself is smooth.
  float uvaLeafTileScale = uvaShellMass ? 1.8 : 1.15;
  float uvaLeafTileMax = uvaShellMass ? 5.0 : 4.0;
  float uvaLeafTileCount = clamp( floor( vUvaLeafCenter.w * uvaLeafTileScale + 0.5 ), 1.0, uvaLeafTileMax );
  vec2 uvaLeafDetailUv = fract( vMapUv * uvaLeafTileCount + vec2( abs( vUvaLeaf.x ) * 0.373, abs( vUvaLeaf.x ) * 0.191 ) );
  float uvaCardEdge = max( abs( vMapUv.x - 0.5 ), abs( vMapUv.y - 0.5 ) ) * 2.0;
  float uvaLeafAlpha = 0.0;
  vec3 uvaLeafRgb = vec3(0.0);
  // Negative shell-sentinel vertices own the continuous interior crown mass.
  // They still receive leaf-mass color grain, but raster alpha/photo cutouts
  // belong only to nonnegative sparse edge cards.
  if (uvaShellMass) {
    // Continuous shell mass needs leaf-scale luminance grain but no raster
    // cutout. The continuous procedural sample is the sole fetch: gaps in its
    // cluster alpha become darker leaf cavities rather than sky holes. Do not
    // spend a second photographic fetch across the full shell surface.
    // Shell mass is continuous and low-frequency: sample a continuous scaled
    // backed-center UV field with a positive mip bias rather than paying for
    // discontinuous fract() tiling across the crown interior. Exterior cards
    // still own walking-scale leaf breakup.
    vec2 uvaShellDetailUv = vMapUv * 1.8 + vec2( abs( vUvaLeaf.x ) * 0.373, abs( vUvaLeaf.x ) * 0.191 );
    vec4 uvaDetailLeaf = texture2D( map, uvaShellDetailUv, 0.75 );
    float uvaShellGrain = 0.74 + uvaDetailLeaf.a * 0.34;
    uvaLeafAlpha = 1.0;
    uvaLeafRgb = uvaDetailLeaf.rgb * (0.46 + uvaDetailLeaf.g * 0.72) * uvaShellGrain;
  } else if (uvaLeafPhotoActive > 0.5 && vUvaPhotoPilot > 0.5) {
    // LeafSet027 supplies coherent photographic silhouettes. The donor alpha
    // is the sole cutout owner here: tile repetition below preserves walking
    // scale, but no independently offset detail field is multiplied into alpha.
    // Repeat the complete cluster at the same walking-scale cadence previously
    // established for the procedural texture. Without this repeat a measured
    // 3-5 m crown card stretches each donor leaf into a cabbage/plate motif.
    vec2 uvaPhotoMacroLocalUv = uvaLeafDetailUv;
    vec2 uvaPhotoUv = vUvaPhotoTile + uvaPhotoMacroLocalUv * 0.5;
    vec4 uvaPhotoLeaf = texture2D(uvaLeafPhotoAtlas, uvaPhotoUv);
    // One fetch replaces both procedural fetches on pilot fragments: the donor's
    // own vein/edge luminance already carries relief, and no second independently
    // offset field may erode or re-cut this coherent silhouette.
    uvaLeafAlpha = uvaPhotoLeaf.a;
    uvaLeafRgb = uvaPhotoLeaf.rgb;
  } else {
    vec4 uvaMacroLeaf = texture2D( map, vMapUv );
    vec4 uvaDetailLeaf = texture2D( map, uvaLeafDetailUv );
    float uvaEdgeFeather = smoothstep( 0.48, 0.92, uvaCardEdge );
    float uvaDetailCut = smoothstep( 0.2, 0.68, uvaDetailLeaf.a );
    // Repeated leaf-cluster detail participates in the interior as well as
    // the rim. Without this the backing alpha still reads as one continuous
    // construction-paper sheet at walking distance; clustered cutouts let
    // overlapping cards show depth while the recessed shell prevents sky
    // pinholes from becoming noise.
    float uvaDetailAlphaWeight = 0.84 + uvaEdgeFeather * 0.12;
    uvaLeafAlpha = uvaMacroLeaf.a * mix( 1.0, uvaDetailCut, uvaDetailAlphaWeight );
    // The green channel is a close luminance proxy for this green-biased
    // procedural texture. A constant mean-normalized detail multiplier preserves
    // leaf-scale value grain without a variable reciprocal for every canopy texel.
    uvaLeafRgb = uvaMacroLeaf.rgb * (0.548 + uvaDetailLeaf.g * 0.55);
  }
  // Crown-volume ambient occlusion: recessed and card-center foliage loses
  // value while outer lobes keep a narrow sunlit rim. This is intentionally
  // smooth and card-coherent rather than per-pixel noise, so the result reads
  // as layered woody canopy depth instead of confetti.
  if (uvaShellMass) uvaLeafAlpha = 1.0;
  float uvaCanopyInterior = 1.0 - smoothstep( 0.42, 0.9, vUvaLeaf.z );
  float uvaCardCenterShadow = ( 1.0 - smoothstep( 0.25, 0.85, uvaCardEdge ) ) * 0.0945;
  float uvaOuterRimLift = smoothstep( 0.52, 0.92, vUvaLeaf.z ) * 0.096;
  float uvaCanopyValue = clamp( 0.9 - uvaCanopyInterior * 0.15 - uvaCardCenterShadow + uvaOuterRimLift, 0.68, 1.04 );
  diffuseColor *= vec4( uvaLeafRgb * uvaCanopyValue, uvaLeafAlpha );
#endif
`;

const LEAF_FRAGMENT_LOD = /* glsl */ `
{
  // Negative shell-sentinel fragments are permanent continuous crown mass:
  // they skip all card thinning/grazing arithmetic instead of paying the cost
  // and then discarding the result through predicate guards.
  if (vUvaLeaf.x >= 0.0) {
    float uvaLeafDistance = length(vUvaWorldPosition - cameraPosition);
    float uvaLodDensity = 1.0 - smoothstep(uvaLeafThinStart, uvaLeafThinEnd, uvaLeafDistance);
    float uvaLodRank = vUvaLeaf.w * 0.92;
    // Card-stable thinning is intentionally identical in color and shadow depth.
    // Screen-door gl_FragCoord noise crawled across the crown with camera motion;
    // this stable per-card phase preserves complete silhouette cards instead.
    float uvaLodDither = (fract(abs(vUvaLeaf.x) * 17.17 + 0.373) - 0.5) * 0.18;
    if (uvaLodRank > uvaLodDensity + uvaLodDither) discard;
    float uvaLeafCenterDistance = max(0.0, length(vUvaLeafCenter.xyz - cameraPosition) - vUvaLeafCenter.w);
    float uvaCloseFade = smoothstep(uvaLeafCloseStart, uvaLeafCloseEnd, uvaLeafCenterDistance);
    // Close-range and grazing-angle removal modulate alpha before the
    // alpha-test/alpha-to-coverage step. Regular cards dissolve feather-soft
    // instead of popping out as rectangular holes.
    if (uvaCloseFade < 0.999) {
      float uvaCloseCard = fract(abs(vUvaLeaf.x) * 19.19 + 0.271);
      float uvaCloseAlpha = smoothstep(uvaCloseCard - 0.08, uvaCloseCard + 0.08, uvaCloseFade);
      diffuseColor.a *= uvaCloseAlpha;
    }
    if (vUvaLeaf.z > 0.46) {
      float uvaLeafFacing = abs(dot(normalize(vUvaLeafNormal), normalize(vViewPosition)));
      float uvaOuterLeaf = smoothstep(0.46, 0.72, vUvaLeaf.z);
      float uvaEdgeVisibility = mix(1.0, smoothstep(0.025, 0.11, uvaLeafFacing), uvaOuterLeaf * 0.42);
      if (uvaEdgeVisibility < 0.999) {
        float uvaEdgeCard = fract(abs(vUvaLeaf.x) * 13.73 + 0.419);
        float uvaEdgeAlpha = smoothstep(uvaEdgeCard - 0.08, uvaEdgeCard + 0.08, uvaEdgeVisibility);
        diffuseColor.a *= uvaEdgeAlpha;
      }
    }
  }
}
`;

const LEAF_VERTEX_ATTRIBUTES = /* glsl */ `
uniform sampler2D uvaCanopyShapeAtlas;
uniform float uvaCanopyShapeDetailOffset;
attribute vec4 aLeaf;
attribute float aCanopyShape;
attribute float aCanopyVertexIndex;
attribute vec4 aLeafCenter;
attribute vec3 aLeafNormal;
varying vec4 vUvaLeaf;
varying vec4 vUvaLeafCenter;
varying vec3 vUvaLeafNormal;
varying float vUvaPhotoPilot;
varying vec2 vUvaPhotoTile;
uniform vec4 uvaLeafPhotoPilots[3];
#ifdef USE_INSTANCING
float uvaCanopyHash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

// Consolidated small-cell batches carry one instanced archetype code in
// aCanopyShape: 0 means the mesh geometry is already archetype-specific, while
// 1/2/3 select spreading/rounded/upright vertex streams from a float texture
// atlas baked into the consolidated geometry pipeline. Instance matrices remain
// exact affine transforms.
vec4 uvaCanopyShapeTexel(float shape, float row) {
  float atlasRow = uvaCanopyShapeDetailOffset + (shape - 1.0) * 6.0 + row;
  return texelFetch(uvaCanopyShapeAtlas, ivec2(int(aCanopyVertexIndex + 0.5), int(atlasRow + 0.5)), 0);
}

bool uvaCanopyUsesShapeAtlas() {
  return aCanopyShape > 0.5;
}

vec3 uvaCanopyMorphPosition(vec3 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  return uvaCanopyShapeTexel(aCanopyShape, 0.0).xyz;
}

vec3 uvaCanopyMorphNormal(vec3 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  vec4 packed0 = uvaCanopyShapeTexel(aCanopyShape, 0.0);
  vec4 packed1 = uvaCanopyShapeTexel(aCanopyShape, 1.0);
  return vec3(packed0.w, packed1.xy);
}

vec3 uvaCanopyMorphColor(vec3 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  vec4 packed1 = uvaCanopyShapeTexel(aCanopyShape, 1.0);
  vec4 packed2 = uvaCanopyShapeTexel(aCanopyShape, 2.0);
  return vec3(packed1.zw, packed2.x);
}

vec2 uvaCanopyMorphUv(vec2 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  return uvaCanopyShapeTexel(aCanopyShape, 2.0).yz;
}

vec4 uvaCanopyMorphLeaf(vec4 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  vec4 packed2 = uvaCanopyShapeTexel(aCanopyShape, 2.0);
  vec4 packed3 = uvaCanopyShapeTexel(aCanopyShape, 3.0);
  return vec4(packed2.w, packed3.xyz);
}

vec4 uvaCanopyMorphLeafCenter(vec4 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  vec4 packed3 = uvaCanopyShapeTexel(aCanopyShape, 3.0);
  vec4 packed4 = uvaCanopyShapeTexel(aCanopyShape, 4.0);
  return vec4(packed3.w, packed4.xyz);
}

vec3 uvaCanopyMorphLeafNormal(vec3 roundedValue) {
  if (!uvaCanopyUsesShapeAtlas()) return roundedValue;
  vec4 packed4 = uvaCanopyShapeTexel(aCanopyShape, 4.0);
  vec4 packed5 = uvaCanopyShapeTexel(aCanopyShape, 5.0);
  return vec3(packed4.w, packed5.xy);
}
#endif
`;

const LEAF_CANOPY_STATIC_DEFORMATION = /* glsl */ `
vec2 uvaTreePosition = instanceMatrix[3].xz;
float uvaTreeSeedA = uvaCanopyHash12(uvaTreePosition * 0.173 + vec2(4.7, 9.1));
float uvaTreeSeedB = uvaCanopyHash12(uvaTreePosition * 0.311 + vec2(1.3, 6.8));
float uvaTreeSeedC = uvaCanopyHash12(uvaTreePosition * 0.227 + vec2(8.4, 2.6));
vec2 uvaCrownOffset = transformed.xz;
float uvaCrownRadius = max(length(uvaCrownOffset), 0.001);
vec2 uvaCrownDir = uvaCrownOffset / uvaCrownRadius;
vec2 uvaLeanDir = normalize(vec2(uvaTreeSeedA - 0.5, uvaTreeSeedB - 0.5) + vec2(0.31, 0.17));
float uvaSide = dot(uvaCrownDir, uvaLeanDir);
float uvaCrownMask = smoothstep(1.65, 2.35, transformed.y) * (1.0 - smoothstep(5.75, 6.3, transformed.y));
float uvaOuterMask = smoothstep(0.18, 0.86, uvaCrownRadius);
float uvaAngle = atan(uvaCrownDir.y, uvaCrownDir.x);
float uvaScallop = sin(uvaAngle * (3.0 + floor(uvaTreeSeedC * 3.0)) + uvaTreeSeedA * 6.2831853);
float uvaShape = (uvaTreeSeedB - 0.5) * 0.065 + uvaSide * (0.038 + uvaTreeSeedC * 0.042) + uvaScallop * (0.022 + uvaTreeSeedA * 0.03);
transformed.xz *= 1.0 + uvaOuterMask * uvaCrownMask * uvaShape;
transformed.xz += uvaLeanDir * (uvaTreeSeedC - 0.5) * 0.11 * uvaCrownMask * smoothstep(3.4, 4.6, transformed.y);
transformed.y += uvaOuterMask * uvaCrownMask * uvaSide * (uvaTreeSeedA - 0.5) * 0.14;
`;

const LEAF_CANOPY_DYNAMIC_DEFORMATION = /* glsl */ `
vec2 uvaWindDirection = normalize(vec2(0.84, 0.54));
float uvaGustPhase = uvaVegetationTime * 0.72 + dot(uvaTreePosition, vec2(0.021, 0.014));
float uvaGustWave = sin(uvaGustPhase) + 0.45 * sin(uvaGustPhase * 2.31 + uvaTreeSeedC * 6.2831853);
float uvaHeightLever = smoothstep(1.4, 4.8, transformed.y);
float uvaCardExposure = 0.45 + 0.55 * uvaLeafAttribute.y;
transformed.xz += uvaWindDirection * uvaGustWave * 0.043 * uvaHeightLever * uvaCardExposure * uvaWindStrength;

float uvaFlutterPhase = uvaVegetationTime * (5.8 + uvaTreeSeedB * 2.4 + uvaLeafAttribute.x * 3.1)
  + uvaLeafAttribute.x * 6.2831853 + transformed.x * 2.7 + transformed.y * 1.3;
float uvaFlutter = sin(uvaFlutterPhase) + 0.45 * sin(uvaFlutterPhase * 1.73 + uvaTreeSeedA * 6.2831853);
float uvaFlutterWeight = uvaFlutterStrength * uvaLeafAttribute.y * (0.28 + 0.72 * uvaCanopyMapUv.y);
transformed += objectNormal * uvaFlutter * 0.018 * uvaFlutterWeight;
transformed.xz += vec2(-uvaWindDirection.y, uvaWindDirection.x) * sin(uvaFlutterPhase * 0.61) * 0.011 * uvaFlutterWeight;
`;

function leafCanopyVertexShared(normalTransform: string, includeDynamicDeformation: boolean): string {
  return /* glsl */ `
vec4 uvaLeafAttribute = aLeaf;
vec3 uvaLeafNormal = aLeafNormal;
vec4 uvaLeafCenterAttribute = aLeafCenter;
#ifdef USE_INSTANCING
uvaLeafAttribute = uvaCanopyMorphLeaf(uvaLeafAttribute);
uvaLeafNormal = uvaCanopyMorphLeafNormal(uvaLeafNormal);
uvaLeafCenterAttribute = uvaCanopyMorphLeafCenter(uvaLeafCenterAttribute);
#endif
vUvaLeaf = uvaLeafAttribute;
vUvaPhotoPilot = 0.0;
float uvaPhotoVariant = floor(mod(abs(uvaLeafAttribute.x) * 4.0, 4.0));
vUvaPhotoTile = vec2(mod(uvaPhotoVariant, 2.0), floor(uvaPhotoVariant / 2.0)) * 0.5;
#ifdef USE_INSTANCING
{
  vec2 uvaTreeBaseCenter = instanceMatrix[3].xz;
  for (int uvaPilotIndex = 0; uvaPilotIndex < 3; uvaPilotIndex++) {
    vec4 uvaPilot = uvaLeafPhotoPilots[uvaPilotIndex];
    // instanceMatrix translation is the exact tree base center shared by every
    // card in that tree. Ownership is a tight center-equality tolerance, never
    // a crown-radius volume that could capture neighboring trees.
    float uvaPilotInside = (1.0 - step(0.031, distance(uvaTreeBaseCenter, uvaPilot.xy))) * uvaPilot.w;
    vUvaPhotoPilot = max(vUvaPhotoPilot, uvaPilotInside);
  }
}
{
  mat3 uvaLeafInstanceNormalMatrix = mat3(instanceMatrix);
  uvaLeafNormal /= vec3(
    dot(uvaLeafInstanceNormalMatrix[0], uvaLeafInstanceNormalMatrix[0]),
    dot(uvaLeafInstanceNormalMatrix[1], uvaLeafInstanceNormalMatrix[1]),
    dot(uvaLeafInstanceNormalMatrix[2], uvaLeafInstanceNormalMatrix[2])
  );
  uvaLeafNormal = uvaLeafInstanceNormalMatrix * uvaLeafNormal;
}
#endif
vUvaLeafNormal = normalize(${normalTransform});
vec4 uvaLeafCenterWorld = vec4(uvaLeafCenterAttribute.xyz, 1.0);
float uvaLeafCenterRadius = uvaLeafCenterAttribute.w;
#ifdef USE_INSTANCING
uvaLeafCenterWorld = instanceMatrix * uvaLeafCenterWorld;
uvaLeafCenterRadius *= max(length(instanceMatrix[0].xyz), max(length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)));
#endif
uvaLeafCenterWorld = modelMatrix * uvaLeafCenterWorld;
vUvaLeafCenter = vec4(uvaLeafCenterWorld.xyz, uvaLeafCenterRadius);
#ifdef USE_INSTANCING
{
${LEAF_CANOPY_STATIC_DEFORMATION}${includeDynamicDeformation ? LEAF_CANOPY_DYNAMIC_DEFORMATION : ""}
}
#endif`;
}

const LEAF_COLOR_VERTEX_SHARED = leafCanopyVertexShared("normalMatrix * uvaLeafNormal", true);
const LEAF_DEPTH_VERTEX_SHARED = leafCanopyVertexShared("mat3(modelMatrix) * uvaLeafNormal", false);

/** Adds crown-space deformation, wind gusts, per-card flutter, distance
 * interleaving, and close-range dissolve to the shared instanced leaf-card
 * material. The deformation hook keeps the measured-tree instance matrices
 * unchanged; all motion and fade decisions happen in shader space. */
export function applyLeafCanopyMaterial(material: THREE.MeshLambertMaterial): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  const baseCacheKey = material.customProgramCacheKey;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.uniforms.uvaVegetationTime = LEAF_CANOPY_UNIFORMS.time;
    shader.uniforms.uvaWindStrength = LEAF_CANOPY_UNIFORMS.windStrength;
    shader.uniforms.uvaFlutterStrength = LEAF_CANOPY_UNIFORMS.flutterStrength;
    shader.uniforms.uvaLeafThinStart = LEAF_CANOPY_UNIFORMS.thinStart;
    shader.uniforms.uvaLeafThinEnd = LEAF_CANOPY_UNIFORMS.thinEnd;
    shader.uniforms.uvaLeafCloseStart = LEAF_CANOPY_UNIFORMS.closeStart;
    shader.uniforms.uvaLeafCloseEnd = LEAF_CANOPY_UNIFORMS.closeEnd;
    shader.uniforms.uvaCanopyShapeAtlas = LEAF_CANOPY_UNIFORMS.shapeAtlas;
    shader.uniforms.uvaCanopyShapeDetailOffset = LEAF_CANOPY_UNIFORMS.shapeDetailOffset;
    shader.uniforms.uvaLeafPhotoAtlas = LEAF_CANOPY_UNIFORMS.photoAtlas;
    shader.uniforms.uvaLeafPhotoActive = LEAF_CANOPY_UNIFORMS.photoActive;
    shader.uniforms.uvaLeafPhotoPilots = LEAF_CANOPY_UNIFORMS.photoPilotTargets;
    shader.vertexShader = shader.vertexShader
      .replace(
        "#define LAMBERT",
        `#define LAMBERT
        ${LEAF_VERTEX_ATTRIBUTES}
        uniform float uvaVegetationTime;
        uniform float uvaWindStrength;
        uniform float uvaFlutterStrength;`,
      )
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        #ifdef USE_MAP
        vec2 uvaCanopyMapUv = uv;
        #ifdef USE_INSTANCING
        uvaCanopyMapUv = uvaCanopyMorphUv(uvaCanopyMapUv);
        #endif
        vMapUv = ( mapTransform * vec3( uvaCanopyMapUv, 1 ) ).xy;
        #endif`,
      )
      .replace(
        "#include <color_vertex>",
        /* glsl */ `
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA ) || defined( USE_INSTANCING_COLOR ) || defined( USE_BATCHING_COLOR )
	vColor = vec4( 1.0 );
#endif
#ifdef USE_COLOR_ALPHA
	vColor *= color;
#elif defined( USE_COLOR )
  vec3 uvaCanopyVertexColor = color;
  #ifdef USE_INSTANCING
  uvaCanopyVertexColor = uvaCanopyMorphColor(uvaCanopyVertexColor);
  #endif
	vColor.rgb *= uvaCanopyVertexColor;
#endif
#ifdef USE_INSTANCING_COLOR
	vColor.rgb *= instanceColor.rgb;
#endif
#ifdef USE_BATCHING_COLOR
	vColor *= getBatchingColor( getIndirectIndex( gl_DrawID ) );
#endif`,
      )
      .replace(
        "#include <beginnormal_vertex>",
        `#include <beginnormal_vertex>
        #ifdef USE_INSTANCING
        objectNormal = uvaCanopyMorphNormal(objectNormal);
        #endif`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        transformed = uvaCanopyMorphPosition(transformed);
        #endif
        ${LEAF_COLOR_VERTEX_SHARED}`,
      );
    shader.fragmentShader = shader.fragmentShader.replace(
      "#define LAMBERT",
      `#define LAMBERT
      #define UVA_CANOPY_BOUNCE 1
      varying vec4 vUvaLeaf;
      varying vec4 vUvaLeafCenter;
      varying vec3 vUvaLeafNormal;
      varying float vUvaPhotoPilot;
      varying vec2 vUvaPhotoTile;
      uniform sampler2D uvaLeafPhotoAtlas;
      uniform float uvaLeafPhotoActive;
      uniform float uvaLeafThinStart;
      uniform float uvaLeafThinEnd;
      uniform float uvaLeafCloseStart;
      uniform float uvaLeafCloseEnd;`,
    );
    shader.fragmentShader = shader.fragmentShader.replace("#include <map_fragment>", LEAF_MAP_FRAGMENT);
    if (shader.fragmentShader.includes("#include <alphatest_fragment>")) {
      shader.fragmentShader = shader.fragmentShader.replace("#include <alphatest_fragment>", `${LEAF_FRAGMENT_LOD}
      #include <alphatest_fragment>`);
    } else {
      shader.fragmentShader = shader.fragmentShader.replace("#include <color_fragment>", `#include <color_fragment>${LEAF_FRAGMENT_LOD}`);
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      "vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;",
      /* glsl */ `
vec3 uvaCanopyAlbedo = max(diffuseColor.rgb, vec3(0.0));
float uvaCanopyAlbedoLum = max(dot(uvaCanopyAlbedo, vec3(0.2126, 0.7152, 0.0722)), 0.045);
vec3 uvaCanopyAlbedoHue = uvaCanopyAlbedo / uvaCanopyAlbedoLum;
float uvaCanopyLightLum = dot(uvaStylized, vec3(0.2126, 0.7152, 0.0722));
vec3 uvaCanopyHueLight = uvaCanopyAlbedoHue * uvaCanopyLightLum;
// Lambert's warm sun and cool sky are still allowed to modulate value, but a
// substantial hue-preserving component stops shaded summer foliage from
// collapsing to brown and keeps autumn russet/gold separation legible.
vec3 uvaCanopyLit = mix(uvaStylized, uvaCanopyHueLight, 0.68);
vec3 uvaCanopyWorldNormal = normalize(vUvaWorldNormal);
float uvaCanopyUpFill = clamp(uvaCanopyWorldNormal.y * 0.5 + 0.5, 0.0, 1.0);
uvaCanopyLit += uvaCanopyAlbedoHue * (0.045 + uvaCanopyUpFill * 0.035) * (1.0 - uvaNightAmount * 0.55);
// Underside depth is carried by the map-stage interior/card-center value terms
// and vertex-level crown shading. Keeping the outgoing-light path at the parent
// shader's instruction count avoids paying an extra full-crown fragment cost
// for a second occlusion approximation.
// Evidence-constrained evening inference: low sun and the documented warm
// Lighting-of-the-Lawn installation graze outer leaves rather than lighting
// the whole crown uniformly. Reuse the shared atmosphere uniforms and keep the
// contribution albedo-modulated, so autumn russet/gold separation survives
// while exterior leaf-cluster edges gain depth and warmth without any extra
// light, shadow pass, geometry, or draw call. The recessed shell skips this
// exterior-rim term: it is interior mass, not the authored sunlit silhouette.
// The small coefficients are authored visual calibration, not a measured
// irradiance value.
vec3 outgoingLight = uvaCanopyLit + totalEmissiveRadiance;
if (!uvaShellMass) {
vec2 uvaCanopyAzimuth = uvaCanopyWorldNormal.xz / max(length(uvaCanopyWorldNormal.xz), 0.001);
vec2 uvaCanopySunAzimuth = uvaSunAzimuth / max(length(uvaSunAzimuth), 0.001);
float uvaCanopySunEdge = max(dot(uvaCanopyAzimuth, uvaCanopySunAzimuth), 0.0);
vec3 uvaCanopyViewDirection = normalize(cameraPosition - vUvaWorldPosition);
float uvaCanopyGrazingBase = clamp(1.0 - abs(dot(uvaCanopyWorldNormal, uvaCanopyViewDirection)), 0.0, 1.0);
float uvaCanopyGrazingEdge = uvaCanopyGrazingBase * uvaCanopyGrazingBase;
uvaCanopyLit += uvaCanopyAlbedo * vec3(1.0, 0.34, 0.055) * uvaGoldenAmount * uvaCanopySunEdge * (0.3 + uvaCanopyGrazingEdge * 0.7) * 0.07;
uvaCanopyLit += uvaCanopyAlbedo * vec3(1.0, 0.42, 0.08) * uvaLotlWashAmount * (0.24 + uvaCanopyUpFill * 0.42 + uvaCanopyGrazingEdge * 0.22) * 0.075;
outgoingLight = uvaCanopyLit + totalEmissiveRadiance;
}`,
    );
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-leaf-canopy-instanced-v9`;
}

const LEAF_DEPTH_FRAGMENT_CONSISTENCY = /* glsl */ `
#ifdef USE_MAP
// LEAF_MAP_FRAGMENT is shared verbatim with the color pass, so uvaLeafAlpha is
// already the same coherent donor alpha on pilot fragments and procedural alpha
// elsewhere. Reassign it after the built-in alphamap chunk (a no-op for this
// material) and before the shared thinning multipliers/alpha test so depth can
// never fall back to the procedural silhouette for a photographic pilot leaf.
if (uvaLeafPhotoActive > 0.5 && vUvaPhotoPilot > 0.5) {
  diffuseColor.a = uvaLeafAlpha;
}
#endif
if (vUvaLeaf.x >= 0.0) {
  float uvaLeafDistance = length(vUvaLeafCenter.xyz - uvaLeafViewPosition);
  float uvaLodDensity = 1.0 - smoothstep(uvaLeafThinStart, uvaLeafThinEnd, uvaLeafDistance);
  float uvaLodRank = vUvaLeaf.w * 0.92;
  float uvaLodDither = (fract(vUvaLeaf.x * 17.17 + 0.373) - 0.5) * 0.18;
  if (uvaLodRank > uvaLodDensity + uvaLodDither) discard;
  float uvaLeafCenterDistance = max(0.0, length(vUvaLeafCenter.xyz - uvaLeafViewPosition) - vUvaLeafCenter.w);
  float uvaCloseFade = smoothstep(uvaLeafCloseStart, uvaLeafCloseEnd, uvaLeafCenterDistance);
  if (uvaCloseFade < 0.999) {
    float uvaCloseCard = fract(abs(vUvaLeaf.x) * 19.19 + 0.271);
    float uvaCloseAlpha = smoothstep(uvaCloseCard - 0.08, uvaCloseCard + 0.08, uvaCloseFade);
    diffuseColor.a *= uvaCloseAlpha;
  }
  if (vUvaLeaf.z > 0.46) {
    vec3 uvaLeafViewDirection = normalize(uvaLeafViewPosition - vUvaLeafCenter.xyz);
    float uvaLeafFacing = abs(dot(normalize(vUvaLeafNormal), uvaLeafViewDirection));
    float uvaOuterLeaf = smoothstep(0.46, 0.72, vUvaLeaf.z);
    float uvaEdgeVisibility = mix(1.0, smoothstep(0.025, 0.11, uvaLeafFacing), uvaOuterLeaf * 0.42);
    if (uvaEdgeVisibility < 0.999) {
      float uvaEdgeCard = fract(abs(vUvaLeaf.x) * 13.73 + 0.419);
      float uvaEdgeAlpha = smoothstep(uvaEdgeCard - 0.08, uvaEdgeCard + 0.08, uvaEdgeVisibility);
      diffuseColor.a *= uvaEdgeAlpha;
    }
  }
}
`;

/** Builds the shadow-depth counterpart for detailed instanced leaf cards.
 * Three.js otherwise substitutes a plain MeshDepthMaterial, which honors the
 * leaf alpha map but not the canopy shader's crown deformation or card
 * visibility rules. This depth path keeps the static crown deformation and the
 * same close/edge discard equations. It deliberately uses card-stable LOD
 * thinning instead of gl_FragCoord dithering and omits small gust/flutter
 * offsets because the sun shadow map is baked rather than continuously
 * refreshed; both choices avoid shadow shimmer without changing geometry or
 * adding a shadow pass. */
export function createLeafCanopyDepthMaterial(map: THREE.Texture, alphaTest: number): THREE.MeshDepthMaterial {
  const material = new THREE.MeshDepthMaterial({
    depthPacking: THREE.RGBADepthPacking,
    map,
    alphaTest,
    side: THREE.FrontSide,
  });
  const baseOnBeforeCompile = material.onBeforeCompile.bind(material);
  const baseCacheKey = material.customProgramCacheKey.bind(material);
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.uniforms.uvaLeafThinStart = LEAF_CANOPY_UNIFORMS.thinStart;
    shader.uniforms.uvaLeafThinEnd = LEAF_CANOPY_UNIFORMS.thinEnd;
    shader.uniforms.uvaLeafCloseStart = LEAF_CANOPY_UNIFORMS.closeStart;
    shader.uniforms.uvaLeafCloseEnd = LEAF_CANOPY_UNIFORMS.closeEnd;
    shader.uniforms.uvaCanopyShapeAtlas = LEAF_CANOPY_UNIFORMS.shapeAtlas;
    shader.uniforms.uvaCanopyShapeDetailOffset = LEAF_CANOPY_UNIFORMS.shapeDetailOffset;
    shader.uniforms.uvaLeafPhotoAtlas = LEAF_CANOPY_UNIFORMS.photoAtlas;
    shader.uniforms.uvaLeafPhotoActive = LEAF_CANOPY_UNIFORMS.photoActive;
    shader.uniforms.uvaLeafPhotoPilots = LEAF_CANOPY_UNIFORMS.photoPilotTargets;
    shader.uniforms.uvaLeafViewPosition = LEAF_CANOPY_UNIFORMS.viewPosition;
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", `#include <common>\n${LEAF_VERTEX_ATTRIBUTES}`)
      .replace(
        "#include <uv_vertex>",
        `#include <uv_vertex>
        #ifdef USE_MAP
        vec2 uvaCanopyMapUv = uv;
        #ifdef USE_INSTANCING
        uvaCanopyMapUv = uvaCanopyMorphUv(uvaCanopyMapUv);
        #endif
        vMapUv = ( mapTransform * vec3( uvaCanopyMapUv, 1 ) ).xy;
        #endif`,
      )
      .replace(
        "#include <begin_vertex>",
        `#include <begin_vertex>
        #ifdef USE_INSTANCING
        transformed = uvaCanopyMorphPosition(transformed);
        #endif
        ${LEAF_DEPTH_VERTEX_SHARED}`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
        varying vec4 vUvaLeaf;
        varying vec4 vUvaLeafCenter;
        varying vec3 vUvaLeafNormal;
        varying float vUvaPhotoPilot;
        varying vec2 vUvaPhotoTile;
        uniform sampler2D uvaLeafPhotoAtlas;
        uniform float uvaLeafPhotoActive;
        uniform float uvaLeafThinStart;
        uniform float uvaLeafThinEnd;
        uniform float uvaLeafCloseStart;
        uniform float uvaLeafCloseEnd;
        uniform vec3 uvaLeafViewPosition;`,
      )
      .replace("#include <map_fragment>", LEAF_MAP_FRAGMENT)
      .replace("#include <alphatest_fragment>", `${LEAF_DEPTH_FRAGMENT_CONSISTENCY}
      #include <alphatest_fragment>`);
  };
  material.customProgramCacheKey = () => `${baseCacheKey()}-leaf-canopy-depth-v6`;
  return material;
}
