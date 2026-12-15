import earcut from "earcut";
import type { Vec2 } from "@/types/world";
import { colorRGB, pushTri, type GeometrySink } from "../render/merge";
import { ensureCCW } from "./geo";
import { buildStraightSkeletonRoof } from "./roof-skeleton";
import { measureTerrainPad, type TerrainSampler } from "./terrain-sampler";

/**
 * Evidence-labelled ownership model for the Wilson Hall measured nested
 * building-part cluster (lane R3WILSONMASSING1).
 *
 * measured: OSM way w339366931 is the complete Wilson Hall outer footprint,
 * height 11.7 m, brick academic fabric, packed as a hipped roof. OSM way
 * w341345585 is a complete nested footprint of 735 m² inside the 1,324 m²
 * parent, height 15.1 m and packed as gabled. The lane derivation artifact
 * `.artifacts/orchestrate/uva/r3wilsonmassing1/derive-output.json` records
 * 100.000000% raster-frame containment.
 *
 * measured: USDA NAIP tile m_3807860_se_17_060_20231023 shows dark sloped
 * perimeter roof planes around a much broader lighter central upper deck on
 * the nested mass, with lower east/west attached roof planes outside the
 * nested footprint. The overlay is preserved at
 * `.artifacts/orchestrate/uva/r3nexttier0/naip/wilson-overlay.png`.
 *
 * measured: USGS VA_Central_D24 MSHR-minus-OPR samples were spatially masked
 * rather than whole-footprint averaged. Parent-only lower-envelope samples
 * have absolute surface q25/q50/q75 around 172.15/172.17/172.32 m: a tight,
 * nearly level lower roof family. Inside the nested part, samples at least
 * 7 m inward from the measured part boundary have absolute surface q50/q80/q90
 * 178.820/178.862/178.890 m: a broad, nearly level upper deck family. Direct
 * height-above-ground q50/q80/q98 over the whole footprint is 13.351/16.538/
 * 18.480 m, but those direct heights increase toward the lower northern grade;
 * they are not building storey heights. This is why absolute surface datums
 * are the correction evidence.
 *
 * derived: the preserved parent lower wall-to-roof intersection is the shipped
 * 11.7 m OSM/renderer datum. The nested upper wallplate is the shipped 15.1 m
 * OSM/renderer datum. The measured absolute upper deck q80 178.862 m minus
 * the measured lower roof plane q50 172.170 m makes the represented deck
 * 18.392 m in the renderer-local parent massing datum. Its rise above the
 * nested wallplate is therefore 3.292 m.
 *
 * derived: terrain-corrected surface height versus inward plan distance on the
 * sloped family has regression pitch 0.449158 m/m (intercept 175.3307 m
 * absolute). Using the preserved 15.1 m upper wallplate and the measured deck
 * rise gives a flat-deck inset run of 7.3293 m. The roofscape emitted here is
 * consequently a flat-topped straight-skeleton family: sloped perimeter planes
 * rise inward at the measured pitch and terminate in a broad level deck,
 * rather than converging to the false continuous ridge/hip apex family.
 *
 * derived: the >=16 m direct-nDSM cells form one dominant contiguous 275-cell
 * component wholly inside w341345585, centroid local [-59.68,356.97]. That
 * placement is consistent with the nearly level absolute upper roof family
 * over falling grade. The component is overlaid in
 * `.artifacts/orchestrate/uva/r3wilsonmassing1/wilson-ndsm-ownership-components.png`.
 *
 * inferred: the outer shell remains sole lower-envelope owner: exterior lower
 * walls, openings, entrances, foundation, terrain pad, and the lower roof cap
 * belong to w339366931. The nested part contributes only upper massing above
 * the parent wall-to-roof intersection. Unlike the Bookstore cluster there is
 * only one nested upper part, so there are zero part-to-part interior shared
 * boundary segments to suppress. Parent-coincident nested boundary segments
 * remain exterior upper facade planes; internal transition edges face the
 * lower roof and are also exterior surfaces. Suppressing them would delete
 * measured vertical enclosure rather than duplicate ownership.
 *
 * inferred: the single continuous flat-topped skeleton is the contract-limited
 * simple representation of the NAIP dark perimeter slopes plus broad central
 * deck. It is two evidence-derived massing pieces in total (parent lower
 * envelope + nested upper roofscape), below the four-piece ceiling. The small
 * residual high cells above the q80 deck (up to 179.36 m absolute) are not
 * coherent enough to classify as architecture within this lane and are not
 * invented as equipment.
 *
 * unknown: exact membrane seams, fasciae, gutters, eave projection, parapet or
 * cornice intersection at the upper wallplate, rooftop equipment, and sub-meter
 * deck slope/drainage remain unknown. No mechanical boxes, vents, railings,
 * skylights, facade redesign, or opening census is added.
 */
