import * as THREE from "three";
import { mulberry32, valueNoise2 } from "./geo";

export type CanopyGeometryDetail = "high" | "medium";

/**
 * Shell+edge canopy triangle budgets. High detail is deliberately 120
 * triangles: +30 over the former 90-triangle card-only representation.
 * Medium remains exactly 40 triangles, matching the former medium-cost tier.
 */
export const CANOPY_TRIANGLE_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 120,
  medium: 40,
};

export const CANOPY_SHELL_TRIANGLE_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 48,
  medium: 30,
};

export const CANOPY_SHELL_VERTEX_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 26,
  medium: 17,
};

export const CANOPY_EDGE_CARD_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 36,
  medium: 5,
};

export function canopyLeafCardCount(detail: CanopyGeometryDetail): number {
  return CANOPY_EDGE_CARD_COUNTS[detail];
}

export const CANOPY_CAVITY_CARD_INTERVAL = 6;

export function canopyCardIsCavity(cardIndex: number, detail: CanopyGeometryDetail = "high"): boolean {
  if (detail === "medium") return cardIndex === 1 || cardIndex === 3;
  return cardIndex % CANOPY_CAVITY_CARD_INTERVAL === 3;
}

export interface LeafCanopyGeometryOptions {
  seed: number;
  referenceHeightMeters: number;
  referenceCrownRadiusMeters: number;
  crownBaseRatio: number;
  silhouette: "spreading" | "rounded" | "upright";
  detail: CanopyGeometryDetail;
}

interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

interface ShapeSpec {
  verticalRadius: number;
  centerYRatio: number;
  horizontalAspect: number;
  lobeAmplitude: number;
}

const SILHOUETTE_SHAPES: Record<LeafCanopyGeometryOptions["silhouette"], ShapeSpec> = {
  spreading: {
    verticalRadius: 0.32,
    centerYRatio: 0.48,
    horizontalAspect: 0.88,
    lobeAmplitude: 0.14,
  },
  rounded: {
    verticalRadius: 0.43,
    centerYRatio: 0.52,
    horizontalAspect: 0.86,
    lobeAmplitude: 0.12,
  },
  upright: {
    verticalRadius: 0.5,
    centerYRatio: 0.56,
    horizontalAspect: 0.7,
    lobeAmplitude: 0.095,
  },
};

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

function normalize3(vector: Vec3Tuple, fallback: Vec3Tuple = { x: 0, y: 1, z: 0 }): Vec3Tuple {
  const length = Math.hypot(vector.x, vector.y, vector.z);
  if (length < 0.0001) return { ...fallback };
  return { x: vector.x / length, y: vector.y / length, z: vector.z / length };
}

function cross3(a: Vec3Tuple, b: Vec3Tuple): Vec3Tuple {
  return {
    x: a.y * b.z - a.z * b.y,
    y: a.z * b.x - a.x * b.z,
    z: a.x * b.y - a.y * b.x,
  };
}

function addScaled(center: Vec3Tuple, axis: Vec3Tuple, amount: number): Vec3Tuple {
  return {
    x: center.x + axis.x * amount,
    y: center.y + axis.y * amount,
    z: center.z + axis.z * amount,
  };
}

function pushVec(target: number[], value: Vec3Tuple): void {
  target.push(value.x, value.y, value.z);
}

function seedPhase(seed: number): number {
  return (Math.abs(Math.floor(seed)) % 1000) / 1000 * Math.PI * 2;
}

function crownLobe(angle: number, heightT: number, phase: number, amplitude: number): number {
  return 1 + amplitude * (
    Math.sin(angle * 3 + phase) * 0.58 +
    Math.sin(angle * 5 - phase * 1.37) * 0.28 +
    Math.cos(angle * 2 + heightT * 4.2 + phase * 0.31) * 0.14
  );
}

