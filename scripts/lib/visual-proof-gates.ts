import type { Vec2, WorldTerrain } from "../../src/types/world";
import { createTerrainSampler, type TerrainSampler } from "../../src/game/world/terrain-sampler";

export interface VisualProofRendererState {
  calls: number;
  triangles: number;
  geometries: number;
  textures: number;
  programs: number;
}

export interface VisualProofPlayerState {
  x: number;
  y: number;
  z: number;
  yaw: number;
}

export interface VisualProofDestinationState {
  x: number;
  z: number;
  yaw: number;
  targetX: number;
  targetZ: number;
  aimX: number;
  aimZ: number;
  arrivalOffset: number;
  groundY: number;
  targetTreeId?: string;
  targetTreeHeightMeters?: number;
  targetTreeCrownRadiusMeters?: number;
  clusterTreeCount?: number;
  measuredClusterTreeCount?: number;
  viewConcept?: string;
}

export interface VisualProofTeleportGroundingEvidence {
  method: "explicit-groundY";
  hookAvailable: boolean;
  requestedGroundY: number | null;
  naturalFallWaitMs: number;
  renderCompositionSettleMs: number;
  immediatePlayerY: number | null;
  immediateGroundErrorMeters: number | null;
  firstFramePlayerY: number | null;
  firstFrameGroundErrorMeters: number | null;
  firstFrameProbeTimedOut: boolean;
  firstFrameProbeTimeoutMs: number;
  settledPlayerY: number | null;
  settledGroundErrorMeters: number | null;
}

export interface VisualProofLandmarkMetadata {
  id: string;
  name: string;
  position: [number, number];
}

export interface VisualProofWorldPointMetadata {
  id: string;
  kind: string;
  position: readonly [number, number];
  tags?: Record<string, string> | undefined;
}

export interface VisualProofWorldBuildingMetadata {
  id: string;
  footprint: readonly Vec2[];
}

export interface VisualProofWorldMetadata {
  landmarks: readonly VisualProofLandmarkMetadata[];
  points?: readonly VisualProofWorldPointMetadata[] | undefined;
  buildings?: readonly VisualProofWorldBuildingMetadata[] | undefined;
  terrain?: WorldTerrain | undefined;
}

export interface VisualProofAssertionProfile {
  playerHorizontalToleranceMeters: number;
  playerGroundToleranceMeters: number;
  playerYawToleranceDegrees: number;
  screenshotMinimumBytes: number;
  rendererMinimums: VisualProofRendererState;
}

export interface VisualProofVegetationGateTarget {
  treeId: string;
  standoffMeters: number;
  standoffAngleRadians: number;
  viewConcept: string;
  minimumMeasuredTreesWithin28m: number;
  minimumTreesWithin28m: number;
  maximumTerrainSlope: number;
  maximumTerrainReliefMeters: number;
}

export interface VisualProofScreenshotPixelMetrics {
  width: number;
  height: number;
  sampleCount: number;
  warmBrickShare: number;
  coolGlassShare: number;
  paleLowChromaShare: number;
  localContrastMean: number;
  edgeDensity: number;
  orangeShare: number;
}

export interface VisualProofScreenshotPixelExpectations {
  minimumWarmBrickShare: number;
  minimumCoolGlassShare: number;
  minimumPaleLowChromaShare: number;
  minimumLocalContrastMean: number;
  minimumEdgeDensity: number;
}

export interface VisualProofCuratedViewTarget {
  frame: { ux: number; uz: number; vx: number; vz: number };
  playerPlanU: number;
  playerPlanV: number;
  targetPlanU: number;
  targetPlanV: number;
  viewConcept: string;
  requiredCues: readonly string[];
  pixelExpectations?: VisualProofScreenshotPixelExpectations;
}

export interface VisualProofObjectFixedViewTarget {
  playerX: number;
  playerZ: number;
  targetX: number;
  targetZ: number;
  viewConcept: string;
  expectedObjects: readonly { id: string; kind: string }[];
  negativeControlRadiusMeters?: number | undefined;
}

export interface VisualProofCollisionProbe {
  raycastDown(x: number, z: number, fromY: number): number | null;
  resolveCircle?(x: number, z: number, radius: number, feetY?: number): readonly unknown[];
  resolveCapsule?(x: number, z: number, radius: number, bottomY: number, topY: number): readonly unknown[];
}

export interface VisualProofGateDefinition {
  id: string;
  kind: "landmark-arrival" | "vegetation-close" | "curated-view" | "object-fixed-view";
  note: string;
  landmarkId: string | null;
  aimLandmarkId: string | null;
  humanReview: string;
  vegetationTarget?: VisualProofVegetationGateTarget;
  curatedView?: VisualProofCuratedViewTarget;
  objectFixedView?: VisualProofObjectFixedViewTarget;
}

export interface VisualProofMachineCheck {
  id: string;
  pass: boolean;
  actual: number | string | boolean | null;
  expected: number | string | boolean;
  detail?: string;
}

export interface VisualProofGateObservation {
  destination: VisualProofDestinationState | null;
  player: VisualProofPlayerState | null;
  renderer: VisualProofRendererState | null;
  screenshotBytes: number | null;
  screenshotPixels: VisualProofScreenshotPixelMetrics | null;
  collisionCircleHits: number | null;
  collisionCapsuleHits: number | null;
  grounding: VisualProofTeleportGroundingEvidence | null;
  consoleErrorCount: number;
  pageErrorCount: number;
}

export interface VisualProofCliArgs {
  url: string;
  outDir: string;
  listGates: boolean;
  help: boolean;
  menuTimeoutMs: number;
  gateIds: readonly string[] | null;
}

export const VISUAL_PROOF_SCHEMA_VERSION = 1;
export const VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS = 500;
export const VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS = 1300;

export const VISUAL_PROOF_ASSERTIONS: VisualProofAssertionProfile = {
  playerHorizontalToleranceMeters: 0.05,
  playerGroundToleranceMeters: 0.05,
  playerYawToleranceDegrees: 0.25,
  screenshotMinimumBytes: 1024,
  rendererMinimums: {
    calls: 1,
    triangles: 1,
    geometries: 1,
    textures: 1,
    programs: 1,
  },
};

