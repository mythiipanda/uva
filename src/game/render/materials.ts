import * as THREE from "three";
import { WATER } from "../materials/palette";

export interface WorldMaterials {
  solid: THREE.MeshLambertMaterial;
  water: THREE.MeshLambertMaterial;
  window: THREE.MeshLambertMaterial;
  glow: THREE.MeshBasicMaterial;
  accent: THREE.MeshLambertMaterial;
  waterTime: { value: number };
  all: THREE.Material[];
  dispose(): void;
}

const LAMBERT_OUTGOING = "vec3 outgoingLight = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse + totalEmissiveRadiance;";

const STYLIZED_OUTGOING = /* glsl */ `
vec3 uvaDirect = reflectedLight.directDiffuse * 1.07;
vec3 uvaIndirect = reflectedLight.indirectDiffuse * vec3(0.88, 0.96, 1.08) * 0.94;
vec3 uvaLit = uvaDirect + uvaIndirect;
vec3 uvaAlbedo = max(diffuseColor.rgb, vec3(0.0));
float uvaAlbedoLum = max(dot(uvaAlbedo, vec3(0.2126, 0.7152, 0.0722)), 0.045);
vec3 uvaAlbedoHue = uvaAlbedo / uvaAlbedoLum;
float uvaLitLum = dot(uvaLit, vec3(0.2126, 0.7152, 0.0722));
vec3 uvaHueLit = uvaAlbedoHue * uvaLitLum;
vec3 uvaStylized = mix(uvaLit, uvaHueLit, 0.34);
float uvaStylizedLum = dot(uvaStylized, vec3(0.2126, 0.7152, 0.0722));
uvaStylized = mix(vec3(uvaStylizedLum), uvaStylized, 1.06);
vec3 outgoingLight = uvaStylized + totalEmissiveRadiance;
`;

export function applyStylizedLighting(material: THREE.MeshLambertMaterial): void {
  material.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(LAMBERT_OUTGOING, STYLIZED_OUTGOING);
  };
  material.customProgramCacheKey = () => "uva-stylized-lambert-v1";
}

function applyWaterShimmer(material: THREE.MeshLambertMaterial, waterTime: { value: number }): void {
  const baseOnBeforeCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    baseOnBeforeCompile(shader, renderer);
    shader.uniforms.uvaWaterTime = waterTime;
    shader.vertexShader = shader.vertexShader
      .replace("#define LAMBERT", "#define LAMBERT\nvarying vec3 vUvaWorldPosition;")
      .replace(
        "#include <project_vertex>",
        "#include <project_vertex>\n vUvaWorldPosition = (modelMatrix * vec4(transformed, 1.0)).xyz;",
      );
    shader.fragmentShader = shader.fragmentShader
      .replace("#define LAMBERT", "#define LAMBERT\nvarying vec3 vUvaWorldPosition;\nuniform float uvaWaterTime;")
      .replace(
        "#include <color_fragment>",
        `#include <color_fragment>
        float uvaWaveA = sin(vUvaWorldPosition.x * 0.53 + uvaWaterTime * 1.35);
        float uvaWaveB = sin(vUvaWorldPosition.z * 0.71 - uvaWaterTime * 0.92);
        float uvaWaveC = sin((vUvaWorldPosition.x + vUvaWorldPosition.z) * 0.19 + uvaWaterTime * 0.58);
        float uvaRipple = (uvaWaveA + uvaWaveB + uvaWaveC) / 3.0;
        diffuseColor.rgb *= 0.95 + uvaRipple * 0.045;
        diffuseColor.rgb += vec3(0.012, 0.038, 0.048) * (0.5 + 0.5 * uvaRipple);`,
      )
      .replace(
        "#include <envmap_fragment>",
        `float uvaSparkleSeed = sin(vUvaWorldPosition.x * 3.17 + uvaWaterTime * 2.1) * sin(vUvaWorldPosition.z * 3.71 - uvaWaterTime * 1.7);
        float uvaSparkle = smoothstep(0.9, 1.0, uvaSparkleSeed);
        float uvaSunAmount = clamp(dot(reflectedLight.directDiffuse, vec3(0.2126, 0.7152, 0.0722)) * 2.4, 0.0, 1.0);
        outgoingLight += vec3(0.12, 0.19, 0.2) * uvaSparkle * uvaSunAmount;
        #include <envmap_fragment>`,
      );
  };
  material.customProgramCacheKey = () => "uva-stylized-water-v1";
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
  const glow = new THREE.MeshBasicMaterial({ color: 0xffd9a0 });
  const accent = new THREE.MeshLambertMaterial({ vertexColors: true });
  const waterTime = { value: 0 };
  applyStylizedLighting(solid);
  applyStylizedLighting(water);
  applyWaterShimmer(water, waterTime);
  applyStylizedLighting(window);
  applyStylizedLighting(accent);
  const all: THREE.Material[] = [solid, water, window, glow, accent];
  return {
    solid,
    water,
    window,
    glow,
    accent,
    waterTime,
    all,
    dispose() {
      for (const material of all) material.dispose();
    },
  };
}
