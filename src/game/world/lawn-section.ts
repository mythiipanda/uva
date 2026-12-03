import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import { axisCoords, axisPoint, type LawnAxis, lawnAxis } from "./lawn";
import type { TerrainSampler } from "./terrain-sampler";

/**
 * Shared physical-section model for the central Academical Village.
 *
 * The model deliberately separates measured ground (the heightfield sampler)
 * from authored architectural facts (the Rotunda stair/podium and the terrace
 * retaining edges). Rendered geometry and collision both consume these values
 * so circulation cannot drift away from what the player sees.
 */
export interface LawnTerraceEdge {
  id: string;
  t: number;
  minL: number;
  maxL: number;
  /** Modeled vertical masonry height; Jefferson's documented 42 inch drop. */
  wallHeight: number;
  /** Longitudinal circulation gaps where stairs/ramps cross the edge. */
  gaps: Array<{ centerL: number; halfWidth: number; sourceId: string }>;
}

export interface RotundaSection {
  stepCount: number;
  stepWidth: number;
  stairDepth: number;
  treadDepth: number;
  rise: number;
  riserHeight: number;
  stairStartT: number;
  stairBottomT: number;
  bottomElevation: number;
  platformElevation: number;
}

export interface LawnSection {
  axis: LawnAxis;
  minT: number;
  maxT: number;
  minL: number;
  maxL: number;
  rotunda: RotundaSection;
  terraceEdges: LawnTerraceEdge[];
  colonnadePaths: Partial<Record<-1 | 1, WorldLine>>;
}

export const ROTUNDA_STAIR = {
  count: 15,
  width: 17.1,
  depth: 8.4,
  rise: 2.1,
  startT: 15.6,
} as const;

export const ROTUNDA_WINGS = {
  width: 24.4,
  depth: 9.14,
  centerX: 23.0,
  centerT: 10.8,
} as const;

export const LAWN_TERRACE_WALL_HEIGHT = 1.067;

/** Terrace transition centers in Lawn-axis meters, reconciled from measured
 * terrain breaks and the surviving path network. They are not assumptions
 * about the projection: axis coordinates are computed from world geometry. */
export const LAWN_TERRACE_EDGE_TS = [103, 171, 213, 244] as const;

function lineAxisStats(line: WorldLine, axis: LawnAxis): { minT: number; maxT: number; minL: number; maxL: number; medianL: number; spanT: number; spanL: number } {
  const coords = line.points.map((point) => axisCoords(axis, point[0], point[1]));
  const ts = coords.map((coord) => coord.t).sort((a, b) => a - b);
  const ls = coords.map((coord) => coord.l).sort((a, b) => a - b);
  return {
    minT: ts[0]!,
    maxT: ts[ts.length - 1]!,
    minL: ls[0]!,
    maxL: ls[ls.length - 1]!,
    medianL: ls[Math.floor(ls.length / 2)]!,
    spanT: ts[ts.length - 1]! - ts[0]!,
    spanL: ls[ls.length - 1]! - ls[0]!,
  };
}

export function isLongitudinalLawnFootway(line: WorldLine, axis: LawnAxis): boolean {
  if (line.kind !== "path" || line.points.length < 8) return false;
  const stats = lineAxisStats(line, axis);
  return stats.spanT > 90 && stats.spanL < 24 && stats.maxT > 80 && stats.minT < 210 && Math.abs(stats.medianL) > 20 && Math.abs(stats.medianL) < 62;
}

export function isLawnCrossPath(line: WorldLine, axis: LawnAxis): boolean {
  if (line.kind !== "path" || line.points.length < 2) return false;
  const stats = lineAxisStats(line, axis);
  return stats.spanL > 45 && stats.spanT < 5 && stats.minT > 5 && stats.maxT < 290;
}

function lawnAreaExtents(world: WorldSnapshot, axis: LawnAxis): { minT: number; maxT: number; minL: number; maxL: number } | null {
  const explicit = world.areas.find((candidate) => candidate.id === "w339379987");
  const area = explicit ?? world.areas.filter((candidate) => candidate.kind === "grass")
    .map((candidate) => {
      const coords = candidate.outline.map((point) => axisCoords(axis, point[0], point[1]));
      const ts = coords.map((coord) => coord.t);
      const ls = coords.map((coord) => coord.l);
      return { candidate, minT: Math.min(...ts), maxT: Math.max(...ts), minL: Math.min(...ls), maxL: Math.max(...ls) };
    })
    .filter((candidate) => candidate.maxT - candidate.minT > 200 && candidate.maxL - candidate.minL > 45)
    .sort((a, b) => (b.maxT - b.minT) - (a.maxT - a.minT))[0]?.candidate;
  if (!area) return null;
  const coords = area.outline.map((point) => axisCoords(axis, point[0], point[1]));
  const ts = coords.map((coord) => coord.t);
  const ls = coords.map((coord) => coord.l);
  return { minT: Math.min(...ts), maxT: Math.max(...ts), minL: Math.min(...ls), maxL: Math.max(...ls) };
}

