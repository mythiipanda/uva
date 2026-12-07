import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  evaluateVisualProofGate,
  expectedMetadataForGate,
  failedChecksSummary,
  parseVisualProofCliArgs,
  resolveCuratedViewDestination,
  resolveObjectFixedViewDestination,
  SCOTT_BOWL_INTERIOR_VIEW,
  SHANNON_ENTRANCE_CLOSE_VIEW,
  SHANNON_PROOF_FRAME,
  SHANNON_SOUTH_ROOFLINE_VIEW,
  VEGETATION_CLOSE_VIEW_TARGET,
  VISUAL_PROOF_ASSERTIONS,
  VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS,
  VISUAL_PROOF_GATES,
  VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS,
  visualProofUsage,
  type VisualProofDestinationState,
  type VisualProofGateObservation,
  type VisualProofScreenshotPixelMetrics,
} from "../scripts/lib/visual-proof-gates";
import {
  evaluateVegetationCloseDestination,
  selectVegetationCloseViewpoint,
} from "../scripts/lib/visual-proof-vegetation-view";
import { createCollisionSystem } from "../src/game/world/collision";
import { SCOTT_STADIUM_FRAME } from "../src/game/world/landmarks/athletic";

const world = JSON.parse(readFileSync("public/data/world.json", "utf8"));

function gate(id: string) {
  const found = VISUAL_PROOF_GATES.find((item) => item.id === id);
  expect(found, id).toBeDefined();
  if (!found) throw new Error(`missing gate ${id}`);
  return found;
}

function destinationFor(id: string): VisualProofDestinationState {
  const landmark = world.landmarks.find((item: { id: string }) => item.id === gate(id).landmarkId);
  expect(landmark, id).toBeDefined();
  const [targetX, targetZ] = landmark.position as [number, number];
  return {
    x: targetX + 20,
    z: targetZ + 5,
    yaw: 0.4,
    targetX,
    targetZ,
    aimX: targetX,
    aimZ: targetZ,
    arrivalOffset: Math.hypot(20, 5),
    groundY: 100,
  };
}

function detailedArchitecturalPixels(overrides: Partial<VisualProofScreenshotPixelMetrics> = {}): VisualProofScreenshotPixelMetrics {
  return {
    width: 1280,
    height: 800,
    sampleCount: 485440,
    warmBrickShare: 0.24,
    coolGlassShare: 0.08,
    paleLowChromaShare: 0.14,
    localContrastMean: 0.08,
    edgeDensity: 0.05,
    orangeShare: 0,
    ...overrides,
  };
}

function passingObservation(
  destination: VisualProofDestinationState,
  screenshotPixels: VisualProofScreenshotPixelMetrics | null = null,
): VisualProofGateObservation {
  return {
    destination,
    player: { x: destination.x, y: destination.groundY, z: destination.z, yaw: destination.yaw },
    renderer: { calls: 40, triangles: 200000, geometries: 100, textures: 20, programs: 12 },
    screenshotBytes: 20000,
    screenshotPixels,
    collisionCircleHits: 0,
    collisionCapsuleHits: 0,
    grounding: {
      method: "explicit-groundY",
      hookAvailable: true,
      requestedGroundY: destination.groundY,
      naturalFallWaitMs: 0,
      renderCompositionSettleMs: VISUAL_PROOF_RENDER_COMPOSITION_SETTLE_MS,
      immediatePlayerY: destination.groundY,
      immediateGroundErrorMeters: 0,
      firstFramePlayerY: destination.groundY,
      firstFrameGroundErrorMeters: 0,
      firstFrameProbeTimedOut: false,
      firstFrameProbeTimeoutMs: VISUAL_PROOF_FIRST_FRAME_PROBE_TIMEOUT_MS,
      settledPlayerY: destination.groundY,
      settledGroundErrorMeters: 0,
    },
    consoleErrorCount: 0,
    pageErrorCount: 0,
  };
}

