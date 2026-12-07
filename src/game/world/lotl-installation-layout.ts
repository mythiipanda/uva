import type { WorldSnapshot } from "@/types/world";
import { axisCoords, axisPoint, axisYaw, lawnAxis } from "./lawn";
import { buildLawnSection, sampleLongitudinalCenterline } from "./lawn-section";
import { ROTUNDA_SOUTH_PORTICO_MODEL, ROTUNDA_VERTICAL_PROPORTIONS } from "./landmarks/rotunda";
import type { TerrainSampler } from "./terrain-sampler";

export type LotlPoint = [number, number, number];
export type LotlEvidenceClass = "measured" | "derived" | "inferred" | "authored";
export type LotlZone = "east-railing" | "west-railing" | "rotunda-south" | "rotunda-dome";
export type LotlMiniRunFamily = "railing-mini-lights" | "column-mini-lights";
export type LotlRopeRunFamily = "dome-rope-light" | "portico-rope-light";

export interface LotlEvidence {
  placement: LotlEvidenceClass;
  routing: LotlEvidenceClass;
  density?: LotlEvidenceClass;
  /** Citations supporting the installation family/visual read, not the authored geometric simplification. */
  sourceRefs: string[];
  note: string;
}

export interface LotlEvidenceSource {
  id: string;
  title: string;
  publisher: string;
  url: string;
  kind: "article" | "photo";
  observed: string[];
}

export interface LotlMiniRun {
  id: string;
  family: LotlMiniRunFamily;
  zone: LotlZone;
  centerline: LotlPoint[];
  bulbSpacingMeters: number;
  evidence: LotlEvidence;
}

export interface LotlRopeRun {
  id: string;
  family: LotlRopeRunFamily;
  zone: LotlZone;
  centerline: LotlPoint[];
  diameterMeters: number;
  evidence: LotlEvidence;
}

export interface LotlInstallationLayout {
  sources: LotlEvidenceSource[];
  miniRuns: LotlMiniRun[];
  ropeRuns: LotlRopeRun[];
  totals: {
    railingLengthMeters: number;
    columnWrapLengthMeters: number;
    domeRopeLengthMeters: number;
    porticoRopeLengthMeters: number;
    ropeLengthMeters: number;
    highDensityBulbCount: number;
  };
}

const LAWN_RAIL_T0 = 12;
const LAWN_RAIL_T1 = 198;
const LAWN_RAIL_SAMPLE_STEP = 1.25;
const LAWN_RAIL_TOP_HEIGHT = 4.48;
const MINI_LIGHT_SPACING = 0.105;
const COLUMN_WRAP_PITCH = 2.05;
const DOME_PROUD_OFFSET = 0.07;
/**
 * Authored visual proxy, not measured hardware: 36 mm keeps the simplified
 * rope silhouette legible at walking scale while remaining much subordinate to
 * the warm nighttime emission. The citations do not measure rope diameter.
 */
export const LOTL_ROPE_LIGHT_DIAMETER_METERS = 0.036;
const ROPE_LIGHT_DIMENSION_NOTE = "Rendered rope diameter is an authored 36 mm low-poly visual proxy, not a measured hardware dimension.";

export const LOTL_EVIDENCE_SOURCES: LotlEvidenceSource[] = [
  {
    id: "uva-today-2016-lighting-of-the-lawn",
    title: "Lighting of the Lawn 2016: An Evening of Lights, Music, Dance and Inclusivity",
    publisher: "UVA Today / University Communications",
    url: "https://archive.news.virginia.edu/content/lighting-lawn-2016-evening-lights-music-dance-and-inclusivity/",
    kind: "article",
    observed: [
      "Annual December tradition since 2001",
      "Evening illumination of the Rotunda and surrounding Academical Village",
      "2016 ceremony scheduled from 7 to 10 p.m.",
    ],
  },
  {
    id: "uva-today-2016-lighting-header-photo",
    title: "Lighting of the Lawn 2016 header photograph",
    publisher: "UVA Today / University Communications",
    url: "https://archive.news.virginia.edu/images/lighting-lawn-2016-evening-lights-music-dance-and-inclusivity-header.jpg",
    kind: "photo",
    observed: [
      "Warm light strings outlining the Rotunda portico, columns, pediment, and dome silhouette",
      "Warm lights continuing along the adjacent Academical Village colonnade/pavilion edges",
      "A nighttime event installation appearance; the photograph does not establish year-round permanence",
    ],
  },
];

