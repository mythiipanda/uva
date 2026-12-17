import type { Vec2 } from "../../src/types/world";

export const CENTRAL_MCCORMICK_ROUTE_EVIDENCE_SCHEMA_VERSION = 1;

export const CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS: Vec2[] = [
  [-56.826, 133.862], [-62.985, 163.01], [-43.796, 180.917], [-55.787, 214.036],
  [-69.375, 246.287], [-67.5, 241.6], [-95, 229], [-126.1, 216.3],
  [-143.2, 208.9], [-168.2, 198.1], [-191.6, 188], [-204.4, 182.6],
  [-216.2, 177.6], [-226.4, 173.3], [-220.4, 168.2], [-220.6, 146.6],
  [-223.4, 143.8], [-246.7, 157.5], [-275, 173], [-304.5, 188.6],
  [-331.7, 205.3], [-354.7, 216.7], [-391.5, 224.1], [-428.3, 222.6],
  [-444.7, 221.9], [-459.2, 221.5], [-492.7, 219.2], [-533.9, 218.1],
  [-579.2, 216], [-624.8, 206.9], [-655.5, 193.7], [-672, 166.6],
  [-663.8, 169.9],
];

export const MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS: Vec2[] = [
  [-663.8, 169.9], [-649.6, 135.3], [-644.2, 101], [-633.1, 74.1],
  [-626.5, 58], [-622.2, 48.4], [-616.4, 11.1], [-633.6, 8.7],
  [-654.4, -0.1], [-662.9, 8.9], [-684.3, 9], [-687.8, 15.3],
  [-694.3, 27.3], [-691.6, 56.8], [-663.9, 68.7], [-675, 94.9],
  [-664.6, 130.2], [-674.9, 151], [-701.4, 142.7], [-739.8, 126.3],
];

export interface CentralMcCormickProofSequenceEvidence {
  id: "central-to-mccormick-residential-edge-v1" | "mccormick-residential-court-loop-v1";
  label: string;
  proofRole: "mccormick-residential-edge" | "mccormick-court-loop";
  originLabel: string;
  destinationLabel: string;
  positions: Vec2[];
  preflight: {
    frameCount: number;
    pathLengthMeters: number;
    meanFrameSpacingMeters: number;
    maxFrameSpacingMeters: number;
    collisionViolationFrames: number;
    maxNearestLineDistanceMeters: number;
    maxInteriorNearestLineDistanceMeters: number;
    maxAbsTerrainToGroundDeltaMeters: number;
    dominantLineIds: string[];
    openSpaceFrame?: {
      index: number;
      position: Vec2;
      nearestLineId: string;
      nearestLineDistanceMeters: number;
      rationale: string;
    };
  };
}

export interface CentralMcCormickPedestrianLineEvidence {
  id: string;
  role: string;
  widthMeters: number;
  feature: string;
  surface?: string;
  layer?: number;
  endpoints?: [Vec2, Vec2];
}

export interface CentralMcCormickRoadLineEvidence {
  id: string;
  name: string;
  widthMeters: number;
  lengthMeters: number;
  endpoints?: [Vec2, Vec2];
  note?: string;
}

export interface CentralMcCormickGapEvidence {
  id: string;
  kind: "intersection" | "bridge" | "road-cross-section" | "desire-line" | "service-edge";
  status: "unsupported-unmeasured-gap" | "excluded-from-first-proof" | "dependency";
  positions?: Vec2[];
  lineIds?: string[];
  note: string;
}

export interface CentralMcCormickDormitoryInventoryEntry {
  house: string;
  id: string;
  center: Vec2;
  typology: "georgian-revival" | "small-house";
  confidence: "manual" | "inferred";
  heightMeters: number;
  levels: number;
  cohortStatus: "measured-cohort-control" | "measured-cohort-pair" | "unproven-generic";
}

export interface CentralMcCormickEntranceAnchor {
  buildingId?: string;
  house?: string;
  nodeId: string;
  position: Vec2;
  safeApproach?: Vec2;
}

export interface CentralMcCormickDependency {
  id: string;
  status: "dependency" | "active-external-owner" | "external/conditional";
  notes: string;
}

