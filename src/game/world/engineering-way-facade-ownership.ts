import type { WorldBuilding } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import {
  computeSelectiveDepthWallTriangulation,
  pushSelectiveDepthOpening,
  type FacadeOpeningPlan,
  type PlannedFacadeOpening,
  type SelectiveDepthOpeningMetadata,
} from "./architecture-details";
import { resolveFacade } from "./architecture/profiles";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";
import { pushOrientedBox, pushOrientedVerticalPanel } from "./landmarks/classical";
import { colorRGB, pushTri } from "../render/merge";

type Vec2 = readonly [number, number];

export interface EngineeringWayOwnedEntrance {
  key: string;
  osmNodeId: string;
  x: number;
  z: number;
  edgeIndex: number;
  alongMeters: number;
  widthMeters: number;
  y0Meters: number;
  y1Meters: number;
  depthMeters: number;
  /** Corner/notch ownership for measured OSM entrance nodes that are exact
   * convex building-outline vertices. The entrance remains one logical owner;
   * these leaf widths only describe the two wall fragments meeting at that
   * measured vertex. */
  corner?: {
    secondaryEdgeIndex: number;
    primaryLeafWidthMeters: number;
    secondaryLeafWidthMeters: number;
  };
  evidence: readonly string[];
}

export interface EngineeringWayFacadeOwnershipSpec {
  buildingId: string;
  label: string;
  evidence: readonly string[];
  /** Nested measured building parts whose lower shell/entry/detail emission is
   * subordinate to this facade owner. They retain measured upper massing but
   * never create an independent logical entrance census. */
  ownedClusterPartIds?: readonly string[];
  entrances: readonly EngineeringWayOwnedEntrance[];
}

const TOUR_PDF = "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEng_SelfGuidedTour_Summer2025_WEB.pdf";
const MAP_PDF = "https://engineering.virginia.edu/sites/default/files/_common/offices/Communications/UVAEngineering_Map-Handout_Summer2025_WEB.pdf";

/**
 * Evidence-labelled measured entrance ownership for the Engineering Way
 * corridor. Edge indexes refer to the production simplified building ring
 * consumed by pushBuilding. Along/Y rectangles are explicit deterministic
 * ownership evidence rather than a second procedural entrance census.
 */
export const ENGINEERING_WAY_FACADE_OWNERSHIP: readonly EngineeringWayFacadeOwnershipSpec[] = Object.freeze([
  {
    buildingId: "w44528421",
    label: "Mechanical and Aerospace Engineering measured multi-entry corridor ownership",
    evidence: [TOUR_PDF, MAP_PDF, "https://www.openstreetmap.org/way/44528421", "https://www.openstreetmap.org/way/341569723", "https://www.openstreetmap.org/way/341569725", "https://www.openstreetmap.org/node/2732040430", "https://www.openstreetmap.org/node/3455085316", "https://www.openstreetmap.org/node/3455085317", "https://www.openstreetmap.org/node/3455085318", "https://www.openstreetmap.org/way/338428777", "https://www.openstreetmap.org/way/267801590"],
    ownedClusterPartIds: ["w341569723", "w341569725"],
    entrances: [
      { key: "mae-n3455085317", osmNodeId: "n3455085317", x: -660.1, z: 304.3, edgeIndex: 8, alongMeters: -0.42684, widthMeters: 1.5, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.34, evidence: ["measured-osm-node"] },
      { key: "mae-n3455085318", osmNodeId: "n3455085318", x: -667.1, z: 305.9, edgeIndex: 7, alongMeters: -0.89956, widthMeters: 1.5, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.34, evidence: ["measured-osm-node", "footway-w338428777-terminal"] },
      { key: "mae-n3455085316", osmNodeId: "n3455085316", x: -683.7, z: 364.1, edgeIndex: 0, alongMeters: 1.85803, widthMeters: 1.5, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.34, evidence: ["measured-osm-node"] },
      { key: "mae-n2732040430", osmNodeId: "n2732040430", x: -688.1, z: 357.2, edgeIndex: 3, alongMeters: 0.46858, widthMeters: 1.35, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.34, evidence: ["measured-osm-node", "footway-w267801590-terminal"] },
    ],
  },
  {
    buildingId: "w44528451",
    label: "Wilsdorf Hall measured Chemical courtyard corner entrance ownership",
    evidence: [TOUR_PDF, MAP_PDF, "https://www.openstreetmap.org/way/44528451", "https://www.openstreetmap.org/node/565615781", "https://www.openstreetmap.org/way/338428779"],
    entrances: [
      { key: "wilsdorf-chemical-courtyard-n565615781", osmNodeId: "n565615781", x: -670.6, z: 236.4, edgeIndex: 11, alongMeters: 9.58358, widthMeters: 1.8, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.26, corner: { secondaryEdgeIndex: 12, primaryLeafWidthMeters: 0.9, secondaryLeafWidthMeters: 0.9 }, evidence: ["measured-osm-node", "footway-w338428779-terminal", "exact-convex-corner-vertex"] },
    ],
  },
  {
    buildingId: "w44528542",
    label: "Chemical Engineering measured courtyard corner entrance ownership",
    evidence: [TOUR_PDF, MAP_PDF, "https://www.openstreetmap.org/way/44528542", "https://www.openstreetmap.org/node/565615780", "https://www.openstreetmap.org/way/338428779"],
    entrances: [
      { key: "chemical-n565615780", osmNodeId: "n565615780", x: -664.5, z: 238.9, edgeIndex: 7, alongMeters: 0.71589, widthMeters: 1.8, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.26, corner: { secondaryEdgeIndex: 8, primaryLeafWidthMeters: 0.9, secondaryLeafWidthMeters: 0.9 }, evidence: ["measured-osm-node", "footway-w338428779-terminal", "exact-convex-corner-vertex"] },
    ],
  },
  {
    buildingId: "w44528393",
    label: "Jesser Materials Science measured southwest corridor entrance ownership",
    evidence: [TOUR_PDF, MAP_PDF, "https://www.openstreetmap.org/way/44528393", "https://www.openstreetmap.org/node/3455068427", "https://www.openstreetmap.org/way/338428778", "https://www.openstreetmap.org/way/338429159"],
    entrances: [{ key: "jesser-n3455068427", osmNodeId: "n3455068427", x: -672.6, z: 262, edgeIndex: 13, alongMeters: 7.43858, widthMeters: 1.6, y0Meters: 0.07, y1Meters: 2.29, depthMeters: 0.34, evidence: ["measured-osm-node", "footway-w338428778-terminal"] }],
  },
]);

