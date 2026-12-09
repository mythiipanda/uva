import type { WorldBuilding } from "@/types/world";
import type { GeometrySink } from "../render/merge";
import {
  computeSelectiveDepthWallTriangulation,
  pushSelectiveDepthOpening,
  type FacadeOpeningPlan,
  type PlannedFacadeOpening,
  type SelectiveDepthOpeningMetadata,
} from "./architecture-details";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";
import { pushOrientedBox } from "./landmarks/classical";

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
  if (!spec || !plan) return plan;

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
    return {
      entrance,
      placement,
      y0,
      y1,
      ownershipWidth: Number((entrance.widthMeters + 0.18).toFixed(5)),
      ownershipY0: Number((y0 - 0.07).toFixed(5)),
      ownershipY1: Number((y1 + 0.07).toFixed(5)),
    };
  });

  // Remove inferred front-edge entrances and any depth exemplar intersecting a
  // measured corridor entrance. Measured OSM nodes are the sole entry census
  // for these shells; other punched depth exemplars may remain.
  const selectiveDepthOwnedEntrances = new Set<string>();
  if (plan.selectiveDepth) {
    const selectiveEdgeIndex = plan.selectiveDepth.edgeIndex;
    plan.selectiveDepth.openings = plan.selectiveDepth.openings.filter((opening) => {
      if (opening.kind !== "entrance") {
        return !placements.some(({ placement, ownershipWidth, ownershipY0, ownershipY1 }) => selectiveEdgeIndex === placement.edge.index && rectanglesOverlap(
          opening.alongMeters,
          opening.widthMeters,
          opening.y0Meters,
          opening.y1Meters,
          placement.along,
          ownershipWidth,
          ownershipY0,
          ownershipY1,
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
    const owned = placements.filter(({ entrance, placement }) => placement.edge.index === edgePlan.edgeIndex && !selectiveDepthOwnedEntrances.has(entrance.key));
    for (const opening of edgePlan.openings) {
      const y0 = opening.centerYMeters - opening.heightMeters / 2;
      const y1 = opening.centerYMeters + opening.heightMeters / 2;
      const conflictsMeasuredOwner = owned.some(({ placement, ownershipWidth, ownershipY0, ownershipY1 }) => rectanglesOverlap(
        opening.alongMeters,
        opening.widthMeters,
        y0,
        y1,
        placement.along,
        ownershipWidth,
        ownershipY0,
        ownershipY1,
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
    for (const { entrance, placement, y0, y1 } of owned) {
      const width = entrance.widthMeters;
      const heightMeters = y1 - y0;
      const ownedOpening: PlannedFacadeOpening = {
        key: measuredEntranceKey(building.id, entrance),
        edgeIndex: edgePlan.edgeIndex,
        bay: -1,
        floor: 0,
        alongMeters: placement.along,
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