const LOTL_SOURCE_REFS = LOTL_EVIDENCE_SOURCES.map((source) => source.id);

export function distance3(a: LotlPoint, b: LotlPoint): number {
  return Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
}

export function polylineLength3(points: readonly LotlPoint[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) length += distance3(points[index - 1]!, points[index]!);
  return length;
}

export function resamplePolyline3(points: readonly LotlPoint[], spacing: number): LotlPoint[] {
  if (points.length < 2 || spacing <= 0) return points.map((point) => [...point] as LotlPoint);
  const totalLength = polylineLength3(points);
  if (totalLength <= 0) return [[...points[0]!] as LotlPoint];
  const output: LotlPoint[] = [[...points[0]!] as LotlPoint];
  let target = spacing;
  let traversed = 0;
  for (let index = 1; index < points.length; index += 1) {
    const start = points[index - 1]!;
    const end = points[index]!;
    const segmentLength = distance3(start, end);
    if (segmentLength <= 0) continue;
    const segmentEnd = traversed + segmentLength;
    while (target <= segmentEnd + 1e-7) {
      const t = (target - traversed) / segmentLength;
      output.push([
        start[0] + (end[0] - start[0]) * t,
        start[1] + (end[1] - start[1]) * t,
        start[2] + (end[2] - start[2]) * t,
      ]);
      target += spacing;
    }
    traversed = segmentEnd;
  }
  const last = points[points.length - 1]!;
  const tailGap = distance3(output[output.length - 1]!, last);
  if (tailGap > spacing * 0.28) output.push([...last] as LotlPoint);
  return output;
}

function deterministicPhase(seed: string): number {
  let hash = 2166136261;
  for (let index = 0; index < seed.length; index += 1) {
    hash ^= seed.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 6283) / 1000;
}

function makeHelix(
  id: string,
  zone: LotlZone,
  centerX: number,
  centerZ: number,
  radius: number,
  y0: number,
  y1: number,
  handedness: 1 | -1,
  toWorld: (x: number, y: number, z: number) => LotlPoint,
): LotlMiniRun {
  const points: LotlPoint[] = [];
  const phase = deterministicPhase(id);
  const verticalStep = 0.055;
  const steps = Math.max(8, Math.ceil((y1 - y0) / verticalStep));
  for (let index = 0; index <= steps; index += 1) {
    const y = y0 + ((y1 - y0) * index) / steps;
    const angle = phase + handedness * ((y - y0) / COLUMN_WRAP_PITCH) * Math.PI * 2;
    points.push(toWorld(centerX + Math.sin(angle) * radius, y, centerZ + Math.cos(angle) * radius));
  }
  return {
    id,
    family: "column-mini-lights",
    zone,
    centerline: points,
    bulbSpacingMeters: MINI_LIGHT_SPACING,
    evidence: {
      placement: "measured",
      routing: "inferred",
      density: "derived",
      sourceRefs: LOTL_SOURCE_REFS,
      note: "Column wrapping is evidenced in the cited Rotunda photograph; helical pitch and strand handedness are authored because exact pitch is not established by the citation.",
    },
  };
}