describe("visual proof gate definitions", () => {
  it("exposes stable unique IDs for every release-gated proof view", () => {
    const ids = VISUAL_PROOF_GATES.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual([
      "objects-rotunda-terrace-bench-water",
      "objects-lawn-colonnade-bench-garden",
      "objects-lawn-south-waste-threshold",
      "objects-old-cabell-racks-steps",
      "objects-newcomb-bollard-line",
      "objects-newcomb-racks-benches",
      "objects-shannon-kerb-tactile-context",
      "objects-beta-bridge-negative-control",
      "objects-wide-newcomb-context",
      "rotunda-arrival",
      "lawn-axis",
      "pavilion-v-colonnade",
      "rotunda-portico-close-south",
      "east-lawn-colonnade-interior",
      "old-cabell-arrival",
      "new-cabell-arrival",
      "mcintire-arrival",
      "fralin-arrival",
      "memorial-gym-arrival",
      "shannon-frontage",
      "shannon-entrance-close",
      "shannon-south-roofline",
      "newcomb-plaza",
      "beta-bridge-approach",
      "scott-stadium-arrival",
      "scott-bowl-interior",
      "jpj-arrival",
      "ohill-skyline",
      "mccormick-observatory-close",
      "vegetation-close",
    ]);
    for (const required of [
      "new-cabell-arrival",
      "fralin-arrival",
      "memorial-gym-arrival",
      "lawn-axis",
      "vegetation-close",
      "shannon-frontage",
    ]) {
      expect(ids).toContain(required);
    }
  });

  it("resolves the Old Cabell object view to a disclosed collision-free outdoor adjustment", () => {
    const item = gate("objects-old-cabell-racks-steps");
    const collision = createCollisionSystem(world);
    const destination = resolveObjectFixedViewDestination(item, world, collision);
    expect(destination).toBeTruthy();
    const adjustment = Math.hypot(destination!.x - item.objectFixedView!.playerX, destination!.z - item.objectFixedView!.playerZ);
    expect(adjustment).toBeGreaterThan(0);
    expect(adjustment).toBeLessThanOrEqual(6);
    expect(collision.resolveCircle(destination!.x, destination!.z, 0.62, destination!.groundY)).toEqual([]);
    expect(collision.resolveCapsule(destination!.x, destination!.z, 0.62, destination!.groundY + 0.03, destination!.groundY + 1.95)).toEqual([]);

    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination!));
    expect(evaluation.pass).toBe(true);
    expect(evaluation.checks.some((check) => check.id === "object-evidence-presence" && check.pass)).toBe(true);
  });

  it("resolves the wide Newcomb context view from the open plaza without adjustment", () => {
    const item = gate("objects-wide-newcomb-context");
    expect(item.objectFixedView).toMatchObject({
      playerX: -280,
      playerZ: 38,
      targetX: -292,
      targetZ: 52,
    });
    const collision = createCollisionSystem(world);
    const destination = resolveObjectFixedViewDestination(item, world, collision);

    expect(destination).toBeTruthy();
    if (!destination) throw new Error("missing wide Newcomb context destination");
    expect(destination.x).toBeCloseTo(-280, 6);
    expect(destination.z).toBeCloseTo(38, 6);
    expect(destination.targetX).toBeCloseTo(-292, 6);
    expect(destination.targetZ).toBeCloseTo(52, 6);
    expect(destination.arrivalOffset).toBeCloseTo(18.439, 3);
    expect(destination.groundY).toBeCloseTo(0.06, 5);
    expect(collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY)).toEqual([]);
    expect(collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95)).toEqual([]);

    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));
    expect(evaluation.pass).toBe(true);
    expect(evaluation.checks.find((check) => check.id === "object-fixed-view-origin")?.actual).toBe(0);
    collision.dispose();
  });

  it("keeps the evidence-pack Academical close views collision-free at their canonical coordinates", () => {
    const collision = createCollisionSystem(world);
    for (const [id, playerX, playerZ] of [
      ["rotunda-portico-close-south", -11.6, 45],
      ["east-lawn-colonnade-interior", 4.9203518586825155, 67.43841146563527],
    ] as const) {
      const item = gate(id);
      const destination = resolveCuratedViewDestination(item, world, collision);
      expect(destination, id).toBeTruthy();
      if (!destination) throw new Error(`missing destination ${id}`);
      expect(destination.x, id).toBeCloseTo(playerX, 5);
      expect(destination.z, id).toBeCloseTo(playerZ, 5);
      expect(Number.isFinite(destination.groundY), id).toBe(true);
      expect(collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY), id).toEqual([]);
      expect(collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95), id).toEqual([]);
      const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));
      expect(evaluation.pass, `${id}: ${JSON.stringify(failedChecksSummary(evaluation.checks))}`).toBe(true);
    }
    collision.dispose();
  });

  it("resolves the McCormick Observatory close gate from outdoor high terrain", () => {
    const item = gate("mccormick-observatory-close");
    const collision = createCollisionSystem(world);
    const destination = resolveCuratedViewDestination(item, world, collision);
    expect(destination).toBeTruthy();
    if (!destination) throw new Error("missing McCormick Observatory close destination");
    expect(destination.x).toBeCloseTo(-1638.65, 5);
    expect(destination.z).toBeCloseTo(344.05, 5);
    expect(destination.targetX).toBeCloseTo(-1662.65, 5);
    expect(destination.targetZ).toBeCloseTo(314.05, 5);
    expect(destination.arrivalOffset).toBeGreaterThan(35);
    expect(destination.arrivalOffset).toBeLessThan(42);
    expect(Number.isFinite(destination.groundY)).toBe(true);
    expect(destination.groundY).toBeGreaterThan(75);
    expect(collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY)).toEqual([]);
    expect(collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95)).toEqual([]);
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));
    expect(evaluation.pass, JSON.stringify(failedChecksSummary(evaluation.checks))).toBe(true);
    collision.dispose();
  });

  it("resolves every landmark reference against the production world metadata", () => {
    for (const item of VISUAL_PROOF_GATES) {
      const metadata = expectedMetadataForGate(item, world);
      expect(metadata.missing, item.id).toEqual([]);
      if (item.landmarkId) expect(metadata.landmark?.position[0], item.id).toEqual(expect.any(Number));
      if (item.aimLandmarkId) expect(metadata.aimLandmark?.position[0], item.id).toEqual(expect.any(Number));
    }
  });

  it("keeps the positional CLI contract and adds non-interactive discovery", () => {
    expect(parseVisualProofCliArgs([])).toEqual({
      url: "http://localhost:4444",
      outDir: ".artifacts/verify-uva/visual-proof-matrix",
      listGates: false,
      help: false,
      menuTimeoutMs: 60000,
      gateIds: null,
    });
    expect(parseVisualProofCliArgs(["http://example.test", "out/custom"])).toMatchObject({
      url: "http://example.test",
      outDir: "out/custom",
      listGates: false,
      menuTimeoutMs: 60000,
    });
    expect(parseVisualProofCliArgs(["--list-gates"])).toMatchObject({ listGates: true });
    expect(parseVisualProofCliArgs(["--menu-timeout-ms=45000"])).toMatchObject({ menuTimeoutMs: 45000 });
    expect(parseVisualProofCliArgs(["--gates=objects-newcomb-bollard-line,objects-old-cabell-racks-steps"])).toMatchObject({
      gateIds: ["objects-newcomb-bollard-line", "objects-old-cabell-racks-steps"],
    });
    expect(visualProofUsage()).toContain("npm run visual:proof -- http://localhost:4444");
    expect(visualProofUsage()).toContain("missing menu controls still fail");
    expect(() => parseVisualProofCliArgs(["--menu-timeout-ms=20"])).toThrow("--menu-timeout-ms");
    expect(() => parseVisualProofCliArgs(["--unknown"])).toThrow("Unknown visual proof option");
  });
});

