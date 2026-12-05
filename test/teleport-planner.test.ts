import { describe, expect, it, vi } from "vitest";
import worldJson from "../public/data/world.json";
import { createCollisionSystem } from "../src/game/world/collision";
import { createTeleportPlanner } from "../src/game/world/teleport";
import { createViewOccluderIndex, MATERIAL_CENTRAL_VIEW_SEVERITY } from "../src/game/world/teleport-sightlines";
import { closestPointOnSegment, pointInPolygon, polygonDistance } from "../src/game/world/geo";
import { lawnAxis, pavilionSpecs } from "../src/game/world/lawn";
import { ATHLETIC_FRONTAGE_HINTS } from "../src/game/world/landmarks/athletic";
import { BETA_BRIDGE_ROAD_CENTER_OFFSET, betaBridgeWorldToLocal, createBetaBridgeLayout } from "../src/game/world/landmarks/beta-bridge-layout";
import { MCCORMICK_OBSERVATORY_OSM_WAY_ID } from "../src/game/world/districts/ohill-observatory-evidence";
import { shannonFrontDirection } from "../src/game/world/shannon-orientation";
import { createTerrainSampler, measureTerrainPad } from "../src/game/world/terrain-sampler";
import { measureArrivalTerrainStability, STEEPEST_REASONABLE_ARRIVAL_SLOPE } from "../src/game/world/teleport-terrain";
import { entranceCirculationScore } from "../src/game/world/entrance-evidence";
import { DEFAULT_TUNING } from "../src/game/player/movement";
import type { Vec2, WorldSnapshot } from "../src/types/world";
import { emptyWorldSnapshot } from "../scripts/lib/world-schema";

const world = worldJson as unknown as WorldSnapshot;

vi.setConfig({ testTimeout: 15000 });

function highestEvidenceEntranceNear(landmark: WorldSnapshot["landmarks"][number], radius: number): WorldSnapshot["points"][number] | undefined {
  let best: WorldSnapshot["points"][number] | undefined;
  let bestScore = -Infinity;
  for (const point of world.points) {
    if (point.kind !== "entrance") continue;
    if (Math.hypot(point.position[0] - landmark.position[0], point.position[1] - landmark.position[1]) >= radius) continue;
    const score = entranceCirculationScore(world, point.position[0], point.position[1]);
    if (score > bestScore) {
      best = point;
      bestScore = score;
    }
  }
  return best;
}