export const CENTRAL_MCCORMICK_ROUTE_EVIDENCE: {
  schemaVersion: number;
  id: string;
  status: "proof-registration-data-only";
  sourceArtifact: string;
  proofSequences: CentralMcCormickProofSequenceEvidence[];
  pedestrianLines: CentralMcCormickPedestrianLineEvidence[];
  roadAndServiceLines: CentralMcCormickRoadLineEvidence[];
  serviceAndParkingEvidence: {
    internalServiceRoadsMostlyWidthMeters: number;
    internalServiceRoadIds: string[];
    parkingAreas: { id: string; name?: string; center: Vec2 }[];
  };
  verticalAndLayeredEvidence: {
    measuredStairLine: { id: string; semanticStepCount: number; endpoints: [Vec2, Vec2]; note: string };
    shortStepBranch: { id: string; endpoints: [Vec2, Vec2] };
    bridgeSidewalk: { id: string; layer: number };
    directWestRangeFootwayIssue: { id: string; layer: number; issue: string };
    directServiceRoadIssue: { id: string; kind: "road"; issue: string };
  };
  unsupportedGaps: CentralMcCormickGapEvidence[];
  dormitoryInventory: CentralMcCormickDormitoryInventoryEntry[];
  entranceEvidence: {
    exactNodesAreNotSpawnPositions: true;
    cohortAnchors: CentralMcCormickEntranceAnchor[];
    additionalUnexpandedHouseEntrances: CentralMcCormickEntranceAnchor[];
    unexpandedHouseSafeApproaches: { house: string; label: string; position: Vec2; note: string }[];
  };
  dependencies: CentralMcCormickDependency[];
} = {
  schemaVersion: CENTRAL_MCCORMICK_ROUTE_EVIDENCE_SCHEMA_VERSION,
  id: "central-mccormick-route-evidence-v1",
  status: "proof-registration-data-only",
  sourceArtifact: ".artifacts/orchestrate/uva/central-mccormick-sequence-design-v1.json",
  proofSequences: [
    {
      id: "central-to-mccormick-residential-edge-v1",
      label: "Central Lawn toward the McCormick Road and Bonnycastle residential edge",
      proofRole: "mccormick-residential-edge",
      originLabel: "central Lawn axis intentional open-space frame",
      destinationLabel: "Bonnycastle Drive crossing at McCormick residential edge",
      positions: CENTRAL_TO_MCCORMICK_RESIDENTIAL_EDGE_POSITIONS,
      preflight: {
        frameCount: 33,
        pathLengthMeters: 833.881,
        meanFrameSpacingMeters: 26.059,
        maxFrameSpacingMeters: 46.499,
        collisionViolationFrames: 0,
        maxNearestLineDistanceMeters: 29.227,
        maxInteriorNearestLineDistanceMeters: 1.482,
        maxAbsTerrainToGroundDeltaMeters: 0.116,
        dominantLineIds: [
          "w267801636", "w1211958966", "w1204081216", "w223462140", "w339366962", "w911689948",
          "w609634825", "w734561210", "w612863369", "w611883428", "w656867820", "w335685367",
        ],
        openSpaceFrame: {
          index: 0,
          position: [-56.826, 133.862],
          nearestLineId: "w267801636",
          nearestLineDistanceMeters: 29.227,
          rationale: "intentional open-Lawn composition origin; open-space evidence rather than path-center proof",
        },
      },
    },
    {
      id: "mccormick-residential-court-loop-v1",
      label: "McCormick/Bonnycastle residential edge through lower court, Dabney/Kent courtyard, and northern residential edge",
      proofRole: "mccormick-court-loop",
      originLabel: "Bonnycastle Drive crossing end",
      destinationLabel: "northern residential edge near Humphreys/Page",
      positions: MCCORMICK_RESIDENTIAL_COURT_LOOP_POSITIONS,
      preflight: {
        frameCount: 20,
        pathLengthMeters: 479.237,
        meanFrameSpacingMeters: 25.223,
        maxFrameSpacingMeters: 41.755,
        collisionViolationFrames: 0,
        maxNearestLineDistanceMeters: 0,
        maxInteriorNearestLineDistanceMeters: 0,
        maxAbsTerrainToGroundDeltaMeters: 0,
        dominantLineIds: [
          "w335685367", "w341556548", "w338429401", "w930452346", "w1049685030", "w311357282",
          "w311357294", "w338429404", "w311357286", "w311357290", "w311357289", "w341713441", "w341713430",
        ],
      },
    },
  ],
  pedestrianLines: [
    { id: "w267801636", role: "central Lawn cross-axis/open-Lawn nearest line", widthMeters: 2, feature: "footway", surface: "paving-stones", endpoints: [[-97.6, 148.1], [-39.1, 173.4]] },
    { id: "w1211958966", role: "southward Lawn footway chain", widthMeters: 2, feature: "footway", surface: "paving-stones", endpoints: [[-51.7, 204.6], [-42.2, 180.9]] },
    { id: "w1204081216", role: "southward Lawn footway chain", widthMeters: 2, feature: "footway", surface: "paving-stones", endpoints: [[-64.8, 235.2], [-53.6, 208.9]] },
    { id: "w223462140", role: "winding south/west connector", widthMeters: 2, feature: "footway", surface: "concrete", endpoints: [[-126.1, 216.3], [-67.5, 241.6]] },
    { id: "w339366962", role: "West Range/Amphitheater connective footway", widthMeters: 2, feature: "footway", surface: "concrete", endpoints: [[-223.4, 143.8], [-63.7, 243.3]] },
    { id: "w911689948", role: "McCormick sidewalk approach", widthMeters: 2, feature: "sidewalk", endpoints: [[-223.4, 143.8], [-354.7, 216.7]] },
    { id: "w609634824", role: "Newcomb/McCormick crossing evidence", widthMeters: 2, feature: "crossing", surface: "asphalt", endpoints: [[-360.2, 208.1], [-354.7, 216.7]] },
    { id: "w609634825", role: "north/west-side sidewalk continuation", widthMeters: 2, feature: "sidewalk", surface: "paving-stones", endpoints: [[-354.7, 216.7], [-444.7, 221.9]] },
    { id: "w734561210", role: "Cabell/McCormick-edge crossing", widthMeters: 2, feature: "crossing", surface: "asphalt", endpoints: [[-459.2, 221.5], [-444.7, 221.9]] },
    { id: "w656867813", role: "Emmet bridge sidewalk chain", widthMeters: 2, feature: "sidewalk", surface: "concrete", endpoints: [[-459.2, 221.5], [-467.5, 220.7]] },
    { id: "w612863369", role: "Emmet bridge sidewalk", widthMeters: 2, feature: "sidewalk", surface: "concrete", layer: 1, endpoints: [[-467.5, 220.7], [-492.7, 219.2]] },
    { id: "w611883428", role: "long McCormick/residential-edge sidewalk", widthMeters: 2, feature: "sidewalk", surface: "concrete", endpoints: [[-492.7, 219.2], [-927.2, 65.1]] },
    { id: "w736656502", role: "Bonnycastle Drive crossing", widthMeters: 2, feature: "crossing", endpoints: [[-672, 166.6], [-663.8, 169.9]] },
    { id: "w736656501", role: "Bonnycastle Drive residential-edge sidewalk", widthMeters: 2, feature: "sidewalk", endpoints: [[-663.8, 169.9], [-649.6, 135.3]] },
    { id: "w656867820", role: "McCormick/Bonnycastle edge footway", widthMeters: 2, feature: "footway", endpoints: [[-661.9, 141.3], [-758.8, 129.7]] },
    { id: "w335685367", role: "Bonnycastle/McCormick crossing sidewalk", widthMeters: 2, feature: "sidewalk", surface: "concrete", endpoints: [[-663.8, 169.9], [-595.8, 199.2]] },
    { id: "w341556548", role: "upper residential-edge footway connector", widthMeters: 2, feature: "footway", endpoints: [[-639, 140], [-649.6, 135.3]] },
    { id: "w930452346", role: "Bonnycastle Drive sidewalk descent", widthMeters: 2, feature: "sidewalk", endpoints: [[-658.2, 133], [-616.4, 11.1]] },
    { id: "w338429401", role: "Bonnycastle/court footway descent", widthMeters: 2, feature: "footway", endpoints: [[-626.6, 11.9], [-644.2, 101]] },
    { id: "w1049685030", role: "lower service-edge footway", widthMeters: 2, feature: "footway", endpoints: [[-616.4, 11.1], [-480.7, 59.8]] },
    { id: "w311357282", role: "internal courtyard footway", widthMeters: 2, feature: "footway", endpoints: [[-739.8, 126.3], [-616.4, 11.1]] },
    { id: "w311357294", role: "lower internal courtyard footway", widthMeters: 2, feature: "footway", endpoints: [[-633.6, 8.7], [-754.5, -47]] },
    { id: "w338429404", role: "Dabney/Metcalf court footway", widthMeters: 2, feature: "footway", endpoints: [[-714, 4.6], [-682, 17.7]] },
    { id: "w311357290", role: "Dabney/Kent courtyard climb", widthMeters: 2, feature: "footway", endpoints: [[-694.3, 27.3], [-691.6, 56.8]] },
    { id: "w311357289", role: "central courtyard footway", widthMeters: 2, feature: "footway", endpoints: [[-766.7, 24.4], [-659.3, 70.7]] },
    { id: "w311357286", role: "internal courtyard footway", widthMeters: 2, feature: "footway", endpoints: [[-675, 94.9], [-771.3, 51.2]] },
    { id: "w341713441", role: "northern court connector footway", widthMeters: 2, feature: "footway", endpoints: [[-664.6, 130.2], [-681.7, 71.9]] },
    { id: "w341713430", role: "northern residential-edge footway", widthMeters: 2, feature: "footway", endpoints: [[-664.6, 130.2], [-820.6, 91.4]] },
  ],
  roadAndServiceLines: [
    { id: "w135994164", name: "McCormick Road", widthMeters: 6, lengthMeters: 197.162, endpoints: [[-465.1, 215.1], [-280.8, 168.5]], note: "east approach; in initial circulation allowlist" },
    { id: "w135994163", name: "McCormick Road", widthMeters: 6, lengthMeters: 28.014, endpoints: [[-493.1, 214.2], [-465.1, 215.1]], note: "short bridge/layer +1 segment" },
    { id: "w341713427", name: "McCormick Road", widthMeters: 6, lengthMeters: 185, endpoints: [[-672, 174.8], [-493.1, 214.2]], note: "core dormitory-edge road; not in initial circulation cross-section allowlist" },
    { id: "w341713428", name: "McCormick Road", widthMeters: 8, lengthMeters: 174, endpoints: [[-830.5, 103.2], [-672, 174.8]], note: "western continuation; not in initial circulation cross-section allowlist" },
    { id: "w656867827", name: "McCormick Road", widthMeters: 6, lengthMeters: 71.3, note: "connector in initial circulation allowlist" },
    { id: "w656867826", name: "McCormick Road", widthMeters: 6, lengthMeters: 246.9, endpoints: [[-218.4, 134], [-108.3, -86.6]], note: "eastern/central chain in initial circulation allowlist" },
    { id: "w19775708", name: "Bonnycastle Drive", widthMeters: 7, lengthMeters: 165.3, endpoints: [[-672, 174.8], [-607.4, 22.7]] },
    { id: "w19777857", name: "Hancock Drive", widthMeters: 7, lengthMeters: 176.2, endpoints: [[-830.5, 103.2], [-762.4, -59.3]] },
  ],
  serviceAndParkingEvidence: {
    internalServiceRoadsMostlyWidthMeters: 4.5,
    internalServiceRoadIds: ["w311357276", "w311357277", "w311357300", "w311357302", "w311357450", "w1456208868", "w1456208869"],
    parkingAreas: [
      { id: "w311357278", name: "R1 Permit", center: [-578.9, 45.6] },
      { id: "w341556532", name: "R2 Permit", center: [-522.9, 174.9] },
      { id: "w341571026", name: "R2 Permit", center: [-564.3, 137] },
      { id: "w341571027", name: "R2 Permit", center: [-539.1, 178.3] },
      { id: "w341709086", center: [-778.6, 76.6] },
      { id: "w341709087", center: [-690.8, 114.9] },
    ],
  },
  verticalAndLayeredEvidence: {
    measuredStairLine: {
      id: "w273582962",
      semanticStepCount: 18,
      endpoints: [[-49.9, 249.3], [-63.7, 243.3]],
      note: "nearby measured stair shortcut; not the primary proof route",
    },
    shortStepBranch: { id: "w1204081215", endpoints: [[-66.6, 239.4], [-64.8, 235.2]] },
    bridgeSidewalk: { id: "w612863369", layer: 1 },
    directWestRangeFootwayIssue: {
      id: "w267801594",
      layer: -1,
      issue: "surface footway excluded by current nearestSurfacePedestrianLine layer filter",
    },
    directServiceRoadIssue: {
      id: "w339385998",
      kind: "road",
      issue: "direct desire-line probe depends on asphalt service/road segment and fails current interior pedestrian-line threshold",
    },
  },
  unsupportedGaps: [
    {
      id: "newcomb-mccormick-intersection",
      kind: "intersection",
      status: "unsupported-unmeasured-gap",
      positions: [[-354.7, 216.7]],
      lineIds: ["w609634824", "w911689948"],
      note: "proof captures the current threshold only; no measured corner radii or intersection cross-section are registered",
    },
    {
      id: "cabell-mccormick-edge-crossing",
      kind: "intersection",
      status: "unsupported-unmeasured-gap",
      positions: [[-444.7, 221.9], [-459.2, 221.5]],
      lineIds: ["w609634825", "w734561210"],
      note: "crossing evidence exists, but the intersection construction remains unmeasured",
    },
    {
      id: "emmet-mccormick-bridge-threshold",
      kind: "bridge",
      status: "unsupported-unmeasured-gap",
      positions: [[-459.2, 221.5], [-492.7, 219.2]],
      lineIds: ["w656867813", "w612863369", "w135994163"],
      note: "bridge/layer chain is proof-of-current-experience only; no measured bridge deck, curb, gutter, parapet, or intersection cross-section is invented",
    },
    {
      id: "mccormick-dormitory-frontage-cross-section",
      kind: "road-cross-section",
      status: "dependency",
      lineIds: ["w341713427", "w341713428"],
      note: "these dormitory-edge road segments are outside the initial circulation cross-section allowlist and must be evaluated explicitly before visual reconstruction",
    },
    {
      id: "direct-west-range-desire-line",
      kind: "desire-line",
      status: "excluded-from-first-proof",
      lineIds: ["w267801594", "w339385998"],
      note: "direct route is excluded because layer=-1 footway semantics and service-road dependence fail the current pedestrian-line proof contract",
    },
    {
      id: "residential-service-parking-edge-hierarchy",
      kind: "service-edge",
      status: "unsupported-unmeasured-gap",
      lineIds: ["w311357276", "w311357277", "w311357300", "w311357302", "w311357450", "w1456208868", "w1456208869"],
      note: "service roads and parking pockets are spatially registered but lack evidence-backed public/court/service/back-of-house hierarchy",
    },
  ],
  dormitoryInventory: [
    { house: "Hancock", id: "w44528094", center: [-715.4, -40.1], typology: "georgian-revival", confidence: "manual", heightMeters: 14.1, levels: 2, cohortStatus: "measured-cohort-control" },
    { house: "Bonnycastle", id: "w44528229", center: [-649, -11.5], typology: "small-house", confidence: "inferred", heightMeters: 7.5, levels: 2, cohortStatus: "unproven-generic" },
    { house: "Metcalf", id: "w338429400", center: [-739, -6.7], typology: "small-house", confidence: "inferred", heightMeters: 13.5, levels: 4, cohortStatus: "unproven-generic" },
    { house: "Lefevre", id: "w44528657", center: [-773.9, 19], typology: "small-house", confidence: "inferred", heightMeters: 13.5, levels: 4, cohortStatus: "unproven-generic" },
    { house: "Dabney", id: "w44528132", center: [-656.2, 28.4], typology: "georgian-revival", confidence: "manual", heightMeters: 11.2, levels: 4, cohortStatus: "measured-cohort-pair" },
    { house: "Humphreys", id: "w338429291", center: [-746.5, 68.9], typology: "small-house", confidence: "inferred", heightMeters: 13.5, levels: 4, cohortStatus: "unproven-generic" },
    { house: "Kent", id: "w338429403", center: [-651.4, 70.8], typology: "georgian-revival", confidence: "manual", heightMeters: 10.8, levels: 4, cohortStatus: "measured-cohort-pair" },
    { house: "Emmet", id: "w44528235", center: [-703.7, 86.6], typology: "small-house", confidence: "inferred", heightMeters: 13.5, levels: 4, cohortStatus: "unproven-generic" },
    { house: "Echols", id: "w44528738", center: [-781.5, 94.2], typology: "small-house", confidence: "inferred", heightMeters: 13.5, levels: 4, cohortStatus: "unproven-generic" },
    { house: "Page", id: "w338429292", center: [-698.8, 128.8], typology: "small-house", confidence: "inferred", heightMeters: 13.5, levels: 4, cohortStatus: "unproven-generic" },
  ],
  entranceEvidence: {
    exactNodesAreNotSpawnPositions: true,
    cohortAnchors: [
      { buildingId: "w338429403", nodeId: "n3455073143", position: [-650.5, 87.5], safeApproach: [-645.9, 89.9] },
      { buildingId: "w338429403", nodeId: "n3488227205", position: [-659.3, 70.7], safeApproach: [-663.9, 68.7] },
      { buildingId: "w44528132", nodeId: "n3488227218", position: [-659.7, 36.3], safeApproach: [-661.5, 40.8] },
      { buildingId: "w44528132", nodeId: "n3455073154", position: [-682, 17.7], safeApproach: [-687.8, 15.3] },
      { buildingId: "w44528094", nodeId: "n3455072127", position: [-690.2, -29.3], safeApproach: [-682.3, -25.7] },
      { buildingId: "w44528094", nodeId: "n3488232857", position: [-718.6, -32.6], safeApproach: [-720.6, -28.1] },
      { buildingId: "w44528094", nodeId: "n3488232858", position: [-712, -47], safeApproach: [-711.5, -47.9] },
    ],
    additionalUnexpandedHouseEntrances: [
      { house: "Bonnycastle", nodeId: "n3455072129", position: [-674.5, -22.2] },
      { house: "Bonnycastle", nodeId: "n3488232853", position: [-652.6, -4] },
      { house: "Bonnycastle", nodeId: "n3488232854", position: [-646.8, -19.4] },
      { house: "Metcalf", nodeId: "n3455073151", position: [-714, 4.6] },
      { house: "Lefevre", nodeId: "n3488227208", position: [-785.6, 45.9] },
      { house: "Lefevre", nodeId: "n3488227234", position: [-766.7, 24.4] },
      { house: "Humphreys", nodeId: "n3455072135", position: [-738.9, 69.8] },
      { house: "Emmet", nodeId: "n3455072136", position: [-711.2, 82.2] },
      { house: "Emmet", nodeId: "n3488253170", position: [-692.8, 59.7] },
      { house: "Echols", nodeId: "n3488251786", position: [-784.7, 101.4] },
      { house: "Page", nodeId: "n3488251732", position: [-702.1, 136.1] },
      { house: "Page", nodeId: "n3488265921", position: [-673.5, 139.6] },
    ],
    unexpandedHouseSafeApproaches: [
      { house: "Bonnycastle", label: "east", position: [-646.4, -20.6], note: "collision-free standoff used in preflight; not an exact entrance node" },
      { house: "Bonnycastle", label: "court", position: [-654.4, -0.1], note: "collision-free standoff used in preflight; not an exact entrance node" },
    ],
  },
  dependencies: [
    { id: "circulation-cross-sections", status: "dependency", notes: "multi-assembly support plus McCormick two-sided evidence; must evaluate w341713427/w341713428, not only the initial eastern allowlist" },
    { id: "frontage-evidence", status: "dependency", notes: "public/court/service/party/back edge roles and entrance assignment for all ten houses" },
    { id: "facade-shader-material-repair", status: "active-external-owner", notes: "final acceptance blocked while striping/speckle/bare-dark-hole defects remain unresolved" },
    { id: "selective-depth-ordinary-fabric", status: "external/conditional", notes: "relevant only if expansion uses shared architecture systems; do not overlap ownership" },
    { id: "measured-building-evidence-freshness", status: "dependency", notes: "R5 measured evidence now covers nine cohort houses; only Metcalf remains a derived OSM-level height control" },
    { id: "vertical-link-terrain-evidence", status: "dependency", notes: "stairs, steep footways, retaining/terrace edges, bridge decks, and collision must agree" },
    { id: "central-southlawn-connective-fabric", status: "active-external-owner", notes: "do not duplicate or conflict" },
  ],
};