export const WILSON_PART_UNION_CLUSTER = Object.freeze({
  parentId: "w339366931",
  partIds: Object.freeze(["w341345585"] as const),
  evidence: Object.freeze({
    measured: Object.freeze([
      "https://www.openstreetmap.org/way/339366931",
      "https://www.openstreetmap.org/way/341345585",
      "USDA NAIP m_3807860_se_17_060_20231023 dark perimeter slopes plus broad central upper deck",
      "USGS VA_Central_D24 MSHR/OPR terrain-corrected absolute-surface populations",
    ]),
    derived: Object.freeze([
      "nested-part-containment-100-percent",
      "outer-shell-owns-lower-envelope-to-its-measured-11.7m-wall-to-roof-intersection",
      "lower-roof-plane-absolute-q50-172.170m",
      "upper-deck-absolute-q80-178.862m-at-least-7m-inward",
      "sloped-roof-pitch-0.449158m-per-meter-from-inward-distance-regression",
      "flat-deck-inset-run-7.3293m",
      "direct-16m-275-cell-component-wholly-inside-nested-part",
    ]),
    inferred: Object.freeze([
      "renderer-building-part-union-in-parent-massing-datum",
      "single-flat-topped-straight-skeleton-roofscape-for-perimeter-slopes-and-central-deck",
    ]),
    unknown: Object.freeze([
      "exact-eave-fascia-gutter-and-cornice-intersection",
      "roof-membrane-seams-and-drainage",
      "rooftop-equipment-census",
      "upper-floor-opening-census",
    ]),
  }),
});

/** Measured outer-shell footprint copied as evidence so the nested part uses
 * exactly the same terrain-pad datum as the production parent shell. The test
 * compares this copy against the immutable shipped world record. */
export const WILSON_PARENT_MEASURED_FOOTPRINT: readonly Vec2[] = Object.freeze([
  [-64.4, 333.1],
  [-64, 332.1],
  [-57.2, 335],
  [-52.300000000000004, 337],
  [-42.7, 341],
  [-40.1, 342.1],
  [-40.5, 343],
  [-31.5, 346.70000000000005],
  [-32.9, 350],
  [-33.800000000000004, 352.20000000000005],
  [-31.700000000000003, 353.1],
  [-39.1, 371],
  [-50.1, 366.40000000000003],
  [-50.900000000000006, 368.20000000000005],
  [-53.2, 367.3],
  [-55.5, 366.3],
  [-57.300000000000004, 365.6],
  [-70.9, 360],
  [-72.8, 359.20000000000005],
  [-74.8, 358.3],
  [-74.10000000000001, 356.5],
  [-85.4, 351.90000000000003],
  [-77.9, 333.90000000000003],
  [-76.60000000000001, 334.5],
  [-75.4, 331.70000000000005],
  [-74.3, 329],
  [-66.3, 332.3],
] as const);

/** Existing measured OSM/renderer lower-envelope wall/flat-cap height in the
 * parent massing datum. This lane preserves that lower shell datum exactly. */
