import * as THREE from "three";
import { mulberry32 } from "./geo";

export const LEAF_CLUSTER_TEXTURE_SIZE = 64;

interface LeafShape {
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  tone: number;
  vein: number;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function leafShapes(seed: number): LeafShape[] {
  const rng = mulberry32(seed);
  const shapes: LeafShape[] = [];
  const branches = 7;
  for (let branch = 0; branch < branches; branch += 1) {
    const branchT = branch / (branches - 1);
    const centerY = 0.19 + branchT * 0.55;
    const spread = 0.2 + branchT * 0.15;
    for (const side of [-1, 1]) {
      const angle = side * (0.64 + branchT * 0.24) + (rng() - 0.5) * 0.22;
      const reach = spread * (0.72 + rng() * 0.34);
      shapes.push({
        x: 0.5 + Math.sin(angle) * reach,
        y: centerY + Math.cos(angle) * reach * 0.34,
        angle: -angle + (rng() - 0.5) * 0.28,
        length: 0.205 + rng() * 0.065,
        width: 0.112 + rng() * 0.038,
        tone: 0.42 + rng() * 0.5,
        vein: rng(),
      });
    }
  }
  for (let terminal = 0; terminal < 5; terminal += 1) {
    const angle = (terminal / 5) * Math.PI * 2 + 0.35;
    const radius = terminal === 0 ? 0 : 0.055 + rng() * 0.07;
    shapes.push({
      x: 0.5 + Math.cos(angle) * radius,
      y: 0.73 + Math.sin(angle) * radius * 0.7,
      angle: angle - Math.PI / 2 + (rng() - 0.5) * 0.3,
      length: 0.215 + rng() * 0.06,
      width: 0.11 + rng() * 0.032,
      tone: 0.58 + rng() * 0.38,
      vein: rng(),
    });
  }
  for (let inner = 0; inner < 34; inner += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = Math.sqrt(rng()) * 0.34;
    shapes.push({
      x: 0.5 + Math.cos(angle) * radius * 0.9,
      y: 0.53 + Math.sin(angle) * radius * 0.88,
      angle: rng() * Math.PI * 2,
      length: 0.2 + rng() * 0.065,
      width: 0.115 + rng() * 0.04,
      tone: 0.46 + rng() * 0.46,
      vein: rng(),
    });
  }
  for (let skirt = 0; skirt < 6; skirt += 1) {
    const skirtT = skirt / 5;
    shapes.push({
      x: 0.36 + skirtT * 0.28 + (rng() - 0.5) * 0.035,
      y: 0.17 + rng() * 0.055,
      angle: (skirtT - 0.5) * 1.1 + (rng() - 0.5) * 0.36,
      length: 0.19 + rng() * 0.055,
      width: 0.112 + rng() * 0.034,
      tone: 0.48 + rng() * 0.36,
      vein: rng(),
    });
  }
  return shapes;
}

function shapeCoverage(shape: LeafShape, x: number, y: number): { coverage: number; vein: number } {
  const dx = x - shape.x;
  const dy = y - shape.y;
  const ca = Math.cos(shape.angle);
  const sa = Math.sin(shape.angle);
  const lx = dx * ca - dy * sa;
  const ly = dx * sa + dy * ca;
  const halfLength = shape.length * 0.5;
  const halfWidth = shape.width * 0.5;
  const taperedWidth = halfWidth * 1.08 * (0.7 + 0.3 * Math.max(0, 1 - Math.abs(lx) / Math.max(halfLength, 0.0001)));
  const ellipse = (lx / halfLength) ** 2 + (ly / Math.max(0.0001, taperedWidth)) ** 2;
  const coverage = 1 - smoothstep(0.72, 1, ellipse);
  const vein = coverage * (1 - smoothstep(0.018, 0.055, Math.abs(ly))) * smoothstep(-halfLength * 0.82, -halfLength * 0.2, lx);
  return { coverage, vein };
}

function stemCoverage(x: number, y: number): number {
  if (y < 0.06 || y > 0.82) return 0;
  const center = 0.5 + Math.sin(y * 9.2) * 0.018;
  const width = 0.009 + (0.82 - y) * 0.009;
  return 1 - smoothstep(width * 0.55, width, Math.abs(x - center));
}

/** Procedural clustered-leaf alpha texture. The data texture avoids browser-only
 * canvas creation so geometry/material tests can inspect exactly the same asset
 * that the renderer uploads. */
export function createLeafClusterTexture(seed = 0x5eed1eaf): THREE.DataTexture {
  const size = LEAF_CLUSTER_TEXTURE_SIZE;
  const data = new Uint8Array(size * size * 4);
  const shapes = leafShapes(seed);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const x = (px + 0.5) / size;
      const y = (py + 0.5) / size;
      let alpha = stemCoverage(x, y) * 0.16;
      let tone = 0.34;
      let vein = 0;
      for (const shape of shapes) {
        const sample = shapeCoverage(shape, x, y);
        if (sample.coverage <= 0) continue;
        alpha = 1 - (1 - alpha) * (1 - sample.coverage);
        tone = Math.max(tone, shape.tone * sample.coverage);
        vein = Math.max(vein, sample.vein * (0.45 + shape.vein * 0.35));
      }
      const index = (py * size + px) * 4;
      const luminance = Math.max(0, Math.min(1, 0.72 + tone * 0.28 + vein * 0.12));
      data[index] = Math.round(214 * luminance);
      data[index + 1] = Math.round(232 * luminance);
      data[index + 2] = Math.round(190 * luminance);
      data[index + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = "procedural-leaf-cluster";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.ClampToEdgeWrapping;
  texture.wrapT = THREE.ClampToEdgeWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
