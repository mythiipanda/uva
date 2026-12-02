import * as THREE from "three";
import type { QualityLevel, Season } from "@/types/game";
import { SKY_PRESETS, type SkyPresetName } from "../materials/palette";
import { mulberry32 } from "./geo";

export interface SkyRigOptions {
  scene?: THREE.Scene;
  shadows?: boolean;
  fogNear?: number;
  fogFar?: number;
  center?: { x: number; z: number };
}

interface SkySample {
  sky: THREE.Color;
  fog: THREE.Color;
  sunColor: THREE.Color;
  sunIntensity: number;
  hemi: number;
  ambient: number;
  night: number;
}

const PRESET_ORDER: { name: SkyPresetName; start: number; end: number }[] = [
  { name: "night", start: 0, end: 5 },
  { name: "dawn", start: 5, end: 8 },
  { name: "day", start: 8, end: 17 },
  { name: "sunset", start: 17, end: 20 },
  { name: "night", start: 20, end: 24 },
];

const SEASON_SUN_TILT: Record<Season, number> = {
  spring: 0.85,
  summer: 1.0,
  autumn: 0.8,
  winter: 0.62,
};

export class SkyRig {
  readonly group = new THREE.Group();
  private readonly dome: THREE.Mesh;
  private readonly domeMaterial: THREE.ShaderMaterial;
  private readonly domeUniforms: {
    topColor: { value: THREE.Color };
    horizonColor: { value: THREE.Color };
    sunDir: { value: THREE.Vector3 };
    glowColor: { value: THREE.Color };
    glowStrength: { value: number };
  };
  private readonly sun: THREE.DirectionalLight;
  private readonly moon: THREE.DirectionalLight;
  private readonly hemi: THREE.HemisphereLight;
  private readonly ambient: THREE.AmbientLight;
  private readonly clouds: THREE.InstancedMesh;
  private readonly cloudUniforms: {
    lightColor: { value: THREE.Color };
    shadeColor: { value: THREE.Color };
    opacity: { value: number };
  };
  private readonly stars: THREE.Points;
  private readonly starsMaterial: THREE.PointsMaterial;
  private readonly fireflies: THREE.Points;
  private readonly firefliesMaterial: THREE.PointsMaterial;
  private readonly cloudSeeds: { x: number; y: number; z: number; s: number; speed: number }[] = [];
  private readonly disposables: { dispose(): void }[] = [];
  private readonly boundScene: THREE.Scene | null;
  private readonly previousFog: THREE.Fog | THREE.FogExp2 | null = null;
  private readonly fogNear: number;
  private readonly fogFar: number;
  private readonly center: { x: number; z: number };
  private fog: THREE.Fog | null = null;
  private timeHours = 15;
  private quality: QualityLevel = "high";
  private season: Season = "autumn";
  private shadows: boolean;
  private readonly sample: SkySample = {
    sky: new THREE.Color(),
    fog: new THREE.Color(),
    sunColor: new THREE.Color(),
    sunIntensity: 0,
    hemi: 0,
    ambient: 0,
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
    this.boundScene = options.scene ?? null;

    if (this.boundScene) {
      this.previousFog = this.boundScene.fog;
      this.fog = new THREE.Fog(SKY_PRESETS.day.fog, this.fogNear, this.fogFar);
      this.boundScene.fog = this.fog;
    }

    const domeGeometry = new THREE.SphereGeometry(760, 24, 12);
    this.domeUniforms = {
      topColor: { value: new THREE.Color(SKY_PRESETS.day.sky) },
      horizonColor: { value: new THREE.Color(SKY_PRESETS.day.fog) },
      sunDir: { value: new THREE.Vector3(0, 1, 0) },
      glowColor: { value: new THREE.Color(0xffcf9e) },
      glowStrength: { value: 0 },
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
        uniform vec3 horizonColor;
        uniform vec3 sunDir;
        uniform vec3 glowColor;
        uniform float glowStrength;
        varying vec3 vDir;
        void main() {
          float h = clamp(vDir.y, -0.06, 1.0);
          float blend = clamp(1.0 - h * 2.35, 0.0, 1.0);
          blend = blend * blend * (3.0 - 2.0 * blend);
          vec3 zenith = topColor * vec3(0.9, 0.95, 1.07);
          vec3 col = mix(zenith, horizonColor, blend);
          float sunAmount = max(dot(vDir, sunDir), 0.0);
          float halo = pow(sunAmount, 18.0) * 0.24 + pow(sunAmount, 140.0) * 0.9 + pow(sunAmount, 900.0) * 1.8;
          vec2 xz = vDir.xz;
          vec2 sunXz = sunDir.xz;
          float lateral = dot(xz / max(length(xz), 0.001), sunXz / max(length(sunXz), 0.001));
          float lowSun = pow(max(lateral, 0.0), 2.6) * pow(1.0 - clamp(abs(vDir.y) * 3.2, 0.0, 1.0), 2.0);
          col += glowColor * (halo + lowSun * 0.32) * glowStrength;
          col += horizonColor * pow(1.0 - clamp(abs(vDir.y) * 4.0, 0.0, 1.0), 2.0) * 0.08;
          gl_FragColor = vec4(col, 1.0);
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
    this.sun.shadow.camera.left = -260;
    this.sun.shadow.camera.right = 260;
    this.sun.shadow.camera.top = 260;
    this.sun.shadow.camera.bottom = -260;
    this.sun.shadow.camera.near = 10;
    this.sun.shadow.camera.far = 900;
    this.sun.shadow.bias = -0.0006;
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
      opacity: { value: 0.72 },
    };
    const cloudMaterial = new THREE.ShaderMaterial({
      uniforms: this.cloudUniforms,
      transparent: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying float vSeed;
        void main() {
          vUv = uv;
          vec4 center = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
          vec2 cloudScale = vec2(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz));
          center.xy += position.xy * cloudScale;
          vSeed = fract(instanceMatrix[3].x * 0.173 + instanceMatrix[3].z * 0.311);
          gl_Position = projectionMatrix * center;
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 lightColor;
        uniform vec3 shadeColor;
        uniform float opacity;
        varying vec2 vUv;
        varying float vSeed;
        float puff(vec2 uv, vec2 center, vec2 radius) {
          vec2 q = (uv - center) / radius;
          return 1.0 - smoothstep(0.62, 1.0, dot(q, q));
        }
        void main() {
          float wobble = (vSeed - 0.5) * 0.08;
          float a = puff(vUv, vec2(0.28 + wobble, 0.46), vec2(0.26, 0.28));
          a = max(a, puff(vUv, vec2(0.48, 0.56 - wobble), vec2(0.31, 0.34)));
          a = max(a, puff(vUv, vec2(0.68 - wobble, 0.45), vec2(0.27, 0.27)));
          a = max(a, puff(vUv, vec2(0.52 + wobble, 0.36), vec2(0.42, 0.2)) * 0.86);
          float edge = smoothstep(0.0, 0.1, vUv.x) * (1.0 - smoothstep(0.9, 1.0, vUv.x)) * smoothstep(0.0, 0.12, vUv.y) * (1.0 - smoothstep(0.86, 1.0, vUv.y));
          float alpha = clamp(a * edge, 0.0, 1.0) * opacity;
          if (alpha < 0.012) discard;
          vec3 col = mix(shadeColor, lightColor, clamp(vUv.y * 1.18 - 0.04 + a * 0.18, 0.0, 1.0));
          gl_FragColor = vec4(col, alpha);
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
    return this.sample.night;
  }

  setQuality(quality: QualityLevel): void {
    if (quality === this.quality) return;
    this.quality = quality;
    const mapSize = quality === "high" ? 2048 : 1024;
    if (this.sun.shadow.mapSize.x !== mapSize) {
      this.sun.shadow.mapSize.set(mapSize, mapSize);
      this.sun.shadow.map?.dispose();
      this.sun.shadow.map = null;
    }
    this.applyTimeOfDay();
    this.clouds.visible = quality !== "low";
    this.stars.visible = quality !== "low";
    this.fireflies.visible = quality === "high";
  }

  setSeason(season: Season): void {
    if (season === this.season) return;
    this.season = season;
    this.applyTimeOfDay();
  }

  /** Mark the baked sun shadow map for re-rendering on the next frame. */
  refreshShadows(): void {
    this.sun.shadow.needsUpdate = true;
  }

  update(elapsedSeconds: number): void {
    this.updateClouds(elapsedSeconds);
    const flicker = 0.6 + 0.4 * Math.sin(elapsedSeconds * 5.3) * Math.sin(elapsedSeconds * 1.7);
    const fireflySeason = this.season === "summer" || this.season === "spring" ? 1 : 0;
    this.firefliesMaterial.opacity = this.sample.night * fireflySeason * 0.85 * flicker;
    this.starsMaterial.opacity = this.sample.night;
    this.stars.visible = this.quality !== "low" && this.sample.night > 0.02;
    this.fireflies.visible = this.quality === "high" && this.firefliesMaterial.opacity > 0.03;
  }

  dispose(): void {
    if (this.boundScene) {
      this.boundScene.fog = this.previousFog;
      this.fog = null;
    }
    for (const item of this.disposables) item.dispose();
  }

  private applyTimeOfDay(): void {
    const h = this.timeHours;
    const { presetA, presetB, t } = this.lerpPresets(h);
    const a = SKY_PRESETS[presetA];
    const b = SKY_PRESETS[presetB];
    const s = this.sample;
    s.sky.setHex(a.sky).lerp(this.tmpColorA.setHex(b.sky), t);
    s.fog.setHex(a.fog).lerp(this.tmpColorA.setHex(b.fog), t);
    s.sunColor.setHex(a.sun).lerp(this.tmpColorA.setHex(b.sun), t);
    s.sunIntensity = a.sunIntensity + (b.sunIntensity - a.sunIntensity) * t;
    s.hemi = a.hemi + (b.hemi - a.hemi) * t;
    s.ambient = a.ambient + (b.ambient - a.ambient) * t;

    const daylight = smoothstep(clamp01(Math.sin(((h - 6) / 12) * Math.PI)));
    s.night = 1 - daylight;

    const tilt = SEASON_SUN_TILT[this.season];
    const sunAngle = ((h - 6) / 12) * Math.PI;
    const elevation = Math.sin(sunAngle) * tilt;
    const azimuth = Math.PI * 0.85 - sunAngle * 0.35;
    const dist = 420;
    this.sun.position.set(
      this.center.x + Math.cos(azimuth) * Math.cos(elevation) * dist,
      Math.max(6, Math.sin(elevation) * dist),
      this.center.z + Math.sin(azimuth) * Math.cos(elevation) * dist,
    );
    this.sun.intensity = s.sunIntensity * (0.15 + daylight * 0.85);
    this.sun.color.copy(s.sunColor);
    this.sun.visible = daylight > 0.02;
    this.sun.castShadow = this.shadows && this.quality !== "low" && daylight > 0.02;
    this.sun.shadow.needsUpdate = true;

    const moonAngle = sunAngle + Math.PI;
    const moonElevation = Math.max(0.12, Math.sin(moonAngle) * 0.8);
    this.moon.position.set(
      this.center.x - Math.cos(azimuth) * dist * 0.6,
      moonElevation * dist * 0.6,
      this.center.z - Math.sin(azimuth) * dist * 0.6,
    );
    this.moon.intensity = s.night * 0.45;
    this.moon.visible = this.moon.intensity > 0.005;

    this.hemi.intensity = s.hemi;
    this.ambient.intensity = s.ambient;
    this.hemi.color.copy(s.sky).lerp(this.tmpColorA.setHex(0xfff4e4), 0.42);
    this.hemi.groundColor.setHex(0x55613f).lerp(s.fog, 0.24).multiplyScalar(0.5 + daylight * 0.5);
    this.ambient.color.copy(s.sunColor).lerp(this.tmpColorA.setHex(0xffffff), 0.68);

    // Gradient dome: zenith takes the preset sky color, the horizon eases
    // toward the fog color so the ground plane dissolves into haze.
    this.domeUniforms.topColor.value.copy(s.sky);
    this.domeUniforms.horizonColor.value.copy(s.fog);
    this.tmpVec.copy(this.sun.position).sub(this.dome.position);
    if (this.tmpVec.lengthSq() < 1) this.tmpVec.set(0, 1, 0);
    this.domeUniforms.sunDir.value.copy(this.tmpVec.normalize());
    this.domeUniforms.glowColor.value.copy(s.sunColor).lerp(this.tmpColorA.setHex(0xfff4e0), 0.4);
    this.domeUniforms.glowStrength.value = daylight * 0.55;
    this.cloudUniforms.lightColor.value.setHex(0xfff8ee).lerp(s.sunColor, 0.24).multiplyScalar(0.52 + daylight * 0.48);
    this.cloudUniforms.shadeColor.value.copy(s.sky).lerp(s.fog, 0.54).multiplyScalar(0.48 + daylight * 0.52);
    this.cloudUniforms.opacity.value = 0.72 * (1 - s.night * 0.55);
    if (this.boundScene) {
      this.backgroundColor.copy(s.sky);
      this.boundScene.background = this.backgroundColor;
    }
    if (this.fog) {
      this.fog.color.copy(s.fog);
      this.fog.near = this.fogNear * (1 - s.night * 0.4);
      this.fog.far = this.fogFar * (1 - s.night * 0.45);
    }
  }

  private lerpPresets(h: number): { presetA: SkyPresetName; presetB: SkyPresetName; t: number } {
    for (const seg of PRESET_ORDER) {
      if (h >= seg.start && h < seg.end) {
        const t = (h - seg.start) / (seg.end - seg.start);
        const next = seg.name === "dawn" ? "day" : seg.name === "day" ? "sunset" : seg.name === "sunset" ? "night" : "dawn";
        const blendIn = smoothstep(clamp01((t - 0.65) / 0.35));
        return { presetA: seg.name, presetB: next, t: blendIn };
      }
    }
    return { presetA: "night", presetB: "dawn", t: 0 };
  }

  private updateClouds(elapsed: number): void {
    const wrap = 900;
    for (let i = 0; i < this.cloudSeeds.length; i += 1) {
      const c = this.cloudSeeds[i]!;
      const x = this.center.x + ((((c.x + elapsed * c.speed) % (wrap * 2)) + wrap * 2) % (wrap * 2)) - wrap;
      this.tmpVec.set(x, c.y, this.center.z + c.z);
      this.tmpQuat.identity();
      this.tmpScale.set(c.s, c.s, c.s);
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
