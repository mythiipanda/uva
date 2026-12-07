import type * as THREE from "three";
import type { Vec2, WorldBuilding } from "@/types/world";
import { BRICK, BRICK_DARK, COLUMN_WHITE, GLASS, ROOF_DARK, STONE, TRIM_WHITE } from "../../materials/palette";
import type { WorldMaterials } from "../../render/materials";
import { createSink } from "../../render/merge";
import { pushExtrudedWalls, pushPolygonCap } from "../extrude";
import { ensureCCW } from "../geo";
import { measureTerrainPad, type TerrainSampler } from "../terrain-sampler";
import { pushBeamBetween } from "./classical";
import {
  collectFacadeEdges,
  directionalEdge,
  facadePoint,
  finishLandmark,
  localRing,
  pushArchedWindow,
  pushBoxFrame,
  pushPanel,
  type FacadeFrame,
  type Sink,
} from "./central-academic";

const RENOVATED_GLASS = 0x395f66;
const SOLAR_ALUMINUM = 0xc8c5b9;
const ADDITION_LIMESTONE = 0xd7d0bf;
const ENTRY_DARK = 0x1e2b30;
const ROOF_UNIT = 0x4a5359;
const WEST_BOUNDARY_U = -50;
const EAST_BOUNDARY_U = 40;

interface GilmerFrame {
  ux: number;
  uz: number;
  vx: number;
  vz: number;
}

interface UvExtents {
  minU: number;
  maxU: number;
  minV: number;
  maxV: number;
}

function frameFromFootprint(ring: readonly Vec2[]): GilmerFrame {
  let bestLength = -1;
  let ux = 1;
  let uz = 0;
  for (let i = 0; i < ring.length; i += 1) {
    const a = ring[i]!;
    const b = ring[(i + 1) % ring.length]!;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const length = Math.hypot(dx, dz);
    if (length > bestLength) {
      bestLength = length;
      ux = dx / length;
      uz = dz / length;
    }
  }
  if (ux < 0) {
    ux = -ux;
    uz = -uz;
  }
  return { ux, uz, vx: -uz, vz: ux };
}

function uvOf(frame: GilmerFrame, point: readonly number[]): [number, number] {
  return [point[0]! * frame.ux + point[1]! * frame.uz, point[0]! * frame.vx + point[1]! * frame.vz];
}

function xzOf(frame: GilmerFrame, u: number, v: number): Vec2 {
  return [u * frame.ux + v * frame.vx, u * frame.uz + v * frame.vz];
}

function uvExtents(frame: GilmerFrame, ring: readonly Vec2[]): UvExtents {
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of ring) {
    const [u, v] = uvOf(frame, point);
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  return { minU, maxU, minV, maxV };
}

function clipAgainstU(points: readonly [number, number][], limit: number, keepGreater: boolean): [number, number][] {
  if (points.length === 0) return [];
  const inside = (u: number): boolean => (keepGreater ? u >= limit : u <= limit);
  const crossing = (a: readonly [number, number], b: readonly [number, number]): [number, number] => {
    const t = (limit - a[0]) / (b[0] - a[0]);
    return [limit, a[1] + (b[1] - a[1]) * t];
  };
  const out: [number, number][] = [];
  for (let i = 0; i < points.length; i += 1) {
    const current = points[i]!;
    const next = points[(i + 1) % points.length]!;
    const currentInside = inside(current[0]);
    const nextInside = inside(next[0]);
    if (currentInside) out.push(current);
    if (currentInside !== nextInside) out.push(crossing(current, next));
  }
  return out;
}

function uvSlice(frame: GilmerFrame, ring: readonly Vec2[], minU: number, maxU: number): Vec2[] {
  let points = ring.map((point) => uvOf(frame, point));
  if (Number.isFinite(minU)) points = clipAgainstU(points, minU, true);
  if (Number.isFinite(maxU)) points = clipAgainstU(points, maxU, false);
  if (points.length < 3) return [];
  return ensureCCW(points.map(([u, v]) => xzOf(frame, u, v)));
}

function uvRing(frame: GilmerFrame, u0: number, v0: number, u1: number, v1: number): Vec2[] {
  return [xzOf(frame, u0, v0), xzOf(frame, u1, v0), xzOf(frame, u1, v1), xzOf(frame, u0, v1)];
}

function edgeU(frame: GilmerFrame, edge: FacadeFrame): number {
  return uvOf(frame, [edge.x, edge.z])[0];
}