export const VEGETATION_CLOSE_VIEW_TARGET: VisualProofVegetationGateTarget = {
  treeId: "n3465746670",
  standoffMeters: 28,
  standoffAngleRadians: Math.PI * 1.5,
  viewConcept: "open-lawn-panel-measured-tree-row",
  minimumMeasuredTreesWithin28m: 2,
  minimumTreesWithin28m: 5,
  maximumTerrainSlope: 0.35,
  maximumTerrainReliefMeters: 0.4,
};

// The frame mirrors SCOTT_STADIUM_FRAME in src/game/world/landmarks/athletic.ts
// (positive v points from the field toward the open north end and video board);
// test/visual-proof-gates.test.ts pins the two definitions to the same values.
export const SCOTT_BOWL_INTERIOR_VIEW: VisualProofCuratedViewTarget = {
  frame: { ux: 0.9541, uz: -0.2994, vx: -0.2994, vz: -0.9541 },
  playerPlanU: 0,
  playerPlanV: -45,
  targetPlanU: 0,
  targetPlanV: 100,
  viewConcept: "field-level-south-to-open-north-bowl",
  requiredCues: ["natural-grass-field", "seating-rows-east-west", "open-north-end-hill", "video-board"],
};

export const SHANNON_PROOF_FRAME = {
  ux: 0.919276329129353,
  uz: 0.3936127928592533,
  vx: 0.3936127928592533,
  vz: -0.9192763291293533,
} as const;

export const SHANNON_ENTRANCE_CLOSE_VIEW: VisualProofCuratedViewTarget = {
  frame: SHANNON_PROOF_FRAME,
  playerPlanU: 8,
  playerPlanV: 65,
  targetPlanU: 0,
  targetPlanV: 42.5,
  viewConcept: "north-entry-portal-stairs-reading-room-glass",
  requiredCues: [
    "north-entry-portal",
    "stairs-treads-rails",
    "lower-windows",
    "arched-reading-room-glass",
    "brick-cream-relief",
  ],
  pixelExpectations: {
    minimumWarmBrickShare: 0.22,
    minimumCoolGlassShare: 0.045,
    minimumPaleLowChromaShare: 0.024,
    minimumLocalContrastMean: 0.025,
    minimumEdgeDensity: 0.019,
  },
};

export const SHANNON_SOUTH_ROOFLINE_VIEW: VisualProofCuratedViewTarget = {
  frame: SHANNON_PROOF_FRAME,
  playerPlanU: 0,
  playerPlanV: -58,
  targetPlanU: 0,
  targetPlanV: -32,
  viewConcept: "south-entrance-plinth-hillside-roofline",
  requiredCues: [
    "south-entrance-plinth",
    "hillside-stairs-rails",
    "rear-upper-windows",
    "roofline-monitor",
  ],
  pixelExpectations: {
    minimumWarmBrickShare: 0.115,
    minimumCoolGlassShare: 0.021,
    minimumPaleLowChromaShare: 0.13,
    minimumLocalContrastMean: 0.063,
    minimumEdgeDensity: 0.044,
  },
};


// The Rotunda close view is specified in simulator-local x/z meters, so an
// identity basis is deliberate. The colonnade view below uses the Lawn-axis
// basis instead because its acceptance depends on looking along the covered
// walkway rather than across a column line.
export const ACADEMICAL_FIXED_VIEW_FRAME = {
  ux: 1,
  uz: 0,
  vx: 0,
  vz: 1,
} as const;

export const ROTUNDA_PORTICO_CLOSE_VIEW: VisualProofCuratedViewTarget = {
  frame: ACADEMICAL_FIXED_VIEW_FRAME,
  playerPlanU: -11.561233007535423,
  playerPlanV: 44.55514897281432,
  targetPlanU: 0,
  targetPlanV: 0,
  viewConcept: "rotunda-portico-close-south",
  requiredCues: [
    "six-column-portico",
    "stair-treads-rails",
    "terrace-balustrade",
    "lower-arched-fanlights",
    "sash-divisions",
    "shallow-dome-profile",
  ],
};

export const LAWN_AXIS_FIXED_VIEW_FRAME = {
  ux: -0.3916348343665067,
  uz: 0.9201207293125826,
  vx: 0.9201207293125826,
  vz: 0.3916348343665067,
} as const;

export const EAST_LAWN_COLONNADE_INTERIOR_VIEW: VisualProofCuratedViewTarget = {
  frame: LAWN_AXIS_FIXED_VIEW_FRAME,
  playerPlanU: -109.37402732322184,
  playerPlanV: 30.64818271876066,
  targetPlanU: -54.07402732322184,
  targetPlanV: 30.64818271876066,
  viewConcept: "east-lawn-colonnade-interior",
  requiredCues: [
    "herringbone-brick-floor",
    "fine-room-bay-rhythm",
    "column-depth-spacing",
    "white-ceiling",
    "red-brick-inner-wall",
    "paneled-doors",
    "dark-louvered-shutters",
  ],
};


export const MCCORMICK_OBSERVATORY_CLOSE_VIEW: VisualProofCuratedViewTarget = {
  frame: ACADEMICAL_FIXED_VIEW_FRAME,
  playerPlanU: 24,
  playerPlanV: 30,
  targetPlanU: 0,
  targetPlanV: 0,
  viewConcept: "mccormick-observatory-close-southeast",
  requiredCues: [
    "round-brick-drum",
    "metal-observatory-dome",
    "three-dome-apertures",
    "stone-trimmed-buttresses",
    "compact-wing-additions",
  ],
};

