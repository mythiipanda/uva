import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import { axisCoords, axisPoint, type LawnAxis, lawnAxis, pavilionSpecs } from "./lawn";
import { pavilionVisualDimensions } from "./landmarks/pavilion";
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
  /** Panel-fall target used for the masonry section. The first two values are
   * HABS measurements; later values are derived from the terrain heightfield. */
  wallHeight: number;
  /** Exact HABS fall when the evidence explicitly names this as the first/second terrace. */
  habsFallMeters?: number | undefined;
  /** Broad terrain-panel drop measured across the validation window, when a sampler is available. */
  terrainPanelDropMeters?: number | undefined;
  evidenceClass: "measured-habs" | "derived-terrain";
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

export interface ColonnadePavilionInterruption {
  pavilionId: string;
  side: -1 | 1;
  minT: number;
  maxT: number;
  widthMeters: number;
}

/** One horizontal-section sample through a measured covered colonnade roof
 * mass. `frontL` is the lawnward roof/service edge and `rearL` the adjoining
 * room/back-wall edge; both are signed Lawn-axis lateral coordinates. */
export interface ColonnadeStripStation {
  t: number;
  side: -1 | 1;
  frontL: number;
  rearL: number;
  footwayCenterL: number;
  columnCenterL: number;
  /** False only across pavilion-front connectors where the measured roof mass
   * is interrupted and the strip is interpolated as a walking-surface datum. */
  measured: boolean;
}

export interface ColonnadeStripSideModel {
  side: -1 | 1;
  stations: ColonnadeStripStation[];
  minT: number;
  maxT: number;
  evidence: string;
}