function domeSurfacePoint(
  angle: number,
  theta: number,
  proudOffset: number,
  toWorld: (x: number, y: number, z: number) => LotlPoint,
): LotlPoint {
  const dome = ROTUNDA_VERTICAL_PROPORTIONS.dome;
  const ringRadius = Math.cos(theta) * dome.radius;
  const horizontalX = Math.sin(angle) * ringRadius;
  const horizontalZ = Math.cos(angle) * ringRadius;
  const domeRise = dome.crownY - dome.springingY;
  const y = dome.springingY + Math.sin(theta) * domeRise;
  const nx = (Math.sin(angle) * Math.cos(theta)) / Math.max(dome.radius, 0.001);
  const ny = Math.sin(theta) / Math.max(domeRise, 0.001);
  const nz = (Math.cos(angle) * Math.cos(theta)) / Math.max(dome.radius, 0.001);
  const normalLength = Math.hypot(nx, ny, nz) || 1;
  return toWorld(
    horizontalX + (nx / normalLength) * proudOffset,
    y + (ny / normalLength) * proudOffset,
    horizontalZ + (nz / normalLength) * proudOffset,
  );
}

export function buildLotlInstallationLayout(world: WorldSnapshot, terrain: TerrainSampler): LotlInstallationLayout | null {
  const axis = lawnAxis(world);
  const section = buildLawnSection(world, terrain);
  const rotunda = world.landmarks.find((landmark) => landmark.id === "rotunda");
  if (!axis || !section || !rotunda) return null;

  const miniRuns: LotlMiniRun[] = [];
  const ropeRuns: LotlRopeRun[] = [];

  for (const side of [-1, 1] as const) {
    const line = section.colonnadePaths[side];
    if (!line || line.points.length < 2) continue;
    const centerline = sampleLongitudinalCenterline(line, axis, LAWN_RAIL_T0, LAWN_RAIL_T1, LAWN_RAIL_SAMPLE_STEP).map((point) => {
      const coords = axisCoords(axis, point[0], point[1]);
      const outer = axisPoint(axis, coords.t, coords.l - side * 1.5);
      return [outer[0], terrain.sampleHeight(outer[0], outer[1]) + LAWN_RAIL_TOP_HEIGHT, outer[1]] as LotlPoint;
    });
    miniRuns.push({
      id: side < 0 ? "west-chinese-railing-string" : "east-chinese-railing-string",
      family: "railing-mini-lights",
      zone: side < 0 ? "west-railing" : "east-railing",
      centerline,
      bulbSpacingMeters: MINI_LIGHT_SPACING,
      evidence: {
        placement: "measured",
        routing: "measured",
        density: "derived",
        sourceRefs: LOTL_SOURCE_REFS,
        note: "Continuous building-attached mini-light lines follow the measured colonnade balcony/Chinese-railing edge; bulb spacing is derived visually from the cited photographic density, not measured onsite.",
      },
    });
  }

  const yaw = axisYaw(axis);
  const cosYaw = Math.cos(yaw);
  const sinYaw = Math.sin(yaw);
  const centerX = rotunda.position[0];
  const centerZ = rotunda.position[1];
  const baseY = section.rotunda.bottomElevation;
  const toWorld = (x: number, y: number, z: number): LotlPoint => [
    centerX + x * cosYaw + z * sinYaw,
    baseY + y,
    centerZ - x * sinYaw + z * cosYaw,
  ];

  const proportions = ROTUNDA_VERTICAL_PROPORTIONS;
  const terraceY = proportions.podium.terraceY;
  const columnY0 = terraceY + 0.54;
  const columnY1 = terraceY + proportions.portico.columnHeight - 0.72;
  const frontZ = ROTUNDA_SOUTH_PORTICO_MODEL.z + ROTUNDA_SOUTH_PORTICO_MODEL.frontColumnZOffset;
  const returnZ = ROTUNDA_SOUTH_PORTICO_MODEL.z + ROTUNDA_SOUTH_PORTICO_MODEL.returnColumnZOffset;
  const columnAnchors: Array<{ id: string; x: number; z: number; radius: number }> = [];
  ROTUNDA_SOUTH_PORTICO_MODEL.columnXs.forEach((x, index) => {
    columnAnchors.push({ id: `south-front-${index + 1}`, x, z: frontZ, radius: ROTUNDA_SOUTH_PORTICO_MODEL.frontColumnRadius });
  });
  columnAnchors.push({ id: "south-return-west", x: -6.55, z: returnZ, radius: ROTUNDA_SOUTH_PORTICO_MODEL.returnColumnRadius });
  columnAnchors.push({ id: "south-return-east", x: 6.55, z: returnZ, radius: ROTUNDA_SOUTH_PORTICO_MODEL.returnColumnRadius });

  columnAnchors.forEach((anchor, index) => {
    miniRuns.push(makeHelix(
      `rotunda-south-column-${anchor.id}`,
      "rotunda-south",
      anchor.x,
      anchor.z,
      anchor.radius + 0.055,
      columnY0,
      columnY1,
      index % 2 === 0 ? 1 : -1,
      toWorld,
    ));
  });

  const entablatureY = proportions.portico.entablatureTopY - 0.04;
  const porticoFrontZ = ROTUNDA_SOUTH_PORTICO_MODEL.z + 3.23;
  const porticoRuns: Array<{ id: string; points: LotlPoint[]; note: string }> = [
    {
      id: "rotunda-south-entablature-front",
      points: [
        toWorld(-8.48, entablatureY, porticoFrontZ),
        toWorld(8.48, entablatureY, porticoFrontZ),
      ],
      note: "South portico edge lighting is evidenced; exact strand attachment point on the entablature is inferred.",
    },
    {
      id: "rotunda-south-pediment-west-slope",
      points: [
        toWorld(-8.28, proportions.portico.entablatureTopY + 0.05, porticoFrontZ - 0.12),
        toWorld(0, proportions.portico.pedimentApexY - 0.12, porticoFrontZ - 0.12),
      ],
      note: "Pediment outline is evidenced; simplified west slope follows the authored pediment silhouette.",
    },
    {
      id: "rotunda-south-pediment-east-slope",
      points: [
        toWorld(0, proportions.portico.pedimentApexY - 0.12, porticoFrontZ - 0.12),
        toWorld(8.28, proportions.portico.entablatureTopY + 0.05, porticoFrontZ - 0.12),
      ],
      note: "Pediment outline is evidenced; simplified east slope follows the authored pediment silhouette.",
    },
  ];
  for (const run of porticoRuns) {
    ropeRuns.push({
      id: run.id,
      family: "portico-rope-light",
      zone: "rotunda-south",
      centerline: run.points,
      diameterMeters: LOTL_ROPE_LIGHT_DIAMETER_METERS,
      evidence: {
        placement: "measured",
        routing: "inferred",
        sourceRefs: LOTL_SOURCE_REFS,
        note: `${run.note} ${ROPE_LIGHT_DIMENSION_NOTE}`,
      },
    });
  }

  const ringTheta = 0.055;
  const ringSegments = 112;
  const ringPoints: LotlPoint[] = [];
  for (let index = 0; index <= ringSegments; index += 1) {
    ringPoints.push(domeSurfacePoint((index / ringSegments) * Math.PI * 2, ringTheta, DOME_PROUD_OFFSET, toWorld));
  }
  ropeRuns.push({
    id: "rotunda-dome-springing-ring",
    family: "dome-rope-light",
    zone: "rotunda-dome",
    centerline: ringPoints,
    diameterMeters: LOTL_ROPE_LIGHT_DIAMETER_METERS,
    evidence: {
      placement: "measured",
      routing: "inferred",
      sourceRefs: LOTL_SOURCE_REFS,
      note: `Dome rope lighting is evidenced; the continuous springing ring is an inferred route inside the authored rope-light budget. ${ROPE_LIGHT_DIMENSION_NOTE}`,
    },
  });

  const domeMeridianThetaMax = Math.acos(Math.min(1, 1.5 / proportions.dome.radius));
  const capRingRadius = 1.53;
  const capRingY = proportions.dome.crownY + 0.06;
  const capRingSegments = 32;
  const capRingPoints: LotlPoint[] = [];
  for (let index = 0; index <= capRingSegments; index += 1) {
    const angle = (index / capRingSegments) * Math.PI * 2;
    capRingPoints.push(toWorld(Math.sin(angle) * capRingRadius, capRingY, Math.cos(angle) * capRingRadius));
  }
  ropeRuns.push({
    id: "rotunda-dome-cap-ring",
    family: "dome-rope-light",
    zone: "rotunda-dome",
    centerline: capRingPoints,
    diameterMeters: LOTL_ROPE_LIGHT_DIAMETER_METERS,
    evidence: {
      placement: "measured",
      routing: "inferred",
      sourceRefs: LOTL_SOURCE_REFS,
      note: `Dome rope lighting is evidenced; the small cap ring is an inferred connector that keeps meridian ropes on the modeled dome/cap surface. ${ROPE_LIGHT_DIMENSION_NOTE}`,
    },
  });

  for (let archIndex = 0; archIndex < 4; archIndex += 1) {
    const phi = (archIndex * Math.PI) / 4;
    const halfSamples = 28;
    const points: LotlPoint[] = [];
    for (let index = 0; index <= halfSamples; index += 1) {
      points.push(domeSurfacePoint(phi, (index / halfSamples) * domeMeridianThetaMax, DOME_PROUD_OFFSET, toWorld));
    }
    for (let index = halfSamples - 1; index >= 0; index -= 1) {
      points.push(domeSurfacePoint(phi + Math.PI, (index / halfSamples) * domeMeridianThetaMax, DOME_PROUD_OFFSET, toWorld));
    }
    ropeRuns.push({
      id: `rotunda-dome-meridian-${archIndex + 1}`,
      family: "dome-rope-light",
      zone: "rotunda-dome",
      centerline: points,
      diameterMeters: LOTL_ROPE_LIGHT_DIAMETER_METERS,
      evidence: {
        placement: "measured",
        routing: "inferred",
        sourceRefs: LOTL_SOURCE_REFS,
        note: `Rope over the dome is evidenced; four diametric meridian arches are an inferred arrangement within the authored rope-length budget. ${ROPE_LIGHT_DIMENSION_NOTE}`,
      },
    });
  }

  const railingLength = miniRuns.filter((run) => run.family === "railing-mini-lights").reduce((sum, run) => sum + polylineLength3(run.centerline), 0);
  const columnWrapLength = miniRuns.filter((run) => run.family === "column-mini-lights").reduce((sum, run) => sum + polylineLength3(run.centerline), 0);
  const domeRopeLength = ropeRuns.filter((run) => run.family === "dome-rope-light").reduce((sum, run) => sum + polylineLength3(run.centerline), 0);
  const porticoRopeLength = ropeRuns.filter((run) => run.family === "portico-rope-light").reduce((sum, run) => sum + polylineLength3(run.centerline), 0);
  const miniLength = railingLength + columnWrapLength;

  return {
    sources: LOTL_EVIDENCE_SOURCES.map((source) => ({ ...source, observed: [...source.observed] })),
    miniRuns,
    ropeRuns,
    totals: {
      railingLengthMeters: railingLength,
      columnWrapLengthMeters: columnWrapLength,
      domeRopeLengthMeters: domeRopeLength,
      porticoRopeLengthMeters: porticoRopeLength,
      ropeLengthMeters: domeRopeLength + porticoRopeLength,
      highDensityBulbCount: Math.floor(miniLength / MINI_LIGHT_SPACING) + miniRuns.length,
    },
  };
}