describe("visual proof machine checks", () => {
  it("passes a complete matching observation", () => {
    const item = gate("new-cabell-arrival");
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destinationFor(item.id)));

    expect(evaluation.pass).toBe(true);
    expect(evaluation.checks.map((check) => check.id)).toEqual([
      "expected-metadata",
      "destination-planned",
      "destination-finite",
      "destination-target",
      "collision-free",
      "teleport-grounding",
      "screenshot-captured",
      "player-present-finite",
      "player-position",
      "player-ground",
      "player-yaw",
      "renderer-present-finite",
      "renderer-minimums",
      "console-errors",
      "page-errors",
    ]);
  });

  it("fails player position, ground, and yaw drift with numeric machine evidence", () => {
    const item = gate("fralin-arrival");
    const destination = destinationFor(item.id);
    const observation = passingObservation(destination);
    observation.player = {
      x: destination.x + VISUAL_PROOF_ASSERTIONS.playerHorizontalToleranceMeters * 2,
      y: destination.groundY + VISUAL_PROOF_ASSERTIONS.playerGroundToleranceMeters * 2,
      z: destination.z,
      yaw: destination.yaw + 0.1,
    };

    const evaluation = evaluateVisualProofGate(item, world, observation);
    const byId = new Map(evaluation.checks.map((check) => [check.id, check]));
    expect(evaluation.pass).toBe(false);
    expect(byId.get("player-position")?.pass).toBe(false);
    expect(byId.get("player-ground")?.pass).toBe(false);
    expect(byId.get("player-yaw")?.pass).toBe(false);
    expect(byId.get("player-position")?.actual).toBeCloseTo(VISUAL_PROOF_ASSERTIONS.playerHorizontalToleranceMeters * 2, 4);
  });

  it("requires explicit synchronous grounding evidence rather than a natural-fall wait", () => {
    const item = gate("scott-bowl-interior");
    const collision = createCollisionSystem(world);
    const destination = resolveCuratedViewDestination(item, world, collision);
    expect(destination).not.toBeNull();
    if (!destination) return;

    const missingEvidence = evaluateVisualProofGate(item, world, {
      ...passingObservation(destination),
      grounding: null,
    });
    expect(missingEvidence.checks.find((check) => check.id === "teleport-grounding")?.pass).toBe(false);

    const naturalFall = passingObservation(destination);
    naturalFall.grounding = { ...naturalFall.grounding!, naturalFallWaitMs: 45000 };
    const naturalFallEvaluation = evaluateVisualProofGate(item, world, naturalFall);
    expect(naturalFallEvaluation.checks.find((check) => check.id === "teleport-grounding")?.pass).toBe(false);

    const immediateDrift = passingObservation(destination);
    immediateDrift.grounding = {
      ...immediateDrift.grounding!,
      immediateGroundErrorMeters: VISUAL_PROOF_ASSERTIONS.playerGroundToleranceMeters * 2,
    };
    const immediateDriftEvaluation = evaluateVisualProofGate(item, world, immediateDrift);
    expect(immediateDriftEvaluation.checks.find((check) => check.id === "teleport-grounding")?.pass).toBe(false);
    expect(immediateDriftEvaluation.checks.find((check) => check.id === "player-ground")?.pass).toBe(true);

    const firstFrameDrift = passingObservation(destination);
    firstFrameDrift.grounding = {
      ...firstFrameDrift.grounding!,
      firstFrameGroundErrorMeters: VISUAL_PROOF_ASSERTIONS.playerGroundToleranceMeters * 2,
    };
    expect(evaluateVisualProofGate(item, world, firstFrameDrift).checks.find((check) => check.id === "teleport-grounding")?.pass).toBe(false);

    const firstFrameTimeout = passingObservation(destination);
    firstFrameTimeout.grounding = { ...firstFrameTimeout.grounding!, firstFrameProbeTimedOut: true };
    expect(evaluateVisualProofGate(item, world, firstFrameTimeout).checks.find((check) => check.id === "teleport-grounding")?.pass).toBe(false);
    collision.dispose();
  });

  it("fails missing destination, collision hits, absent telemetry, and error counts", () => {
    const item = gate("memorial-gym-arrival");
    const evaluation = evaluateVisualProofGate(item, world, {
      destination: null,
      player: null,
      renderer: null,
      screenshotBytes: null,
      screenshotPixels: null,
      collisionCircleHits: 1,
      collisionCapsuleHits: 0,
      grounding: null,
      consoleErrorCount: 2,
      pageErrorCount: 1,
    });
    const failed = failedChecksSummary(evaluation.checks).map((check) => check.id);

    expect(evaluation.pass).toBe(false);
    expect(failed).toEqual(expect.arrayContaining([
      "destination-planned",
      "destination-finite",
      "destination-target",
      "collision-free",
      "teleport-grounding",
      "screenshot-captured",
      "player-present-finite",
      "renderer-present-finite",
      "renderer-minimums",
      "console-errors",
      "page-errors",
    ]));
  });

  it("fails a landmark destination retargeted away from expected world metadata", () => {
    const item = gate("shannon-frontage");
    const destination = destinationFor(item.id);
    destination.targetX += 0.1;
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));
    const targetCheck = evaluation.checks.find((check) => check.id === "destination-target");

    expect(evaluation.pass).toBe(false);
    expect(targetCheck?.pass).toBe(false);
    expect(targetCheck?.actual).toBeCloseTo(0.1, 4);
  });

  it("requires finite vegetation coordinates plus curated measured-tree metadata", () => {
    const item = gate("vegetation-close");
    const destination = {
      x: 10,
      z: 20,
      yaw: 1,
      targetX: 0,
      targetZ: 0,
      aimX: 0,
      aimZ: 0,
      arrivalOffset: 18,
      groundY: 50,
      targetTreeId: VEGETATION_CLOSE_VIEW_TARGET.treeId,
      targetTreeHeightMeters: 20.35,
      targetTreeCrownRadiusMeters: 7.57,
      clusterTreeCount: 9,
      measuredClusterTreeCount: 3,
      viewConcept: VEGETATION_CLOSE_VIEW_TARGET.viewConcept,
    };
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));

    expect(evaluation.checks.find((check) => check.id === "expected-metadata")?.pass).toBe(true);
    expect(evaluation.checks.find((check) => check.id === "destination-target")?.pass).toBe(true);
    expect(evaluation.checks.find((check) => check.id === "vegetation-target-metadata")?.pass).toBe(true);
    expect(evaluation.pass).toBe(true);
  });

  it("fails vegetation observations without the curated measured-tree metadata", () => {
    const item = gate("vegetation-close");
    const destination = {
      x: 10,
      z: 20,
      yaw: 1,
      targetX: 0,
      targetZ: 0,
      aimX: 0,
      aimZ: 0,
      arrivalOffset: 18,
      groundY: 50,
    };
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));

    expect(evaluation.pass).toBe(false);
    expect(evaluation.checks.find((check) => check.id === "vegetation-target-metadata")?.pass).toBe(false);
  });
});