export function buildLawnSection(world: WorldSnapshot, terrain?: Pick<TerrainSampler, "sampleHeight">): LawnSection | null {
  const axis = lawnAxis(world);
  if (!axis) return null;
  const extents = lawnAreaExtents(world, axis) ?? { minT: 24, maxT: 307, minL: -29, maxL: 36.5 };
  const bottomPoint = axisPoint(axis, ROTUNDA_STAIR.startT + ROTUNDA_STAIR.depth, 0);
  const bottomElevation = terrain?.sampleHeight(bottomPoint[0], bottomPoint[1]) ?? 0;
  const treadDepth = ROTUNDA_STAIR.depth / ROTUNDA_STAIR.count;

  const longitudinal = world.lines.filter((line) => isLongitudinalLawnFootway(line, axis));
  const circulationLongitudinal = [
    ...longitudinal,
    ...world.lines.filter((line) => {
      if (line.kind !== "path" || line.points.length < 2 || longitudinal.includes(line)) return false;
      const stats = lineAxisStats(line, axis);
      return stats.spanT > 4 && stats.spanL < 8 && Math.abs(stats.medianL) > 20 && Math.abs(stats.medianL) < 62;
    }),
  ];
  const terraceEdges = LAWN_TERRACE_EDGE_TS.map((t, index) => {
    const gaps = circulationLongitudinal
      .filter((line) => {
        const stats = lineAxisStats(line, axis);
        return stats.minT - 1 <= t && stats.maxT + 1 >= t;
      })
      .map((line) => {
        const stats = lineAxisStats(line, axis);
        return {
          centerL: axisCoords(axis, ...(sampleLongitudinalCenterline(line, axis, t, t, 1)[0] ?? axisPoint(axis, t, stats.medianL))).l,
          halfWidth: Math.max(1.35, (line.width ?? 2) * 0.5 + 0.45),
          sourceId: line.id,
        };
      })
      .sort((a, b) => a.centerL - b.centerL);
    return {
      id: `lawn-terrace-${index + 1}`,
      t,
      minL: extents.minL - 8.0,
      maxL: extents.maxL + 8.0,
      wallHeight: LAWN_TERRACE_WALL_HEIGHT,
      gaps,
    };
  });

  const colonnadePaths: LawnSection["colonnadePaths"] = {};
  const west = longitudinal
    .filter((line) => lineAxisStats(line, axis).medianL < 0)
    .sort((a, b) => lineAxisStats(b, axis).spanT - lineAxisStats(a, axis).spanT)[0];
  const east = longitudinal
    .filter((line) => lineAxisStats(line, axis).medianL > 0)
    .sort((a, b) => lineAxisStats(b, axis).spanT - lineAxisStats(a, axis).spanT)[0];

  if (west) colonnadePaths[-1] = west;
  if (east) colonnadePaths[1] = east;

  return {
    axis,
    minT: extents.minT,
    maxT: extents.maxT,
    minL: extents.minL,
    maxL: extents.maxL,
    rotunda: {
      stepCount: ROTUNDA_STAIR.count,
      stepWidth: ROTUNDA_STAIR.width,
      stairDepth: ROTUNDA_STAIR.depth,
      treadDepth,
      rise: ROTUNDA_STAIR.rise,
      riserHeight: ROTUNDA_STAIR.rise / ROTUNDA_STAIR.count,
      stairStartT: ROTUNDA_STAIR.startT,
      stairBottomT: ROTUNDA_STAIR.startT + ROTUNDA_STAIR.depth,
      bottomElevation,
      platformElevation: bottomElevation + ROTUNDA_STAIR.rise,
    },
    terraceEdges,
    colonnadePaths,
  };
}