export const WILSON_OUTER_LOWER_ENVELOPE_HEIGHT_METERS = 11.700000000000001;
/** Existing measured OSM/renderer nested upper wallplate datum. */
export const WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y = 15.100000000000001;
/** nDSM-absolute-derived upper deck datum in the parent massing frame. */
export const WILSON_UPPER_DECK_LOCAL_Y = 18.392;
/** Derived rise of the sloped perimeter roof family above the nested wallplate. */
export const WILSON_ROOFSCAPE_RISE_METERS = WILSON_UPPER_DECK_LOCAL_Y - WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y;
/** Measured slope of the perimeter roof family from terrain-corrected inward-
 * distance regression. */
export const WILSON_ROOFSCAPE_PITCH_RISE_PER_METER = 0.449158;
/** Derived horizontal inset where perimeter slopes terminate at the flat deck. */
export const WILSON_FLAT_DECK_INSET_RUN_METERS = WILSON_ROOFSCAPE_RISE_METERS / WILSON_ROOFSCAPE_PITCH_RISE_PER_METER;

export function isWilsonLowerEnvelopeBuilding(buildingId: string): boolean {
  return buildingId === WILSON_PART_UNION_CLUSTER.parentId;
}

export function isWilsonPartUnionNestedPart(buildingId: string): boolean {
  return (WILSON_PART_UNION_CLUSTER.partIds as readonly string[]).includes(buildingId);
}

export function wilsonParentProductionRing(): Vec2[] {
  return ensureCCW(WILSON_PARENT_MEASURED_FOOTPRINT.map((point) => [point[0], point[1]] as Vec2)) as Vec2[];
}

export function wilsonOuterShellPadBaseY(terrain?: TerrainSampler): number {
  return terrain ? measureTerrainPad(terrain, wilsonParentProductionRing()).base : 0;
}

interface DistanceVertex {
  readonly x: number;
  readonly z: number;
  readonly distance: number;
}

function clipDistancePolygon(vertices: readonly DistanceVertex[], run: number, keepBelow: boolean): DistanceVertex[] {
  const output: DistanceVertex[] = [];
  const epsilon = 1e-7;
  const inside = (vertex: DistanceVertex) => keepBelow ? vertex.distance <= run + epsilon : vertex.distance >= run - epsilon;
  for (let index = 0; index < vertices.length; index += 1) {
    const current = vertices[index]!;
    const next = vertices[(index + 1) % vertices.length]!;
    const currentInside = inside(current);
    const nextInside = inside(next);
    if (currentInside) output.push(current);
    if (currentInside !== nextInside) {
      const denominator = next.distance - current.distance;
      if (Math.abs(denominator) > 1e-9) {
        const t = (run - current.distance) / denominator;
        if (t > -1e-7 && t < 1 + 1e-7) {
          output.push({
            x: current.x + (next.x - current.x) * t,
            z: current.z + (next.z - current.z) * t,
            distance: run,
          });
        }
      }
    }
  }
  const cleaned: DistanceVertex[] = [];
  for (const vertex of output) {
    const previous = cleaned[cleaned.length - 1];
    if (!previous || Math.hypot(vertex.x - previous.x, vertex.z - previous.z) > 1e-6) cleaned.push(vertex);
  }
  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  if (first && last && Math.hypot(first.x - last.x, first.z - last.z) <= 1e-6) cleaned.pop();
  return cleaned.length >= 3 ? cleaned : [];
}

function signedPlanArea(vertices: readonly DistanceVertex[]): number {
  let area = 0;
  for (let index = 0; index < vertices.length; index += 1) {
    const a = vertices[index]!;
    const b = vertices[(index + 1) % vertices.length]!;
    area += a.x * b.z - b.x * a.z;
  }
  return area / 2;
}

