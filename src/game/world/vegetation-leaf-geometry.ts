import * as THREE from "three";
import { mulberry32 } from "./geo";

export type CanopyGeometryDetail = "high" | "medium";

export const CANOPY_CARD_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 32,
  medium: 20,
};

export const CANOPY_CORE_TRIANGLE_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 16,
  medium: 8,
};

export interface LeafCanopyGeometryOptions {
  seed: number;
  referenceHeightMeters: number;
  referenceCrownRadiusMeters: number;
  crownBaseRatio: number;
  silhouette: "spreading" | "rounded" | "upright";
  cardCount: number;
  coreLobes: 1 | 2;
}

interface Vec3Tuple {
  x: number;
  y: number;
  z: number;
}

interface CardSpec {
  center: Vec3Tuple;
  crownNormal: Vec3Tuple;
  u: Vec3Tuple;
  v: Vec3Tuple;
  halfWidth: number;
  halfHeight: number;
  seed: number;
  flutter: number;
  radial: number;
  importance: number;
}

const SILHOUETTE_SHAPES = {
  spreading: { verticalRadius: 0.34, centerYRatio: 0.49, horizontalAspect: 0.78, cardWidthRatio: 0.48, verticalCardAlignment: 0.7, coreLowerSag: 0.28 },
  rounded: { verticalRadius: 0.43, centerYRatio: 0.52, horizontalAspect: 0.82, cardWidthRatio: 0.49, verticalCardAlignment: 0.58, coreLowerSag: 0.2 },
  upright: { verticalRadius: 0.5, centerYRatio: 0.55, horizontalAspect: 0.68, cardWidthRatio: 0.52, verticalCardAlignment: 0.82, coreLowerSag: 0.06 },
} as const;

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

function randomUnitVector(rng: () => number): Vec3Tuple {
  const y = rng() * 2 - 1;
  const angle = rng() * Math.PI * 2;
  const radius = Math.sqrt(Math.max(0, 1 - y * y));
  return { x: Math.cos(angle) * radius, y, z: Math.sin(angle) * radius };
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

function makeCardSpec(options: LeafCanopyGeometryOptions, rng: () => number): CardSpec {
  const shape = SILHOUETTE_SHAPES[options.silhouette];
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  const centerY = crownBaseY + crownDepth * shape.centerYRatio;
  const direction = randomUnitVector(rng);
  const shell = 0.36 + 0.64 * Math.pow(rng(), 0.42);
  const rx = options.referenceCrownRadiusMeters * 0.74;
  const rz = options.referenceCrownRadiusMeters * 0.74 * shape.horizontalAspect;
  const ry = crownDepth * shape.verticalRadius;
  const radialNoise = 0.9 + rng() * 0.18;
  const center = {
    x: direction.x * rx * shell * radialNoise,
    y: centerY + direction.y * ry * shell * (0.86 + rng() * 0.2),
    z: direction.z * rz * shell * (0.9 + rng() * 0.18),
  };
  const radial = clamp(Math.hypot(center.x, center.z) / Math.max(0.001, options.referenceCrownRadiusMeters), 0, 1);
  const crownNormal = normalize3({
    x: center.x / Math.max(0.0001, rx * rx),
    y: (center.y - centerY) / Math.max(0.0001, ry * ry) + 0.08,
    z: center.z / Math.max(0.0001, rz * rz),
  });
  const random = randomUnitVector(rng);
  const radialPlaneNormal = normalize3({
    x: crownNormal.x * 1.08 + random.x * 0.3,
    y: crownNormal.y * shape.verticalCardAlignment + random.y * 0.2,
    z: crownNormal.z * 1.08 + random.z * 0.3,
  });
  const rimT = clamp((radial - 0.36) / 0.46, 0, 1);
  const rimWeight = rimT * rimT * (3 - 2 * rimT);
  const jitterMagnitude = 0.07 + rimWeight * (0.35 + 0.22 * Math.abs(random.x * 0.6 + random.z * 0.4));
  const azimuthJitter = (random.y >= 0 ? 1 : -1) * jitterMagnitude;
  const planeNormal = normalize3(rotateY(radialPlaneNormal, azimuthJitter), radialPlaneNormal);
  const reference = Math.abs(planeNormal.y) < 0.86 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const flatU = normalize3(cross3(planeNormal, reference), { x: 1, y: 0, z: 0 });
  const flatV = normalize3(cross3(planeNormal, flatU), { x: 0, y: 0, z: 1 });
  const roll = random.z * (0.06 + rimWeight * 0.15);
  const rollCos = Math.cos(roll);
  const rollSin = Math.sin(roll);
  const u = normalize3({
    x: flatU.x * rollCos + flatV.x * rollSin,
    y: flatU.y * rollCos + flatV.y * rollSin,
    z: flatU.z * rollCos + flatV.z * rollSin,
  }, flatU);
  const v = normalize3({
    x: flatV.x * rollCos - flatU.x * rollSin,
    y: flatV.y * rollCos - flatU.y * rollSin,
    z: flatV.z * rollCos - flatU.z * rollSin,
  }, flatV);
  const width = options.referenceCrownRadiusMeters * shape.cardWidthRatio * (0.88 + rng() * 0.24);
  const height = width * (0.8 + rng() * 0.18);
  const seed = rng();
  const heightT = clamp((center.y - crownBaseY) / Math.max(0.001, crownDepth), 0, 1);
  const widthT = clamp(width / Math.max(0.001, options.referenceCrownRadiusMeters * shape.cardWidthRatio * 1.16), 0, 1);
  return {
    center,
    crownNormal,
    u,
    v,
    halfWidth: width * 0.5,
    halfHeight: height * 0.5,
    seed,
    flutter: clamp(0.26 + radial * 0.48 + rng() * 0.28, 0, 1),
    radial,
    importance: (1 - shell) * 0.5 + heightT * 0.22 + widthT * 0.28,
  };
}

interface CoreLobeSpec {
  center: Vec3Tuple;
  radius: Vec3Tuple;
  yaw: number;
  seed: number;
}

function coreLobeSpecs(options: LeafCanopyGeometryOptions): CoreLobeSpec[] {
  const shape = SILHOUETTE_SHAPES[options.silhouette];
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  const centerY = crownBaseY + crownDepth * shape.centerYRatio;
  const rx = options.referenceCrownRadiusMeters * 0.74;
  const rz = options.referenceCrownRadiusMeters * 0.74 * shape.horizontalAspect;
  const ry = crownDepth * shape.verticalRadius;
  const horizontalShift = options.silhouette === "spreading" ? 0.22 : options.silhouette === "rounded" ? 0.15 : 0.08;
  const verticalShift = options.silhouette === "upright" ? 0.28 : 0.14;
  const main: CoreLobeSpec = {
    center: { x: -rx * horizontalShift * 0.55, y: centerY - ry * 0.04, z: rz * 0.02 },
    radius: { x: rx * 0.72, y: ry * 0.78, z: rz * 0.72 },
    yaw: -0.22,
    seed: options.seed * 0.00001 + 3.1,
  };
  if (options.coreLobes === 1) return [main];
  return [
    main,
    {
      center: { x: rx * horizontalShift, y: centerY + ry * verticalShift, z: -rz * 0.12 },
      radius: { x: rx * 0.62, y: ry * 0.66, z: rz * 0.6 },
      yaw: 0.34,
      seed: options.seed * 0.00001 + 8.7,
    },
  ];
}

function rotateY(point: Vec3Tuple, yaw: number): Vec3Tuple {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: point.x * c + point.z * s, y: point.y, z: -point.x * s + point.z * c };
}

