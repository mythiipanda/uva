import * as THREE from "three";
import type { WorldMaterials } from "../../render/materials";
import { buildGeometry, colorRGB, createSink, pushQuadHex, pushTri, type GeometrySink } from "../../render/merge";
import type { TerrainSampler } from "../terrain-sampler";

/**
 * Evidence basis for the Memorial to Enslaved Laborers reconstruction.
 *
 * Measured / directly published:
 * - Höweler + Yoon's project record places the 2020 memorial in the Triangle of
 *   Grass east of the Rotunda, gives a 6,155 sf project extent, and identifies
 *   concentric granite rings: a circular gathering ground, water/timeline table,
 *   concave memory wall, and textured convex outer wall.
 * - The University design description as republished in public reference records
 *   identifies local Virginia Mist granite, a broken-ring form symbolizing broken
 *   shackles, and an approximately 80 ft (24.384 m) ring diameter echoing the
 *   Rotunda.
 * - The architect's site section and photographs show the ring embedded in sloping
 *   terrain, low near its opening and rising into a sweeping curved wall.
 *
 * Derived:
 * - Wall radii, taper profile, opening width, base thickness, and the spacing of
 *   exterior stone flutes are proportioned from the architect's published aerial,
 *   isometric, site-section, and walking-scale photographs.
 *
 * Inferred abstraction:
 * - Individual names, dates, the liberation timeline, and Eto Otitigbe's Isabella
 *   Gibbons eye portrait are intentionally not reproduced as readable text or
 *   artwork. Dark dash-like memory marks and dense linear stone fluting are
 *   respectful scale abstractions only, not transcriptions.
 */
export const MEMORIAL_ENSLAVED_LABORERS_EVIDENCE = {
  measured: [
    "approximately 80 ft / 24.384 m broken-ring diameter",
    "local Virginia Mist granite material",
    "concentric gathering circle, water/timeline table, concave memory wall, textured convex outer wall",
    "Triangle of Grass valley site east of the Rotunda; 6,155 sf project extent; completed 2020",
  ],
  derived: [
    "wall thickness, tapered sweeping height, broad sloped exterior section, and opening width derived from published architect photographs and diagrams",
    "inscription field rising the full wall height in tall zones derived from the architect's published essential isometric (layer 3: inner wall inscribed names and memory marks)",
    "south threshold alignment derived from the published aerial plan and the production path adjacency",
  ],
  inferred: [
    "non-textual memory dashes abstract the documented names/memory-mark field without inventing names",
    "regular geometric flutes abstract the textured granite finish and do not reproduce the Isabella Gibbons portrait artwork",
  ],
  sources: [
    "https://www.howeleryoon.com/work/36/memorial-to-enslaved-laborers-at-uva",
    "https://www.howeleryoon.com/images/02.P.04_UVA_EssentialIsometric.jpg",
    "https://www.howeleryoon.com/images/2018_1_24_Site_Section_AA.jpg",
    "https://web.archive.org/web/20200724065538/https://www2.virginia.edu/slaverymemorial/design.html",
    "https://en.wikipedia.org/wiki/Memorial_to_Enslaved_Laborers",
  ],
} as const;

export const MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS = {
  measuredRingDiameterMeters: 24.384,
  outerBaseRadius: 12.19,
  outerTopRadius: 10.48,
  innerWallRadius: 9.78,
  gatheringCircleRadius: 8.52,
  apronOuterRadius: 13.15,
  waterRingInnerRadius: 8.93,
  waterRingOuterRadius: 9.48,
  openingCenterRadians: Math.PI / 2,
  openingAngleDegrees: 39,
  minimumWallHeightMeters: 0.62,
  maximumWallHeightMeters: 2.86,
  wallBaseEmbedMeters: 0.16,
  wallSkirtDepthMeters: 0.72,
  surfaceLiftMeters: 0.055,
} as const;

const D = MEMORIAL_ENSLAVED_LABORERS_DIMENSIONS;
const TAU = Math.PI * 2;
const WALL_SEGMENTS = 112;
const GROUND_SEGMENTS = 72;
const WATER_SEGMENTS = 96;

