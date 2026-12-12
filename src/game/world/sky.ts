import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import { SKY_PRESETS, type SkyPresetName } from "../materials/palette";
import { ATMOSPHERE_UNIFORMS } from "../render/materials";
import { QUALITY_PROFILES, seasonalShadowProfile, shadowNormalBias } from "../render/quality";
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
  season?: Season;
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


export const CLOUD_PANORAMA_WIDTH = 64;
export const CLOUD_PANORAMA_HEIGHT = 16;
export const CLOUD_PANORAMA_RGBA_BYTES = CLOUD_PANORAMA_WIDTH * CLOUD_PANORAMA_HEIGHT * 4;
export const CLOUD_PANORAMA_GPU_BYTES_WITH_MIPS = 5468;

const CLOUD_PANORAMA_BASE64 = "DLBo/1HQZv9Mz2T/LsRh/xq9XP8dwVj/LstS/yzMTv8Vwkv/A7RL/wCtTf8AplL/AKFY/wChX/8Aomb/AaJt/wCadP8AkHn/AIl8/wCGgP8AgYf/AHyP/wCAl/8KlKH/KqGs/x2Xtv8Fg77/BYLB/zqfwf93uL3/YbK5/yufs/8Okq3/BY2o/wKMpP8Bi6D/BJCf/w6Yn/8XnqH/I6Kj/yejpf8dnaj/DpSq/wmOrf8ZmLD/OqWz/0ept/8sm7z/EIvB/xuPx/9Loc3/dK7T/22o2f9Fl97/I4fh/xB94P8Mfdj/Bn7L/wKBuv8Ag6b/AH2S/wB3f/8Ac3H/AIRp/wmndP8SrnL/EK5u/xSzaP8jvmL/RM5b/2DbVf9S2E//KcpM/wW1TP8Ao07/AJhU/wCWW/8AnWP/AqRr/weldP8FoH3/AZeF/wCRiv8Ai47/AH6R/wBwkv8AaZP/AHmW/waTnP8Ql6T/Aoir/wGEsP8hmrH/WbGv/0ytrf8Ymar/BIyn/wKLpf8CjKL/Aoyg/wWQoP8LlqD/EJig/xacof8Vm6H/B5Gi/wCEov8AeqP/AH2m/waNqf8dmq3/GZW0/wqIu/8PiMP/QpzL/3qt0v9wptn/TJbg/yuI5P8ihOT/H4Xe/xeG0v8RisL/DpCw/wqVnf8Dl4z/AZl9/wGedf8AkIv/AIyG/wCPff8FpHL/Lr9o/1bRXv9w3lb/YtxQ/zPNTf8Gtkz/AKBP/wCVVf8AlV3/AJ9l/wanbv8NqHj/C6GE/wWXj/8DkZf/AIic/wB5m/8Aa5X/AGSO/wBri/8AgI3/A5KU/waSnf8EjaT/Gpum/0Gqpv87qKb/FJil/wSOpP8DjaP/A42h/wONoP8GkaD/C5Wg/w6XoP8Vm5//F5ye/waSnf8AhJv/AHib/wB1nP8AgZ7/CJGj/w2Sqv8EhrT/A4G9/xuNx/89ltD/NY/Z/x2B4v8vhun/WpXp/1KV5P89ktr/MpTN/yOUvv8ema7/GZ2f/w+dlP8El43/D5Sn/wSPnv8Ck4//C6N+/zq/bv9Zz2H/dNxX/23dUf8+z03/CbdM/wCfUP8AlFb/AJZe/wCiZ/8MqnH/E6l9/w+gi/8HlZn/DZSl/weNqv8Agqb/AHiZ/wBviv8Aa3//AHV9/wCKhP8Km4//CpeZ/xObnP8no53/KaOf/xKZof8GkKL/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cMiN/yG3b/8An1T/AJQ//wCfMv8AqzD/AKc4/wCaSf8AkGD/AJJ6/wyblf8cma7/JpXB/zSVzv8ei9H/A3rM/wBzxP8Adbj/AHWr/wB1nf8Ae4//AIaD/wCSe/8BnXj/DKh3/yi3dv9NxnX/atF0/13Nc/8kuHH/AJlw/wCBcP8Adm//AHZv/wB5bv8AhW3/AJZs/wCcav8AlGj/AI5n/wCXZf8Cp2T/Ibtl/3LXbf+o5nv/reCO/3O/o/9Zrbb/b67H/3Cq0v9Undf/OJPX/yeM2P9Eltv/nLXe/8XM4f/GzOT/vcLm/7e/5v/EyeX/utDm/7nT2v+szsX/iMir/1fCjP8Usm7/AJlS/wCNPP8AmC7/AKMs/wChNf8AmEb/AIxd/wCIeP8AjpP/D5Os/yeXwP8ij83/BHvQ/wBwzP8Ab8T/AHO4/wByq/8AcJ3/AHCQ/wB4hf8Ag37/AJF8/w+pe/9Ewnr/Q8N4/z3Cdv8/xHP/F7Jx/wCXb/8Afm7/AHRt/wBubf8AZ23/AGds/wBxa/8AfGr/AIJp/wCFaP8Ajmf/AJpn/w6waP9f0XD/nOV+/6fjj/+KzKP/hcK1/5TBxP99s9D/T57W/zGS1/8ji9j/PJXb/4ix3v+vxOH/q8Dl/6G55/+guOj/sMLn/w==";