export const CENTRAL_OBJECT_FIXED_VIEWS: readonly VisualProofObjectFixedViewTarget[] = [
  {
    playerX: -55, playerZ: -16, targetX: -48, targetZ: -7.5,
    viewConcept: "objects-rotunda-terrace-bench-water",
    expectedObjects: [
      { id: "n3455073470", kind: "drinking-water" },
      { id: "n3455073469", kind: "bench" },
      { id: "n3455073471", kind: "bench" },
    ],
  },
  {
    playerX: -96, playerZ: 28, targetX: -85, targetZ: 15,
    viewConcept: "objects-lawn-colonnade-bench-garden",
    expectedObjects: [{ id: "n12115708656", kind: "bench" }],
  },
  {
    playerX: -42, playerZ: 248, targetX: -38, targetZ: 256,
    viewConcept: "objects-lawn-south-waste-threshold",
    expectedObjects: [{ id: "n3169796688", kind: "waste-bin" }],
  },
  {
    playerX: -172, playerZ: 266, targetX: -168, targetZ: 274,
    viewConcept: "objects-old-cabell-racks-steps",
    expectedObjects: [{ id: "n2783934610", kind: "bicycle-rack" }],
  },
  {
    playerX: -176, playerZ: 17, targetX: -168, targetZ: 8,
    viewConcept: "objects-newcomb-bollard-line",
    expectedObjects: [
      { id: "n3455064363", kind: "bollard" },
      { id: "n3455064364", kind: "bollard" },
      { id: "n3455064365", kind: "bollard" },
      { id: "n3455064366", kind: "bollard" },
      { id: "n3455064367", kind: "bollard" },
      { id: "n3455064368", kind: "bollard" },
    ],
  },
  {
    playerX: -286, playerZ: 45, targetX: -292, targetZ: 56,
    viewConcept: "objects-newcomb-racks-benches",
    expectedObjects: [
      { id: "n3455073552", kind: "bicycle-rack" },
      { id: "n3455078047", kind: "bicycle-rack" },
      { id: "n3455073550", kind: "bench" },
      { id: "n3455073553", kind: "bench" },
    ],
  },
  {
    playerX: -132, playerZ: -184, targetX: -135, targetZ: -187,
    viewConcept: "objects-shannon-kerb-tactile-context",
    expectedObjects: [],
  },
  {
    playerX: 126.7, playerZ: -435.3, targetX: 130.3, targetZ: -438.8,
    viewConcept: "objects-beta-bridge-negative-control",
    expectedObjects: [],
    negativeControlRadiusMeters: 40,
  },
  {
    playerX: -280, playerZ: 38, targetX: -292, targetZ: 52,
    viewConcept: "objects-wide-newcomb-context",
    expectedObjects: [],
  },
];