function crossY(ax: number, az: number, bx: number, bz: number, cx: number, cz: number): number {
  return (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
}

function pushDistancePolygon(
  sink: GeometrySink,
  polygon: readonly DistanceVertex[],
  wallTopY: number,
  pitch: number,
  normal: readonly [number, number, number],
  hex: number,
  flat: boolean,
): number {
  if (polygon.length < 3 || Math.abs(signedPlanArea(polygon)) < 0.01) return 0;
  const flatCoordinates: number[] = [];
  for (const vertex of polygon) flatCoordinates.push(vertex.x, vertex.z);
  const indices = earcut(flatCoordinates, undefined, 2);
  if (indices.length < 3) return 0;
  const [r, g, b] = colorRGB(hex);
  const startTriangles = sink.triangleCount;
  const x = polygon.map((vertex) => vertex.x);
  const z = polygon.map((vertex) => vertex.z);
  const y = polygon.map((vertex) => flat ? WILSON_UPPER_DECK_LOCAL_Y : wallTopY + pitch * Math.min(vertex.distance, WILSON_FLAT_DECK_INSET_RUN_METERS));
  for (let index = 0; index + 2 < indices.length; index += 3) {
    const ia = indices[index]!;
    const ib = indices[index + 1]!;
    const ic = indices[index + 2]!;
    const ax = x[ia]!;
    const az = z[ia]!;
    const bx = x[ib]!;
    const bz = z[ib]!;
    const cx = x[ic]!;
    const cz = z[ic]!;
    if (crossY(ax, az, bx, bz, cx, cz) >= 0) {
      pushTri(sink, ax, y[ia]!, az, bx, y[ib]!, bz, cx, y[ic]!, cz, normal[0], normal[1], normal[2], r, g, b);
    } else {
      pushTri(sink, ax, y[ia]!, az, cx, y[ic]!, cz, bx, y[ib]!, bz, normal[0], normal[1], normal[2], r, g, b);
    }
  }
  return sink.triangleCount - startTriangles;
}

/**
 * Emits the measured nested upper roofscape into the existing solid chunk sink:
 * sloped perimeter planes rise at the nDSM-derived pitch and terminate in a
 * broad level deck. The exact measured OSM part ring is used so the re-entrant
 * plan shape produces the multiple dark plane family visible in NAIP. The
 * skeleton supplies only plan-face ownership/distances; its stock inferred
 * amplitude is deliberately not used. No mesh, material, texture, program,
 * light, network resource, or draw call is introduced.
 */
export function pushWilsonMeasuredRoofscape(
  sink: GeometrySink,
  outline: readonly Vec2[],
  wallTopY: number,
  hex: number,
): number {
  if (Math.abs(wallTopY - WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y) > 1e-6) {
    throw new Error(`Wilson nested roofscape requires measured upper wallplate ${WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y}, got ${wallTopY}`);
  }
  const build = buildStraightSkeletonRoof({
    buildingId: WILSON_PART_UNION_CLUSTER.partIds[0],
    outline,
    wallHeight: WILSON_NESTED_UPPER_WALLPLATE_LOCAL_Y,
    overhang: 0,
  });
  const model = build.model;
  if (!model || model.quality !== "exact") throw new Error("Wilson nested measured roofscape requires exact straight-skeleton plan faces");
  const startTriangles = sink.triangleCount;
  for (const face of model.faces) {
    const vertices = face.vertices.map((vertex) => ({ x: vertex.x, z: vertex.z, distance: vertex.distance }));
    const normalLength = Math.hypot(WILSON_ROOFSCAPE_PITCH_RISE_PER_METER * face.inwardX, 1, WILSON_ROOFSCAPE_PITCH_RISE_PER_METER * face.inwardZ) || 1;
    const slopedNormal: [number, number, number] = [
      (-WILSON_ROOFSCAPE_PITCH_RISE_PER_METER * face.inwardX) / normalLength,
      1 / normalLength,
      (-WILSON_ROOFSCAPE_PITCH_RISE_PER_METER * face.inwardZ) / normalLength,
    ];
    const below = clipDistancePolygon(vertices, WILSON_FLAT_DECK_INSET_RUN_METERS, true);
    pushDistancePolygon(sink, below, wallTopY, WILSON_ROOFSCAPE_PITCH_RISE_PER_METER, slopedNormal, hex, false);
    const above = clipDistancePolygon(vertices, WILSON_FLAT_DECK_INSET_RUN_METERS, false);
    pushDistancePolygon(sink, above, wallTopY, WILSON_ROOFSCAPE_PITCH_RISE_PER_METER, [0, 1, 0], hex, true);
  }
  return sink.triangleCount - startTriangles;
}