const VIRGINIA_MIST = 0x626c6f;
const VIRGINIA_MIST_LIGHT = 0x788284;
const VIRGINIA_MIST_DARK = 0x3c4649;
const MEMORY_MARK = 0x273235;
const WATER_DARK = 0x17262d;
const GATHERING_GRASS = 0x4f783f;
const THRESHOLD_STONE = 0x817e74;
const CUT_STONE = 0x6f787a;

type Point3 = [number, number, number];

function polar(radius: number, angle: number, y: number): Point3 {
  return [radius * Math.cos(angle), y, radius * Math.sin(angle)];
}

function angularDistance(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
}

function openingAngleRadians(): number {
  return (D.openingAngleDegrees * Math.PI) / 180;
}

function wallArcStart(): number {
  return D.openingCenterRadians + openingAngleRadians() / 2;
}

function wallArcSpan(): number {
  return TAU - openingAngleRadians();
}

export function memorialWallHeightAt(angle: number): number {
  const oppositeOpening = D.openingCenterRadians + Math.PI;
  const distance = angularDistance(angle, oppositeOpening);
  const rise = (1 + Math.cos(distance)) / 2;
  return D.minimumWallHeightMeters + (D.maximumWallHeightMeters - D.minimumWallHeightMeters) * Math.pow(Math.max(0, rise), 1.18);
}

function deterministic01(index: number, salt: number): number {
  const value = Math.sin(index * 127.1 + salt * 311.7) * 43758.5453123;
  return value - Math.floor(value);
}

function pushTriHex(
  sink: GeometrySink,
  a: Point3,
  b: Point3,
  c: Point3,
  normal: readonly number[],
  hex: number,
  tint = 1,
): void {
  const abx = b[0] - a[0];
  const aby = b[1] - a[1];
  const abz = b[2] - a[2];
  const acx = c[0] - a[0];
  const acy = c[1] - a[1];
  const acz = c[2] - a[2];
  const crossX = aby * acz - abz * acy;
  const crossY = abz * acx - abx * acz;
  const crossZ = abx * acy - aby * acx;
  const flip = crossX * normal[0]! + crossY * normal[1]! + crossZ * normal[2]! < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) {
    pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], normal[0]!, normal[1]!, normal[2]!, r * tint, g * tint, bl * tint);
  } else {
    pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], normal[0]!, normal[1]!, normal[2]!, r * tint, g * tint, bl * tint);
  }
}

interface MemorialSampler {
  rawGround(x: number, z: number): number;
  surface(x: number, z: number): number;
}

function createMemorialSampler(cx: number, cz: number, terrain?: TerrainSampler): MemorialSampler {
  const centerY = terrain?.sampleHeight(cx, cz) ?? 0;
  const rawGround = (x: number, z: number): number => {
    if (!terrain) return 0;
    return terrain.sampleHeight(cx + x, cz + z) - centerY;
  };
  return {
    rawGround,
    surface: (x, z) => rawGround(x, z) + D.surfaceLiftMeters,
  };
}

interface WallProfile {
  baseY: number;
  skirtY: number;
  topY: number;
}

function wallProfileAt(angle: number, sampler: MemorialSampler): WallProfile {
  const x = D.outerBaseRadius * Math.cos(angle);
  const z = D.outerBaseRadius * Math.sin(angle);
  const ground = sampler.rawGround(x, z);
  return {
    baseY: ground - D.wallBaseEmbedMeters,
    skirtY: ground - D.wallBaseEmbedMeters - D.wallSkirtDepthMeters,
    topY: ground + memorialWallHeightAt(angle),
  };
}

function wallAngle(index: number): number {
  return wallArcStart() + (wallArcSpan() * index) / WALL_SEGMENTS;
}