export const VISUAL_PROOF_GATES: readonly VisualProofGateDefinition[] = [
  ...CENTRAL_OBJECT_FIXED_VIEWS.map((objectFixedView) => ({
    id: objectFixedView.viewConcept,
    kind: "object-fixed-view" as const,
    landmarkId: null,
    aimLandmarkId: null,
    note: `Central ground-object acceptance view: ${objectFixedView.viewConcept}`,
    humanReview: "Confirm the evidence-backed object is legible at walking scale without blocking the path or appearing as invented clutter.",
    objectFixedView,
  })),
  {
    id: "rotunda-arrival",
    kind: "landmark-arrival",
    landmarkId: "rotunda",
    aimLandmarkId: null,
    note: "Rotunda frontage and south stair approach",
    humanReview: "Confirm the Rotunda reads as an outdoor walking-scale frontage rather than a blank close wall.",
  },
  {
    id: "lawn-axis",
    kind: "landmark-arrival",
    landmarkId: "the-lawn",
    aimLandmarkId: "rotunda",
    note: "Lawn axis, terraces, colonnades, vegetation",
    humanReview: "Confirm the Lawn axis composition preserves colonnade depth, terrace structure, and coherent vegetation volume.",
  },
  {
    id: "pavilion-v-colonnade",
    kind: "landmark-arrival",
    landmarkId: "pavilion-v",
    aimLandmarkId: null,
    note: "Pavilion/colonnade walking-scale detail",
    humanReview: "Confirm pavilion and colonnade detail remains legible at walking scale.",
  },
  {
    id: "rotunda-portico-close-south",
    kind: "curated-view",
    landmarkId: "rotunda",
    aimLandmarkId: null,
    note: "Close south portico, stair treads/rails, terrace balustrade, fanlights, sash divisions, shallow dome profile",
    humanReview: "Confirm six principal columns, detailed stair/terrace approach, balustrade rhythm, brick lower level fanlights, recessed openings, and the shallow light dome are legible without invented carved ornament.",
    curatedView: ROTUNDA_PORTICO_CLOSE_VIEW,
  },
  {
    id: "east-lawn-colonnade-interior",
    kind: "curated-view",
    landmarkId: "the-lawn",
    aimLandmarkId: null,
    note: "Interior colonnade brick floor, fine room bays, column depth, paneled doors and dark shutters",
    humanReview: "Confirm the colonnade reads as a narrow outdoor room with fine repetitive bays, red brick inner wall, white ceiling/columns, paneled doors, dark shutters, and brick paving.",
    curatedView: EAST_LAWN_COLONNADE_INTERIOR_VIEW,
  },
  {
    id: "old-cabell-arrival",
    kind: "landmark-arrival",
    landmarkId: "old-cabell-hall",
    aimLandmarkId: null,
    note: "South end of the Academical Village",
    humanReview: "Confirm Old Cabell terminates the Academical Village without excessive empty foreground.",
  },
  {
    id: "new-cabell-arrival",
    kind: "landmark-arrival",
    landmarkId: "new-cabell-hall",
    aimLandmarkId: null,
    note: "New Cabell massing, central glass stair, terraces, and south entry",
    humanReview: "Confirm New Cabell's detailed entrance composition, terraces, and massing remain visually balanced.",
  },
  {
    id: "mcintire-arrival",
    kind: "landmark-arrival",
    landmarkId: "mcintire-amphitheatre",
    aimLandmarkId: null,
    note: "McIntire Amphitheatre skene wall, stage panels, and open-air scale",
    humanReview: "Confirm the amphitheatre reads as an open-air performance space with visible stage and skene structure.",
  },
  {
    id: "fralin-arrival",
    kind: "landmark-arrival",
    landmarkId: "fralin-museum",
    aimLandmarkId: null,
    note: "Fralin Museum neoclassical front and roofline",
    humanReview: "Confirm the Fralin entrance frontage and roofline are visible without close wall dominance.",
  },
  {
    id: "memorial-gym-arrival",
    kind: "landmark-arrival",
    landmarkId: "memorial-gymnasium",
    aimLandmarkId: null,
    note: "Memorial Gymnasium giant bays, arches, and slate roofscape",
    humanReview: "Confirm Memorial Gymnasium's broad bay rhythm, arches, and roofscape fit the first-person composition.",
  },
  {
    id: "shannon-frontage",
    kind: "landmark-arrival",
    landmarkId: "shannon-library",
    aimLandmarkId: null,
    note: "Shannon architectural envelope and entrance frontage",
    humanReview: "Confirm Shannon's architectural envelope and entry frontage are legible at walking scale.",
  },
  {
    id: "shannon-entrance-close",
    kind: "curated-view",
    landmarkId: "shannon-library",
    aimLandmarkId: null,
    note: "Close north entry portal, stairs/treads/rails, lower windows, arched reading-room glass, brick/cream relief",
    humanReview: "Confirm the close north-side composition visibly resolves the entry portal, stair treads and rails, lower windows, arched reading-room glass, and brick/cream relief.",
    curatedView: SHANNON_ENTRANCE_CLOSE_VIEW,
  },
  {
    id: "shannon-south-roofline",
    kind: "curated-view",
    landmarkId: "shannon-library",
    aimLandmarkId: null,
    note: "South entrance/plinth, hillside stairs/rails, rear upper windows, roofline/monitor",
    humanReview: "Confirm the south-side composition visibly resolves the entrance and plinth, hillside stairs and rails, rear upper windows, and roofline monitor.",
    curatedView: SHANNON_SOUTH_ROOFLINE_VIEW,
  },
  {
    id: "newcomb-plaza",
    kind: "landmark-arrival",
    landmarkId: "newcomb-hall",
    aimLandmarkId: null,
    note: "Newcomb approach, plaza, and Central Grounds elevation",
    humanReview: "Confirm the Newcomb approach preserves plaza space and the Central Grounds elevation relationship.",
  },
  {
    id: "beta-bridge-approach",
    kind: "landmark-arrival",
    landmarkId: "beta-bridge",
    aimLandmarkId: null,
    note: "Bridge deck, underpass relationship, walls, and paint surface",
    humanReview: "Confirm Beta Bridge reads as a bridge/underpass approach rather than a flat wall or roadway fragment.",
  },
  {
    id: "scott-stadium-arrival",
    kind: "landmark-arrival",
    landmarkId: "scott-stadium",
    aimLandmarkId: null,
    note: "Stadium bowl, concourse, gates, hill/plinth relationship",
    humanReview: "Confirm Scott Stadium's arrival exposes the bowl/concourse scale and terrain relationship.",
  },
  {
    id: "scott-bowl-interior",
    kind: "curated-view",
    landmarkId: "scott-stadium",
    aimLandmarkId: null,
    note: "Field-level bowl interior: field, seating rows, open north end, video board",
    humanReview: "Confirm the field-level interior composition shows the grass field, east/west seating rows, the open north end hill, and the video board in one walking-scale view.",
    curatedView: SCOTT_BOWL_INTERIOR_VIEW,
  },
  {
    id: "jpj-arrival",
    kind: "landmark-arrival",
    landmarkId: "john-paul-jones-arena",
    aimLandmarkId: null,
    note: "Arena massing, entrance asymmetry, apron/plinth",
    humanReview: "Confirm the arena entrance asymmetry and apron/plinth relationship remain legible.",
  },
  {
    id: "ohill-skyline",
    kind: "landmark-arrival",
    landmarkId: "observatory-hill",
    aimLandmarkId: "rotunda",
    note: "O'Hill elevation and distant Grounds skyline",
    humanReview: "Confirm the elevated view produces a readable distant Grounds skyline rather than obstruction or empty terrain.",
  },
  {
    id: "mccormick-observatory-close",
    kind: "curated-view",
    landmarkId: "observatory-hill",
    aimLandmarkId: null,
    note: "Close McCormick Observatory round brick drum, metal dome, apertures, buttresses, and compact additions",
    humanReview: "Confirm McCormick Observatory reads as a round brick observatory with a light metal dome rather than a generic rectangular box, while the false OMERF candidate remains distinct.",
    curatedView: MCCORMICK_OBSERVATORY_CLOSE_VIEW,
  },
  {
    id: "vegetation-close",
    kind: "vegetation-close",
    landmarkId: null,
    aimLandmarkId: null,
    note: "Open close-range measured-tree row with trunk/crown coherence",
    humanReview: "Confirm the unobstructed walking-scale view is vegetation-led and evaluates measured trunk/crown coherence rather than architecture or retaining walls.",
    vegetationTarget: VEGETATION_CLOSE_VIEW_TARGET,
  },
];

export function parseVisualProofCliArgs(argv: readonly string[]): VisualProofCliArgs {
  const positional: string[] = [];
  let listGates = false;
  let help = false;
  let menuTimeoutMs = 60000;
  let gateIds: readonly string[] | null = null;
  for (const arg of argv) {
    if (arg === "--list-gates") listGates = true;
    else if (arg === "--help" || arg === "-h") help = true;
    else if (arg.startsWith("--gates=")) {
      gateIds = arg.slice("--gates=".length).split(",").map((id) => id.trim()).filter(Boolean);
      if (gateIds.length === 0) throw new Error("--gates must name at least one gate id");
    }
    else if (arg.startsWith("--menu-timeout-ms=")) {
      const parsed = Number(arg.slice("--menu-timeout-ms=".length));
      if (!Number.isInteger(parsed) || parsed < 1000 || parsed > 120000) {
        throw new Error("--menu-timeout-ms must be an integer between 1000 and 120000");
      }
      menuTimeoutMs = parsed;
    }
    else if (arg.startsWith("--")) throw new Error(`Unknown visual proof option: ${arg}`);
    else positional.push(arg);
  }
  return {
    url: positional[0] ?? "http://localhost:4444",
    outDir: positional[1] ?? ".artifacts/verify-uva/visual-proof-matrix",
    listGates,
    help,
    menuTimeoutMs,
    gateIds,
  };
}

