import type { CollisionHit, CollisionSystem } from "@/game/core/systems";
import { perfAttribution } from "@/game/perf/attribution";
import type { Vec2, WorldSnapshot } from "@/types/world";
import { closestPointOnSegment, ensureCCW, pointInPolygon, polygonCentroid, simplifyRing } from "./geo";
import { axisPoint, axisYaw, lawnAxis, pavilionSpecs } from "./lawn";
import { axisBoxRing, buildLawnSection, colonnadeBrickSupportHeight, colonnadeColumnPositions, colonnadeStripEdgesAt, colonnadeTerraceStairRectangles, isCentralLawnColonnadeRoofMass, ROTUNDA_WINGS, terraceSegmentElevations, type ColonnadeStripSideModel, type LawnSection } from "./lawn-section";
import { pavilionVisualAnchor, pavilionVisualDimensions } from "./landmarks/pavilion";
import { resolveBuildingHeight } from "./massing";
import { createTerrainSampler, measureTerrainPad, sampleRawTerrainHeight } from "./terrain-sampler";
import { createCommerceTerraceModel } from "./commerce-terrace-model";
import { COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON } from "./terrain";
import { isOHillRetainingLine, OHILL_RETAINING_WALL_HEIGHT } from "./districts/ohill";
import { createBetaBridgeCollisionVolumes, createBetaBridgeLayout } from "./landmarks/beta-bridge-layout";
import { BRANDON_RESIDENTIAL_BUILDING_IDS, bondPortalPoint, measureBondPortalModel } from "./landmarks/brandon-residential";
import { collectMeasuredStairRuns, sampleMeasuredStairRampHeight } from "./steps";
import {
  COMMERCE_MEASURED_STAIR_RAIL_IDS,
  COMMERCE_RAIL_HEIGHT_METERS,
  COMMERCE_RAIL_MOUNT_CLEARANCE_METERS,
  COMMERCE_RAIL_TOP_WIDTH_METERS,
  createCommerceRailNodes,
  createCommerceStairCenterline,
} from "./commerce-stair-rail-profile";
import { collectStructuredCrossings, sampleStructuredCrossingPieceHeight } from "./structured-crossings";
import { circulationCurbCollisionRuns, circulationSurfaceHeightOffset, circulationSurfacePatches, collectCirculationCrossSections } from "./circulation-cross-section";
import { bicycleRackHoopOffsets, groundObjectYaw } from "./ground-object-layout";
import { newCabellCourtEdgeCollisionRuns } from "./new-cabell-court-edge";
import type { WorldConstructionObserver } from "./construction/observer";

const CELL_SIZE = 32;
const WALL_HEIGHT = 1.05;
const BARRIER_HEIGHT = 0.85;
/** A mover whose feet are within this of a collider's crown counts as
 * standing on it: the sides stop pushing and the top stays walkable. */
const SURFACE_CLEARANCE = 0.14;
const TERRAIN_COLLISION_STEP = 8;
const PASS_UNDER_BODY_HEIGHT = 2.0;

function densifyPoints(points: readonly Vec2[], maxStep: number, terrain?: ReturnType<typeof createTerrainSampler>): Vec2[] {
  if (points.length < 2) return [...points];
  const dense: Vec2[] = [points[0]!];
  for (let i = 0; i < points.length - 1; i += 1) {
    const a = points[i]!;
    const b = points[i + 1]!;
    const length = Math.hypot(b[0] - a[0], b[1] - a[1]);
    const midpointCell = terrain?.cellSizeAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2) ?? 0;
    const spacing = midpointCell > 0 ? Math.min(maxStep, Math.max(2, midpointCell * 2)) : maxStep;
    const divisions = Math.max(1, Math.ceil(length / spacing));
    for (let division = 1; division <= divisions; division += 1) {
      const t = division / divisions;
      dense.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
    }
  }
  return dense;
}

interface PortalCollisionAperture {
  originX: number;
  originZ: number;
  dirX: number;
  dirZ: number;
  widthDirX: number;
  widthDirZ: number;
  depth: number;
  halfClearWidth: number;
  soffitY: number;
}

interface PolyCollider {
  id: string;
  points: Vec2[];
  holes: Vec2[][];
  cx: number;
  cz: number;
  radius: number;
  height: number;
  bottomY: number;
  passUnder?: boolean;
  portalAperture?: PortalCollisionAperture;
}

interface SegCollider {
  id: string;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
  height: number;
  bottomY: number;
}

interface SurfaceCollider {
  id: string;
  points: Vec2[];
  cx: number;
  cz: number;
  radius: number;
  buriedBelowTerrain?: boolean;
  heightAt(x: number, z: number): number;
}

interface Cell {
  polys: PolyCollider[];
  segs: SegCollider[];
  surfaces: SurfaceCollider[];
}

export interface CollisionOptions {
  cellSize?: number;
  constructionObserver?: WorldConstructionObserver | undefined;
}

export interface WorldCollisionSystem extends CollisionSystem {
  readonly colliderCount: number;
  resolveCapsule(x: number, z: number, radius: number, bottomY: number, topY: number): CollisionHit[];
}

function approximateHalfWidth(ring: readonly Vec2[]): number {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of ring) {
    minX = Math.min(minX, p[0]);
    maxX = Math.max(maxX, p[0]);
    minZ = Math.min(minZ, p[1]);
    maxZ = Math.max(maxZ, p[1]);
  }
  return Math.min(maxX - minX, maxZ - minZ) / 2;
}

function regularRing(cx: number, cz: number, radius: number, sides: number): Vec2[] {
  const ring: Vec2[] = [];
  for (let i = 0; i < sides; i += 1) {
    const angle = (i / sides) * Math.PI * 2;
    ring.push([cx + Math.cos(angle) * radius, cz + Math.sin(angle) * radius]);
  }
  return ring;
}

function boxRing(cx: number, cz: number, width: number, depth: number, yaw = 0): Vec2[] {
  const cos = Math.cos(yaw);
  const sin = Math.sin(yaw);
  const ring: Vec2[] = [];
  for (const [x, z] of [[-width / 2, -depth / 2], [width / 2, -depth / 2], [width / 2, depth / 2], [-width / 2, depth / 2]] as const) {
    ring.push([cx + cos * x + sin * z, cz - sin * x + cos * z]);
  }
  return ring;
}

const COBB_BUILDING_ID = "w1290085119";
const COBB_STAIR_WIDTH = 5.4;
const COBB_STAIR_DEPTH = 1.75;

interface CobbStairFrame {
  originX: number;
  originZ: number;
  lateralX: number;
  lateralZ: number;
  outwardX: number;
  outwardZ: number;
}

