import * as THREE from "three";
import { mulberry32 } from "./geo";

export type CanopyGeometryDetail = "high" | "medium";

export const CANOPY_CARD_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 36,
  medium: 20,
};

export const CANOPY_STRUCTURAL_CARD_RATIO = 0.22;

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
  band: number;
  importance: number;
  structural: boolean;
}

const SILHOUETTE_SHAPES = {
  spreading: {
    verticalRadius: 0.32,
    centerYRatio: 0.48,
    horizontalAspect: 0.88,
    cardWidthRatio: 0.45,
    verticalCardAlignment: 0.68,
    cardHeightRatio: 1.0,
    lobeAmplitude: 0.13,
  },
  rounded: {
    verticalRadius: 0.43,
    centerYRatio: 0.52,
    horizontalAspect: 0.86,
    cardWidthRatio: 0.445,
    verticalCardAlignment: 0.58,
    cardHeightRatio: 1.03,
    lobeAmplitude: 0.1,
  },
  upright: {
    verticalRadius: 0.5,
    centerYRatio: 0.56,
    horizontalAspect: 0.7,
    cardWidthRatio: 0.38,
    verticalCardAlignment: 0.38,
    cardHeightRatio: 1.02,
    lobeAmplitude: 0.075,
  },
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

function seedPhase(seed: number): number {
  return (Math.abs(Math.floor(seed)) % 1000) / 1000 * Math.PI * 2;
}

function crownLobe(angle: number, heightT: number, phase: number, amplitude: number): number {
  return 1 + amplitude * (
    Math.sin(angle * 3 + phase) * 0.55 +
    Math.sin(angle * 5 - phase * 1.37) * 0.3 +
    Math.cos(angle * 2 + heightT * 4.2 + phase * 0.31) * 0.15
  );
}

function makeCardSpec(options: LeafCanopyGeometryOptions, rng: () => number, cardIndex: number): CardSpec {
  const shape = SILHOUETTE_SHAPES[options.silhouette];
  const crownBaseY = options.referenceHeightMeters * options.crownBaseRatio;
  const crownDepth = options.referenceHeightMeters - crownBaseY;
  const centerY = crownBaseY + crownDepth * shape.centerYRatio;
  const rx = options.referenceCrownRadiusMeters;
  const rz = options.referenceCrownRadiusMeters * shape.horizontalAspect;
  const ry = crownDepth * shape.verticalRadius;
  // Five explicit layers keep the crown readable as a volume rather than a
  // ring of unrelated cards: three shell tiers carry the silhouette while two
  // inner/underside tiers bridge those shells back to the scaffold. Because
  // card indices stride through the layers before advancing azimuth slots,
  // every layer remains evenly distributed around the trunk.
  const bandCount = 5;
  const band = cardIndex % bandCount;
  const slot = Math.floor(cardIndex / bandCount);
  const slots = Math.ceil(options.cardCount / bandCount);
  const angle = (slot / slots) * Math.PI * 2 + band * 0.13 + (rng() - 0.5) * 0.24;
  const heightNoise = rng();
  const shellNoise = rng();
  const heightT = band === 0
    ? 0.72 + heightNoise * 0.21
    : band === 1
      ? 0.52 + heightNoise * 0.26
      : band === 2
        ? 0.28 + heightNoise * 0.3
        : band === 3
          ? 0.34 + heightNoise * 0.44
          : 0.14 + heightNoise * 0.28;
  const shell = band === 0
    ? 0.7 + shellNoise * 0.2
    : band === 1
      ? 0.74 + shellNoise * 0.2
      : band === 2
        ? 0.66 + shellNoise * 0.26
        : band === 3
          ? 0.18 + shellNoise * 0.37
          : 0.34 + shellNoise * 0.34;
  const interior = band === 3 ? 0.9 : band === 4 ? 0.58 : band === 2 ? 0.32 : band === 1 ? 0.18 : 0.08;
  const phase = seedPhase(options.seed);
  const y = crownBaseY + crownDepth * heightT;
  const verticalNormalized = clamp((y - centerY) / Math.max(0.001, ry), -0.95, 0.95);
  const envelope = Math.sqrt(Math.max(0.08, 1 - verticalNormalized * verticalNormalized));
  const lobe = crownLobe(angle, heightT, phase, shape.lobeAmplitude);
  const lateral = envelope * shell * lobe;
  const center = {
    x: Math.cos(angle) * rx * lateral,
    y,
    z: Math.sin(angle) * rz * lateral * (1 + (1 - lobe) * 0.28),
  };
  const shellDistance = clamp(Math.hypot(center.x / Math.max(0.001, rx), (center.y - centerY) / Math.max(0.001, crownDepth), center.z / Math.max(0.001, rz)), 0, 1);
  const radial = clamp(Math.hypot(center.x, center.z) / Math.max(0.001, options.referenceCrownRadiusMeters), 0, 1);
  const crownNormal = normalize3({
    x: center.x / Math.max(0.0001, rx * rx),
    y: (center.y - centerY) / Math.max(0.0001, ry * ry) + 0.08,
    z: center.z / Math.max(0.0001, rz * rz),
  });
  const random = randomUnitVector(rng);
  const rimT = clamp((radial - 0.3) / 0.52, 0, 1);
  const rimWeight = rimT * rimT * (3 - 2 * rimT);
  const orientationRandomness = 0.2 + (1 - rimWeight) * 0.24 + interior * 0.14;
  const radialPlaneNormal = normalize3({
    x: crownNormal.x * 1.08 + random.x * orientationRandomness,
    y: crownNormal.y * shape.verticalCardAlignment + random.y * orientationRandomness * 0.72,
    z: crownNormal.z * 1.08 + random.z * orientationRandomness,
  });
  const jitterMagnitude = 0.06 + rimWeight * (0.24 + 0.18 * Math.abs(random.x * 0.6 + random.z * 0.4));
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
  const tierWidthScale = options.cardCount <= 20 ? 0.84 : 1;
  const width = options.referenceCrownRadiusMeters * shape.cardWidthRatio * tierWidthScale * (0.92 + rng() * 0.18);
  const height = width * shape.cardHeightRatio * (0.86 + rng() * 0.16);
  const seed = rng();
  const widthT = clamp(width / Math.max(0.001, options.referenceCrownRadiusMeters * shape.cardWidthRatio * 1.12), 0, 1);
  return {
    center,
    crownNormal,
    u,
    v,
    halfWidth: width * 0.5,
    halfHeight: height * 0.5,
    seed,
    flutter: clamp(0.2 + radial * 0.44 + rng() * 0.24, 0, 1),
    radial,
    band,
    // Distance thinning keeps broad shell and rim cards until last. Interior
    // connector cards are valuable close-up, but they are the first cards the
    // LOD shader may drop; preserving them instead was what left isolated
    // floating paddles at Lawn-axis distances.
    importance: shellDistance * 0.28 + heightT * 0.12 + widthT * 0.18 + shell * 0.26 + radial * 0.16,
    structural: false,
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
 * stratified through the crown volume, with interior connector cards marked
 * as persistent structure, then folded and given crown-volume normals so no
 * single card has to carry the silhouette. The established triangle budget is
 * pairs those impostors with a small interior crown core. The core is not the
 * silhouette or a substitute for measured dimensions; it is a dark continuous
 * inner volume that prevents sky-through holes while the layered cards carry
 * the scalloped surface, foliage granularity, wind, and LOD thinning. */
export function buildLeafCardCanopyGeometry(options: LeafCanopyGeometryOptions): THREE.BufferGeometry {
  const rng = mulberry32(options.seed);
  const cards: CardSpec[] = [];
  for (let i = 0; i < options.cardCount; i += 1) cards.push(makeCardSpec(options, rng, i));
  const structuralCount = Math.max(3, Math.floor(cards.length * CANOPY_STRUCTURAL_CARD_RATIO));
  // Reserve a small, evenly spaced set of outer-volume cards as persistent
  // structure. Scanning from evenly spaced stratified positions avoids letting
  // random size/importance cluster all persistent cards into one side or tier.
  for (let k = 0; k < structuralCount; k += 1) {
    const start = Math.floor((k * cards.length) / structuralCount);
    const end = Math.max(start + 1, Math.floor(((k + 1) * cards.length) / structuralCount));
    let selected = start;
    let selectedScore = -Infinity;
    for (let index = start; index < Math.min(end, cards.length); index += 1) {
      const card = cards[index]!;
      const preferredBand = k % 3 === 0 ? 1 : k % 3 === 1 ? 0 : 2;
      const score = (card.band === preferredBand ? 1 : 0) + card.radial * 0.1;
      if (score > selectedScore) {
        selected = index;
        selectedScore = score;
      }
    }
    cards[selected]!.structural = true;
  }
  cards.sort((a, b) => Number(b.structural) - Number(a.structural) || b.importance - a.importance || a.seed - b.seed);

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
    const structural = cardIndex < structuralCount;
    const rank = structural ? 0 : 0.08 + (cardIndex / rankDenominator) * 0.92;
    const leafSeed = structural ? -0.62 - card.seed * 0.3 : card.seed;
    const foldNormal = normalize3(cross3(card.u, card.v), card.crownNormal);
    const foldDepth = card.halfWidth * (0.24 + card.seed * 0.09 + card.radial * 0.1) * (card.seed < 0.5 ? -1 : 1);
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
    const cardTone = clamp(0.68 + heightT * 0.19 + card.radial * 0.05 + (card.seed - 0.5) * 0.08, 0.58, 0.96);
    const warm = (card.seed - 0.5) * 0.018;
    for (const cornerIndex of order) {
      const corner = corners[cornerIndex]!;
      pushVec(positions, corner.point);
      pushVec(normals, card.crownNormal);
      const vertexTone = clamp(cardTone + (corner.v - 0.45) * 0.09 + (corner.u - 0.5) * 0.018, 0.49, 1);
      colors.push(
        clamp(vertexTone * (0.96 + warm), 0.45, 1),
        clamp(vertexTone, 0.45, 1),
        clamp(vertexTone * (0.9 - warm * 0.55), 0.45, 1),
      );
      uvs.push(corner.u, corner.v);
      leafMeta.push(leafSeed, card.flutter, card.radial, rank);
      leafCenters.push(
        card.center.x,
        card.center.y,
        card.center.z,
        Math.hypot(card.halfWidth, card.halfHeight, foldDepth),
      );
      pushVec(leafNormals, foldNormal);
    }
  });

  // Interior crown core: a compact four-sided, vertically lobed volume inside
  // the leaf-card shell. It is deliberately marked with aLeaf.x < -1.5 so the
  // persistent-card and close-range dissolve rules never punch holes through
  // it. Because these triangles live in the same geometry and instanced mesh,
  // continuity costs no additional draw call or material/program.
  const shape = SILHOUETTE_SHAPES[options.silhouette];
  const coreSegments = 4;
  const coreCenterY = crownBaseY + crownDepth * shape.centerYRatio;
  const coreTop = { x: 0, y: crownBaseY + crownDepth * 0.9, z: 0 };
  const coreBottom = { x: 0, y: crownBaseY + crownDepth * 0.1, z: 0 };
  const coreRing: Vec3Tuple[] = [];
  const corePhase = seedPhase(options.seed ^ 0x60e1eaf);
  for (let segment = 0; segment < coreSegments; segment += 1) {
    const angle = (segment / coreSegments) * Math.PI * 2;
    const lobe = crownLobe(angle, shape.centerYRatio, corePhase, shape.lobeAmplitude * 0.58);
    coreRing.push({
      x: Math.cos(angle) * options.referenceCrownRadiusMeters * 0.68 * lobe,
      y: coreCenterY + Math.sin(angle * 2 + corePhase) * crownDepth * 0.025,
      z: Math.sin(angle) * options.referenceCrownRadiusMeters * shape.horizontalAspect * 0.68 * lobe,
    });
  }
  const pushCoreVertex = (point: Vec3Tuple, tone: number) => {
    const coreNormal = normalize3({
      x: point.x / Math.max(0.0001, options.referenceCrownRadiusMeters * options.referenceCrownRadiusMeters),
      y: (point.y - coreCenterY) / Math.max(0.0001, crownDepth * crownDepth * shape.verticalRadius * shape.verticalRadius) + 0.04,
      z: point.z / Math.max(0.0001, options.referenceCrownRadiusMeters * options.referenceCrownRadiusMeters),
    });
    pushVec(positions, point);
    pushVec(normals, coreNormal);
    colors.push(tone * 0.96, tone, tone * 0.9);
    uvs.push(0.5, 0.53);
    leafMeta.push(-2.5, 0, 0, 0);
    leafCenters.push(point.x, point.y, point.z, 0);
    pushVec(leafNormals, coreNormal);
  };
  const pushCoreTriangle = (a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple) => {
    const yTone = (a.y + b.y + c.y) / 3;
    const heightT = clamp((yTone - crownBaseY) / Math.max(0.001, crownDepth), 0, 1);
    const tone = clamp(0.58 + heightT * 0.18, 0.56, 0.78);
    pushCoreVertex(a, tone);
    pushCoreVertex(b, tone);
    pushCoreVertex(c, tone);
  };
  for (let segment = 0; segment < coreSegments; segment += 1) {
    const next = (segment + 1) % coreSegments;
    pushCoreTriangle(coreTop, coreRing[segment]!, coreRing[next]!);
    pushCoreTriangle(coreBottom, coreRing[next]!, coreRing[segment]!);
  }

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