describe("teleport planner", () => {
  it("finds a collision-free arrival for every landmark", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    const terrain = createTerrainSampler(world.terrain);
    const radius = DEFAULT_TUNING.radius + 0.24;
    for (const landmark of world.landmarks) {
      const destination = planner.destinationFor(landmark.id, 0);
      expect(destination, landmark.id).not.toBeNull();
      if (!destination) continue;
      const terrainY = terrain.sampleHeight(destination.x, destination.z);
      expect(destination.groundY, landmark.id).toBeCloseTo(terrainY, 4);
      expect(collision.raycastDown(destination.x, destination.z, terrainY + 80), landmark.id).toBeCloseTo(terrainY, 4);
      expect(collision.resolveCircle(destination.x, destination.z, radius, terrainY), landmark.id).toEqual([]);
      expect(
        collision.resolveCapsule(destination.x, destination.z, radius, terrainY + 0.03, terrainY + DEFAULT_TUNING.height + 0.3),
        landmark.id,
      ).toEqual([]);
      expect(isWater(world, destination.x, destination.z), landmark.id).toBe(false);
      expect(destination.arrivalOffset, landmark.id).toBeLessThan(165);
    }
  });

  it("moves building-centered landmarks outside their collision footprints", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    const maximumOffsets: Record<string, number> = {
      rotunda: 70,
      "pavilion-i": 50,
      "pavilion-ii": 50,
      "john-paul-jones-arena": 135,
    };
    for (const id of ["rotunda", "pavilion-i", "pavilion-ii", "shannon-library", "john-paul-jones-arena"]) {
      const landmark = world.landmarks.find((item) => item.id === id);
      const destination = planner.destinationFor(id, 0);
      expect(landmark).toBeDefined();
      expect(destination).not.toBeNull();
      if (!landmark || !destination) continue;
      const feetY = createTerrainSampler(world.terrain).sampleHeight(landmark.position[0], landmark.position[1]);
      expect(collision.resolveCircle(landmark.position[0], landmark.position[1], 0.55, feetY).length).toBeGreaterThan(0);
      expect(destination.arrivalOffset).toBeGreaterThan(2);
      if (id === "shannon-library") {
        const building = world.buildings.find((item) => item.landmarkId === id);
        expect(building).toBeDefined();
        if (!building) continue;
        const facadeClearance = polygonDistance(destination.x, destination.z, building.footprint, building.holes ?? []);
        expect(facadeClearance).toBeGreaterThan(32);
        expect(facadeClearance).toBeLessThan(45);
      } else {
        expect(destination.arrivalOffset).toBeLessThan(maximumOffsets[id]!);
      }
    }
  });

  it("uses perimeter approaches instead of landmark override massing", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const minimumOffsets: Record<string, number> = {
      rotunda: 18,
      "pavilion-iii": 10,
      "shannon-library": 18,
      "scott-stadium": 100,
      "john-paul-jones-arena": 63.5,
    };

    for (const [id, minimumOffset] of Object.entries(minimumOffsets)) {
      const destination = planner.destinationFor(id, 0);
      expect(destination, id).not.toBeNull();
      if (!destination) continue;
      expect(destination.arrivalOffset, id).toBeGreaterThan(minimumOffset);
    }

    const stadium = world.landmarks.find((item) => item.id === "scott-stadium")!;
    const stadiumDestination = planner.destinationFor("scott-stadium", 0)!;
    const stadiumNx = (stadiumDestination.x - stadium.position[0]) / 143;
    const stadiumNz = (stadiumDestination.z - stadium.position[1]) / 100;
    expect(stadiumNx * stadiumNx + stadiumNz * stadiumNz).toBeGreaterThan(1);
  });

  it("uses landmark-scale-aware outdoor front approaches", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const axis = lawnAxis(world);
    expect(axis).not.toBeNull();
    if (!axis) return;

    const shannonBuilding = world.buildings.find((building) => building.landmarkId === "shannon-library");
    const shannonFront = shannonBuilding ? shannonFrontDirection(shannonBuilding.footprint) : null;
    expect(shannonFront).not.toBeNull();
    if (!shannonFront) return;

    const scottPrimary = ATHLETIC_FRONTAGE_HINTS["scott-stadium"].find((hint) => hint.kind === "primary-entrance")?.direction;
    const arenaPrimary = ATHLETIC_FRONTAGE_HINTS["john-paul-jones-arena"].find((hint) => hint.kind === "primary-entrance")?.direction;
    expect(scottPrimary).toBeDefined();
    expect(arenaPrimary).toBeDefined();
    if (!scottPrimary || !arenaPrimary) return;

    const newcombLandmark = world.landmarks.find((item) => item.id === "newcomb-hall");
    const newcombEntrance = newcombLandmark ? highestEvidenceEntranceNear(newcombLandmark, 40) : undefined;
    expect(newcombLandmark).toBeDefined();
    expect(newcombEntrance).toBeDefined();
    if (!newcombLandmark || !newcombEntrance) return;
    const newcombEntranceDx = newcombEntrance.position[0] - newcombLandmark.position[0];
    const newcombEntranceDz = newcombEntrance.position[1] - newcombLandmark.position[1];
    const newcombEntranceDistance = Math.hypot(newcombEntranceDx, newcombEntranceDz);
    const newcombFront = [newcombEntranceDx / newcombEntranceDistance, newcombEntranceDz / newcombEntranceDistance] as const;

    const expectations: Record<string, {
      min?: number;
      max?: number;
      facadeClearance?: { min: number; max: number };
      front?: readonly [number, number];
      tolerance?: number;
    }> = {
      "shannon-library": { facadeClearance: { min: 32, max: 45 }, front: shannonFront, tolerance: 32 },
      rotunda: { min: 55, max: 70, front: [axis.dx, axis.dz], tolerance: 15 },
      "old-cabell-hall": { min: 50, max: 65, front: [-axis.dx, -axis.dz], tolerance: 18 },
      "beta-bridge": { min: 2, max: 26 },
      "newcomb-hall": { facadeClearance: { min: 20, max: 45 }, front: newcombFront, tolerance: 25 },
      "new-cabell-hall": { min: 75, max: 100, front: [-0.7165, 0.6975], tolerance: 24 },
      "fralin-museum": { min: 29, max: 45, front: [0.585, 0.811], tolerance: 30 },
      "memorial-gymnasium": { min: 45, max: 75, front: [1, 0], tolerance: 25 },
      "mcintire-amphitheatre": { min: 25, max: 62, front: [0, -1], tolerance: 28 },
      "scott-stadium": { min: 145, max: 160, front: scottPrimary, tolerance: 18 },
      "john-paul-jones-arena": { min: 115, max: 135, front: arenaPrimary, tolerance: 18 },
    };

    for (const [id, expectation] of Object.entries(expectations)) {
      const destination = planner.destinationFor(id, 0);
      expect(destination, id).not.toBeNull();
      if (!destination) continue;
      if (expectation.facadeClearance) {
        const building = world.buildings.find((item) => item.landmarkId === id);
        expect(building, id).toBeDefined();
        if (building) {
          const clearance = polygonDistance(destination.x, destination.z, building.footprint, building.holes ?? []);
          expect(clearance, id).toBeGreaterThanOrEqual(expectation.facadeClearance.min);
          expect(clearance, id).toBeLessThanOrEqual(expectation.facadeClearance.max);
        }
      } else {
        expect(destination.arrivalOffset, id).toBeGreaterThanOrEqual(expectation.min!);
        expect(destination.arrivalOffset, id).toBeLessThanOrEqual(expectation.max!);
      }
      if (expectation.front) {
        const arrivalAngle = Math.atan2(destination.z - destination.targetZ, destination.x - destination.targetX);
        const frontAngle = Math.atan2(expectation.front[1], expectation.front[0]);
        expect(angularDifferenceDegrees(arrivalAngle, frontAngle), id).toBeLessThanOrEqual(expectation.tolerance ?? 20);
      }
    }

    const pavilions = new Map(pavilionSpecs(world, axis).map((spec) => [spec.id, spec]));
    for (const id of ["pavilion-i", "pavilion-v", "pavilion-x"]) {
      const spec = pavilions.get(id);
      const destination = planner.destinationFor(id, 0);
      expect(spec, id).toBeDefined();
      expect(destination, id).not.toBeNull();
      if (!spec || !destination) continue;
      expect(destination.arrivalOffset, id).toBeGreaterThanOrEqual(35);
      expect(destination.arrivalOffset, id).toBeLessThanOrEqual(60);
      const arrivalAngle = Math.atan2(destination.z - destination.targetZ, destination.x - destination.targetX);
      const frontAngle = Math.atan2(spec.side * axis.dx, -spec.side * axis.dz);
      expect(angularDifferenceDegrees(arrivalAngle, frontAngle), id).toBeLessThanOrEqual(25);
    }
  });

  it("faces large-landmark arrivals toward their facades", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    for (const id of [
      "shannon-library",
      "rotunda",
      "old-cabell-hall",
      "beta-bridge",
      "newcomb-hall",
      "scott-stadium",
      "john-paul-jones-arena",
    ]) {
      const destination = planner.destinationFor(id, 0);
      expect(destination, id).not.toBeNull();
      if (!destination) continue;
      const centroidAngle = Math.atan2(destination.targetZ - destination.z, destination.targetX - destination.x);
      const lookAngle = Math.atan2(-Math.cos(destination.yaw), -Math.sin(destination.yaw));
      const tolerance = id === "shannon-library" ? 30 : 25;
      expect(angularDifferenceDegrees(lookAngle, centroidAngle), id).toBeLessThanOrEqual(tolerance);
    }
  });

  it("keeps Newcomb's facade approach on circulation and out of central trunk sightlines", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("newcomb-hall", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    const sightline = createViewOccluderIndex(world).assessSightline(destination.x, destination.z, destination.aimX, destination.aimZ);
    expect(sightline.maxSeverity).toBeLessThan(MATERIAL_CENTRAL_VIEW_SEVERITY);

    const building = world.buildings.find((item) => item.landmarkId === "newcomb-hall");
    expect(building).toBeDefined();
    if (!building) return;
    const facadeClearance = polygonDistance(destination.x, destination.z, building.footprint, building.holes ?? []);
    expect(facadeClearance).toBeGreaterThanOrEqual(20);
    expect(facadeClearance).toBeLessThanOrEqual(45);
    expect(nearestWalkwayDistance(destination.x, destination.z), "circulation distance").toBeLessThanOrEqual(1);
  });

  it("faces the arrival back toward the destination", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("rotunda", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    const dx = destination.aimX - destination.x;
    const dz = destination.aimZ - destination.z;
    const expected = Math.atan2(-dx, -dz);
    expect(destination.yaw).toBeCloseTo(expected, 6);
  });

  it("keeps already safe outdoor landmarks at their exact positions", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);

    for (const id of ["the-lawn", "madison-bowl"]) {
      const landmark = world.landmarks.find((item) => item.id === id);
      const destination = planner.destinationFor(id, 0);
      expect(landmark).toBeDefined();
      expect(destination).not.toBeNull();
      if (!landmark || !destination) continue;
      expect(destination.x).toBeCloseTo(landmark.position[0], 5);
      expect(destination.z).toBeCloseTo(landmark.position[1], 5);
    }
  });

  it("moves The Corner from its service parking centroid to the pedestrian frontage", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const landmark = world.landmarks.find((item) => item.id === "the-corner");
    const destination = planner.destinationFor("the-corner", 0);

    expect(landmark).toBeDefined();
    expect(destination).not.toBeNull();
    if (!landmark || !destination) return;
    expect(destination.x).toBeGreaterThan(landmark.position[0] + 10);
    expect(Math.abs(destination.z - landmark.position[1])).toBeLessThan(4);
    expect(destination.arrivalOffset).toBeGreaterThanOrEqual(12);
    expect(destination.arrivalOffset).toBeLessThanOrEqual(24);
    expect(world.areas.some((area) => area.kind === "parking" && pointInPolygon(destination.x, destination.z, area.outline))).toBe(false);
  });

  it("moves Beta Bridge away from its low overhead deck", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("beta-bridge", 0);

    expect(destination).not.toBeNull();
    expect(destination!.arrivalOffset).toBeGreaterThan(2);
    expect(destination!.arrivalOffset).toBeLessThan(26);
  });

  it("keeps the Rotunda arrival clear of dominant foreground canopy", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("rotunda", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    const canopy = createViewOccluderIndex(world).assessCanopyComposition(destination.x, destination.z, destination.aimX, destination.aimZ);
    expect(canopy.totalSeverity).toBeLessThan(0.4);
    expect(canopy.maxSeverity).toBeLessThan(0.3);
  });

  it("aims Newcomb's arrival at its circulation-weighted plaza entrance", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const landmark = world.landmarks.find((item) => item.id === "newcomb-hall");
    const destination = planner.destinationFor("newcomb-hall", 0);
    const entrance = landmark ? highestEvidenceEntranceNear(landmark, 40) : undefined;

    expect(landmark).toBeDefined();
    expect(destination).not.toBeNull();
    expect(entrance).toBeDefined();
    if (!landmark || !destination || !entrance) return;
    expect(Math.hypot(entrance.position[0] - destination.aimX, entrance.position[1] - destination.aimZ)).toBeLessThan(5);
    const arrivalAngle = Math.atan2(destination.z - destination.targetZ, destination.x - destination.targetX);
    const entranceAngle = Math.atan2(entrance.position[1] - landmark.position[1], entrance.position[0] - landmark.position[0]);
    expect(angularDifferenceDegrees(arrivalAngle, entranceAngle)).toBeLessThanOrEqual(30);
  });

  it("aims Rice's arrival from a clear western approach at its circulation-weighted entrance", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const landmark = world.landmarks.find((item) => item.id === "rice-hall");
    const destination = planner.destinationFor("rice-hall", 0);
    const entrance = landmark ? highestEvidenceEntranceNear(landmark, 40) : undefined;
    const building = world.buildings.find((item) => item.landmarkId === "rice-hall");
    const foreground = world.buildings.find((item) => item.id === "w341569773");

    expect(landmark).toBeDefined();
    expect(destination).not.toBeNull();
    expect(entrance).toBeDefined();
    expect(building).toBeDefined();
    expect(foreground).toBeDefined();
    if (!landmark || !destination || !entrance || !building || !foreground) return;
    expect(Math.hypot(entrance.position[0] - destination.aimX, entrance.position[1] - destination.aimZ)).toBeLessThan(1);
    const facadeClearance = polygonDistance(destination.x, destination.z, building.footprint, building.holes ?? []);
    expect(facadeClearance).toBeGreaterThanOrEqual(32);
    expect(facadeClearance).toBeLessThanOrEqual(40);
    expect(polygonDistance(destination.x, destination.z, foreground.footprint, foreground.holes ?? [])).toBeGreaterThan(20);
  });

  it("keeps Observatory Hill's skyline arrival out of its foreground massing", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("observatory-hill", 0);
    const building = world.buildings.find((item) => item.id === MCCORMICK_OBSERVATORY_OSM_WAY_ID);

    expect(destination).not.toBeNull();
    expect(building).toBeDefined();
    if (!destination || !building) return;
    const viewX = destination.aimX - destination.x;
    const viewZ = destination.aimZ - destination.z;
    const viewDistance = Math.hypot(viewX, viewZ);
    expect(viewDistance).toBeGreaterThan(100);
    expect(nearestForwardMassingAngleDegrees(destination.x, destination.z, destination.aimX, destination.aimZ, building.footprint)).toBeGreaterThan(32);
    expect(polygonDistance(destination.x, destination.z, building.footprint, building.holes ?? [])).toBeGreaterThanOrEqual(10);
  });

  it("uses open downhill corridors for large scenic landmarks instead of facade framing", () => {
    const synthetic = slopedTeleportWorld((x, z) => -x * 0.16 + z * 0.02);
    synthetic.buildings.push({
      id: "vista-hall",
      footprint: [[-12, -8], [12, -8], [12, 8], [-12, 8]],
      height: 7,
      kind: "academic",
      roof: "flat",
      material: "brick",
      landmarkId: "vista-hill",
    });
    synthetic.landmarks.push({
      id: "vista-hill",
      name: "Vista Hill",
      position: [0, 0],
      radius: 130,
      category: "nature",
      description: "Synthetic scenic vista test",
    });
    const collision = createCollisionSystem(synthetic);
    const planner = createTeleportPlanner(synthetic, collision);
    const destination = planner.destinationFor("vista-hill", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    expect(destination.aimX).toBeGreaterThan(destination.x + 50);
    expect(nearestForwardMassingAngleDegrees(destination.x, destination.z, destination.aimX, destination.aimZ, synthetic.buildings[0]!.footprint)).toBeGreaterThan(32);
    expect(polygonDistance(destination.x, destination.z, synthetic.buildings[0]!.footprint, [])).toBeGreaterThanOrEqual(8);
  });

  it("uses a lateral Beta Bridge approach instead of the road centerline", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("beta-bridge", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    const terrain = createTerrainSampler(world.terrain);
    const layout = createBetaBridgeLayout(terrain);
    const [localU, localV] = betaBridgeWorldToLocal(layout, destination.x, destination.z);
    const [aimU, aimV] = betaBridgeWorldToLocal(layout, destination.aimX, destination.aimZ);
    const viewU = aimU - localU;
    const viewV = aimV - localV;
    const broadsideAngleDegrees = Math.asin(Math.min(1, Math.abs(viewV) / Math.hypot(viewU, viewV))) * 180 / Math.PI;
    expect(Math.abs(localV - BETA_BRIDGE_ROAD_CENTER_OFFSET)).toBeGreaterThan(3);
    expect(Math.abs(localV)).toBeGreaterThanOrEqual(layout.halfWidth * 0.9);
    expect(broadsideAngleDegrees).toBeGreaterThan(30);
    expect(destination.groundY).toBeLessThan(layout.deckTopY - 0.2);
  });

  it("keeps Scott Stadium's arrival clear of the video-board foreground massing", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const destination = planner.destinationFor("scott-stadium", 0);
    const videoBoard = world.buildings.find((building) => building.id === "w339411151");

    expect(destination).not.toBeNull();
    expect(videoBoard).toBeDefined();
    if (!destination || !videoBoard) return;
    expect(polygonDistance(destination.x, destination.z, videoBoard.footprint, videoBoard.holes ?? [])).toBeGreaterThan(40);
  });

  it("does not accept a steep open-space center as a direct arrival", () => {
    const synthetic = slopedTeleportWorld((x, z) => Math.max(0, 10 - Math.hypot(x, z)) * 0.18);
    synthetic.landmarks.push({
      id: "cone-green",
      name: "Cone Green",
      position: [0, 0],
      radius: 20,
      category: "memorial",
      description: "Synthetic steep center test",
    });
    const collision = createCollisionSystem(synthetic);
    const planner = createTeleportPlanner(synthetic, collision);
    const terrain = createTerrainSampler(synthetic.terrain);
    const destination = planner.destinationFor("cone-green", 0);

    expect(destination).not.toBeNull();
    if (!destination) return;
    expect(measureArrivalTerrainStability(terrain, 0, 0).maxSlope).toBeGreaterThan(STEEPEST_REASONABLE_ARRIVAL_SLOPE);
    expect(Math.hypot(destination.x, destination.z)).toBeGreaterThan(0.5);
    expect(measureArrivalTerrainStability(terrain, destination.x, destination.z).maxSlope).toBeLessThan(STEEPEST_REASONABLE_ARRIVAL_SLOPE);
  });

  it("resolves arrivals on sloped terrain around elevated building pads and skirts", () => {
    const synthetic = slopedTeleportWorld();
    synthetic.buildings.push({
      id: "hill-hall",
      footprint: [[-12, -8], [12, -8], [12, 8], [-12, 8]],
      height: 5,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    synthetic.landmarks.push({
      id: "hill-hall",
      name: "Hill Hall",
      position: [0, 0],
      radius: 20,
      category: "academic",
      description: "Synthetic slope test",
    });
    const collision = createCollisionSystem(synthetic);
    const planner = createTeleportPlanner(synthetic, collision);
    const terrain = createTerrainSampler(synthetic.terrain);
    const pad = measureTerrainPad(terrain, synthetic.buildings[0]!.footprint);
    expect(pad.skirtDepth).toBeGreaterThan(1.6);

    const destination = planner.destinationFor("hill-hall", 0);
    expect(destination).not.toBeNull();
    if (!destination) return;
    const terrainY = terrain.sampleHeight(destination.x, destination.z);
    expect(destination.groundY).toBeCloseTo(terrainY, 4);
    expect(Math.abs(destination.x) > 12.55 || Math.abs(destination.z) > 8.55).toBe(true);
    expect(collision.resolveCapsule(destination.x, destination.z, 0.6, terrainY + 0.03, terrainY + 2)).toEqual([]);
  });

  it("keeps open courtyard holes on terrain instead of treating them as roof", () => {
    const synthetic = slopedTeleportWorld();
    synthetic.buildings.push({
      id: "courtyard-hall",
      footprint: [[-12, -8], [12, -8], [12, 8], [-12, 8]],
      holes: [[[-4, -4], [4, -4], [4, 4], [-4, 4]]],
      height: 5,
      kind: "academic",
      roof: "flat",
      material: "brick",
    });
    synthetic.landmarks.push({
      id: "courtyard-hall",
      name: "Courtyard Hall",
      position: [0, 0],
      radius: 20,
      category: "academic",
      description: "Synthetic courtyard test",
    });
    const collision = createCollisionSystem(synthetic);
    const planner = createTeleportPlanner(synthetic, collision);
    const destination = planner.destinationFor("courtyard-hall", 0);

    expect(destination).not.toBeNull();
    expect(destination!.x).toBeCloseTo(0, 5);
    expect(destination!.z).toBeCloseTo(0, 5);
    expect(destination!.groundY).toBeCloseTo(createTerrainSampler(synthetic.terrain).sampleHeight(0, 0), 4);
  });

  it("prefers the mapped entrance with stronger circulation and plaza evidence", () => {
    const synthetic = slopedTeleportWorld();
    synthetic.buildings.push({
      id: "frontage-hall",
      footprint: [[-12, -8], [12, -8], [12, 8], [-12, 8]],
      height: 5,
      kind: "academic",
      roof: "flat",
      material: "brick",
      landmarkId: "frontage-hall",
    });
    synthetic.landmarks.push({
      id: "frontage-hall",
      name: "Frontage Hall",
      position: [0, 0],
      radius: 20,
      category: "academic",
      description: "Synthetic frontage test",
    });
    synthetic.lines.push(
      {
        id: "west-walk",
        points: [[-17, -20], [-17, 20]],
        kind: "path",
        width: 3,
      },
      {
        id: "east-walk",
        points: [[17, -20], [17, 20]],
        kind: "path",
        width: 3,
      },
    );
    synthetic.areas.push({
      id: "west-plaza",
      kind: "plaza",
      outline: [[-22, -10], [-12.4, -10], [-12.4, 10], [-22, 10]],
    });
    synthetic.points.push(
      { id: "east-entry", position: [15, 0], kind: "entrance" },
      { id: "west-entry", position: [-15, 0], kind: "entrance" },
    );
    const collision = createCollisionSystem(synthetic);
    const planner = createTeleportPlanner(synthetic, collision);
    const destination = planner.destinationFor("frontage-hall", 0);

    expect(destination).not.toBeNull();
    expect(destination!.x).toBeLessThan(-12.55);
    expect(Math.abs(destination!.z)).toBeLessThan(4);
  });

  it("constrains the Observatory Hill vista arrival toward the Grounds and Rotunda skyline", () => {
    const collision = createCollisionSystem(world);
    const planner = createTeleportPlanner(world, collision);
    const landmark = world.landmarks.find((item) => item.id === "observatory-hill");
    const rotunda = world.landmarks.find((item) => item.id === "rotunda");
    const destination = planner.destinationFor("observatory-hill", 0);
    expect(landmark).toBeDefined();
    expect(rotunda).toBeDefined();
    expect(destination).not.toBeNull();
    if (!landmark || !rotunda || !destination) return;

    expect(destination.x).toBeLessThan(landmark.position[0]);
    expect(destination.z).toBeGreaterThan(landmark.position[1]);
    const aimAngle = Math.atan2(destination.aimZ - destination.z, destination.aimX - destination.x);
    const rotundaAngle = Math.atan2(rotunda.position[1] - destination.z, rotunda.position[0] - destination.x);
    expect(angularDifferenceDegrees(aimAngle, rotundaAngle)).toBeLessThan(10);
    collision.dispose();
  });
});