/**
 * Derive the facade-local axes of the committed Cobb stair pocket from the
 * exported terrain-ownership rectangle itself. The exported ring is the exact
 * collision footprint; these axes only reconstruct the facade directions used
 * by the matching authored mineral construction.
 */
function cobbStairFrame(): CobbStairFrame | null {
  const ring = COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON;
  if (ring.length !== 4) return null;
  const width = Math.hypot(ring[1]![0] - ring[0]![0], ring[1]![1] - ring[0]![1]);
  const depth = Math.hypot(ring[2]![0] - ring[1]![0], ring[2]![1] - ring[1]![1]);
  if (Math.abs(width - COBB_STAIR_WIDTH) > 0.001 || Math.abs(depth - COBB_STAIR_DEPTH) > 0.001) return null;

  let lateralX = (ring[1]![0] - ring[0]![0]) / width;
  let lateralZ = (ring[1]![1] - ring[0]![1]) / width;
  let outwardX = lateralZ;
  let outwardZ = -lateralX;
  const edge01MidX = (ring[0]![0] + ring[1]![0]) / 2;
  const edge01MidZ = (ring[0]![1] + ring[1]![1]) / 2;
  const edge23MidX = (ring[2]![0] + ring[3]![0]) / 2;
  const edge23MidZ = (ring[2]![1] + ring[3]![1]) / 2;
  const outwardAlignment = (edge01MidX - edge23MidX) * outwardX + (edge01MidZ - edge23MidZ) * outwardZ;
  if (outwardAlignment < 0) {
    lateralX = -lateralX;
    lateralZ = -lateralZ;
    outwardX = -outwardX;
    outwardZ = -outwardZ;
  }

  const centroidX = ring.reduce((sum, point) => sum + point[0], 0) / ring.length;
  const centroidZ = ring.reduce((sum, point) => sum + point[1], 0) / ring.length;
  return {
    originX: centroidX - outwardX * (COBB_STAIR_DEPTH / 2),
    originZ: centroidZ - outwardZ * (COBB_STAIR_DEPTH / 2),
    lateralX,
    lateralZ,
    outwardX,
    outwardZ,
  };
}

function cobbStairPoint(frame: CobbStairFrame, lateral: number, outward: number): Vec2 {
  return [
    frame.originX + frame.lateralX * lateral + frame.outwardX * outward,
    frame.originZ + frame.lateralZ * lateral + frame.outwardZ * outward,
  ];
}

function colonnadeStripCollisionOutline(section: LawnSection, model: ColonnadeStripSideModel): Vec2[] {
  const forward: Vec2[] = [];
  const backward: Vec2[] = [];
  // Use every measured station so the collision polygon is the same piecewise-
  // linear strip boundary consumed by rendering rather than a simplified proxy.
  for (const station of model.stations) {
    const edges = colonnadeStripEdgesAt(model, station.t);
    if (!edges) continue;
    forward.push(axisPoint(section.axis, station.t, edges.frontL));
    backward.unshift(axisPoint(section.axis, station.t, edges.rearL));
  }
  return [...forward, ...backward];
}