function appendCoreLobes(
  options: LeafCanopyGeometryOptions,
  positions: number[],
  normals: number[],
  colors: number[],
  uvs: number[],
  leafMeta: number[],
  leafCenters: number[],
  leafNormals: number[],
): void {
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  for (const lobe of coreLobeSpecs(options)) {
    const equator: Vec3Tuple[] = [];
    for (let i = 0; i < 4; i += 1) {
      const angle = (i / 4) * Math.PI * 2;
      const wobble = 1 + (valueNoiseish(lobe.seed + i * 1.73) - 0.5) * 0.16;
      equator.push({
        x: Math.cos(angle) * wobble,
        y: (valueNoiseish(lobe.seed + i * 2.19) - 0.5) * 0.1,
        z: Math.sin(angle) * wobble,
      });
    }
    const top = { x: 0, y: 1 + (valueNoiseish(lobe.seed + 4.1) - 0.5) * 0.12, z: 0 };
    const bottom = { x: 0, y: -1 + (valueNoiseish(lobe.seed + 5.2) - 0.5) * 0.1, z: 0 };
    const faces: Array<[Vec3Tuple, Vec3Tuple, Vec3Tuple]> = [];
    for (let i = 0; i < 4; i += 1) {
      const next = (i + 1) % 4;
      faces.push([top, equator[i]!, equator[next]!]);
      faces.push([bottom, equator[next]!, equator[i]!]);
    }
    for (const face of faces) {
      for (const local of face) {
        const rotated = rotateY(local, lobe.yaw);
        const lowerScale = rotated.y < 0 ? 1 + SILHOUETTE_SHAPES[options.silhouette].coreLowerSag : 1;
        const effectiveRadiusY = lobe.radius.y * lowerScale;
        const point = {
          x: lobe.center.x + rotated.x * lobe.radius.x,
          y: lobe.center.y + rotated.y * effectiveRadiusY,
          z: lobe.center.z + rotated.z * lobe.radius.z,
        };
        const normal = normalize3({
          x: rotated.x / Math.max(0.0001, lobe.radius.x),
          y: rotated.y / Math.max(0.0001, effectiveRadiusY),
          z: rotated.z / Math.max(0.0001, lobe.radius.z),
        });
        const heightT = clamp((point.y - crownBaseY) / Math.max(0.001, crownDepth), 0, 1);
        const tone = clamp(0.55 + heightT * 0.2 + (valueNoiseish(point.x + lobe.seed) - 0.5) * 0.045, 0.52, 0.8);
        pushVec(positions, point);
        pushVec(normals, normal);
        colors.push(tone * 0.94, tone, tone * 0.88);
        uvs.push(0.5 + rotated.x * 0.3, 0.54 + rotated.y * 0.3);
        leafMeta.push(-1, 0, 0, -0.25);
        leafCenters.push(lobe.center.x, lobe.center.y, lobe.center.z, Math.max(lobe.radius.x, effectiveRadiusY, lobe.radius.z));
        pushVec(leafNormals, normal);
      }
    }
  }
}

