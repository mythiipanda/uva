import type { Vec2, WorldLine, WorldSnapshot } from "@/types/world";
import { collectMeasuredStairRuns } from "./steps";
import { collectStructuredCrossings } from "./structured-crossings";
import { createTerrainSampler, type TerrainSampler } from "./terrain-sampler";

export const CIRCULATION_PHASE_A_VERTICAL_LINK_CAP = 12;
export const CIRCULATION_PHASE_A_VERTICAL_LINK_IDS = [
  "w273582962",
  "w339366956",
  "w267801594",
  "w339385988",
  "w247298412",
  "w247298413",
  "w338431164",
  "w338429157",
  "w338428774",
  "w338428766",
  "w338428778",
  "w338428779",
] as const;

export type VerticalLinkOwner = "measured-stair" | "structured-crossing" | "authored-lawn" | "authored-beta-bridge" | "generic-ribbon" | "unsupported";
export type VerticalLinkSupportStatus = "supported" | "rejected" | "terrain-draped" | "ambiguous" | "authored-overlap" | "unsupported";
export type VerticalConnectionClassification = "continuous" | "vertical-link-required" | "ambiguous-layer" | "authored-overlap" | "unsupported-gap";

export interface VerticalEndpointConnectivity {
  endpoint: "start" | "end";
  position: Vec2;
  terrainElevationMeters: number;
  connectedLineIds: string[];
  classification: VerticalConnectionClassification;
  reason: string;
}

export interface VerticalLinkInventoryRecord {
  lineId: string;
  feature: string | undefined;
  structure: string | undefined;
  layer: number;
  endpoints: { start: Vec2; end: Vec2 };
  lengthMeters: number;
  endpointTerrainElevationsMeters: { start: number; end: number };
  endpointVerticalDeltaMeters: number;
  approximateGradeRatio: number;
  owner: VerticalLinkOwner;
  supportStatus: VerticalLinkSupportStatus;
  rejectionReason: string | undefined;
  connectivity: VerticalEndpointConnectivity[];
}

export interface CirculationVerticalNetworkInventory {
  candidateCap: number;
  candidateLineIds: string[];
  records: VerticalLinkInventoryRecord[];
  classificationCounts: Record<VerticalConnectionClassification, number>;
  ownerCounts: Partial<Record<VerticalLinkOwner, number>>;
  duplicateOwnership: {
    authoredLawnStairLineIds: string[];
    authoredBetaBridgeLineIds: string[];
    structuredCrossingLineIds: string[];
    measuredStairLineIds: string[];
  };
}

const HORIZONTAL_CONNECTION_TOLERANCE_METERS = 0.6;
const VERTICAL_CONTINUITY_TOLERANCE_METERS = 0.75;

function round(value: number, decimals = 3): number {
  const scale = 10 ** decimals;
  return Math.round(value * scale) / scale;
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let index = 1; index < points.length; index += 1) {
    length += Math.hypot(points[index]![0] - points[index - 1]![0], points[index]![1] - points[index - 1]![1]);
  }
  return length;
}

function horizontalDistance(a: Vec2, b: Vec2): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1]);
}

function walkableLine(line: WorldLine): boolean {
  return line.kind === "path" || line.kind === "road";
}

function nearestPointDistance(line: WorldLine, point: Vec2): number {
  let best = Infinity;
  for (let index = 0; index < line.points.length; index += 1) {
    const candidate = line.points[index]!;
    best = Math.min(best, horizontalDistance(candidate, point));
    const next = line.points[index + 1];
    if (!next) continue;
    const dx = next[0] - candidate[0];
    const dz = next[1] - candidate[1];
    const lengthSquared = dx * dx + dz * dz;
    const t = lengthSquared > 0 ? Math.max(0, Math.min(1, ((point[0] - candidate[0]) * dx + (point[1] - candidate[1]) * dz) / lengthSquared)) : 0;
    best = Math.min(best, horizontalDistance([candidate[0] + dx * t, candidate[1] + dz * t], point));
  }
  return best;
}