export function createCollisionSystem(world: WorldSnapshot, options: CollisionOptions = {}): WorldCollisionSystem {
  options.constructionObserver?.begin?.("collision.build");
  const cellSize = options.cellSize ?? CELL_SIZE;
  const axis = lawnAxis(world);
  const terrain = createTerrainSampler(world.terrain);
  const section = buildLawnSection(world, terrain);
  const measuredStairRuns = collectMeasuredStairRuns(world, terrain).runs;
  const specs = axis ? pavilionSpecs(world, axis) : [];
  const pavilionBuildingIds = new Set(specs.map((spec) => spec.building?.id).filter((id): id is string => Boolean(id)));
  const colonnadeRoofIds = new Set(axis ? world.buildings.filter((building) => isCentralLawnColonnadeRoofMass(building, axis)).map((building) => building.id) : []);
  const cells = new Map<string, Cell>();
  let colliderCount = 0;

  const cellFor = (cx: number, cz: number): Cell => {
    const key = `${cx},${cz}`;
    let cell = cells.get(key);
    if (!cell) {
      cell = { polys: [], segs: [], surfaces: [] };
      cells.set(key, cell);
    }
    return cell;
  };

  const insertCells = (minX: number, minZ: number, maxX: number, maxZ: number, insert: (cell: Cell) => void): void => {
    const minCX = Math.floor(minX / cellSize);
    const maxCX = Math.floor(maxX / cellSize);
    const minCZ = Math.floor(minZ / cellSize);
    const maxCZ = Math.floor(maxZ / cellSize);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        insert(cellFor(cx, cz));
      }
    }
  };

  const insertPoly = (poly: PolyCollider): void => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const p of poly.points) {
      minX = Math.min(minX, p[0]);
      maxX = Math.max(maxX, p[0]);
      minZ = Math.min(minZ, p[1]);
      maxZ = Math.max(maxZ, p[1]);
    }
    insertCells(minX, minZ, maxX, maxZ, (cell) => {
      cell.polys.push(poly);
    });
    colliderCount += 1;
  };

  const insertSeg = (seg: SegCollider): void => {
    insertCells(
      Math.min(seg.ax, seg.bx) - seg.halfWidth,
      Math.min(seg.az, seg.bz) - seg.halfWidth,
      Math.max(seg.ax, seg.bx) + seg.halfWidth,
      Math.max(seg.az, seg.bz) + seg.halfWidth,
      (cell) => {
        cell.segs.push(seg);
      },
    );
    colliderCount += 1;
  };

  const insertSurface = (surface: SurfaceCollider): void => {
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (const point of surface.points) {
      minX = Math.min(minX, point[0]);
      maxX = Math.max(maxX, point[0]);
      minZ = Math.min(minZ, point[1]);
      maxZ = Math.max(maxZ, point[1]);
    }
    insertCells(minX, minZ, maxX, maxZ, (cell) => {
      cell.surfaces.push(surface);
    });
    colliderCount += 1;
  };


  const insertSimplePoly = (id: string, points: Vec2[], height: number, bottomY: number): void => {
    if (points.length < 3) return;
    const ring = ensureCCW(points);
    const [cx, cz] = polygonCentroid(ring);
    let radius = 0;
    for (const point of ring) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
    insertPoly({ id, points: ring, holes: [], cx, cz, radius, height, bottomY });
  };

  for (const building of world.buildings) {
    if (building.footprint.length < 3) continue;
    if (pavilionBuildingIds.has(building.id) || colonnadeRoofIds.has(building.id)) continue;
    const outer = ensureCCW(building.footprint);
    const [sourceCx, sourceCz] = polygonCentroid(outer);
    let points: Vec2[];
    let holes: Vec2[][] = [];
    if (building.landmarkId === "rotunda") {
      points = regularRing(sourceCx, sourceCz, 11.1, 24);
    } else if (building.landmarkId === "shannon-library") {
      const epsilon = 0.12;
      points = ensureCCW(simplifyRing(outer, epsilon));
      holes = (building.holes ?? [])
        .filter((hole) => hole.length >= 3)
        .map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
        .filter((hole) => hole.length >= 3);
    } else if (building.landmarkId === "john-paul-jones-arena") {
      points = regularRing(sourceCx, sourceCz, 60, 28);
    } else if (building.landmarkId === "old-cabell-hall" && axis) {
      // The measured Old Cabell footprint is irregular and does not occupy its
      // broad rotated bounding rectangle. In particular the rectangle used to
      // collide several metres south/east of the real southern footprint edge
      // (maximum z about 328.2), ejecting the fixed east-stair proof coordinate
      // at z 336.5 even though that coordinate is outside the building. Keep
      // the measured concavity truthfully instead of inflating the landmark to
      // an axis-aligned Lawn box; a small simplification tolerance only removes
      // survey noise, as with the other non-pavilion polygonal landmarks.
      points = ensureCCW(simplifyRing(outer, 0.12));
    } else {
      const epsilon = building.landmarkId?.startsWith("pavilion-")
        ? 0
        : Math.min(0.5, Math.max(0.15, approximateHalfWidth(outer) * 0.04));
      points = ensureCCW(simplifyRing(outer, epsilon));
      if (!building.landmarkId?.startsWith("pavilion-")) {
        holes = (building.holes ?? [])
          .filter((hole) => hole.length >= 3)
          .map((hole) => ensureCCW(simplifyRing(hole, epsilon)))
          .filter((hole) => hole.length >= 3);
      }
    }
    if (points.length < 3) continue;
    const [cx, cz] = polygonCentroid(points);
    let radius = 0;
    for (const p of points) {
      radius = Math.max(radius, Math.hypot(p[0] - cx, p[1] - cz));
    }
    const pad = measureTerrainPad(terrain, outer);
    let portalAperture: PortalCollisionAperture | undefined;
    if (building.id === BRANDON_RESIDENTIAL_BUILDING_IDS.bond) {
      const portal = measureBondPortalModel(outer);
      if (portal) {
        const exteriorX = portal.originX - portal.dirX * 0.72;
        const exteriorZ = portal.originZ - portal.dirZ * 0.72;
        portalAperture = {
          originX: portal.originX,
          originZ: portal.originZ,
          dirX: portal.dirX,
          dirZ: portal.dirZ,
          widthDirX: portal.widthDirX,
          widthDirZ: portal.widthDirZ,
          depth: portal.depth,
          halfClearWidth: portal.clearWidth / 2,
          soffitY: terrain.sampleHeight(exteriorX, exteriorZ) + portal.passageClearHeight + 0.08,
        };
        const halfClearWidth = portal.clearWidth / 2;
        const surfacePoints = [
          bondPortalPoint(portal, 0, -halfClearWidth),
          bondPortalPoint(portal, 0, halfClearWidth),
          bondPortalPoint(portal, portal.depth, halfClearWidth),
          bondPortalPoint(portal, portal.depth, -halfClearWidth),
        ];
        const [surfaceCx, surfaceCz] = polygonCentroid(ensureCCW(surfacePoints));
        let surfaceRadius = 0;
        for (const point of surfacePoints) surfaceRadius = Math.max(surfaceRadius, Math.hypot(point[0] - surfaceCx, point[1] - surfaceCz));
        insertSurface({
          id: `${building.id}:portal-passage-floor`,
          points: surfacePoints,
          cx: surfaceCx,
          cz: surfaceCz,
          radius: surfaceRadius,
          heightAt: (x, z) => terrain.sampleHeight(x, z) + 0.035,
        });
        const jambHalfWidth = 0.28;
        const jambLateral = portal.clearWidth / 2 + jambHalfWidth;
        for (const side of [-1, 1] as const) {
          const a = bondPortalPoint(portal, -0.12, side * jambLateral);
          const b = bondPortalPoint(portal, portal.depth + 0.12, side * jambLateral);
          const bottomY = Math.min(terrain.sampleHeight(a[0], a[1]), terrain.sampleHeight(b[0], b[1])) - 0.24;
          insertSeg({
            id: `${building.id}:portal-jamb-${side < 0 ? "west" : "east"}`,
            ax: a[0],
            az: a[1],
            bx: b[0],
            bz: b[1],
            halfWidth: jambHalfWidth,
            height: portalAperture.soffitY,
            bottomY,
          });
        }
      }
    }
    insertPoly({
      id: building.id,
      points,
      holes,
      cx,
      cz,
      radius,
      height: pad.base + resolveBuildingHeight(building),
      bottomY: pad.base - pad.skirtDepth,
      ...(portalAperture ? { portalAperture } : {}),
    });
  }

  if (world.landmarks.some((landmark) => landmark.id === "beta-bridge")) {
    const layout = createBetaBridgeLayout(terrain);
    for (const volume of createBetaBridgeCollisionVolumes(layout)) {
      const points = ensureCCW(volume.points);
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) {
        radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      }
      insertPoly({
        id: volume.id,
        points,
        holes: [],
        cx,
        cz,
        radius,
        height: volume.topY,
        bottomY: volume.bottomY,
        passUnder: volume.passUnder,
      });
    }
  }


  // Pavilion collision uses the same clean rectangular residence core as the
  // rendered landmark. OSM footprints often include attached ranges/dependencies;
  // using them verbatim both blocks the covered walks and misrepresents the
  // visible pavilion edges. Missing dual-tagged source masses (notably Pavilion
  // III in the current build) still receive collision from their authored spec.
  if (axis) {
    for (const spec of specs) {
      const dimensions = pavilionVisualDimensions(spec);
      const faceX = -spec.side * axis.dz;
      const faceZ = spec.side * axis.dx;
      const yaw = Math.atan2(faceX, faceZ);
      const base = spec.building
        ? measureTerrainPad(terrain, spec.building.footprint).base
        : terrain.sampleHeight(spec.cx, spec.cz);
      insertSimplePoly(
        `${spec.id}:rendered-core`,
        boxRing(pavilionVisualAnchor(spec, axis).cx, pavilionVisualAnchor(spec, axis).cz, dimensions.width, dimensions.depth, yaw),
        base + dimensions.height,
        base - 1.2,
      );
    }
  }

  if (section) {
    // Rotunda podium, fifteen shallow marble stair treads, portico columns and
    // terrace rail. The circular platform is walkable; the rail is the vertical
    // edge control except at the broad south stair throat.
    const rotunda = section.rotunda;
    insertSimplePoly(
      "rotunda:raised-terrace",
      regularRing(section.axis.ox, section.axis.oz, 12.9, 32),
      rotunda.platformElevation,
      rotunda.bottomElevation - 0.8,
    );
    insertSimplePoly(
      "rotunda:portico-landing",
      axisBoxRing(section.axis, 12.8, 0, 17.1, 6.4),
      rotunda.platformElevation,
      rotunda.bottomElevation - 0.8,
    );
    for (const side of [-1, 1] as const) {
      insertSimplePoly(
        `rotunda:south-wing-${side < 0 ? "west" : "east"}`,
        axisBoxRing(
          section.axis,
          ROTUNDA_WINGS.centerT,
          -side * ROTUNDA_WINGS.centerX,
          ROTUNDA_WINGS.width,
          ROTUNDA_WINGS.depth,
        ),
        rotunda.platformElevation,
        rotunda.bottomElevation - 1.0,
      );
    }
    for (let i = 0; i < rotunda.stepCount; i += 1) {
      const t = rotunda.stairStartT + (i + 0.5) * rotunda.treadDepth;
      insertSimplePoly(
        `rotunda:south-step-${i + 1}`,
        axisBoxRing(section.axis, t, 0, rotunda.stepWidth, rotunda.treadDepth + 0.02),
        rotunda.platformElevation - i * rotunda.riserHeight,
        rotunda.bottomElevation - 0.8,
      );
    }
    const columnXs = [-6.55, -3.93, -1.31, 1.31, 3.93, 6.55];
    for (const x of columnXs) {
      const point = axisBoxRing(section.axis, 13.55, -x, 0.86, 0.86);
      insertSimplePoly(`rotunda:portico-column-${x}`, point, rotunda.platformElevation + 8.35, rotunda.platformElevation - 0.1);
    }
    for (const x of [-6.55, 6.55]) {
      const point = axisBoxRing(section.axis, 11.0, -x, 0.8, 0.8);
      insertSimplePoly(`rotunda:return-column-${x}`, point, rotunda.platformElevation + 8.35, rotunda.platformElevation - 0.1);
    }
    const railSegments = 48;
    for (let i = 0; i < railSegments; i += 1) {
      const a0 = (i / railSegments) * Math.PI * 2;
      const a1 = ((i + 1) / railSegments) * Math.PI * 2;
      const mid = (a0 + a1) / 2;
      const wrapped = Math.atan2(Math.sin(mid), Math.cos(mid));
      if (Math.abs(wrapped) < 0.72 || Math.abs(Math.abs(wrapped) - Math.PI / 2) < 0.28) continue;
      const radius = 12.78;
      const pointAt = (angle: number) => {
        const t = Math.cos(angle) * radius;
        const l = -Math.sin(angle) * radius;
        return axisPoint(section.axis, t, l);
      };
      const a = pointAt(a0);
      const b = pointAt(a1);
      insertSeg({
        id: `rotunda:terrace-rail-${i}`,
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        halfWidth: 0.1,
        height: rotunda.platformElevation + 0.78,
        bottomY: rotunda.bottomElevation - 0.4,
      });
    }

    // Terrace retaining edges are one-sided physical controls: a player on the
    // upper panel can step down, while the exposed lower face cannot be walked
    // through. Gaps are the measured longitudinal footways/stair crossings.
    for (const edge of section.terraceEdges) {
      const intervals: Array<[number, number]> = [];
      let cursor = edge.minL;
      for (const gap of edge.gaps) {
        const end = gap.centerL - gap.halfWidth;
        if (end - cursor > 0.6) intervals.push([cursor, end]);
        cursor = Math.max(cursor, gap.centerL + gap.halfWidth);
      }
      if (edge.maxL - cursor > 0.6) intervals.push([cursor, edge.maxL]);
      for (const [l0, l1] of intervals) {
        const count = Math.max(1, Math.ceil((l1 - l0) / 6));
        for (let index = 0; index < count; index += 1) {
          const aL = l0 + ((l1 - l0) * index) / count;
          const bL = l0 + ((l1 - l0) * (index + 1)) / count;
          const a = axisPoint(section.axis, edge.t, aL);
          const b = axisPoint(section.axis, edge.t, bL);
          const elevations = terraceSegmentElevations(section, edge, aL, bL, terrain);
          insertSeg({
            id: `${edge.id}#${index}`,
            ax: a[0],
            az: a[1],
            bx: b[0],
            bz: b[1],
            halfWidth: 0.27,
            height: elevations.crown,
            bottomY: elevations.bottom,
          });
        }
      }
      for (const gap of edge.gaps) {
        const elevations = terraceSegmentElevations(section, edge, gap.centerL - gap.halfWidth, gap.centerL + gap.halfWidth, terrain);
        for (let step = 0; step < 5; step += 1) {
          const t = edge.t - 1.55 + step * 0.72;
          const top = elevations.upper - ((step + 1) * elevations.drop) / 5;
          insertSimplePoly(
            `${edge.id}:gap-step-${step + 1}`,
            axisBoxRing(section.axis, t, gap.centerL, gap.halfWidth * 2 - 0.2, 0.62),
            top,
            elevations.lower - 0.14,
          );
        }
      }
    }

    // Round colonnade columns are real obstacles at the lawn edge of the walk.
    // Render and collision share the same section-model positions.
    for (const side of [-1, 1] as const) {
      const positions = colonnadeColumnPositions(section, side);
      for (let i = 0; i < positions.length; i += 1) {
        const position = positions[i]!;
        const ring = axisBoxRing(section.axis, position.t, position.l, 0.46, 0.46);
        const base = terrain.sampleHeight(position.x, position.z);
        insertSimplePoly(`colonnade-${side}:column-${i}`, ring, base + 3.0, base - 0.2);
      }
    }

    // The covered brick strip is one continuous collision owner rather than a
    // visual-only ribbon. Canonical measured-stair cells and authored terrace
    // throat rectangles cut exactly the same holes as the rendered slab; outside
    // those rectangles collision evaluates the same terrain+105 mm datum.
    const terraceStairOwnershipPolygons = colonnadeTerraceStairRectangles(section).map((rectangle) => axisBoxRing(
      section.axis,
      (rectangle.minT + rectangle.maxT) / 2,
      (rectangle.minL + rectangle.maxL) / 2,
      rectangle.maxL - rectangle.minL,
      rectangle.maxT - rectangle.minT,
    ));
    for (const side of [-1, 1] as const) {
      const model = section.colonnadeStrips[side];
      if (!model) continue;
      const points = colonnadeStripCollisionOutline(section, model);
      if (points.length < 3) continue;
      let minX = Infinity;
      let minZ = Infinity;
      let maxX = -Infinity;
      let maxZ = -Infinity;
      for (const point of points) {
        minX = Math.min(minX, point[0]);
        minZ = Math.min(minZ, point[1]);
        maxX = Math.max(maxX, point[0]);
        maxZ = Math.max(maxZ, point[1]);
      }
      const stairOwnershipPolygons = measuredStairRuns.flatMap((stairRun) => [
        ...stairRun.supportCells.map((cell) => cell.points),
        ...stairRun.rampPieces.map((piece) => piece.points),
      ]).filter((polygon) => {
        let polyMinX = Infinity;
        let polyMinZ = Infinity;
        let polyMaxX = -Infinity;
        let polyMaxZ = -Infinity;
        for (const point of polygon) {
          polyMinX = Math.min(polyMinX, point[0]);
          polyMinZ = Math.min(polyMinZ, point[1]);
          polyMaxX = Math.max(polyMaxX, point[0]);
          polyMaxZ = Math.max(polyMaxZ, point[1]);
        }
        return polyMaxX >= minX - 0.2 && polyMinX <= maxX + 0.2 && polyMaxZ >= minZ - 0.2 && polyMinZ <= maxZ + 0.2;
      });
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      insertSurface({
        id: `lawn-colonnade-${side}:covered-brick`,
        points,
        cx,
        cz,
        radius,
        heightAt: (x, z) => {
          for (const polygon of stairOwnershipPolygons) {
            if (pointInPolygon(x, z, polygon)) return Number.NaN;
          }
          for (const polygon of terraceStairOwnershipPolygons) {
            if (pointInPolygon(x, z, polygon)) return Number.NaN;
          }
          return colonnadeBrickSupportHeight(section, terrain, x, z) ?? Number.NaN;
        },
      });
    }
  }

  for (const line of world.lines) {
    if (line.kind !== "wall" && line.kind !== "barrier") continue;
    if (line.width <= 0) continue;
    const halfWidth = line.width / 2;
    const wallHeight = line.kind === "wall" ? (isOHillRetainingLine(line.id) ? OHILL_RETAINING_WALL_HEIGHT : WALL_HEIGHT) : BARRIER_HEIGHT;
    const collisionPoints = terrain.hasTerrain ? densifyPoints(line.points, TERRAIN_COLLISION_STEP, terrain) : line.points;
    for (let i = 0; i < collisionPoints.length - 1; i += 1) {
      const a = collisionPoints[i]!;
      const b = collisionPoints[i + 1]!;
      const groundA = terrain.sampleHeight(a[0], a[1]);
      const groundB = terrain.sampleHeight(b[0], b[1]);
      const ground = (groundA + groundB) / 2;
      insertSeg({
        id: `${line.id}#${i}`,
        ax: a[0],
        az: a[1],
        bx: b[0],
        bz: b[1],
        halfWidth,
        height: ground + wallHeight,
        bottomY: Math.min(groundA, groundB),
      });
    }
  }

  for (const point of world.points) {
    const x = point.position[0];
    const z = point.position[1];
    const ground = terrain.sampleHeight(x, z);
    if (point.kind === "bench") {
      const yaw = groundObjectYaw(point, world.lines);
      insertSimplePoly(`ground-object:${point.id}`, boxRing(x, z, 1.8, 0.62, yaw), ground + 0.82, ground - 0.08);
    } else if (point.kind === "bicycle-rack") {
      const yaw = groundObjectYaw(point, world.lines);
      for (const [index, offset] of bicycleRackHoopOffsets(point).entries()) {
        const hoopX = x + Math.cos(yaw) * offset;
        const hoopZ = z - Math.sin(yaw) * offset;
        insertSimplePoly(`ground-object:${point.id}:hoop-${index + 1}`, boxRing(hoopX, hoopZ, 0.14, 0.76, yaw), ground + 0.78, ground - 0.05);
      }
    } else if (point.kind === "bollard") {
      insertSimplePoly(`ground-object:${point.id}`, regularRing(x, z, 0.14, 8), ground + 0.9, ground - 0.05);
    } else if (point.kind === "waste-bin") {
      insertSimplePoly(`ground-object:${point.id}`, regularRing(x, z, 0.3, 12), ground + 0.9, ground - 0.05);
    } else if (point.kind === "drinking-water") {
      const yaw = groundObjectYaw(point, world.lines);
      insertSimplePoly(`ground-object:${point.id}`, boxRing(x, z, 0.38, 0.38, yaw), ground + 0.95, ground - 0.05);
    }
  }

  for (const stairRun of measuredStairRuns) {
    // Collision consumes the same canonical horizontal support cells that the
    // visible measured-stair emitter consumes. Risers are vertical construction
    // and deliberately do not become separate walking surfaces.
    for (const cell of stairRun.supportCells) {
      const canonicalPoints = ensureCCW(cell.points);
      // Keep the exact canonical plan shape. Even a tiny radial skin is not
      // harmless at endpoints/shared riser planes: it creates positive overlap
      // outside the owning cell and can make the lower tread claim the exact
      // exterior endpoint contact boundary.
      const points = canonicalPoints;
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      insertSurface({
        id: `${stairRun.lineId}:${cell.kind}-${cell.index + 1}`,
        points,
        cx,
        cz,
        radius,
        heightAt: () => cell.topY,
      });
    }
    for (const piece of stairRun.rampPieces) {
      const points = ensureCCW(piece.points);
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      insertSurface({
        id: `${stairRun.lineId}:ramp-${piece.centerX.toFixed(1)}-${piece.centerZ.toFixed(1)}`,
        points,
        cx,
        cz,
        radius,
        heightAt: (x, z) => sampleMeasuredStairRampHeight(piece, x, z),
      });
    }

    // The three measured Commerce stair rail families are thin vertical edge
    // controls, not widened stair skins. Reuse the exact shared centerline,
    // side-profile stations, cap height arithmetic, lateral mount offset, rail
    // width, and rail height consumed by the visual emitter. Collision segments
    // therefore begin/end at the same plan stations as the rendered top bars;
    // their vertical interval conservatively spans each sloped segment because
    // this system's segment colliders have constant elevation extents.
    if ((COMMERCE_MEASURED_STAIR_RAIL_IDS as readonly string[]).includes(stairRun.lineId)) {
      const centerline = createCommerceStairCenterline(stairRun.centerline);
      if (centerline) {
        for (const side of [-1, 1] as const) {
          const nodes = createCommerceRailNodes(stairRun, centerline, side);
          for (let index = 0; index < nodes.length - 1; index += 1) {
            const a = nodes[index]!;
            const b = nodes[index + 1]!;
            insertSeg({
              id: `commerce-rail:${stairRun.lineId}:${side < 0 ? "negative" : "positive"}:${index}`,
              ax: a.x,
              az: a.z,
              bx: b.x,
              bz: b.z,
              halfWidth: COMMERCE_RAIL_TOP_WIDTH_METERS / 2,
              height: Math.max(a.capY, b.capY) + COMMERCE_RAIL_HEIGHT_METERS,
              bottomY: Math.min(a.capY, b.capY) + COMMERCE_RAIL_MOUNT_CLEARANCE_METERS,
            });
          }
        }
      }
    }
  }

  // Cobb's front entrance stair is authored mineral construction rather than
  // an OSM measured stair run. Consume the exact terrain-ownership pocket and
  // mirror only the walking-plane arithmetic committed in the Commerce visual
  // emitter; no riser walls, widened skin, or generalized Commerce stair owner.
  const cobbFrame = cobbStairFrame();
  if (cobbFrame && world.buildings.some((building) => building.id === COBB_BUILDING_ID)) {
    const [gradeX, gradeZ] = cobbStairPoint(cobbFrame, 0, 0.65);
    const upperY = terrain.sampleHeight(gradeX, gradeZ) + 0.42;
    const [outerX, outerZ] = cobbStairPoint(cobbFrame, 0, COBB_STAIR_DEPTH + 0.05);
    const lowerY = terrain.sampleHeight(outerX, outerZ);
    const rise = Math.max(0.24, upperY - lowerY);
    const stepCount = Math.max(3, Math.ceil(rise / 0.18));
    const landingCount = stepCount > 8 ? Math.floor((stepCount - 1) / 6) : 0;
    const outerLandingDepth = Math.min(0.36, Math.max(0.18, COBB_STAIR_DEPTH * 0.12));
    const treadDepth = (COBB_STAIR_DEPTH - outerLandingDepth - landingCount * 0.5) / stepCount;
    const outerLandingTop = lowerY + 0.018;
    const treads: Array<{ start: number; end: number; topY: number }> = [];
    let cursor = 0;
    for (let step = 0; step < stepCount; step += 1) {
      const landing = landingCount > 0 && (step + 1) % 6 === 0 && step < stepCount - 1;
      const runDepth = treadDepth + (landing ? 0.5 : 0);
      const progress = 1 - (step + 0.5) / stepCount;
      treads.push({
        start: cursor,
        end: cursor + runDepth,
        topY: lowerY + rise * progress + 0.035,
      });
      cursor += runDepth;
    }

    const points = COBB_STAIR_TERRAIN_OWNERSHIP_POLYGON;
    const [cx, cz] = polygonCentroid(points);
    let radius = 0;
    for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
    insertSurface({
      id: "commerce-cobb-authored-entrance-stair",
      points,
      cx,
      cz,
      radius,
      heightAt: (x, z) => {
        const dx = x - cobbFrame.originX;
        const dz = z - cobbFrame.originZ;
        const lateral = dx * cobbFrame.lateralX + dz * cobbFrame.lateralZ;
        const outward = dx * cobbFrame.outwardX + dz * cobbFrame.outwardZ;
        if (Math.abs(lateral) > COBB_STAIR_WIDTH / 2 + 1e-9 || outward < -1e-9 || outward > COBB_STAIR_DEPTH + 1e-9) {
          return Number.NaN;
        }
        for (const tread of treads) {
          if (outward <= tread.end + 1e-9) return tread.topY;
        }
        return outerLandingTop;
      },
    });
  }

  // Commerce mineral terrace court: register the exact finished walking
  // plate/ramp polygons from the shared deterministic terrace model as
  // collision surfaces. Plate heights are the same planar datum consumed by
  // the visual emitter, so collision and visual walking construction agree
  // exactly by construction. The authored Cobb entrance stair pocket south of
  // the walk does not overlap this coverage; where any future overlap exists
  // the exposed-surface highest-height rule keeps exact authored stair support
  // effective because these level plates sit below its tread tops only inside
  // the pocket's own ownership.
  if (world.buildings.some((building) => building.id === COBB_BUILDING_ID)) {
    const terraceModel = createCommerceTerraceModel(world, (x, z) => (world.terrain ? sampleRawTerrainHeight(world.terrain, x, z) : 0));
    for (const plate of terraceModel.plates) {
      for (const piece of plate.pieces) {
        const points = ensureCCW(piece);
        if (points.length < 3) continue;
        const [cx, cz] = polygonCentroid(points);
        let radius = 0;
        for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
        insertSurface({
          id: `commerce-terrace-plate:${plate.id}:${cx.toFixed(1)}-${cz.toFixed(1)}`,
          points,
          cx,
          cz,
          radius,
          heightAt: () => plate.datum,
        });
      }
    }

    // Raised planter beds and exact planted-margin fragments are planted
    // construction, not ordinary promenade walking surface. Register them as
    // low solid obstacle ownership rather than letting the shrub core behave
    // like flat terrain; walking brick/slab plates remain the separate level
    // surface colliders above and are not overlapped by these exact pieces.
    for (const bed of terraceModel.plantedBeds) {
      insertSimplePoly(
        `commerce-terrace-raised-planter:${bed.id}`,
        [...bed.polygon],
        terraceModel.datum + 0.52,
        terraceModel.datum - 0.04,
      );
    }
    for (const margin of terraceModel.plantedMargins) {
      for (const [index, piece] of margin.pieces.entries()) {
        let bottom = Infinity;
        let top = -Infinity;
        for (const [x, z] of piece) {
          const ground = terrain.sampleHeight(x, z);
          bottom = Math.min(bottom, ground);
          top = Math.max(top, ground);
        }
        if (!Number.isFinite(bottom) || !Number.isFinite(top)) continue;
        insertSimplePoly(
          `commerce-terrace-planted-margin:${margin.id}:${index + 1}`,
          [...piece],
          top + 0.48,
          bottom - 0.18,
        );
      }
    }
  }

  for (const crossing of collectStructuredCrossings(world, terrain).crossings) {
    if (crossing.kind === "culvert") continue;
    for (const [index, piece] of crossing.pieces.entries()) {
      const points = ensureCCW(piece.points);
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      insertSurface({
        id: `${crossing.lineId}:${crossing.kind}-${index + 1}`,
        points,
        cx,
        cz,
        radius,
        buriedBelowTerrain: crossing.kind === "underpass",
        heightAt: (x, z) => sampleStructuredCrossingPieceHeight(piece, x, z),
      });
    }
  }

  for (const slice of collectCirculationCrossSections(world)) {
    for (const patch of circulationSurfacePatches(slice)) {
      const points = ensureCCW(patch.points);
      const [cx, cz] = polygonCentroid(points);
      let radius = 0;
      for (const point of points) radius = Math.max(radius, Math.hypot(point[0] - cx, point[1] - cz));
      insertSurface({
        id: patch.id,
        points,
        cx,
        cz,
        radius,
        heightAt: (x, z) => {
          const terrainHeight = terrain.sampleHeight(x, z);
          return terrainHeight + (circulationSurfaceHeightOffset(slice, x, z) ?? 0);
        },
      });
    }
    for (const [runIndex, run] of circulationCurbCollisionRuns(slice).entries()) {
      for (let index = 0; index < run.points.length - 1; index += 1) {
        const a = run.points[index]!;
        const b = run.points[index + 1]!;
        const groundA = terrain.sampleHeight(a.x, a.z);
        const groundB = terrain.sampleHeight(b.x, b.z);
        insertSeg({
          id: `${slice.activationId}:${run.side}-curb-${runIndex}-${index}`,
          ax: a.x,
          az: a.z,
          bx: b.x,
          bz: b.z,
          halfWidth: Math.max(a.halfWidth, b.halfWidth),
          height: (groundA + a.topOffset + groundB + b.topOffset) / 2,
          bottomY: Math.min(groundA + a.bottomOffset, groundB + b.bottomOffset),
        });
      }
    }
  }

  // NCSEAT1: the seat-height curved soapstone bench wall along the New Cabell
  // court edge is a lateral obstruction. Consume the exact shared deterministic
  // owner chain consumed by the landmark emitter — same fractions, lateral
  // offset, and width — so collision agrees with the visible stone arrises by
  // construction. At 0.455 m above the adjacent walking surface the crown is
  // far above the 0.14 m surface-clearance step-over band, so the segments
  // block lateral capsule entry while the center walkway stays free.
  if (world.landmarks.some((landmark) => landmark.id === "new-cabell-hall")) {
    for (const run of newCabellCourtEdgeCollisionRuns(terrain)) {
      insertSeg({
        id: run.id,
        ax: run.ax,
        az: run.az,
        bx: run.bx,
        bz: run.bz,
        halfWidth: run.halfWidth,
        height: run.topY,
        bottomY: run.bottomY,
      });
    }
  }

  const scratchIds = new Set<string>();
  let boundaryD2 = Infinity;
  let boundaryNx = 0;
  let boundaryNz = 0;
  let boundaryCloseX = 0;
  let boundaryCloseZ = 0;

  const scanBoundary = (ring: readonly Vec2[], hole: boolean, x: number, z: number): void => {
    for (let i = 0; i < ring.length; i += 1) {
      const a = ring[i]!;
      const b = ring[(i + 1) % ring.length]!;
      const ex = b[0] - a[0];
      const ez = b[1] - a[1];
      const len = Math.hypot(ex, ez);
      if (len < 1e-6) continue;
      const close = closestPointOnSegment(x, z, a[0], a[1], b[0], b[1]);
      if (close.d2 < boundaryD2) {
        const outwardX = ez / len;
        const outwardZ = -ex / len;
        boundaryD2 = close.d2;
        boundaryCloseX = close.x;
        boundaryCloseZ = close.z;
        boundaryNx = hole ? -outwardX : outwardX;
        boundaryNz = hole ? -outwardZ : outwardZ;
      }
    }
  };

  const gather = (x: number, z: number, radius: number, cb: (cell: Cell) => void): void => {
    const minCX = Math.floor((x - radius) / cellSize);
    const maxCX = Math.floor((x + radius) / cellSize);
    const minCZ = Math.floor((z - radius) / cellSize);
    const maxCZ = Math.floor((z + radius) / cellSize);
    for (let cx = minCX; cx <= maxCX; cx += 1) {
      for (let cz = minCZ; cz <= maxCZ; cz += 1) {
        const cell = cells.get(`${cx},${cz}`);
        if (cell) cb(cell);
      }
    }
  };

  const polyCircleHit = (poly: PolyCollider, x: number, z: number, radius: number): CollisionHit | null => {
    if (Math.hypot(x - poly.cx, z - poly.cz) > radius + poly.radius + 1) return null;
    const insideOuter = pointInPolygon(x, z, poly.points);
    let insideHole = false;
    for (const hole of poly.holes) {
      if (pointInPolygon(x, z, hole)) {
        insideHole = true;
        break;
      }
    }
    const inSolid = insideOuter && !insideHole;
    boundaryD2 = Infinity;
    boundaryNx = 0;
    boundaryNz = 0;
    scanBoundary(poly.points, false, x, z);
    for (const hole of poly.holes) {
      scanBoundary(hole, true, x, z);
    }
    if (boundaryD2 === Infinity) return null;
    const dist = Math.sqrt(boundaryD2);
    let nx = boundaryNx;
    let nz = boundaryNz;
    if (!inSolid) {
      const dx = x - boundaryCloseX;
      const dz = z - boundaryCloseZ;
      const dl = Math.hypot(dx, dz);
      if (dl > 1e-4) {
        nx = dx / dl;
        nz = dz / dl;
      }
    }
    if (inSolid) return { x, z, normalX: nx, normalZ: nz, depth: radius + dist, id: poly.id };
    if (dist < radius) return { x, z, normalX: nx, normalZ: nz, depth: radius - dist, id: poly.id };
    return null;
  };

  const segCircleHit = (seg: SegCollider, x: number, z: number, radius: number): CollisionHit | null => {
    const close = closestPointOnSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
    const reach = radius + seg.halfWidth;
    if (close.d2 >= reach * reach) return null;
    const dist = Math.sqrt(close.d2);
    let nx: number;
    let nz: number;
    if (dist > 1e-4) {
      nx = (x - close.x) / dist;
      nz = (z - close.z) / dist;
    } else {
      const ex = seg.bx - seg.ax;
      const ez = seg.bz - seg.az;
      const len = Math.hypot(ex, ez) || 1;
      nx = ez / len;
      nz = -ex / len;
    }
    return { x, z, normalX: nx, normalZ: nz, depth: reach - dist, id: seg.id };
  };

  const overlapsVertical = (bottomA: number, topA: number, bottomB: number, topB: number): boolean =>
    bottomA < topB && topA > bottomB;

  const insidePortalAperture = (aperture: PortalCollisionAperture, x: number, z: number): boolean => {
    const dx = x - aperture.originX;
    const dz = z - aperture.originZ;
    const depth = dx * aperture.dirX + dz * aperture.dirZ;
    const lateral = dx * aperture.widthDirX + dz * aperture.widthDirZ;
    return depth >= -0.72 && depth <= aperture.depth + 0.16 && Math.abs(lateral) <= aperture.halfClearWidth;
  };

  const portalPassageSuppressesHit = (
    poly: PolyCollider,
    x: number,
    z: number,
    bottomY: number,
    topY: number,
  ): boolean => {
    const aperture = poly.portalAperture;
    if (!aperture) return false;
    return topY <= aperture.soffitY + 0.03 && bottomY < aperture.soffitY && insidePortalAperture(aperture, x, z);
  };

  options.constructionObserver?.end?.("collision.build");
  return {
    colliderCount,

    resolveCircle(x: number, z: number, radius: number, feetY = 0): CollisionHit[] {
      const instrumented = perfAttribution.enabled;
      if (instrumented) {
        perfAttribution.count("collisionResolveCircleCalls");
        perfAttribution.beginPhase("collision-query");
      }
      try {
        const hits: CollisionHit[] = [];
        scratchIds.clear();
        gather(x, z, radius, (cell) => {
          for (const poly of cell.polys) {
            if (instrumented) perfAttribution.count("collisionCandidateIterations");
            if (poly.passUnder && feetY + PASS_UNDER_BODY_HEIGHT < poly.bottomY) continue;
            if (feetY + SURFACE_CLEARANCE >= poly.height) continue;
            if (scratchIds.has(poly.id)) continue;
            scratchIds.add(poly.id);
            const hit = polyCircleHit(poly, x, z, radius);
            if (hit && !portalPassageSuppressesHit(poly, x, z, feetY, feetY + PASS_UNDER_BODY_HEIGHT)) hits.push(hit);
          }
          for (const seg of cell.segs) {
            if (instrumented) perfAttribution.count("collisionCandidateIterations");
            if (feetY + SURFACE_CLEARANCE >= seg.height) continue;
            if (scratchIds.has(seg.id)) continue;
            scratchIds.add(seg.id);
            const hit = segCircleHit(seg, x, z, radius);
            if (hit) hits.push(hit);
          }
        });
        if (instrumented) perfAttribution.count("collisionHits", hits.length);
        return hits;
      } finally {
        if (instrumented) perfAttribution.endPhase("collision-query");
      }
    },

    resolveCapsule(x: number, z: number, radius: number, bottomY: number, topY: number): CollisionHit[] {
      const instrumented = perfAttribution.enabled;
      if (instrumented) {
        perfAttribution.count("collisionResolveCapsuleCalls");
        perfAttribution.beginPhase("collision-query");
      }
      try {
        const hits: CollisionHit[] = [];
        scratchIds.clear();
        gather(x, z, radius, (cell) => {
          for (const poly of cell.polys) {
            if (instrumented) perfAttribution.count("collisionCandidateIterations");
            if (!overlapsVertical(bottomY, topY, poly.bottomY, poly.height)) continue;
            if (scratchIds.has(poly.id)) continue;
            scratchIds.add(poly.id);
            const hit = polyCircleHit(poly, x, z, radius);
            if (hit && !portalPassageSuppressesHit(poly, x, z, bottomY, topY)) hits.push(hit);
          }
          for (const seg of cell.segs) {
            if (instrumented) perfAttribution.count("collisionCandidateIterations");
            if (!overlapsVertical(bottomY, topY, seg.bottomY, seg.height)) continue;
            if (scratchIds.has(seg.id)) continue;
            scratchIds.add(seg.id);
            const hit = segCircleHit(seg, x, z, radius);
            if (hit) hits.push(hit);
          }
        });
        if (instrumented) perfAttribution.count("collisionHits", hits.length);
        return hits;
      } finally {
        if (instrumented) perfAttribution.endPhase("collision-query");
      }
    },

    raycastDown(x: number, z: number, fromY: number): number | null {
      const instrumented = perfAttribution.enabled;
      if (instrumented) {
        perfAttribution.count("collisionRaycastDownCalls");
        perfAttribution.count("terrainHeightSampleQueries");
        perfAttribution.beginPhase("collision-query");
      }
      try {
      const terrainHeight = terrain.sampleHeight(x, z);
      let ground = terrainHeight;
      let solidGround: number | null = null;
      let exposedSurfaceGround: number | null = null;
      let buriedSurfaceGround: number | null = null;
      gather(x, z, 0, (cell) => {
        for (const poly of cell.polys) {
          if (instrumented) perfAttribution.count("collisionCandidateIterations");
          if (!pointInPolygon(x, z, poly.points)) continue;
          let insideHole = false;
          for (const hole of poly.holes) {
            if (pointInPolygon(x, z, hole)) {
              insideHole = true;
              break;
            }
          }
          if (!insideHole && poly.height <= fromY + 0.6 && poly.height > ground) {
            ground = poly.height;
            solidGround = poly.height;
          }
        }
        for (const seg of cell.segs) {
          if (instrumented) perfAttribution.count("collisionCandidateIterations");
          const close = closestPointOnSegment(x, z, seg.ax, seg.az, seg.bx, seg.bz);
          if (close.d2 <= seg.halfWidth * seg.halfWidth && seg.height <= fromY + 0.6 && seg.height > ground) {
            ground = seg.height;
            solidGround = seg.height;
          }
        }
        for (const surface of cell.surfaces) {
          if (instrumented) perfAttribution.count("collisionCandidateIterations");
          if (Math.hypot(x - surface.cx, z - surface.cz) > surface.radius + 1e-6) continue;
          if (!pointInPolygon(x, z, surface.points)) continue;
          const height = surface.heightAt(x, z);
          if (!Number.isFinite(height) || height > fromY + 0.6) continue;
          if (surface.buriedBelowTerrain) {
            if (buriedSurfaceGround === null || height > buriedSurfaceGround) buriedSurfaceGround = height;
          } else if (exposedSurfaceGround === null || height > exposedSurfaceGround) {
            exposedSurfaceGround = height;
          }
        }
      });
      if (exposedSurfaceGround !== null) return Math.max(exposedSurfaceGround, solidGround ?? -Infinity);
      if (buriedSurfaceGround !== null && terrainHeight > fromY + 0.6) {
        return Math.max(buriedSurfaceGround, solidGround ?? -Infinity);
      }
      return ground;
      } finally {
        if (instrumented) perfAttribution.endPhase("collision-query");
      }
    },

    dispose(): void {
      cells.clear();
    },
  };
}