interface EdgeFrame {
  index: number;
  ax: number;
  az: number;
  bx: number;
  bz: number;
  mx: number;
  mz: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
  length: number;
}

function edgeFrames(ring: readonly Vec2[]): EdgeFrame[] {
  const frames: EdgeFrame[] = [];
  for (let index = 0; index < ring.length; index += 1) {
    const a = ring[index]!;
    const b = ring[(index + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length < 1e-5) continue;
    const ux = dx / length;
    const uz = dz / length;
    frames.push({ index, ax: a[0], az: a[1], bx: b[0], bz: b[1], mx: (a[0] + b[0]) / 2, mz: (a[1] + b[1]) / 2, ux, uz, nx: uz, nz: -ux, length });
  }
  return frames;
}

/**
 * Creates an ownership-only facade census for manually classified contemporary
 * fabric that still uses the pre-ownership bounded detail path. Every cell is
 * shader backing: it records the already-visible procedural rhythm so wall
 * encoding keeps that rhythm unchanged, while measured entrances may still own
 * real wall holes and reject the inferred entrance census. No applied window
 * geometry is invented here.
 */
function legacyBackedOwnershipPlan(building: WorldBuilding, ring: readonly Vec2[], height: number): FacadeOpeningPlan | null {
  if (!building.architecture) return null;
  const facade = resolveFacade(building);
  if (facade.confidence === "fallback" || facade.opening !== "punched") return null;
  const floorPitch = facade.floorPitch;
  const bayPitch = facade.bayPitch;
  const openingWidth = facade.windowWidth;
  const openingHeight = facade.windowHeight;
  const floors = Math.max(1, Math.min(8, building.levels ?? Math.round((height - 0.8) / floorPitch)));
  const ownershipWidth = Math.min(openingWidth + 0.24, bayPitch - 0.025);
  const ownershipHeight = Math.min(openingHeight + 0.24, floorPitch - 0.025);
  const edges = edgeFrames(ring).map((edge) => {
    const openings: PlannedFacadeOpening[] = [];
    const half = edge.length / 2;
    const xReach = openingWidth / 2 + 0.1;
    const firstBay = Math.ceil((-half - xReach) / bayPitch);
    const lastBay = Math.floor((half + xReach) / bayPitch);
    for (let bay = firstBay; bay <= lastBay; bay += 1) {
      const along = bay * bayPitch;
      for (let floor = 0; floor < floors; floor += 1) {
        const centerY = 1.76 + floor * floorPitch;
        if (centerY - openingHeight / 2 < 0.72 || centerY + openingHeight / 2 > height - 0.08) continue;
        const key = `${building.id}:legacy-shader:e${edge.index}:f${floor}:b${bay}`;
        openings.push({
          key,
          edgeIndex: edge.index,
          bay,
          floor,
          alongMeters: Number(along.toFixed(5)),
          centerYMeters: Number(centerY.toFixed(5)),
          widthMeters: openingWidth,
          heightMeters: openingHeight,
          ownershipWidthMeters: Number(ownershipWidth.toFixed(5)),
          ownershipHeightMeters: Number(ownershipHeight.toFixed(5)),
          representation: "shader-backing",
          glassSeed: 0.5,
          casingKind: "punched",
        });
      }
    }
    // Exterior walls historically used zero shader phase when this fabric had
    // no logical opening plan. Keep that exact phase rather than re-phasing a
    // manually classified contemporary rhythm to a classical punched census.
    return { edgeIndex: edge.index, edgeLength: edge.length, xPhase: 0, openings };
  });
  return {
    contractVersion: "facade-opening-ownership-v1",
    buildingId: building.id,
    floorPitch,
    bayPitch,
    openingWidth,
    openingHeight,
    xPhaseByEdge: ring.map(() => 0),
    edges,
    selectiveDepth: null,
    legacyDetailPreserved: true,
  };
}

function rectanglesOverlap(aAlong: number, aWidth: number, aY0: number, aY1: number, bAlong: number, bWidth: number, bY0: number, bY1: number, padding = 0): boolean {
  return Math.abs(aAlong - bAlong) < (aWidth + bWidth) / 2 + padding - 1e-5
    && Math.abs((aY0 + aY1) / 2 - (bY0 + bY1) / 2) < ((aY1 - aY0) + (bY1 - bY0)) / 2 + padding - 1e-5;
}

export function engineeringWayOwnershipSpecFor(buildingId: string): EngineeringWayFacadeOwnershipSpec | undefined {
  return ENGINEERING_WAY_FACADE_OWNERSHIP.find((spec) => spec.buildingId === buildingId);
}

/** Returns the single facade owner for a nested measured building part, if the
 * part is explicitly subordinate to a cluster shell owner. This is ownership
 * lookup only; nested part geometry suppression lives in mae-part-union.ts. */
export function engineeringWayClusterOwnerSpecForPart(buildingId: string): EngineeringWayFacadeOwnershipSpec | undefined {
  return ENGINEERING_WAY_FACADE_OWNERSHIP.find((spec) => spec.ownedClusterPartIds?.includes(buildingId));
}

function measuredEntranceKey(buildingId: string, entrance: EngineeringWayOwnedEntrance): string {
  return `${buildingId}:measured-engineering-way:${entrance.osmNodeId}:entrance`;
}

export function engineeringWayEntrancePlacement(spec: EngineeringWayFacadeOwnershipSpec, entrance: EngineeringWayOwnedEntrance, ring: readonly Vec2[]): { edge: EdgeFrame; along: number; outward: number; anchorDistance: number } {
  const edge = edgeFrames(ring).find((candidate) => candidate.index === entrance.edgeIndex);
  if (!edge) throw new Error(`${spec.buildingId} ownership edge ${entrance.edgeIndex} is absent`);
  // The registry owns the logical along coordinate. Outward is only the tiny
  // production-simplification residual needed to place the exterior reveal
  // plane exactly through the measured node; it is not a second census.
  const along = entrance.alongMeters;
  const px = edge.mx + edge.ux * along;
  const pz = edge.mz + edge.uz * along;
  const outward = (entrance.x - px) * edge.nx + (entrance.z - pz) * edge.nz;
  return { edge, along, outward: Number(outward.toFixed(5)), anchorDistance: Math.hypot(entrance.x - px, entrance.z - pz) };
}

interface OwnershipLeaf {
  edge: EdgeFrame;
  along: number;
  width: number;
}

function projectedAlongMeters(edge: EdgeFrame, x: number, z: number): number {
  return (x - edge.mx) * edge.ux + (z - edge.mz) * edge.uz;
}

function boundaryLeaf(edge: EdgeFrame, anchorAlong: number, width: number): OwnershipLeaf {
  // A corner entrance leaf starts at the measured boundary vertex and extends
  // inward along that wall. The sign is derived from the endpoint half of the
  // edge rather than hard-coding edge winding into each registry row.
  const endpointSign = anchorAlong >= 0 ? 1 : -1;
  return { edge, along: Number((anchorAlong - endpointSign * width / 2).toFixed(5)), width };
}

function ownershipLeaves(spec: EngineeringWayFacadeOwnershipSpec, entrance: EngineeringWayOwnedEntrance, ring: readonly Vec2[], placement: { edge: EdgeFrame; along: number }): OwnershipLeaf[] {
  if (!entrance.corner) return [{ edge: placement.edge, along: placement.along, width: entrance.widthMeters }];
  const secondary = edgeFrames(ring).find((candidate) => candidate.index === entrance.corner!.secondaryEdgeIndex);
  if (!secondary) throw new Error(`${spec.buildingId} ownership corner edge ${entrance.corner.secondaryEdgeIndex} is absent`);
  const secondaryAnchorAlong = projectedAlongMeters(secondary, entrance.x, entrance.z);
  return [
    boundaryLeaf(placement.edge, placement.along, entrance.corner.primaryLeafWidthMeters),
    boundaryLeaf(secondary, secondaryAnchorAlong, entrance.corner.secondaryLeafWidthMeters),
  ];
}

/**
 * Reconciles measured corridor entrances into the MAT7 logical opening plan.
 * Existing punched/deep cells intersecting the measured entrance rectangles are
 * demoted to omitted masonry; the measured entrance itself becomes the single
 * deep-geometric owner consumed by both wall triangulation and detail emission.
 */
export function applyEngineeringWayFacadeOwnership(
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  plan: FacadeOpeningPlan | null,
  terrain?: TerrainSampler,
): FacadeOpeningPlan | null {
  const spec = engineeringWayOwnershipSpecFor(building.id);
  if (!spec) return plan;
  plan ??= legacyBackedOwnershipPlan(building, ring, height);
  if (!plan) return plan;

  const padBase = terrain ? measureTerrainPad(terrain, ring).base : 0;
  const placements = spec.entrances.map((entrance) => {
    const placement = engineeringWayEntrancePlacement(spec, entrance, ring);
    // OSM entrance nodes are on walls whose level pad can sit well above or
    // below local grade on this steep precinct. Ownership rectangles therefore
    // use the measured local threshold elevation relative to the authoritative
    // shell pad rather than inventing a level first floor across the slope.
    const localGroundY = terrain ? terrain.sampleHeight(entrance.x, entrance.z) - padBase : 0;
    const y0 = Number((localGroundY + entrance.y0Meters).toFixed(5));
    const y1 = Number((y0 + (entrance.y1Meters - entrance.y0Meters)).toFixed(5));
    const leaves = ownershipLeaves(spec, entrance, ring, placement);
    return {
      entrance,
      placement,
      leaves,
      y0,
      y1,
      ownershipWidth: Number((entrance.widthMeters + 0.18).toFixed(5)),
      ownershipY0: Number((y0 - 0.07).toFixed(5)),
      ownershipY1: Number((y1 + 0.07).toFixed(5)),
    };
  });
  const ownershipRectangles = placements.flatMap((owned) => owned.leaves.map((leaf) => ({
    edgeIndex: leaf.edge.index,
    along: leaf.along,
    width: Number((leaf.width + 0.18).toFixed(5)),
    y0: owned.ownershipY0,
    y1: owned.ownershipY1,
  })));

  // Remove inferred front-edge entrances and any depth exemplar intersecting a
  // measured corridor entrance. Measured OSM nodes are the sole entry census
  // for these shells; other punched depth exemplars may remain.
  const selectiveDepthOwnedEntrances = new Set<string>();
  if (plan.selectiveDepth) {
    const selectiveEdgeIndex = plan.selectiveDepth.edgeIndex;
    plan.selectiveDepth.openings = plan.selectiveDepth.openings.filter((opening) => {
      if (opening.kind !== "entrance") {
        return !ownershipRectangles.some((owner) => selectiveEdgeIndex === owner.edgeIndex && rectanglesOverlap(
          opening.alongMeters,
          opening.widthMeters,
          opening.y0Meters,
          opening.y1Meters,
          owner.along,
          owner.width,
          owner.y0,
          owner.y1,
          0,
        ));
      }
      const measured = placements.find(({ entrance, placement }) => placement.edge.index === selectiveEdgeIndex
        && Math.abs(opening.alongMeters - placement.along) < 0.12);
      if (!measured) return false;
      // A measured OSM anchor that already owns a MAT7 selective-depth recess is
      // the preferred representation: re-key that single logical opening rather
      // than replacing it with a flatter parallel exemplar. The existing jamb,
      // head, trim, glazing, wall triangulation, and steps all continue to
      // consume this same plan object.
      opening.key = measuredEntranceKey(building.id, measured.entrance);
      selectiveDepthOwnedEntrances.add(measured.entrance.key);
      return true;
    });
    plan.selectiveDepth.entranceKey = plan.selectiveDepth.openings.find((opening) => opening.kind === "entrance")?.key ?? null;
    plan.selectiveDepth.openings.sort((a, b) => a.y0Meters - b.y0Meters || a.alongMeters - b.alongMeters || a.key.localeCompare(b.key));
    const triangulation = computeSelectiveDepthWallTriangulation(plan.selectiveDepth.edgeLengthMeters, 0, height, plan.selectiveDepth.openings);
    plan.selectiveDepth.wallTriangles = triangulation.triangleCount;
    plan.selectiveDepth.wallTriangleDelta = triangulation.triangleCount - plan.selectiveDepth.baselineWallTriangles;
    plan.selectiveDepth.openingSolidTriangles = plan.selectiveDepth.openings.reduce((sum, opening) => sum + opening.solidTriangles, 0);
    plan.selectiveDepth.openingGlazingTriangles = plan.selectiveDepth.openings.reduce((sum, opening) => sum + opening.glassTriangles, 0);
    plan.selectiveDepth.frameTriangles = plan.selectiveDepth.openings.reduce((sum, opening) => sum + opening.frameTriangles, 0);
    plan.selectiveDepth.addedTriangles = plan.selectiveDepth.wallTriangleDelta + plan.selectiveDepth.openingSolidTriangles + plan.selectiveDepth.openingGlazingTriangles;
  }

  for (const edgePlan of plan.edges) {
    // Inferred entry recesses are not merely hidden under the measured census;
    // they leave the logical plan altogether, so the wall generator never cuts
    // an unowned opening for a detail system that has been removed.
    edgePlan.openings = edgePlan.openings.filter((opening) => {
      if (opening.casingKind !== "entrance") return true;
      const measured = placements.find(({ entrance, placement }) => placement.edge.index === edgePlan.edgeIndex
        && selectiveDepthOwnedEntrances.has(entrance.key)
        && Math.abs(opening.alongMeters - placement.along) < 0.12);
      if (!measured) return false;
      opening.key = measuredEntranceKey(building.id, measured.entrance);
      opening.ownershipWidthMeters = Number((measured.entrance.widthMeters + 0.18).toFixed(5));
      return true;
    });
    const edgeOwnershipRectangles = ownershipRectangles.filter((owner) => owner.edgeIndex === edgePlan.edgeIndex);
    for (const opening of edgePlan.openings) {
      if (opening.key.includes(":measured-engineering-way:")) continue;
      const y0 = opening.centerYMeters - opening.heightMeters / 2;
      const y1 = opening.centerYMeters + opening.heightMeters / 2;
      const conflictsMeasuredOwner = edgeOwnershipRectangles.some((owner) => rectanglesOverlap(
        opening.alongMeters,
        opening.widthMeters,
        y0,
        y1,
        owner.along,
        owner.width,
        owner.y0,
        owner.y1,
        0,
      ));
      if (conflictsMeasuredOwner) {
        opening.representation = "omitted";
      } else if (opening.representation === "omitted" && opening.bay >= 0 && opening.floor >= 0) {
        // Removing the inferred generic entry must not strand its punched-cell
        // suppression patches. Those logical cells return to shader backing;
        // only cells intersecting the measured owner remain omitted masonry.
        opening.representation = "shader-backing";
      }
    }
    const leafOwners = placements.flatMap((owned) => owned.leaves
      .filter((leaf) => leaf.edge.index === edgePlan.edgeIndex && !selectiveDepthOwnedEntrances.has(owned.entrance.key))
      .map((leaf) => ({ ...owned, leaf })));
    if (leafOwners.some(({ entrance }) => entrance.corner) && edgePlan.edgeLength < plan.bayPitch) {
      // Chemical's notch leaves are shorter than one ordinary punched bay. The
      // logical census correctly contains no window cells for them, but the
      // facade shader grid is infinite; phase it half a bay so unsupported
      // procedural windows are minimized above the measured corner aperture.
      // Longer legacy-backed corner leaves keep their exact baseline phase.
      edgePlan.xPhase = Number((plan.bayPitch / 2).toFixed(5));
    }
    for (const { entrance, leaf, y0, y1 } of leafOwners) {
      const width = leaf.width;
      const heightMeters = y1 - y0;
      const ownedOpening: PlannedFacadeOpening = {
        key: measuredEntranceKey(building.id, entrance),
        edgeIndex: edgePlan.edgeIndex,
        bay: -1,
        floor: 0,
        alongMeters: leaf.along,
        centerYMeters: Number(((y0 + y1) / 2).toFixed(5)),
        widthMeters: width,
        heightMeters,
        ownershipWidthMeters: Number((width + 0.18).toFixed(5)),
        ownershipHeightMeters: Number((heightMeters + 0.14).toFixed(5)),
        representation: "deep-geometric",
        glassSeed: 0.42,
        casingKind: "entrance",
      };
      const existingIndex = edgePlan.openings.findIndex((opening) => opening.key === ownedOpening.key);
      if (existingIndex >= 0) edgePlan.openings.splice(existingIndex, 1, ownedOpening);
      else edgePlan.openings.push(ownedOpening);
    }
    edgePlan.openings.sort((a, b) => a.edgeIndex - b.edgeIndex || a.floor - b.floor || a.bay - b.bay || a.alongMeters - b.alongMeters || a.key.localeCompare(b.key));
  }
  return plan;
}

type Point3 = readonly [number, number, number];

function normalFor(a: Point3, b: Point3, c: Point3): Point3 {
  const ux = b[0] - a[0];
  const uy = b[1] - a[1];
  const uz = b[2] - a[2];
  const vx = c[0] - a[0];
  const vy = c[1] - a[1];
  const vz = c[2] - a[2];
  const nx = uy * vz - uz * vy;
  const ny = uz * vx - ux * vz;
  const nz = ux * vy - uy * vx;
  const length = Math.hypot(nx, ny, nz) || 1;
  return [nx / length, ny / length, nz / length];
}

function pushTriFacing(sink: GeometrySink, a: Point3, b: Point3, c: Point3, normal: Point3, hex: number, tint = 1): void {
  const geometric = normalFor(a, b, c);
  const flip = geometric[0] * normal[0] + geometric[1] * normal[1] + geometric[2] * normal[2] < 0;
  const [r, g, bl] = colorRGB(hex);
  if (flip) pushTri(sink, a[0], a[1], a[2], c[0], c[1], c[2], b[0], b[1], b[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
  else pushTri(sink, a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2], normal[0], normal[1], normal[2], r * tint, g * tint, bl * tint);
}

function edgePoint(edge: EdgeFrame, along: number, outward: number, y: number): Point3 {
  return [edge.mx + edge.ux * along + edge.nx * outward, y, edge.mz + edge.uz * along + edge.nz * outward];
}

function insetPoint(point: Point3, edge: EdgeFrame, depth: number): Point3 {
  return [point[0] - edge.nx * depth, point[1], point[2] - edge.nz * depth];
}

function pushHorizontalOwnershipPolygon(sink: GeometrySink, points: readonly Point3[], y: number, normal: Point3, hex: number, tint: number): void {
  const center: Point3 = [
    points.reduce((sum, point) => sum + point[0], 0) / points.length,
    y,
    points.reduce((sum, point) => sum + point[2], 0) / points.length,
  ];
  const atY = (point: Point3): Point3 => [point[0], y, point[2]];
  for (let index = 0; index < points.length; index += 1) {
    pushTriFacing(sink, center, atY(points[index]!), atY(points[(index + 1) % points.length]!), normal, hex, tint);
  }
}

function pushMeasuredCornerEntrance(
  solid: GeometrySink,
  glazing: GeometrySink,
  entrance: EngineeringWayOwnedEntrance,
  primaryEdge: EdgeFrame,
  outward: number,
  primaryOpening: PlannedFacadeOpening,
  secondaryOpening: PlannedFacadeOpening,
  ring: readonly Vec2[],
  y0: number,
  y1: number,
): void {
  if (!entrance.corner) return;
  const secondaryEdge = edgeFrames(ring).find((candidate) => candidate.index === entrance.corner!.secondaryEdgeIndex);
  if (!secondaryEdge) return;
  const primaryAnchorAlong = entrance.alongMeters;
  const secondaryAnchorAlong = projectedAlongMeters(secondaryEdge, entrance.x, entrance.z);
  const primaryEndAlong = primaryAnchorAlong + (primaryOpening.alongMeters - primaryAnchorAlong) * 2;
  const secondaryEndAlong = secondaryAnchorAlong + (secondaryOpening.alongMeters - secondaryAnchorAlong) * 2;
  const corner: Point3 = [entrance.x, y0, entrance.z];
  const primaryOuterEnd = edgePoint(primaryEdge, primaryEndAlong, outward, y0);
  const secondaryOuterEnd = edgePoint(secondaryEdge, secondaryEndAlong, outward, y0);
  const depth = entrance.depthMeters;
  const primaryInnerEnd = insetPoint(primaryOuterEnd, primaryEdge, depth);
  const secondaryInnerEnd = insetPoint(secondaryOuterEnd, secondaryEdge, depth);
  const revealHex = 0x252d31;
  const trimHex = 0xd8d4c7;
  const glassHex = 0x17262e;

  // Side reveals are deep constructed returns, not surface appliqué. The glass
  // plane sits the full measured registry depth behind both exterior leaves.
  for (const [edge, outerEnd] of [[primaryEdge, primaryOuterEnd], [secondaryEdge, secondaryOuterEnd]] as const) {
    const cx = outerEnd[0] - edge.nx * depth / 2;
    const cz = outerEnd[2] - edge.nz * depth / 2;
    pushOrientedVerticalPanel(solid, cx, cz, -edge.nx, -edge.nz, depth, y0, y1, revealHex);
  }

  const horizontalOrder = [primaryOuterEnd, corner, secondaryOuterEnd, secondaryInnerEnd, primaryInnerEnd];
  pushHorizontalOwnershipPolygon(solid, horizontalOrder, y0 + 0.012, [0, 1, 0], 0xaaa79c, 0.9);
  pushHorizontalOwnershipPolygon(solid, horizontalOrder, y1 - 0.012, [0, -1, 0], revealHex, 0.82);

  const glassDx = secondaryInnerEnd[0] - primaryInnerEnd[0];
  const glassDz = secondaryInnerEnd[2] - primaryInnerEnd[2];
  const glassWidth = Math.hypot(glassDx, glassDz);
  if (glassWidth > 0.05) {
    pushOrientedVerticalPanel(
      glazing,
      (primaryInnerEnd[0] + secondaryInnerEnd[0]) / 2,
      (primaryInnerEnd[2] + secondaryInnerEnd[2]) / 2,
      glassDx / glassWidth,
      glassDz / glassWidth,
      glassWidth,
      y0 + 0.045,
      y1 - 0.04,
      glassHex,
    );
  }

  // Restrained masonry-colored exterior casing. It is positively separated
  // from the wall plane and terminates at the two outer jambs; no invented
  // canopy, storefront, or ornamental corner post is added.
  for (const [edge, opening, endAlong] of [[primaryEdge, primaryOpening, primaryEndAlong], [secondaryEdge, secondaryOpening, secondaryEndAlong]] as const) {
    const trimOutward = outward + 0.022;
    const end = edgePoint(edge, endAlong, trimOutward, y0);
    pushOrientedVerticalPanel(solid, end[0], end[2], edge.ux, edge.uz, 0.105, y0, y1, trimHex);
    const header = edgePoint(edge, opening.alongMeters, trimOutward, y1 + 0.055);
    pushOrientedVerticalPanel(solid, header[0], header[2], edge.ux, edge.uz, opening.widthMeters + 0.12, y1 - 0.055, y1 + 0.055, trimHex);
  }

  // A narrow dark meeting rail on the recessed diagonal leaf makes the door
  // plane legible at walking scale while preserving the restrained inferred
  // evidence boundary. It projects forward of the glass rather than coplanar.
  const glassCenterX = (primaryInnerEnd[0] + secondaryInnerEnd[0]) / 2;
  const glassCenterZ = (primaryInnerEnd[2] + secondaryInnerEnd[2]) / 2;
  const bisectorX = (primaryEdge.nx + secondaryEdge.nx) / 2;
  const bisectorZ = (primaryEdge.nz + secondaryEdge.nz) / 2;
  const bisectorLength = Math.hypot(bisectorX, bisectorZ) || 1;
  pushOrientedBox(
    solid,
    glassCenterX + (bisectorX / bisectorLength) * 0.018,
    glassCenterZ + (bisectorZ / bisectorLength) * 0.018,
    glassDx / glassWidth,
    glassDz / glassWidth,
    0.052,
    0.034,
    y0 + 0.12,
    y1 - 0.08,
    0x1f282c,
    true,
  );
}

/** Emits only the detail owned by the measured plan into the ordinary building
 * chunk sinks. No independent mesh or landmark host is created. Coordinates are
 * relative to the ordinary shell base; pushBuilding applies its normal terrain
 * pad shift after all shell/detail geometry has been emitted. */
export function pushEngineeringWayOwnedDetails(
  solid: GeometrySink,
  glazing: GeometrySink,
  building: WorldBuilding,
  ring: readonly Vec2[],
  height: number,
  openingPlan: FacadeOpeningPlan | null,
  terrain?: TerrainSampler,
): void {
  const spec = engineeringWayOwnershipSpecFor(building.id);
  if (!spec) return;
  const pad = terrain ? measureTerrainPad(terrain, ring) : { base: 0 };
  const groundedBox = (edge: EdgeFrame, cx: number, cz: number, width: number, depth: number, top: number, hex: number): void => {
    let low = (terrain ? terrain.sampleHeight(cx, cz) - pad.base : 0) - 0.1;
    if (terrain) {
      for (const side of [-1, 1]) {
        for (const end of [-1, 1]) {
          const sx = cx + edge.ux * side * width * 0.46 + edge.nx * end * depth * 0.46;
          const sz = cz + edge.uz * side * width * 0.46 + edge.nz * end * depth * 0.46;
          low = Math.min(low, terrain.sampleHeight(sx, sz) - pad.base - 0.1);
        }
      }
    }
    if (top - low > 0.035) pushOrientedBox(solid, cx, cz, edge.ux, edge.uz, width, depth, low, top, hex, true);
  };
  const stepCheeks = (edge: EdgeFrame, along: number, centerOutward: number, stepWidth: number, depth: number, top: number): void => {
    for (const side of [-1, 1]) {
      const sideAlong = along + side * (stepWidth / 2 - 0.06);
      const cx = edge.mx + edge.ux * sideAlong + edge.nx * centerOutward;
      const cz = edge.mz + edge.uz * sideAlong + edge.nz * centerOutward;
      groundedBox(edge, cx, cz, 0.12, depth, top, 0xaaa79c);
    }
  };

  for (const entrance of spec.entrances) {
    const { edge, outward } = engineeringWayEntrancePlacement(spec, entrance, ring);
    const key = measuredEntranceKey(building.id, entrance);
    const selectiveOwnedOpening = openingPlan?.selectiveDepth?.openings.find((opening) => opening.key === key);
    if (selectiveOwnedOpening) {
      // MAT7 already emits the measured selective recess, trim, glazing, and
      // tread planes for this anchor. Ownership adds only the concealed mass
      // beneath those treads so the stair reads as grounded masonry construction
      // on the steep corridor grade rather than three floating horizontal planes.
      const stepCount = 3;
      const rise = 0.15;
      const treadDepth = 0.42;
      const baseStepWidth = selectiveOwnedOpening.widthMeters + 0.92;
      for (let layer = 1; layer <= stepCount; layer += 1) {
        const inner = (stepCount - layer) * treadDepth;
        const outer = inner + treadDepth;
        const centerOutward = outward + (inner + outer) / 2;
        const stepWidth = baseStepWidth + (stepCount - layer) * 0.14;
        stepCheeks(edge, selectiveOwnedOpening.alongMeters, centerOutward, stepWidth, treadDepth + 0.025, layer * rise - 0.018);
      }
      continue;
    }
    const ownedOpening = openingPlan?.edges
      .find((candidate) => candidate.edgeIndex === edge.index)
      ?.openings.find((opening) => opening.key === key && opening.representation === "deep-geometric");
    if (!ownedOpening) continue;
    const along = ownedOpening.alongMeters;
    const y0 = ownedOpening.centerYMeters - ownedOpening.heightMeters / 2;
    const y1 = ownedOpening.centerYMeters + ownedOpening.heightMeters / 2;
    if (entrance.corner) {
      const secondaryOpening = openingPlan?.edges
        .find((candidate) => candidate.edgeIndex === entrance.corner!.secondaryEdgeIndex)
        ?.openings.find((opening) => opening.key === key && opening.representation === "deep-geometric");
      if (!secondaryOpening) continue;
      pushMeasuredCornerEntrance(solid, glazing, entrance, edge, outward, ownedOpening, secondaryOpening, ring, y0, y1);
      continue;
    }
    const metadata: SelectiveDepthOpeningMetadata = {
      buildingId: building.id,
      edgeIndex: edge.index,
      key,
      kind: "entrance",
      confidence: "manual",
      alongMeters: along,
      widthMeters: ownedOpening.widthMeters,
      y0Meters: y0,
      y1Meters: y1,
      exteriorFinishPlaneMeters: outward,
      glassPlaneMeters: outward - entrance.depthMeters,
      signedRevealDepthMeters: entrance.depthMeters,
      jambTriangles: 4,
      headTriangles: 2,
      sillTriangles: 2,
      frameTriangles: 6,
      solidTriangles: 14,
      glassTriangles: 2,
      wallSubdivisionMode: "earcut-conforming-pier-spandrel-triangulation",
      finishFrameMode: "restrained-projecting-trim",
      shaderReconciliationMode: "geometric-holes-over-continuous-procedural-rhythm",
    };
    pushSelectiveDepthOpening(solid, glazing, edge, metadata, 0xd8d4c7, { hex: 0x17262e, tint: 0.58 });
    const mullionX = edge.mx + edge.ux * along + edge.nx * (metadata.glassPlaneMeters + 0.018);
    const mullionZ = edge.mz + edge.uz * along + edge.nz * (metadata.glassPlaneMeters + 0.018);
    pushOrientedBox(solid, mullionX, mullionZ, edge.ux, edge.uz, 0.052, 0.034, y0 + 0.12, y1 - 0.08, 0x1f282c, true);

    // No invented exterior stair or landing: the measured node is already at
    // local grade, and the selective-depth sill above is the owned threshold.
  }
}