export function sampleLongitudinalCenterline(line: WorldLine, axis: LawnAxis, t0: number, t1: number, step = 6): Vec2[] {
  const coords = line.points
    .map((point) => axisCoords(axis, point[0], point[1]))
    .sort((a, b) => a.t - b.t);
  if (coords.length < 2) return [];
  const lAt = (t: number): number => {
    if (t <= coords[0]!.t) return coords[0]!.l;
    if (t >= coords[coords.length - 1]!.t) return coords[coords.length - 1]!.l;
    for (let i = 0; i < coords.length - 1; i += 1) {
      const a = coords[i]!;
      const b = coords[i + 1]!;
      if (t >= a.t && t <= b.t) {
        const f = (t - a.t) / Math.max(0.001, b.t - a.t);
        return a.l + (b.l - a.l) * f;
      }
    }
    return coords[coords.length - 1]!.l;
  };
  const points: Vec2[] = [];
  for (let t = t0; t <= t1 + 0.001; t += step) points.push(axisPoint(axis, t, lAt(t)));
  const lastT = t0 + Math.floor((t1 - t0) / step) * step;
  if (lastT < t1 - 0.001) points.push(axisPoint(axis, t1, lAt(t1)));
  return points;
}

export function axisBoxRing(axis: LawnAxis, tCenter: number, lCenter: number, widthL: number, depthT: number): Vec2[] {
  const ht = depthT / 2;
  const hl = widthL / 2;
  return [
    axisPoint(axis, tCenter - ht, lCenter - hl),
    axisPoint(axis, tCenter + ht, lCenter - hl),
    axisPoint(axis, tCenter + ht, lCenter + hl),
    axisPoint(axis, tCenter - ht, lCenter + hl),
  ];
}

export interface TerraceSegmentElevations {
  upper: number;
  lower: number;
  crown: number;
  bottom: number;
  drop: number;
}

/** Shared terrace-face elevations for rendering, gap steps, and collision.
 * The documented 42-inch drop is a section quantity; the exposed masonry crown
 * stays nearly flush with the upper panel rather than becoming a meter-high fence. */
export function terraceSegmentElevations(
  section: LawnSection,
  edge: LawnTerraceEdge,
  l0: number,
  l1: number,
  terrain: Pick<TerrainSampler, "sampleHeight">,
): TerraceSegmentElevations {
  const upperA = axisPoint(section.axis, edge.t - 1.3, l0);
  const upperB = axisPoint(section.axis, edge.t - 1.3, l1);
  const lowerA = axisPoint(section.axis, edge.t + 1.3, l0);
  const lowerB = axisPoint(section.axis, edge.t + 1.3, l1);
  const upper = Math.max(terrain.sampleHeight(upperA[0], upperA[1]), terrain.sampleHeight(upperB[0], upperB[1]));
  const lower = Math.min(terrain.sampleHeight(lowerA[0], lowerA[1]), terrain.sampleHeight(lowerB[0], lowerB[1]));
  return {
    upper,
    lower,
    crown: upper + 0.14,
    bottom: lower - 0.18,
    drop: upper - lower,
  };
}

/** Low lawn-side strips are the covered colonnade roof/walk masses recovered
 * from dual-tagged OSM building parts. They must not become solid dormitory
 * collision or generic box massing: the authored colonnade layer supplies the
 * open columns, roof, paving, and back-wall relationship. */
export function isCentralLawnColonnadeRoofMass(building: { kind: string; height: number; footprint: readonly Vec2[] }, axis: LawnAxis): boolean {
  if (building.kind !== "service" || building.height < 2.3 || building.height > 3.4) return false;
  const coords = building.footprint.map((point) => axisCoords(axis, point[0], point[1]));
  const ts = coords.map((coord) => coord.t);
  const ls = coords.map((coord) => coord.l);
  const minT = Math.min(...ts);
  const maxT = Math.max(...ts);
  const minL = Math.min(...ls);
  const maxL = Math.max(...ls);
  const centerL = (minL + maxL) / 2;
  return maxT - minT > 8 && maxL - minL < 8 && maxT > 25 && minT < 202 && Math.abs(centerL) > 26 && Math.abs(centerL) < 38;
}

export interface ColonnadeColumnPosition {
  x: number;
  z: number;
  t: number;
  l: number;
}

/** Shared rendered/collision column positions. Both surfaces consume exactly
 * these positions instead of independently approximating the colonnade rhythm. */
export function colonnadeColumnPositions(section: LawnSection, side: -1 | 1, t0 = 12, t1 = 198, spacing = 4.2): ColonnadeColumnPosition[] {
  const line = section.colonnadePaths[side];
  if (!line) return [];
  return sampleLongitudinalCenterline(line, section.axis, t0, t1, spacing).map((point) => {
    const coord = axisCoords(section.axis, point[0], point[1]);
    const l = coord.l - side * 1.05;
    const adjusted = axisPoint(section.axis, coord.t, l);
    return { x: adjusted[0], z: adjusted[1], t: coord.t, l };
  });
}