export interface ColonnadeStripWorldPosition {
  side: -1 | 1;
  t: number;
  l: number;
  frontL: number;
  rearL: number;
  footwayCenterL: number;
  columnCenterL: number;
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
  colonnadePavilionInterruptions: ColonnadePavilionInterruption[];
  colonnadeStrips: Partial<Record<-1 | 1, ColonnadeStripSideModel>>;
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

export const LAWN_COLONNADE_COLUMN_SPACING_METERS = 1.92;

export const HABS_LAWN_TERRACE_FALLS = {
  /** HABS measured text: first fall 35 in. */
  firstMeters: 0.889,
  /** HABS measured text: second fall 46 in. */
  secondMeters: 1.1684,
} as const;

interface LawnTerraceEdgeSpec {
  t: number;
  habsFallMeters?: number;
  fallbackDerivedFallMeters?: number;
  evidenceClass: "measured-habs" | "derived-terrain";
  validationHalfSpanMeters: number;
}

/** Terrace transition centers in Lawn-axis meters, reconciled from measured
 * terrain breaks and the surviving path network. The first two panel falls are
 * measured HABS facts; the later breaks are retained as terrain-derived Lawn
 * relief rather than being forced into the HABS first/second sequence. */
export const LAWN_TERRACE_EDGE_SPECS: readonly LawnTerraceEdgeSpec[] = [
  { t: 103, habsFallMeters: HABS_LAWN_TERRACE_FALLS.firstMeters, evidenceClass: "measured-habs", validationHalfSpanMeters: 5 },
  { t: 171, habsFallMeters: HABS_LAWN_TERRACE_FALLS.secondMeters, evidenceClass: "measured-habs", validationHalfSpanMeters: 13 },
  { t: 213, fallbackDerivedFallMeters: 1.17, evidenceClass: "derived-terrain", validationHalfSpanMeters: 4 },
  { t: 244, fallbackDerivedFallMeters: 1.33, evidenceClass: "derived-terrain", validationHalfSpanMeters: 4 },
] as const;

export const LAWN_TERRACE_EDGE_TS = LAWN_TERRACE_EDGE_SPECS.map((spec) => spec.t) as readonly number[];

/** Exact axis-aligned rectangles where terrace throat stair construction owns
 * the walking surface and the continuous covered-brick datum must be absent.
 * Rendering and collision both consume this list; the dimensions are the same
 * measured throat rectangles used by the existing authored tread allocation. */
export interface ColonnadeTerraceStairRectangle {
  edgeId: string;
  sourceId: string;
  minT: number;
  maxT: number;
  minL: number;
  maxL: number;
}

export function colonnadeTerraceStairRectangles(section: LawnSection): ColonnadeTerraceStairRectangle[] {
  return section.terraceEdges.flatMap((edge) => edge.gaps.map((gap) => {
    const halfWidth = Math.max(0.1, gap.halfWidth - 0.1);
    return {
      edgeId: edge.id,
      sourceId: gap.sourceId,
      minT: edge.t - 1.86,
      maxT: edge.t + 1.64,
      minL: gap.centerL - halfWidth,
      maxL: gap.centerL + halfWidth,
    };
  }));
}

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

function centerlineLateralAt(line: WorldLine | undefined, axis: LawnAxis, t: number, fallback: number): number {
  if (!line) return fallback;
  const coords = line.points
    .map((point) => axisCoords(axis, point[0], point[1]))
    .sort((a, b) => a.t - b.t);
  if (coords.length === 0) return fallback;
  if (t <= coords[0]!.t) return coords[0]!.l;
  for (let i = 0; i < coords.length - 1; i += 1) {
    const a = coords[i]!;
    const b = coords[i + 1]!;
    if (t <= b.t) {
      const f = (t - a.t) / Math.max(1e-6, b.t - a.t);
      return a.l + (b.l - a.l) * f;
    }
  }
  return coords[coords.length - 1]!.l;
}

function scanFootprintLateralEnvelope(
  footprint: readonly Vec2[],
  axis: LawnAxis,
  scanT: number,
): { minL: number; maxL: number } | null {
  const coords = footprint.map((point) => axisCoords(axis, point[0], point[1]));
  const crossings: number[] = [];
  for (let i = 0; i < coords.length; i += 1) {
    const a = coords[i]!;
    const b = coords[(i + 1) % coords.length]!;
    const crosses = (a.t <= scanT && b.t > scanT) || (b.t <= scanT && a.t > scanT);
    if (!crosses) continue;
    const f = (scanT - a.t) / (b.t - a.t);
    crossings.push(a.l + (b.l - a.l) * f);
  }
  if (crossings.length < 2) return null;
  crossings.sort((a, b) => a - b);
  return { minL: crossings[0]!, maxL: crossings[crossings.length - 1]! };
}

function stripFrontRear(side: -1 | 1, envelope: { minL: number; maxL: number }): { frontL: number; rearL: number } {
  return side === 1
    ? { frontL: envelope.minL, rearL: envelope.maxL }
    : { frontL: envelope.maxL, rearL: envelope.minL };
}

function mergeStripStation(target: ColonnadeStripStation, source: ColonnadeStripStation): void {
  if (target.side === 1) {
    target.frontL = Math.min(target.frontL, source.frontL);
    target.rearL = Math.max(target.rearL, source.rearL);
  } else {
    target.frontL = Math.max(target.frontL, source.frontL);
    target.rearL = Math.min(target.rearL, source.rearL);
  }
  target.measured = target.measured || source.measured;
}

/** Build the deterministic measured covered-strip datum shared by rendering,
 * collision, and terrain ownership. The dual-tagged low service roofs are the
 * measured edge evidence. Pavilion-front gaps are explicitly interpolated
 * connectors rather than silently widened constant-width ribbons. */
export function buildColonnadeStripSide(
  world: WorldSnapshot,
  axis: LawnAxis,
  side: -1 | 1,
  centerline: WorldLine | undefined,
): ColonnadeStripSideModel | null {
  const measured: ColonnadeStripStation[] = [];
  // Focused runtime fixtures sometimes model only the Lawn circulation subset
  // and omit the optional building collection. In that case there is simply no
  // measured strip evidence; rendering/collision ownership stays absent rather
  // than making the section model unusable.
  for (const building of Array.isArray(world.buildings) ? world.buildings : []) {
    if (!isCentralLawnColonnadeRoofMass(building, axis)) continue;
    const coords = building.footprint.map((point) => axisCoords(axis, point[0], point[1]));
    const ls = coords.map((coord) => coord.l);
    const centerL = (Math.min(...ls) + Math.max(...ls)) / 2;
    if ((side === 1 && centerL <= 0) || (side === -1 && centerL >= 0)) continue;
    const ts = coords.map((coord) => coord.t).sort((a, b) => a - b);
    const minT = ts[0]!;
    const maxT = ts[ts.length - 1]!;
    const sampleTs = new Set<number>([minT, maxT]);
    for (const t of ts) if (t > minT + 1e-5 && t < maxT - 1e-5) sampleTs.add(t);
    // One-metre samples make the station model stable even where OSM polygon
    // vertices are sparse; edge interpolation between adjacent measured scans
    // remains deterministic and does not introduce a constant-width contract.
    for (let t = Math.ceil(minT); t < maxT; t += 1) sampleTs.add(t);
    for (const t of [...sampleTs].sort((a, b) => a - b)) {
      const envelope = scanFootprintLateralEnvelope(building.footprint, axis, t);
      if (!envelope) continue;
      const { frontL, rearL } = stripFrontRear(side, envelope);
      const width = Math.abs(rearL - frontL);
      if (width < 1.8 || width > 5.2) continue;
      const footwayCenterL = centerlineLateralAt(centerline, axis, t, (frontL + rearL) / 2);
      measured.push({
        t,
        side,
        frontL,
        rearL,
        footwayCenterL,
        columnCenterL: footwayCenterL - side * 1.05,
        measured: true,
      });
    }
  }
  if (measured.length < 2) return null;
  measured.sort((a, b) => a.t - b.t);
  const stations: ColonnadeStripStation[] = [];
  for (const station of measured) {
    const previous = stations[stations.length - 1];
    if (previous && Math.abs(previous.t - station.t) < 0.025) {
      mergeStripStation(previous, station);
      continue;
    }
    // Mark long pavilion-front connector spans as inferred, while retaining
    // their endpoint-anchored linear edge interpolation in the same model.
    if (previous && station.t - previous.t > 2.5) {
      for (const fraction of [1 / 3, 2 / 3]) {
        const t = previous.t + (station.t - previous.t) * fraction;
        const frontL = previous.frontL + (station.frontL - previous.frontL) * fraction;
        const rearL = previous.rearL + (station.rearL - previous.rearL) * fraction;
        const footwayCenterL = centerlineLateralAt(centerline, axis, t, (frontL + rearL) / 2);
        stations.push({
          t,
          side,
          frontL,
          rearL,
          footwayCenterL,
          columnCenterL: footwayCenterL - side * 1.05,
          measured: false,
        });
      }
    }
    stations.push({ ...station });
  }
  stations.sort((a, b) => a.t - b.t);
  return {
    side,
    stations,
    minT: stations[0]!.t,
    maxT: stations[stations.length - 1]!.t,
    evidence: "OSM dual-tagged low service/colonnade roof masses supply measured front/rear edges; pavilion-front interruptions are labelled inferred linear connectors, not measured ornament.",
  };
}

export function colonnadeStripEdgesAt(model: ColonnadeStripSideModel, t: number): ColonnadeStripStation | null {
  const stations = model.stations;
  if (stations.length === 0 || t < model.minT - 1e-6 || t > model.maxT + 1e-6) return null;
  if (t <= stations[0]!.t) return stations[0]!;
  for (let i = 0; i < stations.length - 1; i += 1) {
    const a = stations[i]!;
    const b = stations[i + 1]!;
    if (t <= b.t + 1e-9) {
      const f = Math.max(0, Math.min(1, (t - a.t) / Math.max(1e-6, b.t - a.t)));
      const footwayCenterL = a.footwayCenterL + (b.footwayCenterL - a.footwayCenterL) * f;
      return {
        t,
        side: model.side,
        frontL: a.frontL + (b.frontL - a.frontL) * f,
        rearL: a.rearL + (b.rearL - a.rearL) * f,
        footwayCenterL,
        columnCenterL: footwayCenterL - model.side * 1.05,
        measured: a.measured && b.measured,
      };
    }
  }
  return stations[stations.length - 1]!;
}

export function colonnadeStripPositionAt(
  section: LawnSection,
  x: number,
  z: number,
  margin = 0,
): ColonnadeStripWorldPosition | null {
  const coord = axisCoords(section.axis, x, z);
  for (const side of [-1, 1] as const) {
    if ((side === 1 && coord.l < 0) || (side === -1 && coord.l > 0)) continue;
    const model = section.colonnadeStrips[side];
    if (!model) continue;
    if (coord.t < model.minT - margin || coord.t > model.maxT + margin) continue;
    const edgeT = margin > 0 ? Math.min(model.maxT, Math.max(model.minT, coord.t)) : coord.t;
    const edges = colonnadeStripEdgesAt(model, edgeT);
    if (!edges) continue;
    const inward = side === 1 ? 1 : -1;
    const frontDistance = (coord.l - edges.frontL) * inward;
    const rearDistance = (edges.rearL - coord.l) * inward;
    if (frontDistance >= -margin && rearDistance >= -margin) {
      return {
        side,
        t: coord.t,
        l: coord.l,
        frontL: edges.frontL,
        rearL: edges.rearL,
        footwayCenterL: edges.footwayCenterL,
        columnCenterL: edges.columnCenterL,
      };
    }
  }
  return null;
}

/** Shared non-stair colonnade walking-support datum. Rendered brick samples
 * this same exact terrain+105 mm contract at its vertices; collision evaluates
 * it continuously so there is no independent collision-only floor. */
export function colonnadeBrickSupportHeight(
  section: LawnSection,
  terrain: Pick<TerrainSampler, "sampleHeight">,
  x: number,
  z: number,
): number | null {
  return colonnadeStripPositionAt(section, x, z) === null ? null : terrain.sampleHeight(x, z) + 0.105;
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
  const terracePanelDrop = (spec: LawnTerraceEdgeSpec): number | undefined => {
    if (!terrain) return undefined;
    const upperPoint = axisPoint(axis, spec.t - spec.validationHalfSpanMeters, 0);
    const lowerPoint = axisPoint(axis, spec.t + spec.validationHalfSpanMeters, 0);
    return terrain.sampleHeight(upperPoint[0], upperPoint[1]) - terrain.sampleHeight(lowerPoint[0], lowerPoint[1]);
  };
  const terraceEdges = LAWN_TERRACE_EDGE_SPECS.map((spec, index) => {
    const t = spec.t;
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
      wallHeight: spec.habsFallMeters ?? terracePanelDrop(spec) ?? spec.fallbackDerivedFallMeters ?? HABS_LAWN_TERRACE_FALLS.firstMeters,
      habsFallMeters: spec.habsFallMeters,
      terrainPanelDropMeters: terracePanelDrop(spec),
      evidenceClass: spec.evidenceClass,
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

  // Student-room colonnade columns terminate at pavilion fronts; the pavilion
  // builders supply their own portico orders there. Use the same rendered
  // pavilion widths consumed by collision, with a half-column construction
  // bearing margin so a generic range column cannot intersect a pavilion jamb.
  const colonnadePavilionInterruptions = pavilionSpecs(world, axis).map((spec) => {
    const width = pavilionVisualDimensions(spec).width + 0.5;
    const centerT = (spec.minT + spec.maxT) / 2;
    return {
      pavilionId: spec.id,
      side: spec.side,
      minT: centerT - width / 2,
      maxT: centerT + width / 2,
      widthMeters: width,
    };
  });
  const colonnadeStrips: LawnSection["colonnadeStrips"] = {};
  const westStrip = buildColonnadeStripSide(world, axis, -1, west);
  const eastStrip = buildColonnadeStripSide(world, axis, 1, east);
  if (westStrip) colonnadeStrips[-1] = westStrip;
  if (eastStrip) colonnadeStrips[1] = eastStrip;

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
    colonnadePavilionInterruptions,
    colonnadeStrips,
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
 * HABS first/second falls are exact section targets, but the exposed faces are
 * still anchored to the sampled panels: the measured heightfield spreads those
 * terrace breaks over several meters, so forcing the exact drop into the local
 * stair throat would bury treads. Rendered wall bottoms therefore remain
 * grade-anchored rather than inventing deep foundation geometry; walking
 * surfaces stay terrain-derived and collision/render coherent. */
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
  const crown = upper + 0.14;
  // HABS panel falls are validation targets for the broad Lawn section, not a
  // license to extend visible masonry/steps through contradictory local
  // terrain. Keep every rendered wall bottom grade-anchored; buried foundation
  // invention would make collision/render evidence harder rather than clearer.
  return {
    upper,
    lower,
    crown,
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
export function colonnadeColumnPositions(section: LawnSection, side: -1 | 1, t0 = 12, t1 = 198, spacing = LAWN_COLONNADE_COLUMN_SPACING_METERS): ColonnadeColumnPosition[] {
  const line = section.colonnadePaths[side];
  if (!line) return [];
  return sampleLongitudinalCenterline(line, section.axis, t0, t1, spacing).map((point) => {
    const coord = axisCoords(section.axis, point[0], point[1]);
    const l = coord.l - side * 1.05;
    const adjusted = axisPoint(section.axis, coord.t, l);
    return { x: adjusted[0], z: adjusted[1], t: coord.t, l };
  }).filter((position) => !section.colonnadePavilionInterruptions.some((interruption) => (
    interruption.side === side && position.t >= interruption.minT && position.t <= interruption.maxT
  )));
}