describe("scott bowl interior curated proof view", () => {
  it("pins the curated frame to the canonical Scott Stadium plan frame", () => {
    expect(SCOTT_BOWL_INTERIOR_VIEW.frame).toEqual({
      ux: SCOTT_STADIUM_FRAME.ux,
      uz: SCOTT_STADIUM_FRAME.uz,
      vx: SCOTT_STADIUM_FRAME.vx,
      vz: SCOTT_STADIUM_FRAME.vz,
    });
    expect(SCOTT_BOWL_INTERIOR_VIEW.requiredCues).toEqual([
      "natural-grass-field",
      "seating-rows-east-west",
      "open-north-end-hill",
      "video-board",
    ]);
  });

  it("resolves a collision-free field-level destination inside the bowl", () => {
    const collision = createCollisionSystem(world);
    const item = gate("scott-bowl-interior");
    const destination = resolveCuratedViewDestination(item, world, collision);

    expect(destination).not.toBeNull();
    if (!destination) return;
    expect(destination.x).toBeCloseTo(-881.286, 2);
    expect(destination.z).toBeCloseTo(557.727, 2);
    expect(destination.targetX).toBeCloseTo(-924.7, 1);
    expect(destination.targetZ).toBeCloseTo(419.38, 1);
    expect(destination.arrivalOffset).toBeGreaterThan(100);
    expect(destination.viewConcept).toBe(SCOTT_BOWL_INTERIOR_VIEW.viewConcept);
    expect(Number.isFinite(destination.groundY)).toBe(true);
    expect(collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY)).toEqual([]);
    expect(collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95)).toEqual([]);
    collision.dispose();
  });

  it("passes machine evaluation for the resolved curated observation", () => {
    const collision = createCollisionSystem(world);
    const item = gate("scott-bowl-interior");
    const destination = resolveCuratedViewDestination(item, world, collision);
    expect(destination).not.toBeNull();
    if (!destination) return;
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination));
    const checkIds = evaluation.checks.map((check) => check.id);

    expect(evaluation.pass).toBe(true);
    expect(checkIds).toEqual([
      "expected-metadata",
      "destination-planned",
      "destination-finite",
      "destination-target",
      "curated-view-origin",
      "curated-view-metadata",
      "collision-free",
      "teleport-grounding",
      "screenshot-captured",
      "player-present-finite",
      "player-position",
      "player-ground",
      "player-yaw",
      "renderer-present-finite",
      "renderer-minimums",
      "console-errors",
      "page-errors",
    ]);
    collision.dispose();
  });

  it("fails curated observations drifted from the pinned origin, target, or concept", () => {
    const collision = createCollisionSystem(world);
    const item = gate("scott-bowl-interior");
    const destination = resolveCuratedViewDestination(item, world, collision);
    expect(destination).not.toBeNull();
    if (!destination) return;

    const drifted = { ...destination, x: destination.x + 0.5 };
    const driftedEvaluation = evaluateVisualProofGate(item, world, passingObservation(drifted));
    expect(driftedEvaluation.pass).toBe(false);
    expect(driftedEvaluation.checks.find((check) => check.id === "curated-view-origin")?.pass).toBe(false);

    const retargeted = { ...destination, targetX: destination.targetX + 2 };
    const retargetedEvaluation = evaluateVisualProofGate(item, world, passingObservation(retargeted));
    expect(retargetedEvaluation.checks.find((check) => check.id === "destination-target")?.pass).toBe(false);

    const conceptless: VisualProofDestinationState = { ...destination };
    delete conceptless.viewConcept;
    const conceptlessEvaluation = evaluateVisualProofGate(item, world, passingObservation(conceptless));
    expect(conceptlessEvaluation.checks.find((check) => check.id === "curated-view-metadata")?.pass).toBe(false);
    collision.dispose();
  });
});

