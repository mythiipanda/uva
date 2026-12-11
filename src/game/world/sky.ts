import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import { SKY_PRESETS, type SkyPresetName } from "../materials/palette";
import { ATMOSPHERE_UNIFORMS } from "../render/materials";
import { QUALITY_PROFILES, shadowNormalBias } from "../render/quality";
import { directionalShadowNormalBiasScale, directionalShadowSoftnessScale, nearestShadowLatticeIndex, projectOntoShadowBasis, shadowLatticeCellExited, snapDirectionalShadowFocus } from "../render/shadows";
import { mulberry32 } from "./geo";
import { lotlIllumination } from "./lotl-installation";
import { solarPosition } from "./solar";
import { perfAttribution } from "@/game/perf/attribution";

export interface SkyRigOptions {
  scene?: THREE.Scene;
  shadows?: boolean;
  fogNear?: number;
  fogFar?: number;
  center?: { x: number; z: number };
}

interface SkySample {
  sky: THREE.Color;
  mid: THREE.Color;
  fog: THREE.Color;
  horizonSun: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemi: number;
  ambient: number;
  haze: number;
  fogMax: number;
  night: number;
}

export function atmosphereFogDistances(span: number): { fogNear: number; fogFar: number } {
  return {
    fogNear: Math.max(70, span * 0.085),
    fogFar: Math.max(420, span * 0.4),
  };
}

const SUN_DISTANCE = 420;
const SHADOW_FOCUS_EPSILON_SQ = 1e-8;
const SHADOW_DEPTH_BIAS = -0.00015;
/**
 * Authored evening cue scale, not measured behavior: low evening sun makes
 * artificial/window/event lights perceptible before the sky model reaches
 * night, while morning low sun and full daytime remain unlit.
 */
export const EVENING_ARTIFICIAL_LIGHT_GOLDEN_SCALE = 0.34;

interface SeasonalAtmosphereCalibration {
  zenith: number;
  zenithMix: number;
  mid: number;
  midMix: number;
  horizon: number;
  horizonDayMix: number;
  horizonGoldenExtraMix: number;
  visibilityScale: number;
  fogMaxScale: number;
}

/**
 * Authored seasonal air-mass calibration for Charlottesville walking views.
 * These are restrained color/visibility biases, not measured irradiance:
 * winter reads cooler and clearer; summer reads slightly warmer and more
 * humid while spring/autumn remain close to the shared preset evidence.
 */
export const SEASONAL_ATMOSPHERE_CALIBRATION: Record<Season, SeasonalAtmosphereCalibration> = {
  spring: {
    zenith: 0x5d93c4,
    zenithMix: 0.3,
    mid: 0x8cb1c8,
    midMix: 0.16,
    horizon: 0xc3cdd0,
    horizonDayMix: 0.12,
    horizonGoldenExtraMix: 0.34,
    visibilityScale: 0.96,
    fogMaxScale: 0.96,
  },
  summer: {
    zenith: 0x629cca,
    zenithMix: 0.28,
    mid: 0x93b7c9,
    midMix: 0.14,
    horizon: 0xd0d1c5,
    horizonDayMix: 0.1,
    horizonGoldenExtraMix: 0.3,
    visibilityScale: 1.08,
    fogMaxScale: 0.97,
  },
  autumn: {
    zenith: 0x5a90c1,
    zenithMix: 0.32,
    mid: 0x89afc7,
    midMix: 0.17,
    horizon: 0xc4cdd0,
    horizonDayMix: 0.13,
    horizonGoldenExtraMix: 0.36,
    visibilityScale: 0.98,
    fogMaxScale: 0.96,
  },
  winter: {
    zenith: 0x4f86bc,
    zenithMix: 0.4,
    mid: 0x7fa8c8,
    midMix: 0.22,
    horizon: 0xbfccd5,
    horizonDayMix: 0.18,
    horizonGoldenExtraMix: 0.5,
    visibilityScale: 0.86,
    fogMaxScale: 0.93,
  },
};