function pushOuterSlopedWall(sink: GeometrySink, sampler: MemorialSampler): void {
  for (let i = 0; i < WALL_SEGMENTS; i += 1) {
    const a0 = wallAngle(i);
    const a1 = wallAngle(i + 1);
    const p0 = wallProfileAt(a0, sampler);
    const p1 = wallProfileAt(a1, sampler);
    const tint = 0.94 + deterministic01(i, 1) * 0.09;

    // Three equal flute bays per stone panel. The narrow leading strip of each
    // bay is a coplanar dark groove rather than an overlapping decal, so glancing
    // views get construction rhythm without z-fighting.
    for (let flute = 0; flute < 3; flute += 1) {
      const f0 = flute / 3;
      const grooveEnd = f0 + 0.042;
      const f1 = (flute + 1) / 3;
      const strips: readonly [number, number, number, number][] = [
        [f0, grooveEnd, VIRGINIA_MIST_DARK, 0.9],
        [grooveEnd, f1, VIRGINIA_MIST, tint],
      ];
      for (const [sf0, sf1, hex, stripTint] of strips) {
        const aa0 = a0 + (a1 - a0) * sf0;
        const aa1 = a0 + (a1 - a0) * sf1;
        const pa0 = wallProfileAt(aa0, sampler);
        const pa1 = wallProfileAt(aa1, sampler);
        const mid = (aa0 + aa1) / 2;
        const radialX = Math.cos(mid);
        const radialZ = Math.sin(mid);
        pushQuadHex(
          sink,
          polar(D.outerBaseRadius, aa0, pa0.baseY),
          polar(D.outerBaseRadius, aa1, pa1.baseY),
          polar(D.outerTopRadius, aa1, pa1.topY),
          polar(D.outerTopRadius, aa0, pa0.topY),
          [radialX * 0.72, 0.69, radialZ * 0.72],
          hex,
          stripTint,
        );
      }
    }

    const innerBase0 = p0.baseY - 0.08;
    const innerBase1 = p1.baseY - 0.08;
    const mid = (a0 + a1) / 2;
    const inwardX = -Math.cos(mid);
    const inwardZ = -Math.sin(mid);
    pushQuadHex(
      sink,
      polar(D.innerWallRadius, a0, innerBase0),
      polar(D.innerWallRadius, a1, innerBase1),
      polar(D.innerWallRadius, a1, p1.topY),
      polar(D.innerWallRadius, a0, p0.topY),
      [inwardX, 0, inwardZ],
      VIRGINIA_MIST,
      0.9 + deterministic01(i, 2) * 0.08,
    );
    pushQuadHex(
      sink,
      polar(D.innerWallRadius, a0, p0.topY),
      polar(D.innerWallRadius, a1, p1.topY),
      polar(D.outerTopRadius, a1, p1.topY),
      polar(D.outerTopRadius, a0, p0.topY),
      [0, 1, 0],
      VIRGINIA_MIST_LIGHT,
      0.94 + deterministic01(i, 3) * 0.07,
    );
    pushQuadHex(
      sink,
      polar(D.outerBaseRadius, a0, p0.skirtY),
      polar(D.outerBaseRadius, a1, p1.skirtY),
      polar(D.outerBaseRadius, a1, p1.baseY),
      polar(D.outerBaseRadius, a0, p0.baseY),
      [Math.cos(mid), 0, Math.sin(mid)],
      VIRGINIA_MIST_DARK,
      0.88,
    );
  }
}

function pushWallEndCap(sink: GeometrySink, sampler: MemorialSampler, angle: number, normalSign: 1 | -1): void {
  const profile = wallProfileAt(angle, sampler);
  const tangentX = -Math.sin(angle) * normalSign;
  const tangentZ = Math.cos(angle) * normalSign;
  pushQuadHex(
    sink,
    polar(D.innerWallRadius, angle, profile.baseY - 0.08),
    polar(D.innerWallRadius, angle, profile.topY),
    polar(D.outerTopRadius, angle, profile.topY),
    polar(D.outerBaseRadius, angle, profile.baseY),
    [tangentX, 0, tangentZ],
    CUT_STONE,
    0.94,
  );
  pushQuadHex(
    sink,
    polar(D.outerBaseRadius, angle, profile.skirtY),
    polar(D.outerBaseRadius, angle, profile.baseY),
    polar(D.innerWallRadius, angle, profile.baseY - 0.08),
    polar(D.innerWallRadius, angle, profile.skirtY),
    [tangentX, 0, tangentZ],
    VIRGINIA_MIST_DARK,
    0.9,
  );
}