function addSolarCurtainWall(solid: Sink, glazing: Sink, edge: FacadeFrame, lowY: number): void {
  const y0 = 0.72;
  const y1 = lowY - 0.32;
  const width = edge.length - 0.28;
  const centerY = (y0 + y1) / 2;
  pushPanel(glazing, edge, 0, centerY, width, y1 - y0, 0.074, RENOVATED_GLASS, 0.94);
  for (const y of [y0 + 0.08, 2.78, 5.08, y1 - 0.08]) {
    pushPanel(solid, edge, 0, y, width, 0.075, 0.102, SOLAR_ALUMINUM, 0.95);
  }
  const bayCount = Math.max(2, Math.round(edge.length / 3.8));
  const bayStep = edge.length / bayCount;
  for (let bay = 0; bay <= bayCount; bay += 1) {
    const along = -edge.length / 2 + bay * bayStep;
    const endFin = bay === 0 || bay === bayCount;
    pushBoxFrame(solid, edge, along, 0.015, endFin ? 0.2 : 0.13, 0.27, y0 - 0.04, y1 + 0.08, SOLAR_ALUMINUM);
  }
}

function addSouthCommonsGlazing(
  solid: Sink,
  glazing: Sink,
  edge: FacadeFrame,
  sequenceOffset: number,
  gradeAt?: (x: number, z: number) => number,
): void {
  const bayPitch = 9.4;
  const count = Math.max(0, Math.floor((edge.length - 4.5) / bayPitch));
  if (count === 0) return;
  const first = -((count - 1) * bayPitch) / 2;
  for (let index = 0; index < count; index += 1) {
    const along = first + index * bayPitch;
    const entrance = (index + sequenceOffset) % 3 === 1;
    const width = entrance ? 4.75 : 4.15;
    const [bayX, bayZ] = facadePoint(edge, along, 0.08);
    const localGrade = gradeAt?.(bayX, bayZ) ?? 0;
    /* The promenade falls several meters below the north laboratory datum.
       Public entrances therefore have to meet the local downhill grade rather
       than floating as small panels in the exposed brick plinth. Non-entrance
       commons bays remain upper-level glazing; only entrance bays become the
       documented multi-story downhill commons openings. */
    const entranceFloorY = Math.min(0.78, localGrade + 0.1);
    const height = entrance
      ? Math.min(10.8, 5.95 + Math.max(0, 0.78 - entranceFloorY))
      : 5.65;
    const bottomY = entrance ? entranceFloorY : 0.78;
    const centerY = bottomY + height / 2;
    pushPanel(solid, edge, along, centerY, width + 0.24, height + 0.22, 0.052, SOLAR_ALUMINUM, 0.92);
    pushPanel(glazing, edge, along, centerY, width, height, 0.082, RENOVATED_GLASS, 0.93);
    pushPanel(solid, edge, along, centerY, 0.065, height, 0.108, SOLAR_ALUMINUM, 0.98);
    for (const y of [bottomY + height * 0.34, bottomY + height * 0.67]) {
      pushPanel(solid, edge, along, y, width, 0.06, 0.11, SOLAR_ALUMINUM, 0.96);
    }
    if (entrance) {
      const doorHeight = Math.min(2.55, height - 0.5);
      pushPanel(glazing, edge, along, entranceFloorY + doorHeight / 2, 2.15, doorHeight, 0.12, ENTRY_DARK, 0.96);
      pushBoxFrame(solid, edge, along, 0.02, width + 0.72, 0.72, entranceFloorY + 2.58, entranceFloorY + 2.8, ADDITION_LIMESTONE);
      pushBoxFrame(solid, edge, along, 0.04, width + 0.95, 0.86, entranceFloorY - 0.1, entranceFloorY + 0.045, STONE);
    }
  }
}

function addWestVerticalSlots(solid: Sink, glazing: Sink, edge: FacadeFrame): void {
  const count = Math.max(1, Math.floor(edge.length / 6.8));
  const pitch = Math.min(6.8, edge.length / (count + 0.35));
  const first = -((count - 1) * pitch) / 2;
  for (let index = 0; index < count; index += 1) {
    const along = first + index * pitch;
    pushPanel(solid, edge, along, 3.92, 1.02, 5.35, 0.052, TRIM_WHITE, 0.94);
    pushPanel(glazing, edge, along, 3.92, 0.72, 5.05, 0.084, GLASS, 0.9);
    pushPanel(solid, edge, along, 3.92, 0.052, 5.05, 0.108, TRIM_WHITE, 1);
    pushPanel(solid, edge, along, 3.92, 0.72, 0.052, 0.11, TRIM_WHITE, 0.98);
  }
}

