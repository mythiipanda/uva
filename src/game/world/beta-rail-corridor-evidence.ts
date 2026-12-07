import type { Vec2 } from "@/types/world";

export const BETA_RAIL_CORRIDOR_SOURCE_ID = "UVA_BETA_RAIL_CORRIDOR_EVIDENCE_V1";
export const BETA_RAIL_CORRIDOR_EVIDENCE_VERSION = 1;
export const BETA_RAIL_CORRIDOR_ACQUIRED_AT = "2026-12-04T22:00:00Z";
export const BETA_RAIL_CORRIDOR_LENGTH_METERS = 155;
export const BETA_RAIL_CORRIDOR_HALF_LENGTH_METERS = BETA_RAIL_CORRIDOR_LENGTH_METERS / 2;

export const BETA_RAIL_WORLD_ORIGIN = {
  lat: 38.03564,
  lon: -78.50339,
  label: "rotunda",
} as const;

export interface BetaRailOsmNodeEvidence {
  readonly id: number;
  readonly lat: number;
  readonly lon: number;
}

export interface BetaRailOsmWayEvidence {
  readonly id: number;
  readonly version: number;
  readonly timestamp: string;
  readonly changeset: number;
  readonly nodes: readonly BetaRailOsmNodeEvidence[];
  readonly tags: {
    readonly railway: string;
    readonly name: string;
    readonly operator: string;
    readonly ref: string;
    readonly reportingMarks: string;
    readonly owner: string;
    readonly gaugeMillimeters: number;
    readonly usage: string;
    readonly electrified: string;
    readonly trackRef: string;
    readonly trackClass: string;
  };
}

export const BETA_RAIL_CORRIDOR_OSM_WAYS = [
  {
    id: 259324937,
    version: 13,
    timestamp: "2026-08-16T01:28:13Z",
    changeset: 187513696,
    nodes: [
      { id: 2647224247, lat: 38.0342425, lon: -78.4996611 },
      { id: 3994616150, lat: 38.0345723, lon: -78.4997333 },
      { id: 220656916, lat: 38.035826, lon: -78.4999372 },
      { id: 220656911, lat: 38.03687, lon: -78.500096 },
      { id: 3994617598, lat: 38.0371774, lon: -78.5001388 },
      { id: 3994617744, lat: 38.0375829, lon: -78.5002098 },
      { id: 3994617904, lat: 38.0378544, lon: -78.5002767 },
      { id: 3994617919, lat: 38.0380666, lon: -78.5003414 },
      { id: 11331924123, lat: 38.0381416, lon: -78.5003796 },
      { id: 220656908, lat: 38.0381604, lon: -78.5003895 },
      { id: 3994617969, lat: 38.0383283, lon: -78.5004751 },
      { id: 220656905, lat: 38.0386368, lon: -78.5006868 },
      { id: 3994618017, lat: 38.0388532, lon: -78.5008611 },
      { id: 3994618018, lat: 38.0390161, lon: -78.5010295 },
      { id: 220656903, lat: 38.0391115, lon: -78.5011359 },
      { id: 8267461253, lat: 38.0394314, lon: -78.5015668 },
    ],
    tags: {
      railway: "rail",
      name: "North Mountain Subdivision",
      operator: "Buckingham Branch Railroad",
      ref: "BBRR",
      reportingMarks: "BB",
      owner: "Virginia Passenger Rail Authority",
      gaugeMillimeters: 1435,
      usage: "main",
      electrified: "no",
      trackRef: "Main Track",
      trackClass: "3",
    },
  },
  {
    id: 1221880024,
    version: 3,
    timestamp: "2026-08-16T01:28:13Z",
    changeset: 187513696,
    nodes: [
      { id: 8267461253, lat: 38.0394314, lon: -78.5015668 },
      { id: 206014107, lat: 38.0395557, lon: -78.5018075 },
      { id: 8267461254, lat: 38.0399321, lon: -78.502607 },
      { id: 206014105, lat: 38.0410748, lon: -78.5052083 },
      { id: 3427857217, lat: 38.0414109, lon: -78.5059678 },
    ],
    tags: {
      railway: "rail",
      name: "North Mountain Subdivision",
      operator: "Buckingham Branch Railroad",
      ref: "BBRR",
      reportingMarks: "BB",
      owner: "Virginia Passenger Rail Authority",
      gaugeMillimeters: 1435,
      usage: "main",
      electrified: "no",
      trackRef: "Main Track",
      trackClass: "3",
    },
  },
] as const satisfies readonly BetaRailOsmWayEvidence[];