function nearestForwardMassingAngleDegrees(x: number, z: number, aimX: number, aimZ: number, footprint: readonly Vec2[]): number {
  const viewX = aimX - x;
  const viewZ = aimZ - z;
  const viewDistance = Math.hypot(viewX, viewZ);
  if (viewDistance < 1) return Infinity;
  const ux = viewX / viewDistance;
  const uz = viewZ / viewDistance;
  let nearestAngle = Infinity;
  for (const point of footprint) {
    const dx = point[0] - x;
    const dz = point[1] - z;
    const along = dx * ux + dz * uz;
    if (along <= 0.5) continue;
    const lateral = dx * uz - dz * ux;
    nearestAngle = Math.min(nearestAngle, Math.abs(Math.atan2(lateral, along)));
  }
  return nearestAngle * 180 / Math.PI;
}

function angularDifferenceDegrees(a: number, b: number): number {
  return Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b))) * 180 / Math.PI;
}

function nearestWalkwayDistance(x: number, z: number): number {
  let distance = Infinity;
  for (const line of world.lines) {
    if (line.kind !== "road" && line.kind !== "path") continue;
    for (let index = 0; index < line.points.length - 1; index += 1) {
      const a = line.points[index]!;
      const b = line.points[index + 1]!;
      const closest = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
      distance = Math.min(distance, Math.max(0, Math.sqrt(closest.d2) - line.width / 2));
    }
  }
  return distance;
}

function isWater(snapshot: WorldSnapshot, x: number, z: number): boolean {
  for (const area of snapshot.areas) {
    if (area.kind !== "water" || !pointInPolygon(x, z, area.outline)) continue;
    if (!(area.holes ?? []).some((hole) => pointInPolygon(x, z, hole))) return true;
  }
  return false;
}

function slopedTeleportWorld(heightAt: (x: number, z: number) => number = (x, z) => x * 0.18 + z * 0.08): WorldSnapshot {
  const synthetic = emptyWorldSnapshot();
  synthetic.bounds = { minX: -100, minZ: -100, maxX: 100, maxZ: 100 };
  const cols = 21;
  const rows = 21;
  const heights: number[] = [];
  for (let row = 0; row < rows; row += 1) {
    const z = -100 + row * 10;
    for (let col = 0; col < cols; col += 1) {
      const x = -100 + col * 10;
      heights.push(heightAt(x, z));
    }
  }
  synthetic.terrain = {
    cellSize: 10,
    originX: -100,
    originZ: -100,
    cols,
    rows,
    heights,
  };
  return synthetic;
}