function ownershipForLine(
  line: WorldLine,
  measured: ReturnType<typeof collectMeasuredStairRuns>,
  structured: ReturnType<typeof collectStructuredCrossings>,
): Pick<VerticalLinkInventoryRecord, "owner" | "supportStatus" | "rejectionReason"> {
  if (measured.byLineId.has(line.id)) return { owner: "measured-stair", supportStatus: "supported", rejectionReason: undefined };
  const measuredRejection = measured.rejections.find((rejection) => rejection.lineId === line.id);
  if (measuredRejection?.reason === "authored-lawn-stair") return { owner: "authored-lawn", supportStatus: "authored-overlap", rejectionReason: measuredRejection.reason };
  if (structured.byLineId.has(line.id)) return { owner: "structured-crossing", supportStatus: "supported", rejectionReason: undefined };
  const structuredRejection = structured.rejections.find((rejection) => rejection.lineId === line.id);
  if (structuredRejection?.reason === "authored-beta-bridge") return { owner: "authored-beta-bridge", supportStatus: "authored-overlap", rejectionReason: structuredRejection.reason };
  if (structuredRejection) return { owner: "structured-crossing", supportStatus: "rejected", rejectionReason: structuredRejection.reason };
  if (measuredRejection) return { owner: "measured-stair", supportStatus: "rejected", rejectionReason: measuredRejection.reason };
  if (line.circulation?.structure !== undefined) return { owner: "unsupported", supportStatus: "unsupported", rejectionReason: "unsupported-structure" };
  if ((line.circulation?.layer ?? 0) !== 0) return { owner: "generic-ribbon", supportStatus: "ambiguous", rejectionReason: "layer-without-structure" };
  return { owner: "generic-ribbon", supportStatus: "terrain-draped", rejectionReason: undefined };
}

function classifyEndpoint(
  line: WorldLine,
  endpoint: "start" | "end",
  position: Vec2,
  terrain: TerrainSampler,
  world: WorldSnapshot,
  authoredLineIds: ReadonlySet<string>,
): VerticalEndpointConnectivity {
  const connected = world.lines
    .filter((candidate) => candidate.id !== line.id && walkableLine(candidate) && nearestPointDistance(candidate, position) <= HORIZONTAL_CONNECTION_TOLERANCE_METERS)
    .map((candidate) => candidate.id)
    .sort();
  const terrainElevation = terrain.sampleHeight(position[0], position[1]);
  if (connected.length === 0) {
    return {
      endpoint,
      position: [round(position[0]), round(position[1])],
      terrainElevationMeters: round(terrainElevation),
      connectedLineIds: [],
      classification: "unsupported-gap",
      reason: "no walkable centerline vertex lies within the horizontal connectivity tolerance",
    };
  }
  if (authoredLineIds.has(line.id) || connected.some((id) => authoredLineIds.has(id))) {
    return {
      endpoint,
      position: [round(position[0]), round(position[1])],
      terrainElevationMeters: round(terrainElevation),
      connectedLineIds: connected,
      classification: "authored-overlap",
      reason: "the connection overlaps the authored Lawn stair ownership boundary and must not be duplicated by measured-stair construction",
    };
  }
  const connectedLines = connected.map((id) => world.lines.find((candidate) => candidate.id === id)).filter((candidate): candidate is WorldLine => candidate !== undefined);
  if ((line.circulation?.layer ?? 0) !== 0 && line.circulation?.structure === undefined || connectedLines.some((candidate) => (candidate.circulation?.layer ?? 0) !== 0 && candidate.circulation?.structure === undefined)) {
    return {
      endpoint,
      position: [round(position[0]), round(position[1])],
      terrainElevationMeters: round(terrainElevation),
      connectedLineIds: connected,
      classification: "ambiguous-layer",
      reason: "a nonzero layer is present without a supported structure record, so vertical ordering cannot be inferred safely",
    };
  }
  let maximumVerticalDifference = 0;
  for (const candidate of connectedLines) {
    const nearest = candidate.points.reduce((best, point) => (horizontalDistance(point, position) < horizontalDistance(best, position) ? point : best), candidate.points[0]!);
    maximumVerticalDifference = Math.max(maximumVerticalDifference, Math.abs(terrain.sampleHeight(nearest[0], nearest[1]) - terrainElevation));
  }
  if (maximumVerticalDifference > VERTICAL_CONTINUITY_TOLERANCE_METERS) {
    return {
      endpoint,
      position: [round(position[0]), round(position[1])],
      terrainElevationMeters: round(terrainElevation),
      connectedLineIds: connected,
      classification: "vertical-link-required",
      reason: `nearby walkable centerlines differ vertically by ${round(maximumVerticalDifference)}m, exceeding the continuity tolerance`,
    };
  }
  return {
    endpoint,
    position: [round(position[0]), round(position[1])],
    terrainElevationMeters: round(terrainElevation),
    connectedLineIds: connected,
    classification: "continuous",
    reason: "nearby walkable centerlines meet within horizontal and terrain-vertical continuity tolerances",
  };
}