export function visualProofUsage(): string {
  return [
    "Usage: npm run visual:proof -- [--list-gates] [--gates=id,id] [--menu-timeout-ms=60000] [url] [outdir]",
    "",
    "Captures the visual proof matrix and writes visual-proof-matrix.json plus visual-proof-exceptions.json.",
    "The positional url/outdir form remains supported for existing automation.",
    "The finite menu timeout only bounds proof harness startup; missing menu controls still fail the run.",
    "",
    "Examples:",
    "  npm run visual:proof -- http://localhost:4444 .artifacts/verify-uva/visual-proof-matrix",
    "  npm run visual:proof -- --list-gates",
  ].join("\n");
}

export function gateDefinitionFor(id: string): VisualProofGateDefinition | null {
  return VISUAL_PROOF_GATES.find((gate) => gate.id === id) ?? null;
}

export function expectedMetadataForGate(
  gate: VisualProofGateDefinition,
  world: VisualProofWorldMetadata,
): {
  landmark: VisualProofLandmarkMetadata | null;
  aimLandmark: VisualProofLandmarkMetadata | null;
  missing: string[];
} {
  const landmark = gate.landmarkId ? world.landmarks.find((item) => item.id === gate.landmarkId) ?? null : null;
  const aimLandmark = gate.aimLandmarkId ? world.landmarks.find((item) => item.id === gate.aimLandmarkId) ?? null : null;
  const missing: string[] = [];
  if (gate.landmarkId && !landmark) missing.push(`landmark:${gate.landmarkId}`);
  if (gate.aimLandmarkId && !aimLandmark) missing.push(`aimLandmark:${gate.aimLandmarkId}`);
  return { landmark, aimLandmark, missing };
}

function curatedViewPositions(
  view: VisualProofCuratedViewTarget,
  origin: readonly [number, number],
): { x: number; z: number; targetX: number; targetZ: number } {
  const [cx, cz] = origin;
  const { frame } = view;
  return {
    x: cx + view.playerPlanU * frame.ux + view.playerPlanV * frame.vx,
    z: cz + view.playerPlanU * frame.uz + view.playerPlanV * frame.vz,
    targetX: cx + view.targetPlanU * frame.ux + view.targetPlanV * frame.vx,
    targetZ: cz + view.targetPlanU * frame.uz + view.targetPlanV * frame.vz,
  };
}

export function resolveCuratedViewDestination(
  gate: VisualProofGateDefinition,
  world: VisualProofWorldMetadata,
  collision: VisualProofCollisionProbe,
): VisualProofDestinationState | null {
  const view = gate.curatedView;
  if (!view || !gate.landmarkId) return null;
  const landmark = world.landmarks.find((item) => item.id === gate.landmarkId);
  if (!landmark) return null;
  const { x, z, targetX, targetZ } = curatedViewPositions(view, landmark.position);
  const terrainY = objectViewTerrainSampler(world.terrain).sampleHeight(x, z);
  const groundY = collision.raycastDown(x, z, Math.max(80, terrainY + 30));
  if (groundY === null) return null;
  return {
    x,
    z,
    yaw: Math.atan2(-(targetX - x), -(targetZ - z)),
    targetX,
    targetZ,
    aimX: targetX,
    aimZ: targetZ,
    arrivalOffset: Math.hypot(targetX - x, targetZ - z),
    groundY,
    viewConcept: view.viewConcept,
  };
}

function pointInFootprint(footprint: readonly Vec2[], x: number, z: number): boolean {
  let inside = false;
  for (let index = 0, previous = footprint.length - 1; index < footprint.length; index += 1) {
    const a = footprint[index]!;
    const b = footprint[previous]!;
    if ((a[1] > z) !== (b[1] > z) && x < (b[0] - a[0]) * (z - a[1]) / (b[1] - a[1]) + a[0]) inside = !inside;
    previous = index;
  }
  return inside;
}

function buildingsNearFixedView(
  world: VisualProofWorldMetadata,
  view: VisualProofObjectFixedViewTarget,
  padding: number,
): readonly VisualProofWorldBuildingMetadata[] {
  const minX = Math.min(view.playerX, view.targetX) - padding;
  const maxX = Math.max(view.playerX, view.targetX) + padding;
  const minZ = Math.min(view.playerZ, view.targetZ) - padding;
  const maxZ = Math.max(view.playerZ, view.targetZ) + padding;
  return (world.buildings ?? []).filter((building) => building.footprint.some(([x, z]) => x >= minX && x <= maxX && z >= minZ && z <= maxZ));
}

function lineEntersBuilding(
  buildings: readonly VisualProofWorldBuildingMetadata[],
  ax: number,
  az: number,
  bx: number,
  bz: number,
): boolean {
  if (buildings.length === 0) return false;
  const steps = Math.max(4, Math.ceil(Math.hypot(bx - ax, bz - az) * 2));
  for (let step = 1; step < steps; step += 1) {
    const x = ax + (bx - ax) * step / steps;
    const z = az + (bz - az) * step / steps;
    if (buildings.some((building) => pointInFootprint(building.footprint, x, z))) return true;
  }
  return false;
}

const objectViewTerrainSamplers = new WeakMap<WorldTerrain, TerrainSampler>();
const fallbackObjectViewTerrainSampler = createTerrainSampler(undefined);

function objectViewTerrainSampler(terrain: WorldTerrain | undefined): TerrainSampler {
  if (!terrain) return fallbackObjectViewTerrainSampler;
  let sampler = objectViewTerrainSamplers.get(terrain);
  if (!sampler) {
    sampler = createTerrainSampler(terrain);
    objectViewTerrainSamplers.set(terrain, sampler);
  }
  return sampler;
}

