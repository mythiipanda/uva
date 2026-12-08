import * as THREE from "three";
import { mulberry32, valueNoise2 } from "./geo";

export type CanopyGeometryDetail = "high" | "medium";

export const CANOPY_CARD_COUNTS: Record<CanopyGeometryDetail, number> = {
  high: 45,
  medium: 28,
};

export const CANOPY_STRUCTURAL_CARD_RATIO = 0.22;
/** Five card-equivalent slots (ten triangles) are reserved for a recessed,
 * continuous inner occlusion volume. The published card-count constants remain
 * total triangle-budget slots, so high/medium canopy cost is exactly unchanged
 * while the interior stops depending on accidental card overlap. */
export const CANOPY_CORE_CARD_SLOTS = 5;
export const CANOPY_CORE_TRIANGLE_COUNT = CANOPY_CORE_CARD_SLOTS * 2;

export function canopyLeafCardCount(detail: CanopyGeometryDetail): number {
  return CANOPY_CARD_COUNTS[detail] - CANOPY_CORE_CARD_SLOTS;
}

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
  warmth: number;
}

const SILHOUETTE_SHAPES = {
  spreading: {
    verticalRadius: 0.32,
    centerYRatio: 0.48,
    horizontalAspect: 0.88,
    cardWidthRatio: 0.4,
    verticalCardAlignment: 0.68,
    cardHeightRatio: 0.92,
    lobeAmplitude: 0.17,
  },
  rounded: {
    verticalRadius: 0.43,
    centerYRatio: 0.52,
    horizontalAspect: 0.86,
    cardWidthRatio: 0.4,
    verticalCardAlignment: 0.58,
    cardHeightRatio: 0.94,
    lobeAmplitude: 0.14,
  },
  upright: {
    verticalRadius: 0.5,
    centerYRatio: 0.56,
    horizontalAspect: 0.7,
    cardWidthRatio: 0.34,
    verticalCardAlignment: 0.38,
    cardHeightRatio: 0.96,
    lobeAmplitude: 0.105,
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
  // Small clustered surface lobes replace the earlier sparse ring of oversized
  // paddles. Cards are assigned to persistent azimuthal lobes first and
  // vertical layers second, so neighboring cards overlap into cauliflower-like
  // masses instead of spreading evenly into isolated sheets. There is no
  // monolithic inner solid: inner connector cards and overlapping shell lobes
  // supply continuous occlusion, so every visible silhouette edge is leaf-card
  // mass rather than a rectangular or barrel-shaped core.
  const clusterCount = options.cardCount >= 36 ? 9 : 7;
  const cluster = cardIndex % clusterCount;
  const layer = Math.floor(cardIndex / clusterCount);
  const leafCardTotal = Math.max(8, options.cardCount - CANOPY_CORE_CARD_SLOTS);
  const layers = Math.ceil(leafCardTotal / clusterCount);
  const layerT = (layer + 0.5) / layers;
  const clusterNoise = rng();
  const heightNoise = rng();
  const shellNoise = rng();
  const phase = seedPhase(options.seed);
  const baseAngle = (cluster / clusterCount) * Math.PI * 2 + phase * 0.07 + (cluster % 2) * 0.055;
  const angle = baseAngle + (layer - (layers - 1) * 0.5) * 0.045 + (clusterNoise - 0.5) * 0.16;
  // Adjacent azimuthal lobes are offset vertically as well as radially. This
  // keeps the lower crown from collapsing to one smooth ellipsoid waterline:
  // overlapping leaf masses form scalloped broadleaf underside lobes while the
  // later exact envelope normalization preserves every measured crown extent.
  const lobeHeightBias = Math.sin((cluster + 1) * 2.17 + phase) * 0.014 + Math.cos((cluster + 1) * 4.03 - phase * 0.61) * 0.008;
  const heightT = clamp(0.88 - layerT * 0.72 + lobeHeightBias + (heightNoise - 0.5) * 0.075, 0.13, 0.92);
  let shell = 0.72 + shellNoise * 0.16 + (cluster % 2 === 0 ? 0.025 : -0.025);
  if (heightT < 0.3) shell = 0.56 + shellNoise * 0.18;
  else if (heightT > 0.76) shell = 0.54 + shellNoise * 0.2;
  if (layer % 3 === 2) shell -= 0.15 + clusterNoise * 0.09;
  shell = clamp(shell, 0.36, 0.93);
  const band = layer % 5;
  const interior = shell < 0.58 ? 0.62 : heightT < 0.3 ? 0.34 : heightT > 0.76 ? 0.18 : 0.1;
  const y = crownBaseY + crownDepth * heightT;
  const verticalNormalized = clamp((y - centerY) / Math.max(0.001, ry), -0.95, 0.95);
  const envelope = Math.sqrt(Math.max(0.08, 1 - verticalNormalized * verticalNormalized));
  const lobe = crownLobe(angle, heightT, phase, shape.lobeAmplitude);
  // Real open-grown crowns are not centered ellipsoids. A small directional
  // mass bias keeps the maximum measured radius exact while the opposite side
  // recedes, producing the asymmetric silhouette expected at walking distance.
  const directionalMass = 1 + Math.cos(angle - phase * 0.73) * 0.075;
  const lateral = envelope * shell * lobe * directionalMass;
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
  const orientationRandomness = 0.13 + (1 - rimWeight) * 0.17 + interior * 0.13;
  const radialPlaneNormal = normalize3({
    x: crownNormal.x * 1.08 + random.x * orientationRandomness,
    y: crownNormal.y * shape.verticalCardAlignment + random.y * orientationRandomness * 0.72,
    z: crownNormal.z * 1.08 + random.z * orientationRandomness,
  });
  const jitterMagnitude = 0.045 + rimWeight * (0.19 + 0.14 * Math.abs(random.x * 0.6 + random.z * 0.4)) + interior * 0.03;
  const azimuthJitter = (random.y >= 0 ? 1 : -1) * jitterMagnitude;
  const planeNormal = normalize3(rotateY(radialPlaneNormal, azimuthJitter), radialPlaneNormal);
  const reference = Math.abs(planeNormal.y) < 0.86 ? { x: 0, y: 1, z: 0 } : { x: 1, y: 0, z: 0 };
  const flatU = normalize3(cross3(planeNormal, reference), { x: 1, y: 0, z: 0 });
  const flatV = normalize3(cross3(planeNormal, flatU), { x: 0, y: 0, z: 1 });
  const roll = random.z * (0.04 + rimWeight * 0.1 + interior * 0.04);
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
  const tierWidthScale = options.cardCount <= 28 ? 0.9 : 1;
  const width = options.referenceCrownRadiusMeters * shape.cardWidthRatio * tierWidthScale * (0.92 + rng() * 0.18);
  const height = width * shape.cardHeightRatio * (0.86 + rng() * 0.16);
  const seed = rng();
  const widthT = clamp(width / Math.max(0.001, options.referenceCrownRadiusMeters * shape.cardWidthRatio * 1.12), 0, 1);
  // Persistent lobe-scale warmth creates clustered scarlet/gold/russet masses
  // instead of per-pixel or per-card confetti. The small random term only breaks
  // lobe boundaries; the dominant coefficient is shared by every card in the
  // azimuthal cluster and remains season-neutral vertex-color modulation.
  const warmthLimit = options.silhouette === "upright" ? 0.052 : 0.064;
  const warmth = clamp(
    Math.sin((cluster + 1) * 1.73 + phase * 0.83) * 0.042 +
      Math.cos((cluster + 1) * 3.11 - phase * 0.37) * 0.022 +
      (seed - 0.5) * 0.018,
    -warmthLimit,
    warmthLimit,
  );
  return {
    center,
    crownNormal,
    u,
    v,
    halfWidth: width * 0.5,
    halfHeight: height * 0.5,
    seed,
    warmth,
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

/** Builds a non-indexed crown from small clustered leaf-card impostors plus a
 * recessed inner occlusion shell. Positions are canonical reference meters:
 * measured tree instances continue to scale this geometry exactly as the prior
 * canopy did. Cards are stratified through the crown volume, then folded and
 * given crown-volume normals so no single card has to carry the silhouette.
 * The established triangle budget is unchanged: five low-value card slots are
 * redesigned as ten continuous inner-occlusion triangles, while the remaining
 * overlapping leaf lobes carry the scalloped surface, foliage granularity,
 * wind, and persistent LOD structure. The recessed shell never reaches the
 * measured crown envelope, so the visible silhouette remains leaf-card mass
 * rather than a rectangular or barrel-shaped solid. */
export function buildLeafCardCanopyGeometry(options: LeafCanopyGeometryOptions): THREE.BufferGeometry {
  const rng = mulberry32(options.seed);
  const cards: CardSpec[] = [];
  const leafCardCount = Math.max(8, options.cardCount - CANOPY_CORE_CARD_SLOTS);
  for (let i = 0; i < leafCardCount; i += 1) cards.push(makeCardSpec(options, rng, i));
  // Keep the same number of persistent shell cards as the pre-redesign budget.
  // The denominator is the total slot budget, not only the remaining leaf-card
  // count, because the core triangles are constant-cost replacement geometry.
  const structuralCount = Math.min(cards.length, Math.max(3, Math.floor(options.cardCount * CANOPY_STRUCTURAL_CARD_RATIO)));
  // Reserve persistent structure across the same azimuthal lobes that carry
  // the close silhouette. First pick the outermost card in each lobe, then fill
  // any remaining structural slots by radial importance. This keeps distance
  // thinning from collapsing into one side of the crown, a failure mode of the
  // older index-window selection once cards became lobe-clustered.
  const clusterCount = cards.length >= 36 ? 9 : 7;
  const byCluster = new Map<number, number[]>();
  cards.forEach((card, index) => {
    const cluster = index % clusterCount;
    const list = byCluster.get(cluster) ?? [];
    list.push(index);
    byCluster.set(cluster, list);
  });
  const selected = new Set<number>();
  let clusterOrdinal = 0;
  for (const indexes of byCluster.values()) {
    const vertical = indexes.slice().sort((a, b) => cards[a]!.center.y - cards[b]!.center.y || cards[a]!.seed - cards[b]!.seed);
    // Rotate lower/middle/upper picks through the lobes. Persistent structure
    // therefore keeps the crown's height and azimuth coherent during LOD
    // thinning instead of surviving only as a ring of mid-shell cards.
    const heightPick = clusterOrdinal % 3 === 0 ? 0.18 : clusterOrdinal % 3 === 1 ? 0.5 : 0.82;
    const picked = vertical[Math.round(heightPick * (vertical.length - 1))]!;
    if (selected.size < structuralCount) selected.add(picked);
    clusterOrdinal += 1;
  }
  const remainder = cards
    .map((card, index) => ({ card, index }))
    .filter((entry) => !selected.has(entry.index))
    .sort((a, b) => b.card.radial - a.card.radial || a.card.seed - b.card.seed);
  for (const entry of remainder) {
    if (selected.size >= structuralCount) break;
    selected.add(entry.index);
  }
  for (const index of selected) cards[index]!.structural = true;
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
  const shapeForNormals = SILHOUETTE_SHAPES[options.silhouette];
  const crownCenterY = crownBaseY + crownDepth * shapeForNormals.centerYRatio;
  const crownRadiusX = Math.max(0.0001, options.referenceCrownRadiusMeters);
  const crownRadiusZ = Math.max(0.0001, options.referenceCrownRadiusMeters * shapeForNormals.horizontalAspect);
  const crownRadiusY = Math.max(0.0001, crownDepth * shapeForNormals.verticalRadius);
  const crownSurfaceNormalAt = (point: Vec3Tuple): Vec3Tuple => normalize3({
    x: point.x / (crownRadiusX * crownRadiusX),
    y: (point.y - crownCenterY) / (crownRadiusY * crownRadiusY) + 0.055,
    z: point.z / (crownRadiusZ * crownRadiusZ),
  });
  const rankDenominator = Math.max(1, cards.length - 1);

  cards.forEach((card, cardIndex) => {
    const structural = cardIndex < structuralCount;
    const rank = structural ? 0 : 0.08 + (cardIndex / rankDenominator) * 0.92;
    const leafSeed = structural ? -0.62 - card.seed * 0.3 : card.seed;
    const foldNormal = normalize3(cross3(card.u, card.v), card.crownNormal);
    const foldDepth = card.halfWidth * (0.22 + card.seed * 0.06 + card.radial * 0.08) * (card.seed < 0.5 ? -1 : 1);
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
    const cardTone = clamp(0.66 + heightT * 0.18 + card.radial * 0.08 + (card.seed - 0.5) * 0.24, 0.52, 1);
    for (const cornerIndex of order) {
      const corner = corners[cornerIndex]!;
      pushVec(positions, corner.point);
      // Shade each corner from the crown-volume surface rather than assigning
      // one constant normal to the whole card. A constant normal is what made
      // every large folded quad read as a separate piece of construction
      // paper; the ellipsoid-normal field lets neighboring overlapping cards
      // merge into one continuously lit leafy mass while alpha geometry supplies
      // the granular edge.
      pushVec(normals, crownSurfaceNormalAt(corner.point));
      // Continuous low-frequency mottling is in crown space, not texture pixel
      // space: it articulates overlapping branch-scale leaf masses across card
      // boundaries while the procedural alpha texture supplies finer leaf grain.
      const crownMottle = (valueNoise2(
        corner.point.x * 2.85 + corner.point.y * 0.63,
        corner.point.z * 2.65 - corner.point.y * 0.41,
      ) - 0.5) * 0.13;
      const vertexTone = clamp(cardTone + crownMottle + (corner.v - 0.45) * 0.1 + (corner.u - 0.5) * 0.024, 0.48, 1);
      colors.push(
        clamp(vertexTone * (0.97 + card.warmth * 0.32), 0.45, 1),
        clamp(vertexTone * (0.985 + card.warmth), 0.45, 1),
        clamp(vertexTone * (0.945 - card.warmth * 0.5), 0.45, 1),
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

  // Cost-neutral inner occlusion volume: ten triangles replace the five
  // lowest-value card slots rather than being added to the budget. It is
  // deliberately recessed inside the measured crown radius and vertically
  // shallow on the underside, so it cannot own the outer silhouette or read
  // as a large smooth sail through leaf separations. Its job is only central
  // depth and shadow mass behind the overlapping shell cards; the leaf cards
  // remain the visible scalloped edge. Smooth crown-space normals prevent the
  // low-polygon occluder from reading as a faceted barrel where cards separate.
  const corePhase = seedPhase(options.seed);
  const coreRadiusX = crownRadiusX * 0.58;
  const coreRadiusZ = crownRadiusZ * 0.58;
  const coreRadiusY = crownRadiusY * 0.64;
  const coreTop = {
    x: Math.cos(corePhase) * crownRadiusX * 0.055,
    y: crownCenterY + coreRadiusY,
    z: Math.sin(corePhase) * crownRadiusZ * 0.055,
  };
  const coreBottom = {
    x: -Math.cos(corePhase) * crownRadiusX * 0.04,
    y: crownCenterY - coreRadiusY * 0.58,
    z: -Math.sin(corePhase) * crownRadiusZ * 0.04,
  };
  const coreRing: Vec3Tuple[] = [];
  for (let segment = 0; segment < CANOPY_CORE_CARD_SLOTS; segment += 1) {
    const angle = corePhase + (segment / CANOPY_CORE_CARD_SLOTS) * Math.PI * 2;
    const asymmetric = 1 + Math.sin(angle * 3 + corePhase * 0.7) * 0.045;
    coreRing.push({
      x: Math.cos(angle) * coreRadiusX * asymmetric,
      y: crownCenterY + Math.sin(angle * 2 - corePhase) * coreRadiusY * 0.045,
      z: Math.sin(angle) * coreRadiusZ * asymmetric,
    });
  }
  const pushCoreVertex = (point: Vec3Tuple): void => {
    const normal = crownSurfaceNormalAt(point);
    const heightT = clamp((point.y - crownBaseY) / Math.max(0.001, crownDepth), 0, 1);
    const coreMottle = (valueNoise2(point.x * 2.85 + point.y * 0.63, point.z * 2.65 - point.y * 0.41) - 0.5) * 0.1;
    const vertexTone = clamp(0.47 + heightT * 0.12 + coreMottle, 0.475, 0.62);
    pushVec(positions, point);
    pushVec(normals, normal);
    colors.push(vertexTone * 0.985, vertexTone, vertexTone * 0.95);
    // Sample the backed center of the procedural leaf texture. The core is an
    // occluder seen through small separations, not another silhouette card.
    uvs.push(
      clamp(0.5 + (point.x / Math.max(0.001, crownRadiusX)) * 0.09, 0.41, 0.59),
      clamp(0.55 + (point.z / Math.max(0.001, crownRadiusZ)) * 0.075, 0.4, 0.7),
    );
    leafMeta.push(-0.42, 0.035, 0.18, 0);
    leafCenters.push(0, crownCenterY, 0, Math.max(crownRadiusX, crownRadiusZ) * 0.44);
    pushVec(leafNormals, normal);
  };
  const pushCoreTriangle = (a: Vec3Tuple, b: Vec3Tuple, c: Vec3Tuple): void => {
    pushCoreVertex(a);
    pushCoreVertex(b);
    pushCoreVertex(c);
  };
  for (let segment = 0; segment < CANOPY_CORE_CARD_SLOTS; segment += 1) {
    const next = (segment + 1) % CANOPY_CORE_CARD_SLOTS;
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