export function inventoryCirculationVerticalNetwork(world: WorldSnapshot, terrain: TerrainSampler = createTerrainSampler(world.terrain)): CirculationVerticalNetworkInventory {
  const measured = collectMeasuredStairRuns(world, terrain);
  const structured = collectStructuredCrossings(world, terrain);
  const authoredLineIds = new Set(measured.rejections.filter((rejection) => rejection.reason === "authored-lawn-stair").map((rejection) => rejection.lineId));
  const betaBridgeLineIds = structured.rejections.filter((rejection) => rejection.reason === "authored-beta-bridge").map((rejection) => rejection.lineId).sort();
  const records: VerticalLinkInventoryRecord[] = [];
  for (const lineId of CIRCULATION_PHASE_A_VERTICAL_LINK_IDS.slice(0, CIRCULATION_PHASE_A_VERTICAL_LINK_CAP)) {
    const line = world.lines.find((candidate) => candidate.id === lineId);
    if (!line || line.points.length < 2) {
      records.push({
        lineId,
        feature: undefined,
        structure: undefined,
        layer: 0,
        endpoints: { start: [0, 0], end: [0, 0] },
        lengthMeters: 0,
        endpointTerrainElevationsMeters: { start: 0, end: 0 },
        endpointVerticalDeltaMeters: 0,
        approximateGradeRatio: 0,
        owner: "unsupported",
        supportStatus: "unsupported",
        rejectionReason: "missing-case-line",
        connectivity: [],
      });
      continue;
    }
    const start = line.points[0]!;
    const end = line.points[line.points.length - 1]!;
    const startY = terrain.sampleHeight(start[0], start[1]);
    const endY = terrain.sampleHeight(end[0], end[1]);
    const length = polylineLength(line.points);
    const ownership = ownershipForLine(line, measured, structured);
    const gradeRatio = length > 0 ? (endY - startY) / length : 0;
    const connectivity = [
      classifyEndpoint(line, "start", start, terrain, world, authoredLineIds),
      classifyEndpoint(line, "end", end, terrain, world, authoredLineIds),
    ].map((connection) =>
      connection.classification === "continuous" && (ownership.owner === "measured-stair" || Math.abs(gradeRatio) > 0.08)
        ? {
            ...connection,
            classification: "vertical-link-required" as const,
            reason: "the connected corridor changes elevation through this inventoried stair or steep terrain-draped link rather than remaining a flat continuous surface",
          }
        : connection,
    );
    records.push({
      lineId,
      feature: line.circulation?.feature,
      structure: line.circulation?.structure,
      layer: line.circulation?.layer ?? 0,
      endpoints: { start: [round(start[0]), round(start[1])], end: [round(end[0]), round(end[1])] },
      lengthMeters: round(length),
      endpointTerrainElevationsMeters: { start: round(startY), end: round(endY) },
      endpointVerticalDeltaMeters: round(endY - startY),
      approximateGradeRatio: length > 0 ? round((endY - startY) / length, 5) : 0,
      ...ownership,
      connectivity,
    });
  }
  const classificationCounts: Record<VerticalConnectionClassification, number> = {
    continuous: 0,
    "vertical-link-required": 0,
    "ambiguous-layer": 0,
    "authored-overlap": 0,
    "unsupported-gap": 0,
  };
  const ownerCounts: Partial<Record<VerticalLinkOwner, number>> = {};
  for (const record of records) {
    ownerCounts[record.owner] = (ownerCounts[record.owner] ?? 0) + 1;
    for (const endpoint of record.connectivity) classificationCounts[endpoint.classification] += 1;
  }
  return {
    candidateCap: CIRCULATION_PHASE_A_VERTICAL_LINK_CAP,
    candidateLineIds: [...CIRCULATION_PHASE_A_VERTICAL_LINK_IDS],
    records,
    classificationCounts,
    ownerCounts,
    duplicateOwnership: {
      authoredLawnStairLineIds: [...authoredLineIds].sort(),
      authoredBetaBridgeLineIds: betaBridgeLineIds,
      structuredCrossingLineIds: [...structured.byLineId.keys()].sort(),
      measuredStairLineIds: [...measured.byLineId.keys()].sort(),
    },
  };
}
