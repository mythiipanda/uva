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

export interface VisualProofWorldMetadata {
  landmarks: readonly VisualProofLandmarkMetadata[];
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

export interface VisualProofCollisionProbe {
  raycastDown(x: number, z: number, fromY: number): number | null;
}

export interface VisualProofGateDefinition {
  id: string;
  kind: "landmark-arrival" | "vegetation-close" | "curated-view";
  note: string;
  landmarkId: string | null;
  aimLandmarkId: string | null;
  humanReview: string;
  vegetationTarget?: VisualProofVegetationGateTarget;
  curatedView?: VisualProofCuratedViewTarget;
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

export const VISUAL_PROOF_GATES: readonly VisualProofGateDefinition[] = [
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
  for (const arg of argv) {
    if (arg === "--list-gates") listGates = true;
    else if (arg === "--help" || arg === "-h") help = true;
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
  };
}

export function visualProofUsage(): string {
  return [
    "Usage: npm run visual:proof -- [--list-gates] [--menu-timeout-ms=60000] [url] [outdir]",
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
  const groundY = collision.raycastDown(x, z, 80);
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

  if (gate.kind === "curated-view") {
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