export const BETA_RAIL_CORRIDOR_PROVENANCE = {
  evidenceVersion: BETA_RAIL_CORRIDOR_EVIDENCE_VERSION,
  sourceId: BETA_RAIL_CORRIDOR_SOURCE_ID,
  acquiredAt: BETA_RAIL_CORRIDOR_ACQUIRED_AT,
  acquisitionMethod:
    "OpenStreetMap API /api/0.6/way/{id}/full.json responses for ways 259324937 and 1221880024, read on the acquisition date with node coordinates and tags preserved in this typed module.",
  curationMethod:
    "Project OSM node latitude/longitude pairs into the simulator's equirectangular local x/z frame using the shipped Rotunda origin; concatenate way 259324937 into way 1221880024 at shared node 8267461253 without duplicating that node; find the arc-length position nearest the OSM-derived Beta Bridge layout center; clip exactly 77.5 m on either side with linear endpoint interpolation; resample the clipped measured centerline at uniform stations for rendering without lateral offsets or smoothing of plan position.",
  upstreamWays: BETA_RAIL_CORRIDOR_OSM_WAYS.map((way) => ({
    id: way.id,
    version: way.version,
    timestamp: way.timestamp,
    changeset: way.changeset,
  })),
  projection: {
    origin: BETA_RAIL_WORLD_ORIGIN,
    metersPerDegreeLat: 111_320,
    metersPerDegreeLon: "111320 * cos(originLat), matching scripts/lib/geo.ts projectPoint",
    axes: "x positive east, z positive south",
  },
  clippingRules: {
    centerReference: "nearest point on the concatenated measured centerline to the createBetaBridgeLayout center derived from OSM way 1282280413",
    halfLengthMeters: BETA_RAIL_CORRIDOR_HALF_LENGTH_METERS,
    lengthMeters: BETA_RAIL_CORRIDOR_LENGTH_METERS,
    endpointRule: "interpolate linearly along the containing measured OSM segment",
    lateralShiftMeters: 0,
    planSmoothing: "none; only tangent directions are averaged for continuous rendered rail miters",
  },
  measuredConstants: {
    gaugeMillimeters: 1435,
    gaugeMeters: 1.435,
    operator: "Buckingham Branch Railroad",
    ref: "BBRR",
    reportingMarks: "BB",
    lineName: "North Mountain Subdivision",
    trackRef: "Main Track",
    owner: "Virginia Passenger Rail Authority",
    usage: "main",
    electrified: "no",
  },
  designConstants: {
    tieSpacingMeters: 0.65,
    tieLengthMeters: 2.5,
    tieWidthMeters: 0.23,
    tieThicknessMeters: 0.14,
    railHeadWidthMeters: 0.07,
    railHeightMeters: 0.18,
    railFootWidthMeters: 0.14,
    railFootHeightMeters: 0.035,
    railWebWidthMeters: 0.038,
    railHeadHeightMeters: 0.068,
    ballastTopWidthMeters: 3.3,
    ballastShoulderWidthMeters: 5.5,
    rationale:
      "Single-track North American branch-line visual design values restrained for walking scale; gauge, operator, ref, ownership, and line metadata are measured OSM tags while tie, rail-section, ballast, wall, and paint-strata dimensions are explicitly design constants rather than field measurements.",
  },
} as const;

export function projectBetaRailEvidencePoint(lat: number, lon: number): Vec2 {
  const metersPerDegreeLon = BETA_RAIL_CORRIDOR_PROVENANCE.projection.metersPerDegreeLat * Math.cos((BETA_RAIL_WORLD_ORIGIN.lat * Math.PI) / 180);
  return [
    (lon - BETA_RAIL_WORLD_ORIGIN.lon) * metersPerDegreeLon,
    (BETA_RAIL_WORLD_ORIGIN.lat - lat) * BETA_RAIL_CORRIDOR_PROVENANCE.projection.metersPerDegreeLat,
  ];
}