function valueNoiseish(value: number): number {
  const x = Math.sin(value * 12.9898) * 43758.5453;
  return x - Math.floor(x);
}

/** Builds a non-indexed clustered-card crown with a small solid interior mass.
 * Positions are canonical reference meters: measured tree instances continue
 * to scale this geometry exactly as the prior solid canopy did. Normals
 * deliberately point through the crown volume instead of perpendicular to
 * each card, so flat quads shade as one volumetric crown. The octahedral core
 * lobes cost the same triangles that the removed edge-on cards cost, filling
 * alpha gaps without adding objects or exceeding the established budget. */
export function buildLeafCardCanopyGeometry(options: LeafCanopyGeometryOptions): THREE.BufferGeometry {
  const rng = mulberry32(options.seed);
  const cards: CardSpec[] = [];
  for (let i = 0; i < options.cardCount; i += 1) cards.push(makeCardSpec(options, rng));
  cards.sort((a, b) => b.importance - a.importance || a.seed - b.seed);

  const positions: number[] = [];
  const normals: number[] = [];
  const colors: number[] = [];
  const uvs: number[] = [];
  const leafMeta: number[] = [];
  const leafCenters: number[] = [];
  const leafNormals: number[] = [];
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  const rankDenominator = Math.max(1, cards.length - 1);

  cards.forEach((card, cardIndex) => {
    const rank = cardIndex / rankDenominator;
    const foldNormal = normalize3(cross3(card.u, card.v), card.crownNormal);
    const foldDepth = card.halfWidth * (0.15 + card.seed * 0.04 + card.radial * 0.07) * (card.seed < 0.5 ? -1 : 1);
    const cornerPoint = (uSign: number, vSign: number) => addScaled(
      addScaled(addScaled(card.center, card.u, uSign * card.halfWidth), card.v, vSign * card.halfHeight),
      foldNormal,
      uSign * vSign * foldDepth,
    );
    const corners = [
      { point: cornerPoint(-1, -1), u: 0, v: 0 },
      { point: cornerPoint(1, -1), u: 1, v: 0 },
      { point: cornerPoint(1, 1), u: 1, v: 1 },
      { point: cornerPoint(-1, 1), u: 0, v: 1 },
    ];
    const order = [0, 1, 2, 0, 2, 3];
    const heightT = clamp((card.center.y - crownBaseY) / Math.max(0.001, crownDepth), 0, 1);
    const cardTone = clamp(0.58 + heightT * 0.23 + card.radial * 0.07 + (card.seed - 0.5) * 0.11, 0.5, 0.93);
    const warm = (card.seed - 0.5) * 0.032;
    for (const cornerIndex of order) {
      const corner = corners[cornerIndex]!;
      pushVec(positions, corner.point);
      pushVec(normals, card.crownNormal);
      const vertexTone = clamp(cardTone + (corner.v - 0.45) * 0.1 + (corner.u - 0.5) * 0.022, 0.47, 1);
      colors.push(
        clamp(vertexTone * (0.94 + warm), 0.45, 1),
        clamp(vertexTone, 0.45, 1),
        clamp(vertexTone * (0.88 - warm * 0.65), 0.45, 1),
      );
      uvs.push(corner.u, corner.v);
      leafMeta.push(card.seed, card.flutter, card.radial, rank);
      leafCenters.push(
        card.center.x,
        card.center.y,
        card.center.z,
        Math.hypot(card.halfWidth, card.halfHeight, foldDepth),
      );
      pushVec(leafNormals, foldNormal);
    }
  });
  appendCoreLobes(options, positions, normals, colors, uvs, leafMeta, leafCenters, leafNormals);

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aLeaf", new THREE.Float32BufferAttribute(leafMeta, 4));
  geometry.setAttribute("aLeafCenter", new THREE.Float32BufferAttribute(leafCenters, 4));
  geometry.setAttribute("aLeafNormal", new THREE.Float32BufferAttribute(leafNormals, 3));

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
  }
  position.needsUpdate = true;
  center.needsUpdate = true;
  geometry.computeBoundingBox();
  const verticalBox = geometry.boundingBox!;
  const minY = verticalBox.min.y;
  const maxY = verticalBox.max.y;
  const verticalScale = (options.referenceHeightMeters - crownBaseY) / Math.max(0.001, maxY - minY);
  const radiusScale = Math.max(horizontalScale, horizontalZScale, verticalScale);
  for (let i = 0; i < position.count; i += 1) {
    position.setY(i, crownBaseY + (position.getY(i) - minY) * verticalScale);
    center.setY(i, crownBaseY + (center.getY(i) - minY) * verticalScale);
    center.setW(i, center.getW(i) * radiusScale);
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