export class SkyRig {
  readonly group = new THREE.Group();
  private readonly dome: THREE.Mesh;
  private readonly domeMaterial: THREE.ShaderMaterial;
  private readonly domeUniforms: {
    topColor: { value: THREE.Color };
    midColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    horizonSunColor: { value: THREE.Color };
    sunDir: { value: THREE.Vector3 };
    glowColor: { value: THREE.Color };
    glowStrength: { value: number };
    warmth: { value: number };
  };
  private readonly sun: THREE.DirectionalLight;
  private readonly moon: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly ambient: THREE.AmbientLight;
  private readonly clouds: THREE.InstancedMesh;
  private readonly cloudUniforms: {
    lightColor: { value: THREE.Color };
    shadeColor: { value: THREE.Color };
    sunDirection: { value: THREE.Vector3 };
    sunWarmth: { value: number };
    opacity: { value: number };
  };
  private readonly stars: THREE.Points;
  private readonly starsMaterial: THREE.PointsMaterial;
  private readonly fireflies: THREE.Points;
  private readonly firefliesMaterial: THREE.PointsMaterial;
  private readonly cloudSeeds: { x: number; y: number; z: number; s: number; aspect: number; speed: number }[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private boundScene: THREE.Scene | null;
  private previousFog: THREE.Fog | THREE.FogExp2 | null = null;
  private readonly fogNear: number;
  private readonly fogFar: number;
  private readonly center: { x: number; z: number };
  private readonly desiredShadowFocus = { x: 0, z: 0 };
  private readonly shadowFocus = new THREE.Vector3();
  private readonly shadowFocusCell = { u: 0, v: 0 };
  private readonly sunOffset = new THREE.Vector3();
  private readonly moonOffset = new THREE.Vector3();
  private fog: THREE.FogExp2 | null = null;
  private timeHours = 15;
  private eveningArtificialLightAmount = 0;
  private cloudUpdateElapsed = Number.NEGATIVE_INFINITY;
  private quality: QualityLevel = "high";
  private season: Season = "autumn";
  private shadows: boolean;
  private shadowRefreshPending = false;
  private readonly sample: SkySample = {
    sky: new THREE.Color(),
    mid: new THREE.Color(),
    fog: new THREE.Color(),
    horizonSun: new THREE.Color(),
    sunColor: new THREE.Color(),
    sunIntensity: 0,
    hemi: 0,
    ambient: 0,
    haze: 1,
    fogMax: 0.82,
    night: 0,
  };
  private readonly tmpColorA = new THREE.Color();
  private readonly backgroundColor = new THREE.Color();
  private readonly tmpMatrix = new THREE.Matrix4();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpScale = new THREE.Vector3();

  constructor(options: SkyRigOptions = {}) {
    this.group.name = "sky-rig";
    this.shadows = options.shadows ?? true;
    this.fogNear = options.fogNear ?? 120;
    this.fogFar = options.fogFar ?? 850;
    this.center = options.center ?? { x: 0, z: 0 };
    this.desiredShadowFocus.x = this.center.x;
    this.desiredShadowFocus.z = this.center.z;
    this.shadowFocus.set(this.center.x, 0, this.center.z);
    this.boundScene = options.scene ?? null;

    if (this.boundScene) {
      this.previousFog = this.boundScene.fog;
      this.fog = new THREE.FogExp2(SKY_PRESETS.day.fog, ATMOSPHERE_UNIFORMS.fogDensity.value);
      this.boundScene.fog = this.fog;
    }

    const domeGeometry = new THREE.SphereGeometry(760, 24, 12);
    this.domeUniforms = {
      topColor: { value: new THREE.Color(SKY_PRESETS.day.sky) },
      midColor: { value: new THREE.Color(SKY_PRESETS.day.mid) },
      horizonColor: { value: new THREE.Color(SKY_PRESETS.day.fog) },
      horizonSunColor: { value: new THREE.Color(SKY_PRESETS.day.horizonSun) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      glowColor: { value: new THREE.Color(0xffcf9e) },
      glowStrength: { value: 0 },
      warmth: { value: 0 },
    };
    this.domeMaterial = new THREE.ShaderMaterial({
      uniforms: this.domeUniforms,
      side: THREE.BackSide,
      fog: false,
      depthWrite: false,
      vertexShader: /* glsl */ `
        varying vec3 vDir;
        void main() {
          vDir = normalize(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 topColor;
        uniform vec3 midColor;
        uniform vec3 horizonColor;
        uniform vec3 horizonSunColor;
        uniform vec3 sunDir;
        uniform vec3 glowColor;
        uniform float glowStrength;
        uniform float warmth;
        varying vec3 vDir;
        void main() {
          vec3 d = normalize(vDir);
          float h = clamp(d.y, -0.08, 1.0);
          vec2 flatDir = d.xz;
          float flatLength = max(length(flatDir), 0.0001);
          vec2 sunFlat = sunDir.xz;
          float sunFlatLength = max(length(sunFlat), 0.0001);
          float lateral = dot(flatDir / flatLength, sunFlat / sunFlatLength);
          float toSun = pow(max(lateral, 0.0), 3.5);
          vec3 horizon = mix(horizonColor, horizonSunColor, toSun);
          vec3 col;
          if (h < 0.18) {
            col = mix(horizon, midColor, smoothstep(-0.02, 0.18, h));
          } else {
            col = mix(midColor, topColor, pow(smoothstep(0.18, 0.82, h), 0.78));
          }
          float away = 0.5 - 0.5 * lateral;
          col *= 1.0 - 0.13 * away * smoothstep(0.02, 0.52, h);
          float lowWarmth = exp(-max(h, 0.0) * 6.5);
          col = mix(col, horizonSunColor, lowWarmth * pow(toSun, 1.8) * warmth * 0.24);
          float coolRim = smoothstep(0.12, 0.62, h) * (1.0 - smoothstep(0.72, 1.0, h)) * warmth * away;
          col = mix(col, col * vec3(0.9, 0.96, 1.08), coolRim * 0.24);
          float sunAmount = max(dot(d, sunDir), 0.0);
          float halo = pow(sunAmount, 9.0) * 0.18 + pow(sunAmount, 64.0) * 0.52;
          float disc = smoothstep(0.99925, 0.99965, sunAmount) * 2.4;
          col += glowColor * (halo + disc) * glowStrength;
          col += horizon * pow(1.0 - clamp(abs(d.y) * 4.2, 0.0, 1.0), 2.0) * (0.055 + warmth * 0.035);
          gl_FragColor = vec4(col, 1.0);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.dome = new THREE.Mesh(domeGeometry, this.domeMaterial);
    this.dome.name = "sky-dome";
    this.dome.renderOrder = -10;
    this.dome.position.set(this.center.x, 0, this.center.z);
    this.disposables.push(domeGeometry, this.domeMaterial);
    this.group.add(this.dome);

    this.hemi = new THREE.HemisphereLight(0xfff3e0, 0x33402c, SKY_PRESETS.day.hemi);
    this.ambient = new THREE.AmbientLight(0xffffff, SKY_PRESETS.day.ambient);
    this.group.add(this.hemi, this.ambient);

    this.sun = new THREE.DirectionalLight(SKY_PRESETS.day.sun, SKY_PRESETS.day.sunIntensity);
    this.sun.castShadow = this.shadows;
    this.sun.shadow.autoUpdate = false;
    this.sun.shadow.mapSize.set(2048, 2048);
    this.sun.shadow.camera.left = -190;
    this.sun.shadow.camera.right = 190;
    this.sun.shadow.camera.top = 190;
    this.sun.shadow.camera.bottom = -190;
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.bias = SHADOW_DEPTH_BIAS;
    this.sun.shadow.normalBias = shadowNormalBias(QUALITY_PROFILES[this.quality].shadows);
    this.sun.shadow.radius = QUALITY_PROFILES[this.quality].shadows.radius;
    this.sun.target.position.set(this.center.x, 0, this.center.z);
    this.group.add(this.sun, this.sun.target);

    this.moon = new THREE.DirectionalLight(0x8fa7d6, 0);
    this.moon.target.position.set(this.center.x, 0, this.center.z);
    this.group.add(this.moon, this.moon.target);

    this.starsMaterial = new THREE.PointsMaterial({
      color: 0xdde6ff,
      size: 1.6,
      sizeAttenuation: false,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.stars = new THREE.Points(buildStarGeometry(), this.starsMaterial);
    this.stars.name = "stars";
    this.stars.position.set(this.center.x, 0, this.center.z);
    this.disposables.push(this.stars.geometry, this.starsMaterial);
    this.group.add(this.stars);

    const cloudGeometry = new THREE.PlaneGeometry(46, 18, 1, 1);
    this.cloudUniforms = {
      lightColor: { value: new THREE.Color(0xfff7eb) },
      shadeColor: { value: new THREE.Color(0x91a6bd) },
      sunDirection: { value: new THREE.Vector3(0, 1, 0) },
      sunWarmth: { value: 0 },
      opacity: { value: 0.72 },
    };
    const cloudMaterial = new THREE.ShaderMaterial({
      uniforms: this.cloudUniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        uniform vec3 sunDirection;
        varying vec2 vUv;
        varying float vSeed;
        varying vec2 vSunward;
        void main() {
          vUv = uv;
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec2 cloudScale = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
          center.xy += position.xy * cloudScale;
          vSeed = fract(instanceMatrix[3].z * 0.311 + instanceMatrix[3].y * 0.173 + cloudScale.x * 0.071);
          vec3 sunView = normalize((viewMatrix * vec4(sunDirection, 0.0)).xyz);
          vSunward = length(sunView.xy) > 0.001 ? normalize(sunView.xy) : vec2(0.0, 1.0);
          gl_Position = projectionMatrix * center;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 lightColor;
        uniform vec3 shadeColor;
        uniform float sunWarmth;
        uniform float opacity;
        varying vec2 vUv;
        varying float vSeed;
        varying vec2 vSunward;
        float cloudHash(vec2 p) {
          vec3 p3 = fract(vec3(p.xyx) * 0.1031);
          p3 += dot(p3, p3.yzx + 33.33);
          return fract((p3.x + p3.y) * p3.z);
        }
        float cloudNoise(vec2 p) {
          vec2 i = floor(p);
          vec2 f = fract(p);
          f = f * f * (3.0 - 2.0 * f);
          float a = cloudHash(i);
          float b = cloudHash(i + vec2(1.0, 0.0));
          float c = cloudHash(i + vec2(0.0, 1.0));
          float d = cloudHash(i + vec2(1.0, 1.0));
          return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
        }
        float puff(vec2 uv, vec2 center, vec2 radius) {
          vec2 q = (uv - center) / radius;
          return 1.0 - smoothstep(0.48, 1.0, dot(q, q));
        }
        void main() {
          float seed = vSeed * 41.0;
          vec2 lowWarp = vec2(
            cloudNoise(vUv * 2.7 + vec2(seed, seed * 0.37)),
            cloudNoise(vUv * 2.7 + vec2(seed + 17.1, seed * 0.53))
          ) - 0.5;
          vec2 uv = vUv + lowWarp * 0.105;
          float wobble = (vSeed - 0.5) * 0.11;
          float shape = puff(uv, vec2(0.25 + wobble, 0.43), vec2(0.25, 0.25));
          shape = max(shape, puff(uv, vec2(0.43, 0.57 - wobble * 0.5), vec2(0.29, 0.31)));
          shape = max(shape, puff(uv, vec2(0.62 - wobble, 0.5), vec2(0.28, 0.25)));
          shape = max(shape, puff(uv, vec2(0.78 + wobble * 0.4, 0.4), vec2(0.2, 0.19)));
          shape = max(shape, puff(uv, vec2(0.5 + wobble, 0.34), vec2(0.43, 0.18)) * 0.9);
          float edgeNoise = (cloudNoise(vUv * 5.8 + vec2(seed * 0.71, seed)) - 0.5) * 0.18;
          edgeNoise += (cloudNoise(vUv * 13.0 + vec2(seed + 5.3, seed * 1.7)) - 0.5) * 0.055;
          float silhouette = smoothstep(0.12, 0.58, shape + edgeNoise * clamp(shape + 0.25, 0.0, 1.0));
          float bounds = smoothstep(0.0, 0.075, vUv.x) * (1.0 - smoothstep(0.925, 1.0, vUv.x)) * smoothstep(0.0, 0.09, vUv.y) * (1.0 - smoothstep(0.9, 1.0, vUv.y));
          float alpha = clamp(silhouette * bounds, 0.0, 1.0) * opacity;
          if (alpha < 0.012) discard;
          float underside = (1.0 - smoothstep(0.2, 0.64, vUv.y)) * smoothstep(0.18, 0.72, shape);
          float litGradient = clamp(vUv.y * 0.86 + shape * 0.22 - 0.02, 0.0, 1.0);
          vec3 col = mix(shadeColor, lightColor, litGradient);
          col = mix(col, shadeColor * 0.86, underside * 0.48);
          vec2 radial = vUv - vec2(0.5, 0.46);
          radial /= max(length(radial), 0.001);
          float sunSide = dot(radial, vSunward) * 0.5 + 0.5;
          float sunwardEdge = smoothstep(0.48, 0.96, sunSide) * (1.0 - underside * 0.58) * smoothstep(0.2, 0.75, shape);
          vec3 warmLight = lightColor * vec3(1.11, 1.01, 0.86);
          col = mix(col, warmLight, sunwardEdge * sunWarmth * 0.52);
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      `,
    });
    this.disposables.push(cloudGeometry, cloudMaterial);
    const rng = mulberry32(1337);
    const cloudCount = 14;
    for (let i = 0; i < cloudCount; i += 1) {
      this.cloudSeeds.push({
        x: (rng() - 0.5) * 1500,
        y: 150 + rng() * 90,
        z: (rng() - 0.5) * 1500,
        s: 0.6 + rng() * 1.5,
        aspect: 0.82 + rng() * 0.58,
        speed: 1.5 + rng() * 2.5,
      });
    }
    this.clouds = new THREE.InstancedMesh(cloudGeometry, cloudMaterial, cloudCount);
    this.clouds.name = "clouds";
    this.clouds.frustumCulled = false;
    this.group.add(this.clouds);

    this.firefliesMaterial = new THREE.PointsMaterial({
      color: 0xb8e36a,
      size: 0.55,
      transparent: true,
      opacity: 0,
      fog: false,
      depthWrite: false,
    });
    this.fireflies = new THREE.Points(buildFireflyGeometry(this.center), this.firefliesMaterial);
    this.fireflies.name = "fireflies";
    this.disposables.push(this.fireflies.geometry, this.firefliesMaterial);
    this.group.add(this.fireflies);

    this.applyTimeOfDay();
    this.updateClouds(0);
  }

  setTimeOfDay(hours: number): void {
    const next = ((hours % 24) + 24) % 24;
    if (next === this.timeHours) return;
    this.timeHours = next;
    this.applyTimeOfDay();
  }

  get hour(): number {
    return this.timeHours;
  }

  get nightAmount(): number {
    return Math.max(this.sample.night, this.eveningArtificialLightAmount);
  }

  setQuality(quality: QualityLevel): void {
    if (quality === this.quality) return;
    this.quality = quality;
    const profile = QUALITY_PROFILES[quality];
    this.sun.shadow.normalBias = shadowNormalBias(profile.shadows);
    this.sun.shadow.radius = profile.shadows.radius;
    const mapSize = profile.shadows.mapSize;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    const extent = profile.shadows.extent;
    const camera = this.sun.shadow.camera;
    if (camera.right !== extent) {
      camera.left = -extent;
      camera.right = extent;
      camera.top = extent;
      camera.bottom = -extent;
      camera.updateProjectionMatrix();
    }
    this.applyTimeOfDay();
    this.clouds.visible = profile.clouds;
    this.stars.visible = profile.stars;
    this.fireflies.visible = profile.fireflies;
  }

  setSeason(season: Season): void {
    if (season === this.season) return;
    this.season = season;
    this.applyTimeOfDay();
  }

  /** Mark the baked sun shadow map for re-rendering on the next frame. */
  refreshShadows(): void {
    if (!this.sun.castShadow) {
      this.sun.shadow.needsUpdate = false;
      this.shadowRefreshPending = false;
      return;
    }
    this.sun.shadow.needsUpdate = true;
    this.shadowRefreshPending = true;
    if (perfAttribution.enabled) perfAttribution.count("shadowRefreshRequests");
  }

  consumeShadowRefresh(): boolean {
    const pending = this.shadowRefreshPending;
    this.shadowRefreshPending = false;
    if (pending && perfAttribution.enabled) perfAttribution.count("shadowRefreshConsumes");
    return pending;
  }

  setShadowFocus(x: number, z: number): boolean {
    this.dome.position.set(x, 0, z);
    this.stars.position.set(x, 0, z);
    this.desiredShadowFocus.x = x;
    this.desiredShadowFocus.z = z;
    if (!this.updateSnappedShadowFocus(false)) return false;
    this.applyCelestialPositions();
    this.refreshShadows();
    return true;
  }

  /** Attach scene-level atmosphere only when the completed world is being
   * published. Parallel construction must not expose intermediate fog or
   * background state while the render group is still assembling off-scene. */
  attachScene(scene: THREE.Scene): void {
    if (this.boundScene === scene) return;
    if (this.boundScene) throw new Error("sky rig is already bound to a scene");
    this.boundScene = scene;
    this.previousFog = scene.fog;
    this.fog = new THREE.FogExp2(SKY_PRESETS.day.fog, ATMOSPHERE_UNIFORMS.fogDensity.value);
    scene.fog = this.fog;
    this.applyTimeOfDay();
  }

  update(elapsedSeconds: number): void {
    const instrumented = perfAttribution.enabled;
    if (instrumented) perfAttribution.beginPhase("sky-update");
    try {
    // Cloud drift is slow enough that a quarter-second cadence is visually
    // identical while avoiding a full instance-buffer upload every frame.
    if (this.clouds.visible && elapsedSeconds - this.cloudUpdateElapsed >= 0.24) {
      this.cloudUpdateElapsed = elapsedSeconds;
      this.updateClouds(elapsedSeconds);
    }
    const flicker = 0.6 + 0.4 * Math.sin(elapsedSeconds * 5.3) * Math.sin(elapsedSeconds * 1.7);
    const fireflySeason = this.season === "summer" || this.season === "spring" ? 1 : 0;
    this.firefliesMaterial.opacity = this.sample.night * fireflySeason * 0.85 * flicker;
    this.starsMaterial.opacity = this.sample.night;
    const profile = QUALITY_PROFILES[this.quality];
    this.stars.visible = profile.stars && this.sample.night > 0.02;
    this.fireflies.visible = profile.fireflies && this.firefliesMaterial.opacity > 0.03;
    } finally {
      if (instrumented) perfAttribution.endPhase("sky-update");
    }
  }

  dispose(): void {
    if (this.boundScene) {
      this.boundScene.fog = this.previousFog;
      this.fog = null;
    }
    for (const item of this.disposables) item.dispose();
  }

  private applyCelestialPositions(): void {
    this.sun.position.set(
      this.shadowFocus.x + this.sunOffset.x,
      this.shadowFocus.y + this.sunOffset.y,
      this.shadowFocus.z + this.sunOffset.z,
    );
    this.sun.target.position.copy(this.shadowFocus);
    this.moon.position.set(
      this.shadowFocus.x + this.moonOffset.x,
      this.moonOffset.y,
      this.shadowFocus.z + this.moonOffset.z,
    );
    this.moon.target.position.copy(this.shadowFocus);
  }

  private updateSnappedShadowFocus(force: boolean): boolean {
    const shadowProfile = QUALITY_PROFILES[this.quality].shadows;
    const snapped = snapDirectionalShadowFocus({
      focusX: this.desiredShadowFocus.x,
      focusZ: this.desiredShadowFocus.z,
      lightOffset: this.sunOffset,
      mapSize: shadowProfile.mapSize,
      extent: shadowProfile.extent,
      stepTexels: shadowProfile.focusStepTexels,
    });
    const projectedFocus = projectOntoShadowBasis(
      { x: this.desiredShadowFocus.x, y: 0, z: this.desiredShadowFocus.z },
      snapped.basis,
    );
    const nearestIndexU = nearestShadowLatticeIndex(projectedFocus.u, snapped.quantum);
    const nearestIndexV = nearestShadowLatticeIndex(projectedFocus.v, snapped.quantum);
    const hysteresis = snapped.texelSize * shadowProfile.focusHysteresisTexels;
    const exitedU = shadowLatticeCellExited(projectedFocus.u, snapped.quantum, this.shadowFocusCell.u, hysteresis);
    const exitedV = shadowLatticeCellExited(projectedFocus.v, snapped.quantum, this.shadowFocusCell.v, hysteresis);
    if (!force && !exitedU && !exitedV) return false;

    const dx = snapped.x - this.shadowFocus.x;
    const dy = snapped.y - this.shadowFocus.y;
    const dz = snapped.z - this.shadowFocus.z;
    this.shadowFocusCell.u = nearestIndexU;
    this.shadowFocusCell.v = nearestIndexV;
    if (dx * dx + dy * dy + dz * dz < SHADOW_FOCUS_EPSILON_SQ) return false;
    this.shadowFocus.set(snapped.x, snapped.y, snapped.z);
    return true;
  }

  private applyTimeOfDay(): void {
    const h = this.timeHours;
    const solar = solarPosition(h, this.season);
    const { presetA, presetB, t } = this.samplePresets(h, solar.elevationDeg);
    const a = SKY_PRESETS[presetA];
    const b = SKY_PRESETS[presetB];
    const s = this.sample;
    s.sky.setHex(a.sky).lerp(this.tmpColorA.setHex(b.sky), t);
    s.mid.setHex(a.mid).lerp(this.tmpColorA.setHex(b.mid), t);
    s.fog.setHex(a.fog).lerp(this.tmpColorA.setHex(b.fog), t);
    s.horizonSun.setHex(a.horizonSun).lerp(this.tmpColorA.setHex(b.horizonSun), t);
    s.sunColor.setHex(a.sun).lerp(this.tmpColorA.setHex(b.sun), t);
    s.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
    s.hemi = a.hemi + (b.hemi - a.hemi) * t;
    s.ambient = a.ambient + (b.ambient - a.ambient) * t;
    s.haze = a.haze + (b.haze - a.haze) * t;
    s.fogMax = a.fogMax + (b.fogMax - a.fogMax) * t;
    s.night = a.night + (b.night - a.night) * t;

    const daylight = smoothstep(clamp01((solar.elevationDeg + 1) / 7));
    const lowSunAmount = 1 - smoothstep(clamp01((solar.elevationDeg - 4) / 24));
    const sunPresence = smoothstep(clamp01((solar.elevationDeg + 0.5) / 4));
    const goldenAmount = sunPresence * lowSunAmount;
    const highSunAmount = smoothstep(clamp01((solar.elevationDeg - 8) / 28));

    const seasonal = SEASONAL_ATMOSPHERE_CALIBRATION[this.season];
    const seasonalDayStrength = daylight * (0.45 + highSunAmount * 0.55);
    s.sky.lerp(this.tmpColorA.setHex(seasonal.zenith), seasonal.zenithMix * seasonalDayStrength);
    s.mid.lerp(this.tmpColorA.setHex(seasonal.mid), seasonal.midMix * seasonalDayStrength);
    // Golden-hour anti-sun air stays cool; only the sunward horizon carries
    // the warm forward-scattered color. This prevents a monochrome orange sky.
    s.sky.lerp(this.tmpColorA.setHex(0x405f8e), goldenAmount * daylight * 0.18);
    s.mid.lerp(this.tmpColorA.setHex(0x687f99), goldenAmount * daylight * 0.16);
    s.fog.lerp(
      this.tmpColorA.setHex(seasonal.horizon),
      daylight * (seasonal.horizonDayMix + goldenAmount * seasonal.horizonGoldenExtraMix),
    );
    s.horizonSun.lerp(this.tmpColorA.setHex(0xffb27a), goldenAmount * 0.14);
    // High sun is closer to neutral white; low sun remains warm but is not
    // pure orange, leaving room for blue skylight in shaded surfaces.
    s.sunColor.lerp(this.tmpColorA.setHex(0xfff6e8), highSunAmount * (1 - goldenAmount) * 0.22);
    s.sunColor.lerp(this.tmpColorA.setHex(0xffc27c), goldenAmount * 0.16);

    const dist = SUN_DISTANCE;
    const sunEast = solar.east;
    const sunSouth = solar.south;
    const sunY = solar.up * dist;
    this.sunOffset.set(sunEast * dist, sunY, sunSouth * dist);
    const moonElevation = Math.max(0.12, 0.12 - solar.up * 0.8);
    this.moonOffset.set(-sunEast * dist * 0.6, moonElevation * dist * 0.6, -sunSouth * dist * 0.6);
    this.updateSnappedShadowFocus(true);
    this.applyCelestialPositions();
    this.sun.intensity = s.sunIntensity * (0.15 + daylight * 0.85);
    this.sun.color.copy(s.sunColor);
    this.sun.visible = solar.elevationDeg > -0.75;
    this.sun.castShadow = this.shadows && QUALITY_PROFILES[this.quality].shadows.enabled && solar.elevationDeg > 1.25;
    const shadowProfile = QUALITY_PROFILES[this.quality].shadows;
    this.sun.shadow.radius = shadowProfile.radius * directionalShadowSoftnessScale(goldenAmount);
    this.sun.shadow.normalBias = shadowNormalBias(shadowProfile) * directionalShadowNormalBiasScale(goldenAmount);
    this.refreshShadows();

    this.moon.intensity = s.night * 0.42;
    this.moon.visible = this.moon.intensity > 0.005;

    // Product-direction inference: evening event lighting becomes visible before
    // full darkness. Keep the cue tied to the sun being low in the evening so
    // daytime remains unlit while winter sunset can read as Lighting of the Lawn.
    this.eveningArtificialLightAmount = this.timeHours >= 12 ? goldenAmount * EVENING_ARTIFICIAL_LIGHT_GOLDEN_SCALE : 0;

    this.sun.intensity *= 1 + daylight * 0.07;
    this.hemi.intensity = s.hemi * (1.08 + goldenAmount * 0.67 + s.night * 0.1);
    this.ambient.intensity = s.ambient * (0.78 + s.night * 0.22);
    this.hemi.color.copy(s.mid).lerp(s.sky, 0.18);
    this.hemi.color.lerp(this.tmpColorA.setHex(0x9db9d6), daylight * 0.05);
    this.hemi.color.lerp(this.tmpColorA.setHex(0x9fc4df), daylight * goldenAmount * 0.14);
    this.hemi.color.lerp(this.tmpColorA.setHex(0xfff0dc), daylight * (1 - goldenAmount) * 0.2);
    this.hemi.groundColor.setHex(0x6b7253).lerp(s.fog, 0.18).lerp(s.horizonSun, goldenAmount * 0.06).multiplyScalar(0.48 + daylight * 0.52);
    this.ambient.color.copy(s.fog).lerp(s.sky, 0.12).lerp(this.tmpColorA.setHex(0xffffff), daylight * (1 - goldenAmount) * 0.24);

    // Gradient dome: zenith takes the preset sky color, the horizon eases
    // toward the fog color so the ground plane dissolves into haze.
    this.domeUniforms.topColor.value.copy(s.sky);
    this.domeUniforms.midColor.value.copy(s.mid);
    this.domeUniforms.horizonColor.value.copy(s.fog);
    this.domeUniforms.horizonSunColor.value.copy(s.horizonSun);
    this.tmpVec.set(sunEast * dist, sunY, sunSouth * dist);
    if (this.tmpVec.lengthSq() < 1) this.tmpVec.set(0, 1, 0);
    this.domeUniforms.sunDir.value.copy(this.tmpVec.normalize());
    this.domeUniforms.glowColor.value.copy(s.sunColor).lerp(this.tmpColorA.setHex(0xfff4e0), 0.32);
    this.domeUniforms.glowStrength.value = daylight * 0.48;
    this.cloudUniforms.lightColor.value.setHex(0xfff8ee).lerp(s.sunColor, 0.3).multiplyScalar(0.52 + daylight * 0.48);
    this.cloudUniforms.shadeColor.value.copy(s.mid).lerp(s.fog, 0.58).multiplyScalar(0.48 + daylight * 0.52);
    this.cloudUniforms.sunDirection.value.copy(this.domeUniforms.sunDir.value);
    this.cloudUniforms.opacity.value = 0.62 * (1 - s.night * 0.82);

    const flatSunLength = Math.max(0.001, Math.hypot(sunEast, sunSouth));
    ATMOSPHERE_UNIFORMS.sunAzimuth.value.set(sunEast / flatSunLength, sunSouth / flatSunLength);
    ATMOSPHERE_UNIFORMS.horizonAway.value.copy(s.fog);
    ATMOSPHERE_UNIFORMS.horizonSun.value.copy(s.horizonSun);
    ATMOSPHERE_UNIFORMS.sunTint.value.copy(s.sunColor).lerp(this.tmpColorA.setHex(0xfff2dc), 0.18 + goldenAmount * 0.18);
    ATMOSPHERE_UNIFORMS.shadeTint.value.setHex(0xa8b7c6).lerp(s.mid, 0.26).lerp(this.tmpColorA.setHex(0x8fa9c0), goldenAmount * 0.18).lerp(s.fog, s.night * 0.22);
    ATMOSPHERE_UNIFORMS.bounceTint.value.setHex(0xad8b6d).lerp(s.horizonSun, 0.16 + daylight * 0.08);
    ATMOSPHERE_UNIFORMS.goldenAmount.value = goldenAmount;
    ATMOSPHERE_UNIFORMS.warmLightAmount.value = Math.max(s.night, Math.pow(goldenAmount, 1.35) * 0.68);
    // Reuse the installation's existing seasonal/night ramp rather than
    // inventing a second event schedule. This scalar only carries the shared
    // material wash; bulb/wire geometry remains owned by the LOTL installation.
    ATMOSPHERE_UNIFORMS.lotlWashAmount.value = lotlIllumination(this.season, this.nightAmount);
    this.domeUniforms.warmth.value = goldenAmount;
    this.cloudUniforms.sunWarmth.value = goldenAmount;
    ATMOSPHERE_UNIFORMS.nightAmount.value = s.night;
    ATMOSPHERE_UNIFORMS.fogMax.value = s.fogMax * seasonal.fogMaxScale;
    ATMOSPHERE_UNIFORMS.fogDesat.value = 0.19 - s.night * 0.09;
    const hazeScale = (s.haze / SKY_PRESETS.day.haze) * seasonal.visibilityScale;
    ATMOSPHERE_UNIFORMS.aerialDistanceDensity.value = 0.00022 * hazeScale;
    ATMOSPHERE_UNIFORMS.aerialHeightDensity.value = 0.00015 * hazeScale;
    ATMOSPHERE_UNIFORMS.fogHeightFalloff.value = 0.011 + s.night * 0.004 + Math.max(0, hazeScale - 1) * 0.006;
    const visibilityDistance = Math.max(1050, this.fogFar * 1.05 + this.fogNear * 0.2);
    const longRangeAnchor = visibilityDistance * 0.601;
    const fogDensity = (Math.sqrt(-Math.log(1 - 0.47)) / longRangeAnchor) * hazeScale;
    ATMOSPHERE_UNIFORMS.fogDensity.value = fogDensity;

    if (this.boundScene) {
      this.backgroundColor.copy(s.sky);
      this.boundScene.background = this.backgroundColor;
    }
    if (this.fog) {
      this.fog.color.copy(s.fog);
      this.fog.density = fogDensity;
    }
  }

  private samplePresets(hour: number, elevationDeg: number): { presetA: SkyPresetName; presetB: SkyPresetName; t: number } {
    const rising = hour < 12;
    const warm = rising ? "dawn" : "sunset";
    const mid = rising ? "morning" : "afternoon";
    const twilight = rising ? "dawn" : "dusk";
    if (elevationDeg >= 28) return { presetA: "day", presetB: "day", t: 0 };
    if (elevationDeg >= 16) {
      return { presetA: mid, presetB: "day", t: smoothstep(clamp01((elevationDeg - 16) / 12)) };
    }
    if (elevationDeg >= 9) {
      return { presetA: warm, presetB: mid, t: smoothstep(clamp01((elevationDeg - 9) / 7)) };
    }
    if (elevationDeg >= 0) {
      return { presetA: warm, presetB: warm, t: 0 };
    }
    if (elevationDeg >= -5) {
      return { presetA: twilight, presetB: warm, t: smoothstep(clamp01((elevationDeg + 5) / 5)) };
    }
    if (elevationDeg >= -11) {
      return { presetA: "night", presetB: twilight, t: smoothstep(clamp01((elevationDeg + 11) / 6)) };
    }
    return { presetA: "night", presetB: "night", t: 0 };
  }

  private updateClouds(elapsed: number): void {
    const wrap = 900;
    for (let i = 0; i < this.cloudSeeds.length; i += 1) {
      const c = this.cloudSeeds[i]!;
      const x = this.center.x + ((((c.x + elapsed * c.speed) % (wrap * 2)) + wrap * 2) % (wrap * 2)) - wrap;
      this.tmpVec.set(x, c.y, this.center.z + c.z);
      this.tmpQuat.identity();
      this.tmpScale.set(c.s * c.aspect, c.s, c.s);
      this.tmpMatrix.compose(this.tmpVec, this.tmpQuat, this.tmpScale);
      this.clouds.setMatrixAt(i, this.tmpMatrix);
    }
    this.clouds.instanceMatrix.needsUpdate = true;
  }
}

function buildStarGeometry(): THREE.BufferGeometry {
  const rng = mulberry32(777);
  const positions = new Float32Array(320 * 3);
  for (let i = 0; i < 320; i += 1) {
    const theta = rng() * Math.PI * 2;
    const phi = rng() * Math.PI * 0.45;
    const r = 700;
    positions[i * 3] = Math.cos(theta) * Math.cos(phi) * r;
    positions[i * 3 + 1] = Math.sin(phi) * r + 30;
    positions[i * 3 + 2] = Math.sin(theta) * Math.cos(phi) * r;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return geometry;
}

function buildFireflyGeometry(center: { x: number; z: number }): THREE.BufferGeometry {
  const rng = mulberry32(4242);
  const count = 90;
  const positions = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = center.x + (rng() - 0.5) * 120;
    positions[i * 3 + 1] = 0.4 + rng() * 2.2;
    positions[i * 3 + 2] = center.z + (rng() - 0.5) * 240 - 80;
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.BufferAttribute(positions, 3));
  return geometry;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(t: number): number {
  return t * t * (3 - 2 * t);
}