function addCurvedAdditionCue(
  solid: Sink,
  glazing: Sink,
  frame: GilmerFrame,
  edges: readonly FacadeFrame[],
  highY: number,
): void {
  const curved = edges.filter((edge) => edge.length > 1.6 && edgeU(frame, edge) > EAST_BOUNDARY_U + 0.5);
  for (const edge of curved) {
    const a = facadePoint(edge, -edge.length / 2 + 0.05, 0.04);
    const b = facadePoint(edge, edge.length / 2 - 0.05, 0.04);
    pushBeamBetween(solid, [a[0], highY - 0.055, a[1]], [b[0], highY - 0.055, b[1]], 0.18, ADDITION_LIMESTONE);
  }

  const eastFace = directionalEdge(curved, 0.45, -0.89) ?? curved.sort((a, b) => edgeU(frame, b) - edgeU(frame, a))[0];
  if (!eastFace) return;
  const entryFace: FacadeFrame = { ...eastFace, length: 7.2 };
  const panelWidth = 6.35;
  pushPanel(solid, entryFace, 0, 4.08, panelWidth, 7.15, 0.067, ADDITION_LIMESTONE, 0.96);
  pushArchedWindow(solid, glazing, entryFace, 0, 2.48, 2.35, 2.82);
  pushPanel(solid, entryFace, 0, 2.43, 5.7, 0.18, 0.105, TRIM_WHITE, 0.98);
  pushPanel(solid, entryFace, 0, 1.34, 2.22, 2.55, 0.102, TRIM_WHITE, 0.97);
  pushPanel(glazing, entryFace, 0, 1.27, 1.66, 2.18, 0.13, ENTRY_DARK, 0.96);
  pushPanel(solid, entryFace, 0, 1.27, 0.06, 2.18, 0.15, TRIM_WHITE, 1);
  for (const along of [-1.76, 1.76, -2.86, 2.86]) {
    pushPanel(solid, entryFace, along, 3.6, 0.18, 6.35, 0.115, TRIM_WHITE, 0.98);
  }
  for (const along of [-2.28, 2.28]) {
    pushPanel(glazing, entryFace, along, 4.22, 0.56, 2.5, 0.124, RENOVATED_GLASS, 0.92);
  }
  pushBoxFrame(solid, entryFace, 0, 0.01, 5.6, 0.32, 0.02, 0.18, STONE);
}

function addWestEntry(solid: Sink, glazing: Sink, frame: GilmerFrame, edges: readonly FacadeFrame[]): void {
  const westEdges = edges.filter((edge) => edge.length > 7 && edgeU(frame, edge) < WEST_BOUNDARY_U - 18 && edge.nx < -0.45);
  const face = directionalEdge(westEdges, -1, 0) ?? westEdges[0];
  if (!face) return;
  const width = Math.min(6.2, face.length - 0.8);
  pushPanel(solid, face, 0, 4.78, width + 0.28, 5.15, 0.056, TRIM_WHITE, 0.94);
  pushPanel(glazing, face, 0, 4.86, width, 4.75, 0.086, RENOVATED_GLASS, 0.93);
  for (const along of [-width / 4, 0, width / 4]) {
    pushPanel(solid, face, along, 4.86, 0.085, 4.75, 0.112, SOLAR_ALUMINUM, 0.98);
  }
  for (const y of [3.08, 5.05, 7.02]) {
    pushPanel(solid, face, 0, y, width, 0.075, 0.115, SOLAR_ALUMINUM, 0.98);
  }
  pushPanel(glazing, face, 0, 1.28, width - 0.45, 2.28, 0.092, ENTRY_DARK, 0.94);
  for (const along of [-width * 0.31, 0, width * 0.31]) {
    pushBoxFrame(solid, face, along, 0.06, 0.22, 0.3, 0.04, 2.48, COLUMN_WHITE);
  }
  pushBoxFrame(solid, face, 0, 0.01, width - 0.35, 0.3, 0.02, 0.16, STONE);
}

function addRoofUnit(solid: Sink, frame: GilmerFrame, u: number, v: number, width: number, depth: number, y0: number, y1: number): void {
  const ring = uvRing(frame, u - width / 2, v - depth / 2, u + width / 2, v + depth / 2);
  pushExtrudedWalls(solid, ring, y0, y1, ROOF_UNIT);
  pushPolygonCap(solid, ring, undefined, y1, ROOF_DARK);
}

