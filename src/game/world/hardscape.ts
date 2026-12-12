import type { Vec2, WorldLine, WorldLineSurface } from "@/types/world";
import {
  BRICK,
  BRICK_DARK,
  CENTRAL_UNIT_PAVER_FIELD_KEY,
  CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY,
  CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY,
  CENTRAL_UNIT_PAVER_MORTAR_KEY,
  CONCRETE,
  PARKING,
  PATH,
  PATH_BLEND,
  PATH_EDGE,
  PLAZA,
  ROAD,
  ROAD_EDGE,
  SPORTS,
  STONE,
  WOOD_AREA,
} from "../materials/palette";
import { colorRGB, pushQuad, type SinkResolver } from "../render/merge";
import { CURVED_BLUESTONE_JOINT_WIDTH_METERS, CURVED_BLUESTONE_UNIT_LENGTH_METERS } from "../render/materials";
import { appendRingCrossings, majorAxis, pointInPolygon } from "./geo";
import { brickPaverLatticeForWidth, pushFlatRibbonSideBandsTo, pushFlatRibbonTo } from "./ribbons";
import { pushTerrainConformingHorizontalTriangle, type TerrainConformance } from "./terrain-conformance";

export const CROSSWALK_PAINT = 0xd9d4c7;
export const CROSSING_PLATE_Y = 0.1;
export const PATH_SURFACE_JOINT_Y = 0.09;

const ASPHALT_PATH = 0x555b61;
const CONCRETE_ROAD = 0x70736e;
const GRAVEL_PATH = 0x8a8069;
const UNPAVED_PATH = 0x807359;
const CONTROL_JOINT = 0x716e66;
export const CONCRETE_EDGE = 0x8f8b80;
const CONCRETE_EDGE_FACE = 0x77746c;
export const CONCRETE_EDGE_Y = 0.086;
// Derived from the measured `curb-gutter-authored-v1` gutter depression
// (0.03 m) already compiled into the circulation evidence pack. The runtime
// uses 31 mm rather than exactly 30 mm so legacy detailed-road gutters remain
// vertically separated from the pre-existing 63 mm path-bed construction layer
// at overlaps; the physical edge hierarchy is unchanged at walking scale.
export const ROAD_GUTTER_DROP = 0.031;
const ROAD_STEP_FACE = 0x343a41;
export const PAVER_SURFACE = 0x835147;
const PAVER_EDGE = 0x6f4238;
const PAVER_EDGE_FACE = 0x51342e;
const PAVER_MORTAR = 0x583f38;
export const PAVER_LAWN_TRANSITION = 0x777a57;
const PAVER_EDGE_BAND_WIDTH = 0.17;
const PAVER_EDGE_INSET = 0.018;
const PAVER_EDGE_BASE_Y = 0.062;
export const PAVER_EDGE_Y = 0.108;
export const PAVER_JOINT_Y = 0.112;
export const PAVER_TRANSVERSE_JOINT_Y = 0.14;
// Flush mineral-joint family for the exact measured central unit-paver target.
// The walking field is at y=0.078; these are only millimetre-scale anti-z-fighting
// clearances rather than raised cords. Transverse ribbons sit 0.8 mm above the
// longitudinal family so their crossings cannot coplanar-flicker.
export const CENTRAL_PAVER_JOINT_Y = 0.081;
export const CENTRAL_PAVER_TRANSVERSE_JOINT_Y = 0.0818;
export const CENTRAL_PAVER_TRANSVERSE_JOINT_WIDTH = 0.012;
// Shallow derived arris depth for walking-scale joint definition. These are
// construction-visualization depths, not measured OSM vertical dimensions.
const CONTROL_JOINT_RELIEF_DROP = 0.006;

/**
 * Conservative measured central footway inventory whose already emitted
 * construction is the staggered unit-paver lattice. CENTWALKMAT1's broader
 * candidate list is deliberately filtered here: paving-stones ways shorter than
 * 24 m or longer than 130 m emit only sparse non-rhythmic transverse joints in
 * the existing runtime, so there is no staggered lattice for metadata to align
 * with. The zero-length degenerate compiled way w1027221130 is excluded rather
 * than admitted by inheritance; it has no measurable walking surface in the
 * compiled world. Colonnade strips, pale New Cabell concrete, Ruppel/Commerce
 * replacement paving, concrete, asphalt, and plaza surfaces remain excluded.
 */
export const MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS = Object.freeze([
  "w1204081216",
  "w1211958966",
  "w267801636",
  "w267801639",
  "w267801642",
  "w273581524",
  "w326167076",
  "w338428756",
  "w338430109",
  "w339379996",
  "w339385987",
  "w339392155",
  "w343019798",
  "w344866071",
  "w344866072",
  "w60325396",
]);
const MEASURED_CENTRAL_UNIT_PAVER_LINE_ID_SET = new Set<string>(MEASURED_CENTRAL_UNIT_PAVER_LINE_IDS);

/** Directly evidenced corrective pilot inventory from R1PATHEVID1. These are
 * the only central ways whose close licensed geotagged evidence supports
 * 90-degree herringbone; every other central way remains the legacy running-
 * bond subtype even when its width and lattice coincide exactly. */
export const CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_IDS = Object.freeze([
  "w267801642",
  "w339379996",
]);
const CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_ID_SET = new Set<string>(CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_IDS);

export function isCentralUnitPaverHerringbonePilotTarget(line: WorldLine): boolean {
  return CENTRAL_UNIT_PAVER_HERRINGBONE_PILOT_LINE_ID_SET.has(line.id) && isMeasuredCentralUnitPaverTarget(line);
}

export function isMeasuredCentralUnitPaverTarget(line: WorldLine): boolean {
  if (!MEASURED_CENTRAL_UNIT_PAVER_LINE_ID_SET.has(line.id)) return false;
  const surface = line.circulation?.surface;
  if (surface === "brick") return line.circulation?.feature === "footway";
  return surface === "paving-stones" && line.circulation?.feature === "footway";
}

export const RUPPEL_DRIVE_COMMERCE_PEDESTRIAN_WAY_ID = "w19779353";
export const RUPPEL_DRIVE_PEDESTRIAN_JOINT_SPACING = 1.42;

/**
 * Narrow measured-way hook for the short Ruppel Drive fragment inside the
 * Commerce precinct. The OSM centerline and compiled 7 m width are retained,
 * but the rights-restricted design evidence consistently reads this fragment
 * as the pedestrian forecourt/precinct rather than an asphalt carriageway
 * continuation. Paving-unit size and joint rhythm are inferred construction
 * visualization, not measured OSM surface dimensions.
 */
export function isRuppelDriveCommercePedestrianPrecinct(line: WorldLine): boolean {
  return line.id === RUPPEL_DRIVE_COMMERCE_PEDESTRIAN_WAY_ID;
}

export function isRuppelDrivePedestrianPrecinctGeometry(
  points: readonly Vec2[],
  width: number,
  surface: WorldLineSurface | undefined,
): boolean {
  if (points.length < 2 || Math.abs(width - 7) > 0.01 || surface !== "asphalt") return false;
  const first = points[0]!;
  const last = points[points.length - 1]!;
  const forward = Math.hypot(first[0] + 24, first[1] - 399.3) <= 0.18 && Math.hypot(last[0] + 20.7, last[1] - 390.5) <= 0.18;
  const reverse = Math.hypot(last[0] + 24, last[1] - 399.3) <= 0.18 && Math.hypot(first[0] + 20.7, first[1] - 390.5) <= 0.18;
  if (!forward && !reverse) return false;
  const length = polylineLength(points);
  return length > 8 && length < 12;
}

export const PLAZA_PAVING_JOINT = CONTROL_JOINT;
export const PLAZA_PAVING_JOINT_LIFT = 0.025;
const PLAZA_PAVING_SPACING = 1.8;
const PLAZA_PAVING_WIDTH = 0.032;
const PLAZA_PAVING_INSET = 0.3;
const PLAZA_PAVING_MIN_RUN = 0.72;
const PLAZA_PAVING_MAX_SEGMENT = 5.5;

function isHardSurface(surface: WorldLineSurface | undefined): boolean {
  return surface === "asphalt" || surface === "concrete" || surface === "paving-stones" || surface === "brick" || surface === "paved" || surface === "wood" || surface === "synthetic" || surface === "metal";
}

function isSoftSurface(surface: WorldLineSurface | undefined): boolean {
  return surface === "gravel" || surface === "unpaved" || surface === "grass";
}

export const CAMPUS_ROUTE_CONTINUITY_BOUNDS = Object.freeze({
  minX: -500,
  maxX: 30,
  minZ: -180,
  maxZ: 520,
});

export function pointInCampusRouteContinuityBounds(x: number, z: number): boolean {
  return x >= CAMPUS_ROUTE_CONTINUITY_BOUNDS.minX && x <= CAMPUS_ROUTE_CONTINUITY_BOUNDS.maxX && z >= CAMPUS_ROUTE_CONTINUITY_BOUNDS.minZ && z <= CAMPUS_ROUTE_CONTINUITY_BOUNDS.maxZ;
}

export function lineInCampusRouteContinuityBounds(line: WorldLine): boolean {
  return line.points.some((point) => pointInCampusRouteContinuityBounds(point[0], point[1]));
}

export function ringInCampusRouteContinuityBounds(outline: readonly Vec2[]): boolean {
  return outline.some((point) => pointInCampusRouteContinuityBounds(point[0], point[1]));
}

export interface CentralCornerHardscapeEvidenceSpec {
  readonly id: string;
  readonly role: "university-avenue-road" | "institutional-sidewalk" | "corner-sidewalk" | "corner-crossing" | "wertland-sidewalk" | "east-range-connector" | "intersection-fragment";
  readonly admission: "admit" | "reject";
  readonly reason: string;
}

