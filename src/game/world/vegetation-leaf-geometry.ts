import * as THREE from "three";
import { mulberry32 } from "./geo";

export type CanopyGeometryDetail = "high" | "medium";

export const CANOPY_CARD_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 36,
  medium: 20,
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
  spreading: { verticalRadius: 0.34, centerYRatio: 0.49, horizontalAspect: 0.82, cardWidthRatio: 0.285, verticalCardAlignment: 0.7, cardHeightRatio: 1 },
  rounded: { verticalRadius: 0.43, centerYRatio: 0.52, horizontalAspect: 0.86, cardWidthRatio: 0.3, verticalCardAlignment: 0.58, cardHeightRatio: 1 },
  upright: { verticalRadius: 0.5, centerYRatio: 0.55, horizontalAspect: 0.72, cardWidthRatio: 0.27, verticalCardAlignment: 0.82, cardHeightRatio: 1.35 },
} as const;

const CANOPY_LOBE_TEMPLATES = [
  { x: 0, y: 0.64, z: 0, horizontalSpread: 0.2, verticalSpread: 0.055, weight: 1.45 },
  { x: 0.48, y: 0.72, z: -0.2, horizontalSpread: 0.22, verticalSpread: 0.06, weight: 1.18 },
  { x: -0.48, y: 0.7, z: 0.22, horizontalSpread: 0.22, verticalSpread: 0.06, weight: 1.18 },
  { x: 0.28, y: 0.57, z: 0.42, horizontalSpread: 0.2, verticalSpread: 0.055, weight: 1.08 },
  { x: -0.27, y: 0.58, z: -0.42, horizontalSpread: 0.2, verticalSpread: 0.055, weight: 1.08 },
  { x: 0.06, y: 0.84, z: 0.04, horizontalSpread: 0.21, verticalSpread: 0.05, weight: 1.12 },
  { x: 0, y: 0.5, z: 0, horizontalSpread: 0.18, verticalSpread: 0.045, weight: 1.28 },
] as const;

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

function makeCardSpec(options: LeafCanopyGeometryOptions, rng: () => number, cardIndex: number): CardSpec {
  const shape = SILHOUETTE_SHAPES[options.silhouette];
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  const centerY = crownBaseY + crownDepth * shape.centerYRatio;
  const rx = options.referenceCrownRadiusMeters;
  const rz = options.referenceCrownRadiusMeters * shape.horizontalAspect;
  const ry = crownDepth * shape.verticalRadius;
  const lobeCount = options.cardCount >= 24 ? CANOPY_LOBE_TEMPLATES.length : options.cardCount >= 16 ? 6 : 5;
  let totalLobeWeight = 0;
  for (let i = 0; i < lobeCount; i += 1) totalLobeWeight += CANOPY_LOBE_TEMPLATES[i]!.weight;
  let lobeSelector = ((cardIndex + 0.5) / options.cardCount) * totalLobeWeight;
  let lobeIndex = 0;
  while (lobeIndex < lobeCount - 1 && lobeSelector > CANOPY_LOBE_TEMPLATES[lobeIndex]!.weight) {
    lobeSelector -= CANOPY_LOBE_TEMPLATES[lobeIndex]!.weight;
    lobeIndex += 1;
  }
  const lobe = CANOPY_LOBE_TEMPLATES[lobeIndex]!;
  const localDirection = randomUnitVector(rng);
  const localMagnitude = Math.pow(rng(), 0.62);
  const center = {
    x: (lobe.x + localDirection.x * lobe.horizontalSpread * localMagnitude) * rx,
    y: 0,
    z: (lobe.z + localDirection.z * lobe.horizontalSpread * localMagnitude) * rz,
  };
  center.y = clamp(
    (lobe.y + localDirection.y * lobe.verticalSpread * localMagnitude) * options.referenceHeightMeters,
    crownBaseY + crownDepth * 0.06,
    options.referenceHeightMeters - crownDepth * 0.035,
  );
  const shell = clamp(Math.hypot(center.x / Math.max(0.001, rx), (center.y - centerY) / Math.max(0.001, crownDepth), center.z / Math.max(0.001, rz)), 0, 1);
  const radial = clamp(Math.hypot(center.x, center.z) / Math.max(0.001, options.referenceCrownRadiusMeters), 0, 1);
  const crownNormal = normalize3({
    x: center.x / Math.max(0.0001, rx * rx),
    y: (center.y - centerY) / Math.max(0.0001, ry * ry) + 0.08,
    z: center.z / Math.max(0.0001, rz * rz),
  });
  const random = randomUnitVector(rng);
  const rimT = clamp((radial - 0.3) / 0.52, 0, 1);
  const rimWeight = rimT * rimT * (3 - 2 * rimT);
  const orientationRandomness = 0.26 + (1 - rimWeight) * 0.3;
  const radialPlaneNormal = normalize3({
    x: crownNormal.x * 1.08 + random.x * orientationRandomness,
    y: crownNormal.y * shape.verticalCardAlignment + random.y * orientationRandomness * 0.72,
    z: crownNormal.z * 1.08 + random.z * orientationRandomness,
  });
  const jitterMagnitude = 0.06 + rimWeight * (0.3 + 0.2 * Math.abs(random.x * 0.6 + random.z * 0.4));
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
  const width = options.referenceCrownRadiusMeters * shape.cardWidthRatio * (options.cardCount <= 20 ? 0.93 : 1) * (0.9 + rng() * 0.22);
  const height = width * shape.cardHeightRatio * (0.82 + rng() * 0.16);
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
    flutter: clamp(0.24 + radial * 0.46 + rng() * 0.26, 0, 1),
    radial,
    importance: (1 - shell) * 0.42 + heightT * 0.22 + widthT * 0.22 + (lobe.weight - 1) * 0.35,
  };
}

function rotateY(point: Vec3Tuple, yaw: number): Vec3Tuple {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: point.x * c + point.z * s, y: point.y, z: -point.x * s + point.z * c };
}

/** Builds a non-indexed crown from small clustered leaf-card impostors.
 * Positions are canonical reference meters: measured tree instances continue
 * to scale this geometry exactly as the prior solid canopy did. Cards are
 * grouped into multiple pads through the crown volume, then folded and given
 * crown-volume normals so no single card has to carry the silhouette. The
 * established triangle budget is spent entirely on these clustered impostors
 * rather than on a monolithic interior card or solid kite-shaped mass. */
export function buildLeafCardCanopyGeometry(options: LeafCanopyGeometryOptions): THREE.BufferGeometry {
  const rng = mulberry32(options.seed);
  const cards: CardSpec[] = [];
  for (let i = 0; i < options.cardCount; i += 1) cards.push(makeCardSpec(options, rng, i));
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
    const foldDepth = card.halfWidth * (0.22 + card.seed * 0.08 + card.radial * 0.1) * (card.seed < 0.5 ? -1 : 1);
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
    const cardTone = clamp(0.66 + heightT * 0.2 + card.radial * 0.06 + (card.seed - 0.5) * 0.09, 0.56, 0.96);
    const warm = (card.seed - 0.5) * 0.026;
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