function waterAngle(index: number): number {
  return wallArcStart() + (wallArcSpan() * index) / WATER_SEGMENTS;
}

function pushAnnularPrism(
  sink: GeometrySink,
  sampler: MemorialSampler,
  innerRadius: number,
  outerRadius: number,
  height: number,
): void {
  for (let i = 0; i < WATER_SEGMENTS; i += 1) {
    const a0 = waterAngle(i);
    const a1 = waterAngle(i + 1);
    const midRadius = (innerRadius + outerRadius) / 2;
    const x0 = midRadius * Math.cos(a0);
    const z0 = midRadius * Math.sin(a0);
    const x1 = midRadius * Math.cos(a1);
    const z1 = midRadius * Math.sin(a1);
    const base0 = sampler.surface(x0, z0) - 0.01;
    const base1 = sampler.surface(x1, z1) - 0.01;
    const top0 = base0 + height;
    const top1 = base1 + height;
    const mid = (a0 + a1) / 2;
    const tint = 0.94 + deterministic01(i, 4) * 0.08;

    pushQuadHex(
      sink,
      polar(outerRadius, a0, base0),
      polar(outerRadius, a1, base1),
      polar(outerRadius, a1, top1),
      polar(outerRadius, a0, top0),
      [Math.cos(mid), 0, Math.sin(mid)],
      VIRGINIA_MIST,
      tint,
    );
    pushQuadHex(
      sink,
      polar(innerRadius, a0, base0),
      polar(innerRadius, a1, base1),
      polar(innerRadius, a1, top1),
      polar(innerRadius, a0, top0),
      [-Math.cos(mid), 0, -Math.sin(mid)],
      VIRGINIA_MIST,
      tint * 0.94,
    );

    const waterInner = innerRadius + 0.19;
    const waterOuter = outerRadius - 0.16;
    pushQuadHex(
      sink,
      polar(innerRadius, a0, top0),
      polar(innerRadius, a1, top1),
      polar(waterInner, a1, top1),
      polar(waterInner, a0, top0),
      [0, 1, 0],
      VIRGINIA_MIST_LIGHT,
      tint,
    );
    pushQuadHex(
      sink,
      polar(waterInner, a0, top0 + 0.008),
      polar(waterInner, a1, top1 + 0.008),
      polar(waterOuter, a1, top1 + 0.008),
      polar(waterOuter, a0, top0 + 0.008),
      [0, 1, 0],
      WATER_DARK,
      0.92,
    );
    pushQuadHex(
      sink,
      polar(waterOuter, a0, top0),
      polar(waterOuter, a1, top1),
      polar(outerRadius, a1, top1),
      polar(outerRadius, a0, top0),
      [0, 1, 0],
      VIRGINIA_MIST_LIGHT,
      tint,
    );

    // Sparse abstract timeline registration marks. They carry rhythm only; no
    // dates or inscription content are invented.
    if (i % 6 === 0) {
      const markWidth = (a1 - a0) * 0.18;
      const am = mid - markWidth / 2;
      const bm = mid + markWidth / 2;
      pushQuadHex(
        sink,
        polar(waterOuter + 0.025, am, top0 + 0.014),
        polar(waterOuter + 0.025, bm, top1 + 0.014),
        polar(outerRadius - 0.025, bm, top1 + 0.014),
        polar(outerRadius - 0.025, am, top0 + 0.014),
        [0, 1, 0],
        MEMORY_MARK,
        0.88,
      );
    }
  }
}