describe("shannon curated close proof views", () => {
  it("pins the additive fixed views, cues, and measured-content thresholds", () => {
    expect(SHANNON_PROOF_FRAME).toEqual({
      ux: 0.919276329129353,
      uz: 0.3936127928592533,
      vx: 0.3936127928592533,
      vz: -0.9192763291293533,
    });
    expect(SHANNON_ENTRANCE_CLOSE_VIEW).toMatchObject({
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
    });
    expect(SHANNON_SOUTH_ROOFLINE_VIEW).toMatchObject({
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
    });
  });

  it("resolves collision-free fixed destinations at the pinned Shannon plan positions", () => {
    const collision = createCollisionSystem(world);
    const cases = [
      {
        id: "shannon-entrance-close",
        x: -127.343,
        z: -166.074,
        targetX: -143.554,
        targetZ: -148.539,
      },
      {
        id: "shannon-south-roofline",
        x: -183.112,
        z: -56.152,
        targetX: -172.878,
        targetZ: -80.053,
      },
    ];

    for (const expected of cases) {
      const item = gate(expected.id);
      const destination = resolveCuratedViewDestination(item, world, collision);
      expect(destination, expected.id).not.toBeNull();
      if (!destination) continue;
      expect(destination.x).toBeCloseTo(expected.x, 3);
      expect(destination.z).toBeCloseTo(expected.z, 3);
      expect(destination.targetX).toBeCloseTo(expected.targetX, 3);
      expect(destination.targetZ).toBeCloseTo(expected.targetZ, 3);
      expect(destination.viewConcept).toBe(item.curatedView?.viewConcept);
      expect(Number.isFinite(destination.groundY)).toBe(true);
      expect(collision.resolveCircle(destination.x, destination.z, 0.62, destination.groundY)).toEqual([]);
      expect(collision.resolveCapsule(destination.x, destination.z, 0.62, destination.groundY + 0.03, destination.groundY + 1.95)).toEqual([]);
    }
    collision.dispose();
  });

  it("passes machine evaluation for detailed architectural pixel evidence", () => {
    const collision = createCollisionSystem(world);
    const item = gate("shannon-entrance-close");
    const destination = resolveCuratedViewDestination(item, world, collision);
    expect(destination).not.toBeNull();
    if (!destination) return;
    const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination, detailedArchitecturalPixels()));

    expect(evaluation.pass).toBe(true);
    expect(evaluation.checks.map((check) => check.id)).toEqual([
      "expected-metadata",
      "destination-planned",
      "destination-finite",
      "destination-target",
      "curated-view-origin",
      "curated-view-metadata",
      "collision-free",
      "teleport-grounding",
      "screenshot-captured",
      "pixel-metrics-present-finite",
      "pixel-warm-brick-share",
      "pixel-cool-glass-share",
      "pixel-pale-low-chroma-share",
      "pixel-local-contrast",
      "pixel-edge-density",
      "player-present-finite",
      "player-position",
      "player-ground",
      "player-yaw",
      "renderer-present-finite",
      "renderer-minimums",
      "console-errors",
      "page-errors",
    ]);
    collision.dispose();
  });

  it("fails a synthetic blank pale-wall fixture despite abundant pale pixels", () => {
    const collision = createCollisionSystem(world);
    const blankPaleWall = detailedArchitecturalPixels({
      warmBrickShare: 0,
      coolGlassShare: 0,
      paleLowChromaShare: 0.84,
      localContrastMean: 0.002,
      edgeDensity: 0.001,
      orangeShare: 0,
    });

    for (const id of ["shannon-entrance-close", "shannon-south-roofline"]) {
      const item = gate(id);
      const destination = resolveCuratedViewDestination(item, world, collision);
      expect(destination, id).not.toBeNull();
      if (!destination) continue;
      const evaluation = evaluateVisualProofGate(item, world, passingObservation(destination, blankPaleWall));
      const byId = new Map(evaluation.checks.map((check) => [check.id, check]));

      expect(evaluation.pass, id).toBe(false);
      expect(byId.get("pixel-pale-low-chroma-share")?.pass, id).toBe(true);
      expect(byId.get("pixel-warm-brick-share")?.pass, id).toBe(false);
      expect(byId.get("pixel-cool-glass-share")?.pass, id).toBe(false);
      expect(byId.get("pixel-local-contrast")?.pass, id).toBe(false);
      expect(byId.get("pixel-edge-density")?.pass, id).toBe(false);
    }
    collision.dispose();
  });

  it("fails missing or non-unit-interval pixel metrics rather than treating them as neutral", () => {
    const collision = createCollisionSystem(world);
    const item = gate("shannon-south-roofline");
    const destination = resolveCuratedViewDestination(item, world, collision);
    expect(destination).not.toBeNull();
    if (!destination) return;

    const missing = evaluateVisualProofGate(item, world, passingObservation(destination, null));
    expect(missing.pass).toBe(false);
    expect(missing.checks.find((check) => check.id === "pixel-metrics-present-finite")?.pass).toBe(false);

    const invalid = evaluateVisualProofGate(item, world, passingObservation(destination, detailedArchitecturalPixels({ edgeDensity: 1.2 })));
    expect(invalid.pass).toBe(false);
    expect(invalid.checks.find((check) => check.id === "pixel-metrics-present-finite")?.pass).toBe(false);
    collision.dispose();
  });
});