function decodeCloudPanoramaBytes(): Uint8Array {
  const binary = atob(CLOUD_PANORAMA_BASE64);
  const data = new Uint8Array(CLOUD_PANORAMA_RGBA_BYTES);
  for (let index = 0; index < data.length; index += 1) data[index] = binary.charCodeAt(index);
  return data;
}

/**
 * Deterministic authored cloud-coverage panorama decoded at startup. It is a
 * coverage/shading control texture, not a photograph or color lookup: the dome
 * shader derives every chromatic cloud value from the live sky/sun uniforms.
 * The horizontal lattice wraps exactly, avoiding a horizon seam while the full
 * 360 degree period prevents nearby tiling motifs. 64x16 RGBA8 costs 4,096
 * source bytes and exactly 5,468 GPU bytes including the mip chain.
 */
export function createCloudPanoramaTexture(): THREE.DataTexture {
  const width = CLOUD_PANORAMA_WIDTH;
  const height = CLOUD_PANORAMA_HEIGHT;
  // Baked deterministic control data generated from wrapping value-noise
  // lattices (7x2, 15x5, 23x8 plus a 9x3 vertical warp). Baking the small
  // control panorama into the source keeps startup decode below the 4ms
  // stutter budget even on a cold shared VM; it is not an external image or
  // photographic/copyrighted texture. Red is coverage, green is shading
  // variation, blue is broad-cover structure, and alpha is opaque.
  const data = decodeCloudPanoramaBytes();
  const texture = new THREE.DataTexture(data, width, height, THREE.RGBAFormat);
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.colorSpace = THREE.NoColorSpace;
  texture.needsUpdate = true;
  texture.name = "cloud-panorama-generated";
  texture.userData = {
    sourceBytes: CLOUD_PANORAMA_RGBA_BYTES,
    gpuBytesWithMips: CLOUD_PANORAMA_GPU_BYTES_WITH_MIPS,
    dimensions: [width, height],
  };
  return texture;
}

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
    cloudPanorama: { value: THREE.DataTexture };
    cloudVisibility: { value: number };
  };
  private readonly sun: THREE.DirectionalLight;
  private readonly moon: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly ambient: THREE.AmbientLight;
  private readonly stars: THREE.Points;
  private readonly starsMaterial: THREE.PointsMaterial;
  private readonly fireflies: THREE.Points;
  private readonly firefliesMaterial: THREE.PointsMaterial;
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
  private readonly tmpVec = new THREE.Vector3();

  constructor(options: SkyRigOptions = {}) {
    this.group.name = "sky-rig";
    this.shadows = options.shadows ?? true;
    this.fogNear = options.fogNear ?? 120;
    this.fogFar = options.fogFar ?? 850;
    this.center = options.center ?? { x: 0, z: 0 };
    this.season = options.season ?? "autumn";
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
    const cloudPanorama = createCloudPanoramaTexture();
    this.domeUniforms = {
      topColor: { value: new THREE.Color(SKY_PRESETS.day.sky) },
      midColor: { value: new THREE.Color(SKY_PRESETS.day.mid) },
      horizonColor: { value: new THREE.Color(SKY_PRESETS.day.fog) },
      horizonSunColor: { value: new THREE.Color(SKY_PRESETS.day.horizonSun) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      glowColor: { value: new THREE.Color(0xffcf9e) },
      glowStrength: { value: 0 },
      warmth: { value: 0 },
      cloudPanorama: { value: cloudPanorama },
      cloudVisibility: { value: 0 },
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
        uniform sampler2D cloudPanorama;
        uniform float cloudVisibility;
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
          if (cloudVisibility > 0.0) {
            float azimuth = atan(d.z, d.x) * 0.15915494309189535 + 0.5;
            float cloudV = clamp((d.y - 0.02) / 0.68, 0.0, 1.0);
            vec4 cloudTexel = texture(cloudPanorama, vec2(azimuth, cloudV));
            float altitudeEnvelope = smoothstep(0.018, 0.075, d.y) * (1.0 - smoothstep(0.82, 0.96, d.y));
            float cloudAmount = smoothstep(0.16, 0.78, cloudTexel.r) * altitudeEnvelope * cloudVisibility;
            vec3 skyDerivedCloud = mix(midColor, topColor, 0.28);
            float cloudDaylight = clamp(glowStrength * 2.0833333333, 0.0, 1.0);
            skyDerivedCloud = mix(skyDerivedCloud, vec3(1.0), 0.38 * cloudDaylight * (1.0 - warmth * 0.35));
            float sunwardCloud = pow(max(lateral, 0.0), 2.0);
            skyDerivedCloud = mix(skyDerivedCloud, horizonSunColor, warmth * (0.08 + sunwardCloud * 0.18));
            skyDerivedCloud *= 0.9 + cloudTexel.g * 0.16;
            col = mix(col, skyDerivedCloud, clamp(cloudAmount, 0.0, 0.46));
          }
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
    this.disposables.push(domeGeometry, this.domeMaterial, cloudPanorama);
    this.group.add(this.dome);

    this.hemi = new THREE.HemisphereLight(0xfff3e0, 0x33402c, SKY_PRESETS.day.hemi);
    this.ambient = new THREE.AmbientLight(0xffffff, SKY_PRESETS.day.ambient);
    this.group.add(this.hemi, this.ambient);

    this.sun = new THREE.DirectionalLight(SKY_PRESETS.day.sun, SKY_PRESETS.day.sunIntensity);
    this.sun.castShadow = this.shadows;
    this.sun.shadow.autoUpdate = false;
    const initialShadowProfile = seasonalShadowProfile(this.quality, this.season);
    this.sun.shadow.mapSize.set(initialShadowProfile.mapSize, initialShadowProfile.mapSize);
    this.sun.shadow.camera.left = -initialShadowProfile.extent;
    this.sun.shadow.camera.right = initialShadowProfile.extent;
    this.sun.shadow.camera.top = initialShadowProfile.extent;
    this.sun.shadow.camera.bottom = -initialShadowProfile.extent;
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.sun.shadow.bias = SHADOW_DEPTH_BIAS;
    this.sun.shadow.normalBias = shadowNormalBias(initialShadowProfile);
    this.sun.shadow.radius = initialShadowProfile.radius;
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
    this.applyShadowProfile();
    this.applyTimeOfDay();
    this.stars.visible = profile.stars;
    this.fireflies.visible = profile.fireflies;
  }

  setSeason(season: Season): void {
    if (season === this.season) return;
    this.season = season;
    this.applyShadowProfile();
    this.applyTimeOfDay();
  }

  private applyShadowProfile(): void {
    const shadowProfile = seasonalShadowProfile(this.quality, this.season);
    this.sun.shadow.normalBias = shadowNormalBias(shadowProfile);
    this.sun.shadow.radius = shadowProfile.radius;
    const mapSize = shadowProfile.mapSize;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    const extent = shadowProfile.extent;
    const camera = this.sun.shadow.camera;
    if (camera.right !== extent) {
      camera.left = -extent;
      camera.right = extent;
      camera.top = extent;
      camera.bottom = -extent;
      camera.updateProjectionMatrix();
    }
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
    const shadowProfile = seasonalShadowProfile(this.quality, this.season);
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
    const shadowProfile = seasonalShadowProfile(this.quality, this.season);
    this.sun.castShadow = this.shadows && shadowProfile.enabled && solar.elevationDeg > 1.25;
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
    this.domeUniforms.cloudVisibility.value = QUALITY_PROFILES[this.quality].clouds ? 0.58 * (1 - s.night * 0.88) : 0;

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
