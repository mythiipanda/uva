export const OHILL_WOODLAND_POLYGON_ID = "w339423118";
export const OHILL_WOODLAND_EXCLUDED_BROAD_POLYGON_ID = "w339423122";
export const OHILL_WOODLAND_BASE_COMMIT = "84bde1c";

export const OHILL_WOODLAND_PROOF_DESTINATION = {
  x: -1545.6175803009323,
  z: -14.512442307152817,
  groundY: 33.64669398118178,
} as const;

export const OHILL_WOODLAND_SIGHT_CORRIDOR = {
  firstMeters: 120,
  trunkExclusionHalfWidthMeters: 8,
  canopyCenterExclusionHalfWidthMeters: 12,
  framingCentralClearanceMeters: 7,
} as const;

export type OHillWoodlandFactKind = "sourced-osm" | "sourced-terrain" | "derived-world";

export interface OHillWoodlandSourceReference {
  label: string;
  objectId?: string;
  url?: string;
  license?: string;
}

export interface OHillWoodlandFact {
  id: string;
  kind: OHillWoodlandFactKind;
  statement: string;
  source: OHillWoodlandSourceReference;
  confidence: "high" | "medium";
  limitations: readonly string[];
}

export interface OHillWoodlandDesignIntent {
  id: string;
  statement: string;
  rationale: string;
  confidence: "medium" | "design";
}

export interface OHillWoodlandProceduralPlacementClaim {
  id: string;
  statement: string;
  deterministic: true;
  measurementClaim: false;
}

export const OHILL_WOODLAND_FACTS: readonly OHillWoodlandFact[] = [
  {
    id: "immediate-vista-wood-polygon",
    kind: "sourced-osm",
    statement:
      "OpenStreetMap way w339423118 is present in the production world snapshot as a wood area tightly covering the immediate Observatory Hill vista woodland patch.",
    source: {
      label: "OpenStreetMap way 339423118 geometry and landcover tagging as imported into public/data/world.json",
      objectId: OHILL_WOODLAND_POLYGON_ID,
      url: "https://www.openstreetmap.org/way/339423118",
      license: "Open Database License 1.0",
    },
    confidence: "high",
    limitations: [
      "The polygon is landcover evidence, not a tree-by-tree survey.",
      "No imagery is copied or reproduced by the runtime evidence module.",
    ],
  },
  {
    id: "broad-wood-polygon-excluded",
    kind: "sourced-osm",
    statement:
      "OpenStreetMap way w339423122 is a much broader wood polygon. This lane deliberately does not fill it because the design brief limits work to the immediate vista-relevant polygon w339423118.",
    source: {
      label: "OpenStreetMap way 339423122 geometry as imported into public/data/world.json",
      objectId: OHILL_WOODLAND_EXCLUDED_BROAD_POLYGON_ID,
      url: "https://www.openstreetmap.org/way/339423122",
      license: "Open Database License 1.0",
    },
    confidence: "high",
    limitations: ["Excluding the broad polygon is a lane-scope decision, not a claim that it lacks woodland."],
  },
  {
    id: "no-mapped-tree-points-in-immediate-polygon",
    kind: "derived-world",
    statement:
      "In the base production world snapshot, no OSM tree point positions fall inside w339423118, so the polygonal woodland evidence currently has no tree-scale representation.",
    source: {
      label: "Canonical production world snapshot public/data/world.json at the lane base",
      objectId: OHILL_WOODLAND_POLYGON_ID,
    },
    confidence: "high",
    limitations: ["This is a snapshot-specific absence of point mapping, not evidence that the physical hill is treeless."],
  },
  {
    id: "production-proof-corridor",
    kind: "derived-world",
    statement:
      "At base commit 84bde1c the production Observatory Hill proof destination is x -1545.6175803009323, z -14.512442307152817, ground y 33.64669398118178, and the proof view is aimed at the Rotunda landmark.",
    source: {
      label: "Deterministic teleport planner output computed from the canonical world snapshot",
    },
    confidence: "high",
    limitations: [
      "This is a runtime planning fact, not an observatory-anchor correction.",
      "If the teleport planner intentionally moves the proof destination, the woodland corridor constants must be reviewed.",
    ],
  },
  {
    id: "terrain-conformance-source",
    kind: "sourced-terrain",
    statement:
      "Tree base elevations use the runtime terrain sampler rather than a separate woodland terrain model; the world attribution identifies USGS 3DEP lidar-derived bare-earth elevation data.",
    source: {
      label: "Production world terrain attribution carried by public/data/world.json",
      license: "USGS public-domain data as described by the existing world attribution",
    },
    confidence: "high",
    limitations: ["The lane does not alter terrain resolution or claim to overcome the outer 10 m grid with new measurements."],
  },
];

export const OHILL_WOODLAND_DESIGN_INTENT: readonly OHillWoodlandDesignIntent[] = [
  {
    id: "mature-canopy-vista",
    statement:
      "The immediate O'Hill patch should read from the production vista as a continuous mature wooded hill instead of a smooth terrain shell.",
    rationale:
      "The landcover polygon already asserts woodland at district scale, but the renderer previously had no corresponding tree-scale canopy volume in this patch.",
    confidence: "design",
  },
  {
    id: "two-tier-composition",
    statement:
      "Detailed near-edge trees supply silhouette, trunk scale, seasonal color, and LOD continuity, while lower-cost interior crown masses supply continuous woodland volume.",
    rationale:
      "This concentrates geometric detail where individual trunks and crown edges are legible without paying full tree cost for every interior canopy position.",
    confidence: "design",
  },
  {
    id: "open-rotunda-corridor",
    statement:
      "Canopy should frame both sides of the first 120 m of the proof-destination-to-Rotunda view while leaving the center of that forward view open.",
    rationale:
      "The vista value depends on a readable distant Grounds skyline; woodland enrichment must not become a central green wall.",
    confidence: "design",
  },
  {
    id: "narrow-ohill-slice",
    statement:
      "This is intentionally a vegetation and vista slice, not complete O'Hill fidelity, hardscape work, observatory-anchor correction, or distant skyline impostor work.",
    rationale:
      "The narrow scope preserves lane ownership boundaries and keeps the visual improvement measurable within the established cost budgets.",
    confidence: "design",
  },
];

export const OHILL_WOODLAND_PROCEDURAL_PLACEMENT: readonly OHillWoodlandProceduralPlacementClaim[] = [
  {
    id: "positions-are-authored-procedure",
    statement:
      "Individual generated tree and canopy positions are deterministic authored design intent produced by the lane algorithm. They are not measured tree positions, species identifications, or surveyed crown dimensions.",
    deterministic: true,
    measurementClaim: false,
  },
  {
    id: "positions-stay-in-immediate-polygon",
    statement:
      "Generated positions are constrained to w339423118 with zero outside-edge tolerance; edge-band membership is measured inward from the imported polygon boundary.",
    deterministic: true,
    measurementClaim: false,
  },
  {
    id: "constraints-are-design-clearances",
    statement:
      "Road, path, building, landuse, proof-capsule, and Rotunda-corridor clearances are conservative procedural design constraints rather than surveyed no-plant zones.",
    deterministic: true,
    measurementClaim: false,
  },
  {
    id: "registry-registration-deferred",
    statement:
      "Provenance is carried in this TypeScript evidence module for this lane; registration in data/source-registry.json is deliberately deferred because that file is owned by another active lane.",
    deterministic: true,
    measurementClaim: false,
  },
];