export const CENTRAL_CORNER_HARDSCAPE_EVIDENCE: readonly CentralCornerHardscapeEvidenceSpec[] = Object.freeze([
  { id: "w259324940", role: "university-avenue-road", admission: "admit", reason: "measured 9 m asphalt University Avenue chain segment anchoring the lower slope" },
  { id: "w339389078", role: "university-avenue-road", admission: "admit", reason: "measured 6 m asphalt University Avenue chain segment through the commercial climb" },
  { id: "w339392148", role: "university-avenue-road", admission: "admit", reason: "short measured University Avenue chain connector; admitted as continuity rather than intersection invention" },
  { id: "w483689968", role: "university-avenue-road", admission: "admit", reason: "measured 9 m asphalt University Avenue segment at the Corner approach" },
  { id: "w931894987", role: "institutional-sidewalk", admission: "admit", reason: "measured concrete Hospital/University edge sidewalk on the downhill walking corridor" },
  { id: "w316170736", role: "institutional-sidewalk", admission: "admit", reason: "measured institutional sidewalk connecting the Hospital edge to the Corner forecourt" },
  { id: "w911087681", role: "institutional-sidewalk", admission: "reject", reason: "measured concrete institutional sidewalk, but the 201 m line branches well beyond the bounded Central-to-Corner walk and whole-line admission would overextend detail" },
  { id: "w910890015", role: "corner-sidewalk", admission: "admit", reason: "measured Corner sidewalk chain around the University Avenue threshold" },
  { id: "w934340960", role: "corner-sidewalk", admission: "admit", reason: "measured University Avenue commercial-climb sidewalk" },
  { id: "w934340961", role: "corner-crossing", admission: "admit", reason: "measured crossing line at the University Avenue/Elliewood branch; striping is limited to this existing crossing centerline" },
  { id: "w910901590", role: "corner-sidewalk", admission: "admit", reason: "measured lower University Avenue sidewalk toward Elliewood" },
  { id: "w934975384", role: "wertland-sidewalk", admission: "admit", reason: "measured Wertland side-street sidewalk anchoring the urban-threshold proof" },
  { id: "w934979914", role: "wertland-sidewalk", admission: "admit", reason: "measured opposite Wertland sidewalk preserving side-street edge continuity" },
  { id: "w344866075", role: "east-range-connector", admission: "admit", reason: "measured East Range footway connector closing the scholastic-to-institutional hardscape handoff" },
  { id: "w934338499", role: "intersection-fragment", admission: "reject", reason: "2.968 m intersection fragment; admitting it would create patchwork detail without measured corner-radius or intersection evidence" },
]);

const CENTRAL_CORNER_ADMITTED_LINE_IDS = new Set(
  CENTRAL_CORNER_HARDSCAPE_EVIDENCE.filter((spec) => spec.admission === "admit").map((spec) => spec.id),
);

export function lineInCentralCornerHardscapeCorridor(line: WorldLine): boolean {
  return CENTRAL_CORNER_ADMITTED_LINE_IDS.has(line.id);
}

export type OuterRouteCorridorId = "corner-west-main" | "mccormick-alderman-scott" | "emmet-jpj" | "madison-preston";

export interface OuterRouteHardscapeEvidenceSpec {
  readonly id: string;
  readonly corridor: OuterRouteCorridorId;
  readonly role:
    | "outer-road"
    | "outer-sidewalk"
    | "outer-crossing"
    | "intersection-fragment"
    | "parallel-branch"
    | "overextended-continuation"
    | "compiled-cross-section-control";
  readonly admission: "admit" | "reject";
  readonly reason: string;
}

/**
 * Explicit outer-walking-corridor admissions. These are not a network-wide detail
 * expansion and not a schema-v2 cross-section activation: each id is an existing
 * runtime OSM way whose centerline, feature, surface tag (when present), and
 * compiled width are already in world.json. The runtime width is preserved as
 * compiled evidence/default rather than re-authored here. Surface-tagged concrete
 * sidewalks receive the existing concrete control-joint construction; unclassified
 * sidewalks keep the pre-existing sidewalk material fallback and are admitted only
 * where they are necessary continuity links, not as new material claims.
 */