interface CanopyFrame {
  crownBaseY: number;
  crownDepth: number;
  centerY: number;
  rx: number;
  rz: number;
  ry: number;
  shape: ShapeSpec;
  phase: number;
}

function makeFrame(options: LeafCanopyGeometryOptions): CanopyFrame {
  const shape = SILHOUETTE_SHAPES[options.silhouette];
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  return {
    crownBaseY,
    crownDepth,
    centerY: crownBaseY + crownDepth * shape.centerYRatio,
    rx: options.referenceCrownRadiusMeters,
    rz: options.referenceCrownRadiusMeters * shape.horizontalAspect,
    ry: crownDepth * shape.verticalRadius,
    shape,
    phase: seedPhase(options.seed),
  };
}

function crownSurfaceNormalAt(frame: CanopyFrame, point: Vec3Tuple): Vec3Tuple {
  return normalize3({
    x: point.x / Math.max(0.0001, frame.rx * frame.rx),
    y: (point.y - frame.centerY) / Math.max(0.0001, frame.ry * frame.ry) + 0.055,
    z: point.z / Math.max(0.0001, frame.rz * frame.rz),
  });
}

function shellRingPoint(
  frame: CanopyFrame,
  segment: number,
  segments: number,
  heightT: number,
  radiusT: number,
): Vec3Tuple {
  const angle = frame.phase * 0.11 + (segment / segments) * Math.PI * 2;
  const lobe = crownLobe(angle, heightT, frame.phase, frame.shape.lobeAmplitude);
  const asymmetric = 1 + Math.cos(angle - frame.phase * 0.73) * 0.045;
  const inset = 0.76;
  return {
    x: Math.cos(angle) * frame.rx * radiusT * inset * lobe * asymmetric,
    y: frame.crownBaseY + frame.crownDepth * heightT,
    z: Math.sin(angle) * frame.rz * radiusT * inset * lobe * (1 + (1 - lobe) * 0.18),
  };
}

/** Builds a genuinely two-owner broadleaf canopy: a closed, continuous,
 * low-frequency interior crown mass plus a sparse set of folded leaf-cluster
 * impostors restricted to the rim and interior cavities. The shell is opaque
 * interior mass, never a billboard; the cards carry alpha-tested raster detail
 * only where the silhouette and cavities need breakup. High detail is exactly
 * 120 triangles (+30 over the rejected 90-triangle dense-card canopy); medium
 * remains exactly 40 triangles. No camera-facing or per-frame geometry is used. */
