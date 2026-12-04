import * as THREE from "three";
import { mulberry32 } from "./geo";

export type CanopyGeometryDetail = "high" | "medium";

export const CANOPY_CARD_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 40,
  medium: 24,
};

export interface LeafCanopyGeometryOptions {
  seed: number;
  referenceHeightMeters: number;
  referenceCrownRadiusMeters: number;
  crownBaseRatio: number;
  silhouette: "spreading" | "rounded" | "upright";
  cardCount: number;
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
  spreading: { verticalRadius: 0.34, centerYRatio: 0.49, horizontalAspect: 0.78, cardWidthRatio: 0.29 },
  rounded: { verticalRadius: 0.43, centerYRatio: 0.52, horizontalAspect: 0.82, cardWidthRatio: 0.31 },
  upright: { verticalRadius: 0.5, centerYRatio: 0.55, horizontalAspect: 0.68, cardWidthRatio: 0.34 },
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
  const planeNormal = normalize3({
    x: crownNormal.x * 0.88 + random.x * 0.48,
    y: crownNormal.y * 0.88 + random.y * 0.48,
    z: crownNormal.z * 0.88 + random.z * 0.48,
  });
  const reference = Math.abs(planeNormal.y) < 0.86 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const u = normalize3(cross3(planeNormal, reference), { x: 1, y: 0, z: 0 });
  const v = normalize3(cross3(planeNormal, u), { x: 0, y: 0, z: 1 });
  const width = options.referenceCrownRadiusMeters * shape.cardWidthRatio * (0.82 + rng() * 0.34);
  const height = width * (0.66 + rng() * 0.24);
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

/** Builds a non-indexed clustered-card crown. Positions are canonical reference
 * meters: measured tree instances continue to scale this geometry exactly as
 * the prior solid canopy did. Normals deliberately point through the crown
 * volume instead of perpendicular to each card, so flat quads shade as one
 * volumetric crown. */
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
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  const rankDenominator = Math.max(1, cards.length - 1);

  cards.forEach((card, cardIndex) => {
    const rank = cardIndex / rankDenominator;
    const corners = [
      { point: addScaled(addScaled(card.center, card.u, -card.halfWidth), card.v, -card.halfHeight), u: 0, v: 0 },
      { point: addScaled(addScaled(card.center, card.u, card.halfWidth), card.v, -card.halfHeight), u: 1, v: 0 },
      { point: addScaled(addScaled(card.center, card.u, card.halfWidth), card.v, card.halfHeight), u: 1, v: 1 },
      { point: addScaled(addScaled(card.center, card.u, -card.halfWidth), card.v, card.halfHeight), u: 0, v: 1 },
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
    }
  });

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  geometry.setAttribute("color", new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute("uv", new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute("aLeaf", new THREE.Float32BufferAttribute(leafMeta, 4));

  geometry.computeBoundingBox();
  const horizontalBox = geometry.boundingBox!;
  const horizontalRadius = Math.max(-horizontalBox.min.x, horizontalBox.max.x, -horizontalBox.min.z, horizontalBox.max.z);
  const horizontalScale = horizontalRadius > 0.001 ? options.referenceCrownRadiusMeters / horizontalRadius : 1;
  const horizontalZScale = horizontalScale * SILHOUETTE_SHAPES[options.silhouette].horizontalAspect;
  const position = geometry.getAttribute("position") as THREE.BufferAttribute;
  for (let i = 0; i < position.count; i += 1) {
    position.setX(i, position.getX(i) * horizontalScale);
    position.setZ(i, position.getZ(i) * horizontalZScale);
  }
  position.needsUpdate = true;
  geometry.computeBoundingBox();
  const verticalBox = geometry.boundingBox!;
  const minY = verticalBox.min.y;
  const maxY = verticalBox.max.y;
  const verticalScale = (options.referenceHeightMeters - crownBaseY) / Math.max(0.001, maxY - minY);
  for (let i = 0; i < position.count; i += 1) {
    position.setY(i, crownBaseY + (position.getY(i) - minY) * verticalScale);
  }
  position.needsUpdate = true;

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
