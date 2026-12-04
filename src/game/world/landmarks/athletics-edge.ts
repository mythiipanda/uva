import type * as THREE from "three";
import type { Vec2, WorldBuilding, WorldSnapshot } from "@/types/world";
import { BRICK, BRICK_DARK, CONCRETE, GLASS, GRASS, GRASS_DARK, ROAD_EDGE, ROOF_DARK, ROOF_SLATE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { colorRGB, createSink, pushTri, type GeometrySink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { ensureCCW, simplifyRing } from "../geo";
import { pushBeamBetween } from "./classical";
import {
  facadeEdges,
  finishFabricLandmark,
  longestEdge,
  nearestEdge,
  projectAlong,
  pushFacadeBox,
  pushPanel,
} from "./fabric";
import {
  planPoint,
  pushEllipseBand,
  pushEllipseWall,
  pushPlanBox,
  pushSlopedQuad,
  type PlanFrame,
} from "./athletic";

const DAVENPORT_FRAME: PlanFrame = { ux: 0.774, uz: -0.633, vx: -0.633, vz: -0.774 };
const DAVENPORT_HOME_WORLD: readonly [number, number] = [-858.8, -1062.4];
const SEAT_CONCRETE = 0x8f938b;
const DIRT = 0x8f6847;
const FENCE_GREEN = 0x284f35;

const ATHLETIC_EVIDENCE = {
  davenport: [
    "https://www.grimmandparker.com/projects/davenport-field-expansion-at-uva",
    "https://uvabaseballrenovation.com/",
    "https://virginiasports.com/news/2018/02/19/davenport-field-ready-for-unveiling",
    "https://www.openstreetmap.org/way/44528309",
  ],
  aquatic: [
    "https://rec.virginia.edu/facility/aquatic-fitness-center",
    "https://virginiasports.com/aquatic-and-fitness-center",
    "https://www.nielsen-inc.com/project/university-of-virginia-aquatics-fitness-center",
    "https://www.openstreetmap.org/way/44528462",
  ],
} as const;

function pushPlanTri(
  sink: GeometrySink,
  frame: PlanFrame,
  a: readonly [number, number],
  b: readonly [number, number],
  c: readonly [number, number],
  y: number,
  hex: number,
): void {
  const pa = planPoint(frame, a[0], a[1]);
  const pb = planPoint(frame, b[0], b[1]);
  const pc = planPoint(frame, c[0], c[1]);
  const [r, g, bl] = colorRGB(hex);
  pushTri(sink, pa[0], y, pa[1], pb[0], y, pb[1], pc[0], y, pc[1], 0, 1, 0, r, g, bl);
}

function outfieldPoint(radius: number, theta: number): Vec2 {
  return [Math.cos(theta) * radius, Math.sin(theta) * radius];
}

function buildDavenportFieldGeometry(solid: GeometrySink, glazing: GeometrySink): void {
  const fenceStart = 0.55;
  const fenceEnd = Math.PI - 0.55;
  const fenceSegments = 18;
  for (let i = 0; i < fenceSegments; i += 1) {
    const t0 = fenceStart + ((fenceEnd - fenceStart) * i) / fenceSegments;
    const t1 = fenceStart + ((fenceEnd - fenceStart) * (i + 1)) / fenceSegments;
    pushPlanTri(solid, DAVENPORT_FRAME, [0, 0], outfieldPoint(104, t0), outfieldPoint(104, t1), 0.035, i % 2 === 0 ? GRASS : GRASS_DARK);
  }
  const infieldRing: Vec2[] = [
    planPoint(DAVENPORT_FRAME, 0, -1.2),
    planPoint(DAVENPORT_FRAME, 19.4, 19.4),
    planPoint(DAVENPORT_FRAME, 0, 39.0),
    planPoint(DAVENPORT_FRAME, -19.4, 19.4),
  ];
  pushPolygonCap(solid, infieldRing, undefined, 0.07, DIRT);
  for (const [u, v] of [[19.4, 19.4], [0, 39.0], [-19.4, 19.4]] as const) {
    pushPlanBox(solid, DAVENPORT_FRAME, u, v, 0.58, 0.58, 0.08, 0.16, TRIM_WHITE);
  }
  pushPlanBox(solid, DAVENPORT_FRAME, 0, 18.4, 1.5, 1.5, 0.08, 0.27, DIRT);
  pushPlanBox(solid, DAVENPORT_FRAME, 0, 0.25, 0.8, 0.55, 0.08, 0.14, TRIM_WHITE);
  pushEllipseWall(solid, DAVENPORT_FRAME, 0, 0, 104, 104, fenceStart, fenceEnd, 18, () => 0.02, () => 2.15, FENCE_GREEN);
  for (const theta of [fenceStart, fenceEnd]) {
    const [x, z] = planPoint(DAVENPORT_FRAME, Math.cos(theta) * 104, Math.sin(theta) * 96);
    pushBeamBetween(solid, [x, 0, z], [x, 10.8, z], 0.18, ROAD_EDGE);
  }

  const seatStart = Math.PI + 0.22;
  const seatEnd = Math.PI * 2 - 0.22;
  for (let row = 0; row < 7; row += 1) {
    const innerU = 15 + row * 2.35;
    const innerV = 9.5 + row * 1.55;
    const y = 0.8 + row * 0.55;
    pushEllipseBand(
      solid,
      DAVENPORT_FRAME,
      0,
      0,
      innerU,
      innerV,
      innerU + 2.0,
      innerV + 1.35,
      seatStart,
      seatEnd,
      12,
      () => y,
      () => y + 0.18,
      row % 2 === 0 ? SEAT_CONCRETE : CONCRETE,
    );
  }
  pushEllipseWall(solid, DAVENPORT_FRAME, 0, 0, 31.4, 20.4, seatStart, seatEnd, 12, () => -1.15, () => 5.1, BRICK);
  pushEllipseBand(solid, DAVENPORT_FRAME, 0, 0, 20.5, 13.2, 32.8, 22.4, seatStart, seatEnd, 12, () => 8.1, () => 9.15, ROOF_SLATE);
  pushPlanBox(solid, DAVENPORT_FRAME, 24, 7.5, 29, 5.4, 4.2, 9.4, BRICK_DARK);
  pushPlanBox(glazing, DAVENPORT_FRAME, 24, 10.35, 23, 0.28, 5.2, 8.2, GLASS);
  pushPlanBox(solid, DAVENPORT_FRAME, 24, 7.5, 30, 6.1, 9.25, 9.68, ROOF_DARK);

  for (const side of [-1, 1]) {
    for (let dugout = 0; dugout < 3; dugout += 1) {
      const u = side * (13 + dugout * 5.2);
      const v = 11 + dugout * 4.8;
      pushPlanBox(solid, DAVENPORT_FRAME, u, v, 4.6, 2.1, 0.0, 1.55, BRICK_DARK);
      pushPlanBox(solid, DAVENPORT_FRAME, u, v - 0.3, 4.9, 2.6, 1.48, 1.82, ROOF_SLATE);
    }
  }

  for (let bay = 0; bay < 7; bay += 1) {
    const u = 28 + bay * 6.2;
    const v = 22 + bay * 4.8;
    pushPlanBox(solid, DAVENPORT_FRAME, u, v, 6.0, 3.4, 2.15, 2.55, CONCRETE);
    pushPlanBox(solid, DAVENPORT_FRAME, u, v + 1.55, 0.28, 0.28, 0.0, 2.25, BRICK_DARK);
    pushPlanBox(solid, DAVENPORT_FRAME, u, v - 1.55, 0.28, 0.28, 0.0, 2.25, BRICK_DARK);
    if (bay % 2 === 0) pushPlanBox(solid, DAVENPORT_FRAME, u, v, 5.6, 3.0, 3.15, 3.52, ROOF_SLATE);
  }
  pushPlanBox(solid, DAVENPORT_FRAME, 67, 55, 10.5, 7.2, 0.0, 7.4, BRICK);
  pushPlanBox(glazing, DAVENPORT_FRAME, 63.4, 52.2, 0.35, 5.8, 1.0, 5.8, GLASS);
  pushPlanBox(solid, DAVENPORT_FRAME, 67, 55, 11.4, 8.1, 7.25, 7.72, ROOF_SLATE);

  for (let strip = 0; strip < 5; strip += 1) {
    const u0 = -25 - strip * 6.2;
    const u1 = u0 - 5.7;
    const v0 = 24 + strip * 5.1;
    const v1 = 68 + strip * 2.1;
    const a = planPoint(DAVENPORT_FRAME, u0, v0);
    const b = planPoint(DAVENPORT_FRAME, u1, v0 + 2.5);
    const c = planPoint(DAVENPORT_FRAME, u1, v1);
    const d = planPoint(DAVENPORT_FRAME, u0, v1 - 2.5);
    pushSlopedQuad(solid, [a[0], 0.1, a[1]], [b[0], 0.18, b[1]], [c[0], 1.65 + strip * 0.12, c[1]], [d[0], 1.35 + strip * 0.1, d[1]], GRASS_DARK);
  }

  for (const [u, v] of [[-58, 56], [58, 56], [-32, 82], [32, 82]] as const) {
    const [x, z] = planPoint(DAVENPORT_FRAME, u, v);
    pushBeamBetween(solid, [x, 0, z], [x, 20, z], 0.34, ROAD_EDGE);
    pushPlanBox(solid, DAVENPORT_FRAME, u, v - 0.2, 5.3, 0.55, 18.8, 20.2, ROAD_EDGE);
    for (let lamp = 0; lamp < 4; lamp += 1) {
      pushPlanBox(solid, DAVENPORT_FRAME, u - 1.8 + lamp * 1.2, v - 0.55, 0.7, 0.22, 19.05, 19.65, TRIM_WHITE);
    }
  }
}

function localizedRing(building: WorldBuilding, cx: number, cz: number): Vec2[] {
  return ensureCCW(simplifyRing(building.footprint.map(([x, z]) => [x - cx, z - cz] as Vec2), 0.08));
}

function buildAquaticFitnessGeometry(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  cx: number,
  cz: number,
): void {
  const ring = localizedRing(building, cx, cz);
  pushExtrudedWalls(solid, ring, -1.35, 7.8, BRICK);
  pushPolygonCap(solid, ring, undefined, 7.8, ROOF_SLATE);
  const edges = facadeEdges(ring);
  const spine = longestEdge(edges)!;
  pushFacadeBox(solid, spine, 0, -0.08, Math.min(spine.length * 0.78, 64), 0.18, 7.55, 8.15, CONCRETE);
  pushFacadeBox(solid, spine, 0, -1.8, Math.min(spine.length * 0.56, 44), 5.8, 7.85, 10.15, BRICK_DARK);
  pushFacadeBox(solid, spine, 0, -1.8, Math.min(spine.length * 0.58, 45), 6.2, 10.0, 10.45, ROOF_SLATE);
  for (let seam = 0; seam < 9; seam += 1) {
    const along = -Math.min(spine.length * 0.28, 22) + seam * Math.min(spine.length * 0.56, 44) / 8;
    pushFacadeBox(solid, spine, along, -1.8, 0.13, 6.35, 10.42, 10.55, CONCRETE);
  }
  for (const edge of edges) {
    if (edge.length < 9) continue;
    const pilasterCount = Math.max(1, Math.floor(edge.length / 12));
    for (let pilaster = 0; pilaster <= pilasterCount; pilaster += 1) {
      const along = -edge.length / 2 + (edge.length / Math.max(1, pilasterCount)) * pilaster;
      pushFacadeBox(solid, edge, along, -0.02, 0.32, 0.2, 0.15, 7.82, CONCRETE);
    }
    pushPanel(solid, edge, 0, 5.55, edge.length * 0.9, 0.2, 0.06, CONCRETE, 0.96);
  }

  const entrances: readonly Vec2[] = [
    [-901.4 - cx, 342.6 - cz],
    [-932.9 - cx, 319.3 - cz],
    [-854.9 - cx, 344.3 - cz],
  ];
  for (const entrance of entrances) {
    const edge = nearestEdge(edges, entrance[0], entrance[1]);
    if (!edge) continue;
    const along = projectAlong(edge, entrance[0], entrance[1]);
    for (const offset of [-1.9, 0, 1.9]) {
      pushPanel(glazing, edge, along + offset, 2.35, 1.68, 3.65, 0.075, GLASS, 0.91);
    }
    pushPanel(solid, edge, along, 2.35, 0.08, 3.65, 0.11, CONCRETE, 1.0);
    for (const offset of [-1.9, 0, 1.9]) pushPanel(solid, edge, along + offset, 2.35, 0.075, 3.65, 0.11, CONCRETE, 1.0);
    pushFacadeBox(solid, edge, along, 0.02, 7.4, 1.65, 3.85, 4.22, CONCRETE);
    pushFacadeBox(solid, edge, along, 0.02, 8.0, 2.0, 4.16, 4.43, ROOF_DARK);
  }

  const poolEdge = nearestEdge(edges, -932.9 - cx, 319.3 - cz) ?? spine;
  const poolAlong = projectAlong(poolEdge, -932.9 - cx, 319.3 - cz);
  const poolGlassWidth = Math.min(poolEdge.length * 0.48, 24);
  for (let bay = 0; bay < 8; bay += 1) {
    const along = poolAlong - poolGlassWidth / 2 + (poolGlassWidth / 8) * (bay + 0.5);
    pushPanel(glazing, poolEdge, along, 3.65, poolGlassWidth / 8 - 0.16, 4.9, 0.07, GLASS, 0.9);
  }
  for (let bay = 0; bay <= 8; bay += 1) {
    pushPanel(solid, poolEdge, poolAlong - poolGlassWidth / 2 + (poolGlassWidth / 8) * bay, 3.65, 0.12, 5.05, 0.11, CONCRETE, 1.0);
  }
  pushPanel(solid, poolEdge, poolAlong, 6.25, Math.min(poolEdge.length * 0.5, 25), 0.24, 0.1, CONCRETE, 0.96);
}

export function buildDavenportFieldLandmark(
  group: THREE.Group,
  _position: readonly [number, number],
  _building: WorldBuilding | undefined,
  _world: WorldSnapshot,
  materials: WorldMaterials,
): void {
  const solid = createSink();
  const glazing = createSink();
  buildDavenportFieldGeometry(solid, glazing);
  finishFabricLandmark(
    group,
    "landmark-davenport-field",
    DAVENPORT_HOME_WORLD,
    solid,
    glazing,
    materials,
    {
      curvedGrandstandBowl: true,
      coveredGrandstandRoof: true,
      rightFieldGrandEntry: true,
      wrapAroundElevatedConcourse: true,
      firstBaseFieldLevelClub: true,
      thirdBaseGrassBerm: true,
      outfieldWallAndFoulPoles: true,
      consumesBuildingFootprint: true,
    },
    ATHLETIC_EVIDENCE.davenport,
  );
}

export function buildAquaticFitnessCenterLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  _world: WorldSnapshot,
  materials: WorldMaterials,
): void {
  if (!building) return;
  const solid = createSink();
  const glazing = createSink();
  buildAquaticFitnessGeometry(solid, glazing, building, position[0], position[1]);
  finishFabricLandmark(
    group,
    "landmark-aquatic-fitness-center",
    position,
    solid,
    glazing,
    materials,
    {
      natatoriumStorefrontGlass: true,
      threeCourtGymnasiumMass: true,
      elevatedTrackClerestory: true,
      precastEntranceCanopies: 3,
      metalRoofSeams: true,
      consumesBuildingFootprint: true,
    },
    ATHLETIC_EVIDENCE.aquatic,
  );
}