export const OUTER_ROUTE_HARDSCAPE_EVIDENCE: readonly OuterRouteHardscapeEvidenceSpec[] = Object.freeze([
  // Corner/University to the outer West Main walking threshold.
  { id: "w396641021", corridor: "corner-west-main", role: "outer-road", admission: "admit", reason: "measured asphalt West Main road way continuing the University Avenue walking corridor beyond the prior threshold; no intersection return is invented at its endpoints" },
  { id: "w20561450", corridor: "corner-west-main", role: "outer-road", admission: "admit", reason: "measured asphalt West Main road way continuing the same outer corridor" },
  { id: "w1484755225", corridor: "corner-west-main", role: "outer-road", admission: "admit", reason: "measured asphalt West Main road way; admitted as an OSM way segment with gaps left at intersection contexts" },
  { id: "w396641020", corridor: "corner-west-main", role: "outer-road", admission: "admit", reason: "measured asphalt West Main road way; admitted as an OSM way segment with gaps left at intersection contexts" },
  { id: "w1566019110", corridor: "corner-west-main", role: "outer-road", admission: "admit", reason: "measured asphalt West Main road way closing the bounded outer walking-corridor segment" },
  { id: "w911087681", corridor: "corner-west-main", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk directly paralleling West Main; the prior rejection was scoped to the smaller Central Corner threshold, while this corridor explicitly admits the outer continuation without shortening or re-authoring the line" },
  { id: "w917896138", corridor: "corner-west-main", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged paving-stones sidewalk on the opposite West Main edge, preserving the measured material distinction" },
  { id: "w931895008", corridor: "corner-west-main", role: "overextended-continuation", admission: "reject", reason: "unclassified OSM sidewalk continuation beyond the measured crossing chain has no surface tag and would extend fallback material well past the bounded West Main walking threshold" },
  { id: "w931895009", corridor: "corner-west-main", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way connecting the outer West Main sidewalk evidence" },
  { id: "w934338500", corridor: "corner-west-main", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way at the University/West Main transition; striping follows only this existing centerline" },
  { id: "w934338502", corridor: "corner-west-main", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way at the University/West Main transition; striping follows only this existing centerline" },
  { id: "w1420051890", corridor: "corner-west-main", role: "intersection-fragment", admission: "reject", reason: "5 m University/West Main road fragment inside an unmeasured intersection context; admitting it as detailed gutter construction would create patchwork rather than route continuity" },
  { id: "w934338499", corridor: "corner-west-main", role: "intersection-fragment", admission: "reject", reason: "2.968 m sidewalk fragment without measured corner-radius or intersection-return evidence" },
  { id: "w911087680", corridor: "corner-west-main", role: "parallel-branch", admission: "reject", reason: "long sidewalk way branches around the block and away from the bounded outer West Main spine; whole-line admission would overextend detail" },
  { id: "w934822610", corridor: "corner-west-main", role: "parallel-branch", admission: "reject", reason: "sidewalk way branches north into the block rather than continuing the bounded West Main walking spine" },

  // Central/west toward Alderman Road, Scott Stadium, and the athletics precinct.
  { id: "w611883428", corridor: "mccormick-alderman-scott", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk continuously paralleling the outer McCormick approach toward Alderman" },
  { id: "w953162577", corridor: "mccormick-alderman-scott", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk continuing the McCormick walking spine into the Alderman edge" },
  { id: "w929314304", corridor: "mccormick-alderman-scott", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk connector at the measured Alderman crossing node" },
  { id: "w929314302", corridor: "mccormick-alderman-scott", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way across the Alderman/McCormick walking desire line" },
  { id: "w929314300", corridor: "mccormick-alderman-scott", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk segment tying the measured crossing to the west-side Alderman walk" },
  { id: "w1481238874", corridor: "mccormick-alderman-scott", role: "parallel-branch", admission: "reject", reason: "surface-tagged asphalt crossing is real OSM evidence, but it duplicates the nearby admitted Alderman crossing and leads only to a short secondary spur" },
  { id: "w929314305", corridor: "mccormick-alderman-scott", role: "parallel-branch", admission: "reject", reason: "short concrete sidewalk spur is real OSM evidence but duplicates the continuous Alderman walking spine beyond the admitted crossing" },
  { id: "w929314306", corridor: "mccormick-alderman-scott", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk forming the continuous Alderman walking spine" },
  { id: "w935852719", corridor: "mccormick-alderman-scott", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way at the athletics-edge sidewalk transition; no crossing geometry is extended beyond the source way" },
  { id: "w935636012", corridor: "mccormick-alderman-scott", role: "parallel-branch", admission: "reject", reason: "surface-tagged concrete sidewalk is real OSM evidence, but it is a lateral northern athletics branch rather than the continuous central-to-Scott walking spine" },
  { id: "w935852720", corridor: "mccormick-alderman-scott", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk continuing down the Alderman/Scott athletics edge" },
  { id: "w883599218", corridor: "mccormick-alderman-scott", role: "outer-road", admission: "admit", reason: "measured asphalt Alderman Road way beside the admitted walking corridor" },
  { id: "w929314303", corridor: "mccormick-alderman-scott", role: "outer-road", admission: "admit", reason: "measured asphalt Alderman Road way continuing toward the athletics edge" },
  { id: "w883599220", corridor: "mccormick-alderman-scott", role: "overextended-continuation", admission: "reject", reason: "measured asphalt Alderman Road way continues far beyond the bounded Scott walking evidence; whole-line admission would overextend curb/gutter construction, and this lane does not invent a chainage clip" },
  { id: "w341713427", corridor: "mccormick-alderman-scott", role: "compiled-cross-section-control", admission: "reject", reason: "compiled schema-v2 cross-section assembly remains insufficient without fresh intersection, vertical, and context evidence; this lane does not runtime-activate it or substitute its measured cross-section" },
  { id: "w339417463", corridor: "mccormick-alderman-scott", role: "parallel-branch", admission: "reject", reason: "parallel concrete footway branches west away from the chosen continuous McCormick/Alderman walking spine" },
  { id: "w935852723", corridor: "mccormick-alderman-scott", role: "parallel-branch", admission: "reject", reason: "short parallel concrete sidewalk duplicates the admitted Alderman/Scott edge and would add overlapping detail rather than new route continuity" },

  // Central/Emmet toward the JPJ arena approach.
  { id: "w889297490", corridor: "emmet-jpj", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk carrying the central Grounds walking spine into the outer Emmet corridor" },
  { id: "w933918203", corridor: "emmet-jpj", role: "outer-sidewalk", admission: "admit", reason: "surface-tagged concrete sidewalk forming the long Emmet walking corridor toward the Massie/JPJ turnoff" },
  { id: "w735047216", corridor: "emmet-jpj", role: "parallel-branch", admission: "reject", reason: "surface-tagged concrete sidewalk is real OSM evidence, but it parallels the admitted Emmet spine and is redundant for the bounded JPJ walking connection" },
  { id: "w930404486", corridor: "emmet-jpj", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way in the evidenced Emmet/Massie crossing chain" },
  { id: "w1258392374", corridor: "emmet-jpj", role: "outer-crossing", admission: "admit", reason: "OSM crossing way in the same evidenced chain; surface remains the existing crossing fallback because no surface tag is present" },
  { id: "w1333094121", corridor: "emmet-jpj", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way completing the evidenced connection toward the JPJ diagonal sidewalk" },
  { id: "w1333094122", corridor: "emmet-jpj", role: "outer-crossing", admission: "admit", reason: "surface-tagged asphalt OSM crossing way completing the evidenced connection toward the JPJ diagonal sidewalk" },
  { id: "w1333094123", corridor: "emmet-jpj", role: "parallel-branch", admission: "reject", reason: "surface-tagged concrete connector is real OSM evidence, but it parallels the admitted diagonal JPJ sidewalk from the same crossing cluster" },
  { id: "w335685408", corridor: "emmet-jpj", role: "outer-sidewalk", admission: "admit", reason: "unclassified OSM sidewalk way forming the long diagonal toward JPJ; admitted for measured centerline continuity while keeping the existing sidewalk material fallback" },
  { id: "w930404516", corridor: "emmet-jpj", role: "intersection-fragment", admission: "reject", reason: "2.4 m sidewalk fragment at the end of the diagonal corridor; too short and intersection-bound to admit without fresh context evidence" },
  { id: "w930404517", corridor: "emmet-jpj", role: "intersection-fragment", admission: "reject", reason: "1.9 m sidewalk fragment at the end of the diagonal corridor; too short and intersection-bound to admit without fresh context evidence" },
  { id: "w673015932", corridor: "emmet-jpj", role: "parallel-branch", admission: "reject", reason: "west-side arena sidewalk is real OSM evidence but is discontinuous from the admitted diagonal without unmeasured intersection fragments, so it remains outside this bounded expansion" },

  // Madison Avenue approach to Preston Avenue. The long parallel ways are
  // complete existing OSM sidewalk centerlines; they are admitted as walking
  // continuity only, while their untagged concrete material remains the
  // pre-existing runtime fallback rather than a new surface measurement.
  { id: "w929476656", corridor: "madison-preston", role: "outer-sidewalk", admission: "admit", reason: "untagged OSM sidewalk centerline forming the continuous north-side Madison Avenue approach to Preston; admitted for walking continuity with the existing concrete fallback explicitly not treated as measured material evidence" },
  { id: "w929402357", corridor: "madison-preston", role: "outer-sidewalk", admission: "admit", reason: "untagged OSM sidewalk centerline forming the continuous south-side Madison Avenue approach to Preston; admitted as a whole measured line because this lane does not invent chainage clipping" },
  { id: "w1053956315", corridor: "madison-preston", role: "outer-crossing", admission: "admit", reason: "existing OSM crossing way across Madison Avenue at the Preston approach; crossing definition follows only the source centerline" },
  { id: "w929476663", corridor: "madison-preston", role: "parallel-branch", admission: "reject", reason: "OSM sidewalk evidence is real but branches into the Preston-side local network rather than continuing the bounded Madison walking spine" },
  { id: "w929476662", corridor: "madison-preston", role: "parallel-branch", admission: "reject", reason: "short local-sidewalk branch duplicates the approach network and would add intersection clutter without corner-radius evidence" },
  { id: "w929476661", corridor: "madison-preston", role: "overextended-continuation", admission: "reject", reason: "OSM sidewalk continuation extends away from the bounded Madison/Preston approach; admitting the whole line would overextend detail" },
  { id: "w929476657", corridor: "madison-preston", role: "intersection-fragment", admission: "reject", reason: "layer-minus-one sidewalk fragment is an underpass/intersection context rather than evidence for surface walking detail in this bounded approach" },
]);

const OUTER_ROUTE_ADMITTED_LINE_IDS = new Set(
  OUTER_ROUTE_HARDSCAPE_EVIDENCE.filter((spec) => spec.admission === "admit").map((spec) => spec.id),
);

export function lineInOuterRouteHardscapeCorridor(line: WorldLine): boolean {
  return OUTER_ROUTE_ADMITTED_LINE_IDS.has(line.id);
}

export function lineInCampusRouteContinuityCorridor(line: WorldLine): boolean {
  return lineInCampusRouteContinuityBounds(line) || lineInCentralCornerHardscapeCorridor(line) || lineInOuterRouteHardscapeCorridor(line);
}

function polylineLengthMeters(points: readonly Vec2[]): number {
  let length = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    length += Math.hypot(points[index + 1]![0] - points[index]![0], points[index + 1]![1] - points[index]![1]);
  }
  return length;
}

export function describeOuterRouteHardscapeAdmission(lines: readonly WorldLine[]): Record<string, unknown> {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const decisions = OUTER_ROUTE_HARDSCAPE_EVIDENCE.map((spec) => {
    const line = byId.get(spec.id);
    return {
      id: spec.id,
      corridor: spec.corridor,
      role: spec.role,
      admission: line && spec.admission === "admit" ? "admit" : "reject",
      requestedAdmission: spec.admission,
      present: line !== undefined,
      kind: line?.kind ?? null,
      feature: line?.circulation?.feature ?? null,
      surface: line?.circulation?.surface ?? null,
      widthMeters: line?.width ?? null,
      widthEvidence: line?.circulation?.explicitWidth === true ? "osm-width-tag" : "compiled-runtime-width-or-feature-default-not-reauthored",
      lengthMeters: line ? Number(polylineLengthMeters(line.points).toFixed(3)) : null,
      reason: line ? spec.reason : `${spec.reason}; source line is absent from the runtime world snapshot`,
    };
  });
  const corridors = (["corner-west-main", "mccormick-alderman-scott", "emmet-jpj", "madison-preston"] as const).map((corridor) => ({
    id: corridor,
    admittedLineIds: decisions.filter((decision) => decision.corridor === corridor && decision.admission === "admit").map((decision) => decision.id).sort(),
    rejectedLineIds: decisions.filter((decision) => decision.corridor === corridor && decision.admission === "reject").map((decision) => decision.id).sort(),
  }));
  return {
    schemaVersion: 1,
    strategy: "explicit-outer-walking-corridor-osm-line-evidence-v1",
    corridors,
    admittedLineIds: decisions.filter((decision) => decision.admission === "admit").map((decision) => decision.id).sort(),
    rejected: decisions.filter((decision) => decision.admission === "reject").map(({ id, corridor, role, requestedAdmission, present, reason }) => ({ id, corridor, role, requestedAdmission, present, reason })),
    decisions,
    evidencePolicy: {
      centerlineAndFeature: "existing runtime OSM ways only; no interpolated intersection, corner-radius, or continuation geometry is added",
      width: "compiled runtime widths are preserved; absent OSM width tags are reported as feature defaults rather than claimed as measured widths",
      material: "surface-tagged ways keep their compiled surface; untagged sidewalks/crossings keep pre-existing runtime fallbacks and are not represented as new material measurements",
      crossings: "only existing OSM crossing centerlines receive crossing plates/striping",
      vertical: "no measured vertical profile is claimed; detailed crossings stay flush with the existing carriageway hierarchy and rely on terrain displacement for grade continuity, while measured steps and authored cross-sections remain separate",
      crossSections: "schema-v2 runtime activation is unchanged; w341713427 remains inactive compiled evidence only",
    },
    expansionControl: {
      areaAdmission: "unchanged: no outer plaza/area detail expansion",
      networkAdmission: "closed explicit line-id set; no blanket outer-network activation",
      intersectionPolicy: "no invented intersection centerlines, widening, lane markings, or measured corner-radius claims; crossing regularization is constrained to existing admitted OSM crossing geometry",
    },
  };
}

export function describeCentralCornerHardscapeAdmission(lines: readonly WorldLine[]): Record<string, unknown> {
  const byId = new Map(lines.map((line) => [line.id, line]));
  const decisions = CENTRAL_CORNER_HARDSCAPE_EVIDENCE.map((spec) => {
    const line = byId.get(spec.id);
    return {
      id: spec.id,
      role: spec.role,
      admission: line && spec.admission === "admit" ? "admit" : "reject",
      requestedAdmission: spec.admission,
      present: line !== undefined,
      kind: line?.kind ?? null,
      feature: line?.circulation?.feature ?? null,
      surface: line?.circulation?.surface ?? null,
      widthMeters: line?.width ?? null,
      reason: line ? spec.reason : `${spec.reason}; source line is absent from the runtime world snapshot`,
    };
  });
  const explicitAdmittedLineIds = decisions.filter((decision) => decision.admission === "admit").map((decision) => decision.id).sort();
  const outOfBoundsAdmittedLineIds = lines
    .filter((line) => lineInCentralCornerHardscapeCorridor(line) && !lineInCampusRouteContinuityBounds(line))
    .map((line) => line.id)
    .sort();
  return {
    schemaVersion: 1,
    strategy: "legacy-central-campus-bounds-plus-explicit-central-corner-line-evidence",
    legacyBounds: CAMPUS_ROUTE_CONTINUITY_BOUNDS,
    admittedLineIds: explicitAdmittedLineIds,
    rejected: decisions.filter((decision) => decision.admission === "reject").map(({ id, role, requestedAdmission, present, reason }) => ({ id, role, requestedAdmission, present, reason })),
    decisions,
    expansionControl: {
      outOfBoundsAdmittedLineIds,
      everyOutOfBoundsAdmissionIsExplicit: outOfBoundsAdmittedLineIds.every((id) => CENTRAL_CORNER_ADMITTED_LINE_IDS.has(id)),
      areaAdmission: "unchanged: campus-route area detail remains limited to the pre-existing central-campus bounds",
      intersectionPolicy: "no invented crossings, road narrowing, intersection centerlines, or measured corner-radius claims; detailed crossings stay on existing OSM centerlines as flush terrain-conforming lattices",
    },
  };
}


export const NEW_CABELL_WEST_STAIR_BARRIER_ID = "w879956823";

export const NEW_CABELL_MEASURED_WALKWAY_IDS = Object.freeze(["w879956818", "w879956819", "w879956821", "w879956826", "w879956827"]);
// OSM surface=paving_stones plus the Siteworks bluestone-terrace evidence owns
// only the continuous curved court footway and its short north connector in
// this lane. The upper west connectors lack that surface tag and remain
// byte-identical thin-concrete controls.
export const NEW_CABELL_BLUESTONE_TERRACE_WALKWAY_IDS = Object.freeze(["w879956818", "w879956819", "w879956821"]);
// Direct Siteworks/Streetview walkway hue is nearly neutral even in mixed
// evening light. Keep the measured footway field in the same pale warm-gray
// cast-mineral family as the NCWALK1 court finish; geometry, spacing, width,
// ownership, lift, and the separate recessed joint construction remain unchanged.
export const NEW_CABELL_WALKWAY_CONCRETE = 0xd8d2c7;
const NEW_CABELL_WALKWAY_EDGE = 0xcfcbc2;
const NEW_CABELL_WALKWAY_EDGE_FACE = 0x9a9b94;
const NEW_CABELL_WALKWAY_JOINT = 0xb9b5ab;
export const NEW_CABELL_WALKWAY_SURFACE_LIFT = 0.028;
export const NEW_CABELL_WALKWAY_EDGE_LIFT = 0.029;
export const NEW_CABELL_WALKWAY_JOINT_LIFT = 0.031;

/** Narrow measured New Cabell footways whose finish is pale walking-scale concrete. */
export function isNewCabellMeasuredWalkway(line: WorldLine): boolean {
  return NEW_CABELL_MEASURED_WALKWAY_IDS.includes(line.id);
}

export function isNewCabellBluestoneTerraceWalkway(line: WorldLine): boolean {
  return NEW_CABELL_BLUESTONE_TERRACE_WALKWAY_IDS.includes(line.id);
}

export function pathSurfaceColor(line: WorldLine): number {
  if (isNewCabellMeasuredWalkway(line)) return NEW_CABELL_WALKWAY_CONCRETE;
  switch (line.circulation?.surface) {
    case "asphalt":
      return ASPHALT_PATH;
    case "concrete":
      return CONCRETE;
    case "paving-stones":
      return line.circulation?.feature === "footway"
        ? isMeasuredCentralUnitPaverTarget(line)
          ? isCentralUnitPaverHerringbonePilotTarget(line) ? CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY : CENTRAL_UNIT_PAVER_FIELD_KEY
          : PAVER_SURFACE
        : PLAZA;
    case "paved":
      return PLAZA;
    case "brick":
      return isMeasuredCentralUnitPaverTarget(line)
        ? isCentralUnitPaverHerringbonePilotTarget(line) ? CENTRAL_UNIT_PAVER_HERRINGBONE_FIELD_KEY : CENTRAL_UNIT_PAVER_FIELD_KEY
        : PAVER_SURFACE;
    case "gravel":
      return GRAVEL_PATH;
    case "unpaved":
    case "grass":
      return UNPAVED_PATH;
    case "wood":
      return WOOD_AREA;
    case "synthetic":
      return SPORTS;
    case "metal":
      return STONE;
    default:
      break;
  }
  const feature = line.circulation?.feature;
  if (feature === "sidewalk" || feature === "pedestrian" || feature === "corridor") return CONCRETE;
  if (feature === "cycleway") return ASPHALT_PATH;
  if (feature === "crossing") return ROAD;
  return line.width >= 4.5 ? PLAZA : PATH;
}

export function pathEdgeColor(line: WorldLine, centralLawn: boolean): number {
  if (isNewCabellMeasuredWalkway(line)) return NEW_CABELL_WALKWAY_CONCRETE;
  const surface = line.circulation?.surface;
  if (surface === "brick") return centralLawn ? PAVER_LAWN_TRANSITION : PAVER_EDGE;
  if (surface === "asphalt") return ROAD_EDGE;
  if (surface === "gravel" || surface === "unpaved" || surface === "grass") return PATH_BLEND;
  if (surface === "wood") return WOOD_AREA;
  if (surface === "metal") return STONE;
  if (centralLawn && (surface === undefined || surface === "paving-stones" || surface === "paved")) return PAVER_LAWN_TRANSITION;
  return PATH_EDGE;
}

export function usesConstructedPathEdge(line: WorldLine): boolean {
  const surface = line.circulation?.surface;
  if (isHardSurface(surface)) return true;
  if (isSoftSurface(surface)) return false;
  const feature = line.circulation?.feature;
  return feature === "footway" || feature === "sidewalk" || feature === "cycleway" || feature === "pedestrian" || feature === "corridor" || feature === "steps" || feature === "crossing";
}

interface PathJointSpec {
  spacing: number;
  depth: number;
  hex: number;
  construction?: "control-joints" | "brick-pavers" | "new-cabell-thin-concrete" | "new-cabell-bluestone-units";
  rhythmic?: boolean;
  surfaceY?: number;
}

interface PathFrame {
  cx: number;
  cz: number;
  ux: number;
  uz: number;
  nx: number;
  nz: number;
}

export function pathSurfaceJointSpec(line: WorldLine): PathJointSpec | null {
  if (isNewCabellBluestoneTerraceWalkway(line)) {
    return { spacing: CURVED_BLUESTONE_UNIT_LENGTH_METERS, depth: CURVED_BLUESTONE_JOINT_WIDTH_METERS, hex: NEW_CABELL_WALKWAY_JOINT, construction: "new-cabell-bluestone-units", surfaceY: NEW_CABELL_WALKWAY_JOINT_LIFT };
  }
  if (isNewCabellMeasuredWalkway(line)) {
    return { spacing: 1.45, depth: 0.022, hex: NEW_CABELL_WALKWAY_JOINT, construction: "new-cabell-thin-concrete", surfaceY: NEW_CABELL_WALKWAY_JOINT_LIFT };
  }
  // The two measured central Lawn colonnade footways are covered by the
  // evidence-specific herringbone replacement floor in landmarks/lawn.ts.
  // Suppress the generic running-bond joint construction here rather than
  // layering a contradictory bond over the bounded herringbone texture.
  if (line.id === "w267801594" || line.id === "w267801599") return null;
  const surface = line.circulation?.surface;
  if (surface === "concrete") return { spacing: 4.2, depth: 0.038, hex: CONTROL_JOINT, construction: "control-joints" };
  if (surface === "brick" || (surface === "paving-stones" && line.circulation?.feature === "footway")) {
    const length = polylineLength(line.points);
    const rhythmic = surface === "brick" || (length >= 24 && length <= 130);
    return {
      spacing: 0.64,
      depth: 0.034,
      hex: isMeasuredCentralUnitPaverTarget(line)
        ? isCentralUnitPaverHerringbonePilotTarget(line) ? CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY : CENTRAL_UNIT_PAVER_MORTAR_KEY
        : PAVER_MORTAR,
      construction: "brick-pavers",
      rhythmic,
    };
  }
  if (surface === "paving-stones" || surface === "paved") return { spacing: 1.38, depth: 0.026, hex: CONTROL_JOINT, construction: "control-joints" };
  if (surface !== undefined) return null;
  const feature = line.circulation?.feature;
  if (feature === "sidewalk" || feature === "pedestrian" || feature === "corridor") return { spacing: 4.2, depth: 0.038, hex: CONTROL_JOINT, construction: "control-joints" };
  return null;
}

function createPathChainage(points: readonly Vec2[]): { cumulative: number[]; length: number } {
  const cumulative = [0];
  let length = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    length += Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
    cumulative.push(length);
  }
  return { cumulative, length };
}

function pathFrameAt(points: readonly Vec2[], cumulative: readonly number[], station: number): PathFrame {
  let index = 0;
  while (index < cumulative.length - 2 && cumulative[index + 1]! < station) index += 1;
  const a = points[index]!;
  const b = points[index + 1]!;
  const segmentLength = Math.max(1e-7, cumulative[index + 1]! - cumulative[index]!);
  const t = (station - cumulative[index]!) / segmentLength;
  const ux = (b[0] - a[0]) / segmentLength;
  const uz = (b[1] - a[1]) / segmentLength;
  return {
    cx: a[0] + (b[0] - a[0]) * t,
    cz: a[1] + (b[1] - a[1]) * t,
    ux,
    uz,
    nx: uz,
    nz: -ux,
  };
}

/** Closest-point chainage/lateral mapper in the exact metadata convention
 * used by the continuous central paver field. It is used only to re-encode
 * already emitted pilot joint ribbons as path-local field fragments; geometry
 * positions, counts, and topology are unchanged. */
function createCentralPaverPathCoordinateAt(
  points: readonly Vec2[],
  cumulative: readonly number[],
  fieldHalf: number,
): (x: number, z: number) => readonly [number, number] {
  return (x, z) => {
    let bestDistanceSquared = Infinity;
    let bestStation = 0;
    let bestLateral = 0;
    for (let index = 0; index < points.length - 1; index += 1) {
      const a = points[index]!;
      const b = points[index + 1]!;
      const dx = b[0] - a[0];
      const dz = b[1] - a[1];
      const lengthSquared = Math.max(1e-10, dx * dx + dz * dz);
      const length = Math.sqrt(lengthSquared);
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / lengthSquared));
      const px = a[0] + dx * t;
      const pz = a[1] + dz * t;
      const ox = x - px;
      const oz = z - pz;
      const distanceSquared = ox * ox + oz * oz;
      if (distanceSquared < bestDistanceSquared) {
        bestDistanceSquared = distanceSquared;
        bestStation = cumulative[index]! + length * t;
        // Ribbon construction uses the left normal (dz, -dx): positive lateral
        // is left of chainage, then shifted into the field-local 0..2*fieldHalf
        // domain by fieldHalf.
        bestLateral = (ox * dz - oz * dx) / length + fieldHalf;
      }
    }
    return [bestStation, bestLateral] as const;
  };
}

function offsetPathPoints(points: readonly Vec2[], lateral: number): Vec2[] {
  const out: Vec2[] = [];
  for (let i = 0; i < points.length; i += 1) {
    const a = points[Math.max(0, i - 1)]!;
    const b = points[Math.min(points.length - 1, i + 1)]!;
    const segmentLength = Math.max(1e-7, Math.hypot(b[0] - a[0], b[1] - a[1]));
    const ux = (b[0] - a[0]) / segmentLength;
    const uz = (b[1] - a[1]) / segmentLength;
    out.push([points[i]![0] + uz * lateral, points[i]![1] - ux * lateral]);
  }
  return out;
}

function pushEdgeRevealTo(
  points: readonly Vec2[],
  lateralHalfWidth: number,
  baseY: number,
  topY: number,
  hex: number,
  sinkFor: SinkResolver,
): number {
  const [r, g, b] = colorRGB(hex);
  let count = 0;
  for (const side of [-1, 1]) {
    const edge = offsetPathPoints(points, side * lateralHalfWidth);
    for (let i = 0; i < edge.length - 1; i += 1) {
      const a = edge[i]!;
      const c = edge[i + 1]!;
      const segmentLength = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (segmentLength < 1e-6) continue;
      const ux = (c[0] - a[0]) / segmentLength;
      const uz = (c[1] - a[1]) / segmentLength;
      const sink = sinkFor((a[0] + c[0]) / 2, (a[1] + c[1]) / 2);
      pushQuad(
        sink,
        a[0], baseY, a[1],
        c[0], baseY, c[1],
        c[0], topY, c[1],
        a[0], topY, a[1],
        uz * side, 0, -ux * side,
        r, g, b,
      );
      count += 2;
    }
  }
  return count;
}

function pushPaverEdgeRevealTo(points: readonly Vec2[], width: number, sinkFor: SinkResolver): number {
  return pushEdgeRevealTo(points, width / 2 - 0.006, PAVER_EDGE_BASE_Y, PAVER_EDGE_Y - 0.001, PAVER_EDGE_FACE, sinkFor);
}

function pushTransverseJointReliefTo(
  frame: PathFrame,
  centerOffset: number,
  half: number,
  depth: number,
  topY: number,
  drop: number,
  hex: number,
  sinkFor: SinkResolver,
): number {
  if (half <= 0.01 || depth <= 0.004 || drop <= 0.0005) return 0;
  const [r, g, b] = colorRGB(hex);
  let count = 0;
  for (const side of [1] as const) {
    const seamCenterX = frame.cx + frame.nx * centerOffset + frame.ux * side * depth * 0.5;
    const seamCenterZ = frame.cz + frame.nz * centerOffset + frame.uz * side * depth * 0.5;
    const ax = seamCenterX + frame.nx * half;
    const az = seamCenterZ + frame.nz * half;
    const bx = seamCenterX - frame.nx * half;
    const bz = seamCenterZ - frame.nz * half;
    pushQuad(
      sinkFor(seamCenterX, seamCenterZ),
      ax, topY, az,
      bx, topY, bz,
      bx, topY - drop, bz,
      ax, topY - drop, az,
      frame.ux * side, 0, frame.uz * side,
      r * 0.86, g * 0.86, b * 0.86,
    );
    count += 2;
  }
  return count;
}

function pushPaverTransverseJointsTo(
  points: readonly Vec2[],
  cumulative: readonly number[],
  length: number,
  half: number,
  spacing: number,
  depth: number,
  y: number,
  hex: number,
  sinkFor: SinkResolver,
  terrainConformance?: TerrainConformance,
  reliefDrop = 0,
  reliefEvery = 1,
): number {
  let count = 0;
  let jointIndex = 0;
  for (let station = spacing; station < length - 0.42; station += spacing) {
    jointIndex += 1;
    const frame = pathFrameAt(points, cumulative, station);
    pushFlatRibbonTo(
      [
        [frame.cx + frame.nx * half, frame.cz + frame.nz * half],
        [frame.cx - frame.nx * half, frame.cz - frame.nz * half],
      ],
      depth,
      y,
      hex,
      sinkFor,
      0,
      1,
      terrainConformance,
    );
    count += 1;
    if (reliefEvery <= 1 || jointIndex % reliefEvery === 0) {
      count += pushTransverseJointReliefTo(frame, 0, half, depth, y, reliefDrop, hex, sinkFor);
    }
  }
  return count;
}

function pushConcreteWalkConstructionTo(
  points: readonly Vec2[],
  width: number,
  spec: PathJointSpec,
  sinkFor: SinkResolver,
  terrainConformance: TerrainConformance | undefined,
  cumulative: readonly number[],
  length: number,
): number {
  const edgeBandWidth = Math.min(0.13, Math.max(0.08, width * 0.055));
  const innerHalf = width / 2 - edgeBandWidth;
  const outerHalf = width / 2 - 0.014;
  const fieldHalf = Math.max(0.2, innerHalf - 0.018);
  if (!(fieldHalf > 0.2) || !(outerHalf > innerHalf)) return 0;
  let count = 0;
  pushFlatRibbonSideBandsTo(points, innerHalf, outerHalf, CONCRETE_EDGE_Y, CONCRETE_EDGE, sinkFor, 37, 0.985, terrainConformance);
  count += 2;
  count += pushEdgeRevealTo(points, width / 2 - 0.006, 0.058, CONCRETE_EDGE_Y - 0.001, CONCRETE_EDGE_FACE, sinkFor);
  count += pushPaverTransverseJointsTo(points, cumulative, length, fieldHalf, spec.spacing, spec.depth, PATH_SURFACE_JOINT_Y, spec.hex, sinkFor, terrainConformance, CONTROL_JOINT_RELIEF_DROP, 5);
  return count;
}

function pushNewCabellThinConcreteConstructionTo(
  points: readonly Vec2[],
  width: number,
  spec: PathJointSpec,
  sinkFor: SinkResolver,
  terrainConformance: TerrainConformance | undefined,
  cumulative: readonly number[],
  length: number,
): number {
  // New Cabell's measured footways are only two metres wide. A very narrow
  // arris and a shallow vertical edge face give the thin slab readable thickness
  // without reintroducing a dark bedding ribbon or a broad retaining cheek.
  // The face is embedded below the graded ground rather than stopping above it,
  // so the walking finish cannot read as a floating ribbon at glancing angles.
  const edgeBandWidth = Math.min(0.11, Math.max(0.085, width * 0.052));
  const innerHalf = width / 2 - edgeBandWidth;
  const outerHalf = width / 2 - 0.006;
  const fieldHalf = Math.max(0.2, innerHalf - 0.018);
  if (!(fieldHalf > 0.2) || !(outerHalf > innerHalf)) return 0;
  let count = 0;
  pushFlatRibbonSideBandsTo(points, innerHalf, outerHalf, NEW_CABELL_WALKWAY_EDGE_LIFT, NEW_CABELL_WALKWAY_EDGE, sinkFor, 43, 0.99, terrainConformance);
  count += 2;
  count += pushEdgeRevealTo(points, width / 2 - 0.006, -0.018, NEW_CABELL_WALKWAY_EDGE_LIFT, NEW_CABELL_WALKWAY_EDGE_FACE, sinkFor);
  // OSM marks the principal curved connectors as paving stones. Even where the
  // short upper links omit an explicit surface tag, the conservative built
  // reading is the same narrow large-format stone/concrete paver system: two
  // longitudinal joints divide the two-metre width into walking-scale units,
  // then close transverse joints prevent any broad uninterrupted pale field.
  // The longitudinal grooves sit a fraction of a millimetre lower so their
  // intersections cannot z-fight the transverse grooves.
  const longitudinalWidth = Math.min(0.012, spec.depth * 0.55);
  for (const lateral of [-fieldHalf / 3, fieldHalf / 3]) {
    pushFlatRibbonTo(offsetPathPoints(points, lateral), longitudinalWidth, (spec.surfaceY ?? NEW_CABELL_WALKWAY_JOINT_LIFT) - 0.0006, spec.hex, sinkFor, 0, 1, terrainConformance);
    count += 1;
  }
  count += pushPaverTransverseJointsTo(points, cumulative, length, fieldHalf, spec.spacing, spec.depth, spec.surfaceY ?? NEW_CABELL_WALKWAY_JOINT_LIFT, spec.hex, sinkFor, terrainConformance, 0.004, 1);
  return count;
}

function pushNewCabellBluestoneConstructionTo(
  points: readonly Vec2[],
  width: number,
  sinkFor: SinkResolver,
  terrainConformance: TerrainConformance | undefined,
): number {
  // Preserve the exact NCWALK1 arris/reveal construction while removing the
  // falsified monolithic thin-concrete overlay lattice. Bluestone unit joints
  // are shader-owned inside the continuous field metadata; no raised geometric
  // strips remain masquerading as slab boundaries.
  const edgeBandWidth = Math.min(0.11, Math.max(0.085, width * 0.052));
  const innerHalf = width / 2 - edgeBandWidth;
  const outerHalf = width / 2 - 0.006;
  const fieldHalf = Math.max(0.2, innerHalf - 0.018);
  if (!(fieldHalf > 0.2) || !(outerHalf > innerHalf)) return 0;
  let count = 0;
  pushFlatRibbonSideBandsTo(points, innerHalf, outerHalf, NEW_CABELL_WALKWAY_EDGE_LIFT, NEW_CABELL_WALKWAY_EDGE, sinkFor, 43, 0.99, terrainConformance);
  count += 2;
  count += pushEdgeRevealTo(points, width / 2 - 0.006, -0.018, NEW_CABELL_WALKWAY_EDGE_LIFT, NEW_CABELL_WALKWAY_EDGE_FACE, sinkFor);
  return count;
}

function pushBrickPaverConstructionTo(
  points: readonly Vec2[],
  width: number,
  spec: PathJointSpec,
  sinkFor: SinkResolver,
  terrainConformance: TerrainConformance | undefined,
  cumulative: readonly number[],
  length: number,
): number {
  const edgeBandWidth = Math.min(PAVER_EDGE_BAND_WIDTH, Math.max(0.11, width * 0.085));
  const innerHalf = width / 2 - edgeBandWidth;
  const outerHalf = width / 2 - PAVER_EDGE_INSET;
  const fieldHalf = Math.max(0.2, innerHalf - 0.026);
  if (!(fieldHalf > 0.2) || !(outerHalf > innerHalf)) return 0;
  let count = 0;

  pushFlatRibbonSideBandsTo(points, innerHalf, outerHalf, PAVER_EDGE_Y, PAVER_EDGE, sinkFor, 91, 0.96, terrainConformance);
  count += 2;
  count += pushPaverEdgeRevealTo(points, width, sinkFor);

  if (!spec.rhythmic) {
    count += pushPaverTransverseJointsTo(points, cumulative, length, fieldHalf - 0.018, 1.38, spec.depth, PAVER_JOINT_Y, spec.hex, sinkFor, terrainConformance);
    return count;
  }

  const lattice = brickPaverLatticeForWidth(width);
  if (!lattice) return count;
  const { rowCount, rowWidth, brickLength } = lattice;
  const targetCentral = spec.hex === CENTRAL_UNIT_PAVER_MORTAR_KEY || spec.hex === CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY;
  const targetHerringbonePilot = spec.hex === CENTRAL_UNIT_PAVER_HERRINGBONE_MORTAR_KEY;
  const herringboneMetadata = targetHerringbonePilot
    ? {
        lattice,
        herringboneSubtype: true,
        coordinateAt: createCentralPaverPathCoordinateAt(points, cumulative, lattice.fieldHalf),
      }
    : undefined;
  const longitudinalJointWidth = Math.min(spec.depth, 0.012);
  const transverseJointWidth = targetCentral ? CENTRAL_PAVER_TRANSVERSE_JOINT_WIDTH : spec.depth;
  const longitudinalJointY = targetCentral ? CENTRAL_PAVER_JOINT_Y : PAVER_JOINT_Y;
  const transverseJointY = targetCentral ? CENTRAL_PAVER_TRANSVERSE_JOINT_Y : PAVER_TRANSVERSE_JOINT_Y;
  // The lower target joint lift would otherwise tighten terrain-conformance
  // tolerance and subdivide the same physical ribbons into more triangles. Keep
  // the exact inherited vertical-error budget while the nominal anti-z-fighting
  // clearance itself remains only a few millimetres in the emitted positions.
  const jointConformance = targetCentral && terrainConformance
    ? { ...terrainConformance, minimumClearance: Math.min(terrainConformance.minimumClearance, 0.008) }
    : terrainConformance;
  for (let boundary = 1; boundary < rowCount; boundary += 1) {
    const lateral = -fieldHalf + rowWidth * boundary;
    pushFlatRibbonTo(offsetPathPoints(points, lateral), longitudinalJointWidth, longitudinalJointY, spec.hex, sinkFor, 0, 1, jointConformance, false, herringboneMetadata);
    count += 1;
  }

  for (let rowIndex = 0; rowIndex < rowCount; rowIndex += 1) {
    const inner = -fieldHalf + rowWidth * rowIndex + longitudinalJointWidth * 0.5;
    const outer = inner + rowWidth - longitudinalJointWidth;
    const firstStation = rowIndex % 2 === 0 ? brickLength : brickLength * 0.5;
    for (let station = firstStation; station < length - 0.18; station += brickLength) {
      const frame = pathFrameAt(points, cumulative, station);
      pushFlatRibbonTo(
        [
          [frame.cx + frame.nx * inner, frame.cz + frame.nz * inner],
          [frame.cx + frame.nx * outer, frame.cz + frame.nz * outer],
        ],
        transverseJointWidth,
        transverseJointY,
        spec.hex,
        sinkFor,
        0,
        1,
        jointConformance,
        false,
        herringboneMetadata,
      );
      count += 1;
    }
  }
  return count;
}

export function pushPathSurfaceJointsTo(
  points: readonly Vec2[],
  width: number,
  spec: PathJointSpec,
  sinkFor: SinkResolver,
  terrainConformance?: TerrainConformance,
): number {
  if (points.length < 2 || width < 1.1 || spec.spacing <= 0) return 0;
  const { cumulative, length } = createPathChainage(points);
  if (spec.construction === "new-cabell-bluestone-units") {
    return pushNewCabellBluestoneConstructionTo(points, width, sinkFor, terrainConformance);
  }
  if (length < spec.spacing * 1.35) return 0;

  if (spec.construction === "new-cabell-thin-concrete") {
    return pushNewCabellThinConcreteConstructionTo(points, width, spec, sinkFor, terrainConformance, cumulative, length);
  }
  if (spec.construction === "brick-pavers") {
    return pushBrickPaverConstructionTo(points, width, spec, sinkFor, terrainConformance, cumulative, length);
  }
  if (spec.construction === "control-joints" && spec.spacing >= 3) {
    return pushConcreteWalkConstructionTo(points, width, spec, sinkFor, terrainConformance, cumulative, length);
  }

  const inset = Math.min(0.08, width * 0.08);
  const half = Math.max(0.2, width / 2 - inset);
  return pushPaverTransverseJointsTo(points, cumulative, length, half, spec.spacing, spec.depth, spec.surfaceY ?? PATH_SURFACE_JOINT_Y, spec.hex, sinkFor, terrainConformance, CONTROL_JOINT_RELIEF_DROP, 5);
}

function latticePositions(min: number, max: number, spacing: number): number[] {
  const span = max - min;
  if (!(span >= spacing * 1.15)) return [];
  const gaps = Math.max(1, Math.floor(span / spacing));
  const center = (min + max) / 2;
  const first = center - (gaps * spacing) / 2;
  const out: number[] = [];
  for (let i = 0; i <= gaps; i += 1) out.push(first + i * spacing);
  return out;
}

function clipScanlineInsideRings(
  ax: number,
  az: number,
  bx: number,
  bz: number,
  outline: readonly Vec2[],
  holes: readonly Vec2[][],
): [number, number][] {
  const crossings = [0, 1];
  appendRingCrossings(ax, az, bx, bz, outline, crossings);
  for (const hole of holes) appendRingCrossings(ax, az, bx, bz, hole, crossings);
  crossings.sort((a, b) => a - b);
  const unique: number[] = [];
  for (const t of crossings) {
    if (unique.length === 0 || t - unique[unique.length - 1]! > 1e-5) unique.push(t);
  }
  const runs: [number, number][] = [];
  for (let i = 0; i < unique.length - 1; i += 1) {
    const t0 = unique[i]!;
    const t1 = unique[i + 1]!;
    const tm = (t0 + t1) / 2;
    const mx = ax + (bx - ax) * tm;
    const mz = az + (bz - az) * tm;
    if (!pointInPolygon(mx, mz, outline)) continue;
    let inHole = false;
    for (const hole of holes) {
      if (pointInPolygon(mx, mz, hole)) {
        inHole = true;
        break;
      }
    }
    if (!inHole) runs.push([t0, t1]);
  }
  return runs;
}

export function pushPlazaPavingJointsTo(
  outline: readonly Vec2[],
  holes: readonly Vec2[][],
  y: number,
  sinkFor: SinkResolver,
  terrainConformance?: TerrainConformance,
): number {
  if (outline.length < 3) return 0;
  const axis = majorAxis(outline);
  const ux = axis.dirX;
  const uz = axis.dirZ;
  const vx = -uz;
  const vz = ux;
  let minU = Infinity;
  let maxU = -Infinity;
  let minV = Infinity;
  let maxV = -Infinity;
  for (const point of outline) {
    const u = point[0] * ux + point[1] * uz;
    const v = point[0] * vx + point[1] * vz;
    minU = Math.min(minU, u);
    maxU = Math.max(maxU, u);
    minV = Math.min(minV, v);
    maxV = Math.max(maxV, v);
  }
  if (!(maxU - minU > PLAZA_PAVING_MIN_RUN) || !(maxV - minV > PLAZA_PAVING_MIN_RUN)) return 0;

  const uvToWorld = (u: number, v: number): Vec2 => [u * ux + v * vx, u * uz + v * vz];
  let triangles = 0;
  const emitScanline = (fixed: number, direction: "u" | "v"): void => {
    const pad = 0.75;
    const start = (direction === "u" ? minU : minV) - pad;
    const end = (direction === "u" ? maxU : maxV) + pad;
    const a = direction === "u" ? uvToWorld(start, fixed) : uvToWorld(fixed, start);
    const b = direction === "u" ? uvToWorld(end, fixed) : uvToWorld(fixed, end);
    const scanLength = end - start;
    for (const [t0, t1] of clipScanlineInsideRings(a[0], a[1], b[0], b[1], outline, holes)) {
      const s0 = start + scanLength * t0 + PLAZA_PAVING_INSET;
      const s1 = start + scanLength * t1 - PLAZA_PAVING_INSET;
      const runLength = s1 - s0;
      if (runLength < PLAZA_PAVING_MIN_RUN) continue;
      const pieces = Math.max(1, Math.ceil(runLength / PLAZA_PAVING_MAX_SEGMENT));
      for (let piece = 0; piece < pieces; piece += 1) {
        const p0 = s0 + (runLength * piece) / pieces;
        const p1 = s0 + (runLength * (piece + 1)) / pieces;
        const q0 = direction === "u" ? uvToWorld(p0, fixed) : uvToWorld(fixed, p0);
        const q1 = direction === "u" ? uvToWorld(p1, fixed) : uvToWorld(fixed, p1);
        pushFlatRibbonTo([q0, q1], PLAZA_PAVING_WIDTH, y, PLAZA_PAVING_JOINT, sinkFor, 0, 1, terrainConformance);
        triangles += 2;
      }
    }
  };

  for (const fixed of latticePositions(minV + PLAZA_PAVING_INSET, maxV - PLAZA_PAVING_INSET, PLAZA_PAVING_SPACING)) {
    emitScanline(fixed, "u");
  }
  for (const fixed of latticePositions(minU + PLAZA_PAVING_INSET, maxU - PLAZA_PAVING_INSET, PLAZA_PAVING_SPACING)) {
    emitScanline(fixed, "v");
  }
  return triangles;
}

function roadGutterDetailColor(surface: WorldLineSurface | undefined): number {
  if (surface === "concrete") return CONTROL_JOINT;
  if (surface === "brick" || surface === "paving-stones" || surface === "paved") return PAVER_EDGE;
  return ROAD_EDGE;
}

export function usesConstructedRoadSurface(line: WorldLine): boolean {
  if (isRuppelDriveCommercePedestrianPrecinct(line)) return true;
  const surface = line.circulation?.surface;
  return surface === "asphalt" || surface === "concrete" || surface === "paved" || surface === "paving-stones" || surface === "brick";
}

export function pushRoadSurfaceConstructionTo(
  points: readonly Vec2[],
  width: number,
  surface: WorldLineSurface | undefined,
  surfaceY: number,
  surfaceHex: number,
  sinkFor: SinkResolver,
  tintSeed = 0,
  terrainConformance?: TerrainConformance,
): number {
  if (points.length < 2 || width < 5.2) return 0;
  if (isRuppelDrivePedestrianPrecinctGeometry(points, width, surface)) {
    const edgeBandWidth = 0.24;
    const innerHalf = width / 2 - edgeBandWidth;
    const outerHalf = width / 2 - 0.014;
    const jointLift = surfaceY + 0.019;
    let count = 0;
    pushFlatRibbonTo(points, width - 0.04, surfaceY + 0.004, PAVER_SURFACE, sinkFor, tintSeed, 1, terrainConformance);
    count += 1;
    pushFlatRibbonSideBandsTo(points, innerHalf, outerHalf, surfaceY + 0.007, PAVER_EDGE, sinkFor, tintSeed + 3, 0.97, terrainConformance);
    count += 2;
    count += pushEdgeRevealTo(points, width / 2 - 0.006, surfaceY - 0.05, surfaceY + 0.005, PAVER_EDGE_FACE, sinkFor);
    const { cumulative, length } = createPathChainage(points);
    count += pushPaverTransverseJointsTo(points, cumulative, length, innerHalf - 0.05, RUPPEL_DRIVE_PEDESTRIAN_JOINT_SPACING, 0.034, jointLift, PAVER_MORTAR, sinkFor, terrainConformance, CONTROL_JOINT_RELIEF_DROP, 1);
    return count;
  }
  const gutterWidth = Math.min(0.38, Math.max(0.26, width * 0.052));
  const centerHalf = width / 2 - gutterWidth;
  if (!(centerHalf > 1.2)) return 0;
  const gutterY = surfaceY - ROAD_GUTTER_DROP;
  const edgeHex = roadGutterDetailColor(surface);
  let count = 0;

  pushFlatRibbonTo(points, centerHalf * 2, surfaceY, surfaceHex, sinkFor, tintSeed, 1, terrainConformance);
  count += 1;
  pushFlatRibbonSideBandsTo(points, centerHalf, width / 2, gutterY, edgeHex, sinkFor, tintSeed + 5, 0.985, terrainConformance);
  count += 2;
  count += pushEdgeRevealTo(points, centerHalf, gutterY, surfaceY - 0.001, ROAD_STEP_FACE, sinkFor);
  count += pushEdgeRevealTo(points, width / 2 - 0.006, surfaceY - 0.045, gutterY - 0.001, edgeHex, sinkFor);
  return count;
}

export function roadSurfaceColor(line: WorldLine): number {
  if (isRuppelDriveCommercePedestrianPrecinct(line)) return PAVER_SURFACE;
  switch (line.circulation?.surface) {
    case "concrete":
      return CONCRETE_ROAD;
    case "paving-stones":
      return PLAZA;
    case "brick":
      return BRICK_DARK;
    case "gravel":
    case "unpaved":
      return GRAVEL_PATH;
    case "paved":
    case "asphalt":
    default:
      return ROAD;
  }
}

export function usesConstructedRoadEdge(line: WorldLine): boolean {
  const surface = line.circulation?.surface;
  return surface !== "gravel" && surface !== "unpaved" && surface !== "grass";
}

export function crossingPlateColor(surface: WorldLineSurface | undefined): number {
  switch (surface) {
    case "concrete":
      return CONCRETE;
    case "paving-stones":
    case "paved":
      return PLAZA;
    case "brick":
      return BRICK;
    case "gravel":
    case "unpaved":
      return GRAVEL_PATH;
    case "asphalt":
    default:
      return PARKING;
  }
}

function polylineLength(points: readonly Vec2[]): number {
  let length = 0;
  for (let i = 0; i < points.length - 1; i += 1) length += Math.hypot(points[i + 1]![0] - points[i]![0], points[i + 1]![1] - points[i]![1]);
  return length;
}

// The generic route network has no measured vertical profile. Detailed crossings
// therefore remain slightly separated from the existing runtime carriageway
// instead of inventing a longitudinal elevation profile: 0.093 m road surface plus
// a 4 mm anti-z-fighting clearance. Terrain displacement still carries the whole
// lattice across measured grades, while authored curb/gutter cross-sections remain
// the separate measured vertical-continuity mechanism.
export const CROSSING_SURFACE_Y = 0.097;

interface CrossingContinuityFrame {
  x: number;
  z: number;
  nx: number;
  nz: number;
  station: number;
}

function crossingContinuityFrames(points: readonly Vec2[], extraStations: readonly number[] = []): CrossingContinuityFrame[] {
  const { cumulative, length } = createPathChainage(points);
  if (length <= 1e-6) return [];
  const stations = new Set<number>(cumulative);
  stations.add(0);
  stations.add(length);
  for (const station of extraStations) stations.add(station);

  const ordered = [...stations]
    .filter((station) => station >= -1e-7 && station <= length + 1e-7)
    .map((station) => Math.min(length, Math.max(0, station)))
    .sort((a, b) => a - b)
    .filter((station, index, all) => index === 0 || station - all[index - 1]! > 1e-5);
  return ordered.map((station) => {
    const frame = pathFrameAt(points, cumulative, station);
    const before = pathFrameAt(points, cumulative, Math.max(0, station - 0.025));
    const after = pathFrameAt(points, cumulative, Math.min(length, station + 0.025));
    const tx0 = before.ux + after.ux;
    const tz0 = before.uz + after.uz;
    const tangentLength = Math.hypot(tx0, tz0);
    const tx = tangentLength > 1e-7 ? tx0 / tangentLength : frame.ux;
    const tz = tangentLength > 1e-7 ? tz0 / tangentLength : frame.uz;
    return {
      x: frame.cx,
      z: frame.cz,
      nx: tz,
      nz: -tx,
      station,
    };
  });
}

interface CarriagewaySegment {
  ax: number;
  az: number;
  bx: number;
  bz: number;
  halfWidth: number;
}

export interface CarriagewayIndex {
  cellSize: number;
  grid: Map<string, number[]>;
  segments: CarriagewaySegment[];
  maxHalfWidth: number;
}

const CARRIAGEWAY_INDEX_CELL = 24;

export function buildCarriagewayIndex(lines: readonly WorldLine[]): CarriagewayIndex {
  const segments: CarriagewaySegment[] = [];
  let maxHalfWidth = 0;
  for (const line of lines) {
    if (line.kind !== "road" || line.points.length < 2) continue;
    const halfWidth = Math.max(0.5, line.width / 2);
    for (let index = 0; index < line.points.length - 1; index += 1) {
      const a = line.points[index]!;
      const b = line.points[index + 1]!;
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 1e-7) continue;
      segments.push({ ax: a[0], az: a[1], bx: b[0], bz: b[1], halfWidth });
      if (halfWidth > maxHalfWidth) maxHalfWidth = halfWidth;
    }
  }
  const grid = new Map<string, number[]>();
  segments.forEach((segment, segmentIndex) => {
    const pad = maxHalfWidth + 1;
    const minX = Math.min(segment.ax, segment.bx) - pad;
    const maxX = Math.max(segment.ax, segment.bx) + pad;
    const minZ = Math.min(segment.az, segment.bz) - pad;
    const maxZ = Math.max(segment.az, segment.bz) + pad;
    for (let gx = Math.floor(minX / CARRIAGEWAY_INDEX_CELL); gx <= Math.floor(maxX / CARRIAGEWAY_INDEX_CELL); gx += 1) {
      for (let gz = Math.floor(minZ / CARRIAGEWAY_INDEX_CELL); gz <= Math.floor(maxZ / CARRIAGEWAY_INDEX_CELL); gz += 1) {
        const key = `${gx},${gz}`;
        const bucket = grid.get(key);
        if (bucket) bucket.push(segmentIndex);
        else grid.set(key, [segmentIndex]);
      }
    }
  });
  return { cellSize: CARRIAGEWAY_INDEX_CELL, grid, segments, maxHalfWidth };
}

function pointSegmentDistance(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSquared = dx * dx + dz * dz;
  if (lengthSquared < 1e-9) return Math.hypot(px - ax, pz - az);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / lengthSquared));
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

export function pointOnCarriageway(index: CarriagewayIndex, x: number, z: number): boolean {
  const key = `${Math.floor(x / index.cellSize)},${Math.floor(z / index.cellSize)}`;
  const bucket = index.grid.get(key);
  if (!bucket) return false;
  for (const segmentIndex of bucket) {
    const segment = index.segments[segmentIndex]!;
    if (pointSegmentDistance(x, z, segment.ax, segment.az, segment.bx, segment.bz) <= segment.halfWidth) return true;
  }
  return false;
}

const CARRIAGEWAY_SAMPLE_STEP = 0.2;
const CARRIAGEWAY_MERGE_GAP = 0.5;

/**
 * Measures the chainage intervals of a crossing centerline that physically lie
 * on a carriageway. OSM crossing ways are measured kerb-to-walk centerlines and
 * routinely continue well past the road edge across verges and sidewalks; the
 * crosswalk plate and its paint are carriageway surface treatments, so the
 * construction needs to know which portion of the measured centerline is
 * actually roadway. Intervals are derived from the compiled road widths in the
 * same world snapshot, not re-authored geometry.
 */
export function crossingCarriagewayIntervals(points: readonly Vec2[], index: CarriagewayIndex): [number, number][] {
  const { cumulative, length } = createPathChainage(points);
  if (length <= 1e-6 || index.segments.length === 0) return [];
  const intervals: [number, number][] = [];
  let runStart = -1;
  const stationCount = Math.max(2, Math.ceil(length / CARRIAGEWAY_SAMPLE_STEP) + 1);
  for (let step = 0; step < stationCount; step += 1) {
    const station = Math.min(length, step * CARRIAGEWAY_SAMPLE_STEP);
    const frame = pathFrameAt(points, cumulative, station);
    const onRoad = pointOnCarriageway(index, frame.cx, frame.cz);
    if (onRoad && runStart < 0) runStart = station;
    if (!onRoad && runStart >= 0) {
      intervals.push([runStart, station]);
      runStart = -1;
    }
  }
  if (runStart >= 0) intervals.push([runStart, length]);
  const merged: [number, number][] = [];
  for (const interval of intervals) {
    const last = merged[merged.length - 1];
    if (last && interval[0] - last[1] <= CARRIAGEWAY_MERGE_GAP) last[1] = interval[1];
    else merged.push([interval[0], interval[1]]);
  }
  return merged;
}

function chainageOnCarriageway(intervals: readonly [number, number][], station: number): boolean {
  for (const [start, end] of intervals) {
    if (station >= start - 1e-6 && station <= end + 1e-6) return true;
  }
  return false;
}

/**
 * Replaces the former stack of independent plate, paint, and end-bar ribbons for
 * detailed corridor crossings. One measured-centerline lattice carries the asphalt
 * plate and the two restrained edge markings as adjacent lanes, so the paint cannot
 * fray, float, or z-fight at bends. The surface stays flush as one carriageway-height
 * lattice while the existing terrain-conformance triangulation carries it through
 * measured grade changes. No end bars are drawn: the compiled OSM crossing evidence
 * does not measure a specific transverse marking, and adding one was visual invention.
 */
function pushDetailedContinuousCrossingTo(
  points: readonly Vec2[],
  width: number,
  surface: WorldLineSurface | undefined,
  sinkFor: SinkResolver,
  terrainConformance?: TerrainConformance,
  carriagewayIntervals?: readonly [number, number][],
): void {
  const clipToCarriageway = carriagewayIntervals !== undefined && carriagewayIntervals.length > 0;
  const boundaryStations: number[] = [];
  if (clipToCarriageway) {
    for (const [start, end] of carriagewayIntervals) boundaryStations.push(start, end);
  }
  const frames = crossingContinuityFrames(points, boundaryStations);
  if (frames.length < 2) return;
  const half = width / 2;
  const stripeWidth = Math.min(0.16, Math.max(0.1, width * 0.075));
  const plateHex = crossingPlateColor(surface);
  if (width - stripeWidth * 2 <= 0.08) {
    pushFlatRibbonTo(points, width, CROSSING_SURFACE_Y, plateHex, sinkFor, 0, 1, terrainConformance);
    return;
  }
  const lateralBounds = [-half, -half + stripeWidth, half - stripeWidth, half];
  for (let index = 0; index < frames.length - 1; index += 1) {
    const a = frames[index]!;
    const b = frames[index + 1]!;
    // Crosswalk paint and the asphalt plate are carriageway surface treatments.
    // Where the measured OSM crossing centerline continues past the road edge
    // across verges and sidewalks, the lattice transitions to a plain
    // walking-network concrete panel instead of dragging paint and asphalt
    // across grass or over the adjoining sidewalk finish.
    const midStation = (a.station + b.station) / 2;
    const onCarriageway = !clipToCarriageway || chainageOnCarriageway(carriagewayIntervals, midStation);
    for (let lane = 0; lane < 3; lane += 1) {
      const l0 = lateralBounds[lane]!;
      const l1 = lateralBounds[lane + 1]!;
      const hex = onCarriageway ? (lane === 1 ? plateHex : CROSSWALK_PAINT) : CONCRETE;
      const [r, g, blue] = colorRGB(hex);
      const a0x = a.x + a.nx * l0;
      const a0z = a.z + a.nz * l0;
      const a1x = a.x + a.nx * l1;
      const a1z = a.z + a.nz * l1;
      const b0x = b.x + b.nx * l0;
      const b0z = b.z + b.nz * l0;
      const b1x = b.x + b.nx * l1;
      const b1z = b.z + b.nz * l1;
      const sink = sinkFor((a0x + a1x + b0x + b1x) / 4, (a0z + a1z + b0z + b1z) / 4);
      if (terrainConformance) {
        const vertex = (x: number, z: number) => ({ x, z, r, g, b: blue });
        pushTerrainConformingHorizontalTriangle(sink, vertex(a0x, a0z), vertex(b0x, b0z), vertex(b1x, b1z), CROSSING_SURFACE_Y, terrainConformance);
        pushTerrainConformingHorizontalTriangle(sink, vertex(a0x, a0z), vertex(b1x, b1z), vertex(a1x, a1z), CROSSING_SURFACE_Y, terrainConformance);
      } else {
        pushQuad(
          sink,
          a0x, CROSSING_SURFACE_Y, a0z,
          b0x, CROSSING_SURFACE_Y, b0z,
          b1x, CROSSING_SURFACE_Y, b1z,
          a1x, CROSSING_SURFACE_Y, a1z,
          0, 1, 0,
          r, g, blue,
        );
      }
    }
  }
}

function splitPolylineAtChainage(points: readonly Vec2[], boundaries: readonly number[]): Vec2[] {
  const { cumulative, length } = createPathChainage(points);
  if (length <= 1e-6) return points.map((point) => [point[0], point[1]]);
  const cuts = boundaries
    .filter((boundary) => boundary > 1e-6 && boundary < length - 1e-6)
    .sort((a, b) => a - b);
  if (cuts.length === 0) return points.map((point) => [point[0], point[1]]);
  const out: Vec2[] = [];
  let cutIndex = 0;
  for (let index = 0; index < points.length - 1; index += 1) {
    const a = points[index]!;
    const b = points[index + 1]!;
    out.push([a[0], a[1]]);
    const segmentStart = cumulative[index]!;
    const segmentEnd = cumulative[index + 1]!;
    while (cutIndex < cuts.length && cuts[cutIndex]! <= segmentStart + 1e-7) cutIndex += 1;
    while (cutIndex < cuts.length && cuts[cutIndex]! < segmentEnd - 1e-7) {
      const t = (cuts[cutIndex]! - segmentStart) / Math.max(1e-7, segmentEnd - segmentStart);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]);
      cutIndex += 1;
    }
  }
  const last = points[points.length - 1]!;
  out.push([last[0], last[1]]);
  return out;
}

function crossingChainageRuns(points: readonly Vec2[], intervals: readonly [number, number][]): { run: Vec2[]; onCarriageway: boolean }[] {
  const boundaries: number[] = [];
  for (const [start, end] of intervals) boundaries.push(start, end);
  const split = splitPolylineAtChainage(points, boundaries);
  const { cumulative } = createPathChainage(split);
  const runs: { run: Vec2[]; onCarriageway: boolean }[] = [];
  for (let index = 0; index < split.length - 1; index += 1) {
    const midStation = (cumulative[index]! + cumulative[index + 1]!) / 2;
    const onCarriageway = chainageOnCarriageway(intervals, midStation);
    const segment: Vec2[] = [[split[index]![0], split[index]![1]], [split[index + 1]![0], split[index + 1]![1]]];
    const last = runs[runs.length - 1];
    if (last && last.onCarriageway === onCarriageway) last.run.push(segment[1]!);
    else runs.push({ run: segment, onCarriageway });
  }
  return runs;
}

export function pushPedestrianCrossingTo(
  points: readonly Vec2[],
  width: number,
  surface: WorldLineSurface | undefined,
  detailed: boolean,
  sinkFor: SinkResolver,
  tintSeed = 0,
  terrainConformance?: TerrainConformance,
  carriageway?: CarriagewayIndex,
): void {
  if (points.length < 2 || width <= 0) return;
  const intervals = carriageway ? crossingCarriagewayIntervals(points, carriageway) : [];
  const clipToCarriageway = intervals.length > 0;
  if (detailed) {
    pushDetailedContinuousCrossingTo(points, width, surface, sinkFor, terrainConformance, clipToCarriageway ? intervals : undefined);
    return;
  }
  if (!clipToCarriageway) {
    pushFlatRibbonTo(points, width, CROSSING_PLATE_Y, crossingPlateColor(surface), sinkFor, tintSeed, 1, terrainConformance);
    return;
  }
  for (const { run, onCarriageway } of crossingChainageRuns(points, intervals)) {
    pushFlatRibbonTo(run, width, CROSSING_PLATE_Y, onCarriageway ? crossingPlateColor(surface) : CONCRETE, sinkFor, tintSeed, 1, terrainConformance);
  }
}
