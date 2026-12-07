import * as THREE from "three";
import { mulberry32, valueNoise2 } from "./geo";

export const LEAF_CLUSTER_TEXTURE_SIZE = 128;

interface LeafShape {
  x: number;
  y: number;
  angle: number;
  length: number;
  width: number;
  tone: number;
  vein: number;
  opacity: number;
}

function smoothstep(edge0: number, edge1: number, value: number): number {
  const t = Math.max(0, Math.min(1, (value - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function leafShapes(seed: number): LeafShape[] {
  const rng = mulberry32(seed);
  const shapes: LeafShape[] = [];
  const branchlets = 10;
  for (let branchlet = 0; branchlet < branchlets; branchlet += 1) {
    const branchAngle = (branchlet / branchlets) * Math.PI * 2 + (rng() - 0.5) * 0.32;
    const centerRadius = 0.22 + rng() * 0.14;
    const centerX = 0.5 + Math.cos(branchAngle) * centerRadius;
    const centerY = 0.53 + Math.sin(branchAngle) * centerRadius * 0.86;
    const leaves = 5 + Math.floor(rng() * 2);
    for (let leaf = 0; leaf < leaves; leaf += 1) {
      const leafT = leaves === 1 ? 0 : leaf / (leaves - 1) - 0.5;
      const along = leafT * (0.28 + rng() * 0.045);
      const side = leaf % 2 === 0 ? -1 : 1;
      const lateral = side * (0.034 + rng() * 0.028);
      const lateralAngle = branchAngle + Math.PI / 2;
      shapes.push({
        x: centerX + Math.cos(branchAngle) * along + Math.cos(lateralAngle) * lateral,
        y: centerY + Math.sin(branchAngle) * along * 0.82 + Math.sin(lateralAngle) * lateral * 0.82,
        angle: branchAngle + side * (0.58 + rng() * 0.24) + (rng() - 0.5) * 0.3,
        length: 0.15 + rng() * 0.045,
        width: 0.078 + rng() * 0.024,
        tone: 0.42 + rng() * 0.5,
        vein: rng(),
        opacity: 1,
      });
    }
  }
  for (let inner = 0; inner < 24; inner += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = Math.sqrt(rng()) * 0.31;
    shapes.push({
      x: 0.5 + Math.cos(angle) * radius,
      y: 0.53 + Math.sin(angle) * radius * 0.88,
      angle: rng() * Math.PI * 2,
      length: 0.14 + rng() * 0.045,
      width: 0.072 + rng() * 0.024,
      tone: 0.46 + rng() * 0.46,
      vein: rng(),
      opacity: 1,
    });
  }
  // Broad backing pads are deliberately broken into overlapping leaf-scale
  // clumps. They are mostly opaque like real foliage; broad translucent haze
  // would alpha-to-coverage dither into close-range confetti instead of
  // reading as woody leaf mass.
  for (let pad = 0; pad < 64; pad += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = Math.sqrt(rng()) * 0.32;
    shapes.push({
      x: 0.5 + Math.cos(angle) * radius,
      y: 0.53 + Math.sin(angle) * radius * 0.86,
      angle: rng() * Math.PI * 2,
      length: 0.135 + rng() * 0.065,
      width: 0.072 + rng() * 0.042,
      tone: 0.38 + rng() * 0.5,
      vein: rng(),
      opacity: 0.86 + rng() * 0.14,
    });
  }
  return shapes;
}

function canopyGapShapes(seed: number): LeafShape[] {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const gaps: LeafShape[] = [];
  for (let gap = 0; gap < 18; gap += 1) {
    const angle = rng() * Math.PI * 2;
    const radius = Math.sqrt(rng()) * 0.27;
    gaps.push({
      x: 0.5 + Math.cos(angle) * radius,
      y: 0.53 + Math.sin(angle) * radius * 0.84,
      angle: rng() * Math.PI * 2,
      length: 0.055 + rng() * 0.055,
      width: 0.022 + rng() * 0.024,
      tone: 0,
      vein: 0,
      opacity: 1,
    });
  }
  return gaps;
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
  const coverage = (1 - smoothstep(0.72, 1, ellipse)) * shape.opacity;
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
  const gaps = canopyGapShapes(seed);
  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      const x = (px + 0.5) / size;
      const y = (py + 0.5) / size;
      const nx = (x - 0.5) / 0.49;
      const ny = (y - 0.53) / 0.438;
      const radial = Math.hypot(nx, ny);
      const angle = Math.atan2(ny, nx);
      const boundary = 0.945 + Math.sin(angle * 3.0 + 0.7) * 0.075 + Math.sin(angle * 5.0 - 1.1) * 0.055;
      const backingCoverage = 1 - smoothstep(boundary - 0.13, boundary, radial);
      const backingNoise = valueNoise2(x * 7.3 + 11.1, y * 7.9 - 4.7);
      // The backing is patchy structural mass, not translucent haze. Low
      // values fall below the material alpha cutoff instead of producing a
      // screen-door dither, while noise-selected portions rise high enough to
      // fuse neighboring leaf shapes into branch-scale clumps.
      const backingMass = smoothstep(0.3, 0.64, backingNoise);
      const backingStrength = backingMass * 0.82;
      let alpha = Math.max(stemCoverage(x, y) * 0.18, backingCoverage * backingStrength);
      let tone = 0.43 + backingNoise * 0.28;
      let vein = 0;
      let bestCoverage = 0;
      for (const shape of shapes) {
        const sample = shapeCoverage(shape, x, y);
        if (sample.coverage <= 0) continue;
        alpha = 1 - (1 - alpha) * (1 - sample.coverage);
        if (sample.coverage > bestCoverage) {
          bestCoverage = sample.coverage;
          tone = shape.tone * (0.76 + sample.coverage * 0.24);
          vein = sample.vein * (0.45 + shape.vein * 0.35);
        }
      }
      let gapCoverage = 0;
      for (const gap of gaps) {
        const sample = shapeCoverage(gap, x, y).coverage;
        gapCoverage = 1 - (1 - gapCoverage) * (1 - sample);
      }
      // Gaps read as leaf-scale separation near the edge, not as large sky
      // holes through the middle of the card. Keeping the center backed is
      // what lets overlapping cards fuse into one measured crown volume while
      // the scalloped rim still reads as low-poly foliage rather than a solid
      // ellipse.
      const radialGapWeight = 0.18 + smoothstep(0.35, 0.9, radial) * 0.38;
      alpha *= 1 - gapCoverage * radialGapWeight;
      const index = (py * size + px) * 4;
      const luminance = Math.max(0, Math.min(1, 0.58 + tone * 0.42 + vein * 0.09));
      data[index] = Math.round(214 * luminance);
      data[index + 1] = Math.round(232 * luminance);
      data[index + 2] = Math.round(204 * luminance);
      data[index + 3] = Math.round(Math.max(0, Math.min(1, alpha)) * 255);
    }
  }
  const texture = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
  texture.name = "procedural-leaf-cluster";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}