function pushGatheringGround(sink: GeometrySink, sampler: MemorialSampler): void {
  const rings = [0.8, 3.1, 5.8, D.gatheringCircleRadius];
  const centerY = sampler.surface(0, 0);
  for (let i = 0; i < GROUND_SEGMENTS; i += 1) {
    const a0 = (TAU * i) / GROUND_SEGMENTS;
    const a1 = (TAU * (i + 1)) / GROUND_SEGMENTS;
    const p0 = polar(rings[0]!, a0, sampler.surface(rings[0]! * Math.cos(a0), rings[0]! * Math.sin(a0)));
    const p1 = polar(rings[0]!, a1, sampler.surface(rings[0]! * Math.cos(a1), rings[0]! * Math.sin(a1)));
    pushTriHex(sink, [0, centerY, 0], p0, p1, [0, 1, 0], GATHERING_GRASS, 0.94 + deterministic01(i, 5) * 0.08);
    for (let ring = 0; ring < rings.length - 1; ring += 1) {
      const r0 = rings[ring]!;
      const r1 = rings[ring + 1]!;
      pushQuadHex(
        sink,
        polar(r0, a0, sampler.surface(r0 * Math.cos(a0), r0 * Math.sin(a0))),
        polar(r0, a1, sampler.surface(r0 * Math.cos(a1), r0 * Math.sin(a1))),
        polar(r1, a1, sampler.surface(r1 * Math.cos(a1), r1 * Math.sin(a1))),
        polar(r1, a0, sampler.surface(r1 * Math.cos(a0), r1 * Math.sin(a0))),
        [0, 1, 0],
        GATHERING_GRASS,
        0.94 + deterministic01(i + ring * 19, 6) * 0.08,
      );
    }
  }
}

function pushApronAndThreshold(sink: GeometrySink, sampler: MemorialSampler): void {
  for (let i = 0; i < GROUND_SEGMENTS; i += 1) {
    const a0 = (TAU * i) / GROUND_SEGMENTS;
    const a1 = (TAU * (i + 1)) / GROUND_SEGMENTS;
    const r0 = D.outerBaseRadius - 0.08;
    const r1 = D.apronOuterRadius;
    pushQuadHex(
      sink,
      polar(r0, a0, sampler.surface(r0 * Math.cos(a0), r0 * Math.sin(a0)) - 0.006),
      polar(r0, a1, sampler.surface(r0 * Math.cos(a1), r0 * Math.sin(a1)) - 0.006),
      polar(r1, a1, sampler.surface(r1 * Math.cos(a1), r1 * Math.sin(a1)) - 0.006),
      polar(r1, a0, sampler.surface(r1 * Math.cos(a0), r1 * Math.sin(a0)) - 0.006),
      [0, 1, 0],
      THRESHOLD_STONE,
      0.9 + deterministic01(i, 7) * 0.07,
    );
  }

  const center = D.openingCenterRadians;
  const radialX = Math.cos(center);
  const radialZ = Math.sin(center);
  const tangentX = -Math.sin(center);
  const tangentZ = Math.cos(center);
  const stations = [8.35, 10.1, 12.2, 15.2];
  for (let i = 0; i < stations.length - 1; i += 1) {
    for (const side of [-1, 1]) {
      const r0 = stations[i]!;
      const r1 = stations[i + 1]!;
      const half0 = 1.25 + r0 * 0.095;
      const half1 = 1.25 + r1 * 0.095;
      const point = (radius: number, lateral: number): Point3 => {
        const x = radialX * radius + tangentX * lateral;
        const z = radialZ * radius + tangentZ * lateral;
        return [x, sampler.surface(x, z) + 0.006, z];
      };
      const l0 = side * half0;
      const l1 = side * half1;
      pushQuadHex(
        sink,
        point(r0, l0),
        point(r1, l1),
        point(r1, 0),
        point(r0, 0),
        [0, 1, 0],
        THRESHOLD_STONE,
        0.96,
      );
    }
  }
}