describe("vegetation close proof view", () => {
  it("selects the curated open measured-tree row at walking scale", () => {
    const collision = createCollisionSystem(world);
    const destination = selectVegetationCloseViewpoint(world, collision);

    expect(destination).not.toBeNull();
    expect(destination?.targetTreeId).toBe("n3465746670");
    expect(destination?.x).toBeCloseTo(-66.71, 2);
    expect(destination?.z).toBeCloseTo(88.93, 2);
    expect(destination?.targetX).toBeCloseTo(-66.71, 2);
    expect(destination?.targetZ).toBeCloseTo(116.93, 2);
    expect(destination?.arrivalOffset).toBe(28);
    expect(destination?.targetTreeHeightMeters).toBeCloseTo(20.35, 2);
    expect(destination?.targetTreeCrownRadiusMeters).toBeCloseTo(7.57, 2);
    expect(destination?.clusterTreeCount).toBe(9);
    expect(destination?.measuredClusterTreeCount).toBe(3);
    expect(destination?.viewConcept).toBe(VEGETATION_CLOSE_VIEW_TARGET.viewConcept);
  });

  it("passes collision, terrain, sightline, and canopy-composition proof constraints", () => {
    const collision = createCollisionSystem(world);
    const destination = selectVegetationCloseViewpoint(world, collision);
    expect(destination).not.toBeNull();
    if (!destination) return;
    const evaluation = evaluateVegetationCloseDestination(world, collision, destination);

    expect(evaluation).toMatchObject({
      pass: true,
      reasons: [],
      collisionHits: 0,
      crossesBuilding: false,
      crossesWall: false,
      crossesLawnTerrace: false,
    });
    expect(evaluation.terrainMaxSlope).toBeLessThan(VEGETATION_CLOSE_VIEW_TARGET.maximumTerrainSlope);
    expect(evaluation.terrainRelief).toBeLessThan(VEGETATION_CLOSE_VIEW_TARGET.maximumTerrainReliefMeters);
    expect(evaluation.canopyTotalSeverity).toBeGreaterThanOrEqual(0.75);
    expect(evaluation.canopyMaxSeverity).toBeGreaterThanOrEqual(0.5);
    expect(evaluation.closeBlockingTrunkSeverity).toBeLessThan(0.65);
    expect(evaluation.viewpointAreaKinds).toContain("grass");
  });
});