export function resolveObjectFixedViewDestination(
  gate: VisualProofGateDefinition,
  world: VisualProofWorldMetadata,
  collision: VisualProofCollisionProbe,
): VisualProofDestinationState | null {
  const view = gate.objectFixedView;
  if (!view) return null;
  const terrain = objectViewTerrainSampler(world.terrain);
  const sightlineBuildings = buildingsNearFixedView(world, view, 8);
  const evaluatePoint = (x: number, z: number): { x: number; z: number; groundY: number; adjustment: number; roofDelta: number; collisionHits: number; sightlineBlocked: boolean } | null => {
    const groundY = collision.raycastDown(x, z, 80);
    if (groundY === null) return null;
    const roofDelta = groundY - terrain.sampleHeight(x, z);
    const collisionHits = (collision.resolveCircle?.(x, z, 0.62, groundY).length ?? 0) + (collision.resolveCapsule?.(x, z, 0.62, groundY + 0.03, groundY + 1.95).length ?? 0);
    return {
      x,
      z,
      groundY,
      adjustment: Math.hypot(x - view.playerX, z - view.playerZ),
      roofDelta,
      collisionHits,
      sightlineBlocked: lineEntersBuilding(sightlineBuildings, x, z, view.targetX, view.targetZ),
    };
  };
  const requested = evaluatePoint(view.playerX, view.playerZ);
  if (!requested) return null;
  let chosen = requested;
  const requestedUsable = requested.collisionHits === 0 && requested.roofDelta <= 3 && !requested.sightlineBlocked;
  if (!requestedUsable) {
    const candidates: NonNullable<ReturnType<typeof evaluatePoint>>[] = [];
    for (let dx = -6; dx <= 6.001; dx += 0.5) {
      for (let dz = -6; dz <= 6.001; dz += 0.5) {
        if (dx === 0 && dz === 0) continue;
        const candidate = evaluatePoint(view.playerX + dx, view.playerZ + dz);
        if (candidate && candidate.collisionHits === 0 && candidate.roofDelta <= 1 && !candidate.sightlineBlocked) candidates.push(candidate);
      }
    }
    candidates.sort((a, b) => a.adjustment - b.adjustment);
    if (candidates.length > 0) chosen = candidates[0]!;
  }
  return {
    x: chosen.x,
    z: chosen.z,
    yaw: Math.atan2(-(view.targetX - chosen.x), -(view.targetZ - chosen.z)),
    targetX: view.targetX,
    targetZ: view.targetZ,
    aimX: view.targetX,
    aimZ: view.targetZ,
    arrivalOffset: Math.hypot(view.targetX - chosen.x, view.targetZ - chosen.z),
    groundY: chosen.groundY,
    viewConcept: view.viewConcept,
  };
}

function finiteNumbers(values: readonly (number | undefined)[]): boolean {
  return values.every((value) => typeof value === "number" && Number.isFinite(value));
}

function check(
  id: string,
  pass: boolean,
  actual: number | string | boolean | null,
  expected: number | string | boolean,
  detail?: string,
): VisualProofMachineCheck {
  return detail === undefined ? { id, pass, actual, expected } : { id, pass, actual, expected, detail };
}

function angularDifferenceDegrees(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
}

function roundMeasurement(value: number): number {
  return Math.round(value * 10000) / 10000;
}