export function buildLeafCardCanopyGeometry(options: LeafCanopyGeometryOptions): THREE.BufferGeometry {
  const detail = options.detail;
  const frame = makeFrame(options);
  const rng = mulberry32(options.seed);
  const positions: number[] = [];
  const shellIndices: number[] = [];
  const cardIndices: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const leafMeta: number[] = [];
  const leafCenters: number[] = [];
  const leafNormals: number[] = [];

  const pushVertex = (
    point: Vec3Tuple,
    normal: Vec3Tuple,
    color: readonly [number, number, number],
    uv: readonly [number, number],
    leaf: readonly [number, number, number, number],
    leafCenter: readonly [number, number, number, number],
    leafNormal: Vec3Tuple,
  ): number => {
    const vertexIndex = positions.length / 3;
    pushVec(positions, point);
    pushVec(normals, normal);
    colors.push(color[0], color[1], color[2]);
    uvs.push(uv[0], uv[1]);
    leafMeta.push(leaf[0], leaf[1], leaf[2], leaf[3]);
    leafCenters.push(leafCenter[0], leafCenter[1], leafCenter[2], leafCenter[3]);
    pushVec(leafNormals, leafNormal);
    return vertexIndex;
  };

  const pushShellVertex = (point: Vec3Tuple): number => {
    const baseNormal = crownSurfaceNormalAt(frame, point);
    // Leaf masses do not shade like a mathematically smooth ellipsoid. Keep
    // silhouette ownership unchanged but perturb the smooth shell normal with
    // continuous crown-scale noise; interpolation turns this into broad clump
    // shading rather than crystalline faceting.
    const lumpX = valueNoise2(point.x * 2.7 + point.y * 1.1 + 8.3, point.z * 2.35 - point.y * 0.7) - 0.5;
    const lumpY = valueNoise2(point.x * 2.1 - point.z * 0.9 - 2.4, point.z * 2.8 + point.y * 1.35) - 0.5;
    const lumpZ = valueNoise2(point.x * 2.45 + point.z * 1.55 + 4.9, point.y * 2.15 - point.x * 0.8) - 0.5;
    const normal = normalize3({
      x: baseNormal.x + lumpX * 0.13,
      y: baseNormal.y + lumpY * 0.08,
      z: baseNormal.z + lumpZ * 0.13,
    });
    const heightT = clamp((point.y - frame.crownBaseY) / Math.max(0.001, frame.crownDepth), 0, 1);
    const radial = clamp(Math.hypot(point.x / Math.max(0.001, frame.rx), point.z / Math.max(0.001, frame.rz)), 0, 1);
    const lowFrequency = (valueNoise2(point.x * 0.72 + point.y * 0.19, point.z * 0.68 - point.y * 0.23) - 0.5) * 0.14;
    const tone = clamp(0.58 + heightT * 0.14 + radial * 0.09 + lowFrequency, 0.48, 0.82);
    // UVs stay near the backed center of the generated cluster texture. The
    // material recognizes the x<-1.5 shell sentinel and forces alpha to one;
    // texture RGB still supplies subdued leaf-mass variation without cutting
    // the continuous interior volume into cards.
    const uv: readonly [number, number] = [
      0.5 + point.x / Math.max(0.001, frame.rx) * 0.31 + (heightT - 0.5) * 0.09,
      0.54 + point.z / Math.max(0.001, frame.rz) * 0.29 - (heightT - 0.5) * 0.13,
    ];
    return pushVertex(
      point,
      normal,
      [tone * 0.982, tone, tone * 0.948],
      uv,
      [-2.0 - valueNoise2(point.x * 5.1 + point.y * 1.7, point.z * 4.9 - point.y * 1.3) * 0.5, 0.045, radial, 0],
      [0, frame.centerY, 0, Math.max(frame.rx, frame.rz) * 0.72],
      normal,
    );
  };

  // Closed triangulated shell. High: six azimuths and three side bands = 48
  // triangles including caps. Medium: five azimuths and two side bands = 30.
  // Nonzero cap rings keep undersides rounded instead of spikes while the mesh
  // remains explicitly closed.
  const shellSegments = detail === "high" ? 6 : 5;
  const shellRings: readonly (readonly [number, number])[] = detail === "high"
    ? [[0.16, 0.2], [0.37, 0.82], [0.66, 0.86], [0.88, 0.2]]
    : [[0.18, 0.24], [0.52, 0.86], [0.86, 0.24]];
  const rings = shellRings.map(([heightT, radiusT]) => {
    const ring: Vec3Tuple[] = [];
    for (let segment = 0; segment < shellSegments; segment += 1) {
      ring.push(shellRingPoint(frame, segment, shellSegments, heightT, radiusT));
    }
    return ring;
  });
  const bottomCenter = {
    x: 0,
    y: frame.crownBaseY + frame.crownDepth * (shellRings[0]![0] - 0.018),
    z: 0,
  };
  const topCenter = {
    x: 0,
    y: frame.crownBaseY + frame.crownDepth * (shellRings[shellRings.length - 1]![0] + 0.018),
    z: 0,
  };
  const bottomCenterIndex = pushShellVertex(bottomCenter);
  const topCenterIndex = pushShellVertex(topCenter);
  const ringVertexIndexes = rings.map((ring) => ring.map((point) => pushShellVertex(point)));
  for (let segment = 0; segment < shellSegments; segment += 1) {
    const next = (segment + 1) % shellSegments;
    shellIndices.push(bottomCenterIndex, ringVertexIndexes[0]![segment]!, ringVertexIndexes[0]![next]!);
    const last = ringVertexIndexes.length - 1;
    shellIndices.push(topCenterIndex, ringVertexIndexes[last]![next]!, ringVertexIndexes[last]![segment]!);
  }
  for (let ringIndex = 0; ringIndex < ringVertexIndexes.length - 1; ringIndex += 1) {
    for (let segment = 0; segment < shellSegments; segment += 1) {
      const next = (segment + 1) % shellSegments;
      const a = ringVertexIndexes[ringIndex]![segment]!;
      const b = ringVertexIndexes[ringIndex]![next]!;
      const c = ringVertexIndexes[ringIndex + 1]![next]!;
      const d = ringVertexIndexes[ringIndex + 1]![segment]!;
      // Winding is outward, not merely visually equivalent under DoubleSide:
      // the color/depth shaders can discard interior backfaces before their
      // texture work while the closed exterior surface remains continuous.
      shellIndices.push(a, d, c, a, c, b);
    }
  }

  // Sparse exterior/interior-cavity leaf-cluster cards. These are deliberately
  // smaller than the rejected construction-paper paddles: the generated/donor
  // cluster texture repeats at roughly branchlet scale, while alphaTest/A2C
  // semantics decide their raster edge. None is camera-facing.
  const edgeCardCount = CANOPY_EDGE_CARD_COUNTS[detail];
  const lobeCount = detail === "high" ? 7 : 5;
  const cardRecords: {
    center: Vec3Tuple;
    u: Vec3Tuple;
    v: Vec3Tuple;
    halfWidth: number;
    halfHeight: number;
    foldDepth: number;
    seed: number;
    radial: number;
    heightT: number;
    warmth: number;
    rank: number;
  }[] = [];
  for (let index = 0; index < edgeCardCount; index += 1) {
    const cluster = index % lobeCount;
    const layer = Math.floor(index / lobeCount);
    const clusterNoise = rng();
    const heightNoise = rng();
    const radialNoise = rng();
    const baseAngle = (cluster / lobeCount) * Math.PI * 2 + frame.phase * 0.07 + (cluster % 2) * 0.07;
    const angle = baseAngle + (layer - 1) * 0.11 + (clusterNoise - 0.5) * 0.18;
    const cavity = canopyCardIsCavity(index, detail);
    const heightT = clamp(
      0.22 + ((index * 0.617 + heightNoise * 0.28) % 1) * 0.56 + Math.sin((cluster + 1) * 2.17 + frame.phase) * 0.025,
      0.18,
      0.84,
    );
    const radialT = cavity
      ? 0.46 + radialNoise * 0.13
      : 0.72 + radialNoise * 0.18 + (heightT < 0.28 || heightT > 0.78 ? -0.07 : 0);
    const y = frame.crownBaseY + frame.crownDepth * heightT;
    const verticalNormalized = clamp((y - frame.centerY) / Math.max(0.001, frame.ry), -0.95, 0.95);
    const envelope = Math.sqrt(Math.max(0.1, 1 - verticalNormalized * verticalNormalized));
    const lobe = crownLobe(angle, heightT, frame.phase, frame.shape.lobeAmplitude);
    const lateral = envelope * radialT * lobe * (1 + Math.cos(angle - frame.phase * 0.73) * 0.055);
    const center = {
      x: Math.cos(angle) * frame.rx * lateral,
      y,
      z: Math.sin(angle) * frame.rz * lateral,
    };
    const crownNormal = crownSurfaceNormalAt(frame, center);
    const tangent = normalize3({ x: -Math.sin(angle), y: 0, z: Math.cos(angle) }, { x: 1, y: 0, z: 0 });
    const up: Vec3Tuple = { x: 0, y: 1, z: 0 };
    const randomTilt = (rng() - 0.5) * (cavity ? 0.52 : 0.34);
    const u = normalize3({
      x: tangent.x * Math.cos(randomTilt) + crownNormal.x * Math.sin(randomTilt) * 0.32,
      y: (rng() - 0.5) * 0.22,
      z: tangent.z * Math.cos(randomTilt) + crownNormal.z * Math.sin(randomTilt) * 0.32,
    }, tangent);
    const rawV = normalize3({
      x: crownNormal.x * 0.24 + (rng() - 0.5) * 0.16,
      y: up.y,
      z: crownNormal.z * 0.24 + (rng() - 0.5) * 0.16,
    }, up);
    const dot = rawV.x * u.x + rawV.y * u.y + rawV.z * u.z;
    const v = normalize3({ x: rawV.x - u.x * dot, y: rawV.y - u.y * dot, z: rawV.z - u.z * dot }, up);
    const width = options.referenceCrownRadiusMeters * (0.42 + rng() * 0.1) * (detail === "medium" ? 0.86 : 1) * 0.976;
    const height = width * (0.62 + rng() * 0.12);
    const seed = rng();
    cardRecords.push({
      center,
      u,
      v,
      halfWidth: width * 0.5,
      halfHeight: height * 0.5,
      foldDepth: width * (0.12 + rng() * 0.08) * (seed < 0.5 ? -1 : 1),
      seed,
      radial: clamp(Math.hypot(center.x / Math.max(0.001, frame.rx), center.z / Math.max(0.001, frame.rz)), 0, 1),
      heightT,
      warmth: clamp(Math.sin((cluster + 1) * 1.73 + frame.phase * 0.83) * 0.04 + (seed - 0.5) * 0.018, -0.06, 0.06),
      rank: 0,
    });
  }

  // Stable distance tier: rim cards are interleaved across azimuth/height and
  // positive-ranked, while the negative shell sentinel is never thinned. At
  // distance the shell persists as continuous mass and card detail disappears
  // instead of multiplying across the whole Lawn.
  cardRecords.forEach((card, index) => {
    card.rank = edgeCardCount <= 1 ? 0 : index / (edgeCardCount - 1);
  });

  for (const card of cardRecords) {
    // Tangent×up points into the crown for the surrounding card ring. Use the
    // opposite winding so each exterior cluster's front face points outward;
    // hardware front-face culling can then remove the closed shell's far side
    // instead of paying a shader discard for every interior shell fragment.
    const foldNormal = normalize3(cross3(card.v, card.u), crownSurfaceNormalAt(frame, card.center));
    const cornerPoint = (uSign: number, vSign: number) => addScaled(
      addScaled(addScaled(card.center, card.u, uSign * card.halfWidth), card.v, vSign * card.halfHeight),
      foldNormal,
      uSign * vSign * card.foldDepth,
    );
    const corners = [
      { point: cornerPoint(-1, -1), u: 0, v: 0 },
      { point: cornerPoint(1, -1), u: 1, v: 0 },
      { point: cornerPoint(1, 1), u: 1, v: 1 },
      { point: cornerPoint(-1, 1), u: 0, v: 1 },
    ];
    const cardTone = clamp(0.67 + card.heightT * 0.15 + card.radial * 0.08 + (card.seed - 0.5) * 0.13, 0.54, 0.94);
    const cardVertexBase = positions.length / 3;
    for (const corner of corners) {
      const crownMottle = (valueNoise2(
        corner.point.x * 1.9 + corner.point.y * 0.48,
        corner.point.z * 1.75 - corner.point.y * 0.35,
      ) - 0.5) * 0.085;
      const vertexTone = clamp(cardTone + crownMottle + (corner.v - 0.45) * 0.065, 0.48, 1);
      pushVertex(
        corner.point,
        crownSurfaceNormalAt(frame, corner.point),
        [
          clamp(vertexTone * (0.97 + card.warmth * 0.32), 0.45, 1),
          clamp(vertexTone * (0.985 + card.warmth), 0.45, 1),
          clamp(vertexTone * (0.945 - card.warmth * 0.5), 0.45, 1),
        ],
        [corner.u, corner.v],
        [Math.max(0.02, card.seed), clamp(0.38 + card.radial * 0.34 + card.seed * 0.16, 0, 1), card.radial, card.rank],
        [
          card.center.x,
          card.center.y,
          card.center.z,
          Math.hypot(card.halfWidth, card.halfHeight, card.foldDepth),
        ],
        foldNormal,
      );
    }
    cardIndices.push(cardVertexBase, cardVertexBase + 2, cardVertexBase + 1, cardVertexBase, cardVertexBase + 3, cardVertexBase + 2);
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aLeaf", new THREE.Float32BufferAttribute(leafMeta, 4));
  geometry.setAttribute("aLeafCenter", new THREE.Float32BufferAttribute(leafCenters, 4));
  geometry.setAttribute("aLeafNormal", new THREE.Float32BufferAttribute(leafNormals, 3));
  // Draw exterior alpha-tested cards before the recessed shell. Both are
  // depth-writing opaque raster ownership, so this does not change the closest
  // surface; it lets hardware depth-cull shell fragments already covered by
  // near-side leaf clusters instead of shading the shell first and overwriting
  // it. Cavity holes still discard correctly and reveal the shell behind.
  geometry.setIndex([...cardIndices, ...shellIndices]);

  // Preserve the established canonical-envelope contract: the outermost
  // horizontal vertex normalizes to referenceCrownRadiusMeters, vertical leaf
  // extent normalizes to the full crown depth, and measured instance matrices
  // continue to own real-world dimensions. The interior shell remains recessed;
  // only sparse alpha cards reach the measured rim.
  geometry.computeBoundingBox();
  const horizontalBox = geometry.boundingBox!;
  const horizontalRadius = Math.max(-horizontalBox.min.x, horizontalBox.max.x, -horizontalBox.min.z, horizontalBox.max.z);
  const horizontalScale = horizontalRadius > 0.001 ? options.referenceCrownRadiusMeters / horizontalRadius : 1;
  const horizontalZScale = horizontalScale * SILHOUETTE_SHAPES[options.silhouette].horizontalAspect;
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  const center = geometry.getAttribute("aLeafCenter") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    position.setX(i, position.getX(i) * horizontalScale);
    position.setZ(i, position.getZ(i) * horizontalZScale);
    center.setX(i, center.getX(i) * horizontalScale);
    center.setZ(i, center.getZ(i) * horizontalZScale);
    center.setW(i, center.getW(i) * Math.max(horizontalScale, horizontalZScale));
  }
  position.needsUpdate = true;
  center.needsUpdate = true;

  geometry.computeBoundingBox();
  const verticalBox = geometry.boundingBox!;
  const minY = verticalBox.min.y;
  const maxY = verticalBox.max.y;
  const verticalScale = frame.crownDepth / Math.max(0.001, maxY - minY);
  for (let i = 0; i < position.count; i += 1) {
    position.setY(i, frame.crownBaseY + (position.getY(i) - minY) * verticalScale);
    center.setY(i, frame.crownBaseY + (center.getY(i) - minY) * verticalScale);
  }
  position.needsUpdate = true;
  center.needsUpdate = true;

  const normal = geometry.getAttribute("normal") as THREE.BufferAttribute;
  for (let i = 0; i < normal.count; i += 1) {
    const adjusted = normalize3({
      x: normal.getX(i) / Math.max(0.0001, horizontalScale),
      y: normal.getY(i) / Math.max(0.0001, verticalScale),
      z: normal.getZ(i) / Math.max(0.0001, horizontalZScale),
    });
    normal.setXYZ(i, adjusted.x, adjusted.y, adjusted.z);
  }
  normal.needsUpdate = true;
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