function addParapetCoping(
  solid: Sink,
  frame: GilmerFrame,
  edges: readonly FacadeFrame[],
  lowY: number,
  highY: number,
): void {
  for (const edge of edges) {
    if (edge.length < 1.2) continue;
    const u = edgeU(frame, edge);
    const y = (u < WEST_BOUNDARY_U || u > EAST_BOUNDARY_U ? highY : lowY) - 0.055;
    const a = facadePoint(edge, -edge.length / 2 + 0.04, 0.02);
    const b = facadePoint(edge, edge.length / 2 - 0.04, 0.02);
    pushBeamBetween(solid, [a[0], y, a[1]], [b[0], y, b[1]], 0.16, u > EAST_BOUNDARY_U ? ADDITION_LIMESTONE : COLUMN_WHITE);
  }
}

export function buildGilmerHallLandmark(
  group: THREE.Group,
  position: readonly [number, number],
  building: WorldBuilding | undefined,
  materials: WorldMaterials,
  terrain?: TerrainSampler,
): void {
  const [cx, cz] = position;
  const localOuter = localRing(building, cx, cz, 157, 110, 0.025);
  const frame = frameFromFootprint(localOuter);
  const extents = uvExtents(frame, localOuter);
  const edges = collectFacadeEdges(localOuter);
  const pad = terrain && building ? measureTerrainPad(terrain, building.footprint) : { base: 0, min: 0, max: 0, skirtDepth: 2.1 };
  const skirtDepth = Math.max(2.1, pad.skirtDepth);
  const artifactHeight = building?.height ?? 8.3;
  const highY = artifactHeight - 0.05;
  const lowY = artifactHeight - 0.95;

  const solid = createSink();
  const glazing = createSink();

  pushExtrudedWalls(solid, localOuter, -skirtDepth, lowY, BRICK, -0.012);
  pushExtrudedWalls(solid, localOuter, -skirtDepth, 0.72, BRICK_DARK, -0.045);
  pushPolygonCap(solid, localOuter, undefined, lowY + 0.01, ROOF_DARK);

  const westUpper = uvSlice(frame, localOuter, extents.minU - 0.1, WEST_BOUNDARY_U);
  const eastUpper = uvSlice(frame, localOuter, EAST_BOUNDARY_U, extents.maxU + 0.1);
  for (const ring of [westUpper, eastUpper]) {
    if (ring.length < 3) continue;
    pushExtrudedWalls(solid, ring, lowY - 0.02, highY, BRICK, -0.006);
    pushPolygonCap(solid, ring, undefined, highY + 0.012, ROOF_DARK);
  }

  const northCurtainEdges = edges.filter((edge) => {
    const u = edgeU(frame, edge);
    return edge.length > 5 && edge.nz < -0.58 && u > WEST_BOUNDARY_U + 3 && u < EAST_BOUNDARY_U + 1;
  });
  for (const edge of northCurtainEdges) addSolarCurtainWall(solid, glazing, edge, lowY);

  const gradeAt = terrain
    ? (x: number, z: number): number => terrain.sampleHeight(cx + x, cz + z) - pad.base
    : undefined;
  let southSequence = 0;
  for (const edge of edges) {
    const u = edgeU(frame, edge);
    if (edge.length > 8 && edge.nz > 0.58 && u > WEST_BOUNDARY_U - 30 && u < EAST_BOUNDARY_U + 15) {
      addSouthCommonsGlazing(solid, glazing, edge, southSequence, gradeAt);
      southSequence += 1;
    }
  }

  for (const edge of edges) {
    if (edge.length > 6 && edgeU(frame, edge) < WEST_BOUNDARY_U - 1) addWestVerticalSlots(solid, glazing, edge);
  }

  addCurvedAdditionCue(solid, glazing, frame, edges, highY);
  addWestEntry(solid, glazing, frame, edges);
  addParapetCoping(solid, frame, edges, lowY, highY);

  const centerV = (extents.minV + extents.maxV) / 2;
  addRoofUnit(solid, frame, -18, centerV + 5, 8.2, 4.1, lowY + 0.02, artifactHeight - 0.18);
  addRoofUnit(solid, frame, 14, centerV + 4, 6.4, 3.4, lowY + 0.02, artifactHeight - 0.24);

  finishLandmark(
    group,
    "landmark-gilmer-hall",
    cx,
    cz,
    solid,
    glazing,
    materials,
    {
      measuredOsmFootprint: true,
      osmWayId: "w44528558",
      renovatedCurtainWallNorth: true,
      aluminumSolarShadingFins: true,
      southPromenadeCommonsGlazing: true,
      terrainKeyedSouthEntrances: true,
      downhillMultiStoryCommonsOpenings: true,
      westEntry: true,
      westEntryPilotis: true,
      curvedPostmodernAdditionMass: true,
      palladianAdditionWindowCue: true,
      flatLaboratoryRoofscape: true,
      levelsDerivedHeightEvidence: true,
      measuredHeightEvidence: false,
      uncertainty: "height is the OSM levels-derived 8.3 m artifact value rather than a measured roof height; renovation floor-area figures imply additional below-grade or interconnected-building area and are not treated as height evidence",
    },
    [
      "OpenStreetMap way/44528558 — measured university-building footprint, name=Gilmer Hall, building:levels=2, and levels-derived 8.3 m artifact height",
      "https://officearchitect.virginia.edu/sites/officearchitect/files/2025-06/2025UVAHPFP.pdf — University of Virginia Historic Preservation Framework Plan, Life Sciences Building/Gilmer Hall inventory — 1962-1964 Ballou & Justice with Stainback & Scribner; first significant modern building at UVA; Edward Durrell Stone-inspired masonry/pierced concrete-block screen; Flemish-bond brickwork; undulating auditorium walls; west-entry and 1980s addition photographs",
      "https://sah-archipedia.org/buildings/VA-01-CH31 — SAH Archipedia Gilmer Hall entry: original Life Sciences Building, pierced concrete-block screen, 1984-1987 R. M. Kliment and Frances Halsband addition with bold curving front and Palladian window terminating the McCormick Road dormitory axis",
      "https://perkinswill.com/project/university-of-virginia-gilmer-hall-renovation/ — Perkins&Will renovation page and photographs: 2017-2022 gut renovation, 220,000 sq ft project size, LEED Silver, replacement of opaque concrete-unit screen walls with low-e ultra-clear insulating glass, north laboratory face along McCormick Road, south public promenade/entrances, multi-story commons/atria, and aluminum solar-shading screen",
      "in-repo world artifact for w44528558 — measured composite footprint, terrain pad, brick/hipped generic classification retained only as lower-confidence context, and 8.3 m levels-derived height envelope",
    ],
    {
      evidenceQuality: "measured-osm-footprint-plus-preservation-inventory-and-renovation-photographs; height-envelope-levels-derived",
      provenance: {
        measured: "OSM way footprint, building identity/name, two-level tag, levels-derived artifact height, collision-independent source massing, and terrain pad",
        derived: "dominant laboratory-bar facade frame, west/central/east decomposition of the irregular composite footprint, north versus south facade orientation, terrain skirt depth, and curved-ended addition reading",
        inferred: "retention of the 8.3 m artifact height as the maximum parapet envelope; low-slope laboratory roofscape; broad north low-e curtain wall; brick end masses; west entrance; terrain-keyed south promenade commons entrances and their multi-story downhill glazing extent; roof-service volumes",
        authoredDesign: "low-poly solar-fin spacing, pale coping/stringcourse profiles, Palladian window abstraction, window mullions, canopy slabs, entrance steps, and simplified mechanical roof units",
        uncertainty: [
          "w44528558 is not present in the in-repo measured-height evidence, so its 8.3 m height is levels-derived; the renovation project's 220,000 sq ft size conflicts with a simple two-level reading of the measured footprint and is documented here as unresolved rather than silently converted into extra floors",
          "the exact boundary between the original 1960s science building and the 1984-1987 addition is not dimensioned in the sources; the curved eastern end is modeled from the measured footprint and photographic/massing evidence",
          "the current exterior replaces much of the original opaque concrete-block screen with glass; vertical aluminum fins intentionally preserve a low-poly memory of the earlier screen rhythm without claiming exact historic spacing",
          "entrance positions, fin spacing, parapet coping, roof equipment, mullion layout, and the Palladian-window surround are simplified/inferred because no measured elevations or CAD drawings are in scope",
          "the undulating auditorium wall is documented as character-defining but is not separately modeled beyond the measured curved/irregular massing because its precise plan location is uncertain",
        ],
        terrainFit: {
          padBase: pad.base,
          padMin: pad.min,
          padMax: pad.max,
          skirtDepth,
          wallTopY: highY,
          artifactHeightMeters: artifactHeight,
          modeledRoofPeakY: artifactHeight,
          uvWidthMeters: extents.maxU - extents.minU,
          uvDepthMeters: extents.maxV - extents.minV,
        },
      },
      includeTriangleBudget: true,
    },
  );
}