export function evaluateVisualProofGate(
  gate: VisualProofGateDefinition,
  world: VisualProofWorldMetadata,
  observation: VisualProofGateObservation,
  assertions: VisualProofAssertionProfile = VISUAL_PROOF_ASSERTIONS,
): { pass: boolean; checks: VisualProofMachineCheck[] } {
  const metadata = expectedMetadataForGate(gate, world);
  const checks: VisualProofMachineCheck[] = [];
  const destination = observation.destination;

  checks.push(check(
    "expected-metadata",
    metadata.missing.length === 0,
    metadata.missing.length === 0 ? "complete" : metadata.missing.join(","),
    "complete",
  ));
  checks.push(check("destination-planned", destination !== null, destination !== null, true));

  const destinationFinite = destination !== null && finiteNumbers([
    destination.x,
    destination.z,
    destination.yaw,
    destination.targetX,
    destination.targetZ,
    destination.aimX,
    destination.aimZ,
    destination.arrivalOffset,
    destination.groundY,
  ]);
  checks.push(check("destination-finite", destinationFinite, destinationFinite, true));

  if (gate.kind === "object-fixed-view") {
    const view = gate.objectFixedView;
    if (destination && view) {
      const originError = Math.hypot(destination.x - view.playerX, destination.z - view.playerZ);
      const targetError = Math.hypot(destination.targetX - view.targetX, destination.targetZ - view.targetZ);
      checks.push(check(
        "object-fixed-view-origin",
        originError <= 6,
        roundMeasurement(originError),
        "<=6 collision-safe outdoor adjustment",
        "zero means the requested fixed viewpoint itself was outdoor and usable; nonzero adjustment is disclosed rather than hidden",
      ));
      checks.push(check("destination-target", targetError <= 1e-6, roundMeasurement(targetError), 0));
      const points = world.points ?? [];
      const missing: string[] = [];
      const invalid: string[] = [];
      for (const expected of view.expectedObjects) {
        const point = points.find((candidate) => candidate.id === expected.id);
        if (!point) {
          missing.push(expected.id);
        } else if (point.kind !== expected.kind || !point.tags?.["evidence:position"]) {
          invalid.push(`${expected.id}:${point.kind}`);
        }
      }
      checks.push(check(
        "object-evidence-presence",
        missing.length === 0 && invalid.length === 0,
        missing.length + invalid.length === 0 ? `${view.expectedObjects.length} expected objects` : [...missing, ...invalid].join(","),
        `${view.expectedObjects.length} expected objects with first-class kinds and evidence metadata`,
      ));
      if (view.negativeControlRadiusMeters !== undefined) {
        const objectKinds = new Set(["bench", "bicycle-rack", "bollard", "waste-bin", "drinking-water"]);
        const radius = view.negativeControlRadiusMeters;
        const intrusions = points.filter((point) => objectKinds.has(point.kind) && Math.hypot(point.position[0] - view.targetX, point.position[1] - view.targetZ) <= radius);
        checks.push(check("object-negative-control", intrusions.length === 0, intrusions.map((point) => point.id).join(","), "no central ground objects within negative-control radius"));
      }
    } else {
      checks.push(check("object-fixed-view-origin", false, null, "available"));
      checks.push(check("destination-target", false, null, "available"));
      checks.push(check("object-evidence-presence", false, null, "available"));
    }
  } else if (gate.kind === "curated-view") {
    const view = gate.curatedView;
    if (metadata.landmark && destination && view) {
      const expected = curatedViewPositions(view, metadata.landmark.position);
      const targetError = Math.hypot(destination.targetX - expected.targetX, destination.targetZ - expected.targetZ);
      const originError = Math.hypot(destination.x - expected.x, destination.z - expected.z);
      checks.push(check(
        "destination-target",
        targetError <= 1e-6,
        roundMeasurement(targetError),
        0,
        "distance from observed target to curated view target in meters",
      ));
      checks.push(check(
        "curated-view-origin",
        originError <= 1e-6,
        roundMeasurement(originError),
        0,
        "distance from observed origin to curated view origin in meters",
      ));
      checks.push(check(
        "curated-view-metadata",
        destination.viewConcept === view.viewConcept && view.requiredCues.length > 0,
        destination.viewConcept ?? null,
        `${view.viewConcept};cues=${view.requiredCues.join("+")}`,
      ));
    } else {
      checks.push(check("destination-target", false, null, "available"));
      checks.push(check("curated-view-origin", false, null, "available"));
      checks.push(check("curated-view-metadata", false, null, "available"));
    }
  } else if (metadata.landmark && destination) {
    const targetError = Math.hypot(destination.targetX - metadata.landmark.position[0], destination.targetZ - metadata.landmark.position[1]);
    checks.push(check(
      "destination-target",
      targetError <= 1e-6,
      roundMeasurement(targetError),
      0,
      "distance from planned target to expected landmark position in meters",
    ));
  } else if (gate.kind === "vegetation-close" && destination) {
    checks.push(check(
      "destination-target",
      finiteNumbers([destination.targetX, destination.targetZ]),
      `${roundMeasurement(destination.targetX)},${roundMeasurement(destination.targetZ)}`,
      "finite measured-tree-cluster target",
    ));
    const target = gate.vegetationTarget;
    const metadataPass = !target || (
      destination.targetTreeId === target.treeId &&
      finiteNumbers([destination.targetTreeHeightMeters, destination.targetTreeCrownRadiusMeters]) &&
      destination.measuredClusterTreeCount !== undefined &&
      destination.measuredClusterTreeCount >= target.minimumMeasuredTreesWithin28m &&
      destination.clusterTreeCount !== undefined &&
      destination.clusterTreeCount >= target.minimumTreesWithin28m &&
      destination.viewConcept === target.viewConcept
    );
    checks.push(check(
      "vegetation-target-metadata",
      metadataPass,
      destination.targetTreeId ?? null,
      target
        ? `${target.treeId};measured>=${target.minimumMeasuredTreesWithin28m};trees>=${target.minimumTreesWithin28m};${target.viewConcept}`
        : "not-required",
    ));
  } else {
    checks.push(check("destination-target", false, null, "available"));
    if (gate.kind === "vegetation-close") checks.push(check("vegetation-target-metadata", false, null, "available"));
  }

  const collisionHits = observation.collisionCircleHits !== null && observation.collisionCapsuleHits !== null
    ? observation.collisionCircleHits + observation.collisionCapsuleHits
    : null;
  checks.push(check(
    "collision-free",
    collisionHits === 0,
    collisionHits,
    0,
    "circle plus capsule collision resolutions at the planned destination",
  ));

  const grounding = observation.grounding;
  let teleportGroundingPass = false;
  if (destination && grounding) {
    const requestedGroundMatches = grounding.requestedGroundY !== null && Math.abs(grounding.requestedGroundY - destination.groundY) <= 1e-9;
    const immediateGrounded = grounding.immediateGroundErrorMeters !== null && grounding.immediateGroundErrorMeters <= assertions.playerGroundToleranceMeters;
    const firstFrameGrounded = grounding.firstFrameGroundErrorMeters !== null && grounding.firstFrameGroundErrorMeters <= assertions.playerGroundToleranceMeters;
    const settledGrounded = grounding.settledGroundErrorMeters !== null && grounding.settledGroundErrorMeters <= assertions.playerGroundToleranceMeters;
    teleportGroundingPass = grounding.method === "explicit-groundY" &&
      grounding.hookAvailable &&
      requestedGroundMatches &&
      grounding.naturalFallWaitMs === 0 &&
      grounding.renderCompositionSettleMs === VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS &&
      grounding.firstFrameProbeTimedOut === false &&
      grounding.firstFrameProbeTimeoutMs === VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS &&
      immediateGrounded &&
      firstFrameGrounded &&
      settledGrounded;
  }
  const groundingActual = grounding === null
    ? null
    : `method=${grounding.method};hook=${grounding.hookAvailable};requested=${grounding.requestedGroundY};immediate=${grounding.immediateGroundErrorMeters};firstFrame=${grounding.firstFrameGroundErrorMeters};firstFrameTimedOut=${grounding.firstFrameProbeTimedOut};settled=${grounding.settledGroundErrorMeters};naturalFallWaitMs=${grounding.naturalFallWaitMs};renderSettleMs=${grounding.renderCompositionSettleMs}`;
  checks.push(check(
    "teleport-grounding",
    teleportGroundingPass,
    groundingActual,
    `method=explicit-groundY;hook=true;requested=destination.groundY;immediate<=${assertions.playerGroundToleranceMeters};firstFrame<=${assertions.playerGroundToleranceMeters};firstFrameTimedOut=false;settled<=${assertions.playerGroundToleranceMeters};naturalFallWaitMs=0;renderSettleMs=${VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS}`,
    "explicit planner groundY applied synchronously; bounded first-frame probe is diagnostic and fixed settle is render/composition only, never a physics-fall wait",
  ));

  checks.push(check(
    "screenshot-captured",
    observation.screenshotBytes !== null && observation.screenshotBytes >= assertions.screenshotMinimumBytes,
    observation.screenshotBytes,
    `>=${assertions.screenshotMinimumBytes}`,
    "bytes",
  ));

  const pixelExpectations = gate.curatedView?.pixelExpectations;
  if (pixelExpectations) {
    const pixels = observation.screenshotPixels;
    const pixelValues = pixels === null
      ? []
      : [
        pixels.width,
        pixels.height,
        pixels.sampleCount,
        pixels.warmBrickShare,
        pixels.coolGlassShare,
        pixels.paleLowChromaShare,
        pixels.localContrastMean,
        pixels.edgeDensity,
        pixels.orangeShare,
      ];
    const unitIntervalValues = pixels === null
      ? []
      : [
        pixels.warmBrickShare,
        pixels.coolGlassShare,
        pixels.paleLowChromaShare,
        pixels.localContrastMean,
        pixels.edgeDensity,
        pixels.orangeShare,
      ];
    const pixelsUsable = pixels !== null &&
      finiteNumbers(pixelValues) &&
      Number.isInteger(pixels.width) &&
      Number.isInteger(pixels.height) &&
      Number.isInteger(pixels.sampleCount) &&
      pixels.width > 0 &&
      pixels.height > 0 &&
      pixels.sampleCount > 0 &&
      unitIntervalValues.every((value) => value >= 0 && value <= 1);
    checks.push(check(
      "pixel-metrics-present-finite",
      pixelsUsable,
      pixels === null
        ? null
        : `warm=${pixels.warmBrickShare};glass=${pixels.coolGlassShare};pale=${pixels.paleLowChromaShare};contrast=${pixels.localContrastMean};edges=${pixels.edgeDensity};orange=${pixels.orangeShare}`,
      "finite unit-interval screenshot metrics",
    ));

    const metricChecks: Array<[
      string,
      keyof Pick<VisualProofScreenshotPixelMetrics, "warmBrickShare" | "coolGlassShare" | "paleLowChromaShare" | "localContrastMean" | "edgeDensity">,
      number,
      string,
    ]> = [
      ["pixel-warm-brick-share", "warmBrickShare", pixelExpectations.minimumWarmBrickShare, "share of warm brick/red pixels"],
      ["pixel-cool-glass-share", "coolGlassShare", pixelExpectations.minimumCoolGlassShare, "share of cool glass pixels"],
      ["pixel-pale-low-chroma-share", "paleLowChromaShare", pixelExpectations.minimumPaleLowChromaShare, "share of pale low-chroma/near-white pixels"],
      ["pixel-local-contrast", "localContrastMean", pixelExpectations.minimumLocalContrastMean, "mean 8x8 block luminance range"],
      ["pixel-edge-density", "edgeDensity", pixelExpectations.minimumEdgeDensity, "share of pixels with a strong local luminance gradient"],
    ];
    for (const [id, key, minimum, detail] of metricChecks) {
      const actual = pixelsUsable ? pixels[key] : null;
      checks.push(check(
        id,
        actual !== null && actual >= minimum,
        actual === null ? null : roundMeasurement(actual),
        `>=${minimum}`,
        detail,
      ));
    }
  }

  const playerFinite = observation.player !== null && finiteNumbers([
    observation.player.x,
    observation.player.y,
    observation.player.z,
    observation.player.yaw,
  ]);
  checks.push(check("player-present-finite", playerFinite, playerFinite, true));

  if (destination && observation.player && playerFinite) {
    const horizontalError = Math.hypot(observation.player.x - destination.x, observation.player.z - destination.z);
    const groundError = Math.abs(observation.player.y - destination.groundY);
    const yawError = angularDifferenceDegrees(observation.player.yaw, destination.yaw);
    checks.push(check(
      "player-position",
      horizontalError <= assertions.playerHorizontalToleranceMeters,
      roundMeasurement(horizontalError),
      `<=${assertions.playerHorizontalToleranceMeters}`,
      "horizontal meters from planned destination",
    ));
    checks.push(check(
      "player-ground",
      groundError <= assertions.playerGroundToleranceMeters,
      roundMeasurement(groundError),
      `<=${assertions.playerGroundToleranceMeters}`,
      "vertical meters from planned collision ground",
    ));
    checks.push(check(
      "player-yaw",
      yawError <= assertions.playerYawToleranceDegrees,
      roundMeasurement(yawError),
      `<=${assertions.playerYawToleranceDegrees}`,
      "degrees from planned view yaw",
    ));
  } else {
    checks.push(check("player-position", false, null, `<=${assertions.playerHorizontalToleranceMeters}`));
    checks.push(check("player-ground", false, null, `<=${assertions.playerGroundToleranceMeters}`));
    checks.push(check("player-yaw", false, null, `<=${assertions.playerYawToleranceDegrees}`));
  }

  const renderer = observation.renderer;
  const rendererFinite = renderer !== null && finiteNumbers([
    renderer.calls,
    renderer.triangles,
    renderer.geometries,
    renderer.textures,
    renderer.programs,
  ]);
  checks.push(check("renderer-present-finite", rendererFinite, rendererFinite, true));
  const rendererPasses = renderer !== null &&
    renderer.calls >= assertions.rendererMinimums.calls &&
    renderer.triangles >= assertions.rendererMinimums.triangles &&
    renderer.geometries >= assertions.rendererMinimums.geometries &&
    renderer.textures >= assertions.rendererMinimums.textures &&
    renderer.programs >= assertions.rendererMinimums.programs;
  checks.push(check(
    "renderer-minimums",
    rendererPasses,
    renderer === null
      ? null
      : `calls=${renderer.calls},triangles=${renderer.triangles},geometries=${renderer.geometries},textures=${renderer.textures},programs=${renderer.programs}`,
    `calls>=${assertions.rendererMinimums.calls},triangles>=${assertions.rendererMinimums.triangles},geometries>=${assertions.rendererMinimums.geometries},textures>=${assertions.rendererMinimums.textures},programs>=${assertions.rendererMinimums.programs}`,
  ));

  checks.push(check("console-errors", observation.consoleErrorCount === 0, observation.consoleErrorCount, 0));
  checks.push(check("page-errors", observation.pageErrorCount === 0, observation.pageErrorCount, 0));

  return { pass: checks.every((item) => item.pass), checks };
}

export function failedChecksSummary(checks: readonly VisualProofMachineCheck[]): Array<Pick<VisualProofMachineCheck, "id" | "actual" | "expected">> {
  return checks.filter((item) => !item.pass).map((item) => ({ id: item.id, actual: item.actual, expected: item.expected }));
}