function pushMemoryMarks(sink: GeometrySink, sampler: MemorialSampler): void {
  const rows = [0.76, 1.0, 1.24, 1.48, 1.72, 1.96, 2.2, 2.44];
  const markCount = 168;
  for (let i = 0; i < markCount; i += 1) {
    const angle = wallArcStart() + (wallArcSpan() * (i + 0.5)) / markCount;
    const wallTop = wallProfileAt(angle, sampler).topY;
    const radialX = Math.cos(angle);
    const radialZ = Math.sin(angle);
    const ground = sampler.rawGround(radialX * D.innerWallRadius, radialZ * D.innerWallRadius);
    for (const [rowIndex, row] of rows.entries()) {
      const y = ground + row;
      if (y > wallTop - 0.24) continue;
      const presence = deterministic01(i, 10 + rowIndex);
      if (presence < 0.38) continue;
      const widthMeters = 0.055 + deterministic01(i, 20 + rowIndex) * 0.095;
      const halfAngle = widthMeters / (2 * D.innerWallRadius);
      const height = 0.014 + deterministic01(i, 30 + rowIndex) * 0.014;
      const radius = D.innerWallRadius - 0.014;
      pushQuadHex(
        sink,
        polar(radius, angle - halfAngle, y - height / 2),
        polar(radius, angle + halfAngle, y - height / 2),
        polar(radius, angle + halfAngle, y + height / 2),
        polar(radius, angle - halfAngle, y + height / 2),
        [-radialX, 0, -radialZ],
        MEMORY_MARK,
        0.82,
      );
    }
  }
}

export function buildMemorialEnslavedLaborersLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const sampler = createMemorialSampler(cx, cz, terrain);
  const solid = createSink();

  pushApronAndThreshold(solid, sampler);
  pushGatheringGround(solid, sampler);
  pushOuterSlopedWall(solid, sampler);
  pushWallEndCap(solid, sampler, wallArcStart(), -1);
  pushWallEndCap(solid, sampler, wallArcStart() + wallArcSpan(), 1);
  pushAnnularPrism(solid, sampler, D.waterRingInnerRadius, D.waterRingOuterRadius, 0.34);
  pushMemoryMarks(solid, sampler);

  const body = new THREE.Mesh(buildGeometry(solid), materials.solid);
  body.name = "landmark-memorial-to-enslaved-laborers-body";
  body.castShadow = true;
  body.receiveShadow = true;

  const landmark = new THREE.Group();
  landmark.name = "landmark-memorial-to-enslaved-laborers";
  landmark.add(body);
  landmark.userData.features = {
    brokenCircularStoneEnclosure: true,
    measuredRingDiameterMeters: D.measuredRingDiameterMeters,
    virginiaMistGranite: true,
    texturedConvexOuterWall: true,
    concaveMemoryWall: true,
    abstractMemoryMarksNoReadableNames: true,
    circularGatheringGround: true,
    waterTimelineTableAbstracted: true,
    southThresholdOpening: true,
    terrainConformingContact: terrain !== undefined,
    taperedWallHeightMeters: [D.minimumWallHeightMeters, D.maximumWallHeightMeters],
    openingAngleDegrees: D.openingAngleDegrees,
    isabellaGibbonsPortraitAbstractedNotReproduced: true,
    measuredFacade: false,
  };
  landmark.userData.evidenceQuality = "measured-ring-and-elements-derived-profile-inferred-surface-abstraction";
  landmark.userData.evidenceSources = [...MEMORIAL_ENSLAVED_LABORERS_EVIDENCE.sources];
  landmark.userData.evidenceNotes = {
    measured: [...MEMORIAL_ENSLAVED_LABORERS_EVIDENCE.measured],
    derived: [...MEMORIAL_ENSLAVED_LABORERS_EVIDENCE.derived],
    inferred: [...MEMORIAL_ENSLAVED_LABORERS_EVIDENCE.inferred],
  };
  landmark.userData.triangleBudget = {
    solid: solid.triangleCount,
    glazing: 0,
    total: solid.triangleCount,
  };
  landmark.position.set(cx, 0, cz);
  group.add(landmark);
}
